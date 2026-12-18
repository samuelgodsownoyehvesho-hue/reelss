import crypto from "node:crypto";
import { evaluateStrictTitleMatch } from "./title-match";
import {
  fetchOpenSubtitlesTracks,
  normalizeMovieboxCaptions,
  sortAndDedupeSubtitles,
  type RawMovieboxCaption,
  type SubtitleTrackItem,
} from "./subtitles";

export const MOVIEBOX_HOSTS: ReadonlyArray<string> = [
  "api6.aoneroom.com",
  "api4.aoneroom.com",
  "api5.aoneroom.com",
  "api3.aoneroom.com",
  "api4sg.aoneroom.com",
  "api.inmoviebox.com",
];

const H5_MIRRORS: ReadonlyArray<{ origin: string; refererPrefix: string }> = [
  { origin: "https://h5-api.aoneroom.com", refererPrefix: "https://www.movieboxpro.app" },
  { origin: "https://123moviesfree.club", refererPrefix: "https://123moviesfree.club" },
  { origin: "https://movie-box.co", refererPrefix: "https://movie-box.co" },
  { origin: "https://movieboxonline.net", refererPrefix: "https://movieboxonline.net" },
];

const MOBILE_USER_AGENT =
  "com.community.oneroom/50020044 (Linux; U; Android 13; en_US; 23078RKD5C; Build/TQ2A.230405.003; Cronet/135.0.7012.3)";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const DETAIL_CACHE_TTL_MS = 15 * 60 * 1000;
const HOST_TIMEOUT_MS = 10_000;

export interface MovieboxSearchItem {
  subjectId: string;
  title: string;
  year: string;
  poster: string | null;
  subjectType: number;
  type: "movie" | "tv";
  detailPath?: string;
  releaseDate?: string;
  hasResource?: boolean;
  rating?: number;
  genre?: string;
  overview?: string;
  durationSeconds?: number | null;
  countryName?: string;
  initialStreams?: RawMovieboxResourceCandidate[];
}

export interface MovieboxSubjectDetail {
  subjectId: string;
  title: string;
  year: string;
  poster: string | null;
  backdrop: string | null;
  overview: string;
  subjectType: number;
  type: "movie" | "tv";
  detailPath: string;
  seNum: number;
  totalEpisode: number;
  durationSeconds: number | null;
  dubs: Array<{ subjectId: string; lanName: string }>;
}

export interface MovieboxLinkItem {
  id: string;
  quality: string;
  resolution: number;
  codec: string;
  url: string;
  size: number;
  sizeLabel: string;
  direct: boolean;
  signCookie: string;
  streamUrl: string;
  downloadUrl: string;
}

export interface MovieboxResolvePayload {
  code: 0;
  subjectId: string | null;
  detailPath: string | null;
  title: string;
  durationSeconds: number | null;
  links: MovieboxLinkItem[];
  subtitles?: SubtitleTrackItem[];
}

interface SessionState {
  token: string;
  deviceId: string;
  gaid: string;
  expiresAt: number;
}

let cachedSession: SessionState | null = null;
let bootstrapInflight: Promise<SessionState | null> | null = null;
let preferredHostIdx = 0;
let preferredH5MirrorIdx = 1; // 123moviesfree.club responds consistently with full MP4 lists

const resolveCache = new Map<
  string,
  { expiresAt: number; payload: MovieboxResolvePayload }
>();
const resolveInflight = new Map<string, Promise<MovieboxResolvePayload>>();
const searchCache = new Map<
  string,
  { expiresAt: number; items: MovieboxSearchItem[] }
>();
const searchInflight = new Map<string, Promise<MovieboxSearchItem[]>>();
const detailCache = new Map<
  string,
  { expiresAt: number; detail: MovieboxSubjectDetail }
>();
const detailInflight = new Map<string, Promise<MovieboxSubjectDetail | null>>();
const absEpMapCache = new Map<
  string,
  { expiresAt: number; epMap: Map<string, number> }
>();

const episodeStreamCache = new Map<string, Map<string, Set<string>>>();

function buildEpisodeCacheKey(se: number, ep: number): string {
  return `${Math.max(1, se)}:${Math.max(1, ep)}`;
}

export function recordEpisodeStreamUrls(
  subjectId: string,
  se: number,
  ep: number,
  candidates: RawMovieboxResourceCandidate[]
) {
  if (!subjectId || !Array.isArray(candidates) || candidates.length === 0) return;
  const epKey = buildEpisodeCacheKey(se, ep);
  let subjectMap = episodeStreamCache.get(subjectId);
  if (!subjectMap) {
    subjectMap = new Map<string, Set<string>>();
    episodeStreamCache.set(subjectId, subjectMap);
  }
  const set = subjectMap.get(epKey) ?? new Set<string>();
  for (const c of candidates) {
    if (c.url && !isDecoyUrl(c.url)) {
      set.add(c.url);
    }
  }
  if (set.size > 0) {
    subjectMap.set(epKey, set);
  }
}

export function filterDuplicateEpisodeStreams(
  subjectId: string,
  candidates: RawMovieboxResourceCandidate[],
  effSe: number,
  effEp: number
): RawMovieboxResourceCandidate[] {
  if (!subjectId || !Array.isArray(candidates) || candidates.length === 0) {
    return candidates;
  }
  const subjectMap = episodeStreamCache.get(subjectId);
  if (!subjectMap || subjectMap.size === 0) return candidates;
  const currentKey = buildEpisodeCacheKey(effSe, effEp);
  const otherUrls = new Set<string>();
  for (const [epKey, urls] of subjectMap.entries()) {
    if (epKey === currentKey) continue;
    for (const u of urls) {
      otherUrls.add(u);
    }
  }
  if (otherUrls.size === 0) return candidates;
  return candidates.filter((c) => !c.url || !otherUrls.has(c.url));
}

export function recordPilotStreamUrls(
  subjectId: string,
  candidates: RawMovieboxResourceCandidate[]
) {
  recordEpisodeStreamUrls(subjectId, 1, 1, candidates);
}

export function filterDuplicatePilotStreams(
  subjectId: string,
  candidates: RawMovieboxResourceCandidate[],
  effSe: number,
  effEp: number
): RawMovieboxResourceCandidate[] {
  if (effSe <= 1 && effEp <= 1) return candidates;
  return filterDuplicateEpisodeStreams(subjectId, candidates, effSe, effEp);
}

function getSigningKeyBytes(): Buffer {
  const envSecret = process.env.MB_SECRET?.trim().replace(/^["']|["']$/g, "");
  if (envSecret) {
    if (/^[0-9a-fA-F]+$/.test(envSecret) && envSecret.length % 2 === 0) {
      return Buffer.from(envSecret, "hex");
    }
    return Buffer.from(envSecret, "base64");
  }
  // Server-only fallback when MB_SECRET env var has not been configured yet
  const hexKey = "efa891974eecd3148df63aa611602defd101259ba521022c57ae0566bd8e";
  return Buffer.from(hexKey, "hex");
}

function md5Hex(data: Buffer | string): string {
  return crypto.createHash("md5").update(data).digest("hex");
}

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isPlaceholderMovieboxTitle(
  val: string | null | undefined
): boolean {
  const clean = (val || "").trim();
  if (!clean) return true;
  return /^(Title #|IMDb |movie |tv |MovieBox(?: Release)?$)/i.test(clean);
}

export function formatByteSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "Unknown";
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function sanitizeMp4Filename(raw: string): string {
  const withoutExt = raw.replace(/\.mp4$/i, "");
  const cleaned = withoutExt
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 116)
    .trim();
  return `${cleaned || "moviebox-video"}.mp4`;
}

export function isDecoyUrl(url: string): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.pathname.includes("/other/");
  } catch {
    return url.includes("/other/");
  }
}

