import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
  buildUpstreamDownloadUrl,
  matchDownloadTier,
  rewriteUrlHost,
  type UpstreamManifestPayload,
} from "@/lib/file-resolver";
import {
  MAX_BUFFERED_CONTENT_LENGTH_BYTES,
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  shouldIncludeContentLength,
} from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

function isVideoContentType(ct: string | null): boolean {
  if (!ct) return true;
  const lower = ct.toLowerCase();
  return !lower.includes("text/html") && !lower.includes("application/json");
}

async function resolveFileDownloadTarget(req: NextRequest): Promise<
  | {
      ok: true;
      type: "movie" | "tv";
      id: string;
      quality: string;
      format: "mp4" | "mkv";
      dispositionMode: "inline" | "attachment";
      targetUrl: string;
      headRes: Response | null;
      startTime: number;
    }
  | { ok: false; response: NextResponse }
> {
  const startTime = Date.now();
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type");
  const id = sp.get("id")?.trim();
  const se = sp.get("se") || sp.get("season") || "1";
  const ep = sp.get("ep") || sp.get("episode") || "1";
  const qualityParam = sp.get("quality") || "360p";
  const format: "mp4" | "mkv" = sp.get("format") === "mkv" ? "mkv" : "mp4";
  const rawSub = sp.get("sub")?.trim();
  const sub = rawSub && rawSub !== "none" ? rawSub : "en";
  const dispositionMode: "inline" | "attachment" =
    sp.get("disposition") === "inline" ? "inline" : "attachment";

  if ((type !== "movie" && type !== "tv") || !id) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Invalid parameters" },
        { status: 400, headers: CORS_HEADERS }
      ),
    };
  }

  const apiKey = process.env.DOWNLOAD_API_KEY?.trim() || "";

  const fetchLinks = async (
    host: string,
    forceRefresh = false
  ): Promise<UpstreamManifestPayload | null> => {
    const path =
      type === "tv"
        ? `${host}/api/download/tv/${encodeURIComponent(id)}/${encodeURIComponent(se)}/${encodeURIComponent(ep)}`
        : `${host}/api/download/movie/${encodeURIComponent(id)}`;
    try {
      const res = await fetch(path, {
        headers: apiKey ? { "x-api-key": apiKey } : undefined,
        cache: forceRefresh ? "no-store" : "default",
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) return null;
      return (await res.json()) as UpstreamManifestPayload;
    } catch {
      return null;
    }
  };

  let activeHost = PRIMARY_DOWNLOAD_HOST;
  let payload = await fetchLinks(PRIMARY_DOWNLOAD_HOST, false);
  if (!payload?.downloads?.length) {
    payload = await fetchLinks(SECONDARY_DOWNLOAD_HOST, false);
    activeHost = SECONDARY_DOWNLOAD_HOST;
  }

  if (!payload?.downloads?.length) {
    console.log(
      `[LOG] type=${type} id=${id} quality=${qualityParam} format=${format} status=404 latency=${Date.now() - startTime}ms`
    );
    return {
      ok: false,
      response: NextResponse.json(
        { error: "No sources found" },
        { status: 404, headers: CORS_HEADERS }
      ),
    };
  }

  const matched = matchDownloadTier(payload.downloads, qualityParam);
  if (!matched) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "No matching quality tier" },
        { status: 404, headers: CORS_HEADERS }
      ),
    };
  }

  let targetUrl = buildUpstreamDownloadUrl({
    matched,
    format,
    host: activeHost,
    type,
    id,
    season: se,
    episode: ep,
    sub,
  });

  const probeHead = async (url: string) => {
    try {
      return await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(7000),
      });
    } catch {
      return null;
    }
  };

  let headRes = await probeHead(targetUrl);

  // On 403, re-resolve once with cache bypass
  if (headRes && headRes.status === 403) {
    const freshPayload = await fetchLinks(activeHost, true);
    const freshMatched = freshPayload?.downloads
      ? matchDownloadTier(freshPayload.downloads, matched.quality)
      : null;
    if (freshMatched) {
      targetUrl = buildUpstreamDownloadUrl({
        matched: freshMatched,
        format,
        host: activeHost,
        type,
        id,
        season: se,
        episode: ep,
        sub,
      });
      headRes = await probeHead(targetUrl);
    }
  }

  // If primary failed or returned non-video error, try secondary host
  if (
    !headRes ||
    headRes.status >= 400 ||
    !isVideoContentType(headRes.headers.get("content-type"))
  ) {
    const altHost =
      activeHost === PRIMARY_DOWNLOAD_HOST
        ? SECONDARY_DOWNLOAD_HOST
        : PRIMARY_DOWNLOAD_HOST;
    const altUrl = rewriteUrlHost(targetUrl, altHost);
    const altHead = await probeHead(altUrl);
    if (
      altHead &&
      altHead.status >= 200 &&
      altHead.status < 400 &&
      isVideoContentType(altHead.headers.get("content-type"))
    ) {
      targetUrl = altUrl;
      headRes = altHead;
    }
  }

  return {
    ok: true,
    type,
    id,
    quality: matched.quality,
    format,
    dispositionMode,
    targetUrl,
    headRes,
    startTime,
  };
}

