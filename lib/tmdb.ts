import { and, eq } from "drizzle-orm";
import { buildSearchVector, getDb, getSqlite } from "./db";
import { titles } from "./schema";
import {
  SEED_CATALOG,
  type NormalizedCastMember,
  type NormalizedEpisode,
  type NormalizedGenre,
  type NormalizedSeason,
  type NormalizedTitle,
  type NormalizedVideo,
} from "./seed-catalog";
import { HOME_GENRES, formatYear } from "./format";
import { isAiCoversEnabled } from "./images";
import { searchLocalCatalog } from "./search";
import { fetchAndSaveHydratedTitle } from "./hydrate";
import {
  cinemetaItemToNormalizedTitle,
  fetchCinemetaCatalog,
  fetchCinemetaTitleDetail,
} from "./cinemeta";
import { fetchBraflixMeta } from "./file-resolver";

import {
  CHRISTMAS_MOVIES,
  findChristmasMovie,
  pickRotatingChristmasPicks,
  type ChristmasMovieEntry,
} from "./christmas";
import { getNollywoodFeaturedTitles } from "./nollywood";

const TMDB_BASE = "https://api.themoviedb.org/3";

export interface HomeCatalogData {
  billboard: NormalizedTitle[];
  trending: NormalizedTitle[];
  newReleases: NormalizedTitle[];
  topTen: NormalizedTitle[];
  christmas: ChristmasMovieEntry[];
  genreRows: Array<{ slug: string; name: string; items: NormalizedTitle[] }>;
}

export const HOME_CACHE_TTL_MS = 3 * 60 * 1000;
const TITLE_DETAIL_CACHE_TTL_MS = 15 * 60 * 1000;
const SEASON_EPS_CACHE_TTL_MS = 30 * 60 * 1000;
const GENRE_CACHE_TTL_MS = 3 * 60 * 1000;

let homeCatalogCache: { expiresAt: number; data: HomeCatalogData } | null = null;
let homeCatalogInflight: Promise<HomeCatalogData> | null = null;

const titleDetailCache = new Map<
  string,
  { expiresAt: number; data: NormalizedTitleDetail | null }
>();
const titleDetailInflight = new Map<
  string,
  Promise<NormalizedTitleDetail | null>
>();

const seasonEpisodesCache = new Map<
  string,
  { expiresAt: number; data: NormalizedEpisode[] }
>();
const seasonEpisodesInflight = new Map<
  string,
  Promise<NormalizedEpisode[]>
>();

const recentNormalizedTitlesMap = new Map<string, NormalizedTitle>();
const MAX_RECENT_TITLES_MEMORY = 600;

function rememberNormalizedTitles(items: NormalizedTitle[]): void {
  for (const item of items) {
    if (!item || !item.id || !item.title) continue;
    const key = `${item.type}:${item.id}`;
    if (recentNormalizedTitlesMap.has(key)) {
      recentNormalizedTitlesMap.delete(key);
    }
    recentNormalizedTitlesMap.set(key, item);
  }
  while (recentNormalizedTitlesMap.size > MAX_RECENT_TITLES_MEMORY) {
    const oldestKey = recentNormalizedTitlesMap.keys().next().value;
    if (!oldestKey) break;
    recentNormalizedTitlesMap.delete(oldestKey);
  }
}

function findInMemoryCatalogTitle(
  type: "movie" | "tv",
  tmdbId: number
): NormalizedTitle | null {
  const key = `${type}:${tmdbId}`;
  const direct = recentNormalizedTitlesMap.get(key);
  if (direct) return direct;

  if (homeCatalogCache?.data) {
    const pools: NormalizedTitle[][] = [
      homeCatalogCache.data.billboard,
      homeCatalogCache.data.trending,
      homeCatalogCache.data.newReleases,
      homeCatalogCache.data.topTen,
      ...homeCatalogCache.data.genreRows.map((g) => g.items),
    ];
    for (const pool of pools) {
      const hit = pool.find((x) => x.id === tmdbId && x.type === type);
      if (hit) return hit;
    }
  }

  for (const entry of genreTitlesCache.values()) {
    const hit = entry.data.find((x) => x.id === tmdbId && x.type === type);
    if (hit) return hit;
  }

  return null;
}

function scheduleBackgroundTask(promise: Promise<unknown>): void {
  const safeTask = promise.catch(() => {});
  void import("@opennextjs/cloudflare")
    .then((mod) => {
      try {
        const cf = mod.getCloudflareContext?.();
        if (cf?.ctx && typeof cf.ctx.waitUntil === "function") {
          cf.ctx.waitUntil(safeTask);
        }
      } catch {
        // Not inside Cloudflare Workers request context
      }
    })
    .catch(() => {});
}

const genreTitlesCache = new Map<
  string,
  { expiresAt: number; data: NormalizedTitle[] }
>();
const genreTitlesInflight = new Map<string, Promise<NormalizedTitle[]>>();

export interface NormalizedTitleDetail extends NormalizedTitle {
  cast: NormalizedCastMember[];
  similar: NormalizedTitle[];
  videos: NormalizedVideo[];
  seasons: NormalizedSeason[];
  initialEpisodes: NormalizedEpisode[];
  statusLabel?: string;
}

interface RawTmdbItem {
  id: number;
  media_type?: string;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  popularity?: number;
  overview?: string;
  backdrop_path?: string | null;
  poster_path?: string | null;
  genre_ids?: number[];
  genres?: NormalizedGenre[];
  runtime?: number | null;
  episode_run_time?: number[];
  status?: string;
  production_companies?: Array<{ name?: string }>;
  networks?: Array<{ name?: string }>;
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
  number_of_seasons?: number;
  seasons?: Array<{
    season_number: number;
    name: string;
    episode_count: number;
  }>;
  credits?: {
    cast?: Array<{
      id: number;
      name: string;
      character?: string;
      profile_path?: string | null;
    }>;
  };
  similar?: {
    results?: RawTmdbItem[];
  };
  videos?: {
    results?: Array<{
      id: string;
      key: string;
      name: string;
      site: string;
      type: string;
    }>;
  };
}

const GENRE_ID_NAME_MAP: ReadonlyMap<number, string> = new Map([
  [28, "Action"],
  [12, "Adventure"],
  [16, "Animation"],
  [35, "Comedy"],
  [80, "Crime"],
  [99, "Documentary"],
  [18, "Drama"],
  [10751, "Family"],
  [14, "Fantasy"],
  [36, "History"],
  [27, "Horror"],
  [10402, "Music"],
  [9648, "Mystery"],
  [10749, "Romance"],
  [878, "Sci-Fi"],
  [53, "Thriller"],
  [10752, "War"],
  [37, "Western"],
  [10759, "Action & Adventure"],
  [10765, "Sci-Fi & Fantasy"],
]);

export function hasLiveTmdbKey(): boolean {
  const key = process.env.TMDB_API_KEY?.trim();
  return Boolean(key && key.length > 5);
}