export function decodeUrlPrefixFromSignCookie(
  signCookie: string | undefined | null
): string | null {
  if (!signCookie) return null;
  const match = signCookie.match(/(?:^|;\s*)urlprefix=([^;\s]+)/i);
  if (!match?.[1]) return null;
  try {
    const raw = decodeURIComponent(match[1]);
    const decoded = Buffer.from(raw, "base64").toString("utf8").trim();
    if (!/^https?:\/\//i.test(decoded)) return null;
    return decoded.endsWith("/") ? decoded : `${decoded}/`;
  } catch {
    return null;
  }
}

export function buildSignedMovieboxHeaders(options: {
  method: "GET" | "POST";
  url: string;
  body?: string | null;
  token?: string | null;
  deviceId: string;
  gaid: string;
  ts?: number;
  secretBase64?: string;
}): Record<string, string> {
  const ts = options.ts ?? Date.now();
  const parsed = new URL(options.url);
  const pairs: Array<[string, string]> = [];
  parsed.searchParams.forEach((v, k) => pairs.push([k, v]));
  pairs.sort((a, b) => a[0].localeCompare(b[0]));

  const pathAndSortedQuery =
    pairs.length > 0
      ? `${parsed.pathname}?${pairs.map(([k, v]) => `${k}=${v}`).join("&")}`
      : parsed.pathname || "/";

  const bodyBuf =
    options.method === "POST" && options.body != null
      ? Buffer.from(options.body, "utf8")
      : null;
  const bodyLength = bodyBuf ? String(bodyBuf.length) : "";
  const bodyHash = bodyBuf ? md5Hex(bodyBuf.subarray(0, 102400)) : "";

  const canonical = [
    options.method,
    "application/json",
    "application/json",
    bodyLength,
    String(ts),
    bodyHash,
    pathAndSortedQuery,
  ].join("\n");

  const keyBytes = options.secretBase64
    ? Buffer.from(options.secretBase64, "base64")
    : getSigningKeyBytes();

  const sigB64 = crypto
    .createHmac("md5", keyBytes)
    .update(canonical, "utf8")
    .digest("base64");

  const clientInfo = JSON.stringify({
    package_name: "com.community.oneroom",
    version_name: "3.0.03.0529.03",
    version_code: 50020044,
    os: "android",
    os_version: "13",
    install_ch: "ps",
    device_id: options.deviceId,
    install_store: "ps",
    gaid: options.gaid,
    brand: "Redmi",
    model: "23078RKD5C",
    system_language: "en",
    net: "NETWORK_WIFI",
    region: "US",
    timezone: "America/New_York",
    sp_code: "40401",
    "X-Play-Mode": "2",
  });

  const reversedTs = String(ts).split("").reverse().join("");
  const headers: Record<string, string> = {
    "User-Agent": MOBILE_USER_AGENT,
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Client-Status": "0",
    "X-Play-Mode": "2",
    "X-Forwarded-For": "197.210.65.1",
    "X-Client-Info": clientInfo,
    "X-Client-Token": `${ts},${md5Hex(reversedTs)}`,
    "x-tr-signature": `${ts}|2|${sigB64}`,
  };

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  return headers;
}

function absorbRotatedToken(res: Response, session: SessionState) {
  const xUser = res.headers.get("x-user");
  if (!xUser) return;
  try {
    const parsed = JSON.parse(xUser) as { token?: string };
    if (parsed.token && parsed.token !== session.token) {
      cachedSession = {
        ...session,
        token: parsed.token,
        expiresAt: Date.now() + TOKEN_TTL_MS,
      };
    }
  } catch {
    // Ignore malformed x-user
  }
}

async function bootstrapSession(forceNewIdentity = false): Promise<SessionState | null> {
  const now = Date.now();
  if (!forceNewIdentity && cachedSession && cachedSession.expiresAt > now) {
    return cachedSession;
  }
  if (!forceNewIdentity && bootstrapInflight) {
    return bootstrapInflight;
  }

  const runBootstrap = async (): Promise<SessionState | null> => {
    const deviceId =
      !forceNewIdentity && cachedSession?.deviceId
        ? cachedSession.deviceId
        : crypto.randomBytes(16).toString("hex");
    const gaid =
      !forceNewIdentity && cachedSession?.gaid
        ? cachedSession.gaid
        : crypto.randomUUID();

    const tryHost = async (host: string, idx: number): Promise<SessionState> => {
      const url = `https://${host}/wefeed-mobile-bff/tab-operating?page=1&tabId=0&version=`;
      const res = await fetch(url, {
        method: "GET",
        headers: buildSignedMovieboxHeaders({
          method: "GET",
          url,
          deviceId,
          gaid,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const xUser = res.headers.get("x-user");
      if (!xUser) throw new Error(`host=${host} missing x-user`);
      const parsed = JSON.parse(xUser) as { token?: string };
      if (!parsed.token) throw new Error(`host=${host} missing token`);

      preferredHostIdx = idx;
      cachedSession = {
        token: parsed.token,
        deviceId,
        gaid,
        expiresAt: Date.now() + TOKEN_TTL_MS,
      };
      return cachedSession;
    };

    // Fast race between primary hosts (api6, api4)
    try {
      return await Promise.any([
        tryHost(MOVIEBOX_HOSTS[0], 0),
        tryHost(MOVIEBOX_HOSTS[1], 1),
      ]);
    } catch {
      // Parallel race across remaining hosts so worst-case bootstrap stays <= 9s
      try {
        return await Promise.any(
          MOVIEBOX_HOSTS.slice(2).map((host, offset) => tryHost(host, offset + 2))
        );
      } catch {
        return null;
      }
    }
  };

  if (forceNewIdentity) {
    return runBootstrap();
  }

  bootstrapInflight = runBootstrap().finally(() => {
    bootstrapInflight = null;
  });
  return bootstrapInflight;
}

function getOrderedHostIndices(): number[] {
  const out: number[] = [];
  for (let i = 0; i < MOVIEBOX_HOSTS.length; i += 1) {
    out.push((preferredHostIdx + i) % MOVIEBOX_HOSTS.length);
  }
  return out;
}

async function signedFailoverRequest<T>(
  method: "GET" | "POST",
  path: string,
  bodyObj?: Record<string, unknown>,
  allowRebootstrap = true,
  timing?: { overallMs?: number; firstHostMs?: number; maxHosts?: number }
): Promise<T | null> {
  const session = await bootstrapSession(false);
  if (!session) return null;

  const bodyStr = method === "POST" && bodyObj ? JSON.stringify(bodyObj) : null;
  let allAuthErrors = true;
  const overallDeadline = Date.now() + (timing?.overallMs ?? 14_000);
  const hostIndices = getOrderedHostIndices().slice(0, timing?.maxHosts ?? 4);
  const firstHostCap = timing?.firstHostMs ?? HOST_TIMEOUT_MS;

  for (let attempt = 0; attempt < hostIndices.length; attempt += 1) {
    const remainingMs = overallDeadline - Date.now();
    if (remainingMs <= 400) break;

    const hostIdx = hostIndices[attempt];
    const host = MOVIEBOX_HOSTS[hostIdx];
    const fullUrl = `https://${host}${path}`;
    const perHostMs = Math.min(
      remainingMs,
      attempt === 0 ? firstHostCap : 4_000
    );

    try {
      const res = await fetch(fullUrl, {
        method,
        headers: buildSignedMovieboxHeaders({
          method,
          url: fullUrl,
          body: bodyStr,
          token: session.token,
          deviceId: session.deviceId,
          gaid: session.gaid,
        }),
        body: bodyStr ?? undefined,
        signal: AbortSignal.timeout(perHostMs),
      });

      absorbRotatedToken(res, session);

      if (res.status === 401 || res.status === 403) {
        console.warn(`[moviebox] host=${host} status=${res.status}`);
        continue;
      }

      allAuthErrors = false;

      if (res.status === 400) {
        console.warn(`[moviebox] host=${host} status=400`);
        break;
      }

      if (!res.ok) {
        console.warn(`[moviebox] host=${host} status=${res.status}`);
        continue;
      }

      const json = (await res.json().catch(() => null)) as
        | ({ code?: number } & T)
        | null;
      if (!json || (typeof json.code === "number" && json.code !== 0)) {
        console.warn(
          `[moviebox] host=${host} status=200 api_code=${json?.code ?? "null"}`
        );
        continue;
      }

      preferredHostIdx = hostIdx;
      return json;
    } catch {
      allAuthErrors = false;
      console.warn(`[moviebox] host=${host} status=timeout_or_network`);
    }
  }

  if (allAuthErrors && allowRebootstrap && Date.now() < overallDeadline - 1000) {
    cachedSession = null;
    const fresh = await bootstrapSession(true);
    if (fresh) {
      return signedFailoverRequest<T>(method, path, bodyObj, false, timing);
    }
  }

  return null;
}

export function rankMovieboxMatches(
  items: MovieboxSearchItem[],
  query: { title: string; type?: "movie" | "tv"; year?: string | null }
): MovieboxSearchItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const targetTypeCode = query.type === "tv" ? 2 : query.type === "movie" ? 1 : null;
  const targetYear = query.year?.trim().slice(0, 4) || "";

  const scored: Array<{ item: MovieboxSearchItem; score: number }> = [];

  for (const item of items) {
    if (!item.subjectId || !item.title) continue;

    const strictMatch = evaluateStrictTitleMatch({
      queryTitle: query.title,
      candidateTitle: item.title,
      type: query.type,
      queryYear: targetYear || null,
      candidateYear: item.year || null,
      maxYearDiff: 3,
    });

    if (!strictMatch.strong) {
      continue;
    }

    let score = strictMatch.score;

    if (targetTypeCode !== null) {
      score += item.subjectType === targetTypeCode ? 100 : -150;
    }

    if (item.hasResource === true) {
      score += 35;
    } else if (item.hasResource === false) {
      score -= 20;
    }

    if (!/\[[^\]]+\]/.test(item.title)) {
      score += 15;
    }

    if (targetYear && item.year) {
      const yDiff = Math.abs(Number(item.year) - Number(targetYear));
      if (yDiff === 0) score += 80;
      else if (yDiff === 1) score += 20;
      else if (Number.isFinite(yDiff) && yDiff > 2) score -= 40;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}

export interface RawMovieboxResourceCandidate {
  id?: string;
  url?: string;
  resolution?: number | string;
  resolutions?: number | string;
  codecName?: string;
  size?: number | string;
  signCookie?: string;
  vipLocked?: boolean;
}

export function normalizeMovieboxLinks(
  rawCandidates: RawMovieboxResourceCandidate[],
  options: {
    subjectId: string;
    title: string;
    year?: string | null;
    se?: number;
    ep?: number;
    movieboxSe?: number;
    movieboxEp?: number;
    allow4k?: boolean;
    tmdbOrImdbId?: string;
    mediaType?: "movie" | "tv";
  }
): MovieboxLinkItem[] {
  if (!Array.isArray(rawCandidates) || rawCandidates.length === 0) return [];

  const maxRes = options.allow4k ? 4320 : 1080;
  const deduped = new Map<string, MovieboxLinkItem>();

  const epTag =
    options.se && options.se > 0 && options.ep && options.ep > 0
      ? ` S${String(options.se).padStart(2, "0")}E${String(options.ep).padStart(2, "0")}`
      : "";
  const baseFileName = sanitizeMp4Filename(`${options.title}${epTag}`).replace(/\.mp4$/i, "");

  for (const raw of rawCandidates) {
    if (raw.vipLocked) continue;

    let resolvedUrl = (raw.url || "").trim();
    const signCookie = (raw.signCookie || "").trim();

    if (isDecoyUrl(resolvedUrl)) {
      const prefix = decodeUrlPrefixFromSignCookie(signCookie);
      if (!prefix) continue;
      resolvedUrl = `${prefix}index.mpd`;
    }

    if (!/^https?:\/\//i.test(resolvedUrl)) continue;

    const rawResList = String(raw.resolutions ?? raw.resolution ?? "0")
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n) && n > 0);

    const eligibleRes = rawResList.filter((r) => r <= maxRes);
    const resolution = eligibleRes.length > 0 ? Math.max(...eligibleRes) : 0;

    if (!Number.isFinite(resolution) || resolution <= 0 || resolution > maxRes) {
      continue;
    }

    const codec = (raw.codecName || "h264").toLowerCase();
    const isMp4Path = /\.mp4(\?|$)/i.test(resolvedUrl);
    const direct =
      (codec === "h264" || codec === "hevc" || codec === "h265") &&
      isMp4Path &&
      !isDecoyUrl(resolvedUrl);
    const size = Number.parseInt(String(raw.size ?? "0"), 10) || 0;
    const quality = `${resolution}p`;
    const cleanYear = options.year?.trim().slice(0, 4) || "";

    const cleanName = sanitizeMp4Filename(`${baseFileName} ${quality}`);
    const streamParams = new URLSearchParams({ u: resolvedUrl });
    if (signCookie) streamParams.set("c", signCookie);
    if (options.subjectId) streamParams.set("mid", options.subjectId);
    if (options.title) streamParams.set("mtitle", options.title.slice(0, 80));
    if (cleanYear) streamParams.set("myear", cleanYear);
    streamParams.set("mq", String(resolution));
    const actualSe = options.movieboxSe ?? options.se;
    const actualEp = options.movieboxEp ?? options.ep;
    if (actualSe && actualSe > 0 && actualEp && actualEp > 0) {
      streamParams.set("mse", String(actualSe));
      streamParams.set("mep", String(actualEp));
    }
    if (options.tmdbOrImdbId) streamParams.set("tid", options.tmdbOrImdbId);
    if (options.mediaType) streamParams.set("mtype", options.mediaType);

    const downloadParams = new URLSearchParams({
      u: resolvedUrl,
      name: cleanName,
    });
    if (signCookie) downloadParams.set("c", signCookie);
    if (options.subjectId) downloadParams.set("mid", options.subjectId);
    if (options.title) downloadParams.set("mtitle", options.title.slice(0, 80));
    if (cleanYear) downloadParams.set("myear", cleanYear);
    downloadParams.set("mq", String(resolution));
    if (actualSe && actualSe > 0 && actualEp && actualEp > 0) {
      downloadParams.set("mse", String(actualSe));
      downloadParams.set("mep", String(actualEp));
    }
    if (options.tmdbOrImdbId) downloadParams.set("tid", options.tmdbOrImdbId);
    if (options.mediaType) downloadParams.set("mtype", options.mediaType);

    const item: MovieboxLinkItem = {
      id: String(raw.id || `${options.subjectId}-${quality}-${codec}`),
      quality,
      resolution,
      codec: codec.toUpperCase(),
      url: resolvedUrl,
      size,
      sizeLabel: formatByteSizeLabel(size),
      direct,
      signCookie,
      streamUrl: `/api/stream?${streamParams.toString()}`,
      downloadUrl: `/api/download?${downloadParams.toString()}`,
    };

    const key = `${resolution}:${direct ? "mp4" : "dash"}`;
    const prev = deduped.get(key);
    if (
      !prev ||
      (item.direct && !prev.direct) ||
      (item.direct === prev.direct && item.codec === "H264" && prev.codec !== "H264") ||
      (item.direct === prev.direct && item.codec === prev.codec && item.size > 0 && (prev.size === 0 || item.size < prev.size))
    ) {
      deduped.set(key, item);
    }
  }

  // Always sort direct MP4 first (preferring H264 when both exist), smallest file size / lowest resolution first!
  return Array.from(deduped.values()).sort((a, b) => {
    if (a.direct !== b.direct) return a.direct ? -1 : 1;
    if (a.resolution !== b.resolution) return a.resolution - b.resolution;
    if (a.codec !== b.codec) {
      if (a.codec === "H264") return -1;
      if (b.codec === "H264") return 1;
    }
    if (a.size > 0 && b.size > 0 && a.size !== b.size) return a.size - b.size;
    return 0;
  });
}

interface RawMovieboxSearchEntry {
  subjectId?: string | number;
  title?: string;
  subjectType?: number;
  releaseDate?: string;
  detailPath?: string;
  detailUrl?: string;
  hasResource?: boolean;
  description?: string;
  genre?: string;
  duration?: number;
  countryName?: string;
  imdbRatingValue?: number | string;
  cover?: { url?: string };
  resourceDetectors?: Array<{
    resolutionList?: Array<{
      resourceId?: string | number;
      resourceLink?: string;
      resolution?: number;
      codecName?: string;
      size?: number;
    }>;
  }>;
  subject?: {
    subjectId?: string | number;
    title?: string;
    subjectType?: number;
    releaseDate?: string;
    detailPath?: string;
    detailUrl?: string;
    hasResource?: boolean;
    cover?: { url?: string };
    resourceDetectors?: Array<{
      resolutionList?: Array<{
        resourceId?: string | number;
        resourceLink?: string;
        resolution?: number;
        codecName?: string;
        size?: number;
      }>;
    }>;
  };
}

function normalizeRawSearchItems(
  items: RawMovieboxSearchEntry[]
): MovieboxSearchItem[] {
  const normalized: MovieboxSearchItem[] = [];
  for (const entry of items) {
    const sub = entry.subject ?? entry;
    const subjectId = String(sub.subjectId ?? "").trim();
    const title = (sub.title || "").trim();
    if (!subjectId || !title) continue;

    const subjectType = Number(sub.subjectType ?? 1);
    const detailUrl = String(sub.detailUrl || sub.detailPath || "");
    const detailPath = detailUrl.includes("/")
      ? detailUrl.split("/").filter(Boolean).pop() || undefined
      : detailUrl || undefined;

    const initialStreams: RawMovieboxResourceCandidate[] = [];
    const resourceDetectors = Array.isArray(sub.resourceDetectors)
      ? sub.resourceDetectors
      : Array.isArray(entry.resourceDetectors)
        ? entry.resourceDetectors
        : [];

    for (const rd of resourceDetectors) {
      const resList = Array.isArray(rd.resolutionList) ? rd.resolutionList : [];
      for (const rl of resList) {
        const rawLink = String(rl.resourceLink || "").trim();
        if (rawLink && !isDecoyUrl(rawLink)) {
          initialStreams.push({
            id: rl.resourceId ? String(rl.resourceId) : undefined,
            url: rawLink,
            resolution: rl.resolution,
            codecName: rl.codecName,
            size: rl.size,
          });
        }
      }
    }

    const parsedRating = Number(
      (sub as RawMovieboxSearchEntry).imdbRatingValue ?? entry.imdbRatingValue ?? 0
    );
    const parsedDuration = Number(
      (sub as RawMovieboxSearchEntry).duration ?? entry.duration ?? 0
    );
    const rawGenre = String(
      (sub as RawMovieboxSearchEntry).genre ?? entry.genre ?? ""
    ).trim();
    const rawOverview = String(
      (sub as RawMovieboxSearchEntry).description ?? entry.description ?? ""
    ).trim();
    const rawCountry = String(
      (sub as RawMovieboxSearchEntry).countryName ?? entry.countryName ?? ""
    ).trim();

    normalized.push({
      subjectId,
      title,
      year: (sub.releaseDate || "").slice(0, 4),
      poster: sub.cover?.url || null,
      subjectType,
      type: subjectType === 2 ? "tv" : "movie",
      detailPath,
      releaseDate: sub.releaseDate,
      hasResource: sub.hasResource,
      rating: Number.isFinite(parsedRating) && parsedRating > 0 ? parsedRating : undefined,
      genre: rawGenre || undefined,
      overview: rawOverview || undefined,
      durationSeconds:
        Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null,
      countryName: rawCountry || undefined,
      initialStreams: initialStreams.length > 0 ? initialStreams : undefined,
    });
  }
  return normalized;
}

const H5_PUBLIC_MIRRORS = H5_MIRRORS.slice(1); // 123moviesfree.club, movie-box.co, movieboxonline.net
const h5TokenCache = new Map<string, { token: string; expiresAt: number }>();

async function getH5MirrorToken(
  origin: string,
  forceRefresh = false,
  signal?: AbortSignal
): Promise<string | null> {
  const now = Date.now();
  const cached = !forceRefresh ? h5TokenCache.get(origin) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.token;
  }

  try {
    const res = await fetch(`${origin}/wefeed-h5api-bff/home`, {
      headers: { Accept: "application/json", Referer: `${origin}/` },
      signal: signal ?? AbortSignal.timeout(4500),
    });
    const xUser = res.headers.get("x-user");
    if (!xUser) return null;
    const parsed = JSON.parse(xUser) as { token?: string };
    if (!parsed.token) return null;
    h5TokenCache.set(origin, {
      token: parsed.token,
      expiresAt: Date.now() + 2 * 60 * 60 * 1000,
    });
    return parsed.token;
  } catch {
    return null;
  }
}

async function queryH5SearchMirror(
  origin: string,
  keyword: string,
  page: number,
  perPage: number,
  signal: AbortSignal
): Promise<MovieboxSearchItem[]> {
  let token = await getH5MirrorToken(origin, false, signal);
  if (!token) throw new Error("No H5 token");

  const doSearch = (tok: string) =>
    fetch(`${origin}/wefeed-h5api-bff/subject/search`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: `${origin}/`,
        Cookie: `token=${tok}`,
        Authorization: `Bearer ${tok}`,
      },
      body: JSON.stringify({ keyword, page, perPage, subjectType: 0 }),
      signal,
    });

  let res = await doSearch(token);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    token = await getH5MirrorToken(origin, true, signal);
    if (!token) throw new Error(`HTTP ${res.status}`);
    res = await doSearch(token);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = (await res.json().catch(() => null)) as {
    code?: number;
    data?: { items?: RawMovieboxSearchEntry[] };
  } | null;
  if (!json || json.code !== 0) throw new Error("H5 search code error");

  const normalized = normalizeRawSearchItems(json.data?.items ?? []);
  if (normalized.length === 0) throw new Error("Empty H5 search");
  return normalized;
}

async function searchMovieboxViaH5(
  query: string,
  page: number,
  perPage: number
): Promise<MovieboxSearchItem[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 9000);
  try {
    const items = await Promise.any(
      H5_PUBLIC_MIRRORS.map((m) =>
        queryH5SearchMirror(m.origin, query, page, perPage, abort.signal)
      )
    );
    abort.abort();
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface MovieboxLiveFeedSection {
  title: string;
  items: MovieboxSearchItem[];
}

export interface MovieboxFilterCatalogOptions {
  country: string;
  channelId?: number; // 1 = Movies, 2 = TV Series
  sort?: "Hottest" | "Latest" | "ForYou";
  genre?: string;
  year?: string;
  page?: number;
  perPage?: number;
}

export interface MovieboxFilterCatalogResult {
  items: MovieboxSearchItem[];
  page: number;
  perPage: number;
  hasMore: boolean;
  totalCount: number;
}

const FILTER_MIRRORS: ReadonlyArray<string> = [
  "https://h5-api.aoneroom.com",
  "https://123moviesfree.club",
  "https://movieboxonline.net",
  "https://movie-box.co",
];

export async function fetchMovieboxFilterCatalog(
  options: MovieboxFilterCatalogOptions
): Promise<MovieboxFilterCatalogResult> {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const perPage = Math.min(48, Math.max(1, Math.floor(options.perPage ?? 24)));
  const channelId = options.channelId ?? 1;
  const sort = options.sort ?? "Hottest";

  const payload: Record<string, unknown> = {
    page,
    perPage,
    country: options.country,
    sort,
    channelId,
  };
  if (options.genre && options.genre.toLowerCase() !== "all") {
    payload.genre = options.genre;
  }
  if (options.year && options.year.toLowerCase() !== "all") {
    payload.year = options.year;
  }

  for (const origin of FILTER_MIRRORS) {
    try {
      let token = await getH5MirrorToken(origin, false, AbortSignal.timeout(3500));
      const runFilter = (tok: string | null) =>
        fetch(`${origin}/wefeed-h5api-bff/subject/filter`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Referer: `${origin}/`,
            ...(tok ? { Cookie: `token=${tok}`, Authorization: `Bearer ${tok}` } : {}),
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(6500),
        });

      let res = await runFilter(token);
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        token = await getH5MirrorToken(origin, true, AbortSignal.timeout(3500));
        res = await runFilter(token);
      }
      if (!res.ok) continue;

      const json = (await res.json().catch(() => null)) as {
        code?: number;
        data?: {
          pager?: {
            hasMore?: boolean;
            totalCount?: number;
            page?: string | number;
            perPage?: string | number;
          };
          items?: RawMovieboxSearchEntry[];
        };
      } | null;

      if (!json || json.code !== 0 || !json.data) continue;
      const items = normalizeRawSearchItems(json.data.items ?? []);
      const pager = json.data.pager ?? {};
      const totalCount = Number(pager.totalCount ?? items.length) || items.length;
      const hasMore = Boolean(pager.hasMore) && items.length > 0;

      return {
        items,
        page,
        perPage,
        hasMore,
        totalCount,
      };
    } catch {
      // Try next mirror
    }
  }

  return {
    items: [],
    page,
    perPage,
    hasMore: false,
    totalCount: 0,
  };
}

