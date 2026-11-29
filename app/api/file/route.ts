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
import { formatAttachmentContentDisposition } from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function isVideoContentType(ct: string | null): boolean {
  if (!ct) return true;
  const lower = ct.toLowerCase();
  return !lower.includes("text/html") && !lower.includes("application/json");
}

export async function GET(req: NextRequest) {
  const startTime = Date.now();
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const type = sp.get("type");
  const id = sp.get("id")?.trim();
  const se = sp.get("se") || sp.get("season") || "1";
  const ep = sp.get("ep") || sp.get("episode") || "1";
  const qualityParam = sp.get("quality") || "360p";
  const format: "mp4" | "mkv" = sp.get("format") === "mkv" ? "mkv" : "mp4";
  const sub = sp.get("sub")?.trim() || "";

  if ((type !== "movie" && type !== "tv") || !id) {
    return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });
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
    return NextResponse.json({ error: "No sources found" }, { status: 404 });
  }

  const matched = matchDownloadTier(payload.downloads, qualityParam);
  if (!matched) {
    return NextResponse.json({ error: "No matching quality tier" }, { status: 404 });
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
  if (!headRes || headRes.status >= 400 || !isVideoContentType(headRes.headers.get("content-type"))) {
    const altHost =
      activeHost === PRIMARY_DOWNLOAD_HOST
        ? SECONDARY_DOWNLOAD_HOST
        : PRIMARY_DOWNLOAD_HOST;
    const altUrl = rewriteUrlHost(targetUrl, altHost);
    const altHead = await probeHead(altUrl);
    if (altHead && altHead.ok && isVideoContentType(altHead.headers.get("content-type"))) {
      targetUrl = altUrl;
      headRes = altHead;
    }
  }

  // Prefer 302 redirect when HEAD confirms valid stream
  if (headRes && headRes.status >= 200 && headRes.status < 400 && isVideoContentType(headRes.headers.get("content-type"))) {
    console.log(
      `[LOG] type=${type} id=${id} quality=${matched.quality} format=${format} status=302 latency=${Date.now() - startTime}ms`
    );
    return NextResponse.redirect(targetUrl, 302);
  }

  // Stream-proxy fallback only if HEAD verification failed (e.g. strict 403)
  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const streamRes = await fetch(targetUrl, {
      headers: { "User-Agent": "ReelDownloader/1.0" },
      redirect: "follow",
      signal: upstreamAbort.signal,
    });

    if (
      streamRes.ok &&
      streamRes.body &&
      isVideoContentType(streamRes.headers.get("content-type"))
    ) {
      console.log(
        `[LOG] type=${type} id=${id} quality=${matched.quality} format=${format} status=200-proxy latency=${Date.now() - startTime}ms`
      );
      const reader = streamRes.body.getReader();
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
        headers: {
          "Content-Type":
            streamRes.headers.get("content-type") ||
            (format === "mkv" ? "video/x-matroska" : "video/mp4"),
          "Content-Disposition": formatAttachmentContentDisposition(
            `${type}-${id}-${matched.quality}.${format}`
          ),
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  } catch {
    upstreamAbort.abort();
  } finally {
    req.signal.removeEventListener("abort", onAbort);
  }

  console.log(
    `[LOG] type=${type} id=${id} quality=${matched.quality} format=${format} status=503 latency=${Date.now() - startTime}ms`
  );
  return NextResponse.json(
    { error: "Upstream download server is currently busy. Please retry in a moment." },
    { status: 503, headers: { "Cache-Control": "no-store" } }
  );
}
