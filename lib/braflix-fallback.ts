import { and, eq, or, sql } from "drizzle-orm";
import { parseRuntimeMinutes, searchCinemeta } from "./cinemeta";
import { getDb } from "./db";
import {
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
  buildUpstreamDownloadUrl,
  matchDownloadTier,
  rewriteUrlHost,
  type UpstreamManifestPayload,
} from "./file-resolver";
import type { MovieboxLinkItem } from "./moviebox";
import { titles } from "./schema";
import { searchLocalCatalog } from "./search";
import { formatByteSizeLabel } from "./series-utils";
import { formatAttachmentContentDisposition, sanitizeMediaFilename } from "./stream-headers";
import {
  normalizeBraflixSubtitles,
  type SubtitleTrackItem,
} from "./subtitles";
import { evaluateStrictTitleMatch } from "./title-match";

const MANIFEST_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedManifest {
  expiresAt: number;
  host: string;
  manifest: UpstreamManifestPayload;
}

const manifestCache = new Map<string, CachedManifest>();

export function isServerlessDeployment(): boolean {
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return true;
  }
  const g = globalThis as unknown as { WebSocketPair?: unknown };
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.NETLIFY ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.CLOUDFLARE_WORKERS ||
      process.env.CF_PAGES ||
      process.env.WORKERS_ENV ||
      (typeof g.WebSocketPair !== "undefined" && !process.versions?.node)
  );
}

function isValidBraflixId(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^tt\d{5,10}$/.test(trimmed)) return trimmed;
  if (/^\d{1,12}$/.test(trimmed) && Number(trimmed) > 0) return trimmed;
  return null;
}

export function evaluateTitleMatchStrength(
  query: string,
  candidateTitle: string,
  candidateOriginalTitleOrOptions?:
    | string
    | {
        type?: "movie" | "tv";
        queryYear?: string | null;
        candidateYear?: string | null;
      },
  maybeOptions?: {
    type?: "movie" | "tv";
    queryYear?: string | null;
    candidateYear?: string | null;
  }
): { strong: boolean; score: number } {
  const candidateOriginalTitle =
    typeof candidateOriginalTitleOrOptions === "string"
      ? candidateOriginalTitleOrOptions
      : undefined;
  const options =
    typeof candidateOriginalTitleOrOptions === "object" &&
    candidateOriginalTitleOrOptions !== null
      ? candidateOriginalTitleOrOptions
      : maybeOptions;

  const result = evaluateStrictTitleMatch({
    queryTitle: query,
    candidateTitle,
    candidateOriginalTitle,
    type: options?.type,
    queryYear: options?.queryYear,
    candidateYear: options?.candidateYear,
  });
  return { strong: result.strong, score: result.score };
}

export interface ResolvedBraflixTarget {
  id: string;
  imdbId?: string | null;
  runtimeMinutes?: number | null;
  type: "movie" | "tv";
}

async function lookupLocalTitleMetadata(
  id: string,
  preferredType?: "movie" | "tv"
): Promise<{ imdbId: string | null; runtimeMinutes: number | null; type?: "movie" | "tv" }> {
  try {
    const db = await getDb();
    const isImdb = /^tt\d{5,10}$/.test(id);
    const numId = !isImdb ? Number.parseInt(id, 10) : NaN;
    if (!isImdb && !Number.isFinite(numId)) {
      return { imdbId: null, runtimeMinutes: null };
    }

    const row = await db
      .select({
        imdbId: titles.imdbId,
        runtime: titles.runtime,
        type: titles.type,
      })
      .from(titles)
      .where(
        preferredType
          ? and(
              isImdb ? eq(titles.imdbId, id) : eq(titles.tmdbId, numId),
              eq(titles.type, preferredType)
            )
          : isImdb
            ? eq(titles.imdbId, id)
            : eq(titles.tmdbId, numId)
      )
      .get();

    return {
      imdbId: row?.imdbId ?? null,
      runtimeMinutes:
        typeof row?.runtime === "number" && row.runtime > 0 ? row.runtime : null,
      type: row?.type === "tv" ? "tv" : row?.type === "movie" ? "movie" : undefined,
    };
  } catch {
    return { imdbId: null, runtimeMinutes: null };
  }
}