export async function fetchMovieboxLiveFeed(): Promise<{
  trending: MovieboxSearchItem[];
  sections: MovieboxLiveFeedSection[];
}> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5000);
  try {
    const origin = H5_MIRRORS[0].origin;
    const [homeRes, trendRes] = await Promise.all([
      fetch(`${origin}/wefeed-h5api-bff/home`, {
        headers: { Accept: "application/json", Referer: `${origin}/` },
        signal: abort.signal,
      }).catch(() => null),
      fetch(`${origin}/wefeed-h5api-bff/subject/trending?page=0&perPage=24`, {
        headers: { Accept: "application/json", Referer: `${origin}/` },
        signal: abort.signal,
      }).catch(() => null),
    ]);

    const sections: MovieboxLiveFeedSection[] = [];
    if (homeRes?.ok) {
      const homeJson = (await homeRes.json().catch(() => null)) as {
        data?: {
          operatingList?: Array<{
            title?: string;
            subjects?: RawMovieboxSearchEntry[];
          }>;
        };
      } | null;
      for (const op of homeJson?.data?.operatingList ?? []) {
        if (!Array.isArray(op.subjects) || op.subjects.length === 0) continue;
        const normalized = normalizeRawSearchItems(op.subjects);
        if (normalized.length > 0) {
          sections.push({
            title: op.title || "Featured",
            items: normalized,
          });
        }
      }
    }

    let trending: MovieboxSearchItem[] = [];
    if (trendRes?.ok) {
      const trendJson = (await trendRes.json().catch(() => null)) as {
        data?: { subjectList?: RawMovieboxSearchEntry[] };
      } | null;
      trending = normalizeRawSearchItems(trendJson?.data?.subjectList ?? []);
    }

    return { trending, sections };
  } catch {
    return { trending: [], sections: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function searchMoviebox(
  query: string,
  page = 1,
  perPage = 20
): Promise<MovieboxSearchItem[]> {
  const clean = query.trim();
  if (!clean) return [];

  // MovieBox mobile search rejects perPage > 20 with HTTP 400 LIMIT_EXCEED
  const safePerPage = Math.min(20, Math.max(1, Math.floor(perPage) || 20));
  const cacheKey = `${clean.toLowerCase()}:${page}:${safePerPage}`;
  const now = Date.now();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.items;
  }

  const inflight = searchInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async () => {
    const mobileSearch = async (): Promise<MovieboxSearchItem[]> => {
      const searchRes = await signedFailoverRequest<{
        data?: { items?: RawMovieboxSearchEntry[] };
      }>(
        "POST",
        "/wefeed-mobile-bff/subject-api/search",
        {
          keyword: clean,
          page,
          perPage: safePerPage,
        },
        true,
        { overallMs: 5500, firstHostMs: 3200, maxHosts: 2 }
      );
      const items = normalizeRawSearchItems(searchRes?.data?.items ?? []);
      if (items.length === 0) throw new Error("Empty mobile search");
      return items;
    };

    const h5Search = async (): Promise<MovieboxSearchItem[]> => {
      const items = await searchMovieboxViaH5(clean, page, safePerPage);
      if (items.length === 0) throw new Error("Empty H5 search");
      return items;
    };

    let normalized: MovieboxSearchItem[] = [];
    try {
      // Execute mobile BFF and H5 search in parallel and merge so TV series from mobile BFF are not dropped by fast partial H5 search
      const [mobRes, h5Res] = await Promise.allSettled([
        mobileSearch(),
        h5Search(),
      ]);
      const mobItems = mobRes.status === "fulfilled" ? mobRes.value : [];
      const h5Items = h5Res.status === "fulfilled" ? h5Res.value : [];

      const seen = new Set<string>();
      for (const item of [...mobItems, ...h5Items]) {
        if (!item.subjectId || seen.has(item.subjectId)) continue;
        seen.add(item.subjectId);
        normalized.push(item);
      }
    } catch {
      normalized = [];
    }

    if (normalized.length > 0) {
      searchCache.set(cacheKey, {
        expiresAt: Date.now() + SEARCH_CACHE_TTL_MS,
        items: normalized,
      });
    }

    return normalized;
  })().finally(() => {
    searchInflight.delete(cacheKey);
  });

  searchInflight.set(cacheKey, task);
  return task;
}

