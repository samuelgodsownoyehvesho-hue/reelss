import { spawn, type ChildProcess } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  resolveMovieboxLinks,
  type MovieboxLinkItem,
} from "@/lib/moviebox";
import {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
  openMovieboxRelayResponse,
  openMovieboxRelayUpstreamStream,
} from "@/lib/moviebox-relay";
import {
  buildFfmpegDataSaverArgs,
  computeDataSaver360Plan,
  getFfmpegPathOrNull,
  isStaticFfmpegBinary,
  probeMediaDurationFromBuffer,
  selectSourceForDataSaver360,
  STRICT_DATA_SAVER_MAX_BYTES,
  type DataSaverFormat,
  type DataSaverPlan,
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
  mid: z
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

type DatasaverParams = z.infer<typeof datasaverQuerySchema>;

function parseDatasaverParams(sp: URLSearchParams) {
  return datasaverQuerySchema.safeParse({
    format: sp.get("format") ?? undefined,
    type: sp.get("type") ?? undefined,
    id: sp.get("id") ?? undefined,
    mid: sp.get("mid") ?? undefined,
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

function createPassthroughWebResponse(options: {
  stream: ReadableStream<Uint8Array>;
  upstreamAbort: AbortController;
  reqSignal: AbortSignal;
  onAbort: () => void;
  safeName: string;
}): NextResponse {
  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: "video/mp4",
    attachmentFilename: options.safeName,
    acceptRanges: false,
  });

  const reader = options.stream.getReader();
  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          options.reqSignal.removeEventListener("abort", options.onAbort);
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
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
    status: 200,
    headers: outHeaders,
  });
}

