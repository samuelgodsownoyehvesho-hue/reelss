import crypto from "node:crypto";
import fs from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  isPlaceholderMovieboxTitle,
  resolveMovieboxLinks,
  type MovieboxLinkItem,
} from "@/lib/moviebox";
import {
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
  rewriteUrlHost,
} from "@/lib/file-resolver";
import {
  isServerlessDeployment,
  resolveBraflixCdnFallbackUrl,
  type BraflixCdnFallbackSuccess,
} from "@/lib/braflix-fallback";
import { getRemuxServerOrigin, proxyToRemuxServer } from "@/lib/remux-proxy";
import {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
  openMovieboxRelayResponse,
  openMovieboxRelayUpstreamStream,
} from "@/lib/moviebox-relay";
import {
  findReusableDataSaverJob,
  getDataSaverJob,
  probeUrlIsFragmentedMp4,
  startDataSaverJob,
  type DataSaverJobCandidate,
  type DataSaverJobRecord,
} from "@/lib/datasaver-jobs";
import {
  buildFfmpegDataSaverArgs,
  computeDataSaver360Plan,
  getFfmpegPathOrNull,
  isStaticFfmpegBinary,
  MAX_MKV_REMUX_SOURCE_BYTES,
  probeMediaDurationFromBuffer,
  probeMediaDurationSeconds,
  selectSourceForDataSaver360,
  STRICT_DATA_SAVER_MAX_BYTES,
  type DataSaverFormat,
  type DataSaverPlan,
} from "@/lib/ffmpeg";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  parseContentRangeHeader,
  sanitizeMediaFilename,
  shouldIncludeContentLength,
} from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const DATASAVER_BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const datasaverQuerySchema = z.object({
  format: z.enum(["mp4", "mkv"]).optional(),
  type: z.enum(["movie", "tv"]).optional(),
  src: z.enum(["fb"]).optional(),
  id: z
    .union([
      z.string().regex(/^\d{1,25}$/),
      z.string().regex(/^tt\d{5,10}$/),
    ])
    .optional(),
  mid: z
    .union([
      z.string().regex(/^\d{1,25}$/),
      z.string().regex(/^tt\d{5,10}$/),
    ])
    .optional(),
  tid: z
    .union([
      z.string().regex(/^\d{1,25}$/),
      z.string().regex(/^tt\d{5,10}$/),
    ])
    .optional(),
  title: z.string().trim().max(200).optional(),
  year: z.string().trim().max(10).optional(),
  se: z.coerce.number().int().min(0).max(200).optional(),
  ep: z.coerce.number().int().min(0).max(2000).optional(),
  absEp: z.coerce.number().int().min(1).max(5000).optional(),
  u: z.string().trim().url().optional(),
  c: z.string().trim().max(1000).optional(),
  name: z.string().trim().max(200).optional(),
  duration: z.coerce.number().int().min(0).max(36000).optional(),
  size: z.coerce.number().int().min(0).max(10_000_000_000).optional(),
  res: z.coerce.number().int().min(0).max(4320).optional(),
});

type DatasaverParams = z.infer<typeof datasaverQuerySchema>;

function parseDatasaverParams(sp: URLSearchParams) {
  return datasaverQuerySchema.safeParse({
    format: sp.get("format") ?? undefined,
    type: sp.get("type") ?? undefined,
    src: sp.get("src") ?? undefined,
    id: sp.get("id") ?? undefined,
    mid: sp.get("mid") ?? undefined,
    tid: sp.get("tid") ?? undefined,
    title: sp.get("title") ?? undefined,
    year: sp.get("year") ?? undefined,
    se: sp.get("se") ?? sp.get("season") ?? undefined,
    ep: sp.get("ep") ?? sp.get("episode") ?? undefined,
    absEp: sp.get("absEp") ?? undefined,
    u: sp.get("u") ?? undefined,
    c: sp.get("c") ?? undefined,
    name: sp.get("name") ?? undefined,
    duration: sp.get("duration") ?? undefined,
    size: sp.get("size") ?? undefined,
    res: sp.get("res") ?? undefined,
  });
}

function buildDatasaverFilename(options: {
  explicitName?: string;
  title: string;
  type?: "movie" | "tv";
  se?: number;
  ep?: number;
  format: DataSaverFormat;
}): string {
  if (options.explicitName) {
    return sanitizeMediaFilename(options.explicitName, options.format);
  }
  const epTag =
    options.type === "tv" && options.se && options.se > 0 && options.ep && options.ep > 0
      ? ` S${String(options.se).padStart(2, "0")}E${String(options.ep).padStart(2, "0")}`
      : "";
  return sanitizeMediaFilename(
    `${options.title}${epTag} 360p DataSaver`,
    options.format
  );
}

async function resolveLinksWithRetry(
  params: DatasaverParams,
  bypassCache: boolean
) {
  const effectiveId = params.mid || params.id;
  if (!effectiveId) return null;

  let resolved = await resolveMovieboxLinks({
    id: effectiveId,
    type: params.type,
    title: params.title,
    year: params.year,
    se: params.se,
    ep: params.ep,
    absEp: params.absEp,
    allow4k: false,
    bypassCache,
  }).catch(() => null);

  if ((!resolved || resolved.links.length === 0) && !bypassCache) {
    resolved = await resolveMovieboxLinks({
      id: effectiveId,
      type: params.type,
      title: params.title,
      year: params.year,
      se: params.se,
      ep: params.ep,
      absEp: params.absEp,
      allow4k: false,
      bypassCache: true,
    }).catch(() => null);
  }

  return resolved;
}

function buildResolvedDatasaverUrl(options: {
  format: DataSaverFormat;
  type?: "movie" | "tv";
  id?: string;
  tid?: string;
  title: string;
  year?: string;
  se?: number;
  ep?: number;
  absEp?: number;
  durationSeconds?: number | null;
  explicitName?: string;
  source: MovieboxLinkItem;
}): string | null {
  const params = new URLSearchParams({
    format: options.format,
    title: options.title,
  });
  if (options.type) params.set("type", options.type);
  if (options.id) params.set("id", options.id);
  if (options.tid) params.set("tid", options.tid);
  if (options.year) params.set("year", options.year);
  if (options.type === "tv") {
    if (options.se && options.se > 0) params.set("se", String(options.se));
    if (options.ep && options.ep > 0) params.set("ep", String(options.ep));
    if (options.absEp && options.absEp > 0) {
      params.set("absEp", String(options.absEp));
    }
  }
  if (options.durationSeconds && options.durationSeconds > 0) {
    params.set("duration", String(Math.round(options.durationSeconds)));
  }
  if (options.explicitName) params.set("name", options.explicitName);
  if (options.source.url) params.set("u", options.source.url);
  if (options.source.signCookie) params.set("c", options.source.signCookie);
  if (options.source.size > 0) {
    params.set("size", String(Math.round(options.source.size)));
  }

  const candidate = `/api/datasaver?${params.toString()}`;
  return candidate.length <= 3500 ? candidate : null;
}

function extractHostnameLower(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isAllowedFallbackHostUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.origin === PRIMARY_DOWNLOAD_HOST ||
      parsed.origin === SECONDARY_DOWNLOAD_HOST
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function isUpstreamBlockFailure(status: number, reason: string): boolean {
  if (status === 403 || status === 428 || status === 429) return true;
  const lower = reason.toLowerCase();
  return lower.includes("html") || lower.includes("non-media");
}

function buildFallbackDatasaverHref(options: {
  format: DataSaverFormat;
  params: DatasaverParams;
  resolved: BraflixCdnFallbackSuccess;
  durationSeconds?: number | null;
}): string {
  const sp = new URLSearchParams({
    format: options.format,
    type: options.resolved.targetType,
    id: options.resolved.targetId,
    src: "fb",
  });
  if (options.params.title) sp.set("title", options.params.title);
  if (options.params.year) sp.set("year", options.params.year);
  if (options.resolved.targetType === "tv") {
    sp.set("se", String(Math.max(1, options.params.se ?? 1)));
    sp.set("ep", String(Math.max(1, options.params.ep ?? 1)));
  }
  if (options.durationSeconds && options.durationSeconds > 0) {
    sp.set("duration", String(Math.round(options.durationSeconds)));
  }
  if (options.params.name) sp.set("name", options.params.name);
  return `/api/datasaver?${sp.toString()}`;
}

async function openAllowedDatasaverInputStream(options: {
  rawUrl: string;
  signCookie?: string;
  signal: AbortSignal;
}): Promise<
  | { ok: true; stream: ReadableStream<Uint8Array>; isMoviebox: boolean }
  | { ok: false; status: number; reason: string }
> {
  const fallbackUrl = isAllowedFallbackHostUrl(options.rawUrl);
  if (fallbackUrl) {
    try {
      const res = await fetch(fallbackUrl.toString(), {
        method: "GET",
        headers: {
          "User-Agent": DATASAVER_BROWSER_UA,
          Accept: "*/*",
        },
        redirect: "follow",
        signal: options.signal,
      });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("text/html") || ct.includes("application/json")) {
        void res.body?.cancel().catch(() => {});
        return {
          ok: false,
          status: 502,
          reason: "Upstream fallback returned non-media response",
        };
      }
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        return {
          ok: false,
          status: 502,
          reason: `Upstream fallback returned HTTP ${res.status}`,
        };
      }
      return { ok: true, stream: res.body, isMoviebox: false };
    } catch {
      return {
        ok: false,
        status: 502,
        reason: "Upstream fallback stream failed",
      };
    }
  }

  const upstream = await openMovieboxRelayUpstreamStream({
    rawUrl: options.rawUrl,
    signCookie: options.signCookie || undefined,
    signal: options.signal,
  }).catch(() => null);

  if (!upstream || !upstream.ok) {
    return {
      ok: false,
      status: upstream && !upstream.ok ? upstream.status : 502,
      reason:
        upstream && !upstream.ok
          ? upstream.reason
          : "Upstream stream unavailable",
    };
  }

  return { ok: true, stream: upstream.stream, isMoviebox: true };
}