export interface RawH5DetailData {
  subject?: {
    subjectId?: string | number;
    title?: string;
    description?: string;
    releaseDate?: string;
    subjectType?: number;
    detailUrl?: string;
    detailPath?: string;
    cover?: { url?: string };
    stills?: { url?: string };
    seNum?: number;
    season?: number;
    durationSeconds?: number | string;
    duration?: number | string;
    dubs?: Array<{ subjectId?: string | number; lanName?: string }>;
  };
  resource?: {
    seasons?: Array<{
      se?: number;
      maxEp?: number;
    }>;
  };
}

export function normalizeH5DetailResponse(
  rawData: RawH5DetailData | null | undefined,
  fallbackSubjectId: string
): MovieboxSubjectDetail | null {
  const sub = rawData?.subject;
  if (!sub?.title || !sub.title.trim()) return null;

  const detailUrl = sub.detailUrl || "";
  const detailPath =
    sub.detailPath ||
    (detailUrl.includes("/") ? detailUrl.split("/").pop() || "" : detailUrl);
  const subjectType = Number(sub.subjectType ?? 1);

  const seasonsList = Array.isArray(rawData?.resource?.seasons)
    ? rawData.resource.seasons
    : [];
  const tvSeasons = seasonsList.filter((s) => Number(s.se ?? 0) > 0);
  const maxSeasonNum = tvSeasons.reduce(
    (max, s) => Math.max(max, Number(s.se ?? 0) || 0),
    0
  );
  const seNum = Math.max(
    Number(sub.seNum ?? sub.season ?? 0) || 0,
    tvSeasons.length > 0 ? Math.max(tvSeasons.length, maxSeasonNum) : 0
  );
  const totalEpisode =
    tvSeasons.length > 0
      ? tvSeasons.reduce((sum, s) => sum + (Number(s.maxEp ?? 0) || 0), 0)
      : 0;

  const parsedDurationSec = Number(sub.durationSeconds ?? sub.duration ?? 0);
  const durationSeconds =
    Number.isFinite(parsedDurationSec) && parsedDurationSec > 0
      ? Math.round(parsedDurationSec)
      : null;

  return {
    subjectId: String(sub.subjectId ?? fallbackSubjectId),
    title: sub.title.trim(),
    year: (sub.releaseDate || "").slice(0, 4),
    poster: sub.cover?.url || null,
    backdrop: sub.stills?.url || sub.cover?.url || null,
    overview: sub.description || "",
    subjectType,
    type: subjectType === 2 ? "tv" : "movie",
    detailPath,
    seNum,
    totalEpisode,
    durationSeconds,
    dubs: (sub.dubs || [])
      .filter((dub) => dub.subjectId)
      .map((dub) => ({
        subjectId: String(dub.subjectId),
        lanName: dub.lanName || "",
      })),
  };
}