export async function HEAD(req: NextRequest) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          "Retry-After": String(rateCheck.retryAfterSeconds),
        },
      }
    );
  }

  const resolved = await resolveFileDownloadTarget(req);
  if (!resolved.ok) {
    return resolved.response;
  }

  const { headRes, type, id, quality, format, dispositionMode } = resolved;
  if (
    headRes &&
    headRes.status >= 200 &&
    headRes.status < 400 &&
    isVideoContentType(headRes.headers.get("content-type"))
  ) {
    const outHeaders = new Headers(CORS_HEADERS);
    applyChunkedStreamingHeaders(outHeaders, {
      contentType:
        headRes.headers.get("content-type") ||
        (format === "mkv" ? "video/x-matroska" : "video/mp4"),
      attachmentFilename:
        dispositionMode === "inline"
          ? null
          : `${type}-${id}-${quality}.${format}`,
      acceptRanges: true,
    });
    const len = headRes.headers.get("content-length");
    if (len) {
      applySafeContentLengthHeader(outHeaders, len);
    }
    return new NextResponse(null, { status: 200, headers: outHeaders });
  }

  return NextResponse.json(
    { error: "Upstream download server is currently busy. Please retry in a moment." },
    { status: 503, headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } }
  );
}

export async function GET(req: NextRequest) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          "Retry-After": String(rateCheck.retryAfterSeconds),
        },
      }
    );
  }

  const resolved = await resolveFileDownloadTarget(req);
  if (!resolved.ok) {
    return resolved.response;
  }

  const {
    headRes,
    targetUrl,
    type,
    id,
    quality,
    format,
    dispositionMode,
    startTime,
  } = resolved;

  // Prefer 302 redirect when HEAD confirms valid stream
  if (
    headRes &&
    headRes.status >= 200 &&
    headRes.status < 400 &&
    isVideoContentType(headRes.headers.get("content-type"))
  ) {
    console.log(
      `[LOG] type=${type} id=${id} quality=${quality} format=${format} status=302 latency=${Date.now() - startTime}ms`
    );
    return new NextResponse(null, {
      status: 302,
      headers: {
        ...CORS_HEADERS,
        Location: targetUrl,
        "Cache-Control": "no-store",
      },
    });
  }

  // Stream-proxy fallback only if HEAD verification failed (e.g. strict 403)
  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  const cleanupAbort = () => req.signal.removeEventListener("abort", onAbort);
  req.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const upstreamHeaders: Record<string, string> = {
      "User-Agent": "ReelDownloader/1.0",
    };
    const incomingRange = req.headers.get("range");
    const sentSyntheticRange = !incomingRange && dispositionMode === "inline";
    if (incomingRange) {
      upstreamHeaders["Range"] = incomingRange;
    } else if (sentSyntheticRange) {
      upstreamHeaders["Range"] = "bytes=0-";
    }

    let streamRes = await fetch(targetUrl, {
      headers: upstreamHeaders,
      redirect: "follow",
      signal: upstreamAbort.signal,
    });

    if (streamRes.status === 416 && sentSyntheticRange) {
      void streamRes.body?.cancel().catch(() => {});
      delete upstreamHeaders["Range"];
      streamRes = await fetch(targetUrl, {
        headers: upstreamHeaders,
        redirect: "follow",
        signal: upstreamAbort.signal,
      });
    }

    if (streamRes.status === 416) {
      void streamRes.body?.cancel().catch(() => {});
      cleanupAbort();
      const outHeaders = new Headers(CORS_HEADERS);
      const cr = streamRes.headers.get("content-range");
      if (cr) outHeaders.set("Content-Range", cr);
      return new NextResponse(null, { status: 416, headers: outHeaders });
    }

    if (
      streamRes.ok &&
      streamRes.body &&
      isVideoContentType(streamRes.headers.get("content-type"))
    ) {
      const contentType =
        streamRes.headers.get("content-type") ||
        (format === "mkv" ? "video/x-matroska" : "video/mp4");
      const contentRange = streamRes.headers.get("content-range");
      const safeContentLength = shouldIncludeContentLength({
        method: "GET",
        status: streamRes.status,
        rawContentLength: streamRes.headers.get("content-length"),
        contentRange,
      });

      const outHeaders = new Headers(CORS_HEADERS);
      applyChunkedStreamingHeaders(outHeaders, {
        contentType,
        attachmentFilename:
          dispositionMode === "inline"
            ? null
            : `${type}-${id}-${quality}.${format}`,
        acceptRanges: true,
      });
      if (contentRange) outHeaders.set("Content-Range", contentRange);
      applySafeContentLengthHeader(outHeaders, safeContentLength);

      if (
        streamRes.status === 206 &&
        safeContentLength &&
        Number(safeContentLength) <= MAX_BUFFERED_CONTENT_LENGTH_BYTES
      ) {
        const smallBuf = new Uint8Array(await streamRes.arrayBuffer());
        applySafeContentLengthHeader(outHeaders, String(smallBuf.byteLength));
        cleanupAbort();
        console.log(
          `[LOG] type=${type} id=${id} quality=${quality} format=${format} status=206-proxy latency=${Date.now() - startTime}ms`
        );
        return new NextResponse(smallBuf, { status: 206, headers: outHeaders });
      }

      console.log(
        `[LOG] type=${type} id=${id} quality=${quality} format=${format} status=${streamRes.status}-proxy latency=${Date.now() - startTime}ms`
      );
      const reader = streamRes.body.getReader();
      const webStream = new ReadableStream<Uint8Array>({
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
      return new NextResponse(webStream, {
        status: streamRes.status,
        headers: outHeaders,
      });
    }

    void streamRes.body?.cancel().catch(() => {});
    cleanupAbort();
  } catch {
    upstreamAbort.abort();
    cleanupAbort();
  }

  console.log(
    `[LOG] type=${type} id=${id} quality=${quality} format=${format} status=503 latency=${Date.now() - startTime}ms`
  );
  return NextResponse.json(
    { error: "Upstream download server is currently busy. Please retry in a moment." },
    { status: 503, headers: { ...CORS_HEADERS, "Cache-Control": "no-store" } }
  );
}