function streamFfmpegSessionResponse(options: {
  req: NextRequest;
  activeSession: {
    firstChunk: Buffer;
    child: ChildProcess;
    stopAll: () => void;
    cancelReader: () => void;
  };
  upstreamAbort: AbortController;
  format: DataSaverFormat;
  safeName: string;
}): NextResponse {
  const { req, activeSession, upstreamAbort, format, safeName } = options;
  req.signal.addEventListener("abort", activeSession.stopAll, { once: true });

  let closed = false;
  let totalEmittedBytes = 0;
  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      const initialSlice =
        activeSession.firstChunk.byteLength > STRICT_DATA_SAVER_MAX_BYTES
          ? activeSession.firstChunk.subarray(0, STRICT_DATA_SAVER_MAX_BYTES)
          : activeSession.firstChunk;
      if (initialSlice.byteLength > 0) {
        totalEmittedBytes += initialSlice.byteLength;
        controller.enqueue(new Uint8Array(initialSlice));
      }
      if (totalEmittedBytes >= STRICT_DATA_SAVER_MAX_BYTES) {
        closed = true;
        req.signal.removeEventListener("abort", activeSession.stopAll);
        activeSession.stopAll();
        controller.close();
        return;
      }

      const stdout = activeSession.child.stdout;
      if (!stdout) {
        controller.close();
        return;
      }

      const onData = (chunk: Buffer) => {
        if (closed) return;
        const remaining = STRICT_DATA_SAVER_MAX_BYTES - totalEmittedBytes;
        if (remaining <= 0) {
          closed = true;
          req.signal.removeEventListener("abort", activeSession.stopAll);
          activeSession.stopAll();
          try {
            controller.close();
          } catch {
            // already closed
          }
          return;
        }

        const outChunk = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
        try {
          totalEmittedBytes += outChunk.byteLength;
          controller.enqueue(new Uint8Array(outChunk));
          if (totalEmittedBytes >= STRICT_DATA_SAVER_MAX_BYTES) {
            closed = true;
            req.signal.removeEventListener("abort", activeSession.stopAll);
            activeSession.stopAll();
            controller.close();
            return;
          }
          if ((controller.desiredSize ?? 1) <= 0) {
            stdout.pause();
          }
        } catch {
          closed = true;
          activeSession.stopAll();
        }
      };

      const onEnd = () => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", activeSession.stopAll);
        upstreamAbort.abort();
        activeSession.cancelReader();
        controller.close();
      };

      const onError = (err: Error) => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", activeSession.stopAll);
        activeSession.stopAll();
        controller.error(err);
      };

      stdout.on("data", onData);
      stdout.once("end", onEnd);
      stdout.once("error", onError);
      activeSession.child.once("close", onEnd);
      stdout.resume();
    },
    pull() {
      if (!closed) {
        activeSession.child.stdout?.resume();
      }
    },
    cancel() {
      closed = true;
      req.signal.removeEventListener("abort", activeSession.stopAll);
      activeSession.stopAll();
    },
  });

  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: format === "mkv" ? "video/x-matroska" : "video/mp4",
    attachmentFilename: safeName,
    acceptRanges: false,
  });

  return new NextResponse(webStream, {
    status: 200,
    headers: outHeaders,
  });
}

async function tryBraflixDatasaverFallback(
  req: NextRequest,
  params: DatasaverParams,
  format: DataSaverFormat,
  resolvedTitleOverride?: string
): Promise<NextResponse | null> {
  const nonSubjectId =
    params.id && !/^\d{13,}$/.test(params.id)
      ? params.id
      : params.mid && !/^\d{13,}$/.test(params.mid)
        ? params.mid
        : undefined;
  const candidateTid = params.tid || nonSubjectId;
  const cleanTitle = !isPlaceholderMovieboxTitle(resolvedTitleOverride)
    ? resolvedTitleOverride!.trim()
    : !isPlaceholderMovieboxTitle(params.title)
      ? params.title!.trim()
      : undefined;

  if (!candidateTid && !cleanTitle) {
    return null;
  }

  const resolved = await resolveBraflixCdnFallbackUrl({
    tid: candidateTid,
    title: cleanTitle,
    year: params.year,
    type: params.type,
    se: params.se,
    ep: params.ep,
    quality: "360p",
    format,
    explicitName: params.name,
    signal: req.signal,
  }).catch(() => ({ ok: false as const }));

  if (!resolved.ok) {
    return null;
  }

  const parsedContentLen = resolved.contentLength
    ? Number.parseInt(resolved.contentLength, 10)
    : 0;
  const knownSize =
    (Number.isFinite(parsedContentLen) && parsedContentLen > 0
      ? parsedContentLen
      : 0) || resolved.matchedSize;

  const maxDirectSize =
    format === "mkv" ? MAX_MKV_REMUX_SOURCE_BYTES : STRICT_DATA_SAVER_MAX_BYTES;
  const alreadyUnder200Mb = knownSize > 0 && knownSize <= maxDirectSize;

  const ffmpegBin = getFfmpegPathOrNull();
  const canTranscodePersistently = !alreadyUnder200Mb && Boolean(ffmpegBin);

  const effectiveDuration =
    params.duration && params.duration > 0
      ? params.duration
      : resolved.runtimeSeconds;

  if (canTranscodePersistently && ffmpegBin) {
    const plan = computeDataSaver360Plan({
      durationSeconds: effectiveDuration,
      format,
      direct360Stream: null,
    });
    const safeName = buildDatasaverFilename({
      explicitName: params.name,
      title: cleanTitle || params.title || resolved.targetId,
      type: resolved.targetType,
      se: params.se,
      ep: params.ep,
      format,
    });

    if (req.method.toUpperCase() === "HEAD") {
      const outHeaders = new Headers(CORS_HEADERS);
      applyChunkedStreamingHeaders(outHeaders, {
        contentType: format === "mkv" ? "video/x-matroska" : "video/mp4",
        attachmentFilename: safeName,
        acceptRanges: false,
      });
      if (plan.estimatedBytes > 0) {
        applySafeContentLengthHeader(outHeaders, String(plan.estimatedBytes));
      }
      outHeaders.set(
        "X-Resolved-Download-Url",
        buildFallbackDatasaverHref({
          format,
          params,
          resolved,
          durationSeconds: effectiveDuration,
        })
      );
      return new NextResponse(null, { status: 200, headers: outHeaders });
    }

    if (req.signal.aborted) {
      return NextResponse.json(
        { error: "Client aborted download", code: 499 },
        { status: 499, headers: CORS_HEADERS }
      );
    }

    const upstreamAbort = new AbortController();
    const onAbort = () => upstreamAbort.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });

    let ffSession = await startFfmpegProcessAndWaitFirstChunk({
      ffmpegBin,
      inputMode: "pipe",
      sourceUrl: resolved.cdnUrl,
      plan,
      reqSignal: req.signal,
      upstreamAbort,
    });

    if (!ffSession.ok && !req.signal.aborted) {
      const altHost =
        resolved.host === PRIMARY_DOWNLOAD_HOST
          ? SECONDARY_DOWNLOAD_HOST
          : PRIMARY_DOWNLOAD_HOST;
      const altUrl = rewriteUrlHost(resolved.cdnUrl, altHost);
      const altAbort = new AbortController();
      const onAltAbort = () => altAbort.abort();
      req.signal.addEventListener("abort", onAltAbort, { once: true });
      ffSession = await startFfmpegProcessAndWaitFirstChunk({
        ffmpegBin,
        inputMode: "pipe",
        sourceUrl: altUrl,
        plan,
        reqSignal: req.signal,
        upstreamAbort: altAbort,
      });
      req.signal.removeEventListener("abort", onAltAbort);
    }

    if (!ffSession.ok && !req.signal.aborted && !isStaticFfmpegBinary(ffmpegBin)) {
      const urlAbort = new AbortController();
      const onUrlAbort = () => urlAbort.abort();
      req.signal.addEventListener("abort", onUrlAbort, { once: true });
      ffSession = await startFfmpegProcessAndWaitFirstChunk({
        ffmpegBin,
        inputMode: "url",
        sourceUrl: resolved.cdnUrl,
        plan,
        reqSignal: req.signal,
        upstreamAbort: urlAbort,
      });
      req.signal.removeEventListener("abort", onUrlAbort);
    }

    req.signal.removeEventListener("abort", onAbort);
    if (ffSession.ok) {
      return streamFfmpegSessionResponse({
        req,
        activeSession: ffSession,
        upstreamAbort,
        format,
        safeName,
      });
    }
    upstreamAbort.abort();
    return NextResponse.json(
      { error: ffSession.error, code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }

  // Strictly refuse to redirect/passthrough any fallback file unless verified <= 199 MB
  if (!alreadyUnder200Mb) {
    return NextResponse.json(
      {
        error:
          "Cannot enforce <= 200 MB Data Saver limit without FFmpeg for this stream size",
        code: 503,
      },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  if (req.method.toUpperCase() === "HEAD") {
    const outHeaders = new Headers(CORS_HEADERS);
    applyChunkedStreamingHeaders(outHeaders, {
      contentType: resolved.contentType,
      attachmentFilename: resolved.filename,
      acceptRanges: true,
    });
    applySafeContentLengthHeader(
      outHeaders,
      resolved.contentLength || String(knownSize)
    );

    const fileParams = new URLSearchParams({
      type: resolved.targetType,
      id: resolved.targetId,
      quality: "360p",
      format,
    });
    if (resolved.targetType === "tv") {
      fileParams.set("se", String(Math.max(1, params.se ?? 1)));
      fileParams.set("ep", String(Math.max(1, params.ep ?? 1)));
    }
    if (format === "mp4") {
      fileParams.set("sub", "none");
    }
    outHeaders.set("X-Resolved-Download-Url", `/api/file?${fileParams.toString()}`);

    return new NextResponse(null, { status: 200, headers: outHeaders });
  }

  return new NextResponse(null, {
    status: 302,
    headers: {
      ...CORS_HEADERS,
      Location: resolved.cdnUrl,
      "Cache-Control": "no-store",
    },
  });
}

function buildOrderedDatasaverCandidates(
  candidateLinks: MovieboxLinkItem[],
  preferred: MovieboxLinkItem
): MovieboxLinkItem[] {
  const rank = (l: MovieboxLinkItem): number => {
    let score = 0;
    if (l.direct) score += 1000;
    if (
      l.resolution > 0 &&
      l.resolution <= 360 &&
      l.size > 0 &&
      l.size <= STRICT_DATA_SAVER_MAX_BYTES
    ) {
      score += 800;
    } else if (l.resolution === 360) {
      score += 650;
    } else if (l.resolution > 0 && l.resolution < 360) {
      score += 600;
    } else if (l.resolution === 480) {
      score += 500;
    } else if (l.resolution === 720) {
      score += 400;
    } else if (l.resolution === 1080) {
      score += 200;
    }
    return score;
  };

  const ordered = [
    preferred,
    ...[...candidateLinks].sort((a, b) => rank(b) - rank(a)),
  ];
  return ordered.filter(
    (item, idx, arr) => arr.findIndex((other) => other.url === item.url) === idx
  );
}

async function probeDatasaverCandidate(options: {
  candidate: MovieboxLinkItem;
  signal: AbortSignal;
}): Promise<{ ok: true; size: number } | { ok: false; status: number; error: string }> {
  const check = await assertSafeMovieboxRelayUrl(options.candidate.url);
  if (!check.ok) {
    return { ok: false, status: check.status, error: check.reason };
  }

  // Probe ONLY this exact URL (without passing mid/mtitle so openMovieboxRelayResponse does not recursively re-resolve)
  const headParams = new URLSearchParams({ u: check.url.toString() });
  if (options.candidate.signCookie) {
    headParams.set("c", options.candidate.signCookie);
  }

  const probe = await openMovieboxRelayResponse({
    searchParams: headParams,
    method: "HEAD",
    rangeHeader: null,
    mode: "download",
    signal: options.signal,
  });

  if (!probe.ok) {
    return { ok: false, status: probe.status, error: probe.error };
  }

  void probe.upstreamRes.body?.cancel().catch(() => {});
  const probeSize =
    Number.parseInt(
      probe.safeContentLength || probe.rawContentLength || "0",
      10
    ) ||
    options.candidate.size ||
    0;
  return { ok: true, size: probeSize };
}

async function createPassthroughWebResponse(options: {
  status?: 200 | 206;
  stream: ReadableStream<Uint8Array>;
  upstreamAbort: AbortController;
  reqSignal: AbortSignal;
  onAbort: () => void;
  safeName: string;
  rawContentLength?: string | null;
  contentRange?: string | null;
  acceptRanges?: string;
}): Promise<NextResponse> {
  const status: 200 | 206 = options.status === 206 ? 206 : 200;
  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: "video/mp4",
    attachmentFilename: options.safeName,
    acceptRanges: true,
  });
  if (options.contentRange) {
    outHeaders.set("Content-Range", options.contentRange);
  }
  outHeaders.set("Accept-Ranges", options.acceptRanges || "bytes");

  const safeContentLength = shouldIncludeContentLength({
    method: "GET",
    status,
    rawContentLength: options.rawContentLength ?? null,
    contentRange: options.contentRange ?? null,
  });
  applySafeContentLengthHeader(outHeaders, safeContentLength);

  // For small bounded 206 ranges <= 4 MiB, return Uint8Array so NextResponse preserves Content-Length cleanly
  const maxBufferedBytes = 4 * 1024 * 1024;
  if (
    status === 206 &&
    safeContentLength &&
    Number(safeContentLength) <= maxBufferedBytes
  ) {
    const reader = options.stream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          if (totalBytes + value.byteLength > maxBufferedBytes) {
            const sliceLen = maxBufferedBytes - totalBytes;
            if (sliceLen > 0) {
              chunks.push(value.subarray(0, sliceLen));
              totalBytes += sliceLen;
            }
            options.upstreamAbort.abort();
            void reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
          totalBytes += value.byteLength;
        }
      }
    } finally {
      options.reqSignal.removeEventListener("abort", options.onAbort);
    }

    const joined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const part of chunks) {
      joined.set(part, offset);
      offset += part.byteLength;
    }
    applySafeContentLengthHeader(outHeaders, String(joined.byteLength));
    return new NextResponse(joined, {
      status: 206,
      headers: outHeaders,
    });
  }

  const reader = options.stream.getReader();
  let totalEmittedBytes = 0;
  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const remaining = STRICT_DATA_SAVER_MAX_BYTES - totalEmittedBytes;
        if (remaining <= 0) {
          options.reqSignal.removeEventListener("abort", options.onAbort);
          options.upstreamAbort.abort();
          void reader.cancel().catch(() => {});
          controller.close();
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          options.reqSignal.removeEventListener("abort", options.onAbort);
          controller.close();
          return;
        }
        if (value && value.byteLength > 0) {
          const outSlice =
            value.byteLength > remaining ? value.subarray(0, remaining) : value;
          totalEmittedBytes += outSlice.byteLength;
          controller.enqueue(outSlice);
          if (totalEmittedBytes >= STRICT_DATA_SAVER_MAX_BYTES) {
            options.reqSignal.removeEventListener("abort", options.onAbort);
            options.upstreamAbort.abort();
            void reader.cancel().catch(() => {});
            controller.close();
          }
        }
      } catch (err) {
        options.reqSignal.removeEventListener("abort", options.onAbort);
        options.upstreamAbort.abort();
        controller.error(err);
      }
    },
    cancel() {
      options.reqSignal.removeEventListener("abort", options.onAbort);
      options.upstreamAbort.abort();
      void reader.cancel().catch(() => {});
    },
  });

  return new NextResponse(webStream, {
    status,
    headers: outHeaders,
  });
}