async function queryH5DetailMirror(
  origin: string,
  subjectId: string,
  signal: AbortSignal
): Promise<MovieboxSubjectDetail> {
  let token = await getH5MirrorToken(origin, false, signal);
  if (!token) throw new Error("No H5 token");

  const doFetch = (tok: string) =>
    fetch(`${origin}/wefeed-h5api-bff/detail?subjectId=${encodeURIComponent(subjectId)}`, {
      headers: {
        Accept: "application/json",
        Referer: `${origin}/`,
        Cookie: `token=${tok}`,
        Authorization: `Bearer ${tok}`,
      },
      signal,
    });

  let res = await doFetch(token);
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    token = await getH5MirrorToken(origin, true, signal);
    if (!token) throw new Error(`HTTP ${res.status}`);
    res = await doFetch(token);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = (await res.json().catch(() => null)) as {
    code?: number;
    data?: RawH5DetailData;
  } | null;
  if (!json || (typeof json.code === "number" && json.code !== 0)) {
    throw new Error("H5 detail code error");
  }

  const normalized = normalizeH5DetailResponse(json.data, subjectId);
  if (!normalized) throw new Error("Empty H5 detail");
  return normalized;
}

async function fetchH5SubjectDetail(
  subjectId: string
): Promise<MovieboxSubjectDetail | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000);
  try {
    const detail = await Promise.any(
      H5_PUBLIC_MIRRORS.map((m) =>
        queryH5DetailMirror(m.origin, subjectId, abort.signal)
      )
    );
    abort.abort();
    return detail;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getMovieboxSubjectDetail(
  subjectId: string
): Promise<MovieboxSubjectDetail | null> {
  const cleanId = subjectId.trim();
  const now = Date.now();
  const cached = detailCache.get(cleanId);
  if (cached && cached.expiresAt > now) {
    return cached.detail;
  }

  const inflight = detailInflight.get(cleanId);
  if (inflight) return inflight;

  const task = (async () => {
    const fetchMobileDetail = async (): Promise<MovieboxSubjectDetail> => {
      const res = await signedFailoverRequest<{
        data?: {
          subjectId?: string | number;
          title?: string;
          description?: string;
          releaseDate?: string;
          subjectType?: number;
          detailUrl?: string;
          detailPath?: string;
          cover?: { url?: string };
          stills?: { url?: string };
          seNum?: number;
          season?: number;
          durationSeconds?: number | string;
          duration?: number | string;
          resourceDetectors?: Array<{ totalEpisode?: number }>;
          dubs?: Array<{ subjectId?: string | number; lanName?: string }>;
        };
      }>(
        "GET",
        `/wefeed-mobile-bff/subject-api/get?subjectId=${encodeURIComponent(cleanId)}`,
        undefined,
        true,
        { overallMs: 5500, firstHostMs: 3200, maxHosts: 2 }
      );

      const d = res?.data;
      if (!d?.title) throw new Error("Empty mobile detail");

      const detailUrl = d.detailUrl || "";
      const detailPath =
        d.detailPath ||
        (detailUrl.includes("/") ? detailUrl.split("/").pop() || "" : detailUrl);
      const subjectType = Number(d.subjectType ?? 1);
      const seNum = Number(d.seNum ?? d.season ?? 0) || 0;
      const totalEpisode =
        Number(d.resourceDetectors?.[0]?.totalEpisode ?? 0) || 0;
      const parsedDurationSec = Number(d.durationSeconds ?? d.duration ?? 0);
      const durationSeconds =
        Number.isFinite(parsedDurationSec) && parsedDurationSec > 0
          ? Math.round(parsedDurationSec)
          : null;

      return {
        subjectId: String(d.subjectId ?? cleanId),
        title: d.title,
        year: (d.releaseDate || "").slice(0, 4),
        poster: d.cover?.url || null,
        backdrop: d.stills?.url || d.cover?.url || null,
        overview: d.description || "",
        subjectType,
        type: subjectType === 2 ? "tv" : "movie",
        detailPath,
        seNum,
        totalEpisode,
        durationSeconds,
        dubs: (d.dubs || [])
          .filter((dub) => dub.subjectId)
          .map((dub) => ({
            subjectId: String(dub.subjectId),
            lanName: dub.lanName || "",
          })),
      };
    };

    const fetchH5DetailStrict = async (): Promise<MovieboxSubjectDetail> => {
      const h5 = await fetchH5SubjectDetail(cleanId);
      if (!h5) throw new Error("Empty H5 detail");
      return h5;
    };

    let detail: MovieboxSubjectDetail | null = null;
    try {
      // Race Mobile BFF and H5 detail mirrors so blocked datacenter IPs still resolve full metadata fast
      detail = await Promise.any([fetchMobileDetail(), fetchH5DetailStrict()]);
    } catch {
      detail = null;
    }

    if (!detail) return null;

    detailCache.set(cleanId, {
      expiresAt: Date.now() + DETAIL_CACHE_TTL_MS,
      detail,
    });

    return detail;
  })().finally(() => {
    detailInflight.delete(cleanId);
  });

  detailInflight.set(cleanId, task);
  return task;
}

export interface RawMovieboxResourceCandidateWithDuration
  extends RawMovieboxResourceCandidate {
  duration?: number | string;
}

async function queryH5Mirror(
  mirrorIdx: number,
  subjectId: string,
  detailPath: string,
  se: number,
  ep: number,
  token: string | undefined,
  signal: AbortSignal
): Promise<RawMovieboxResourceCandidateWithDuration[]> {
  const mirror = H5_MIRRORS[mirrorIdx];
  const isPublicMirror = mirror.origin !== "https://h5-api.aoneroom.com";
  let authToken = token;
  if (!authToken && isPublicMirror) {
    authToken = (await getH5MirrorToken(mirror.origin, false, signal)) ?? undefined;
  }

  const cleanDetailPath = detailPath.trim();
  const referer =
    isPublicMirror && cleanDetailPath
      ? `${mirror.refererPrefix}/detail/${encodeURIComponent(cleanDetailPath)}`
      : `${mirror.refererPrefix}/`;

  const makeHeaders = (tok?: string): Record<string, string> => {
    const h: Record<string, string> = {
      Accept: "application/json",
      Referer: referer,
    };
    if (tok && isPublicMirror) {
      h.Authorization = `Bearer ${tok}`;
      h.Cookie = `token=${tok}`;
    }
    return h;
  };

  const detailPathParam = cleanDetailPath
    ? `&detailPath=${encodeURIComponent(cleanDetailPath)}`
    : "";

  const playUrl =
    `${mirror.origin}/wefeed-h5api-bff/subject/play?` +
    `subjectId=${encodeURIComponent(subjectId)}` +
    `&se=${se}&ep=${ep}${detailPathParam}&streamSignType=1`;

  const downloadUrl =
    `${mirror.origin}/wefeed-h5api-bff/subject/download?` +
    `subjectId=${encodeURIComponent(subjectId)}` +
    `&se=${se}&ep=${ep}${detailPathParam}`;

  const fetchEndpoint = async (endpointUrl: string) => {
    let res = await fetch(endpointUrl, { headers: makeHeaders(authToken), signal });
    if (isPublicMirror && (res.status === 401 || res.status === 403)) {
      authToken = (await getH5MirrorToken(mirror.origin, true, signal)) ?? undefined;
      if (authToken) {
        res = await fetch(endpointUrl, { headers: makeHeaders(authToken), signal });
      }
    }
    if (!res.ok) return null;
    return res.json().catch(() => null);
  };

  const [playResult, downloadResult] = await Promise.allSettled([
    fetchEndpoint(playUrl),
    isPublicMirror ? fetchEndpoint(downloadUrl) : Promise.resolve(null),
  ]);

  const playJson = (
    playResult.status === "fulfilled" ? playResult.value : null
  ) as {
    data?: {
      streams?: RawMovieboxResourceCandidateWithDuration[];
      dash?: Array<{ url?: string; resolution?: number; size?: number; codec?: string }>;
      hls?: Array<{ url?: string; resolution?: number; size?: number; codec?: string }>;
    };
  } | null;

  const dlJson = (
    downloadResult.status === "fulfilled" ? downloadResult.value : null
  ) as {
    data?: {
      downloads?: RawMovieboxResourceCandidateWithDuration[];
      captions?: RawMovieboxCaption[];
    };
  } | null;

  const found: RawMovieboxResourceCandidateWithDuration[] = [
    ...(playJson?.data?.streams ?? []),
    ...(dlJson?.data?.downloads ?? []),
    ...(playJson?.data?.dash ?? []).map((d) => ({
      url: d.url,
      resolution: d.resolution,
      size: d.size,
      codecName: d.codec || "h264",
    })),
    ...(playJson?.data?.hls ?? []).map((h) => ({
      url: h.url,
      resolution: h.resolution,
      size: h.size,
      codecName: h.codec || "h264",
    })),
  ];

  if (!found.some((s) => !s.vipLocked && s.url && !isDecoyUrl(s.url))) {
    throw new Error("No usable streams");
  }

  const captions = normalizeMovieboxCaptions(dlJson?.data?.captions);
  if (captions.length > 0 && found[0]) {
    (found[0] as RawMovieboxResourceCandidateWithDuration & { _captions?: SubtitleTrackItem[] })._captions = captions;
  }

  preferredH5MirrorIdx = mirrorIdx;
  return found;
}

async function fetchH5FallbackStreams(
  subjectId: string,
  detailPath: string,
  se: number,
  ep: number,
  token?: string
): Promise<RawMovieboxResourceCandidateWithDuration[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 9000);

  try {
    const result = await Promise.any(
      H5_MIRRORS.map((_, idx) =>
        queryH5Mirror(
          idx,
          subjectId,
          detailPath,
          se,
          ep,
          token,
          abort.signal
        )
      )
    );
    abort.abort();
    return result;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function resolveSubjectResources(
  subjectId: string,
  detailPathHint: string,
  se: number,
  ep: number,
  initialCandidates?: RawMovieboxResourceCandidate[]
): Promise<{
  title: string;
  detailPath: string;
  durationSeconds: number | null;
  rawCandidates: RawMovieboxResourceCandidate[];
  captions: SubtitleTrackItem[];
}> {
  let detailPath = detailPathHint;
  let subjectTitle = "";
  let durationSeconds: number | null = null;

  if (!detailPath) {
    const detail = await getMovieboxSubjectDetail(subjectId);
    if (detail) {
      detailPath = detail.detailPath;
      subjectTitle = detail.title;
      durationSeconds = detail.durationSeconds;
    }
  }

  const resourcePromise = signedFailoverRequest<{
    data?: {
      subjectTitle?: string;
      list?: Array<{
        resourceId?: string;
        resourceLink?: string;
        resolution?: number;
        codecName?: string;
        size?: string | number;
        signCookie?: string;
      }>;
    };
  }>(
    "GET",
    `/wefeed-mobile-bff/subject-api/resource/v2?subjectId=${encodeURIComponent(
      subjectId
    )}&se=${se}&ep=${ep}&resolution=1080&isVip=true&pagerMode=2`,
    undefined,
    true,
    { overallMs: 6500, firstHostMs: 3500, maxHosts: 2 }
  );

  const playInfoPromise = signedFailoverRequest<{
    data?: {
      title?: string;
      streams?: RawMovieboxResourceCandidateWithDuration[];
    };
  }>(
    "GET",
    `/wefeed-mobile-bff/subject-api/play-info/v2?subjectId=${encodeURIComponent(
      subjectId
    )}&se=${se}&ep=${ep}`,
    undefined,
    true,
    { overallMs: 6500, firstHostMs: 3500, maxHosts: 2 }
  );

  const h5Promise = fetchH5FallbackStreams(
    subjectId,
    detailPath,
    se,
    ep
  );

  // Once H5 mirrors resolve with usable streams, give mobile BFF at most 2.5s extra so slow hosts don't stall
  const h5Streams = await h5Promise;
  const mobileCapMs = h5Streams.length > 0 ? 2_500 : 7_500;
  const mobileTimedOut = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), mobileCapMs)
  );

  const [resourceRes, playInfoRes] = await Promise.all([
    Promise.race([resourcePromise, mobileTimedOut]),
    Promise.race([playInfoPromise, mobileTimedOut]),
  ]);

  subjectTitle =
    subjectTitle ||
    resourceRes?.data?.subjectTitle ||
    playInfoRes?.data?.title ||
    "";

  const playInfoStreams = playInfoRes?.data?.streams ?? [];
  const h5DurationRaw =
    h5Streams.find((s) => s.duration)?.duration ??
    playInfoStreams.find((s) => s.duration)?.duration;
  const h5DurationNum = Number(h5DurationRaw ?? 0);
  if (!durationSeconds && Number.isFinite(h5DurationNum) && h5DurationNum > 0) {
    durationSeconds = Math.round(h5DurationNum);
  }

  const rawFromMobile: RawMovieboxResourceCandidate[] = [
    ...(resourceRes?.data?.list ?? []).map((item) => ({
      id: item.resourceId,
      url: item.resourceLink,
      resolution: item.resolution,
      codecName: item.codecName,
      size: item.size,
      signCookie: item.signCookie,
    })),
    ...(playInfoRes?.data?.streams ?? []),
  ];

  // Filter for real (non-decoy or signCookie-backed) streams from mobile API
  const usableMobile = rawFromMobile.filter((item) => {
    const url = item.url || "";
    if (!url) return false;
    if (!isDecoyUrl(url)) return true;
    return Boolean(decodeUrlPrefixFromSignCookie(item.signCookie));
  });

  const allCandidates = [
    ...h5Streams,
    ...usableMobile,
    ...(initialCandidates ?? []).filter((item) => item.url && !isDecoyUrl(item.url)),
  ];

  const h5Captions =
    (h5Streams[0] as (RawMovieboxResourceCandidateWithDuration & { _captions?: SubtitleTrackItem[] }) | undefined)
      ?._captions ?? [];

  return {
    title: subjectTitle,
    detailPath,
    durationSeconds,
    rawCandidates: allCandidates,
    captions: h5Captions,
  };
}