export function toRelativeTmdbPath(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/demo/")) return trimmed;
  const tmdbMatch = trimmed.match(/^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+(\/.*)$/i);
  if (tmdbMatch) return tmdbMatch[1];
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function rotateAndMixList<T>(items: T[], seed: number, limit: number): T[] {
  if (!Array.isArray(items) || items.length === 0 || limit <= 0) return [];
  if (items.length <= 1) return items.slice(0, limit);

  let state = (Math.floor(seed) >>> 0) || 1;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Shuffle within top & secondary pools so fresh titles rotate prominently on refresh
  const pool = items.slice(0, Math.max(limit * 2, 24));
  const tierSplit = Math.min(pool.length, Math.max(6, Math.ceil(limit * 0.6)));
  const topTier = pool.slice(0, tierSplit);
  const restTier = pool.slice(tierSplit);

  for (const arr of [topTier, restTier]) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(nextRand() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
  }

  return [...topTier, ...restTier].slice(0, limit);
}

function dedupeTitles(items: NormalizedTitle[]): NormalizedTitle[] {
  const seen = new Set<string>();
  const out: NormalizedTitle[] = [];
  for (const item of items) {
    if (!item || !item.id || !item.title) continue;
    const key = `${item.type}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

const CINEMETA_GENRE_MAP: Record<string, string> = {
  action: "Action",
  comedy: "Comedy",
  "sci-fi": "Sci-Fi",
  horror: "Horror",
  drama: "Drama",
  animation: "Animation",
};

function inferCategory(
  type: "movie" | "tv",
  genres: NormalizedGenre[]
): string {
  const lower = genres.map((g) => g.name.toLowerCase());
  if (lower.some((n) => n.includes("animation"))) return "animation";
  if (lower.some((n) => n.includes("sci-fi") || n.includes("science fiction"))) {
    return "sci-fi";
  }
  if (lower.some((n) => n.includes("horror"))) return "horror";
  if (lower.some((n) => n.includes("action"))) return "action";
  if (lower.some((n) => n.includes("comedy"))) return "comedy";
  if (lower.some((n) => n.includes("drama"))) return "drama";
  return type;
}

export function normalizeTmdbItem(
  raw: RawTmdbItem,
  fallbackType?: "movie" | "tv"
): NormalizedTitle {
  const inferredType: "movie" | "tv" =
    raw.media_type === "tv" || raw.media_type === "movie"
      ? raw.media_type
      : fallbackType ?? (raw.name && !raw.title ? "tv" : "movie");

  const genres: NormalizedGenre[] = Array.isArray(raw.genres)
    ? raw.genres.map((g) => ({ id: g.id, name: g.name }))
    : Array.isArray(raw.genre_ids)
      ? raw.genre_ids
          .map((id) => ({
            id,
            name: GENRE_ID_NAME_MAP.get(id) ?? "Feature",
          }))
          .slice(0, 4)
      : [];

  const runtime =
    typeof raw.runtime === "number"
      ? raw.runtime
      : Array.isArray(raw.episode_run_time) && raw.episode_run_time.length > 0
        ? raw.episode_run_time[0]
        : null;

  const studio =
    raw.production_companies?.[0]?.name ||
    raw.networks?.[0]?.name ||
    undefined;

  const releaseDate = raw.release_date || raw.first_air_date || "";
  const title = (raw.title || raw.name || "Untitled").trim();
  const originalTitle = (
    raw.original_title ||
    raw.original_name ||
    title
  ).trim();

  return {
    id: raw.id,
    imdbId: raw.external_ids?.imdb_id ?? raw.imdb_id ?? null,
    type: inferredType,
    title,
    originalTitle,
    year: formatYear(releaseDate),
    rating: Number((raw.vote_average ?? 0).toFixed(1)),
    popularity: typeof raw.popularity === "number" ? raw.popularity : 0,
    category: inferCategory(inferredType, genres),
    overview: (raw.overview ?? "").trim(),
    backdrop: toRelativeTmdbPath(raw.backdrop_path),
    poster: toRelativeTmdbPath(raw.poster_path),
    genres,
    runtime,
    status: raw.status,
    studio,
    releaseDate,
    numberOfSeasons: raw.number_of_seasons,
  };
}

async function lookupOmdbImdbId(
  title: string,
  year: string,
  type: "movie" | "tv"
): Promise<string | null> {
  const omdbKey = process.env.OMDB_API_KEY?.trim();
  if (!omdbKey) return null;
  try {
    const url = new URL("https://www.omdbapi.com/");
    url.searchParams.set("apikey", omdbKey);
    url.searchParams.set("t", title);
    if (year) url.searchParams.set("y", year);
    url.searchParams.set("type", type === "tv" ? "series" : "movie");
    const res = await fetch(url.toString(), {
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { imdbID?: string };
    return data.imdbID && /^tt\d{5,10}$/.test(data.imdbID)
      ? data.imdbID
      : null;
  } catch {
    return null;
  }
}

export async function upsertCachedTitlesBatch(
  items: NormalizedTitle[],
  options: { markHydrated?: boolean } = {}
): Promise<void> {
  const unique = dedupeTitles(items);
  if (unique.length === 0) return;
  rememberNormalizedTitles(unique);

  try {
    const sqlite = await getSqlite();
    const now = Date.now();
    const upsertSql = `INSERT INTO titles (
        tmdb_id, type, title, original_title, year, popularity,
        runtime, rating, overview, backdrop_path, poster_path,
        imdb_id, genres, hydrated_at, category, status, search_vector, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
      ON CONFLICT(tmdb_id, type) DO UPDATE SET
        title = excluded.title,
        original_title = excluded.original_title,
        year = COALESCE(excluded.year, titles.year),
        popularity = COALESCE(excluded.popularity, titles.popularity),
        runtime = COALESCE(excluded.runtime, titles.runtime),
        rating = COALESCE(excluded.rating, titles.rating),
        overview = CASE WHEN excluded.overview != '' THEN excluded.overview ELSE titles.overview END,
        backdrop_path = COALESCE(excluded.backdrop_path, titles.backdrop_path),
        poster_path = COALESCE(excluded.poster_path, titles.poster_path),
        imdb_id = COALESCE(excluded.imdb_id, titles.imdb_id),
        genres = CASE WHEN excluded.genres != '[]' THEN excluded.genres ELSE titles.genres END,
        hydrated_at = COALESCE(excluded.hydrated_at, titles.hydrated_at),
        category = excluded.category,
        status = 'active',
        search_vector = excluded.search_vector,
        updated_at = excluded.updated_at`;

    const statements = unique.map((item) => {
      const category = item.category || inferCategory(item.type, item.genres);
      const originalTitle = (item.originalTitle || item.title).trim();
      const searchVector = buildSearchVector(item.title, originalTitle, category);
      const posterPath = toRelativeTmdbPath(item.poster);
      const backdropPath = toRelativeTmdbPath(item.backdrop);
      const hydratedAt = options.markHydrated ? now : item.hydratedAt ?? null;
      return {
        sql: upsertSql,
        params: [
          item.id,
          item.type,
          item.title,
          originalTitle,
          item.year || null,
          item.popularity ?? 0,
          item.runtime ?? null,
          item.rating ?? null,
          item.overview || "",
          backdropPath?.startsWith("/demo/") ? null : backdropPath,
          posterPath?.startsWith("/demo/") ? null : posterPath,
          item.imdbId ?? null,
          JSON.stringify(item.genres ?? []),
          hydratedAt,
          category,
          searchVector,
          now,
        ],
      };
    });

    for (let i = 0; i < statements.length; i += 40) {
      await sqlite.batch(statements.slice(i, i + 40));
    }
  } catch {
    // Non-fatal batch cache write error
  }
}

export async function upsertCachedTitle(
  item: NormalizedTitle,
  options: { markHydrated?: boolean } = {}
): Promise<void> {
  rememberNormalizedTitles([item]);
  try {
    const db = await getDb();
    const now = Date.now();
    const category = item.category || inferCategory(item.type, item.genres);
    const originalTitle = (item.originalTitle || item.title).trim();
    const searchVector = buildSearchVector(item.title, originalTitle, category);
    const posterPath = toRelativeTmdbPath(item.poster);
    const backdropPath = toRelativeTmdbPath(item.backdrop);
    const hydratedAt = options.markHydrated ? now : item.hydratedAt ?? null;

    await db
      .insert(titles)
      .values({
        tmdbId: item.id,
        type: item.type,
        title: item.title,
        originalTitle,
        year: item.year || null,
        popularity: item.popularity ?? 0,
        runtime: item.runtime ?? null,
        rating: item.rating ?? null,
        overview: item.overview || "",
        backdropPath: backdropPath?.startsWith("/demo/") ? null : backdropPath,
        posterPath: posterPath?.startsWith("/demo/") ? null : posterPath,
        imdbId: item.imdbId,
        genres: JSON.stringify(item.genres ?? []),
        hydratedAt,
        category,
        status: "active",
        searchVector,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [titles.tmdbId, titles.type],
        set: {
          title: item.title,
          originalTitle,
          year: item.year || null,
          popularity: item.popularity ?? undefined,
          runtime: item.runtime ?? null,
          rating: item.rating ?? null,
          overview: item.overview || "",
          backdropPath: backdropPath?.startsWith("/demo/") ? undefined : backdropPath,
          posterPath: posterPath?.startsWith("/demo/") ? undefined : posterPath,
          imdbId: item.imdbId ?? undefined,
          genres: JSON.stringify(item.genres ?? []),
          hydratedAt: hydratedAt ?? undefined,
          category,
          status: "active",
          searchVector,
          updatedAt: now,
        },
      })
      .run();
  } catch {
    // Non-fatal cache write error
  }
}

export async function getCachedTitle(
  tmdbId: number,
  type: "movie" | "tv"
): Promise<NormalizedTitle | null> {
  try {
    const db = await getDb();
    const row = await db
      .select()
      .from(titles)
      .where(and(eq(titles.tmdbId, tmdbId), eq(titles.type, type)))
      .get();
    if (!row) return null;
    let parsedGenres: NormalizedGenre[] = [];
    try {
      const g = JSON.parse(row.genres);
      if (Array.isArray(g)) parsedGenres = g as NormalizedGenre[];
    } catch {
      parsedGenres = [];
    }
    return {
      id: row.tmdbId,
      imdbId: row.imdbId,
      type: row.type,
      title: row.title,
      originalTitle: row.originalTitle,
      year: row.year ?? "",
      rating: row.rating ?? 0,
      popularity: row.popularity,
      category: row.category,
      overview: row.overview,
      backdrop: row.backdropPath,
      poster: row.posterPath,
      genres: parsedGenres,
      runtime: row.runtime,
      hydratedAt: row.hydratedAt,
    };
  } catch {
    return null;
  }
}

export async function getCachedPlayableTitleKeys(): Promise<Set<string>> {
  try {
    const sqlite = await getSqlite();
    const now = Date.now();
    const rows = await sqlite.all<{ type: "movie" | "tv"; tmdbId: number }>(
      `SELECT DISTINCT type, tmdb_id as tmdbId
       FROM source_cache
       WHERE has_sources = 1 AND expires_at > ?`,
      now
    );
    return new Set(rows.map((r) => `${r.type}:${r.tmdbId}`));
  } catch {
    return new Set();
  }
}

export async function fetchRawTmdb(
  tmdbPath: string,
  searchParams: Record<string, string> = {},
  revalidate: number = 3600
): Promise<unknown> {
  const apiKey = process.env.TMDB_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("TMDB_API_KEY is not configured");
  }

  const url = new URL(`${TMDB_BASE}/${tmdbPath}`);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("include_adult", "false");

  for (const [key, value] of Object.entries(searchParams)) {
    if (key === "api_key") continue;
    if (value !== undefined && value !== "") {
      url.searchParams.set(key, value);
    }
  }

  const res = await fetch(url.toString(), {
    next: { revalidate },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`TMDB request failed with status ${res.status}`);
  }

  return res.json();
}

export function normalizeProxyPayload(
  tmdbPath: string,
  payload: unknown
): unknown {
  const data = payload as Record<string, unknown>;

  if (Array.isArray(data.results)) {
    const fallbackType =
      tmdbPath.startsWith("tv/") || tmdbPath.includes("/tv")
        ? "tv"
        : tmdbPath.startsWith("movie/") || tmdbPath.includes("/movie")
          ? "movie"
          : undefined;

    const results = (data.results as RawTmdbItem[])
      .filter((item) => item && item.media_type !== "person")
      .map((item) => normalizeTmdbItem(item, fallbackType));

    return {
      page: typeof data.page === "number" ? data.page : 1,
      totalPages: typeof data.total_pages === "number" ? data.total_pages : 1,
      results,
    };
  }

  if (Array.isArray(data.cast)) {
    return {
      cast: (
        data.cast as Array<{
          id: number;
          name: string;
          character?: string;
          profile_path?: string | null;
        }>
      )
        .slice(0, 16)
        .map((person) => ({
          id: person.id,
          name: person.name,
          character: person.character ?? "",
          profilePath: person.profile_path ?? null,
        })),
    };
  }

  if (Array.isArray(data.genres)) {
    return {
      genres: (data.genres as NormalizedGenre[]).map((g) => ({
        id: g.id,
        name: g.name,
      })),
    };
  }

  if (tmdbPath.endsWith("/videos") && Array.isArray(data.results)) {
    return {
      videos: data.results,
    };
  }

  if (typeof data.id === "number") {
    const fallbackType = tmdbPath.startsWith("tv/") ? "tv" : "movie";
    return normalizeTmdbItem(data as unknown as RawTmdbItem, fallbackType);
  }

  return data;
}

function stripSeedToNormalized(entry: (typeof SEED_CATALOG)[number]): NormalizedTitle {
  const useAi = isAiCoversEnabled();
  return {
    id: entry.id,
    imdbId: entry.imdbId,
    type: entry.type,
    title: entry.title,
    originalTitle: entry.originalTitle || entry.title,
    year: entry.year,
    rating: entry.rating,
    popularity: entry.popularity ?? 100,
    category: entry.category || entry.genres[0]?.name.toLowerCase() || entry.type,
    overview: entry.overview,
    backdrop: useAi && entry.aiCover ? entry.aiCover : entry.backdrop,
    poster: useAi && entry.aiCover ? entry.aiCover : entry.poster,
    genres: entry.genres,
    runtime: entry.runtime,
    status: entry.status,
    studio: entry.studio,
    releaseDate: entry.releaseDate,
    numberOfSeasons: entry.numberOfSeasons,
  };
}

function getSeedFallbackForPath(
  tmdbPath: string,
  searchParams: Record<string, string>
): unknown {
  if (tmdbPath.startsWith("trending/")) {
    const media = tmdbPath.split("/")[1];
    const filtered = SEED_CATALOG.filter((item) =>
      media === "tv" ? item.type === "tv" : item.type === "movie"
    );
    return {
      page: 1,
      totalPages: 1,
      results: (filtered.length > 0 ? filtered : SEED_CATALOG).map(
        stripSeedToNormalized
      ),
    };
  }

  if (tmdbPath === "movie/now_playing" || tmdbPath === "movie/popular") {
    return {
      page: 1,
      totalPages: 1,
      results: SEED_CATALOG.filter((t) => t.type === "movie").map(
        stripSeedToNormalized
      ),
    };
  }

  if (tmdbPath === "tv/popular" || tmdbPath === "tv/top_rated") {
    return {
      page: 1,
      totalPages: 1,
      results: SEED_CATALOG.filter((t) => t.type === "tv").map(
        stripSeedToNormalized
      ),
    };
  }

  if (tmdbPath.startsWith("discover/")) {
    const isTv = tmdbPath.endsWith("/tv");
    const genreParam = Number(searchParams.with_genres || 0);
    const items = SEED_CATALOG.filter((item) => {
      if (isTv && item.type !== "tv") return false;
      if (!isTv && item.type !== "movie") return false;
      if (genreParam > 0) {
        return item.genres.some((g) => g.id === genreParam);
      }
      return true;
    });
    return {
      page: 1,
      totalPages: 1,
      results: items.map(stripSeedToNormalized),
    };
  }

  if (tmdbPath.startsWith("genre/")) {
    return {
      genres: HOME_GENRES.map((g) => ({ id: g.movieGenreId, name: g.name })),
    };
  }

  const detailMatch = tmdbPath.match(
    /^(movie|tv)\/(\d+)(?:\/(credits|similar|videos))?$/
  );
  if (detailMatch) {
    const [, type, idStr, sub] = detailMatch;
    const id = Number(idStr);
    const found =
      SEED_CATALOG.find((item) => item.id === id && item.type === type) ??
      SEED_CATALOG.find((item) => item.id === id);

    if (!found) {
      if (sub === "credits") return { cast: [] };
      if (sub === "similar") return { page: 1, totalPages: 1, results: [] };
      if (sub === "videos") return { results: [] };
      return null;
    }

    if (sub === "credits") {
      return { cast: found.cast };
    }
    if (sub === "similar") {
      const similar = found.similarIds
        .map((sid) => SEED_CATALOG.find((x) => x.id === sid))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .map(stripSeedToNormalized);
      return { page: 1, totalPages: 1, results: similar };
    }
    if (sub === "videos") {
      return { results: [] };
    }
    return stripSeedToNormalized(found);
  }

  return { page: 1, totalPages: 1, results: [] };
}

export async function proxyTmdbPath(
  tmdbPath: string,
  searchParams: Record<string, string>,
  revalidate: number
): Promise<unknown> {
  // Never query TMDB for search — strictly local SQLite FTS5 trigram
  if (tmdbPath.startsWith("search/")) {
    const local = await searchLocalCatalog({
      query: searchParams.query ?? searchParams.q ?? "",
      category: searchParams.category,
      limit: Number(searchParams.limit || 40),
      offset: Number(searchParams.offset || 0),
    });
    return {
      page: 1,
      totalPages: 1,
      results: local.results,
      fallbackTrending: local.fallbackTrending,
    };
  }

  if (!hasLiveTmdbKey()) {
    if (tmdbPath === "tv/popular" || tmdbPath === "tv/top_rated") {
      const [tvTop, tvYear] = await Promise.all([
        fetchCinemetaCatalog({ type: "series", catalog: "top" }),
        fetchCinemetaCatalog({ type: "series", catalog: "year" }),
      ]);
      const combined = dedupeTitles(
        [...tvYear, ...tvTop]
          .filter((m) => m.poster || m.background)
          .map(cinemetaItemToNormalizedTitle)
      );
      if (combined.length > 0) {
        rememberNormalizedTitles(combined);
        scheduleBackgroundTask(
          upsertCachedTitlesBatch(combined.slice(0, 30), { markHydrated: true })
        );
        const seed = searchParams.refresh
          ? (Date.now() ^ Math.floor(Math.random() * 1_000_000)) >>> 0
          : Math.floor(Date.now() / HOME_CACHE_TTL_MS);
        return {
          page: 1,
          totalPages: 1,
          results: rotateAndMixList(combined, seed, 24),
        };
      }
    }
    return getSeedFallbackForPath(tmdbPath, searchParams);
  }

  const raw = await fetchRawTmdb(tmdbPath, searchParams, revalidate);
  return normalizeProxyPayload(tmdbPath, raw);
}

async function getLocalCatalogRows(options: {
  type?: "movie" | "tv";
  category?: string;
  limit?: number;
}): Promise<NormalizedTitle[]> {
  try {
    const sqlite = await getSqlite();
    const limit = options.limit ?? 20;
    const clauses = ["status = 'active'"];
    const params: Array<string | number> = [];

    if (options.type) {
      clauses.push("type = ?");
      params.push(options.type);
    }
    if (options.category) {
      clauses.push("LOWER(category) = ?");
      params.push(options.category.toLowerCase());
    }
    params.push(limit);

    const rows = await sqlite.all<{
      id: number;
      type: "movie" | "tv";
      title: string;
      originalTitle: string;
      year: string | null;
      popularity: number;
      rating: number | null;
      overview: string;
      backdrop: string | null;
      poster: string | null;
      imdbId: string | null;
      genres: string;
      runtime: number | null;
      category: string;
      hydratedAt: number | null;
    }>(
      `SELECT tmdb_id as id, type, title, original_title as originalTitle,
              year, popularity, rating, overview, backdrop_path as backdrop,
              poster_path as poster, imdb_id as imdbId, genres, runtime,
              category, hydrated_at as hydratedAt
       FROM titles
       WHERE ${clauses.join(" AND ")}
       ORDER BY popularity DESC
       LIMIT ?`,
      ...params
    );

    const useAi = isAiCoversEnabled();
    return rows.map((r) => {
      const seedMatch = useAi
        ? SEED_CATALOG.find((s) => s.id === r.id && s.type === r.type)
        : undefined;
      let parsedGenres: NormalizedGenre[] = [];
      try {
        const parsed = JSON.parse(r.genres);
        if (Array.isArray(parsed)) parsedGenres = parsed as NormalizedGenre[];
      } catch {
        parsedGenres = [];
      }
      return {
        id: r.id,
        imdbId: r.imdbId,
        type: r.type,
        title: r.title,
        originalTitle: r.originalTitle,
        year: r.year ?? "",
        rating: r.rating ?? 0,
        popularity: r.popularity,
        category: r.category,
        overview: r.overview,
        backdrop: seedMatch?.aiCover ?? r.backdrop,
        poster: seedMatch?.aiCover ?? r.poster,
        genres: parsedGenres,
        runtime: r.runtime,
        hydratedAt: r.hydratedAt,
      };
    });
  } catch {
    return [];
  }
}

export async function getHomeCatalog(
  options: { forceRefresh?: boolean } = {}
): Promise<HomeCatalogData> {
  const now = Date.now();
  const forceRefresh = Boolean(options.forceRefresh);
  if (!forceRefresh && homeCatalogCache && homeCatalogCache.expiresAt > now) {
    return homeCatalogCache.data;
  }
  if (!forceRefresh && homeCatalogInflight) {
    return homeCatalogInflight;
  }

  const rotationSeed = forceRefresh
    ? (now ^ Math.floor(Math.random() * 1_000_000)) >>> 0
    : Math.floor(now / HOME_CACHE_TTL_MS);

  const run = async (): Promise<HomeCatalogData> => {
    if (!hasLiveTmdbKey()) {
      const [
        movieTopRaw,
        seriesTopRaw,
        movieYearRaw,
        seriesYearRaw,
        nollywoodRaw,
        ...genreCinemetaRaws
      ] = await Promise.all([
        fetchCinemetaCatalog({ type: "movie", catalog: "top" }),
        fetchCinemetaCatalog({ type: "series", catalog: "top" }),
        fetchCinemetaCatalog({ type: "movie", catalog: "year" }),
        fetchCinemetaCatalog({ type: "series", catalog: "year" }),
        getNollywoodFeaturedTitles(20, forceRefresh).catch(() => []),
        ...HOME_GENRES.map((genre) =>
          fetchCinemetaCatalog({
            type: "movie",
            catalog: "top",
            genre: CINEMETA_GENRE_MAP[genre.slug] ?? genre.name,
          })
        ),
      ]);

      const toList = (items: typeof movieTopRaw) =>
        dedupeTitles(
          items
            .filter((item) => Boolean(item.poster || item.background))
            .map(cinemetaItemToNormalizedTitle)
        );

      const liveMovieTop = toList(movieTopRaw);
      const liveSeriesTop = toList(seriesTopRaw);
      const liveMovieYear = toList(movieYearRaw);
      const liveSeriesYear = toList(seriesYearRaw);

      const trendingPool = dedupeTitles(
        interleaveArrays(liveMovieTop, liveSeriesTop)
      );
      const newReleasesPool = dedupeTitles(
        interleaveArrays(liveMovieYear, liveSeriesYear)
      ).sort((a, b) => Number(b.year || 0) - Number(a.year || 0));

      const seedFallbackTrending = SEED_CATALOG.filter((i) =>
        i.bucket.includes("trending")
      ).map(stripSeedToNormalized);
      const seedFallbackNew = SEED_CATALOG.filter((i) =>
        i.bucket.includes("now_playing")
      ).map(stripSeedToNormalized);
      const seedFallbackTopTen = SEED_CATALOG.filter((i) =>
        i.bucket.includes("top_ten")
      ).map(stripSeedToNormalized);

      const trending =
        trendingPool.length >= 6
          ? rotateAndMixList(trendingPool, rotationSeed + 11, 16)
          : seedFallbackTrending;

      const newReleases =
        newReleasesPool.length >= 6
          ? rotateAndMixList(newReleasesPool, rotationSeed + 23, 15)
          : seedFallbackNew;

      const topTenPool = dedupeTitles([...newReleasesPool, ...trendingPool]);
      const topTen =
        topTenPool.length >= 10
          ? rotateAndMixList(topTenPool, rotationSeed + 37, 10)
          : seedFallbackTopTen.slice(0, 10);

      const billboardPool = dedupeTitles([
        ...newReleases.filter((x) => x.backdrop && x.overview),
        ...trending.filter((x) => x.backdrop && x.overview),
        ...newReleases,
        ...trending,
      ]);
      const billboard =
        billboardPool.length >= 3
          ? rotateAndMixList(billboardPool, rotationSeed + 53, 3)
          : [SEED_CATALOG[0], SEED_CATALOG[2], SEED_CATALOG[3]].map(
              stripSeedToNormalized
            );

      const baseGenreRows = await Promise.all(
        HOME_GENRES.map(async (genre, idx) => {
          const liveGenre = toList(genreCinemetaRaws[idx] ?? []);
          if (liveGenre.length >= 4) {
            return {
              slug: genre.slug,
              name: genre.name,
              items: rotateAndMixList(liveGenre, rotationSeed + 71 + idx * 7, 15),
            };
          }
          const seedMatches = SEED_CATALOG.filter((item) =>
            item.bucket.includes(genre.slug as (typeof item.bucket)[number])
          ).map(stripSeedToNormalized);
          return {
            slug: genre.slug,
            name: genre.name,
            items:
              seedMatches.length > 0
                ? seedMatches
                : await getLocalCatalogRows({ category: genre.slug, limit: 15 }),
          };
        })
      );

      const nollywoodRow = {
        slug: "nollywood",
        name: "Nollywood Movies",
        items: rotateAndMixList(nollywoodRaw, rotationSeed + 97, 16),
      };
      const genreRows =
        nollywoodRow.items.length > 0
          ? [nollywoodRow, ...baseGenreRows]
          : baseGenreRows;

      const christmas = pickRotatingChristmasPicks(
        CHRISTMAS_MOVIES,
        rotationSeed + 89,
        CHRISTMAS_MOVIES.length
      );

      const itemsToPersist = dedupeTitles([
        ...billboard,
        ...trending,
        ...newReleases,
        ...topTen,
        ...christmas,
        ...baseGenreRows.flatMap((g) => g.items.slice(0, 8)),
      ]);
      if (itemsToPersist.length > 0) {
        rememberNormalizedTitles(itemsToPersist);
        scheduleBackgroundTask(
          upsertCachedTitlesBatch(itemsToPersist, { markHydrated: true })
        );
      }

      const data: HomeCatalogData = {
        billboard,
        trending,
        newReleases,
        topTen,
        christmas,
        genreRows,
      };
      homeCatalogCache = { expiresAt: Date.now() + HOME_CACHE_TTL_MS, data };
      return data;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const discoverPage = String((rotationSeed % 2) + 1);

    const [
      trendMoviesRaw,
      trendTvRaw,
      nowPlayingRaw,
      latestMoviesRaw,
      nollywoodTmdbRaw,
      ...genreRaws
    ] = await Promise.all([
      fetchRawTmdb("trending/movie/day", { page: discoverPage }, 300) as Promise<{
        results: RawTmdbItem[];
      }>,
      fetchRawTmdb("trending/tv/day", { page: discoverPage }, 300) as Promise<{
        results: RawTmdbItem[];
      }>,
      fetchRawTmdb("movie/now_playing", {}, 300) as Promise<{
        results: RawTmdbItem[];
      }>,
      fetchRawTmdb(
        "discover/movie",
        {
          sort_by: "primary_release_date.desc",
          "primary_release_date.lte": todayStr,
          "vote_count.gte": "15",
        },
        300
      ).catch(() => ({ results: [] })) as Promise<{ results: RawTmdbItem[] }>,
      getNollywoodFeaturedTitles(20, forceRefresh).catch(() => []),
      ...HOME_GENRES.map(
        (genre) =>
          fetchRawTmdb(
            "discover/movie",
            {
              with_genres: String(genre.movieGenreId),
              sort_by: "popularity.desc",
              page: discoverPage,
            },
            300
          ) as Promise<{ results: RawTmdbItem[] }>
      ),
    ]);

    const trendMovies = (trendMoviesRaw.results ?? []).map((item) =>
      normalizeTmdbItem(item, "movie")
    );
    const trendTv = (trendTvRaw.results ?? []).map((item) =>
      normalizeTmdbItem(item, "tv")
    );
    const trending = rotateAndMixList(
      dedupeTitles(interleaveArrays(trendMovies, trendTv)),
      rotationSeed + 11,
      16
    );
    const newReleasesPool = dedupeTitles([
      ...(latestMoviesRaw.results ?? []).map((item) =>
        normalizeTmdbItem(item, "movie")
      ),
      ...(nowPlayingRaw.results ?? []).map((item) =>
        normalizeTmdbItem(item, "movie")
      ),
    ]);
    const newReleases = rotateAndMixList(newReleasesPool, rotationSeed + 23, 15);
    const topTen = rotateAndMixList(trending, rotationSeed + 37, 10);

    const billboardBase = trending.slice(0, 3);
    const billboard = await Promise.all(
      billboardBase.map(async (item) => {
        const detail = await getTitleDetail(item.type, item.id).catch(() => null);
        return detail ?? item;
      })
    );

    const baseTmdbGenreRows = HOME_GENRES.map((genre, idx) => ({
      slug: genre.slug,
      name: genre.name,
      items: rotateAndMixList(
        (genreRaws[idx]?.results ?? []).map((item) =>
          normalizeTmdbItem(item, "movie")
        ),
        rotationSeed + 71 + idx * 7,
        15
      ),
    }));
    const nollywoodTmdbRow = {
      slug: "nollywood",
      name: "Nollywood Movies",
      items: rotateAndMixList(nollywoodTmdbRaw, rotationSeed + 97, 16),
    };
    const genreRows =
      nollywoodTmdbRow.items.length > 0
        ? [nollywoodTmdbRow, ...baseTmdbGenreRows]
        : baseTmdbGenreRows;

    const christmas = pickRotatingChristmasPicks(
      CHRISTMAS_MOVIES,
      rotationSeed + 89,
      CHRISTMAS_MOVIES.length
    );

    // Batch SQLite/Turso cache writes via waitUntil so initial page render returns immediately
    const tmdbItemsToPersist = dedupeTitles([
      ...billboard,
      ...trending,
      ...newReleases,
      ...topTen,
      ...christmas,
      ...baseTmdbGenreRows.flatMap((g) => g.items.slice(0, 8)),
    ]);
    if (tmdbItemsToPersist.length > 0) {
      rememberNormalizedTitles(tmdbItemsToPersist);
      scheduleBackgroundTask(
        upsertCachedTitlesBatch(tmdbItemsToPersist, { markHydrated: true })
      );
    }

    const data: HomeCatalogData = {
      billboard,
      trending,
      newReleases,
      topTen,
      christmas,
      genreRows,
    };
    homeCatalogCache = { expiresAt: Date.now() + HOME_CACHE_TTL_MS, data };
    return data;
  };

  if (forceRefresh) {
    return run();
  }

  homeCatalogInflight = run().finally(() => {
    homeCatalogInflight = null;
  });
  return homeCatalogInflight;
}

function interleaveArrays<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

export async function getTitleDetail(
  type: "movie" | "tv",
  tmdbId: number
): Promise<NormalizedTitleDetail | null> {
  const cacheKey = `${type}:${tmdbId}`;
  const now = Date.now();
  const cachedMem = titleDetailCache.get(cacheKey);
  if (cachedMem && cachedMem.expiresAt > now) {
    return cachedMem.data;
  }

  const inflight = titleDetailInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<NormalizedTitleDetail | null> => {
    const cachedRow = await getCachedTitle(tmdbId, type);

    // On-demand hydration for catalog entries past 50k (or unhydrated rows)
    if (cachedRow && !cachedRow.hydratedAt && hasLiveTmdbKey()) {
      await fetchAndSaveHydratedTitle(type, tmdbId).catch(() => false);
    }

    if (!hasLiveTmdbKey()) {
      const seed = SEED_CATALOG.find(
        (item) => item.id === tmdbId && item.type === type
      );
      if (seed) {
        const base = stripSeedToNormalized(seed);
        const similar = seed.similarIds
          .map((id) => SEED_CATALOG.find((x) => x.id === id))
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .map(stripSeedToNormalized);
        const firstSeason = seed.seasons?.[0]?.seasonNumber ?? 1;
        const result: NormalizedTitleDetail = {
          ...base,
          cast: seed.cast,
          similar,
          videos: [],
          seasons: seed.seasons ?? [],
          initialEpisodes: seed.episodesBySeason?.[firstSeason] ?? [],
        };
        titleDetailCache.set(cacheKey, {
          expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
          data: result,
        });
        return result;
      }

      const xmasMatch = findChristmasMovie(type, tmdbId);
      if (xmasMatch) {
        const similarXmas = CHRISTMAS_MOVIES.filter((x) => x.id !== tmdbId).slice(0, 12);
        const result: NormalizedTitleDetail = {
          ...xmasMatch,
          cast: [],
          similar: similarXmas,
          videos: [],
          seasons: [],
          initialEpisodes: [],
        };
        void upsertCachedTitle(xmasMatch, { markHydrated: true }).catch(() => {});
        titleDetailCache.set(cacheKey, {
          expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
          data: result,
        });
        return result;
      }

      // Check Turso/SQLite cached row OR in-memory catalog cache (for cold/no-DB Workers)
      const resolveFromRow = async (
        row: NormalizedTitle
      ): Promise<NormalizedTitleDetail> => {
        if (
          row.imdbId &&
          (!row.overview || !row.backdrop || type === "tv")
        ) {
          const cineEnriched = await fetchCinemetaTitleDetail(
            type,
            row.imdbId
          ).catch(() => null);
          if (cineEnriched) {
            const similarRows = await getLocalCatalogRows({
              category: cineEnriched.category || row.category || type,
              limit: 8,
            }).catch(() => []);
            const merged: NormalizedTitleDetail = {
              ...cineEnriched,
              id: row.id,
              title: row.title || cineEnriched.title,
              year: row.year || cineEnriched.year,
              poster: cineEnriched.poster || row.poster,
              backdrop: cineEnriched.backdrop || row.backdrop,
              similar: similarRows.filter(
                (x) => !(x.id === row.id && x.type === row.type)
              ),
            };
            titleDetailCache.set(cacheKey, {
              expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
              data: merged,
            });
            return merged;
          }
        }

        const sameCategorySimilar = (
          await getLocalCatalogRows({
            category: row.category || type,
            limit: 8,
          }).catch(() => [])
        ).filter((x) => !(x.id === row.id && x.type === row.type));

        const result: NormalizedTitleDetail = {
          ...row,
          overview:
            row.overview ||
            "Indexed in the Reel catalog. Stream via available embeds or search verified download sources below.",
          cast: [],
          similar: sameCategorySimilar,
          videos: [],
          seasons: [],
          initialEpisodes: [],
        };
        titleDetailCache.set(cacheKey, {
          expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
          data: result,
        });
        return result;
      };

      const knownRow = cachedRow ?? findInMemoryCatalogTitle(type, tmdbId);
      if (knownRow) {
        return resolveFromRow(knownRow);
      }

      // Live Braflix/Cinemeta lookup when title is absent from SQLite/memory (e.g. cold serverless instance)
      const braflix = await fetchBraflixMeta(type, String(tmdbId)).catch(() => ({
        status: 500,
        media: null,
      }));
      if (braflix.media) {
        const cine = braflix.media.imdbId
          ? await fetchCinemetaTitleDetail(type, braflix.media.imdbId).catch(
              () => null
            )
          : null;

        const merged: NormalizedTitleDetail = cine
          ? {
              ...cine,
              id: braflix.media.tmdbId || tmdbId,
              imdbId: braflix.media.imdbId || cine.imdbId,
              title: braflix.media.title || cine.title,
              year: braflix.media.year || cine.year,
              poster: cine.poster || braflix.media.poster || null,
              backdrop: cine.backdrop || braflix.media.backdrop || null,
            }
          : {
              id: braflix.media.tmdbId || tmdbId,
              imdbId: braflix.media.imdbId || null,
              type: braflix.media.type === "tv" ? "tv" : type,
              title: braflix.media.title || `Title #${tmdbId}`,
              originalTitle: braflix.media.title || `Title #${tmdbId}`,
              year: braflix.media.year || "",
              rating: 0,
              popularity: 100,
              category: type,
              overview: "",
              backdrop: braflix.media.backdrop || null,
              poster: braflix.media.poster || null,
              genres: [],
              runtime: null,
              cast: [],
              similar: [],
              videos: [],
              seasons: [],
              initialEpisodes: [],
            };

        scheduleBackgroundTask(upsertCachedTitle(merged, { markHydrated: true }));
        titleDetailCache.set(cacheKey, {
          expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
          data: merged,
        });
        return merged;
      }

      // Forged IMDb numeric ID fallback (Cinemeta items without moviedb_id)
      if (tmdbId >= 10000) {
        const paddedImdb = `tt${String(tmdbId).padStart(7, "0")}`;
        const cineByForgedImdb = await fetchCinemetaTitleDetail(
          type,
          paddedImdb
        ).catch(() => null);
        if (cineByForgedImdb) {
          const result: NormalizedTitleDetail = {
            ...cineByForgedImdb,
            id: tmdbId,
          };
          titleDetailCache.set(cacheKey, {
            expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
            data: result,
          });
          return result;
        }
      }

      // Cold isolate fallback: warm home catalog once in case user tapped a home card right after isolate spin-up
      if (recentNormalizedTitlesMap.size === 0) {
        await getHomeCatalog().catch(() => null);
        const warmedRow = findInMemoryCatalogTitle(type, tmdbId);
        if (warmedRow) {
          return resolveFromRow(warmedRow);
        }
      }

      return null;
    }

    try {
      const raw = (await fetchRawTmdb(
        `${type}/${tmdbId}`,
        {
          append_to_response: "credits,similar,videos,external_ids",
        },
        86400
      )) as RawTmdbItem;

      const base = normalizeTmdbItem(raw, type);
      if (!base.imdbId) {
        base.imdbId = await lookupOmdbImdbId(base.title, base.year, type);
      }

      const cast: NormalizedCastMember[] = (raw.credits?.cast ?? [])
        .slice(0, 12)
        .map((member) => ({
          id: member.id,
          name: member.name,
          character: member.character ?? "",
          profilePath: member.profile_path ?? null,
        }));

      const similar: NormalizedTitle[] = (raw.similar?.results ?? [])
        .slice(0, 16)
        .map((item) => normalizeTmdbItem(item, type));

      const videos: NormalizedVideo[] = (raw.videos?.results ?? []).filter(
        (v) => v.site === "YouTube"
      );

      const seasons: NormalizedSeason[] = (raw.seasons ?? [])
        .filter((s) => s.season_number >= 1)
        .map((s) => ({
          seasonNumber: s.season_number,
          name: s.name || `Season ${s.season_number}`,
          episodeCount: s.episode_count ?? 0,
        }));

      let initialEpisodes: NormalizedEpisode[] = [];
      if (type === "tv" && seasons.length > 0) {
        initialEpisodes = await getTvSeasonEpisodes(
          tmdbId,
          seasons[0].seasonNumber
        );
      }

      void upsertCachedTitle(base, { markHydrated: true }).catch(() => {});

      const result: NormalizedTitleDetail = {
        ...base,
        cast,
        similar,
        videos,
        seasons,
        initialEpisodes,
      };
      titleDetailCache.set(cacheKey, {
        expiresAt: Date.now() + TITLE_DETAIL_CACHE_TTL_MS,
        data: result,
      });
      return result;
    } catch {
      if (cachedRow) {
        return {
          ...cachedRow,
          cast: [],
          similar: [],
          videos: [],
          seasons: [],
          initialEpisodes: [],
        };
      }
      return null;
    }
  })().finally(() => {
    titleDetailInflight.delete(cacheKey);
  });

  titleDetailInflight.set(cacheKey, task);
  return task;
}