function getUpstreamReportedTotalBytes(upstream: {
  rawContentLength?: string | null;
  contentRange?: string | null;
}): number {
  const parsedRange = parseContentRangeHeader(upstream.contentRange);
  if (parsedRange?.total && parsedRange.total > 0) {
    return parsedRange.total;
  }
  const len = upstream.rawContentLength
    ? Number.parseInt(upstream.rawContentLength, 10)
    : 0;
  return Number.isFinite(len) && len > 0 ? len : 0;
}

async function tryPassthroughSmallMp4(options: {
  candidateLinks: MovieboxLinkItem[];
  safeName: string;
  rangeHeader?: string | null;
  reqSignal: AbortSignal;
}): Promise<NextResponse | null> {
  const smallCandidates = options.candidateLinks
    .filter((l) => l.direct && (l.size === 0 || l.size <= STRICT_DATA_SAVER_MAX_BYTES))
    .sort((a, b) => a.size - b.size);
  if (smallCandidates.length === 0) return null;

  for (const smallMp4 of smallCandidates) {
    const smallCheck = await assertSafeMovieboxRelayUrl(smallMp4.url);
    if (!smallCheck.ok) continue;

    const upstreamAbort = new AbortController();
    const onAbort = () => upstreamAbort.abort();
    options.reqSignal.addEventListener("abort", onAbort, { once: true });

    try {
      const upstream = await openMovieboxRelayUpstreamStream({
        rawUrl: smallCheck.url.toString(),
        signCookie: smallMp4.signCookie || undefined,
        range: options.rangeHeader ?? null,
        signal: upstreamAbort.signal,
      });
      if (!upstream.ok) {
        options.reqSignal.removeEventListener("abort", onAbort);
        upstreamAbort.abort();
        continue;
      }

      const actualTotal = getUpstreamReportedTotalBytes(upstream);
      if (
        (smallMp4.size === 0 && actualTotal <= 0) ||
        actualTotal > STRICT_DATA_SAVER_MAX_BYTES
      ) {
        options.reqSignal.removeEventListener("abort", onAbort);
        void upstream.stream.cancel().catch(() => {});
        upstreamAbort.abort();
        continue;
      }

      return await createPassthroughWebResponse({
        status: upstream.status,
        stream: upstream.stream,
        upstreamAbort,
        reqSignal: options.reqSignal,
        onAbort,
        safeName: options.safeName,
        rawContentLength: upstream.rawContentLength,
        contentRange: upstream.contentRange,
        acceptRanges: upstream.acceptRanges,
      });
    } catch {
      options.reqSignal.removeEventListener("abort", onAbort);
      upstreamAbort.abort();
    }
  }

  return null;
}

async function startFfmpegProcessAndWaitFirstChunk(options: {
  ffmpegBin: string;
  inputMode: "pipe" | "url";
  sourceUrl: string;
  signCookie?: string;
  plan: DataSaverPlan;
  reqSignal: AbortSignal;
  upstreamAbort: AbortController;
}): Promise<
  | {
      ok: true;
      firstChunk: Buffer;
      child: ChildProcess;
      stopAll: () => void;
      cancelReader: () => void;
    }
  | { ok: false; status?: number; error: string }