export async function resolveBraflixTargetId(options: {
  tid?: string;
  title?: string;
  year?: string;
  type?: "movie" | "tv";
}): Promise<ResolvedBraflixTarget | null> {
  const cleanType: "movie" | "tv" = options.type === "tv" ? "tv" : "movie";
  const direct = isValidBraflixId(options.tid);
  if (direct) {
    const meta = await lookupLocalTitleMetadata(direct, options.type);
    return {
      id: direct,
      imdbId: meta.imdbId,
      runtimeMinutes: meta.runtimeMinutes,
      type: options.type ? cleanType : (meta.type ?? cleanType),
    };
  }

  const titleQuery = (options.title || "").trim();
  if (
    !titleQuery ||
    /^(Title #|IMDb |movie |tv |MovieBox(?: Release)?$)/i.test(titleQuery)
  ) {
    return null;
  }

  // 1. Check local SQLite catalog first (instant, strictly validated similarity)
  try {
    const db = await getDb();
    const exact = await db
      .select({
        tmdbId: titles.tmdbId,
        imdbId: titles.imdbId,
        runtime: titles.runtime,
        type: titles.type,
      })
      .from(titles)
      .where(
        options.type
          ? and(
              or(
                eq(titles.title, titleQuery),
                sql`LOWER(${titles.title}) = LOWER(${titleQuery})`
              ),
              eq(titles.type, cleanType)
            )
          : or(
              eq(titles.title, titleQuery),
              sql`LOWER(${titles.title}) = LOWER(${titleQuery})`
            )
      )
      .get();
    if (exact?.tmdbId) {
      return {
        id: String(exact.tmdbId),
        imdbId: exact.imdbId ?? null,
        runtimeMinutes:
          typeof exact.runtime === "number" && exact.runtime > 0
            ? exact.runtime
            : null,
        type: exact.type === "tv" ? "tv" : "movie",
      };
    }

    const localMatches = await searchLocalCatalog({
      query: titleQuery,
      limit: 10,
    });
    const typeFiltered = options.type
      ? localMatches.results.filter((m) => m.type === cleanType)
      : localMatches.results;

    const scoredLocal = typeFiltered
      .map((item) => {
        const evalRes = evaluateTitleMatchStrength(titleQuery, item.title, undefined, {
          type: item.type,
          queryYear: options.year,
          candidateYear: item.year,
        });
        const yearBonus = options.year && item.year === options.year ? 150 : 0;
        return {
          item,
          strong: evalRes.strong,
          score: evalRes.score + yearBonus,
        };
      })
      .filter((entry) => entry.strong)
      .sort((a, b) => b.score - a.score);

    const bestLocal = scoredLocal[0]?.item;
    if (bestLocal?.id) {
      const bestType = bestLocal.type === "tv" ? "tv" : "movie";
      const meta = await lookupLocalTitleMetadata(String(bestLocal.id), bestType);
      return {
        id: String(bestLocal.id),
        imdbId: meta.imdbId,
        runtimeMinutes: meta.runtimeMinutes,
        type: bestType,
      };
    }
  } catch {
    // Non-fatal DB lookup miss
  }

  // 2. Keyless Cinemeta search fallback (strictly ranked by type & title match)
  try {
    const cineHits = await searchCinemeta(titleQuery);
    const desiredCineType = options.type === "tv" ? "series" : "movie";
    const typeFiltered = options.type
      ? cineHits.filter((c) => c.type === desiredCineType)
      : cineHits;
    const pool = typeFiltered.length > 0 ? typeFiltered : cineHits;

    const rankedCine = pool
      .map((hit) => {
        const hitYear = (hit.year || hit.releaseInfo || "").slice(0, 4);
        const evalRes = evaluateTitleMatchStrength(titleQuery, hit.name || "", undefined, {
          type: hit.type === "series" ? "tv" : "movie",
          queryYear: options.year,
          candidateYear: hitYear,
        });
        const yearBonus = options.year && hitYear === options.year ? 150 : 0;
        const typeBonus = options.type && hit.type === desiredCineType ? 200 : 0;
        return {
          hit,
          strong: evalRes.strong,
          score: evalRes.score + yearBonus + typeBonus,
        };
      })
      .sort((a, b) => b.score - a.score);

    const bestCine = rankedCine.find((entry) => entry.strong)?.hit;
    if (bestCine) {
      const resolvedId = bestCine.moviedb_id ? String(bestCine.moviedb_id) : bestCine.id;
      const imdbId =
        bestCine.imdb_id || (/^tt\d{5,10}$/.test(bestCine.id) ? bestCine.id : null);
      if (isValidBraflixId(resolvedId)) {
        return {
          id: resolvedId,
          imdbId,
          runtimeMinutes: parseRuntimeMinutes(bestCine.runtime),
          type: bestCine.type === "series" ? "tv" : "movie",
        };
      }
    }
  } catch {
    // No match available
  }

  return null;
}

export async function fetchBraflixManifest(options: {
  type: "movie" | "tv";
  id: string;
  fallbackIds?: Array<string | null | undefined>;
  se?: number;
  ep?: number;
  forceRefresh?: boolean;
}): Promise<{ id: string; host: string; manifest: UpstreamManifestPayload } | null> {
  const se = Math.max(1, options.se ?? 1);
  const ep = Math.max(1, options.ep ?? 1);
  const candidateIds = Array.from(
    new Set(
      [options.id, ...(options.fallbackIds || [])]
        .map((v) => isValidBraflixId(v))
        .filter((v): v is string => Boolean(v))
    )
  );
  if (candidateIds.length === 0) return null;

  // TV series on dl.braflix.dev and dl.vidsrc.party are strongly indexed by IMDb IDs (tt...)
  if (options.type === "tv") {
    candidateIds.sort((a, b) => {
      const aImdb = /^tt\d{5,10}$/.test(a);
      const bImdb = /^tt\d{5,10}$/.test(b);
      if (aImdb && !bImdb) return -1;
      if (!aImdb && bImdb) return 1;
      return 0;
    });
  }

  const now = Date.now();
  const apiKey = process.env.DOWNLOAD_API_KEY?.trim() || "";

  for (const candidateId of candidateIds) {
    const cacheKey = `${options.type}:${candidateId}:${options.type === "tv" ? `${se}:${ep}` : ""}`;
    if (!options.forceRefresh) {
      const cached = manifestCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return { id: candidateId, host: cached.host, manifest: cached.manifest };
      }
    }

    const pathSuffix =
      options.type === "tv"
        ? `/api/download/tv/${encodeURIComponent(candidateId)}/${encodeURIComponent(String(se))}/${encodeURIComponent(String(ep))}`
        : `/api/download/movie/${encodeURIComponent(candidateId)}`;

    for (const host of [PRIMARY_DOWNLOAD_HOST, SECONDARY_DOWNLOAD_HOST]) {
      try {
        const res = await fetch(`${host}${pathSuffix}`, {
          headers: apiKey ? { "x-api-key": apiKey } : undefined,
          cache: "no-store",
          signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) continue;
        const manifest = (await res.json().catch(() => null)) as UpstreamManifestPayload | null;
        if (manifest?.downloads && manifest.downloads.length > 0) {
          manifestCache.set(cacheKey, {
            expiresAt: now + MANIFEST_CACHE_TTL_MS,
            host,
            manifest,
          });
          return { id: candidateId, host, manifest };
        }
      } catch {
        // Try secondary host
      }
    }
  }

  return null;
}

function isUsableBraflixHeadResponse(res: Response | null): boolean {
  if (!res) return false;
  if (res.status < 200 || res.status >= 400) return false;
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/json")) return false;
  return true;
}

export interface BraflixCdnFallbackSuccess {
  ok: true;
  targetId: string;
  targetType: "movie" | "tv";
  host: string;
  cdnUrl: string;
  contentType: string;
  contentLength: string | null;
  matchedSize: number;
  runtimeSeconds: number | null;
  quality: string;
  filename: string;
  disposition: string;
}

async function resolveTargetAndManifest(options: {
  tid?: string;
  title?: string;
  year?: string;
  type?: "movie" | "tv";
  se?: number;
  ep?: number;
}): Promise<{
  target: ResolvedBraflixTarget;
  fetched: { id: string; host: string; manifest: UpstreamManifestPayload };
} | null> {
  const primaryTarget = await resolveBraflixTargetId({
    tid: options.tid,
    title: options.title,
    year: options.year,
    type: options.type,
  });

  if (primaryTarget) {
    const fetched = await fetchBraflixManifest({
      type: primaryTarget.type,
      id: primaryTarget.id,
      fallbackIds: [primaryTarget.imdbId],
      se: options.se,
      ep: options.ep,
    });
    if (fetched?.manifest.downloads?.length) {
      return { target: primaryTarget, fetched };
    }
  }

  // If a numeric/forged ID failed on Braflix but a real title was supplied, resolve via title/Cinemeta
  if (options.tid && options.title) {
    const byTitleTarget = await resolveBraflixTargetId({
      title: options.title,
      year: options.year,
      type: options.type,
    });
    if (
      byTitleTarget &&
      (!primaryTarget || byTitleTarget.id !== primaryTarget.id)
    ) {
      const fetchedByTitle = await fetchBraflixManifest({
        type: byTitleTarget.type,
        id: byTitleTarget.id,
        fallbackIds: [byTitleTarget.imdbId],
        se: options.se,
        ep: options.ep,
      });
      if (fetchedByTitle?.manifest.downloads?.length) {
        return { target: byTitleTarget, fetched: fetchedByTitle };
      }
    }
  }

  return null;
}

export async function resolveBraflixCdnFallbackUrl(options: {
  tid?: string;
  title?: string;
  year?: string;
  type?: "movie" | "tv";
  se?: number;
  ep?: number;
  quality?: string;
  format?: "mp4" | "mkv";
  explicitName?: string;
  signal?: AbortSignal;
}): Promise<BraflixCdnFallbackSuccess | { ok: false }> {
  const resolvedPair = await resolveTargetAndManifest({
    tid: options.tid,
    title: options.title,
    year: options.year,
    type: options.type,
    se: options.se,
    ep: options.ep,
  });
  if (!resolvedPair) {
    return { ok: false };
  }

  const { target, fetched } = resolvedPair;
  const resolvedId = fetched.id;
  const format: "mp4" | "mkv" = options.format === "mkv" ? "mkv" : "mp4";
  const matched = matchDownloadTier(
    fetched.manifest.downloads ?? [],
    options.quality || "360p"
  );
  if (!matched) {
    return { ok: false };
  }

  const buildForHost = (host: string) =>
    buildUpstreamDownloadUrl({
      matched,
      format,
      host,
      type: target.type,
      id: resolvedId,
      season: String(Math.max(1, options.se ?? 1)),
      episode: String(Math.max(1, options.ep ?? 1)),
      sub: format === "mp4" ? "en" : undefined,
    });

  let activeHost = fetched.host;
  let cdnUrl = buildForHost(activeHost);

  const probeHead = async (url: string) => {
    try {
      const timeoutSig = AbortSignal.timeout(5_000);
      const sig = options.signal
        ? AbortSignal.any([timeoutSig, options.signal])
        : timeoutSig;
      return await fetch(url, {
        method: "HEAD",
        redirect: "manual",
        signal: sig,
      });
    } catch {
      return null;
    }
  };

  let headRes = await probeHead(cdnUrl);
  if (!isUsableBraflixHeadResponse(headRes)) {
    const altHost =
      fetched.host === PRIMARY_DOWNLOAD_HOST
        ? SECONDARY_DOWNLOAD_HOST
        : PRIMARY_DOWNLOAD_HOST;
    const altUrl = rewriteUrlHost(cdnUrl, altHost);
    const altHead = await probeHead(altUrl);
    if (isUsableBraflixHeadResponse(altHead)) {
      activeHost = altHost;
      cdnUrl = altUrl;
      headRes = altHead;
    }
  }

  if (!isUsableBraflixHeadResponse(headRes)) {
    return { ok: false };
  }

  const filename = sanitizeMediaFilename(
    options.explicitName || `${options.title || resolvedId} ${matched.quality}`,
    format
  );
  const matchedSize =
    typeof matched.size === "number" && Number.isFinite(matched.size) && matched.size > 0
      ? matched.size
      : 0;

  return {
    ok: true,
    targetId: resolvedId,
    targetType: target.type,
    host: activeHost,
    cdnUrl,
    contentType:
      headRes?.headers.get("content-type") ||
      (format === "mkv" ? "video/x-matroska" : "video/mp4"),
    contentLength: headRes?.headers.get("content-length") || null,
    matchedSize,
    runtimeSeconds: target.runtimeMinutes ? target.runtimeMinutes * 60 : null,
    quality: matched.quality,
    filename,
    disposition: formatAttachmentContentDisposition(filename),
  };
}

export async function fetchBraflixBundle(options: {
  id: string;
  type?: "movie" | "tv";
  title?: string;
  year?: string;
  se?: number;
  ep?: number;
}): Promise<{ links: MovieboxLinkItem[]; subtitles: SubtitleTrackItem[] }> {
  const resolvedPair = await resolveTargetAndManifest({
    tid: options.id,
    title: options.title,
    year: options.year,
    type: options.type,
    se: options.se,
    ep: options.ep,
  });
  if (!resolvedPair) return { links: [], subtitles: [] };

  const { target, fetched } = resolvedPair;
  const resolvedId = fetched.id;
  const se = Math.max(1, options.se ?? 1);
  const ep = Math.max(1, options.ep ?? 1);

  const links = (fetched.manifest.downloads ?? [])
    .map((item): MovieboxLinkItem | null => {
      const resolution =
        item.height ||
        Number.parseInt(item.quality.replace(/\D+/g, ""), 10) ||
        360;
      const directMp4Url = buildUpstreamDownloadUrl({
        matched: item,
        format: "mp4",
        host: fetched.host,
        type: target.type,
        id: resolvedId,
        season: String(se),
        episode: String(ep),
        sub: "en",
      });
      const size = typeof item.size === "number" && Number.isFinite(item.size) ? item.size : 0;

      const fileParams = new URLSearchParams({
        type: target.type,
        id: resolvedId,
        quality: item.quality || `${resolution}p`,
        format: "mp4",
      });
      if (target.type === "tv") {
        fileParams.set("se", String(se));
        fileParams.set("ep", String(ep));
      }

      const downloadUrl = `/api/file?${fileParams.toString()}`;
      const streamParams = new URLSearchParams(fileParams);
      streamParams.set("disposition", "inline");

      return {
        id: `braflix-${resolvedId}-${item.quality || resolution}`,
        quality: item.quality || `${resolution}p`,
        resolution,
        codec: "H264",
        url: directMp4Url,
        size,
        sizeLabel: item.sizeLabel || (size > 0 ? formatByteSizeLabel(size) : "Direct MP4"),
        direct: true,
        signCookie: "",
        streamUrl: `/api/file?${streamParams.toString()}`,
        downloadUrl,
      };
    })
    .filter((entry): entry is MovieboxLinkItem => entry !== null)
    .sort((a, b) => a.resolution - b.resolution);

  const subtitles = normalizeBraflixSubtitles(fetched.manifest.subtitles);
  return { links, subtitles };
}

export async function fetchBraflixAsMovieboxLinks(options: {
  id: string;
  type?: "movie" | "tv";
  title?: string;
  year?: string;
  se?: number;
  ep?: number;
}): Promise<MovieboxLinkItem[]> {
  const bundle = await fetchBraflixBundle(options);
  return bundle.links;
}
