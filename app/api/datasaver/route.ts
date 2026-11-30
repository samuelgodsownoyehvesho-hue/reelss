import { spawn } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  resolveMovieboxLinks,
  type MovieboxLinkItem,
} from "@/lib/moviebox";
import {
  assertSafeMovieboxRelayUrl,
  openMovieboxRelayUpstreamStream,
} from "@/lib/moviebox-relay";
import {
  buildFfmpegDataSaverArgs,
  computeDataSaver360Plan,
  getFfmpegPathOrNull,
  probeMediaDurationFromBuffer,
  selectSourceForDataSaver360,
  STRICT_DATA_SAVER_MAX_BYTES,
  type DataSaverFormat,
} from "@/lib/ffmpeg";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  sanitizeMediaFilename,
} from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const datasaverQuerySchema = z.object({
  format: z.enum(["mp4", "mkv"]).optional(),
  type: z.enum(["movie", "tv"]).optional(),
  id: z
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
});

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

export async function HEAD(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const parsed = datasaverQuerySchema.safeParse({
    format: sp.get("format") ?? undefined,
    type: sp.get("type") ?? undefined,
    id: sp.get("id") ?? undefined,
    title: sp.get("title") ?? undefined,
    year: sp.get("year") ?? undefined,
    se: sp.get("se") ?? sp.get("season") ?? undefined,
    ep: sp.get("ep") ?? sp.get("episode") ?? undefined,
    absEp: sp.get("absEp") ?? undefined,
    u: sp.get("u") ?? undefined,
    name: sp.get("name") ?? undefined,
    duration: sp.get("duration") ?? undefined,
    size: sp.get("size") ?? undefined,
  });

  if (!parsed.success || (!parsed.data.id && !parsed.data.u)) {
    return NextResponse.json(
      { error: "Invalid Data Saver parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const format: DataSaverFormat = parsed.data.format ?? "mp4";
  const safeName = buildDatasaverFilename({
    explicitName: parsed.data.name,
    title: parsed.data.title || "moviebox-video",
    type: parsed.data.type,
    se: parsed.data.se,
    ep: parsed.data.ep,
    format,
  });

  const plan = computeDataSaver360Plan({
    durationSeconds: parsed.data.duration ?? null,
    format,
    direct360Stream: parsed.data.size
      ? { size: parsed.data.size, codec: "H264", isMp4: true }
      : null,
  });

  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: format === "mkv" ? "video/x-matroska" : "video/mp4",
    attachmentFilename: safeName,
    acceptRanges: false,
  });
  if (plan.estimatedBytes > 0) {
    applySafeContentLengthHeader(outHeaders, String(plan.estimatedBytes));
  }

  return new NextResponse(null, { status: 200, headers: outHeaders });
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
  const parsed = datasaverQuerySchema.safeParse({
    format: sp.get("format") ?? undefined,
    type: sp.get("type") ?? undefined,
    id: sp.get("id") ?? undefined,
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
  });

  if (!parsed.success || (!parsed.data.id && !parsed.data.u)) {
    return NextResponse.json(
      { error: "Invalid Data Saver parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const format: DataSaverFormat = parsed.data.format ?? "mp4";
  let resolvedTitle = parsed.data.title || "moviebox-video";
  let durationSeconds: number | null = parsed.data.duration ?? null;
  let candidateLinks: MovieboxLinkItem[] = [];

  if (parsed.data.u) {
    const check = await assertSafeMovieboxRelayUrl(parsed.data.u);
    if (!check.ok) {
      return NextResponse.json(
        { error: check.reason, code: check.status },
        { status: check.status, headers: CORS_HEADERS }
      );
    }
    candidateLinks = [
      {
        id: "direct-u",
        quality: "480p",
        resolution: 480,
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
  } else if (parsed.data.id) {
    const resolved = await resolveMovieboxLinks({
      id: parsed.data.id,
      type: parsed.data.type,
      title: parsed.data.title,
      year: parsed.data.year,
      se: parsed.data.se,
      ep: parsed.data.ep,
      absEp: parsed.data.absEp,
      allow4k: false,
    }).catch(() => null);

    if (!resolved || resolved.links.length === 0) {
      return NextResponse.json(
        { error: "No MovieBox video stream found for Data Saver 360p", code: 404 },
        { status: 404, headers: CORS_HEADERS }
      );
    }
    resolvedTitle = resolved.title || resolvedTitle;
    durationSeconds = durationSeconds || resolved.durationSeconds;
    candidateLinks = resolved.links;
  }

  const { source, direct360Stream } = selectSourceForDataSaver360(candidateLinks);
  if (!source) {
    return NextResponse.json(
      { error: "No compatible video source found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  const safeCheck = await assertSafeMovieboxRelayUrl(source.url);
  if (!safeCheck.ok) {
    return NextResponse.json(
      { error: safeCheck.reason, code: safeCheck.status },
      { status: safeCheck.status, headers: CORS_HEADERS }
    );
  }

  const safeName = buildDatasaverFilename({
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

  // 1. Direct passthrough if an upstream 360p H.264 MP4 is already <= 200 MB
  if (plan.strategy === "passthrough") {
    const upstreamAbort = new AbortController();
    const onAbort = () => upstreamAbort.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });

    try {
      const upstream = await openMovieboxRelayUpstreamStream({
        rawUrl: safeCheck.url.toString(),
        signCookie: source.signCookie || undefined,
        signal: upstreamAbort.signal,
      });

      if (!upstream.ok) {
        upstreamAbort.abort();
        return NextResponse.json(
          { error: upstream.reason, code: upstream.status },
          { status: upstream.status, headers: CORS_HEADERS }
        );
      }

      const outHeaders = new Headers(CORS_HEADERS);
      applyChunkedStreamingHeaders(outHeaders, {
        contentType: "video/mp4",
        attachmentFilename: safeName,
        acceptRanges: false,
      });

      const reader = upstream.stream.getReader();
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
            upstreamAbort.abort();
            controller.error(err);
          }
        },
        cancel() {
          upstreamAbort.abort();
          void reader.cancel().catch(() => {});
        },
      });

      return new NextResponse(webStream, {
        status: 200,
        headers: outHeaders,
      });
    } catch {
      upstreamAbort.abort();
      return NextResponse.json(
        { error: "Data Saver stream relay failed", code: 502 },
        { status: 502, headers: CORS_HEADERS }
      );
    } finally {
      req.signal.removeEventListener("abort", onAbort);
    }
  }

  // 2. FFmpeg remux / on-the-fly 360p transcode capped strictly <= 200 MB via Node pipe:0
  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    // Graceful fallback if FFmpeg is missing in a constrained runtime: pass through any direct MP4 <= 200 MB
    if (format === "mp4") {
      const smallMp4 = candidateLinks
        .filter((l) => l.direct && l.size > 0 && l.size <= STRICT_DATA_SAVER_MAX_BYTES)
        .sort((a, b) => a.size - b.size)[0];
      if (smallMp4) {
        const smallCheck = await assertSafeMovieboxRelayUrl(smallMp4.url);
        if (smallCheck.ok) {
          const upstreamAbort = new AbortController();
          const onAbort = () => upstreamAbort.abort();
          req.signal.addEventListener("abort", onAbort, { once: true });
          try {
            const upstream = await openMovieboxRelayUpstreamStream({
              rawUrl: smallCheck.url.toString(),
              signCookie: smallMp4.signCookie || undefined,
              signal: upstreamAbort.signal,
            });
            if (upstream.ok) {
              const outHeaders = new Headers(CORS_HEADERS);
              applyChunkedStreamingHeaders(outHeaders, {
                contentType: "video/mp4",
                attachmentFilename: safeName,
                acceptRanges: false,
              });
              const reader = upstream.stream.getReader();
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
                    upstreamAbort.abort();
                    controller.error(err);
                  }
                },
                cancel() {
                  upstreamAbort.abort();
                  void reader.cancel().catch(() => {});
                },
              });
              return new NextResponse(webStream, { status: 200, headers: outHeaders });
            }
          } finally {
            req.signal.removeEventListener("abort", onAbort);
          }
        }
      }
    }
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
        const probed = await probeMediaDurationFromBuffer(sample);
        if (probed && probed > 0) {
          durationSeconds = probed;
          plan = computeDataSaver360Plan({
            durationSeconds,
            format,
            direct360Stream: null,
          });
        }
      } catch {
        // Fallback to default 90m budget if probe fails
      }
    }
  }

  const upstream = await openMovieboxRelayUpstreamStream({
    rawUrl: safeCheck.url.toString(),
    signCookie: source.signCookie || undefined,
    signal: upstreamAbort.signal,
  }).catch(() => null);

  if (!upstream || !upstream.ok) {
    req.signal.removeEventListener("abort", onAbort);
    upstreamAbort.abort();
    return NextResponse.json(
      {
        error: upstream && !upstream.ok ? upstream.reason : "Upstream stream unavailable",
        code: upstream && !upstream.ok ? upstream.status : 502,
      },
      { status: upstream && !upstream.ok ? upstream.status : 502, headers: CORS_HEADERS }
    );
  }

  const args = buildFfmpegDataSaverArgs({
    inputUrl: "pipe:0",
    plan,
  });

  const child = spawn(ffmpegBin, args, {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
  });

  const inputReader = upstream.stream.getReader();
  let stopped = false;

  const stopAll = () => {
    if (stopped) return;
    stopped = true;
    upstreamAbort.abort();
    void inputReader.cancel().catch(() => {});
    if (!child.killed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Ignore already-dead process
      }
    }
  };

  req.signal.addEventListener("abort", stopAll, { once: true });

  child.stdin?.on("error", () => {
    // Expected EPIPE if FFmpeg hits -fs cap or finishes early
    upstreamAbort.abort();
    void inputReader.cancel().catch(() => {});
  });

  // Pump upstream media bytes into FFmpeg stdin with backpressure
  void (async () => {
    try {
      while (!stopped) {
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

  // Wait for first media byte so immediate FFmpeg/upstream failures return clean JSON 502 instead of corrupted file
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
      req.signal.removeEventListener("abort", onEarlyAbort);
    };

    const onFirstData = (chunk: Buffer) => {
      if (settled || chunk.length === 0) return;
      settled = true;
      child.stdout?.pause();
      cleanupStartup();
      resolve({ ok: true, firstChunk: chunk });
    };

    const onEarlyClose = (code: number | null, signal: NodeJS.Signals | null) => {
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
    req.signal.addEventListener("abort", onEarlyAbort, { once: true });
  });

  if (!initial.ok) {
    req.signal.removeEventListener("abort", onAbort);
    req.signal.removeEventListener("abort", stopAll);
    stopAll();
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
          if ((controller.desiredSize ?? 1) <= 0) {
            stdout.pause();
          }
        } catch {
          closed = true;
          stopAll();
        }
      };

      const onEnd = () => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", onAbort);
        req.signal.removeEventListener("abort", stopAll);
        upstreamAbort.abort();
        void inputReader.cancel().catch(() => {});
        controller.close();
      };

      const onError = (err: Error) => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", onAbort);
        req.signal.removeEventListener("abort", stopAll);
        stopAll();
        controller.error(err);
      };

      stdout.on("data", onData);
      stdout.once("end", onEnd);
      stdout.once("error", onError);
      child.once("close", onEnd);
      stdout.resume();
    },
    pull() {
      if (!closed) {
        child.stdout?.resume();
      }
    },
    cancel() {
      closed = true;
      req.signal.removeEventListener("abort", onAbort);
      req.signal.removeEventListener("abort", stopAll);
      stopAll();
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
