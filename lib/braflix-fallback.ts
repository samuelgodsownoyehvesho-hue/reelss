import { and, eq } from "drizzle-orm";
import { searchCinemeta } from "./cinemeta";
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

const MANIFEST_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedManifest {
  expiresAt: number;
  host: string;
  manifest: UpstreamManifestPayload;
}

const manifestCache = new Map<string, CachedManifest>();

export function isServerlessDeployment(): boolean {
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.NETLIFY ||
      process.env.AWS_LAMBDA_FUNCTION_NAME
  );
}

function isValidBraflixId(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^tt\d{5,10}$/.test(trimmed)) return trimmed;
  if (/^\d{1,12}$/.test(trimmed) && Number(trimmed) > 0) return trimmed;
  return null;
}

export async function resolveBraflixTargetId(options: {
  tid?: string;
  title?: string;
  year?: string;
  type?: "movie" | "tv";
}): Promise<{ id: string; type: "movie" | "tv" } | null> {
  const cleanType: "movie" | "tv" = options.type === "tv" ? "tv" : "movie";
  const direct = isValidBraflixId(options.tid);
  if (direct) {
    return { id: direct, type: cleanType };
  }

  const titleQuery = (options.title || "").trim();
  if (!titleQuery) return null;

  // 1. Check local SQLite catalog first (instant)
  try {
    const db = getDb();
    const exact = db
      .select({ tmdbId: titles.tmdbId, type: titles.type })
      .from(titles)
      .where(
        options.type
          ? and(eq(titles.title, titleQuery), eq(titles.type, cleanType))
          : eq(titles.title, titleQuery)
      )
      .get();
    if (exact?.tmdbId) {
      return {
        id: String(exact.tmdbId),
        type: exact.type === "tv" ? "tv" : "movie",
      };
    }

    const localMatches = searchLocalCatalog({
      query: titleQuery,
      limit: 5,
    });
    const localList = localMatches.results;
    const filteredLocal = options.type
      ? localList.filter((m) => m.type === cleanType)
      : localList;
    const bestLocal =
      (options.year
        ? filteredLocal.find((m) => m.year === options.year)
        : undefined) ||
      filteredLocal[0] ||
      localList[0];
    if (bestLocal?.id) {
      return {
        id: String(bestLocal.id),
        type: bestLocal.type === "tv" ? "tv" : "movie",
      };
    }
  } catch {
    // Non-fatal DB lookup miss
  }

  // 2. Keyless Cinemeta search fallback
  try {
    const cineHits = await searchCinemeta(titleQuery);
    const desiredCineType = options.type === "tv" ? "series" : "movie";
    const filtered = options.type
      ? cineHits.filter((c) => c.type === desiredCineType)
      : cineHits;
    const hit = filtered[0] || cineHits[0];
    if (hit) {
      const resolvedId = hit.moviedb_id ? String(hit.moviedb_id) : hit.id;
      if (isValidBraflixId(resolvedId)) {
        return {
          id: resolvedId,
          type: hit.type === "series" ? "tv" : "movie",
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
  se?: number;
  ep?: number;
  forceRefresh?: boolean;
}): Promise<{ host: string; manifest: UpstreamManifestPayload } | null> {
  const se = Math.max(1, options.se ?? 1);
  const ep = Math.max(1, options.ep ?? 1);
  const cacheKey = `${options.type}:${options.id}:${options.type === "tv" ? `${se}:${ep}` : ""}`;
  const now = Date.now();

  if (!options.forceRefresh) {
    const cached = manifestCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { host: cached.host, manifest: cached.manifest };
    }
  }

  const apiKey = process.env.DOWNLOAD_API_KEY?.trim() || "";
  const pathSuffix =
    options.type === "tv"
      ? `/api/download/tv/${encodeURIComponent(options.id)}/${encodeURIComponent(String(se))}/${encodeURIComponent(String(ep))}`
      : `/api/download/movie/${encodeURIComponent(options.id)}`;

  for (const host of [PRIMARY_DOWNLOAD_HOST, SECONDARY_DOWNLOAD_HOST]) {
    try {
      const res = await fetch(`${host}${pathSuffix}`, {
        headers: apiKey ? { "x-api-key": apiKey } : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) continue;
      const manifest = (await res.json().catch(() => null)) as UpstreamManifestPayload | null;
      if (manifest?.downloads && manifest.downloads.length > 0) {
        manifestCache.set(cacheKey, {
          expiresAt: now + MANIFEST_CACHE_TTL_MS,
          host,
          manifest,
        });
        return { host, manifest };
      }
    } catch {
      // Try secondary host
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
  cdnUrl: string;
  contentType: string;
  contentLength: string | null;
  quality: string;
  filename: string;
  disposition: string;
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
  const target = await resolveBraflixTargetId({
    tid: options.tid,
    title: options.title,
    year: options.year,
    type: options.type,
  });
  if (!target) {
    return { ok: false };
  }

  const fetched = await fetchBraflixManifest({
    type: target.type,
    id: target.id,
    se: options.se,
    ep: options.ep,
  });
  if (!fetched || !fetched.manifest.downloads?.length) {
    return { ok: false };
  }

  const format: "mp4" | "mkv" = options.format === "mkv" ? "mkv" : "mp4";
  const matched = matchDownloadTier(
    fetched.manifest.downloads,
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
      id: target.id,
      season: String(Math.max(1, options.se ?? 1)),
      episode: String(Math.max(1, options.ep ?? 1)),
      sub: format === "mp4" ? "none" : undefined,
    });

  let cdnUrl = buildForHost(fetched.host);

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
      cdnUrl = altUrl;
      headRes = altHead;
    }
  }

  if (!isUsableBraflixHeadResponse(headRes)) {
    return { ok: false };
  }

  const filename = sanitizeMediaFilename(
    options.explicitName || `${options.title || target.id} ${matched.quality}`,
    format
  );

  return {
    ok: true,
    targetId: target.id,
    targetType: target.type,
    cdnUrl,
    contentType:
      headRes?.headers.get("content-type") ||
      (format === "mkv" ? "video/x-matroska" : "video/mp4"),
    contentLength: headRes?.headers.get("content-length") || null,
    quality: matched.quality,
    filename,
    disposition: formatAttachmentContentDisposition(filename),
  };
}

export async function fetchBraflixAsMovieboxLinks(options: {
  id: string;
  type?: "movie" | "tv";
  title?: string;
  year?: string;
  se?: number;
  ep?: number;
}): Promise<MovieboxLinkItem[]> {
  const target = await resolveBraflixTargetId({
    tid: options.id,
    title: options.title,
    year: options.year,
    type: options.type,
  });
  if (!target) return [];

  const fetched = await fetchBraflixManifest({
    type: target.type,
    id: target.id,
    se: options.se,
    ep: options.ep,
  });
  if (!fetched?.manifest.downloads?.length) return [];

  const se = Math.max(1, options.se ?? 1);
  const ep = Math.max(1, options.ep ?? 1);

  return fetched.manifest.downloads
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
        id: target.id,
        season: String(se),
        episode: String(ep),
        sub: "none",
      });
      const size = typeof item.size === "number" && Number.isFinite(item.size) ? item.size : 0;

      const fileParams = new URLSearchParams({
        type: target.type,
        id: target.id,
        quality: item.quality || `${resolution}p`,
        format: "mp4",
      });
      if (target.type === "tv") {
        fileParams.set("se", String(se));
        fileParams.set("ep", String(ep));
      }

      return {
        id: `braflix-${target.id}-${item.quality || resolution}`,
        quality: item.quality || `${resolution}p`,
        resolution,
        codec: "H264",
        url: directMp4Url,
        size,
        sizeLabel: item.sizeLabel || (size > 0 ? formatByteSizeLabel(size) : "Direct MP4"),
        direct: true,
        signCookie: "",
        streamUrl: directMp4Url,
        downloadUrl: `/api/file?${fileParams.toString()}`,
      };
    })
    .filter((entry): entry is MovieboxLinkItem => entry !== null)
    .sort((a, b) => a.resolution - b.resolution);
}