> {
  let inputReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  if (options.inputMode === "pipe") {
    const upstream = await openAllowedDatasaverInputStream({
      rawUrl: options.sourceUrl,
      signCookie: options.signCookie || undefined,
      signal: options.upstreamAbort.signal,
    }).catch(() => null);

    if (!upstream || !upstream.ok) {
      return {
        ok: false,
        status: upstream && !upstream.ok ? upstream.status : 502,
        error:
          upstream && !upstream.ok
            ? upstream.reason
            : "Upstream stream unavailable",
      };
    }
    inputReader = upstream.stream.getReader();
  }

  const isBraflixFallback = isAllowedFallbackHostUrl(options.sourceUrl) !== null;
  const args = buildFfmpegDataSaverArgs({
    inputUrl: options.inputMode === "pipe" ? "pipe:0" : options.sourceUrl,
    headersRaw:
      options.inputMode === "url"
        ? isBraflixFallback
          ? `User-Agent: ${DATASAVER_BROWSER_UA}\r\n`
          : buildMovieboxFfmpegHeaders(options.signCookie || undefined)
        : undefined,
    plan: options.plan,
  });

  const child = spawn(options.ffmpegBin, args, {
    stdio: [options.inputMode === "pipe" ? "pipe" : "ignore", "pipe", "pipe"],
  });

  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
  });

  let stopped = false;
  const cancelReader = () => {
    if (inputReader) {
      void inputReader.cancel().catch(() => {});
    }
  };
  const stopAll = () => {
    if (stopped) return;
    stopped = true;
    options.upstreamAbort.abort();
    cancelReader();
    if (!child.killed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already-dead process
      }
    }
  };

  if (options.inputMode === "pipe" && inputReader) {
    child.stdin?.on("error", () => {
      options.upstreamAbort.abort();
      cancelReader();
    });

    void (async () => {
      try {
        while (!stopped && inputReader) {
          const { done, value } = await inputReader.read();
          if (done) {
            child.stdin?.end();
            break;
          }
          if (value && child.stdin && !child.stdin.destroyed) {
            const canContinue = child.stdin.write(value);
            if (!canContinue) {
              await new Promise<void>((resolve) => {
                const onDrain = () => {
                  child.stdin?.off("close", onDrain);
                  resolve();
                };
                child.stdin?.once("drain", onDrain);
                child.stdin?.once("close", onDrain);
              });
            }
          }
        }
      } catch {
        try {
          child.stdin?.end();
        } catch {
          // ignore
        }
      }
    })();
  }

  const initial = await new Promise<
    | { ok: true; firstChunk: Buffer }
    | { ok: false; error: string }
  >((resolve) => {
    let settled = false;
    const startupTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        stopAll();
        resolve({ ok: false, error: "FFmpeg stream startup timed out" });
      }
    }, 20_000);

    const cleanupStartup = () => {
      clearTimeout(startupTimer);
      child.stdout?.off("data", onFirstData);
      child.off("close", onEarlyClose);
      child.off("error", onSpawnError);
      options.reqSignal.removeEventListener("abort", onEarlyAbort);
    };

    const onFirstData = (chunk: Buffer) => {
      if (settled || chunk.length === 0) return;
      settled = true;
      child.stdout?.pause();
      cleanupStartup();
      resolve({ ok: true, firstChunk: chunk });
    };

    const onEarlyClose = (
      code: number | null,
      signal: NodeJS.Signals | null
    ) => {
      if (settled) return;
      settled = true;
      cleanupStartup();
      resolve({
        ok: false,
        error:
          stderrTail.trim() ||
          `FFmpeg exited with code ${code ?? "null"}${signal ? ` (${signal})` : ""}`,
      });
    };

    const onSpawnError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupStartup();
      resolve({ ok: false, error: err.message || "Failed to launch FFmpeg" });
    };

    const onEarlyAbort = () => {
      if (settled) return;
      settled = true;
      cleanupStartup();
      stopAll();
      resolve({ ok: false, error: "Client aborted download" });
    };

    child.stdout?.on("data", onFirstData);
    child.on("close", onEarlyClose);
    child.on("error", onSpawnError);
    options.reqSignal.addEventListener("abort", onEarlyAbort, { once: true });
  });

  if (!initial.ok) {
    stopAll();
    return initial;
  }

  return {
    ok: true,
    firstChunk: initial.firstChunk,
    child,
    stopAll,
    cancelReader,
  };
}

function serveDataSaverJobDownload(
  req: NextRequest,
  job: DataSaverJobRecord
): NextResponse {
  if (job.state !== "done" || !job.filePath || !fs.existsSync(job.filePath)) {
    return NextResponse.json(
      { error: "Prepared Data Saver file is not ready yet", code: 409 },
      { status: 409, headers: CORS_HEADERS }
    );
  }

  const stat = fs.statSync(job.filePath);
  if (stat.size <= 0) {
    return NextResponse.json(
      { error: "Prepared Data Saver file is empty", code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }
  if (stat.size > STRICT_DATA_SAVER_MAX_BYTES) {
    return NextResponse.json(
      { error: "Prepared file exceeded strict 200 MB limit", code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }

  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: job.format === "mkv" ? "video/x-matroska" : "video/mp4",
    attachmentFilename: job.filename,
    acceptRanges: true,
  });

  if (req.method.toUpperCase() === "HEAD") {
    const safeLen = shouldIncludeContentLength({
      method: "HEAD",
      status: 200,
      rawContentLength: stat.size,
    });
    applySafeContentLengthHeader(outHeaders, safeLen);
    return new NextResponse(null, { status: 200, headers: outHeaders });
  }

  const rangeHeader = req.headers.get("range");
  let start = 0;
  let end = stat.size - 1;
  let status: 200 | 206 = 200;

  if (rangeHeader) {
    const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
    if (m) {
      const parsedStart = Number.parseInt(m[1], 10);
      const parsedEnd = m[2] ? Number.parseInt(m[2], 10) : stat.size - 1;
      if (
        !Number.isFinite(parsedStart) ||
        parsedStart >= stat.size ||
        !Number.isFinite(parsedEnd) ||
        parsedEnd < parsedStart
      ) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            ...CORS_HEADERS,
            "Content-Range": `bytes */${stat.size}`,
          },
        });
      }
      start = parsedStart;
      end = Math.min(stat.size - 1, parsedEnd);
      status = 206;
      outHeaders.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    }
  }

  const safeLen = shouldIncludeContentLength({
    method: "GET",
    status,
    rawContentLength: end - start + 1,
    contentRange: outHeaders.get("content-range"),
  });
  applySafeContentLengthHeader(outHeaders, safeLen);

  const chunkLen = end - start + 1;
  if (status === 206 && safeLen && chunkLen > 0 && chunkLen <= 4 * 1024 * 1024) {
    const buf = Buffer.allocUnsafe(chunkLen);
    const fd = fs.openSync(job.filePath, "r");
    try {
      fs.readSync(fd, buf, 0, chunkLen, start);
    } finally {
      fs.closeSync(fd);
    }
    applySafeContentLengthHeader(outHeaders, String(chunkLen));
    return new NextResponse(new Uint8Array(buf), {
      status: 206,
      headers: outHeaders,
    });
  }

  const nodeStream = fs.createReadStream(job.filePath, { start, end });
  const destroyStream = () => {
    if (!nodeStream.destroyed) nodeStream.destroy();
  };
  req.signal.addEventListener("abort", destroyStream, { once: true });
  nodeStream.once("close", () => req.signal.removeEventListener("abort", destroyStream));

  const rawWebStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  const reader = rawWebStream.getReader();
  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (err) {
        destroyStream();
        controller.error(err);
      }
    },
    cancel() {
      destroyStream();
      void reader.cancel().catch(() => {});
    },
  });

  return new NextResponse(webStream, {
    status,
    headers: outHeaders,
  });
}