async function tryPassthroughSmallMp4(options: {
  candidateLinks: MovieboxLinkItem[];
  safeName: string;
  reqSignal: AbortSignal;
}): Promise<NextResponse | null> {
  const smallMp4 = options.candidateLinks
    .filter((l) => l.direct && l.size > 0 && l.size <= STRICT_DATA_SAVER_MAX_BYTES)
    .sort((a, b) => a.size - b.size)[0];
  if (!smallMp4) return null;

  const smallCheck = await assertSafeMovieboxRelayUrl(smallMp4.url);
  if (!smallCheck.ok) return null;

  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  options.reqSignal.addEventListener("abort", onAbort, { once: true });

  try {
    const upstream = await openMovieboxRelayUpstreamStream({
      rawUrl: smallCheck.url.toString(),
      signCookie: smallMp4.signCookie || undefined,
      signal: upstreamAbort.signal,
    });
    if (!upstream.ok) {
      options.reqSignal.removeEventListener("abort", onAbort);
      upstreamAbort.abort();
      return null;
    }

    return createPassthroughWebResponse({
      stream: upstream.stream,
      upstreamAbort,
      reqSignal: options.reqSignal,
      onAbort,
      safeName: options.safeName,
    });
  } catch {
    options.reqSignal.removeEventListener("abort", onAbort);
    upstreamAbort.abort();
    return null;
  }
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
  | { ok: false; error: string }
> {
  let inputReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  if (options.inputMode === "pipe") {
    const upstream = await openMovieboxRelayUpstreamStream({
      rawUrl: options.sourceUrl,
      signCookie: options.signCookie || undefined,
      signal: options.upstreamAbort.signal,
    }).catch(() => null);

    if (!upstream || !upstream.ok) {
      return {
        ok: false,
        error:
          upstream && !upstream.ok
            ? upstream.reason
            : "Upstream stream unavailable",
      };
    }
    inputReader = upstream.stream.getReader();
  }

  const args = buildFfmpegDataSaverArgs({
    inputUrl: options.inputMode === "pipe" ? "pipe:0" : options.sourceUrl,
    headersRaw:
      options.inputMode === "url"
        ? buildMovieboxFfmpegHeaders(options.signCookie || undefined)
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

export async function HEAD(req: NextRequest) {
  const parsed = parseDatasaverParams(req.nextUrl.searchParams);
  const effectiveId = parsed.success ? parsed.data.mid || parsed.data.id : undefined;

  if (!parsed.success || (!effectiveId && !parsed.data.u)) {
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

    const headParams = new URLSearchParams({ u: check.url.toString() });
    if (parsed.data.c) headParams.set("c", parsed.data.c);
    if (effectiveId) headParams.set("mid", effectiveId);
    if (parsed.data.title) headParams.set("mtitle", parsed.data.title);
    if (parsed.data.type) headParams.set("mtype", parsed.data.type);
    if (parsed.data.se && parsed.data.se > 0) headParams.set("mse", String(parsed.data.se));
    if (parsed.data.ep && parsed.data.ep > 0) headParams.set("mep", String(parsed.data.ep));

    const probe = await openMovieboxRelayResponse({
      searchParams: headParams,
      method: "HEAD",
      rangeHeader: null,
      mode: "download",
      signal: req.signal,
    });

    if (probe.ok) {
      void probe.upstreamRes.body?.cancel().catch(() => {});
      const probeSize =
        Number.parseInt(probe.safeContentLength || probe.rawContentLength || "0", 10) ||
        parsed.data.size ||
        0;
      candidateLinks = [
        {
          id: "direct-u",
          quality: "480p",
          resolution: probeSize > 0 && probeSize <= STRICT_DATA_SAVER_MAX_BYTES ? 360 : 480,
          codec: "H264",
          url: check.url.toString(),
          size: probeSize,
          sizeLabel: "Unknown",
          direct: /\.mp4(\?|$)/i.test(check.url.pathname),
          signCookie: parsed.data.c || "",
          streamUrl: "",
          downloadUrl: "",
        },
      ];
    } else if (effectiveId) {
      const fresh = await resolveLinksWithRetry(parsed.data, true);
      if (fresh && fresh.links.length > 0) {
        resolvedTitle = fresh.title || resolvedTitle;
        durationSeconds = durationSeconds || fresh.durationSeconds;
        candidateLinks = fresh.links;
      } else {
        return NextResponse.json(
          { error: probe.error, code: probe.status },
          { status: probe.status, headers: CORS_HEADERS }
        );
      }
    } else {
      return NextResponse.json(
        { error: probe.error, code: probe.status },
        { status: probe.status, headers: CORS_HEADERS }
      );
    }
  } else if (effectiveId) {
    const resolved = await resolveLinksWithRetry(parsed.data, false);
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

  const parsed = parseDatasaverParams(req.nextUrl.searchParams);
  const effectiveId = parsed.success ? parsed.data.mid || parsed.data.id : undefined;

  if (!parsed.success || (!effectiveId && !parsed.data.u)) {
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
    return NextResponse.json(
      { error: "No compatible video source found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  let safeCheck = await assertSafeMovieboxRelayUrl(source.url);
  if (!safeCheck.ok) {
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

  // 1. Direct passthrough if an upstream 360p H.264 MP4 is already <= 200 MB
  if (plan.strategy === "passthrough") {
    const upstreamAbort = new AbortController();
    const onAbort = () => upstreamAbort.abort();
    req.signal.addEventListener("abort", onAbort, { once: true });

    let upstream = await openMovieboxRelayUpstreamStream({
      rawUrl: safeCheck.url.toString(),
      signCookie: source.signCookie || undefined,
      signal: upstreamAbort.signal,
    }).catch(() => null);

    // If pre-resolved u= expired, re-resolve fresh URL once before giving up
    if ((!upstream || !upstream.ok) && parsed.data.u && effectiveId && !req.signal.aborted) {
      const fresh = await resolveLinksWithRetry(parsed.data, true);
      if (fresh && fresh.links.length > 0) {
        candidateLinks = fresh.links;
        resolvedTitle = fresh.title || resolvedTitle;
        durationSeconds = durationSeconds || fresh.durationSeconds;
        const freshPicked = selectSourceForDataSaver360(candidateLinks);
        if (freshPicked.source) {
          source = freshPicked.source;
          direct360Stream = freshPicked.direct360Stream;
          const freshCheck = await assertSafeMovieboxRelayUrl(source.url);
          if (freshCheck.ok) {
            safeCheck = freshCheck;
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
              upstream = await openMovieboxRelayUpstreamStream({
                rawUrl: safeCheck.url.toString(),
                signCookie: source.signCookie || undefined,
                signal: upstreamAbort.signal,
              }).catch(() => null);
            }
          }
        }
      }
    }

    if (plan.strategy === "passthrough") {
      if (!upstream || !upstream.ok) {
        req.signal.removeEventListener("abort", onAbort);
        upstreamAbort.abort();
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

      return createPassthroughWebResponse({
        stream: upstream.stream,
        upstreamAbort,
        reqSignal: req.signal,
        onAbort,
        safeName,
      });
    } else {
      req.signal.removeEventListener("abort", onAbort);
      upstreamAbort.abort();
    }
  }

  // 2. FFmpeg remux / on-the-fly 360p transcode capped strictly <= 200 MB
  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    if (format === "mp4") {
      const passthroughRes = await tryPassthroughSmallMp4({
        candidateLinks,
        safeName,
        reqSignal: req.signal,
      });
      if (passthroughRes) return passthroughRes;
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

  let ffSession = await startFfmpegProcessAndWaitFirstChunk({
    ffmpegBin,
    inputMode: "pipe",
    sourceUrl: safeCheck.url.toString(),
    signCookie: source.signCookie || undefined,
    plan,
    reqSignal: req.signal,
    upstreamAbort,
  });

  // If pre-resolved u= expired mid-pipe, re-resolve fresh URL once and retry pipe:0
  if (!ffSession.ok && parsed.data.u && effectiveId && !req.signal.aborted) {
    const fresh = await resolveLinksWithRetry(parsed.data, true);
    if (fresh && fresh.links.length > 0) {
      candidateLinks = fresh.links;
      resolvedTitle = fresh.title || resolvedTitle;
      durationSeconds = durationSeconds || fresh.durationSeconds;
      const freshPicked = selectSourceForDataSaver360(candidateLinks);
      if (freshPicked.source) {
        source = freshPicked.source;
        direct360Stream = freshPicked.direct360Stream;
        const freshCheck = await assertSafeMovieboxRelayUrl(source.url);
        if (freshCheck.ok) {
          safeCheck = freshCheck;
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
          const retryAbort = new AbortController();
          const onRetryAbort = () => retryAbort.abort();
          req.signal.addEventListener("abort", onRetryAbort, { once: true });
          ffSession = await startFfmpegProcessAndWaitFirstChunk({
            ffmpegBin,
            inputMode: "pipe",
            sourceUrl: safeCheck.url.toString(),
            signCookie: source.signCookie || undefined,
            plan,
            reqSignal: req.signal,
            upstreamAbort: retryAbort,
          });
          req.signal.removeEventListener("abort", onRetryAbort);
        }
      }
    }
  }

  // If pipe:0 failed (e.g. non-faststart MP4 with moov at end), retry with seekable -i <url> on system ffmpeg
  if (!ffSession.ok && !req.signal.aborted && !isStaticFfmpegBinary(ffmpegBin)) {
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
    if (format === "mp4" && !req.signal.aborted) {
      const passthroughRes = await tryPassthroughSmallMp4({
        candidateLinks,
        safeName,
        reqSignal: req.signal,
      });
      if (passthroughRes) return passthroughRes;
    }
    return NextResponse.json(
      { error: ffSession.error, code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }

  const activeSession = ffSession;
  req.signal.removeEventListener("abort", onAbort);
  req.signal.addEventListener("abort", activeSession.stopAll, { once: true });

  let closed = false;
  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(activeSession.firstChunk));

      const stdout = activeSession.child.stdout;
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
