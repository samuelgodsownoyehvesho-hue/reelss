import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveMovieboxLinks } from "@/lib/moviebox";
import { openMovieboxRelayUpstreamStream } from "@/lib/moviebox-relay";
import {
  buildEpisodeMp4Filename,
  parseEpisodeListParam,
  sanitizeZipFilename,
  selectBatchLinkByPreference,
  type BatchQualityPreference,
} from "@/lib/series";
import {
  createStreamingZipStream,
  type StreamingZipEntryInput,
} from "@/lib/streaming-zip";
import { formatAttachmentContentDisposition } from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const batchZipQuerySchema = z.object({
  id: z.union([
    z.string().regex(/^\d{1,25}$/),
    z.string().regex(/^tt\d{5,10}$/),
  ]),
  title: z.string().trim().min(1).max(200),
  year: z.string().trim().max(10).optional(),
  eps: z.string().trim().min(3).max(2000),
  pref: z.enum(["smallest", "720p", "1080p"]).optional(),
  allow4k: z.enum(["0", "1", "true", "false"]).optional(),
  name: z.string().trim().max(200).optional(),
});

export async function HEAD(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const parsed = batchZipQuerySchema.safeParse({
    id: sp.get("id") ?? "",
    title: sp.get("title") ?? "Series",
    year: sp.get("year") ?? undefined,
    eps: sp.get("eps") ?? "",
    pref: sp.get("pref") ?? undefined,
    allow4k: sp.get("allow4k") ?? undefined,
    name: sp.get("name") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid batch zip parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const episodes = parseEpisodeListParam(parsed.data.eps, 25);
  if (episodes.length === 0) {
    return NextResponse.json(
      { error: "No valid episodes selected", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const zipFilename = sanitizeZipFilename(
    parsed.data.name ||
      `${parsed.data.title} Batch (${episodes.length} eps)`
  );

  return new NextResponse(null, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/zip",
      "Content-Disposition": formatAttachmentContentDisposition(zipFilename),
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(req: NextRequest) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests", code: 429 },
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          "Retry-After": String(rateCheck.retryAfterSeconds),
        },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const parsed = batchZipQuerySchema.safeParse({
    id: sp.get("id") ?? "",
    title: sp.get("title") ?? "Series",
    year: sp.get("year") ?? undefined,
    eps: sp.get("eps") ?? "",
    pref: sp.get("pref") ?? undefined,
    allow4k: sp.get("allow4k") ?? undefined,
    name: sp.get("name") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid batch zip parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const episodes = parseEpisodeListParam(parsed.data.eps, 25);
  if (episodes.length === 0) {
    return NextResponse.json(
      { error: "No valid episodes selected", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const pref: BatchQualityPreference = parsed.data.pref ?? "smallest";
  const allow4k =
    parsed.data.allow4k === "1" || parsed.data.allow4k === "true";

  const zipFilename = sanitizeZipFilename(
    parsed.data.name ||
      `${parsed.data.title} Batch (${episodes.length} eps)`
  );

  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  const cleanupAbort = () => req.signal.removeEventListener("abort", onAbort);
  req.signal.addEventListener("abort", onAbort, { once: true });

  const openEpisodeStream = async (
    se: number,
    ep: number
  ): Promise<ReadableStream<Uint8Array> | null> => {
    if (upstreamAbort.signal.aborted) return null;
    const resolved = await resolveMovieboxLinks({
      id: parsed.data.id,
      type: "tv",
      title: parsed.data.title,
      year: parsed.data.year,
      se,
      ep,
      allow4k,
    }).catch(() => null);

    const chosen = resolved
      ? selectBatchLinkByPreference(resolved.links, pref)
      : null;
    if (!chosen || !chosen.direct) {
      return null;
    }

    const upstream = await openMovieboxRelayUpstreamStream({
      rawUrl: chosen.url,
      signCookie: chosen.signCookie || undefined,
      signal: upstreamAbort.signal,
    }).catch(() => null);

    if (!upstream || !upstream.ok) {
      return null;
    }

    return upstream.stream;
  };

  let firstAvailableIdx = -1;
  let firstAvailableStream: ReadableStream<Uint8Array> | null = null;

  for (let i = 0; i < episodes.length; i += 1) {
    if (upstreamAbort.signal.aborted) break;
    const candidate = await openEpisodeStream(episodes[i].se, episodes[i].ep);
    if (candidate) {
      firstAvailableIdx = i;
      firstAvailableStream = candidate;
      break;
    }
  }

  if (firstAvailableIdx < 0 || !firstAvailableStream) {
    upstreamAbort.abort();
    cleanupAbort();
    return NextResponse.json(
      { error: "No downloadable episode streams found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  const entries: StreamingZipEntryInput[] = episodes.map(({ se, ep }, idx) => ({
    filename: buildEpisodeMp4Filename(parsed.data.title, se, ep, pref),
    openStream: async () => {
      if (idx < firstAvailableIdx) return null;
      if (idx === firstAvailableIdx) {
        const cached = firstAvailableStream;
        firstAvailableStream = null;
        return cached;
      }
      return openEpisodeStream(se, ep);
    },
  }));

  const zipStream = createStreamingZipStream(
    entries,
    () => {
      void firstAvailableStream?.cancel().catch(() => {});
      firstAvailableStream = null;
      upstreamAbort.abort();
      cleanupAbort();
    },
    cleanupAbort
  );

  return new NextResponse(zipStream, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/zip",
      "Content-Disposition": formatAttachmentContentDisposition(zipFilename),
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
