import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { resolveMovieboxLinks } from "@/lib/moviebox";
import { isFfmpegAvailable, startMuxJob } from "@/lib/moviebox-mux";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const muxBodySchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  se: z.coerce.number().int().min(0).max(200).optional(),
  ep: z.coerce.number().int().min(0).max(2000).optional(),
  url: z.string().trim().url().optional(),
  signCookie: z.string().trim().max(1000).optional(),
  title: z.string().trim().max(200).optional(),
  quality: z.string().trim().max(20).optional(),
  allow4k: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  if (!isFfmpegAvailable()) {
    return NextResponse.json(
      { error: "Muxing requires FFmpeg, which is unavailable on this runtime", code: 503 },
      { status: 503, headers: CORS_HEADERS }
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

  const parsed = muxBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid mux parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  let manifestUrl = parsed.data.url || "";
  let signCookie = parsed.data.signCookie || "";
  let title = parsed.data.title || "moviebox-video";

  if (!manifestUrl && parsed.data.id) {
    const resolved = await resolveMovieboxLinks({
      id: parsed.data.id,
      se: parsed.data.se,
      ep: parsed.data.ep,
      allow4k: parsed.data.allow4k,
    });
    title = resolved.title || title;
    const candidate =
      resolved.links.find((l) => !l.direct) || resolved.links[0];
    if (candidate) {
      manifestUrl = candidate.url;
      signCookie = candidate.signCookie;
    }
  }

  if (!manifestUrl) {
    return NextResponse.json(
      { error: "No DASH/HLS stream available to prepare", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  const name = parsed.data.quality
    ? `${title} ${parsed.data.quality}`
    : title;

  const started = await startMuxJob({
    manifestUrl,
    signCookie,
    filename: name,
  });

  if (!started.ok) {
    return NextResponse.json(
      { error: started.error, code: started.status },
      { status: started.status, headers: CORS_HEADERS }
    );
  }

  return NextResponse.json(
    { jobId: started.jobId },
    { status: 202, headers: CORS_HEADERS }
  );
}
