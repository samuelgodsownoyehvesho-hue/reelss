import { and, eq } from "drizzle-orm";
import { fetchCinemetaTitleDetail, searchCinemeta } from "./cinemeta";
import { getDb } from "./db";
import {
  getMovieboxSubjectDetail,
  sanitizeMp4Filename,
} from "./moviebox";
import { titles } from "./schema";
import { SEED_CATALOG } from "./seed-catalog";
import { getTitleDetail, getTvSeasonEpisodes, hasLiveTmdbKey } from "./tmdb";
import {
  formatSeriesEpisodeCode,
  selectBatchLinkByPreference,
  type BatchQualityPreference,
  type CompleteSeriesPayload,
  type SeriesEpisodeInfo,
  type SeriesSeasonInfo,
} from "./series-utils";

export {
  formatSeriesEpisodeCode,
  selectBatchLinkByPreference,
  type BatchQualityPreference,
  type CompleteSeriesPayload,
  type SeriesEpisodeInfo,
  type SeriesSeasonInfo,
};

export interface RawCinemetaVideo {
  season?: number;
  episode?: number;
  number?: number;
  name?: string;
  title?: string;
  overview?: string;
  released?: string;
  firstAired?: string;
}

const SERIES_CACHE_TTL_MS = 60 * 60 * 1000;
const seriesCache = new Map<
  string,
  { expiresAt: number; payload: CompleteSeriesPayload }
>();

function normalizeTitleText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function sanitizeZipFilename(raw: string): string {
  const withoutExt = raw.replace(/\.(zip|mp4)$/i, "");
  const cleaned = withoutExt
    .replace(/\.\.+/g, " ")
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s_-]+/, "")
    .trim()
    .slice(0, 116)
    .trim();
  return `${cleaned || "moviebox-series"}.zip`;
}

export function buildEpisodeMp4Filename(
  seriesTitle: string,
  se: number,
  ep: number,
  quality: string
): string {
  const code = formatSeriesEpisodeCode(se, ep);
  return sanitizeMp4Filename(`${seriesTitle} ${code} ${quality}`);
}

export function normalizeCinemetaVideos(
  videos: RawCinemetaVideo[] | undefined | null
): SeriesEpisodeInfo[] {
  if (!Array.isArray(videos) || videos.length === 0) return [];
  const map = new Map<string, SeriesEpisodeInfo>();

  for (const v of videos) {
    const season = Number(v.season ?? 0);
    const episode = Number(v.episode ?? v.number ?? 0);
    if (
      !Number.isInteger(season) ||
      !Number.isInteger(episode) ||
      season < 1 ||
      episode < 1
    ) {
      continue;
    }

    const key = `${season}:${episode}`;
    if (map.has(key)) continue;

    const rawName = (v.name || v.title || "").trim();
    const airDateRaw = (v.released || v.firstAired || "").trim();
    const airDate = airDateRaw ? airDateRaw.slice(0, 10) : undefined;

    map.set(key, {
      season,
      episode,
      name: rawName || `Episode ${episode}`,
      overview: v.overview?.trim() || undefined,
      airDate,
      runtime: null,
    });
  }

  return Array.from(map.values()).sort((a, b) =>
    a.season !== b.season ? a.season - b.season : a.episode - b.episode
  );
}

export function groupEpisodesIntoSeasons(
  episodes: SeriesEpisodeInfo[]
): SeriesSeasonInfo[] {
  const bySeason = new Map<number, SeriesEpisodeInfo[]>();

  for (const ep of episodes) {
    if (ep.season < 1 || ep.episode < 1) continue;
    const list = bySeason.get(ep.season) ?? [];
    list.push(ep);
    bySeason.set(ep.season, list);
  }

  return Array.from(bySeason.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, eps]) => {
      const sorted = [...eps].sort((a, b) => a.episode - b.episode);
      return {
        seasonNumber,
        name: `Season ${seasonNumber}`,
        episodeCount: sorted.length,
        episodes: sorted,
      };
    });
}