function handleDataSaverJobLookup(req: NextRequest): NextResponse | null {
  const jobId = req.nextUrl.searchParams.get("jobId")?.trim();
  if (!jobId) return null;

  if (!/^[a-f0-9]{16,48}$/i.test(jobId)) {
    return NextResponse.json(
      { error: "Invalid jobId", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const job = getDataSaverJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: "Data Saver job not found or expired", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  if (req.nextUrl.searchParams.get("download") === "1") {
    return serveDataSaverJobDownload(req, job);
  }

  if (req.method.toUpperCase() === "HEAD") {
    return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
  }

  return NextResponse.json(
    {
      state: job.state,
      progress: job.progress,
      url: job.url,
      error: job.error ?? null,
      fileSize: job.fileSize ?? null,
    },
    { status: 200, headers: CORS_HEADERS }
  );
}

export async function HEAD(req: NextRequest) {
  if ((isServerlessDeployment() || !getFfmpegPathOrNull()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req, { timeoutMs: 12_000 });
      if (proxied && proxied.status < 500) return proxied;
    } catch {
      // Fall back to local passthrough/Braflix logic if remote remux host is unreachable
    }
  }

  const jobResponse = handleDataSaverJobLookup(req);
  if (jobResponse) return jobResponse;

  const parsed = parseDatasaverParams(req.nextUrl.searchParams);
  const effectiveId = parsed.success
    ? parsed.data.mid || parsed.data.id || parsed.data.tid
    : undefined;

  if (!parsed.success || (!effectiveId && !parsed.data.u)) {
    return NextResponse.json(
      { error: "Invalid Data Saver parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const format: DataSaverFormat = parsed.data.format ?? "mp4";

  if (parsed.data.src === "fb") {
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) {
      return directFallback;
    }
  }

  let resolvedTitle = !isPlaceholderMovieboxTitle(parsed.data.title)
    ? parsed.data.title!
    : "moviebox-video";
  let durationSeconds: number | null = parsed.data.duration ?? null;
  let candidateLinks: MovieboxLinkItem[] = [];
  let alreadyProbedVerified = false;
  let verifiedSource: MovieboxLinkItem | null = null;
  let lastProbeError: { status: number; error: string } | null = null;
  let didRefreshLinks = false;
  const blockedHosts = new Set<string>();

  if (parsed.data.u) {
    const check = await assertSafeMovieboxRelayUrl(parsed.data.u);
    if (!check.ok) {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        { error: check.reason, code: check.status },
        { status: check.status, headers: CORS_HEADERS }
      );
    }

    const directCandidate: MovieboxLinkItem = {
      id: "direct-u",
      quality: "480p",
      resolution:
        parsed.data.size && parsed.data.size > 0 && parsed.data.size <= STRICT_DATA_SAVER_MAX_BYTES
          ? 360
          : 480,
      codec: "H264",
      url: check.url.toString(),
      size: parsed.data.size || 0,
      sizeLabel: "Unknown",
      direct: /\.mp4(\?|$)/i.test(check.url.pathname),
      signCookie: parsed.data.c || "",
      streamUrl: "",
      downloadUrl: "",
    };

    const probe = await probeDatasaverCandidate({
      candidate: directCandidate,
      signal: req.signal,
    });

    if (probe.ok) {
      alreadyProbedVerified = true;
      verifiedSource = {
        ...directCandidate,
        size: probe.size || directCandidate.size,
        resolution:
          probe.size > 0 && probe.size <= STRICT_DATA_SAVER_MAX_BYTES
            ? 360
            : directCandidate.resolution,
      };
      candidateLinks = [verifiedSource];
    } else if (effectiveId) {
      lastProbeError = { status: probe.status, error: probe.error };
      if (isUpstreamBlockFailure(probe.status, probe.error)) {
        blockedHosts.add(check.url.hostname.toLowerCase());
      }
      didRefreshLinks = true;
      const fresh = await resolveLinksWithRetry(parsed.data, true);
      if (fresh && fresh.links.length > 0) {
        resolvedTitle = fresh.title || resolvedTitle;
        durationSeconds = durationSeconds || fresh.durationSeconds;
        candidateLinks = fresh.links;
      } else {
        const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
        if (directFallback) return directFallback;
        return NextResponse.json(
          { error: probe.error, code: probe.status },
          { status: probe.status, headers: CORS_HEADERS }
        );
      }
    } else {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        { error: probe.error, code: probe.status },
        { status: probe.status, headers: CORS_HEADERS }
      );
    }
  } else if (effectiveId) {
    const resolved = await resolveLinksWithRetry(parsed.data, false);
    if (!resolved || resolved.links.length === 0) {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        { error: "No MovieBox video stream found for Data Saver 360p", code: 404 },
        { status: 404, headers: CORS_HEADERS }
      );
    }
    resolvedTitle = resolved.title || resolvedTitle;
    durationSeconds = durationSeconds || resolved.durationSeconds;
    candidateLinks = resolved.links;
  }

  let { source, direct360Stream } = selectSourceForDataSaver360(candidateLinks);
  if (!source) {
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) return directFallback;
    return NextResponse.json(
      { error: "No compatible video source found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  // Verify upstream CDN URL is reachable on HEAD without stalling across already-blocked hosts
  if (!alreadyProbedVerified) {
    const probeCandidates = async (links: MovieboxLinkItem[], preferred: MovieboxLinkItem) => {
      const ordered = buildOrderedDatasaverCandidates(links, preferred).slice(0, 2);
      for (const cand of ordered) {
        const host = extractHostnameLower(cand.url);
        if (host && blockedHosts.has(host)) {
          continue;
        }
        const res = await probeDatasaverCandidate({
          candidate: cand,
          signal: req.signal,
        });
        if (res.ok) {
          return {
            ...cand,
            size: res.size || cand.size,
          };
        }
        lastProbeError = { status: res.status, error: res.error };
        if (host && isUpstreamBlockFailure(res.status, res.error)) {
          blockedHosts.add(host);
        }
      }
      return null;
    };

    verifiedSource = await probeCandidates(candidateLinks, source);
    if (!verifiedSource && effectiveId && !didRefreshLinks && !req.signal.aborted) {
      didRefreshLinks = true;
      const fresh = await resolveLinksWithRetry(parsed.data, true);
      if (fresh && fresh.links.length > 0) {
        resolvedTitle = fresh.title || resolvedTitle;
        durationSeconds = durationSeconds || fresh.durationSeconds;
        candidateLinks = fresh.links;
        const freshPicked = selectSourceForDataSaver360(candidateLinks);
        if (freshPicked.source) {
          verifiedSource = await probeCandidates(candidateLinks, freshPicked.source);
        }
      }
    }

    if (!verifiedSource) {
      const directFallback = await tryBraflixDatasaverFallback(
        req,
        parsed.data,
        format,
        resolvedTitle
      );
      if (directFallback) return directFallback;
      return NextResponse.json(
        {
          error:
            lastProbeError?.error ||
            "Upstream MovieBox stream timed out or is unavailable right now",
          code: lastProbeError?.status || 502,
        },
        { status: lastProbeError?.status || 502, headers: CORS_HEADERS }
      );
    }

    source = verifiedSource;
    const isVerifiedMp4 = /\.mp4(\?|$)/i.test(source.url) || source.direct;
    if (
      source.resolution > 0 &&
      source.resolution <= 360 &&
      source.size > 0 &&
      source.size <= STRICT_DATA_SAVER_MAX_BYTES
    ) {
      direct360Stream = {
        size: source.size,
        codec: source.codec,
        isMp4: isVerifiedMp4,
      };
    } else {
      direct360Stream = null;
    }
  }

  const plan = computeDataSaver360Plan({
    durationSeconds,
    format,
    direct360Stream,
  });

  if (plan.strategy !== "passthrough" && !getFfmpegPathOrNull()) {
    const hasSmallMp4Fallback =
      format === "mp4" &&
      candidateLinks.some(
        (l) => l.direct && l.size > 0 && l.size <= STRICT_DATA_SAVER_MAX_BYTES
      );
    if (!hasSmallMp4Fallback) {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        {
          error:
            "FFmpeg binary is unavailable on this runtime for 360p Data Saver transcoding",
          code: 503,
        },
        { status: 503, headers: CORS_HEADERS }
      );
    }
  }

  const safeName = buildDatasaverFilename({
    explicitName: parsed.data.name,
    title: resolvedTitle,
    type: parsed.data.type,
    se: parsed.data.se,
    ep: parsed.data.ep,
    format,
  });

  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: format === "mkv" ? "video/x-matroska" : "video/mp4",
    attachmentFilename: safeName,
    acceptRanges: plan.strategy === "passthrough",
  });
  if (plan.estimatedBytes > 0) {
    applySafeContentLengthHeader(outHeaders, String(plan.estimatedBytes));
  }

  const resolvedDownloadUrl = buildResolvedDatasaverUrl({
    format,
    type: parsed.data.type,
    id: effectiveId,
    tid: parsed.data.tid,
    title: resolvedTitle,
    year: parsed.data.year,
    se: parsed.data.se,
    ep: parsed.data.ep,
    absEp: parsed.data.absEp,
    durationSeconds,
    explicitName: parsed.data.name,
    source,
  });
  if (resolvedDownloadUrl) {
    outHeaders.set("X-Resolved-Download-Url", resolvedDownloadUrl);
  }

  return new NextResponse(null, { status: 200, headers: outHeaders });
}

