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

const TMDB_BASE = "https://api.themoviedb.org/3";

export interface HomeCatalogData {
  billboard: NormalizedTitle[];
  trending: NormalizedTitle[];
  newReleases: NormalizedTitle[];
  topTen: NormalizedTitle[];
  genreRows: Array<{ slug: string; name: string; items: NormalizedTitle[] }>;
}

const HOME_CACHE_TTL_MS = 10 * 60 * 1000;
const TITLE_DETAIL_CACHE_TTL_MS = 15 * 60 * 1000;
const SEASON_EPS_CACHE_TTL_MS = 30 * 60 * 1000;
const GENRE_CACHE_TTL_MS = 10 * 60 * 1000;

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

function toRelativeTmdbPath(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/demo/")) return trimmed;
  const tmdbMatch = trimmed.match(/^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+(\/.*)$/i);
  if (tmdbMatch) return tmdbMatch[1];
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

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

export function upsertCachedTitle(
  item: NormalizedTitle,
  options: { markHydrated?: boolean } = {}
): void {
  try {
    const db = getDb();
    const now = Date.now();
    const category = item.category || inferCategory(item.type, item.genres);
    const originalTitle = (item.originalTitle || item.title).trim();
    const searchVector = buildSearchVector(item.title, originalTitle, category);
    const posterPath = toRelativeTmdbPath(item.poster);
    const backdropPath = toRelativeTmdbPath(item.backdrop);
    const hydratedAt = options.markHydrated ? now : item.hydratedAt ?? null;

    db.insert(titles)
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

export function getCachedTitle(
  tmdbId: number,
  type: "movie" | "tv"
): NormalizedTitle | null {
  try {
    const db = getDb();
    const row = db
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

export function getCachedPlayableTitleKeys(): Set<string> {
  try {
    const sqlite = getSqlite();
    const now = Date.now();
    const rows = sqlite
      .prepare(
        `SELECT DISTINCT type, tmdb_id as tmdbId
         FROM source_cache
         WHERE has_sources = 1 AND expires_at > ?`
      )
      .all(now) as Array<{ type: "movie" | "tv"; tmdbId: number }>;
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
    const local = searchLocalCatalog({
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
    return getSeedFallbackForPath(tmdbPath, searchParams);
  }

  const raw = await fetchRawTmdb(tmdbPath, searchParams, revalidate);
  return normalizeProxyPayload(tmdbPath, raw);
}

function getLocalCatalogRows(options: {
  type?: "movie" | "tv";
  category?: string;
  limit?: number;
}): NormalizedTitle[] {
  const sqlite = getSqlite();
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

  const rows = sqlite
    .prepare(
      `SELECT tmdb_id as id, type, title, original_title as originalTitle,
              year, popularity, rating, overview, backdrop_path as backdrop,
              poster_path as poster, imdb_id as imdbId, genres, runtime,
              category, hydrated_at as hydratedAt
       FROM titles
       WHERE ${clauses.join(" AND ")}
       ORDER BY popularity DESC
       LIMIT ?`
    )
    .all(...params) as Array<{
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
  }>;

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
}

export async function getHomeCatalog(): Promise<HomeCatalogData> {
  const now = Date.now();
  if (homeCatalogCache && homeCatalogCache.expiresAt > now) {
    return homeCatalogCache.data;
  }
  if (homeCatalogInflight) {
    return homeCatalogInflight;
  }

  const run = async (): Promise<HomeCatalogData> => {
    if (!hasLiveTmdbKey()) {
      const useSeed = true;
      const trendingSeed = SEED_CATALOG.filter((i) =>
        i.bucket.includes("trending")
      ).map(stripSeedToNormalized);
      const localTop = getLocalCatalogRows({ limit: 20 });
      const trending =
        trendingSeed.length > 0 && useSeed
          ? trendingSeed
          : localTop.slice(0, 16);
      const newReleases = SEED_CATALOG.filter((i) =>
        i.bucket.includes("now_playing")
      ).map(stripSeedToNormalized);
      const topTen = SEED_CATALOG.filter((i) => i.bucket.includes("top_ten"))
        .slice(0, 10)
        .map(stripSeedToNormalized);

      const billboard = [SEED_CATALOG[0], SEED_CATALOG[2], SEED_CATALOG[3]].map(
        stripSeedToNormalized
      );

      const genreRows = HOME_GENRES.map((genre) => {
        const seedMatches = SEED_CATALOG.filter((item) =>
          item.bucket.includes(genre.slug as (typeof item.bucket)[number])
        ).map(stripSeedToNormalized);
        return {
          slug: genre.slug,
          name: genre.name,
          items:
            seedMatches.length > 0
              ? seedMatches
              : getLocalCatalogRows({ category: genre.slug, limit: 15 }),
        };
      });

      const data: HomeCatalogData = {
        billboard,
        trending,
        newReleases,
        topTen,
        genreRows,
      };
      homeCatalogCache = { expiresAt: Date.now() + HOME_CACHE_TTL_MS, data };
      return data;
    }

    const [trendMoviesRaw, trendTvRaw, nowPlayingRaw, ...genreRaws] =
      await Promise.all([
        fetchRawTmdb("trending/movie/day", {}, 3600) as Promise<{
          results: RawTmdbItem[];
        }>,
        fetchRawTmdb("trending/tv/day", {}, 3600) as Promise<{
          results: RawTmdbItem[];
        }>,
        fetchRawTmdb("movie/now_playing", {}, 3600) as Promise<{
          results: RawTmdbItem[];
        }>,
        ...HOME_GENRES.map(
          (genre) =>
            fetchRawTmdb(
              "discover/movie",
              {
                with_genres: String(genre.movieGenreId),
                sort_by: "popularity.desc",
              },
              3600
            ) as Promise<{ results: RawTmdbItem[] }>
        ),
      ]);

    const trendMovies = (trendMoviesRaw.results ?? []).map((item) =>
      normalizeTmdbItem(item, "movie")
    );
    const trendTv = (trendTvRaw.results ?? []).map((item) =>
      normalizeTmdbItem(item, "tv")
    );
    const trending = interleaveArrays(trendMovies, trendTv).slice(0, 16);
    const newReleases = (nowPlayingRaw.results ?? [])
      .map((item) => normalizeTmdbItem(item, "movie"))
      .slice(0, 15);
    const topTen = trending.slice(0, 10);

    const billboardBase = trending.slice(0, 3);
    const billboard = await Promise.all(
      billboardBase.map(async (item) => {
        const detail = await getTitleDetail(item.type, item.id).catch(() => null);
        return detail ?? item;
      })
    );

    const genreRows = HOME_GENRES.map((genre, idx) => ({
      slug: genre.slug,
      name: genre.name,
      items: (genreRaws[idx]?.results ?? [])
        .map((item) => normalizeTmdbItem(item, "movie"))
        .slice(0, 15),
    }));

    // Defer SQLite cache writes so the initial page render returns immediately
    queueMicrotask(() => {
      for (const item of [...trending, ...newReleases]) {
        upsertCachedTitle(item, { markHydrated: true });
      }
    });

    const data: HomeCatalogData = {
      billboard,
      trending,
      newReleases,
      topTen,
      genreRows,
    };
    homeCatalogCache = { expiresAt: Date.now() + HOME_CACHE_TTL_MS, data };
    return data;
  };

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
    const cachedRow = getCachedTitle(tmdbId, type);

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

      // Never 404 a title present in the local ingested catalog (even unhydrated)
      if (cachedRow) {
        const sameCategorySimilar = getLocalCatalogRows({
          category: cachedRow.category || type,
          limit: 8,
        }).filter((x) => !(x.id === cachedRow.id && x.type === cachedRow.type));
        const result: NormalizedTitleDetail = {
          ...cachedRow,
          overview:
            cachedRow.overview ||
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

      queueMicrotask(() => {
        upsertCachedTitle(base, { markHydrated: true });
      });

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

export function searchTitles(
  query: string,
  category?: string | null
): {
  results: ReturnType<typeof searchLocalCatalog>["results"];
  fallbackTrending: ReturnType<typeof searchLocalCatalog>["fallbackTrending"];
} {
  const local = searchLocalCatalog({ query, category, limit: 40, offset: 0 });
  return {
    results: local.results,
    fallbackTrending: local.fallbackTrending,
  };
}

export async function getGenreTitles(
  movieGenreId: number,
  tvGenreId: number,
  slug?: string
): Promise<NormalizedTitle[]> {
  const cacheKey = `${movieGenreId}:${tvGenreId}:${slug || ""}`;
  const now = Date.now();
  const cached = genreTitlesCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const inflight = genreTitlesInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<NormalizedTitle[]> => {
    if (!hasLiveTmdbKey()) {
      const filtered = SEED_CATALOG.filter(
        (item) =>
          (slug && item.bucket.includes(slug as (typeof item.bucket)[number])) ||
          item.genres.some((g) => g.id === movieGenreId || g.id === tvGenreId)
      );
      const result =
        filtered.length > 0
          ? filtered.map(stripSeedToNormalized)
          : getLocalCatalogRows({ category: slug, limit: 24 });
      genreTitlesCache.set(cacheKey, {
        expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
        data: result,
      });
      return result;
    }

    const [movieRaw, tvRaw] = await Promise.all([
      fetchRawTmdb(
        "discover/movie",
        { with_genres: String(movieGenreId), sort_by: "popularity.desc" },
        3600
      ) as Promise<{ results: RawTmdbItem[] }>,
      fetchRawTmdb(
        "discover/tv",
        { with_genres: String(tvGenreId), sort_by: "popularity.desc" },
        3600
      ) as Promise<{ results: RawTmdbItem[] }>,
    ]);

    const result = interleaveArrays(
      (movieRaw.results ?? []).map((i) => normalizeTmdbItem(i, "movie")),
      (tvRaw.results ?? []).map((i) => normalizeTmdbItem(i, "tv"))
    ).slice(0, 24);
    genreTitlesCache.set(cacheKey, {
      expiresAt: Date.now() + GENRE_CACHE_TTL_MS,
      data: result,
    });
    return result;
  })().finally(() => {
    genreTitlesInflight.delete(cacheKey);
  });

  genreTitlesInflight.set(cacheKey, task);
  return task;
}