export function synthesizeMovieboxSeasons(
  seNum: number,
  totalEpisode: number
): SeriesSeasonInfo[] {
  const seasonsCount = Math.max(1, Math.min(50, Math.floor(seNum) || 1));
  const totalEps = Math.max(seasonsCount, Math.min(2000, Math.floor(totalEpisode) || seasonsCount * 8));

  const perSeasonBase = Math.floor(totalEps / seasonsCount);
  const remainder = totalEps % seasonsCount;

  const seasons: SeriesSeasonInfo[] = [];
  for (let s = 1; s <= seasonsCount; s += 1) {
    const count = perSeasonBase + (s <= remainder ? 1 : 0);
    const episodes: SeriesEpisodeInfo[] = [];
    for (let e = 1; e <= count; e += 1) {
      episodes.push({
        season: s,
        episode: e,
        name: `Episode ${e}`,
      });
    }
    seasons.push({
      seasonNumber: s,
      name: `Season ${s}`,
      episodeCount: episodes.length,
      episodes,
    });
  }
  return seasons;
}

export function parseEpisodeListParam(
  raw: string,
  maxCount = 50
): Array<{ se: number; ep: number }> {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: Array<{ se: number; ep: number }> = [];

  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    const match = trimmed.match(/^(\d{1,3})[:x-](\d{1,4})$/i);
    if (!match) continue;
    const se = Number.parseInt(match[1], 10);
    const ep = Number.parseInt(match[2], 10);
    if (se < 1 || se > 200 || ep < 1 || ep > 2000) continue;
    const key = `${se}:${ep}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ se, ep });
    if (out.length >= maxCount) break;
  }

  return out;
}

async function fetchCinemetaSeriesByImdb(
  imdbId: string
): Promise<{ title: string; imdbId: string; episodes: SeriesEpisodeInfo[] } | null> {
  if (!/^tt\d{5,10}$/.test(imdbId)) return null;
  try {
    const res = await fetch(
      `https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      meta?: { name?: string; imdb_id?: string; videos?: RawCinemetaVideo[] };
    };
    const episodes = normalizeCinemetaVideos(json.meta?.videos);
    if (episodes.length === 0) return null;
    return {
      title: json.meta?.name || "",
      imdbId: json.meta?.imdb_id || imdbId,
      episodes,
    };
  } catch {
    return null;
  }
}