async function lookupAbsoluteEpisodeNumber(
  title: string,
  year: string | null | undefined,
  se: number,
  ep: number
): Promise<number | null> {
  if (se <= 1 || !title.trim()) return null;
  const cacheKey = `${title.toLowerCase().trim()}:${(year || "").slice(0, 4)}`;
  const now = Date.now();
  const cached = absEpMapCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.epMap.get(`${se}:${ep}`) ?? null;
  }

  try {
    const q = encodeURIComponent(title.trim());
    const sRes = await fetch(`https://v3-cinemeta.strem.io/catalog/series/top/search=${q}.json`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!sRes.ok) return null;
    const sJson = (await sRes.json().catch(() => null)) as {
      metas?: Array<{ id?: string; name?: string; releaseInfo?: string }>;
    } | null;
    const targetNorm = normalizeText(title);
    const targetYear = (year || "").slice(0, 4);
    const candidate = (sJson?.metas || []).find((m) => {
      if (!m.id || !m.name) return false;
      const matchName = normalizeText(m.name) === targetNorm;
      const matchYear = !targetYear || !m.releaseInfo || m.releaseInfo.startsWith(targetYear);
      return matchName && matchYear;
    }) || sJson?.metas?.[0];
    if (!candidate?.id) return null;

    const mRes = await fetch(`https://v3-cinemeta.strem.io/meta/series/${candidate.id}.json`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!mRes.ok) return null;
    const mJson = (await mRes.json().catch(() => null)) as {
      meta?: { videos?: Array<{ season?: number; episode?: number; number?: number }> };
    } | null;
    const valid = (mJson?.meta?.videos || [])
      .map((v) => ({ s: Number(v.season ?? 0), e: Number(v.episode ?? v.number ?? 0) }))
      .filter((v) => v.s >= 1 && v.e >= 1)
      .sort((a, b) => (a.s !== b.s ? a.s - b.s : a.e - b.e));

    const epMap = new Map<string, number>();
    valid.forEach((v, idx) => {
      epMap.set(`${v.s}:${v.e}`, idx + 1);
    });
    absEpMapCache.set(cacheKey, {
      expiresAt: now + DETAIL_CACHE_TTL_MS,
      epMap,
    });
    return epMap.get(`${se}:${ep}`) ?? null;
  } catch {
    return null;
  }
}

