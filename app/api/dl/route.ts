import { NextRequest, NextResponse } from "next/server";
import {
  acquireIpStreamSlot,
  assertSafeUpstreamUrl,
  formatContentDisposition,
  verifySignedDlParams,
} from "@/lib/dl-signing";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  shouldIncludeContentLength,
} from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MOVIEBOX_REFERERS: ReadonlyArray<{ referer: string; origin: string }> = [
  { referer: "https://123moviesfree.club/", origin: "https://123moviesfree.club" },
  { referer: "https://movie-box.co/", origin: "https://movie-box.co" },
  { referer: "https://movieboxonline.net/", origin: "https://movieboxonline.net" },
];

function extractClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "127.0.0.1";
}

function isMovieboxCdnHost(hostname: string): boolean {
  const hostLower = hostname.toLowerCase();
  return (
    hostLower.endsWith(".hakunaymatata.com") ||
    hostLower.endsWith(".aoneroom.com") ||
    hostLower.endsWith(".inmoviebox.com")
  );
}

function buildUpstreamHeaders(
  url: URL,
  range: string | null,
  movieboxProfileIndex = 0
): Headers {
  const isMoviebox = isMovieboxCdnHost(url.hostname);
  const headers = new Headers({
    "User-Agent": isMoviebox
      ? "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36"
      : "ReelDownloadProxy/1.0",
  });
  if (isMoviebox) {
    const profile =
      MOVIEBOX_REFERERS[movieboxProfileIndex % MOVIEBOX_REFERERS.length];
    headers.set("Referer", profile.referer);
    headers.set("Origin", profile.origin);
    headers.set("Accept", "*/*");
  }
  if (range) {
    headers.set("Range", range);
  }
  return headers;
}

async function fetchUpstreamWithRedirects(options: {
  initialUrl: URL;
  method: "GET" | "HEAD";
  range: string | null;
  signal: AbortSignal;
}): Promise<
  | { ok: true; res: Response }
  | { ok: false; status: number; error: string }
> {
  const isMoviebox = isMovieboxCdnHost(options.initialUrl.hostname);
  const maxProfiles = isMoviebox ? MOVIEBOX_REFERERS.length : 1;
  let lastRes: Response | null = null;

  for (let i = 0; i < maxProfiles; i += 1) {
    const headers = buildUpstreamHeaders(options.initialUrl, options.range, i);
    const hopAbort = new AbortController();
    const onAbort = () => hopAbort.abort();
    if (options.signal.aborted) {
      hopAbort.abort();
    } else {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }
    const hopTimer = setTimeout(() => hopAbort.abort(), 8000);

    let res: Response;
    try {
      res = await fetch(options.initialUrl.toString(), {
        method: options.method,
        headers,
        redirect: "manual",
        signal: hopAbort.signal,
      });
    } catch {
      clearTimeout(hopTimer);
      options.signal.removeEventListener("abort", onAbort);
      if (options.signal.aborted) {
        return { ok: false, status: 499, error: "Client aborted download" };
      }
      if (i + 1 < maxProfiles) continue;
      return { ok: false, status: 504, error: "Upstream header timeout" };
    }
    clearTimeout(hopTimer);
    options.signal.removeEventListener("abort", onAbort);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      void res.body?.cancel().catch(() => {});
      if (!location) {
        return { ok: false, status: 502, error: "Upstream redirect missing target" };
      }
      const nextUrl = new URL(location, options.initialUrl).toString();
      const redirectCheck = await assertSafeUpstreamUrl(nextUrl);
      if (redirectCheck.kind !== "http") {
        return {
          ok: false,
          status: 400,
          error: "Upstream redirect blocked by security policy",
        };
      }
      const followedHeaders = buildUpstreamHeaders(
        redirectCheck.url,
        options.range,
        i
      );
      const followAbort = new AbortController();
      const onFollowAbort = () => followAbort.abort();
      if (options.signal.aborted) followAbort.abort();
      else options.signal.addEventListener("abort", onFollowAbort, { once: true });
      const followTimer = setTimeout(() => followAbort.abort(), 8000);

      let followedRes: Response;
      try {
        followedRes = await fetch(redirectCheck.url.toString(), {
          method: options.method,
          headers: followedHeaders,
          redirect: "manual",
          signal: followAbort.signal,
        });
      } catch {
        clearTimeout(followTimer);
        options.signal.removeEventListener("abort", onFollowAbort);
        if (options.signal.aborted) {
          return { ok: false, status: 499, error: "Client aborted download" };
        }
        if (i + 1 < maxProfiles) continue;
        return { ok: false, status: 504, error: "Upstream redirect timeout" };
      }
      clearTimeout(followTimer);
      options.signal.removeEventListener("abort", onFollowAbort);
      if (
        isMoviebox &&
        i + 1 < maxProfiles &&
        (followedRes.status === 403 || followedRes.status === 429)
      ) {
        void followedRes.body?.cancel().catch(() => {});
        lastRes = followedRes;
        continue;
      }
      return { ok: true, res: followedRes };
    }

    if (
      isMoviebox &&
      i + 1 < maxProfiles &&
      (res.status === 403 || res.status === 429)
    ) {
      void res.body?.cancel().catch(() => {});
      lastRes = res;
      continue;
    }

    return { ok: true, res };
  }

  return lastRes
    ? { ok: true, res: lastRes }
    : { ok: false, status: 502, error: "Upstream request failed" };
}