export async function POST(req: NextRequest) {
  if ((isServerlessDeployment() || !getFfmpegPathOrNull()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req, { timeoutMs: 12_000 });
      if (proxied && proxied.status < 500) return proxied;
    } catch {
      // Fall back to local serverless logic if remote remux host is unreachable
    }
  }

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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Malformed JSON payload", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const parsed = datasaverQuerySchema.safeParse(body);
  const effectiveId = parsed.success
    ? parsed.data.mid || parsed.data.id || parsed.data.tid
    : undefined;

  if (!parsed.success || (!effectiveId && !parsed.data.u)) {
    return NextResponse.json(
      { error: "Invalid Data Saver parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const format: DataSaverFormat = parsed.data.format ?? "mp4";
  const nonSubjectId =
    parsed.data.id && !/^\d{13,}$/.test(parsed.data.id)
      ? parsed.data.id
      : parsed.data.mid && !/^\d{13,}$/.test(parsed.data.mid)
        ? parsed.data.mid
        : undefined;
  const candidateTid = parsed.data.tid || nonSubjectId;
  const urlDigest = parsed.data.u
    ? crypto.createHash("sha256").update(parsed.data.u).digest("hex").slice(0, 16)
    : "u";
  const cacheKey = `${format}:${parsed.data.type || "movie"}:${candidateTid || effectiveId || urlDigest}:${parsed.data.se || 0}:${parsed.data.ep || 0}:${parsed.data.absEp || 0}`;

  // Fast-path: return finished or in-progress Data Saver job immediately
  const cachedJob = findReusableDataSaverJob(cacheKey);
  if (cachedJob) {
    if (cachedJob.state === "done" && cachedJob.url) {
      return NextResponse.json(
        {
          jobId: cachedJob.jobId,
          state: "done",
          progress: 100,
          url: cachedJob.url,
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }
    return NextResponse.json(
      {
        jobId: cachedJob.jobId,
        state: "preparing",
        progress: cachedJob.progress,
      },
      { status: 202, headers: CORS_HEADERS }
    );
  }

  let resolvedTitle = !isPlaceholderMovieboxTitle(parsed.data.title)
    ? parsed.data.title!
    : "moviebox-video";
  let durationSeconds: number | null = parsed.data.duration ?? null;
  let candidateLinks: MovieboxLinkItem[] = [];

  if (parsed.data.u && parsed.data.src !== "fb") {
    const check = await assertSafeMovieboxRelayUrl(parsed.data.u);
    if (check.ok) {
      const passedRes =
        parsed.data.res && parsed.data.res > 0
          ? parsed.data.res
          : parsed.data.size &&
              parsed.data.size > 0 &&
              parsed.data.size <= STRICT_DATA_SAVER_MAX_BYTES
            ? 360
            : 480;
      candidateLinks = [
        {
          id: "direct-u",
          quality: `${passedRes}p`,
          resolution: passedRes,
          codec: "H264",
          url: check.url.toString(),
          size: parsed.data.size || 0,
          sizeLabel: "Unknown",
          direct: /\.mp4(\?|$)/i.test(check.url.pathname),
          signCookie: parsed.data.c || "",
          streamUrl: "",
          downloadUrl: "",
        },
      ];
    }
  }

  if (candidateLinks.length === 0 && effectiveId && parsed.data.src !== "fb") {
    const resolved = await resolveLinksWithRetry(parsed.data, false);
    if (resolved && resolved.links.length > 0) {
      resolvedTitle = resolved.title || resolvedTitle;
      durationSeconds = durationSeconds || resolved.durationSeconds;
      candidateLinks = resolved.links;
    }
  }

  const cleanFallbackTitle = !isPlaceholderMovieboxTitle(resolvedTitle)
    ? resolvedTitle.trim()
    : !isPlaceholderMovieboxTitle(parsed.data.title)
      ? parsed.data.title!.trim()
      : undefined;

  const resolveBraflixCand = async (): Promise<BraflixCdnFallbackSuccess | null> => {
    if (!candidateTid && !cleanFallbackTitle) return null;
    const res = await resolveBraflixCdnFallbackUrl({
      tid: candidateTid,
      title: cleanFallbackTitle,
      year: parsed.data.year,
      type: parsed.data.type,
      se: parsed.data.se,
      ep: parsed.data.ep,
      quality: "360p",
      format,
      explicitName: parsed.data.name,
    }).catch(() => ({ ok: false as const }));
    return res.ok ? res : null;
  };

  let braflixRes: BraflixCdnFallbackSuccess | null = null;
  if (parsed.data.src === "fb" || candidateLinks.length === 0) {
    braflixRes = await resolveBraflixCand();
  }

  const safeName = buildDatasaverFilename({
    explicitName: parsed.data.name,
    title: resolvedTitle,
    type: parsed.data.type,
    se: parsed.data.se,
    ep: parsed.data.ep,
    format,
  });

  // Evaluate primary selection for fast zero-wait progressive isom MP4 passthrough
  const picked = selectSourceForDataSaver360(candidateLinks);
  if (picked.source) {
    let initialPlan = computeDataSaver360Plan({
      durationSeconds,
      format,
      sourceResolution: picked.source.resolution,
      direct360Stream: picked.direct360Stream,
    });

    if (initialPlan.strategy === "passthrough") {
      const headerProbe = await probeUrlIsFragmentedMp4({
        url: picked.source.url,
        signCookie: picked.source.signCookie || undefined,
        signal: req.signal,
      });

      const verifiedTotalOk =
        headerProbe.size === null || headerProbe.size <= STRICT_DATA_SAVER_MAX_BYTES;

      if (headerProbe.ok && !headerProbe.fragmented && verifiedTotalOk) {
        const directUrl = buildResolvedDatasaverUrl({
          format,
          type: parsed.data.type,
          id: effectiveId,
          tid: parsed.data.tid,
          title: resolvedTitle,
          year: parsed.data.year,
          se: parsed.data.se,
          ep: parsed.data.ep,
          absEp: parsed.data.absEp,
          durationSeconds,
          explicitName: parsed.data.name,
          source: picked.source,
        });
        if (directUrl) {
          return NextResponse.json(
            { jobId: "direct", state: "done", progress: 100, url: directUrl },
            { status: 200, headers: CORS_HEADERS }
          );
        }
      }

      if (headerProbe.ok && headerProbe.fragmented && verifiedTotalOk) {
        initialPlan = computeDataSaver360Plan({
          durationSeconds,
          format,
          sourceResolution: picked.source.resolution,
          direct360Stream: picked.direct360Stream
            ? { ...picked.direct360Stream, isFragmented: true }
            : null,
        });
      }
    }
  }

  // On serverless (Vercel/Lambda), background tasks freeze after 202; return direct GET stream URL
  if (isServerlessDeployment()) {
    const fallbackDirectUrl = picked.source
      ? buildResolvedDatasaverUrl({
          format,
          type: parsed.data.type,
          id: effectiveId,
          tid: parsed.data.tid,
          title: resolvedTitle,
          year: parsed.data.year,
          se: parsed.data.se,
          ep: parsed.data.ep,
          absEp: parsed.data.absEp,
          durationSeconds,
          explicitName: parsed.data.name,
          source: picked.source,
        })
      : braflixRes
        ? buildFallbackDatasaverHref({
            format,
            params: parsed.data,
            resolved: braflixRes,
            durationSeconds: durationSeconds || braflixRes.runtimeSeconds,
          })
        : null;

    if (!fallbackDirectUrl) {
      return NextResponse.json(
        { error: "No compatible video source found", code: 404 },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    return NextResponse.json(
      { jobId: "direct", state: "done", progress: 100, url: fallbackDirectUrl },
      { status: 200, headers: CORS_HEADERS }
    );
  }

  // Persistent Node runtime: prepare clean progressive +faststart `isom` MP4 / MKV file <= 199 MB
  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    return NextResponse.json(
      {
        error:
          "FFmpeg binary is unavailable on this runtime for 360p Data Saver preparing",
        code: 503,
      },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  // Probe real runtime seconds once if missing so target bitrate stays safely < 200 MB
  if ((!durationSeconds || durationSeconds <= 0) && picked.source) {
    const check = await assertSafeMovieboxRelayUrl(picked.source.url);
    if (check.ok && !isStaticFfmpegBinary(ffmpegBin)) {
      const probed = await probeMediaDurationSeconds(
        check.url.toString(),
        buildMovieboxFfmpegHeaders(picked.source.signCookie || undefined)
      ).catch(() => null);
      if (probed && probed > 0) durationSeconds = probed;
    }
  } else if ((!durationSeconds || durationSeconds <= 0) && braflixRes?.runtimeSeconds) {
    durationSeconds = braflixRes.runtimeSeconds;
  }

  const jobCandidates: DataSaverJobCandidate[] = [];

  if (picked.source) {
    const orderedLinks = buildOrderedDatasaverCandidates(
      candidateLinks,
      picked.source
    );
    for (const cand of orderedLinks.slice(0, 3)) {
      const check = await assertSafeMovieboxRelayUrl(cand.url);
      if (!check.ok) continue;
      const isCandMp4 = /\.mp4(\?|$)/i.test(cand.url) || cand.direct;
      const smallInfo =
        cand.resolution > 0 &&
        cand.resolution <= 360 &&
        cand.size > 0 &&
        cand.size <= STRICT_DATA_SAVER_MAX_BYTES
          ? {
              size: cand.size,
              codec: cand.codec,
              isMp4: isCandMp4,
              // Any MovieBox file queued into a job needs clean isom/faststart remux (e.g. strip bin_data or fix iso5)
              isFragmented: true,
            }
          : null;

      const candPlan = computeDataSaver360Plan({
        durationSeconds,
        format,
        sourceResolution: cand.resolution,
        direct360Stream: smallInfo,
      });

      jobCandidates.push({
        url: check.url.toString(),
        signCookie: cand.signCookie || undefined,
        plan: candPlan,
        isBraflixFallback: false,
      });
    }
  }

  const toBraflixJobCandidate = async (
    fb: BraflixCdnFallbackSuccess
  ): Promise<DataSaverJobCandidate> => {
    const fbLen = fb.contentLength
      ? Number.parseInt(fb.contentLength, 10)
      : fb.matchedSize || 0;
    const fbDur = durationSeconds || fb.runtimeSeconds;
    const fbProbe = await probeUrlIsFragmentedMp4({
      url: fb.cdnUrl,
      isBraflixFallback: true,
    }).catch(() => ({ ok: false, fragmented: true, size: null }));

    const effectiveFbSize = fbProbe.size || fbLen;
    const fbPlan = computeDataSaver360Plan({
      durationSeconds: fbDur,
      format,
      sourceResolution: 360,
      direct360Stream:
        effectiveFbSize > 0 && effectiveFbSize <= STRICT_DATA_SAVER_MAX_BYTES
          ? {
              size: effectiveFbSize,
              codec: "H264",
              isMp4: true,
              // Queued fallback files are remuxed for clean faststart and strict <=200 MB verification
              isFragmented: true,
            }
          : null,
    });

    return {
      url: fb.cdnUrl,
      plan: fbPlan,
      isBraflixFallback: true,
    };
  };

  if (braflixRes) {
    jobCandidates.push(await toBraflixJobCandidate(braflixRes));
  }

  if (jobCandidates.length === 0) {
    return NextResponse.json(
      { error: "No compatible video source found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  // Resolve alternate MovieBox links & Braflix lazily ONLY if the primary candidate fails, eliminating 2-5s startup lag
  const fallbackResolver =
    !braflixRes
      ? async (): Promise<DataSaverJobCandidate[]> => {
          const lazyList: DataSaverJobCandidate[] = [];
          if (effectiveId && parsed.data.src !== "fb" && parsed.data.u) {
            const fresh = await resolveLinksWithRetry(parsed.data, true).catch(() => null);
            if (fresh && fresh.links.length > 0) {
              const dur = durationSeconds || fresh.durationSeconds;
              const freshPicked = selectSourceForDataSaver360(fresh.links);
              if (freshPicked.source) {
                for (const cand of buildOrderedDatasaverCandidates(fresh.links, freshPicked.source).slice(0, 2)) {
                  const chk = await assertSafeMovieboxRelayUrl(cand.url);
                  if (!chk.ok) continue;
                  lazyList.push({
                    url: chk.url.toString(),
                    signCookie: cand.signCookie || undefined,
                    plan: computeDataSaver360Plan({
                      durationSeconds: dur,
                      format,
                      sourceResolution: cand.resolution,
                      direct360Stream:
                        cand.resolution > 0 &&
                        cand.resolution <= 360 &&
                        cand.size > 0 &&
                        cand.size <= STRICT_DATA_SAVER_MAX_BYTES
                          ? {
                              size: cand.size,
                              codec: cand.codec,
                              isMp4: /\.mp4(\?|$)/i.test(cand.url) || cand.direct,
                              isFragmented: true,
                            }
                          : null,
                    }),
                    isBraflixFallback: false,
                  });
                }
              }
            }
          }
          const lazyFb = await resolveBraflixCand().catch(() => null);
          if (lazyFb) {
            lazyList.push(await toBraflixJobCandidate(lazyFb));
          }
          return lazyList;
        }
      : undefined;

  const started = startDataSaverJob({
    candidates: jobCandidates,
    fallbackResolver,
    cacheKey,
    filename: safeName,
    format,
  });

  if (!started.ok) {
    return NextResponse.json(
      { error: started.error, code: started.status },
      { status: started.status, headers: CORS_HEADERS }
    );
  }

  if (started.state === "done" && started.url) {
    return NextResponse.json(
      { jobId: started.jobId, state: "done", progress: 100, url: started.url },
      { status: 200, headers: CORS_HEADERS }
    );
  }

  return NextResponse.json(
    { jobId: started.jobId, state: "preparing", progress: started.progress },
    { status: 202, headers: CORS_HEADERS }
  );
}

export async function GET(req: NextRequest) {
  if ((isServerlessDeployment() || !getFfmpegPathOrNull()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req, { timeoutMs: 15_000 });
      if (proxied && proxied.status < 500) return proxied;
    } catch {
      // Fall back to local passthrough/Braflix logic if remote remux host is unreachable
    }
  }

  const jobResponse = handleDataSaverJobLookup(req);
  if (jobResponse) return jobResponse;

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

  const parsed = parseDatasaverParams(req.nextUrl.searchParams);
  const effectiveId = parsed.success
    ? parsed.data.mid || parsed.data.id || parsed.data.tid
    : undefined;

  if (!parsed.success || (!effectiveId && !parsed.data.u)) {
    return NextResponse.json(
      { error: "Invalid Data Saver parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const clientRange = req.headers.get("range");
  const format: DataSaverFormat = parsed.data.format ?? "mp4";

  if (parsed.data.src === "fb") {
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) {
      return directFallback;
    }
  }

  let resolvedTitle = !isPlaceholderMovieboxTitle(parsed.data.title)
    ? parsed.data.title!
    : "moviebox-video";
  let durationSeconds: number | null = parsed.data.duration ?? null;
  let candidateLinks: MovieboxLinkItem[] = [];
  let didRefreshLinks = false;
  const blockedHosts = new Set<string>();

  if (parsed.data.u) {
    const check = await assertSafeMovieboxRelayUrl(parsed.data.u);
    if (!check.ok) {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        { error: check.reason, code: check.status },
        { status: check.status, headers: CORS_HEADERS }
      );
    }
    candidateLinks = [
      {
        id: "direct-u",
        quality: "480p",
        resolution:
          parsed.data.size && parsed.data.size > 0 && parsed.data.size <= STRICT_DATA_SAVER_MAX_BYTES
            ? 360
            : 480,
        codec: "H264",
        url: check.url.toString(),
        size: parsed.data.size || 0,
        sizeLabel: "Unknown",
        direct: /\.mp4(\?|$)/i.test(check.url.pathname),
        signCookie: parsed.data.c || "",
        streamUrl: "",
        downloadUrl: "",
      },
    ];
  } else if (effectiveId) {
    const resolved = await resolveLinksWithRetry(parsed.data, false);
    if (!resolved || resolved.links.length === 0) {
      const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
      if (directFallback) return directFallback;
      return NextResponse.json(
        { error: "No MovieBox video stream found for Data Saver 360p", code: 404 },
        { status: 404, headers: CORS_HEADERS }
      );
    }
    resolvedTitle = resolved.title || resolvedTitle;
    durationSeconds = durationSeconds || resolved.durationSeconds;
    candidateLinks = resolved.links;
  }

  let { source, direct360Stream } = selectSourceForDataSaver360(candidateLinks);
  if (!source) {
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) return directFallback;
    return NextResponse.json(
      { error: "No compatible video source found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  let safeCheck = await assertSafeMovieboxRelayUrl(source.url);
  if (!safeCheck.ok) {
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) return directFallback;
    return NextResponse.json(
      { error: safeCheck.reason, code: safeCheck.status },
      { status: safeCheck.status, headers: CORS_HEADERS }
    );
  }

  let safeName = buildDatasaverFilename({
    explicitName: parsed.data.name,
    title: resolvedTitle,
    type: parsed.data.type,
    se: parsed.data.se,
    ep: parsed.data.ep,
    format,
  });

  let plan = computeDataSaver360Plan({
    durationSeconds,
    format,
    direct360Stream,
  });

  // 1. Direct passthrough if an upstream 360p H.264 MP4 is already strictly <= 199 MB
  if (plan.strategy === "passthrough") {
    const upstreamAbort = new AbortController();
    const onAbort = () => upstreamAbort.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });

    let upstream: Awaited<ReturnType<typeof openMovieboxRelayUpstreamStream>> | null = null;
    let rejectedOversizedPassthrough = false;
    const initialCandidates = buildOrderedDatasaverCandidates(candidateLinks, source).filter(
      (c) =>
        c.url === source?.url ||
        (c.direct && c.size > 0 && c.size <= STRICT_DATA_SAVER_MAX_BYTES)
    );

    for (const cand of initialCandidates.slice(0, 2)) {
      const check = await assertSafeMovieboxRelayUrl(cand.url);
      if (!check.ok) continue;
      const host = check.url.hostname.toLowerCase();
      if (blockedHosts.has(host)) continue;

      const candUpstream = await openMovieboxRelayUpstreamStream({
        rawUrl: check.url.toString(),
        signCookie: cand.signCookie || undefined,
        range: clientRange,
        signal: upstreamAbort.signal,
      }).catch(() => null);
      if (candUpstream && candUpstream.ok) {
        const reportedTotal = getUpstreamReportedTotalBytes(candUpstream);
        if (reportedTotal > STRICT_DATA_SAVER_MAX_BYTES) {
          void candUpstream.stream.cancel().catch(() => {});
          rejectedOversizedPassthrough = true;
          continue;
        }
        upstream = candUpstream;
        source = cand;
        safeCheck = check;
        break;
      }
      upstream = candUpstream;
      if (candUpstream && !candUpstream.ok && isUpstreamBlockFailure(candUpstream.status, candUpstream.reason)) {
        blockedHosts.add(host);
      }
    }

    // If resolved/cached URL failed (not merely oversized), re-resolve fresh URLs once
    if (
      (!upstream || !upstream.ok) &&
      !rejectedOversizedPassthrough &&
      effectiveId &&
      !didRefreshLinks &&
      !req.signal.aborted
    ) {
      didRefreshLinks = true;
      const fresh = await resolveLinksWithRetry(parsed.data, true);
      if (fresh && fresh.links.length > 0) {
        candidateLinks = fresh.links;
        resolvedTitle = fresh.title || resolvedTitle;
        durationSeconds = durationSeconds || fresh.durationSeconds;
        const freshPicked = selectSourceForDataSaver360(candidateLinks);
        if (freshPicked.source) {
          source = freshPicked.source;
          direct360Stream = freshPicked.direct360Stream;
          safeName = buildDatasaverFilename({
            explicitName: parsed.data.name,
            title: resolvedTitle,
            type: parsed.data.type,
            se: parsed.data.se,
            ep: parsed.data.ep,
            format,
          });
          plan = computeDataSaver360Plan({
            durationSeconds,
            format,
            direct360Stream,
          });
          if (plan.strategy === "passthrough") {
            const freshOrdered = buildOrderedDatasaverCandidates(
              candidateLinks,
              source
            ).filter(
              (c) =>
                c.url === source?.url ||
                (c.direct && c.size > 0 && c.size <= STRICT_DATA_SAVER_MAX_BYTES)
            );
            for (const cand of freshOrdered.slice(0, 2)) {
              const freshCheck = await assertSafeMovieboxRelayUrl(cand.url);
              if (!freshCheck.ok) continue;
              const host = freshCheck.url.hostname.toLowerCase();
              if (blockedHosts.has(host)) continue;

              const candUpstream = await openMovieboxRelayUpstreamStream({
                rawUrl: freshCheck.url.toString(),
                signCookie: cand.signCookie || undefined,
                range: clientRange,
                signal: upstreamAbort.signal,
              }).catch(() => null);
              if (candUpstream && candUpstream.ok) {
                const reportedTotal = getUpstreamReportedTotalBytes(candUpstream);
                if (reportedTotal > STRICT_DATA_SAVER_MAX_BYTES) {
                  void candUpstream.stream.cancel().catch(() => {});
                  rejectedOversizedPassthrough = true;
                  continue;
                }
                upstream = candUpstream;
                source = cand;
                safeCheck = freshCheck;
                break;
              }
              upstream = candUpstream;
              if (candUpstream && !candUpstream.ok && isUpstreamBlockFailure(candUpstream.status, candUpstream.reason)) {
                blockedHosts.add(host);
              }
            }
          } else {
            const freshCheck = await assertSafeMovieboxRelayUrl(source.url);
            if (freshCheck.ok) safeCheck = freshCheck;
          }
        }
      }
    }

    if (upstream && upstream.ok) {
      return await createPassthroughWebResponse({
        status: upstream.status,
        stream: upstream.stream,
        upstreamAbort,
        reqSignal: req.signal,
        onAbort,
        safeName,
        rawContentLength: upstream.rawContentLength,
        contentRange: upstream.contentRange,
        acceptRanges: upstream.acceptRanges,
      });
    }

    req.signal.removeEventListener("abort", onAbort);
    upstreamAbort.abort();

    if (rejectedOversizedPassthrough) {
      // Upstream exceeded 199 MB despite cached hint -> fall through to FFmpeg <= 199 MB transcode
      direct360Stream = null;
      plan = computeDataSaver360Plan({
        durationSeconds,
        format,
        direct360Stream: null,
      });
    } else {
      const directFallback = await tryBraflixDatasaverFallback(
        req,
        parsed.data,
        format,
        resolvedTitle
      );
      if (directFallback) return directFallback;
      return NextResponse.json(
        {
          error:
            upstream && !upstream.ok
              ? upstream.reason
              : "Data Saver stream relay failed",
          code: upstream && !upstream.ok ? upstream.status : 502,
        },
        {
          status: upstream && !upstream.ok ? upstream.status : 502,
          headers: CORS_HEADERS,
        }
      );
    }
  }

  // 2. FFmpeg remux / on-the-fly 360p transcode capped strictly <= 200 MB
  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    if (format === "mp4") {
      const passthroughRes = await tryPassthroughSmallMp4({
        candidateLinks,
        safeName,
        rangeHeader: clientRange,
        reqSignal: req.signal,
      });
      if (passthroughRes) return passthroughRes;
    }
    const directFallback = await tryBraflixDatasaverFallback(req, parsed.data, format);
    if (directFallback) return directFallback;
    return NextResponse.json(
      {
        error:
          "FFmpeg binary is unavailable on this runtime for 360p Data Saver transcoding",
        code: 503,
      },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  if (req.signal.aborted) {
    return NextResponse.json(
      { error: "Client aborted download", code: 499 },
      { status: 499, headers: CORS_HEADERS }
    );
  }

  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onAbort, { once: true });

  if (plan.strategy === "transcode" && (!durationSeconds || durationSeconds <= 0)) {
    const probeStream = await openMovieboxRelayUpstreamStream({
      rawUrl: safeCheck.url.toString(),
      signCookie: source.signCookie || undefined,
      range: "bytes=0-262143",
      signal: upstreamAbort.signal,
    }).catch(() => null);

    let probedDuration: number | null = null;
    if (probeStream && probeStream.ok) {
      try {
        const probeReader = probeStream.stream.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < 262144) {
          const { done, value } = await probeReader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.byteLength;
        }
        void probeReader.cancel().catch(() => {});
        const sample = Buffer.concat(chunks.map((c) => Buffer.from(c)));
        probedDuration = await probeMediaDurationFromBuffer(sample);
      } catch {
        // Fallback below
      }
    } else if (
      probeStream &&
      !probeStream.ok &&
      isUpstreamBlockFailure(probeStream.status, probeStream.reason)
    ) {
      blockedHosts.add(safeCheck.url.hostname.toLowerCase());
    }

    if (
      (!probedDuration || probedDuration <= 0) &&
      !blockedHosts.has(safeCheck.url.hostname.toLowerCase()) &&
      !isStaticFfmpegBinary(ffmpegBin)
    ) {
      probedDuration = await probeMediaDurationSeconds(
        safeCheck.url.toString(),
        buildMovieboxFfmpegHeaders(source.signCookie || undefined)
      ).catch(() => null);
    }

    if (probedDuration && probedDuration > 0) {
      durationSeconds = probedDuration;
      plan = computeDataSaver360Plan({
        durationSeconds,
        format,
        direct360Stream: null,
      });
    }
  }

  const initialHost = safeCheck.url.hostname.toLowerCase();
  let ffSession: Awaited<ReturnType<typeof startFfmpegProcessAndWaitFirstChunk>> =
    blockedHosts.has(initialHost)
      ? { ok: false, status: 502, error: "Upstream MovieBox host blocked" }
      : await startFfmpegProcessAndWaitFirstChunk({
          ffmpegBin,
          inputMode: "pipe",
          sourceUrl: safeCheck.url.toString(),
          signCookie: source.signCookie || undefined,
          plan,
          reqSignal: req.signal,
          upstreamAbort,
        });

  if (!ffSession.ok && isUpstreamBlockFailure(ffSession.status || 502, ffSession.error)) {
    blockedHosts.add(initialHost);
  }

  // Try alternate unblocked candidates from current list before re-resolution
  if (!ffSession.ok && candidateLinks.length > 1 && !req.signal.aborted) {
    const altOrdered = buildOrderedDatasaverCandidates(candidateLinks, source).slice(1, 3);
    for (const alt of altOrdered) {
      const altCheck = await assertSafeMovieboxRelayUrl(alt.url);
      if (!altCheck.ok) continue;
      const altHost = altCheck.url.hostname.toLowerCase();
      if (blockedHosts.has(altHost)) continue;

      const altAbort = new AbortController();
      const onAltAbort = () => altAbort.abort();
      req.signal.addEventListener("abort", onAltAbort, { once: true });
      ffSession = await startFfmpegProcessAndWaitFirstChunk({
        ffmpegBin,
        inputMode: "pipe",
        sourceUrl: altCheck.url.toString(),
        signCookie: alt.signCookie || undefined,
        plan,
        reqSignal: req.signal,
        upstreamAbort: altAbort,
      });
      req.signal.removeEventListener("abort", onAltAbort);
      if (ffSession.ok) {
        source = alt;
        safeCheck = altCheck;
        break;
      }
      if (isUpstreamBlockFailure(ffSession.status || 502, ffSession.error)) {
        blockedHosts.add(altHost);
      }
    }
  }

  // If source URL expired mid-pipe, re-resolve fresh URL once and retry unblocked candidates
  if (!ffSession.ok && effectiveId && !didRefreshLinks && !req.signal.aborted) {
    didRefreshLinks = true;
    const fresh = await resolveLinksWithRetry(parsed.data, true);
    if (fresh && fresh.links.length > 0) {
      candidateLinks = fresh.links;
      resolvedTitle = fresh.title || resolvedTitle;
      durationSeconds = durationSeconds || fresh.durationSeconds;
      const freshPicked = selectSourceForDataSaver360(candidateLinks);
      if (freshPicked.source) {
        source = freshPicked.source;
        direct360Stream = freshPicked.direct360Stream;
        safeName = buildDatasaverFilename({
          explicitName: parsed.data.name,
          title: resolvedTitle,
          type: parsed.data.type,
          se: parsed.data.se,
          ep: parsed.data.ep,
          format,
        });
        plan = computeDataSaver360Plan({
          durationSeconds,
          format,
          direct360Stream,
        });
        const freshCandidates = buildOrderedDatasaverCandidates(
          candidateLinks,
          source
        ).slice(0, 2);
        for (const cand of freshCandidates) {
          const freshCheck = await assertSafeMovieboxRelayUrl(cand.url);
          if (!freshCheck.ok) continue;
          const freshHost = freshCheck.url.hostname.toLowerCase();
          if (blockedHosts.has(freshHost)) continue;

          const retryAbort = new AbortController();
          const onRetryAbort = () => retryAbort.abort();
          req.signal.addEventListener("abort", onRetryAbort, { once: true });
          ffSession = await startFfmpegProcessAndWaitFirstChunk({
            ffmpegBin,
            inputMode: "pipe",
            sourceUrl: freshCheck.url.toString(),
            signCookie: cand.signCookie || undefined,
            plan,
            reqSignal: req.signal,
            upstreamAbort: retryAbort,
          });
          req.signal.removeEventListener("abort", onRetryAbort);
          if (ffSession.ok) {
            source = cand;
            safeCheck = freshCheck;
            break;
          }
          if (isUpstreamBlockFailure(ffSession.status || 502, ffSession.error)) {
            blockedHosts.add(freshHost);
          }
        }
      }
    }
  }

  // If pipe:0 failed (e.g. non-faststart MP4 with moov at end) on an unblocked host, retry seekable -i <url>
  if (
    !ffSession.ok &&
    !blockedHosts.has(safeCheck.url.hostname.toLowerCase()) &&
    !req.signal.aborted &&
    !isStaticFfmpegBinary(ffmpegBin)
  ) {
    const urlAbort = new AbortController();
    const onUrlAbort = () => urlAbort.abort();
    req.signal.addEventListener("abort", onUrlAbort, { once: true });
    ffSession = await startFfmpegProcessAndWaitFirstChunk({
      ffmpegBin,
      inputMode: "url",
      sourceUrl: safeCheck.url.toString(),
      signCookie: source.signCookie || undefined,
      plan,
      reqSignal: req.signal,
      upstreamAbort: urlAbort,
    });
    req.signal.removeEventListener("abort", onUrlAbort);
  }

  if (!ffSession.ok) {
    req.signal.removeEventListener("abort", onAbort);
    upstreamAbort.abort();
    if (
      format === "mp4" &&
      !blockedHosts.has(safeCheck.url.hostname.toLowerCase()) &&
      !req.signal.aborted
    ) {
      const passthroughRes = await tryPassthroughSmallMp4({
        candidateLinks,
        safeName,
        rangeHeader: clientRange,
        reqSignal: req.signal,
      });
      if (passthroughRes) return passthroughRes;
    }
    if (!req.signal.aborted) {
      const directFallback = await tryBraflixDatasaverFallback(
        req,
        parsed.data,
        format,
        resolvedTitle
      );
      if (directFallback) return directFallback;
    }
    return NextResponse.json(
      { error: ffSession.error, code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }

  req.signal.removeEventListener("abort", onAbort);
  return streamFfmpegSessionResponse({
    req,
    activeSession: ffSession,
    upstreamAbort,
    format,
    safeName,
  });
}