export async function resolveMovieboxLinks(input: {
  id: string;
  type?: "movie" | "tv";
  title?: string;
  year?: string | null;
  se?: number;
  ep?: number;
  absEp?: number;
  allow4k?: boolean;
  bypassCache?: boolean;
}): Promise<MovieboxResolvePayload> {
  const isDirectSubjectId = /^\d{13,}$/.test(input.id.trim());
  const se =
    input.type === "movie"
      ? 0
      : typeof input.se === "number" && input.se > 0
        ? input.se
        : isDirectSubjectId && input.type !== "tv"
          ? 0
          : 1;
  const ep =
    input.type === "movie"
      ? 0
      : typeof input.ep === "number" && input.ep > 0
        ? input.ep
        : isDirectSubjectId && input.type !== "tv"
          ? 0
          : 1;

  const cacheKey = `${input.id}:${input.type || "auto"}:${se}:${ep}:${input.absEp || 0}:${input.allow4k ? "4k" : "1080"}`;
  const now = Date.now();
  const cached = !input.bypassCache ? resolveCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.payload;
  }

  const inflight = !input.bypassCache ? resolveInflight.get(cacheKey) : undefined;
  if (inflight) return inflight;

  const task = (async (): Promise<MovieboxResolvePayload> => {
    let targetSubjectId: string | null = null;
    const rawInputTitle = input.title?.trim() || "";
    let targetTitle = isPlaceholderMovieboxTitle(rawInputTitle) ? "" : rawInputTitle;
    let targetDetailPath = "";
    let durationSeconds: number | null = null;
    let rawCandidates: RawMovieboxResourceCandidate[] = [];
    let movieboxCaptions: SubtitleTrackItem[] = [];
    let movieboxSe = 0;
    let movieboxEp = 0;

    const trySubjectWithAbsFallback = async (
      subId: string,
      detailPathHint: string,
      detailObj: MovieboxSubjectDetail | null,
      effSe: number,
      effEp: number,
      initialCandidates?: RawMovieboxResourceCandidate[]
    ) => {
      const validInitial = effSe <= 1 && effEp <= 1 ? initialCandidates : undefined;
      let res = await resolveSubjectResources(
        subId,
        detailPathHint,
        effSe,
        effEp,
        validInitial
      );
      let resolvedSe = effSe;
      let resolvedEp = effEp;

      // Episode stream deduplication guard: never allow any TV episode to reuse another episode's video URL on the same subject
      const ensureBaselineEpisodesRecorded = async (
        targetSubId: string,
        pathHint: string,
        targetSe: number,
        targetEp: number
      ) => {
        if (targetSe <= 0 || targetEp <= 0) return;
        const subjectMap = episodeStreamCache.get(targetSubId);
        if ((targetSe > 1 || targetEp > 1) && !subjectMap?.has("1:1")) {
          const pilotRes = await resolveSubjectResources(targetSubId, pathHint, 1, 1).catch(() => null);
          if (pilotRes?.rawCandidates && pilotRes.rawCandidates.length > 0) {
            recordEpisodeStreamUrls(targetSubId, 1, 1, pilotRes.rawCandidates);
          }
        }
        if (targetSe > 1 && targetEp > 1 && !subjectMap?.has(buildEpisodeCacheKey(targetSe, 1))) {
          const seasonPilotRes = await resolveSubjectResources(targetSubId, pathHint, targetSe, 1).catch(() => null);
          if (seasonPilotRes?.rawCandidates && seasonPilotRes.rawCandidates.length > 0) {
            recordEpisodeStreamUrls(targetSubId, targetSe, 1, seasonPilotRes.rawCandidates);
          }
        }
      };

      if (effSe > 0 && effEp > 0) {
        await ensureBaselineEpisodesRecorded(subId, detailPathHint, effSe, effEp);
        res.rawCandidates = filterDuplicateEpisodeStreams(subId, res.rawCandidates, effSe, effEp);
        if (res.rawCandidates.length > 0) {
          recordEpisodeStreamUrls(subId, effSe, effEp, res.rawCandidates);
        }
      }

      // Single-season anime / anthology fallback (e.g. One Piece seNum=1, totalEpisode=1180)
      if (
        res.rawCandidates.length === 0 &&
        (effSe > 1 || (input.absEp && input.absEp > effEp))
      ) {
        let absNumber = input.absEp && input.absEp > 0 ? input.absEp : 0;
        let det = detailObj;
        if (!absNumber && effSe > 1) {
          det = det || (await getMovieboxSubjectDetail(subId));
          if (det && det.seNum === 1 && det.totalEpisode > effEp) {
            absNumber =
              (await lookupAbsoluteEpisodeNumber(
                targetTitle || det.title,
                input.year || det.year,
                effSe,
                effEp
              )) ?? 0;
          }
        }
        if (absNumber && absNumber > 0) {
          const absRes = await resolveSubjectResources(
            subId,
            res.detailPath || detailPathHint,
            1,
            absNumber
          );
          await ensureBaselineEpisodesRecorded(subId, res.detailPath || detailPathHint, 1, absNumber);
          absRes.rawCandidates = filterDuplicateEpisodeStreams(
            subId,
            absRes.rawCandidates,
            1,
            absNumber
          );
          if (absRes.rawCandidates.length > 0) {
            recordEpisodeStreamUrls(subId, 1, absNumber, absRes.rawCandidates);
            res = absRes;
            resolvedSe = 1;
            resolvedEp = absNumber;
          }
        }
      }

      // Season split fallback (e.g. "Severance Season 2" or "Squid Game S2" stored as separate subjects)
      if (
        res.rawCandidates.length === 0 &&
        effSe > 1 &&
        targetTitle &&
        !isPlaceholderMovieboxTitle(targetTitle)
      ) {
        const seasonKeywords = [
          `${targetTitle} Season ${effSe}`,
          `${targetTitle} S${effSe}`,
        ];
        for (const kw of seasonKeywords) {
          const sItems = await searchMoviebox(kw, 1, 6).catch(() => []);
          const sRanked = rankMovieboxMatches(sItems, { title: kw, type: "tv" });
          const bestSub = sRanked.find((cand) => cand.subjectId !== subId);
          if (bestSub) {
            await ensureBaselineEpisodesRecorded(
              bestSub.subjectId,
              bestSub.detailPath || "",
              1,
              effEp
            );
            const seasonAttempt = await resolveSubjectResources(
              bestSub.subjectId,
              bestSub.detailPath || "",
              1,
              effEp
            );
            seasonAttempt.rawCandidates = filterDuplicateEpisodeStreams(
              bestSub.subjectId,
              seasonAttempt.rawCandidates,
              1,
              effEp
            );
            if (seasonAttempt.rawCandidates.length > 0) {
              recordEpisodeStreamUrls(
                bestSub.subjectId,
                1,
                effEp,
                seasonAttempt.rawCandidates
              );
              res = seasonAttempt;
              resolvedSe = 1;
              resolvedEp = effEp;
              subId = bestSub.subjectId;
              break;
            }
          }
        }
      }

      return { res, resolvedSe, resolvedEp };
    };

    let effectiveYear = input.year || null;

    if (isDirectSubjectId) {
      const initialSubjectId = input.id.trim();
      const detail = await getMovieboxSubjectDetail(initialSubjectId);
      const resolvedSe = detail?.type === "movie" ? 0 : detail?.type === "tv" ? Math.max(1, se) : se;
      const resolvedEp = detail?.type === "movie" ? 0 : detail?.type === "tv" ? Math.max(1, ep) : ep;
      targetSubjectId = initialSubjectId;
      targetTitle = targetTitle || detail?.title || "";
      effectiveYear = effectiveYear || detail?.year || null;
      targetDetailPath = detail?.detailPath || "";
      durationSeconds = detail?.durationSeconds ?? null;

      // If detail mirrors failed and real title is known, recover detailPath via H5 search
      if (!targetDetailPath && targetTitle && !isPlaceholderMovieboxTitle(targetTitle)) {
        const searchItems = await searchMoviebox(targetTitle, 1, 10);
        const exactSub =
          searchItems.find((s) => s.subjectId === targetSubjectId) ??
          rankMovieboxMatches(searchItems, {
            title: targetTitle,
            type: input.type,
            year: effectiveYear,
          })[0];
        if (exactSub?.detailPath) {
          targetDetailPath = exactSub.detailPath;
        }
      }

      const attempt = await trySubjectWithAbsFallback(
        targetSubjectId,
        targetDetailPath,
        detail,
        resolvedSe,
        resolvedEp
      );
      rawCandidates = attempt.res.rawCandidates;
      movieboxCaptions = attempt.res.captions;
      targetDetailPath = attempt.res.detailPath || targetDetailPath;
      durationSeconds = durationSeconds ?? attempt.res.durationSeconds;
      if (attempt.res.rawCandidates.length > 0) {
        movieboxSe = attempt.resolvedSe;
        movieboxEp = attempt.resolvedEp;
      }
      if (attempt.res.title && !isPlaceholderMovieboxTitle(attempt.res.title) && !targetTitle) {
        targetTitle = attempt.res.title;
      }

      // Fallback to English dub if primary subject has no usable streams
      if (rawCandidates.length === 0 && detail?.dubs?.length) {
        const eng = detail.dubs.find(
          (d) =>
            d.subjectId !== targetSubjectId &&
            d.lanName.toLowerCase().includes("english")
        );
        if (eng) {
          const dubAttempt = await trySubjectWithAbsFallback(
            eng.subjectId,
            "",
            detail,
            resolvedSe,
            resolvedEp
          );
          if (dubAttempt.res.rawCandidates.length > 0) {
            targetSubjectId = eng.subjectId;
            targetTitle = targetTitle || detail?.title || "";
            targetDetailPath = dubAttempt.res.detailPath;
            durationSeconds = detail?.durationSeconds ?? dubAttempt.res.durationSeconds ?? null;
            rawCandidates = dubAttempt.res.rawCandidates;
            movieboxCaptions = dubAttempt.res.captions;
            movieboxSe = dubAttempt.resolvedSe;
            movieboxEp = dubAttempt.resolvedEp;
          }
        }
      }

      // Fallback to title search if the direct subjectId yielded no usable streams
      if (rawCandidates.length === 0 && targetTitle && !isPlaceholderMovieboxTitle(targetTitle)) {
        const altItems = await searchMoviebox(targetTitle, 1, 12);
        const rankedAlts = rankMovieboxMatches(altItems, {
          title: targetTitle,
          type: input.type || detail?.type,
          year: effectiveYear,
        })
          .filter((cand) => cand.subjectId !== initialSubjectId)
          .slice(0, 2);

        for (const cand of rankedAlts) {
          const altDetail = cand.detailPath ? null : await getMovieboxSubjectDetail(cand.subjectId);
          const altDetailPath = cand.detailPath || altDetail?.detailPath || "";
          const altAttempt = await trySubjectWithAbsFallback(
            cand.subjectId,
            altDetailPath,
            altDetail,
            resolvedSe,
            resolvedEp,
            cand.initialStreams
          );
          if (altAttempt.res.rawCandidates.length > 0) {
            targetSubjectId = cand.subjectId;
            targetTitle = targetTitle || cand.title;
            effectiveYear = effectiveYear || altDetail?.year || cand.year || null;
            targetDetailPath = altAttempt.res.detailPath || altDetailPath;
            durationSeconds = altDetail?.durationSeconds ?? altAttempt.res.durationSeconds ?? durationSeconds;
            rawCandidates = altAttempt.res.rawCandidates;
            movieboxCaptions = altAttempt.res.captions;
            movieboxSe = altAttempt.resolvedSe;
            movieboxEp = altAttempt.resolvedEp;
            break;
          }
        }
      }

      targetTitle = targetTitle || "MovieBox Release";
    } else if (targetTitle && !isPlaceholderMovieboxTitle(targetTitle)) {
      const searchItems = await searchMoviebox(targetTitle, 1, 12);
      const ranked = rankMovieboxMatches(searchItems, {
        title: targetTitle,
        type: input.type,
        year: input.year,
      }).slice(0, 3);

      const effectiveSe = input.type === "tv" ? Math.max(1, se) : 0;
      const effectiveEp = input.type === "tv" ? Math.max(1, ep) : 0;

      for (const cand of ranked) {
        const detail = cand.detailPath ? null : await getMovieboxSubjectDetail(cand.subjectId);
        const resolvedDetailPath = cand.detailPath || detail?.detailPath || "";
        const attempt = await trySubjectWithAbsFallback(
          cand.subjectId,
          resolvedDetailPath,
          detail,
          effectiveSe,
          effectiveEp,
          cand.initialStreams
        );
        if (attempt.res.rawCandidates.length > 0) {
          targetSubjectId = cand.subjectId;
          targetTitle = targetTitle || cand.title;
          effectiveYear = effectiveYear || detail?.year || cand.year || null;
          targetDetailPath = attempt.res.detailPath || resolvedDetailPath;
          durationSeconds = detail?.durationSeconds ?? attempt.res.durationSeconds ?? null;
          if (!durationSeconds) {
            const extraDetail = await Promise.race([
              getMovieboxSubjectDetail(cand.subjectId).catch(() => null),
              new Promise<null>((r) => setTimeout(() => r(null), 1800)),
            ]);
            durationSeconds = extraDetail?.durationSeconds ?? null;
          }
          rawCandidates = attempt.res.rawCandidates;
          movieboxCaptions = attempt.res.captions;
          movieboxSe = attempt.resolvedSe;
          movieboxEp = attempt.resolvedEp;
          break;
        }

        if (detail?.dubs?.length) {
          const eng = detail.dubs.find(
            (d) =>
              d.subjectId !== cand.subjectId &&
              d.lanName.toLowerCase().includes("english")
          );
          if (eng) {
            const dubAttempt = await trySubjectWithAbsFallback(
              eng.subjectId,
              "",
              detail,
              effectiveSe,
              effectiveEp
            );
            if (dubAttempt.res.rawCandidates.length > 0) {
              targetSubjectId = eng.subjectId;
              targetTitle = targetTitle || cand.title;
              effectiveYear = effectiveYear || detail?.year || cand.year || null;
              targetDetailPath = dubAttempt.res.detailPath;
              durationSeconds = detail?.durationSeconds ?? dubAttempt.res.durationSeconds ?? null;
              rawCandidates = dubAttempt.res.rawCandidates;
              movieboxCaptions = dubAttempt.res.captions;
              movieboxSe = dubAttempt.resolvedSe;
              movieboxEp = dubAttempt.resolvedEp;
              break;
            }
          }
        }
      }
    }

    const resolvedSeForName =
      input.type === "tv" ? Math.max(1, se) : se > 0 ? se : 0;
    const resolvedEpForName =
      input.type === "tv" ? Math.max(1, ep) : ep > 0 ? ep : 0;

    const links = targetSubjectId
      ? normalizeMovieboxLinks(rawCandidates, {
          subjectId: targetSubjectId,
          title: targetTitle || "MovieBox",
          year: effectiveYear,
          se: resolvedSeForName,
          ep: resolvedEpForName,
          movieboxSe: movieboxSe > 0 ? movieboxSe : undefined,
          movieboxEp: movieboxEp > 0 ? movieboxEp : undefined,
          allow4k: input.allow4k,
          tmdbOrImdbId: !isDirectSubjectId ? String(input.id) : undefined,
          mediaType: input.type ?? (resolvedSeForName > 0 && resolvedEpForName > 0 ? "tv" : "movie"),
        })
      : [];

    const resolvedMediaType: "movie" | "tv" =
      input.type ?? (resolvedSeForName > 0 && resolvedEpForName > 0 ? "tv" : "movie");

    const openSubtitles = await Promise.race([
      fetchOpenSubtitlesTracks({
        type: resolvedMediaType,
        id: !isDirectSubjectId ? String(input.id) : undefined,
        title: targetTitle || input.title,
        year: effectiveYear,
        se: resolvedSeForName,
        ep: resolvedEpForName,
      }).catch(() => []),
      new Promise<SubtitleTrackItem[]>((resolve) => setTimeout(() => resolve([]), 3000)),
    ]);

    const subtitles = sortAndDedupeSubtitles([
      ...movieboxCaptions,
      ...openSubtitles,
    ]);

    const payload: MovieboxResolvePayload = {
      code: 0,
      subjectId: targetSubjectId,
      detailPath: targetDetailPath || null,
      title: targetTitle || "MovieBox",
      durationSeconds,
      links,
      subtitles,
    };

    if (links.length > 0) {
      resolveCache.set(cacheKey, {
        expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS,
        payload,
      });
    }

    return payload;
  })().finally(() => {
    resolveInflight.delete(cacheKey);
  });

  resolveInflight.set(cacheKey, task);
  return task;
}