export async function getTvSeasonEpisodes(
  tmdbId: number,
  seasonNumber: number
): Promise<NormalizedEpisode[]> {
  const cacheKey = `${tmdbId}:${seasonNumber}`;
  const now = Date.now();
  const cached = seasonEpisodesCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const inflight = seasonEpisodesInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<NormalizedEpisode[]> => {
    if (!hasLiveTmdbKey()) {
      const found = SEED_CATALOG.find(
        (item) => item.id === tmdbId && item.type === "tv"
      );
      const eps = found?.episodesBySeason?.[seasonNumber] ?? [];
      if (eps.length > 0) {
        seasonEpisodesCache.set(cacheKey, {
          expiresAt: Date.now() + SEASON_EPS_CACHE_TTL_MS,
          data: eps,
        });
      }
      return eps;
    }

    try {
      const raw = (await fetchRawTmdb(
        `tv/${tmdbId}/season/${seasonNumber}`,
        {},
        86400
      )) as {
        episodes?: Array<{
          id: number;
          episode_number: number;
          season_number: number;
          name: string;
          overview: string;
          runtime: number | null;
          still_path: string | null;
          air_date: string;
        }>;
      };

      const eps: NormalizedEpisode[] = (raw.episodes ?? []).map((ep) => ({
        id: ep.id,
        episodeNumber: ep.episode_number,
        seasonNumber: ep.season_number,
        name: ep.name || `Episode ${ep.episode_number}`,
        overview: ep.overview || "",
        runtime: ep.runtime ?? null,
        stillPath: ep.still_path ?? null,
        airDate: ep.air_date || "",
      }));
      if (eps.length > 0) {
        seasonEpisodesCache.set(cacheKey, {
          expiresAt: Date.now() + SEASON_EPS_CACHE_TTL_MS,
          data: eps,
        });
      }
      return eps;
    } catch {
      return [];
    }
  })().finally(() => {
    seasonEpisodesInflight.delete(cacheKey);
  });

  seasonEpisodesInflight.set(cacheKey, task);
  return task;
}

