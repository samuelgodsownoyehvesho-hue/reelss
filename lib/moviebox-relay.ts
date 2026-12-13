import { NextRequest, NextResponse } from "next/server";
import {
  isServerlessDeployment,
  resolveBraflixCdnFallbackUrl,
} from "./braflix-fallback";
import { openMovieboxRelayResponse } from "./moviebox-relay-core";
import { getRemuxServerOrigin, proxyToRemuxServer } from "./remux-proxy";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
} from "./stream-headers";

export {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
  isMovieboxRelayHostAllowed,
  openMovieboxRelayResponse,
  openMovieboxRelayUpstreamStream,
  type RelayOpenedMedia,
  type RelayOpenError,
} from "./moviebox-relay-core";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

async function tryBraflixRelayFallback(
  req: NextRequest,
  mode: "stream" | "download",
  signal: AbortSignal
): Promise<NextResponse | null> {
  const sp = req.nextUrl.searchParams;
  const tid = sp.get("tid")?.trim() || undefined;
  const mid = sp.get("mid")?.trim() || undefined;
  const mtitle = sp.get("mtitle")?.trim() || undefined;
  const rawName = sp.get("name")?.trim() || undefined;
  const mq = sp.get("mq")?.trim() || "";
  const mseRaw = sp.get("mse")?.trim() || "";
  const mepRaw = sp.get("mep")?.trim() || "";
  const mse = Number.parseInt(mseRaw, 10);
  const mep = Number.parseInt(mepRaw, 10);
  const format: "mp4" | "mkv" = sp.get("format") === "mkv" ? "mkv" : "mp4";
  const mtype =
    sp.get("mtype") === "tv"
      ? "tv"
      : sp.get("mtype") === "movie"
        ? "movie"
        : Number.isFinite(mse) && mse > 0 && Number.isFinite(mep) && mep > 0
          ? "tv"
          : undefined;

  const fallbackId =
    tid || (mid && !/^\d{13,}$/.test(mid) ? mid : undefined);

  if (!fallbackId && !mtitle) {
    return null;
  }

  const mqDigits = mq.replace(/\D+/g, "");
  const qualityTier = mqDigits ? `${mqDigits}p` : "360p";
  const resolved = await resolveBraflixCdnFallbackUrl({
    tid: fallbackId,
    title: mtitle || rawName?.replace(/\s+\d{3,4}p.*$/i, ""),
    year: sp.get("myear")?.trim() || undefined,
    type: mtype,
    se: Number.isFinite(mse) && mse > 0 ? mse : undefined,
    ep: Number.isFinite(mep) && mep > 0 ? mep : undefined,
    quality: qualityTier,
    format,
    explicitName: rawName,
    signal,
  }).catch(() => ({ ok: false as const }));

  if (!resolved.ok) {
    return null;
  }

  if (req.method.toUpperCase() === "HEAD") {
    const outHeaders = new Headers(CORS_HEADERS);
    applyChunkedStreamingHeaders(outHeaders, {
      contentType: resolved.contentType,
      attachmentFilename: mode === "download" ? resolved.filename : null,
      acceptRanges: true,
    });
    const safeHeadLen =
      resolved.contentLength ||
      (resolved.matchedSize > 0 ? String(resolved.matchedSize) : null);
    if (safeHeadLen) {
      applySafeContentLengthHeader(outHeaders, safeHeadLen);
    }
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

export async function handleMovieboxRelay(
  req: NextRequest,
  mode: "stream" | "download"
): Promise<NextResponse> {
  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  const cleanupAbort = () => req.signal.removeEventListener("abort", onAbort);
  req.signal.addEventListener("abort", onAbort, { once: true });

  try {
    // On serverless platforms, if no explicit direct CDN URL (`u=`) was passed, hand off
    // directly via 302 redirect to Braflix CDN whenever available instead of failing resolution.
    const explicitUrl = req.nextUrl.searchParams.get("u")?.trim();
    if (isServerlessDeployment() && !explicitUrl) {
      const directFallback = await tryBraflixRelayFallback(
        req,
        mode,
        upstreamAbort.signal
      );
      if (directFallback) {
        cleanupAbort();
        return directFallback;
      }
    }

    const opened = await openMovieboxRelayResponse({
      searchParams: req.nextUrl.searchParams,
      method: req.method,
      rangeHeader: req.headers.get("range"),
      mode,
      signal: upstreamAbort.signal,
    });

    if (!opened.ok) {
      const directFallback = await tryBraflixRelayFallback(
        req,
        mode,
        upstreamAbort.signal
      );
      if (directFallback) {
        cleanupAbort();
        return directFallback;
      }

      if (isServerlessDeployment() && getRemuxServerOrigin()) {
        const proxied = await proxyToRemuxServer(req, { timeoutMs: 12_000 });
        if (proxied && proxied.status < 500) {
          cleanupAbort();
          return proxied;
        }
      }

      upstreamAbort.abort();
      cleanupAbort();
      return NextResponse.json(
        { error: opened.error, code: opened.status },
        { status: opened.status, headers: CORS_HEADERS }
      );
    }

    const outHeaders = new Headers(CORS_HEADERS);
    applyChunkedStreamingHeaders(outHeaders, {
      contentType: opened.contentType,
      attachmentFilename: mode === "download" ? opened.safeFilename : null,
      acceptRanges: true,
    });
    if (opened.contentRange) outHeaders.set("Content-Range", opened.contentRange);
    outHeaders.set("Accept-Ranges", opened.acceptRanges);
    applySafeContentLengthHeader(outHeaders, opened.safeContentLength);
    if (!opened.safeContentLength && opened.totalLengthHint) {
      outHeaders.set("X-Safe-Content-Length", opened.totalLengthHint);
    }

    if (opened.isHead) {
      void opened.upstreamRes.body?.cancel().catch(() => {});
      cleanupAbort();
      return new NextResponse(null, { status: 200, headers: outHeaders });
    }

    // For small bounded 206 byte ranges <= 4 MiB, return Uint8Array so NextResponse preserves Content-Length
    if (
      opened.status === 206 &&
      opened.safeContentLength &&
      Number(opened.safeContentLength) <= 4 * 1024 * 1024
    ) {
      try {
        const smallBuf = new Uint8Array(await opened.upstreamRes.arrayBuffer());
        applySafeContentLengthHeader(outHeaders, String(smallBuf.byteLength));
        cleanupAbort();
        return new NextResponse(smallBuf, {
          status: 206,
          headers: outHeaders,
        });
      } catch {
        upstreamAbort.abort();
        cleanupAbort();
        return NextResponse.json(
          { error: "Upstream partial content relay failed", code: 502 },
          { status: 502, headers: CORS_HEADERS }
        );
      }
    }

    if (!opened.upstreamRes.body) {
      upstreamAbort.abort();
      cleanupAbort();
      return NextResponse.json(
        { error: "Upstream media stream missing body", code: 502 },
        { status: 502, headers: CORS_HEADERS }
      );
    }

    const reader = opened.upstreamRes.body.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            cleanupAbort();
            controller.close();
            return;
          }
          if (value) controller.enqueue(value);
        } catch (err) {
          upstreamAbort.abort();
          cleanupAbort();
          controller.error(err);
        }
      },
      cancel() {
        upstreamAbort.abort();
        cleanupAbort();
        void reader.cancel().catch(() => {});
      },
    });

    return new NextResponse(stream, {
      status: opened.status,
      headers: outHeaders,
    });
  } catch {
    upstreamAbort.abort();
    cleanupAbort();
    return NextResponse.json(
      { error: "Upstream media relay failed", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