export async function HEAD(req: NextRequest) {
  const verified = verifySignedDlParams(req.nextUrl.searchParams);
  if (!verified.ok) {
    return new NextResponse(null, { status: verified.status });
  }

  const { payload } = verified;
  const targetCheck = await assertSafeUpstreamUrl(payload.u);
  if (targetCheck.kind === "blocked") {
    return new NextResponse(null, { status: 400 });
  }

  if (targetCheck.kind === "magnet") {
    if (req.nextUrl.searchParams.get("raw") === "magnet") {
      return new NextResponse(null, {
        status: 302,
        headers: {
          Location: targetCheck.url,
          "Cache-Control": "no-store",
        },
      });
    }
    const torrentFn = payload.fn.endsWith(".torrent")
      ? payload.fn
      : `${payload.fn.replace(/\.[a-z0-9]+$/i, "")}.torrent`;
    return new NextResponse(null, {
      status: 200,
      headers: {
        "Content-Type": "application/x-bittorrent",
        "Content-Disposition": formatContentDisposition(torrentFn),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 7000);
  try {
    let probe = await fetchUpstreamWithRedirects({
      initialUrl: targetCheck.url,
      method: "HEAD",
      range: null,
      signal: abort.signal,
    });

    const headHasLength = Boolean(
      probe.ok && probe.res.ok && probe.res.headers.get("content-length")
    );
    if (!probe.ok || !probe.res.ok || !headHasLength) {
      if (probe.ok) {
        void probe.res.body?.cancel().catch(() => {});
      }
      probe = await fetchUpstreamWithRedirects({
        initialUrl: targetCheck.url,
        method: "GET",
        range: "bytes=0-0",
        signal: abort.signal,
      });
    }

    if (!probe.ok) {
      return new NextResponse(null, { status: probe.status });
    }

    const res = probe.res;
    void res.body?.cancel().catch(() => {});

    const contentType = (
      res.headers.get("content-type") || "application/octet-stream"
    ).toLowerCase();
    if (
      contentType.includes("text/html") ||
      contentType.includes("application/xhtml+xml")
    ) {
      return new NextResponse(null, { status: 422 });
    }
    if (!res.ok) {
      return new NextResponse(null, { status: 502 });
    }

    const outHeaders = new Headers();
    outHeaders.set("Content-Type", contentType);
    outHeaders.set("Content-Disposition", formatContentDisposition(payload.fn));
    outHeaders.set("Cache-Control", "no-store");
    outHeaders.set("X-Content-Type-Options", "nosniff");
    outHeaders.set(
      "Accept-Ranges",
      res.headers.get("accept-ranges") || "bytes"
    );

    const contentRange = res.headers.get("content-range");
    const totalMatch = contentRange?.match(/\/(\d+)$/);
    if (totalMatch) {
      applySafeContentLengthHeader(outHeaders, totalMatch[1]);
    } else {
      const len = res.headers.get("content-length");
      if (len) applySafeContentLengthHeader(outHeaders, len);
    }

    return new NextResponse(null, { status: 200, headers: outHeaders });
  } catch {
    return new NextResponse(null, { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: NextRequest) {
  const verified = verifySignedDlParams(req.nextUrl.searchParams);
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.reason },
      { status: verified.status }
    );
  }

  const { payload } = verified;
  const targetCheck = await assertSafeUpstreamUrl(payload.u);

  if (targetCheck.kind === "blocked") {
    return NextResponse.json({ error: targetCheck.reason }, { status: 400 });
  }

  if (targetCheck.kind === "magnet") {
    return NextResponse.json(
      { error: "Torrent/magnet downloads are disabled" },
      { status: 410 }
    );
  }

  const clientIp = extractClientIp(req);
  const slot = acquireIpStreamSlot(clientIp, 3);
  if (!slot.acquired) {
    return NextResponse.json(
      { error: "Too many concurrent download streams for this IP" },
      { status: 429 }
    );
  }

  const upstreamAbort = new AbortController();
  const onClientAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  try {
    const fetched = await fetchUpstreamWithRedirects({
      initialUrl: targetCheck.url,
      method: "GET",
      range: req.headers.get("range"),
      signal: upstreamAbort.signal,
    });

    if (!fetched.ok) {
      upstreamAbort.abort();
      slot.release();
      return NextResponse.json(
        { error: fetched.error },
        { status: fetched.status }
      );
    }

    return forwardUpstreamStream(
      fetched.res,
      payload.fn,
      upstreamAbort,
      slot.release,
      req
    );
  } catch {
    slot.release();
    req.signal.removeEventListener("abort", onClientAbort);
    return NextResponse.json(
      { error: "Upstream download stream failed" },
      { status: 502 }
    );
  }
}

function forwardUpstreamStream(
  upstreamRes: Response,
  filename: string,
  upstreamAbort: AbortController,
  releaseSlot: () => void,
  req: NextRequest
): NextResponse | Promise<NextResponse> {
  const contentType = (
    upstreamRes.headers.get("content-type") || "application/octet-stream"
  ).toLowerCase();

  if (
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml")
  ) {
    upstreamAbort.abort();
    releaseSlot();
    return NextResponse.json(
      { error: "Upstream returned HTML instead of a media stream" },
      { status: 422 }
    );
  }

  if (!upstreamRes.ok || !upstreamRes.body) {
    upstreamAbort.abort();
    releaseSlot();
    return NextResponse.json(
      { error: `Upstream returned status ${upstreamRes.status}` },
      { status: 502 }
    );
  }

  const status = upstreamRes.status === 206 ? 206 : 200;
  const outHeaders = new Headers();
  applyChunkedStreamingHeaders(outHeaders, {
    contentType,
    attachmentFilename: null,
    acceptRanges: true,
  });
  outHeaders.set("Content-Disposition", formatContentDisposition(filename));

  const contentRange = upstreamRes.headers.get("content-range");
  if (contentRange) outHeaders.set("Content-Range", contentRange);
  const acceptRanges = upstreamRes.headers.get("accept-ranges");
  if (acceptRanges) outHeaders.set("Accept-Ranges", acceptRanges);

  const safeLen = shouldIncludeContentLength({
    method: req.method,
    status,
    rawContentLength: upstreamRes.headers.get("content-length"),
    contentRange,
  });
  applySafeContentLengthHeader(outHeaders, safeLen);

  if (status === 206 && safeLen) {
    return upstreamRes.arrayBuffer().then((arr) => {
      const smallBuf = new Uint8Array(arr);
      applySafeContentLengthHeader(outHeaders, String(smallBuf.byteLength));
      releaseSlot();
      return new NextResponse(smallBuf, {
        status: 206,
        headers: outHeaders,
      });
    });
  }

  const reader = upstreamRes.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          releaseSlot();
          controller.close();
          return;
        }
        if (value) {
          controller.enqueue(value);
        }
      } catch (err) {
        upstreamAbort.abort();
        releaseSlot();
        controller.error(err);
      }
    },
    cancel() {
      upstreamAbort.abort();
      void reader.cancel().catch(() => {});
      releaseSlot();
    },
  });

  req.signal.addEventListener(
    "abort",
    () => {
      upstreamAbort.abort();
      void reader.cancel().catch(() => {});
      releaseSlot();
    },
    { once: true }
  );

  return new NextResponse(stream, {
    status,
    headers: outHeaders,
  });
}
