import dns from "node:dns/promises";
import { NextRequest, NextResponse } from "next/server";
import { isPrivateOrBlockedIp } from "./dl-signing";
import { sanitizeMp4Filename } from "./moviebox";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  sanitizeMediaFilename,
  shouldIncludeContentLength,
} from "./stream-headers";

const RELAY_HOST_REGEX = /(^|\.)(aoneroom\.com|hakunaymatata\.com|inmoviebox\.com)$/;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export function isMovieboxRelayHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();
  if (!host) return false;
  return RELAY_HOST_REGEX.test(host);
}

export async function assertSafeMovieboxRelayUrl(
  rawUrl: string,
  options: { skipDns?: boolean } = {}
): Promise<{ ok: true; url: URL } | { ok: false; status: 400 | 403; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, status: 400, reason: "Invalid media URL" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, status: 403, reason: "Unsupported URL protocol" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, status: 403, reason: "Credentials in URL are forbidden" };
  }

  if (!isMovieboxRelayHostAllowed(parsed.hostname)) {
    return { ok: false, status: 403, reason: "Upstream host is not allowlisted" };
  }

  if (!options.skipDns) {
    try {
      const records = await dns.lookup(parsed.hostname, { all: true });
      if (
        records.length > 0 &&
        records.some((r) => isPrivateOrBlockedIp(r.address))
      ) {
        return { ok: false, status: 403, reason: "Blocked upstream target IP" };
      }
    } catch {
      // Serverless DNS sandboxing warning ignored; hostname allowlist check passed
    }
  }

  return { ok: true, url: parsed };
}

interface RelayProfile {
  userAgent: string;
  referer: string;
}

const EXO_PROFILE: RelayProfile = {
  userAgent: "ExoPlayerLib/2.19.1",
  referer: "https://www.movieboxpro.app/",
};

const MIRROR_PROFILES: ReadonlyArray<RelayProfile> = [
  {
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36",
    referer: "https://123moviesfree.club/",
  },
  {
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36",
    referer: "https://movie-box.co/",
  },
  {
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36",
    referer: "https://movieboxonline.net/",
  },
  EXO_PROFILE,
];

export function buildMovieboxFfmpegHeaders(signCookie?: string): string {
  const lines = signCookie
    ? [
        `User-Agent: ${EXO_PROFILE.userAgent}`,
        `Referer: ${EXO_PROFILE.referer}`,
        `Cookie: ${signCookie.replace(/[\r\n]/g, "")}`,
      ]
    : [
        `User-Agent: ${MIRROR_PROFILES[0].userAgent}`,
        `Referer: ${MIRROR_PROFILES[0].referer}`,
      ];
  return `${lines.join("\r\n")}\r\n`;
}

async function fetchSingleProfileWithRedirects(options: {
  url: URL;
  method: "GET" | "HEAD";
  range: string | null;
  signCookie?: string;
  profile: RelayProfile;
  signal: AbortSignal;
}): Promise<Response> {
  let currentUrl = options.url;

  for (let hop = 0; hop < 5; hop += 1) {
    const headers = new Headers({
      "User-Agent": options.profile.userAgent,
      Referer: options.profile.referer,
      Accept: "*/*",
    });
    if (options.signCookie) {
      headers.set("Cookie", options.signCookie);
    }
    if (options.range) {
      headers.set("Range", options.range);
    }

    const headerAbort = new AbortController();
    const onParentAbort = () => headerAbort.abort();
    if (options.signal.aborted) {
      headerAbort.abort();
    } else {
      options.signal.addEventListener("abort", onParentAbort, { once: true });
    }
    const headerTimer = setTimeout(() => headerAbort.abort(), 8000);

    let res: Response;
    try {
      res = await fetch(currentUrl.toString(), {
        method: options.method,
        headers,
        redirect: "manual",
        signal: headerAbort.signal,
      });
    } catch {
      clearTimeout(headerTimer);
      options.signal.removeEventListener("abort", onParentAbort);
      if (options.signal.aborted) {
        throw new Error("Client aborted");
      }
      return new Response(null, { status: 504 });
    }

    clearTimeout(headerTimer);
    options.signal.removeEventListener("abort", onParentAbort);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      void res.body?.cancel().catch(() => {});
      if (!location) {
        return res;
      }
      const nextRaw = new URL(location, currentUrl).toString();
      const check = await assertSafeMovieboxRelayUrl(nextRaw);
      if (!check.ok) {
        return new Response(null, { status: check.status });
      }
      currentUrl = check.url;
      continue;
    }

    return res;
  }

  return new Response(null, { status: 502 });
}