export async function searchTitles(
  query: string,
  category?: string | null
): Promise<{
  results: Awaited<ReturnType<typeof searchLocalCatalog>>["results"];
  fallbackTrending: Awaited<ReturnType<typeof searchLocalCatalog>>["fallbackTrending"];
}> {
  const local = await searchLocalCatalog({ query, category, limit: 40, offset: 0 });
  return {
    results: local.results,
    fallbackTrending: local.fallbackTrending,
  };
}

export async function getGenreTitles(
  movieGenreId: number,
  tvGenreId: number,
  slug?: string,
  options: { forceRefresh?: boolean } = {}
): Promise<NormalizedTitle[]> {
  const cacheKey = `${movieGenreId}:${tvGenreId}:${slug || ""}`;
  const now = Date.now();
  const forceRefresh = Boolean(options.forceRefresh);
  const cached = !forceRefresh ? genreTitlesCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const inflight = !forceRefresh ? genreTitlesInflight.get(cacheKey) : undefined;
  if (inflight) return inflight;

  const rotationSeed = forceRefresh
    ? (now ^ Math.floor(Math.random() * 1_000_000)) >>> 0
    : Math.floor(now / GENRE_CACHE_TTL_MS);

  const task = (async (): Promise<NormalizedTitle[]> => {
    if (slug === "nollywood") {
      const picks = await getNollywoodFeaturedTitles(36, forceRefresh);
      rememberNormalizedTitles(picks);
      genreTitlesCache.set(cacheKey, {
        expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
        data: picks,
      });
      return picks;
    }

    if (slug === "christmas") {
      const picks = pickRotatingChristmasPicks(
        CHRISTMAS_MOVIES,
        rotationSeed + 89,
        CHRISTMAS_MOVIES.length
      );
      rememberNormalizedTitles(picks);
      scheduleBackgroundTask(
        upsertCachedTitlesBatch(picks, { markHydrated: true })
      );
      genreTitlesCache.set(cacheKey, {
        expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
        data: picks,
      });
      return picks;
    }

    if (!hasLiveTmdbKey()) {
      const genreLabel = (slug && CINEMETA_GENRE_MAP[slug]) || slug || "";
      if (genreLabel) {
        const [movieRaw, seriesRaw] = await Promise.all([
          fetchCinemetaCatalog({ type: "movie", catalog: "top", genre: genreLabel }),
          fetchCinemetaCatalog({ type: "series", catalog: "top", genre: genreLabel }),
        ]);
        const live = dedupeTitles(
          interleaveArrays(movieRaw, seriesRaw)
            .filter((item) => Boolean(item.poster || item.background))
            .map(cinemetaItemToNormalizedTitle)
        );
        if (live.length > 0) {
          rememberNormalizedTitles(live);
          scheduleBackgroundTask(
            upsertCachedTitlesBatch(live.slice(0, 24), { markHydrated: true })
          );
          const rotated = rotateAndMixList(live, rotationSeed, 24);
          genreTitlesCache.set(cacheKey, {
            expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
            data: rotated,
          });
          return rotated;
        }
      }

      const filtered = SEED_CATALOG.filter(
        (item) =>
          (slug && item.bucket.includes(slug as (typeof item.bucket)[number])) ||
          item.genres.some((g) => g.id === movieGenreId || g.id === tvGenreId)
      );
      const result =
        filtered.length > 0
          ? filtered.map(stripSeedToNormalized)
          : await getLocalCatalogRows({ category: slug, limit: 24 });
      genreTitlesCache.set(cacheKey, {
        expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
        data: result,
      });
      return result;
    }

    const discoverPage = String((rotationSeed % 2) + 1);
    const [movieRaw, tvRaw] = await Promise.all([
      fetchRawTmdb(
        "discover/movie",
        {
          with_genres: String(movieGenreId),
          sort_by: "popularity.desc",
          page: discoverPage,
        },
        300
      ) as Promise<{ results: RawTmdbItem[] }>,
      fetchRawTmdb(
        "discover/tv",
        {
          with_genres: String(tvGenreId),
          sort_by: "popularity.desc",
          page: discoverPage,
        },
        300
      ) as Promise<{ results: RawTmdbItem[] }>,
    ]);

    const result = rotateAndMixList(
      dedupeTitles(
        interleaveArrays(
          (movieRaw.results ?? []).map((i) => normalizeTmdbItem(i, "movie")),
          (tvRaw.results ?? []).map((i) => normalizeTmdbItem(i, "tv"))
        )
      ),
      rotationSeed,
      24
    );
    genreTitlesCache.set(cacheKey, {
      expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
      data: result,
    });
    return result;
  })().finally(() => {
    genreTitlesInflight.delete(cacheKey);
  });

  if (forceRefresh) {
    return task;
  }

  genreTitlesInflight.set(cacheKey, task);
  return task;
}
