import dns from "node:dns/promises";
import { isPrivateOrBlockedIp } from "./dl-signing";
import { sanitizeMp4Filename } from "./moviebox";
import {
  applyChunkedStreamingHeaders,
  parseContentRangeHeader,
  sanitizeMediaFilename,
  shouldIncludeContentLength,
} from "./stream-headers";

const RELAY_HOST_REGEX = /(^|\.)(aoneroom\.com|hakunaymatata\.com|inmoviebox\.com)$/;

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
  origin: string;
}

const EXO_PROFILE: RelayProfile = {
  userAgent: "ExoPlayerLib/2.19.1",
  referer: "https://www.movieboxpro.app/",
  origin: "https://www.movieboxpro.app",
};

const CHROME_ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const MIRROR_PROFILES: ReadonlyArray<RelayProfile> = [
  {
    userAgent: CHROME_ANDROID_UA,
    referer: "https://123moviesfree.club/",
    origin: "https://123moviesfree.club",
  },
  {
    userAgent: CHROME_ANDROID_UA,
    referer: "https://movie-box.co/",
    origin: "https://movie-box.co",
  },
  {
    userAgent: CHROME_ANDROID_UA,
    referer: "https://movieboxonline.net/",
    origin: "https://movieboxonline.net",
  },
  {
    userAgent: CHROME_ANDROID_UA,
    referer: "https://www.movieboxpro.app/",
    origin: "https://www.movieboxpro.app",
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
  const connectTimeoutMs = 3_500;

  for (let hop = 0; hop < 5; hop += 1) {
    const headers = new Headers({
      "User-Agent": options.profile.userAgent,
      Referer: options.profile.referer,
      Origin: options.profile.origin,
      Accept: "*/*",
      "Accept-Encoding": "identity",
    });
    if (options.signCookie) {
      headers.set("Cookie", options.signCookie);
    }
    if (options.range) {
      headers.set("Range", options.range);
    }

    const connectAbort = new AbortController();
    const connectTimer = setTimeout(() => connectAbort.abort(), connectTimeoutMs);

    let res: Response;
    try {
      res = await fetch(currentUrl.toString(), {
        method: options.method,
        headers,
        redirect: "manual",
        signal: AbortSignal.any([connectAbort.signal, options.signal]),
      });
    } catch {
      clearTimeout(connectTimer);
      if (options.signal.aborted) {
        throw new Error("Client aborted");
      }
      return new Response(null, { status: 504 });
    }

    clearTimeout(connectTimer);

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
  const profiles = [
    MIRROR_PROFILES[0],
    MIRROR_PROFILES[1],
    MIRROR_PROFILES[2],
    ...(options.signCookie ? [EXO_PROFILE] : []),
  ];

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

    const resCt = (res.headers.get("content-type") || "").toLowerCase();
    const isHtmlOrJson =
      resCt.includes("text/html") || resCt.includes("application/json");

    // Upstream datacenter IP / rate blocks (428/429) will not clear by rotating Referer
    if (res.status === 428 || res.status === 429) {
      return res;
    }

    if (
      i + 1 < profiles.length &&
      (isHtmlOrJson ||
        res.status === 403 ||
        res.status === 404 ||
        res.status === 410 ||
        res.status >= 500)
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
  | {
      ok: true;
      status: 200 | 206;
      stream: ReadableStream<Uint8Array>;
      contentLength?: number;
      rawContentLength: string | null;
      contentRange: string | null;
      acceptRanges: string;
    }
  | { ok: false; status: number; reason: string }
> {
  const check = await assertSafeMovieboxRelayUrl(options.rawUrl);
  if (!check.ok) {
    return { ok: false, status: check.status, reason: check.reason };
  }

  let upstreamRes = await fetchRelayUpstream({
    url: check.url,
    method: "GET",
    range: options.range ?? null,
    signCookie: options.signCookie,
    signal: options.signal,
  });

  if (upstreamRes.status === 416 && options.range) {
    void upstreamRes.body?.cancel().catch(() => {});
    upstreamRes = await fetchRelayUpstream({
      url: check.url,
      method: "GET",
      range: null,
      signCookie: options.signCookie,
      signal: options.signal,
    });
  }

  const ct = (upstreamRes.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) {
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

  const rawContentLength = upstreamRes.headers.get("content-length");
  const len = rawContentLength ? Number.parseInt(rawContentLength, 10) : undefined;
  return {
    ok: true,
    status: upstreamRes.status === 206 ? 206 : 200,
    stream: upstreamRes.body,
    contentLength: len && Number.isFinite(len) ? len : undefined,
    rawContentLength,
    contentRange: upstreamRes.headers.get("content-range"),
    acceptRanges: upstreamRes.headers.get("accept-ranges") || "bytes",
  };
}

function isUsableMediaResponse(res: Response, isHead: boolean): boolean {
  const ct = (res.headers.get("content-type") || "video/mp4").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) {
    return false;
  }
  return res.ok && (isHead || Boolean(res.body));
}

export interface RelayOpenedMedia {
  ok: true;
  status: 200 | 206;
  isHead: boolean;
  upstreamRes: Response;
  contentType: string;
  safeFilename: string;
  disposition: string | null;
  rawContentLength: string | null;
  safeContentLength: string | null;
  totalLengthHint: string | null;
  contentRange: string | null;
  acceptRanges: string;
}

export interface RelayOpenError {
  ok: false;
  status: number;
  error: string;
}

export function resolveRelayHttpStatusAndRange(options: {
  clientRange: string | null;
  upstreamStatus: number;
  rawContentRange: string | null;
  rawContentLength: string | null;
  method: string;
}): {
  status: 200 | 206;
  contentRange: string | null;
  safeContentLength: string | null;
  totalLengthHint: string | null;
} {
  const isHead = options.method.toUpperCase() === "HEAD";
  const status: 200 | 206 =
    !isHead && Boolean(options.clientRange) && options.upstreamStatus === 206
      ? 206
      : 200;
  const contentRange = status === 206 ? options.rawContentRange : null;
  const parsedCr = parseContentRangeHeader(options.rawContentRange);
  const cleanRawLen =
    options.rawContentLength && /^\d+$/.test(options.rawContentLength.trim())
      ? options.rawContentLength.trim()
      : null;
  const totalLengthHint =
    parsedCr?.total && parsedCr.total > 0
      ? String(parsedCr.total)
      : cleanRawLen;

  const safeContentLength = shouldIncludeContentLength({
    method: options.method,
    status,
    rawContentLength: cleanRawLen ?? totalLengthHint,
    contentRange: isHead ? options.rawContentRange : contentRange,
  });

  return {
    status,
    contentRange,
    safeContentLength,
    totalLengthHint,
  };
}

export async function openMovieboxRelayResponse(options: {
  searchParams: URLSearchParams;
  method: string;
  rangeHeader: string | null;
  mode: "stream" | "download";
  signal: AbortSignal;
}): Promise<RelayOpenedMedia | RelayOpenError> {
  const sp = options.searchParams;
  const rawUrl = sp.get("u")?.trim() || "";
  const signCookie = sp.get("c")?.trim() || "";
  const rawName = sp.get("name")?.trim() || "moviebox-video";
  const extParam = sp.get("format") === "mkv" ? "mkv" : "mp4";
  const mid = sp.get("mid")?.trim() || "";
  const mqRaw = sp.get("mq")?.trim() || "";
  const mseRaw = sp.get("mse")?.trim() || "";
  const mepRaw = sp.get("mep")?.trim() || "";
  const mtitle = sp.get("mtitle")?.trim() || "";
  const mtype = sp.get("mtype") === "tv" ? "tv" : sp.get("mtype") === "movie" ? "movie" : undefined;

  if (!rawUrl) {
    return { ok: false, status: 400, error: "Missing u parameter" };
  }

  const check = await assertSafeMovieboxRelayUrl(rawUrl);
  if (!check.ok) {
    return { ok: false, status: check.status, error: check.reason };
  }

  const isHead = options.method.toUpperCase() === "HEAD";
  const clientRange = isHead ? null : options.rangeHeader;
  const upstreamRange = isHead
    ? "bytes=0-0"
    : clientRange || (options.mode === "stream" ? "bytes=0-" : null);

  try {
    let upstreamRes = await fetchRelayUpstream({
      url: check.url,
      method: "GET",
      range: upstreamRange,
      signCookie: signCookie || undefined,
      signal: options.signal,
    });

    if (
      isHead &&
      (!isUsableMediaResponse(upstreamRes, true) || !upstreamRes.headers.get("content-length"))
    ) {
      // Some CDNs/proxies reject Range: bytes=0-0 on probe; verify with plain GET headers before failing
      if (!isUsableMediaResponse(upstreamRes, true) || !upstreamRes.headers.get("content-range")) {
        void upstreamRes.body?.cancel().catch(() => {});
        upstreamRes = await fetchRelayUpstream({
          url: check.url,
          method: "GET",
          range: null,
          signCookie: signCookie || undefined,
          signal: options.signal,
        });
      }
    }

    if (!isHead && upstreamRes.status === 416 && upstreamRange) {
      void upstreamRes.body?.cancel().catch(() => {});
      upstreamRes = await fetchRelayUpstream({
        url: check.url,
        method: "GET",
        range: null,
        signCookie: signCookie || undefined,
        signal: options.signal,
      });
    }

    // If a cached/edge-signed CDN URL failed or expired (403/404/410/502/504/HTML), re-resolve fresh URLs and test candidates
    if (!isUsableMediaResponse(upstreamRes, isHead) && (mid || mtitle)) {
      void upstreamRes.body?.cancel().catch(() => {});
      const { resolveMovieboxLinks } = await import("./moviebox");
      const targetRes = Number.parseInt(mqRaw, 10);
      const mse = Number.parseInt(mseRaw, 10);
      const mep = Number.parseInt(mepRaw, 10);
      const fresh = await resolveMovieboxLinks({
        id: mid || "0",
        type: mtype ?? (mse > 0 && mep > 0 ? "tv" : undefined),
        title: mtitle || undefined,
        se: Number.isFinite(mse) && mse > 0 ? mse : undefined,
        ep: Number.isFinite(mep) && mep > 0 ? mep : undefined,
        allow4k: Number.isFinite(targetRes) && targetRes > 1080,
        bypassCache: true,
      }).catch(() => null);

      const orderedCandidates = [
        ...(fresh?.links.filter(
          (l) => l.direct && Number.isFinite(targetRes) && l.resolution === targetRes
        ) ?? []),
        ...(fresh?.links.filter((l) => l.direct) ?? []),
        ...(fresh?.links ?? []),
      ].filter(
        (item, idx, arr) => arr.findIndex((other) => other.url === item.url) === idx
      );

      for (const candidate of orderedCandidates.slice(0, 3)) {
        const freshCheck = await assertSafeMovieboxRelayUrl(candidate.url);
        if (!freshCheck.ok) continue;

        let candidateRes = await fetchRelayUpstream({
          url: freshCheck.url,
          method: "GET",
          range: upstreamRange,
          signCookie: candidate.signCookie || undefined,
          signal: options.signal,
        });

        if (isHead && !isUsableMediaResponse(candidateRes, true)) {
          void candidateRes.body?.cancel().catch(() => {});
          candidateRes = await fetchRelayUpstream({
            url: freshCheck.url,
            method: "GET",
            range: null,
            signCookie: candidate.signCookie || undefined,
            signal: options.signal,
          });
        }

        if (!isHead && candidateRes.status === 416 && upstreamRange) {
          void candidateRes.body?.cancel().catch(() => {});
          candidateRes = await fetchRelayUpstream({
            url: freshCheck.url,
            method: "GET",
            range: null,
            signCookie: candidate.signCookie || undefined,
            signal: options.signal,
          });
        }

        upstreamRes = candidateRes;
        if (isUsableMediaResponse(upstreamRes, isHead)) {
          break;
        }
        void upstreamRes.body?.cancel().catch(() => {});
      }
    }

    const upstreamCt = (
      upstreamRes.headers.get("content-type") || "video/mp4"
    ).toLowerCase();

    if (upstreamCt.includes("text/html") || upstreamCt.includes("application/json")) {
      void upstreamRes.body?.cancel().catch(() => {});
      return { ok: false, status: 502, error: "Upstream returned non-media content" };
    }

    if (!upstreamRes.ok || (!isHead && !upstreamRes.body)) {
      void upstreamRes.body?.cancel().catch(() => {});
      return { ok: false, status: 502, error: `Upstream returned ${upstreamRes.status}` };
    }

    const safeFilename =
      extParam === "mkv"
        ? sanitizeMediaFilename(rawName, "mkv")
        : sanitizeMp4Filename(rawName);
    const outContentType =
      options.mode === "download"
        ? extParam === "mkv"
          ? "video/x-matroska"
          : "video/mp4"
        : upstreamCt;

    const rawContentRange = upstreamRes.headers.get("content-range");
    const rawContentLength = upstreamRes.headers.get("content-length");
    const { status, contentRange, safeContentLength, totalLengthHint } =
      resolveRelayHttpStatusAndRange({
        clientRange,
        upstreamStatus: upstreamRes.status,
        rawContentRange,
        rawContentLength,
        method: options.method,
      });

    const tempHeaders = new Headers();
    applyChunkedStreamingHeaders(tempHeaders, {
      contentType: outContentType,
      attachmentFilename: options.mode === "download" ? safeFilename : null,
      acceptRanges: true,
    });

    return {
      ok: true,
      status,
      isHead,
      upstreamRes,
      contentType: outContentType,
      safeFilename,
      disposition: tempHeaders.get("Content-Disposition"),
      rawContentLength,
      safeContentLength,
      totalLengthHint,
      contentRange,
      acceptRanges: upstreamRes.headers.get("accept-ranges") || "bytes",
    };
  } catch {
    return { ok: false, status: 502, error: "Upstream media relay failed" };
  }
}