async function fetchRelayUpstream(options: {
  url: URL;
  method: "GET" | "HEAD";
  range: string | null;
  signCookie?: string;
  signal: AbortSignal;
}): Promise<Response> {
  const profiles = options.signCookie
    ? [EXO_PROFILE, ...MIRROR_PROFILES.slice(0, 3)]
    : MIRROR_PROFILES;

  let lastRes: Response | null = null;

  for (let i = 0; i < profiles.length; i += 1) {
    const res = await fetchSingleProfileWithRedirects({
      url: options.url,
      method: options.method,
      range: options.range,
      signCookie: options.signCookie,
      profile: profiles[i],
      signal: options.signal,
    });

    if (
      i + 1 < profiles.length &&
      (res.status === 403 ||
        res.status === 410 ||
        res.status === 428 ||
        res.status === 429)
    ) {
      void res.body?.cancel().catch(() => {});
      lastRes = res;
      continue;
    }

    return res;
  }

  return lastRes as Response;
}

export async function openMovieboxRelayUpstreamStream(options: {
  rawUrl: string;
  signCookie?: string;
  range?: string | null;
  signal: AbortSignal;
}): Promise<
  | { ok: true; stream: ReadableStream<Uint8Array>; contentLength?: number }
  | { ok: false; status: number; reason: string }
> {
  const check = await assertSafeMovieboxRelayUrl(options.rawUrl);
  if (!check.ok) {
    return { ok: false, status: check.status, reason: check.reason };
  }

  const upstreamRes = await fetchRelayUpstream({
    url: check.url,
    method: "GET",
    range: options.range ?? null,
    signCookie: options.signCookie,
    signal: options.signal,
  });

  const ct = (upstreamRes.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html")) {
    void upstreamRes.body?.cancel().catch(() => {});
    return {
      ok: false,
      status: 502,
      reason: "Upstream returned HTML instead of media",
    };
  }

  if (!upstreamRes.ok || !upstreamRes.body) {
    void upstreamRes.body?.cancel().catch(() => {});
    return {
      ok: false,
      status: 502,
      reason: `Upstream returned ${upstreamRes.status}`,
    };
  }

  const lenRaw = upstreamRes.headers.get("content-length");
  const len = lenRaw ? Number.parseInt(lenRaw, 10) : undefined;
  return {
    ok: true,
    stream: upstreamRes.body,
    contentLength: len && Number.isFinite(len) ? len : undefined,
  };
}

function isUsableMediaResponse(res: Response, isHead: boolean): boolean {
  const ct = (res.headers.get("content-type") || "video/mp4").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) {
    return false;
  }
  return res.ok && (isHead || Boolean(res.body));
}

