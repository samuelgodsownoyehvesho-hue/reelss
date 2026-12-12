import { spawn } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getFfmpegPathOrNull } from "@/lib/ffmpeg";
import { isServerlessDeployment } from "@/lib/braflix-fallback";
import { getRemuxServerOrigin, proxyToRemuxServer } from "@/lib/remux-proxy";
import { resolveMovieboxLinks, sanitizeMp4Filename } from "@/lib/moviebox";
import { isFfmpegAvailable, startMuxJob } from "@/lib/moviebox-mux";
import {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
} from "@/lib/moviebox-relay";
import { applyChunkedStreamingHeaders } from "@/lib/stream-headers";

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

export async function GET(req: NextRequest) {
  if ((isServerlessDeployment() || !getFfmpegPathOrNull()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req);
      if (proxied) return proxied;
    } catch {
      // Fall through to 503 error below
    }
  }

  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    return NextResponse.json(
      { error: "Muxing requires FFmpeg, which is unavailable on this runtime", code: 503 },
      { status: 503, headers: CORS_HEADERS }
    );
  }

  const sp = req.nextUrl.searchParams;
  const rawUrl = sp.get("u")?.trim() || "";
  const signCookie = sp.get("c")?.trim() || "";
  const rawName = sp.get("name")?.trim() || "moviebox-video";
  if (!rawUrl) {
    return NextResponse.json(
      { error: "Missing u parameter", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const check = await assertSafeMovieboxRelayUrl(rawUrl);
  if (!check.ok) {
    return NextResponse.json(
      { error: check.reason, code: check.status },
      { status: check.status, headers: CORS_HEADERS }
    );
  }

  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
    "-threads",
    "2",
    "-reconnect",
    "1",
    "-reconnect_streamed",
    "1",
    "-reconnect_delay_max",
    "2",
    "-headers",
    buildMovieboxFfmpegHeaders(signCookie || undefined),
    "-i",
    check.url.toString(),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-dn",
    "-sn",
    "-map_chapters",
    "-1",
    "-c",
    "copy",
    "-f",
    "mp4",
    "-movflags",
    "frag_keyframe+empty_moov+default_base_moof",
    "pipe:1",
  ];

  const child = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
  });

  const killChild = () => {
    if (!child.killed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  };
  req.signal.addEventListener("abort", killChild, { once: true });

  const initial = await new Promise<
    | { ok: true; firstChunk: Buffer }
    | { ok: false; error: string }
  >((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        killChild();
        resolve({ ok: false, error: "FFmpeg mux startup timed out" });
      }
    }, 20_000);

    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.off("data", onFirst);
      child.off("close", onClose);
      child.off("error", onErr);
    };

    const onFirst = (chunk: Buffer) => {
      if (settled || chunk.length === 0) return;
      settled = true;
      child.stdout?.pause();
      cleanup();
      resolve({ ok: true, firstChunk: chunk });
    };
    const onClose = (code: number | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        error: stderrTail.trim() || `FFmpeg mux exited with code ${code ?? "null"}`,
      });
    };
    const onErr = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ ok: false, error: err.message || "Failed to launch FFmpeg" });
    };

    child.stdout?.on("data", onFirst);
    child.on("close", onClose);
    child.on("error", onErr);
  });

  if (!initial.ok) {
    req.signal.removeEventListener("abort", killChild);
    killChild();
    return NextResponse.json(
      { error: initial.error, code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }

  let closed = false;
  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(initial.firstChunk));
      const stdout = child.stdout;
      if (!stdout) {
        controller.close();
        return;
      }
      const onData = (chunk: Buffer) => {
        if (closed) return;
        try {
          controller.enqueue(new Uint8Array(chunk));
          if ((controller.desiredSize ?? 1) <= 0) stdout.pause();
        } catch {
          closed = true;
          killChild();
        }
      };
      const onEnd = () => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", killChild);
        controller.close();
      };
      const onErr = (err: Error) => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", killChild);
        killChild();
        controller.error(err);
      };
      stdout.on("data", onData);
      stdout.once("end", onEnd);
      stdout.once("error", onErr);
      child.once("close", onEnd);
      stdout.resume();
    },
    pull() {
      if (!closed) child.stdout?.resume();
    },
    cancel() {
      closed = true;
      req.signal.removeEventListener("abort", killChild);
      killChild();
    },
  });

  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: "video/mp4",
    attachmentFilename: sanitizeMp4Filename(rawName),
    acceptRanges: false,
  });

  return new NextResponse(webStream, { status: 200, headers: outHeaders });
}

export async function POST(req: NextRequest) {
  if ((isServerlessDeployment() || !isFfmpegAvailable()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req);
      if (proxied) return proxied;
    } catch {
      // Fall through to local check
    }
  }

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

  // Serverless runtimes (Cloudflare/Vercel/Lambda) freeze background tasks after 202; return direct streaming mux URL
  if (isServerlessDeployment()) {
    const check = await assertSafeMovieboxRelayUrl(manifestUrl);
    if (!check.ok) {
      return NextResponse.json(
        { error: check.reason, code: check.status },
        { status: check.status, headers: CORS_HEADERS }
      );
    }
    const directParams = new URLSearchParams({
      u: check.url.toString(),
      name: sanitizeMp4Filename(name),
    });
    if (signCookie) directParams.set("c", signCookie);
    return NextResponse.json(
      {
        jobId: "direct",
        state: "done",
        url: `/api/mux?${directParams.toString()}`,
      },
      { status: 200, headers: CORS_HEADERS }
    );
  }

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