async function resolveCinemetaSeriesByTitle(
  title: string,
  year?: string
): Promise<{ title: string; imdbId: string; episodes: SeriesEpisodeInfo[] } | null> {
  const clean = title.trim();
  if (!clean || /^(Title #|IMDb |tv )/.test(clean)) return null;

  const candidates = await searchCinemeta(clean);
  const seriesOnly = candidates.filter((c) => c.type === "series" && /^tt\d{5,10}$/.test(c.id));
  if (seriesOnly.length === 0) return null;

  const targetNorm = normalizeTitleText(clean);
  const targetYear = (year || "").slice(0, 4);

  const scored = seriesOnly
    .map((item) => {
      let score = 0;
      const candNorm = normalizeTitleText(item.name || "");
      if (candNorm === targetNorm) score += 100;
      else if (candNorm.startsWith(targetNorm) || targetNorm.startsWith(candNorm)) score += 45;
      else if (candNorm.includes(targetNorm)) score += 20;

      const candYear = (item.year || item.releaseInfo || "").slice(0, 4);
      if (targetYear && candYear) {
        const diff = Math.abs(Number(targetYear) - Number(candYear));
        if (diff === 0) score += 40;
        else if (diff === 1) score += 10;
        else if (Number.isFinite(diff) && diff > 3) score -= 20;
      }
      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0]?.item;
  if (!best) return null;
  return fetchCinemetaSeriesByImdb(best.id);
}

export async function getCompleteSeriesCatalog(input: {
  id: string;
  title?: string;
  year?: string;
  imdbId?: string | null;
}): Promise<CompleteSeriesPayload> {
  const rawId = input.id.trim();
  const cacheKey = `${rawId}:${input.imdbId || ""}:${input.title || ""}:${input.year || ""}`;
  const now = Date.now();
  const cached = seriesCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.payload;
  }

  let resolvedTitle = input.title?.trim() || "";
  let resolvedYear = input.year?.trim() || "";
  let resolvedImdbId = input.imdbId?.trim() || (/^tt\d{5,10}$/.test(rawId) ? rawId : null);
  let subjectId: string | null = /^\d{13,}$/.test(rawId) ? rawId : null;
  let mbSeNum = 0;
  let mbTotalEpisode = 0;

  // 1. If MovieBox subjectId, inspect MovieBox subject detail for title, year, seNum, totalEpisode
  if (subjectId) {
    const mb = await getMovieboxSubjectDetail(subjectId).catch(() => null);
    if (mb) {
      resolvedTitle = resolvedTitle || mb.title;
      resolvedYear = resolvedYear || mb.year;
      mbSeNum = mb.seNum;
      mbTotalEpisode = mb.totalEpisode;
    }
  } else if (/^\d{1,12}$/.test(rawId)) {
    const tmdbId = Number(rawId);
    // Check local DB / seed catalog for imdbId + title
    const seed = SEED_CATALOG.find((s) => s.id === tmdbId && s.type === "tv");
    if (seed) {
      resolvedTitle = resolvedTitle || seed.title;
      resolvedYear = resolvedYear || seed.year;
      resolvedImdbId = resolvedImdbId || seed.imdbId;
    }
    if (!resolvedImdbId || !resolvedTitle) {
      try {
        const db = await getDb();
        const row = await db
          .select({ title: titles.title, year: titles.year, imdbId: titles.imdbId })
          .from(titles)
          .where(and(eq(titles.tmdbId, tmdbId), eq(titles.type, "tv")))
          .get();
        if (row) {
          resolvedTitle = resolvedTitle || row.title;
          resolvedYear = resolvedYear || row.year || "";
          resolvedImdbId = resolvedImdbId || row.imdbId;
        }
      } catch {
        // Non-fatal
      }
    }

    // 2. If live TMDB key exists, fetch ALL seasons & ALL episodes from TMDB
    if (hasLiveTmdbKey()) {
      const detail = await getTitleDetail("tv", tmdbId).catch(() => null);
      if (detail) {
        resolvedTitle = resolvedTitle || detail.title;
        resolvedYear = resolvedYear || detail.year;
        resolvedImdbId = resolvedImdbId || detail.imdbId;

        if (detail.seasons.length > 0) {
          const seasonEpisodesList = await Promise.all(
            detail.seasons.map(async (s) => {
              const eps = await getTvSeasonEpisodes(tmdbId, s.seasonNumber);
              return {
                seasonNumber: s.seasonNumber,
                name: s.name || `Season ${s.seasonNumber}`,
                episodeCount: eps.length || s.episodeCount,
                episodes: eps.map((e) => ({
                  season: s.seasonNumber,
                  episode: e.episodeNumber,
                  name: e.name,
                  overview: e.overview || undefined,
                  airDate: e.airDate || undefined,
                  runtime: e.runtime ?? null,
                })),
              } satisfies SeriesSeasonInfo;
            })
          );

          const nonEmpty = seasonEpisodesList.filter((s) => s.episodes.length > 0);
          if (nonEmpty.length > 0) {
            const totalEpisodes = nonEmpty.reduce(
              (acc, s) => acc + s.episodes.length,
              0
            );
            const payload: CompleteSeriesPayload = {
              title: resolvedTitle || `Series #${rawId}`,
              imdbId: resolvedImdbId,
              subjectId,
              totalSeasons: nonEmpty.length,
              totalEpisodes,
              source: "tmdb",
              seasons: nonEmpty,
            };
            seriesCache.set(cacheKey, {
              expiresAt: now + SERIES_CACHE_TTL_MS,
              payload,
            });
            return payload;
          }
        }
      }
    }
  } else if (resolvedImdbId) {
    const cineMeta = await fetchCinemetaTitleDetail("tv", resolvedImdbId).catch(
      () => null
    );
    if (cineMeta) {
      resolvedTitle = resolvedTitle || cineMeta.title;
      resolvedYear = resolvedYear || cineMeta.year;
    }
  }

  // 3. Query Cinemeta complete episode catalog (works for IMDb IDs, TMDB titles, and MovieBox titles!)
  const cinemetaResult = resolvedImdbId
    ? await fetchCinemetaSeriesByImdb(resolvedImdbId)
    : resolvedTitle
      ? await resolveCinemetaSeriesByTitle(resolvedTitle, resolvedYear)
      : null;

  if (cinemetaResult && cinemetaResult.episodes.length > 0) {
    const seasons = groupEpisodesIntoSeasons(cinemetaResult.episodes);
    const totalEpisodes = seasons.reduce((acc, s) => acc + s.episodes.length, 0);
    const payload: CompleteSeriesPayload = {
      title: resolvedTitle || cinemetaResult.title || "Series",
      imdbId: cinemetaResult.imdbId,
      subjectId,
      totalSeasons: seasons.length,
      totalEpisodes,
      source: "cinemeta",
      seasons,
    };
    seriesCache.set(cacheKey, {
      expiresAt: now + SERIES_CACHE_TTL_MS,
      payload,
    });
    return payload;
  }

  // 4. MovieBox native season/episode synthesis fallback when Cinemeta lacks an obscure title
  if (mbSeNum > 0 || mbTotalEpisode > 0) {
    const seasons = synthesizeMovieboxSeasons(mbSeNum || 1, mbTotalEpisode || 10);
    const totalEpisodes = seasons.reduce((acc, s) => acc + s.episodes.length, 0);
    const payload: CompleteSeriesPayload = {
      title: resolvedTitle || "Series",
      imdbId: resolvedImdbId,
      subjectId,
      totalSeasons: seasons.length,
      totalEpisodes,
      source: "moviebox",
      seasons,
    };
    seriesCache.set(cacheKey, {
      expiresAt: now + SERIES_CACHE_TTL_MS,
      payload,
    });
    return payload;
  }

  // 5. Offline Seed fallback
  if (/^\d{1,12}$/.test(rawId)) {
    const tmdbId = Number(rawId);
    const seed = SEED_CATALOG.find((s) => s.id === tmdbId && s.type === "tv");
    if (seed?.seasons?.length) {
      const seasons: SeriesSeasonInfo[] = seed.seasons.map((s) => {
        const eps = seed.episodesBySeason?.[s.seasonNumber] ?? [];
        return {
          seasonNumber: s.seasonNumber,
          name: s.name,
          episodeCount: eps.length,
          episodes: eps.map((e) => ({
            season: s.seasonNumber,
            episode: e.episodeNumber,
            name: e.name,
            overview: e.overview,
            airDate: e.airDate,
            runtime: e.runtime,
          })),
        };
      });
      const totalEpisodes = seasons.reduce((acc, s) => acc + s.episodes.length, 0);
      return {
        title: seed.title,
        imdbId: seed.imdbId,
        subjectId: null,
        totalSeasons: seasons.length,
        totalEpisodes,
        source: "seed",
        seasons,
      };
    }
  }

  const defaultSeasons = synthesizeMovieboxSeasons(1, 8);
  return {
    title: resolvedTitle || "Series",
    imdbId: resolvedImdbId,
    subjectId,
    totalSeasons: defaultSeasons.length,
    totalEpisodes: defaultSeasons[0].episodes.length,
    source: "seed",
    seasons: defaultSeasons,
  };
}