export async function handleMovieboxRelay(
  req: NextRequest,
  mode: "stream" | "download"
): Promise<NextResponse> {
  const sp = req.nextUrl.searchParams;
  const rawUrl = sp.get("u")?.trim() || "";
  const signCookie = sp.get("c")?.trim() || "";
  const rawName = sp.get("name")?.trim() || "moviebox-video";
  const extParam = sp.get("format") === "mkv" ? "mkv" : "mp4";
  const mid = sp.get("mid")?.trim() || "";
  const mqRaw = sp.get("mq")?.trim() || "";
  const mseRaw = sp.get("mse")?.trim() || "";
  const mepRaw = sp.get("mep")?.trim() || "";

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

  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onAbort, { once: true });

  const isHead = req.method === "HEAD";
  const clientRange = isHead ? null : req.headers.get("range");

  try {
    let upstreamRes = await fetchRelayUpstream({
      url: check.url,
      method: isHead ? "HEAD" : "GET",
      range: clientRange,
      signCookie: signCookie || undefined,
      signal: upstreamAbort.signal,
    });

    if (
      isHead &&
      (!upstreamRes.ok || !upstreamRes.headers.get("content-length"))
    ) {
      void upstreamRes.body?.cancel().catch(() => {});
      upstreamRes = await fetchRelayUpstream({
        url: check.url,
        method: "GET",
        range: "bytes=0-0",
        signCookie: signCookie || undefined,
        signal: upstreamAbort.signal,
      });
    }

    if (!isHead && upstreamRes.status === 416 && clientRange) {
      void upstreamRes.body?.cancel().catch(() => {});
      upstreamRes = await fetchRelayUpstream({
        url: check.url,
        method: "GET",
        range: null,
        signCookie: signCookie || undefined,
        signal: upstreamAbort.signal,
      });
    }

    // If a cached/edge-signed CDN URL failed or expired (403/404/410/HTML), re-resolve fresh URL once
    if (!isUsableMediaResponse(upstreamRes, isHead) && /^\d{13,}$/.test(mid)) {
      void upstreamRes.body?.cancel().catch(() => {});
      const { resolveMovieboxLinks } = await import("./moviebox");
      const targetRes = Number.parseInt(mqRaw, 10);
      const mse = Number.parseInt(mseRaw, 10);
      const mep = Number.parseInt(mepRaw, 10);
      const fresh = await resolveMovieboxLinks({
        id: mid,
        type: mse > 0 && mep > 0 ? "tv" : undefined,
        se: Number.isFinite(mse) && mse > 0 ? mse : undefined,
        ep: Number.isFinite(mep) && mep > 0 ? mep : undefined,
        allow4k: Number.isFinite(targetRes) && targetRes > 1080,
        bypassCache: true,
      }).catch(() => null);

      const candidate =
        fresh?.links.find(
          (l) =>
            l.direct &&
            Number.isFinite(targetRes) &&
            l.resolution === targetRes
        ) ||
        fresh?.links.find((l) => l.direct) ||
        fresh?.links[0];

      if (candidate) {
        const freshCheck = await assertSafeMovieboxRelayUrl(candidate.url);
        if (freshCheck.ok) {
          upstreamRes = await fetchRelayUpstream({
            url: freshCheck.url,
            method: isHead ? "HEAD" : "GET",
            range: isHead ? "bytes=0-0" : clientRange,
            signCookie: candidate.signCookie || undefined,
            signal: upstreamAbort.signal,
          });
        }
      }
    }

    const upstreamCt = (
      upstreamRes.headers.get("content-type") || "video/mp4"
    ).toLowerCase();

    if (upstreamCt.includes("text/html") || upstreamCt.includes("application/json")) {
      void upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: "Upstream returned non-media content", code: 502 },
        { status: 502, headers: CORS_HEADERS }
      );
    }

    if (!upstreamRes.ok || (!isHead && !upstreamRes.body)) {
      void upstreamRes.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: `Upstream returned ${upstreamRes.status}`, code: 502 },
        { status: 502, headers: CORS_HEADERS }
      );
    }

    const outHeaders = new Headers(CORS_HEADERS);
    const safeName =
      extParam === "mkv"
        ? sanitizeMediaFilename(rawName, "mkv")
        : sanitizeMp4Filename(rawName);
    const outContentType =
      mode === "download"
        ? extParam === "mkv"
          ? "video/x-matroska"
          : "video/mp4"
        : upstreamCt;

    applyChunkedStreamingHeaders(outHeaders, {
      contentType: outContentType,
      attachmentFilename: mode === "download" ? safeName : null,
      acceptRanges: true,
    });

    const contentRange = upstreamRes.headers.get("content-range");
    if (contentRange) outHeaders.set("Content-Range", contentRange);

    const status = upstreamRes.status === 206 ? 206 : 200;
    const safeLength = shouldIncludeContentLength({
      method: req.method,
      status,
      rawContentLength: upstreamRes.headers.get("content-length"),
      contentRange,
    });
    applySafeContentLengthHeader(outHeaders, safeLength);

    if (isHead) {
      void upstreamRes.body?.cancel().catch(() => {});
      return new NextResponse(null, { status: 200, headers: outHeaders });
    }

    // For small bounded 206 byte ranges <= 4 MiB, return Uint8Array so NextResponse preserves Content-Length
    if (status === 206 && safeLength) {
      const smallBuf = new Uint8Array(await upstreamRes.arrayBuffer());
      applySafeContentLengthHeader(outHeaders, String(smallBuf.byteLength));
      return new NextResponse(smallBuf, {
        status: 206,
        headers: outHeaders,
      });
    }

    const reader = upstreamRes.body!.getReader();
    const stream = new ReadableStream<Uint8Array>({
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

    return new NextResponse(stream, {
      status,
      headers: outHeaders,
    });
  } catch {
    upstreamAbort.abort();
    return NextResponse.json(
      { error: "Upstream media relay failed", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  } finally {
    req.signal.removeEventListener("abort", onAbort);
  }
}
