import { buildSearchVector, getDb, getSqlite } from "./db";
import { titles } from "./schema";
import type { NormalizedCastMember, NormalizedGenre, NormalizedTitle } from "./seed-catalog";
import type { NormalizedTitleDetail } from "./tmdb";

export interface CinemetaItem {
  id: string; // IMDb ID (e.g. tt6263850)
  imdb_id?: string;
  moviedb_id?: number;
  name: string;
  type: "movie" | "series";
  year?: string;
  releaseInfo?: string;
  genres?: string[];
  genre?: string[];
  poster?: string;
  background?: string;
  description?: string;
  runtime?: string;
  imdbRating?: string;
  popularity?: number;
  popularities?: {
    moviedb?: number;
    trakt?: number;
    stremio?: number;
  };
  cast?: string[];
  director?: string[];
}

function inferCategoryFromGenres(genres: string[] = []): string {
  const joined = genres.join(" ").toLowerCase();
  if (joined.includes("action") || joined.includes("adventure")) return "action";
  if (joined.includes("comedy")) return "comedy";
  if (joined.includes("sci-fi") || joined.includes("science fiction") || joined.includes("fantasy"))
    return "sci-fi";
  if (joined.includes("horror") || joined.includes("thriller")) return "horror";
  if (joined.includes("animation")) return "animation";
  if (joined.includes("drama") || joined.includes("crime")) return "drama";
  return "movie";
}

export function parseRuntimeMinutes(runtimeStr?: string): number | null {
  if (!runtimeStr) return null;
  const match = runtimeStr.match(/(\d+)\s*min/i);
  if (match) return Number.parseInt(match[1], 10);
  const num = Number.parseInt(runtimeStr, 10);
  return Number.isFinite(num) ? num : null;
}

export function parseImdbNumericId(imdbId: string): number {
  const digits = imdbId.replace(/\D/g, "");
  const parsed = Number.parseInt(digits, 10);
  if (Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return Math.floor(Math.random() * 800000) + 100000;
}

export function cinemetaItemToNormalizedTitle(
  item: CinemetaItem
): NormalizedTitle {
  const rawType = item.type === "series" ? "tv" : "movie";
  const tmdbId =
    item.moviedb_id || parseImdbNumericId(item.id || item.imdb_id || "");
  const title = (item.name || "Untitled").trim();
  const originalTitle = title;
  const year = (item.year || item.releaseInfo || "").trim().slice(0, 4);
  const genreList = item.genres || item.genre || [];
  const category = rawType === "tv" ? "tv" : inferCategoryFromGenres(genreList);
  const popularity =
    item.popularities?.moviedb ||
    item.popularities?.trakt ||
    item.popularity ||
    150;
  const rating = item.imdbRating
    ? Number.parseFloat(item.imdbRating) || 7.0
    : 7.0;
  const runtime = parseRuntimeMinutes(item.runtime);
  const overview = (item.description || "").trim();
  const posterPath = item.poster || null;
  const backdropPath = item.background || null;
  const imdbId = item.imdb_id || (/^tt\d{5,10}$/.test(item.id) ? item.id : null);

  const normalizedGenres: NormalizedGenre[] = genreList.map((g, idx) => ({
    id: idx + 1,
    name: g,
  }));

  return {
    id: tmdbId,
    imdbId,
    type: rawType,
    title,
    originalTitle,
    year,
    rating,
    popularity,
    category,
    overview,
    backdrop: backdropPath,
    poster: posterPath,
    genres: normalizedGenres,
    runtime,
    hydratedAt: Date.now(),
  };
}

export async function upsertCinemetaItemToDb(
  item: CinemetaItem
): Promise<NormalizedTitle> {
  const normalized = cinemetaItemToNormalizedTitle(item);
  const db = await getDb();
  const now = Date.now();
  const searchVector = buildSearchVector(
    normalized.title,
    normalized.originalTitle,
    normalized.category
  );

  // When moviedb_id is absent, only update an existing row matching imdb_id;
  // never insert a forged numeric ID derived from IMDb digits into tmdb_id.
  let targetTmdbId: number | null =
    typeof item.moviedb_id === "number" && item.moviedb_id > 0
      ? item.moviedb_id
      : null;

  if (!targetTmdbId && normalized.imdbId) {
    try {
      const sqlite = await getSqlite();
      const existing = await sqlite.get<{ tmdb_id: number }>(
        "SELECT tmdb_id FROM titles WHERE imdb_id = ? AND type = ? LIMIT 1",
        normalized.imdbId,
        normalized.type
      );
      if (existing && existing.tmdb_id > 0) {
        targetTmdbId = existing.tmdb_id;
      }
    } catch {
      // Ignore read failure
    }
  }

  if (!targetTmdbId) {
    return normalized;
  }

  try {
    await db
      .insert(titles)
      .values({
        tmdbId: targetTmdbId,
        type: normalized.type,
        title: normalized.title,
        originalTitle: normalized.originalTitle,
        year: normalized.year || null,
        popularity: normalized.popularity,
        runtime: normalized.runtime ?? null,
        rating: normalized.rating,
        overview: normalized.overview,
        backdropPath: normalized.backdrop,
        posterPath: normalized.poster,
        imdbId: normalized.imdbId,
        genres: JSON.stringify(normalized.genres),
        hydratedAt: now,
        category: normalized.category,
        status: "active",
        searchVector,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [titles.tmdbId, titles.type],
        set: {
          title: normalized.title,
          originalTitle: normalized.originalTitle,
          year: normalized.year || null,
          popularity: normalized.popularity,
          runtime: normalized.runtime ?? null,
          rating: normalized.rating,
          overview: normalized.overview || undefined,
          backdropPath: normalized.backdrop || undefined,
          posterPath: normalized.poster || undefined,
          imdbId: normalized.imdbId || undefined,
          genres: JSON.stringify(normalized.genres),
          hydratedAt: now,
          category: normalized.category,
          status: "active",
          searchVector,
          updatedAt: now,
        },
      })
      .run();
  } catch {
    // Non-fatal duplicate or locked DB write
  }

  return {
    ...normalized,
    id: targetTmdbId,
  };
}

export async function fetchCinemetaCatalog(options: {
  type: "movie" | "series";
  catalog?: "top" | "year";
  genre?: string;
  skip?: number;
}): Promise<CinemetaItem[]> {
  try {
    const catalogName = options.catalog ?? "top";
    const parts = [
      "https://v3-cinemeta.strem.io/catalog",
      options.type,
      catalogName,
    ];
    const queryParts: string[] = [];
    if (options.genre) {
      queryParts.push(`genre=${encodeURIComponent(options.genre)}`);
    }
    if (options.skip && options.skip > 0) {
      queryParts.push(`skip=${options.skip}`);
    }

    const url =
      queryParts.length > 0
        ? `${parts.join("/")}/${queryParts.join("&")}.json`
        : `${parts.join("/")}.json`;

    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
      next: { revalidate: 300 },
    });

    if (!res.ok) return [];
    const data = (await res.json()) as { metas?: CinemetaItem[] };
    return data.metas ?? [];
  } catch {
    return [];
  }
}

export async function searchCinemeta(query: string): Promise<CinemetaItem[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];

  try {
    const [moviesRes, seriesRes] = await Promise.all([
      fetch(
        `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(
          clean
        )}.json`,
        {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(4000),
        }
      )
        .then((r) => (r.ok ? r.json() : { metas: [] }))
        .catch(() => ({ metas: [] })),
      fetch(
        `https://v3-cinemeta.strem.io/catalog/series/top/search=${encodeURIComponent(
          clean
        )}.json`,
        {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(4000),
        }
      )
        .then((r) => (r.ok ? r.json() : { metas: [] }))
        .catch(() => ({ metas: [] })),
    ]);

    const metas: CinemetaItem[] = [
      ...((moviesRes as { metas?: CinemetaItem[] }).metas || []),
      ...((seriesRes as { metas?: CinemetaItem[] }).metas || []),
    ];

    return metas;
  } catch {
    return [];
  }
}

export async function fetchCinemetaTitleDetail(
  type: "movie" | "tv",
  imdbId: string
): Promise<NormalizedTitleDetail | null> {
  if (!imdbId || !/^tt\d{5,10}$/.test(imdbId)) return null;

  try {
    const cinemetaType = type === "tv" ? "series" : "movie";
    const res = await fetch(
      `https://v3-cinemeta.strem.io/meta/${cinemetaType}/${imdbId}.json`,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
        next: { revalidate: 86400 },
      }
    );

    if (!res.ok) return null;
    const data = (await res.json()) as { meta?: CinemetaItem };
    const meta = data.meta;
    if (!meta) return null;

    const saved = await upsertCinemetaItemToDb(meta);

    const cast: NormalizedCastMember[] = (meta.cast || []).map((name, idx) => ({
      id: idx + 1,
      name,
      character: "",
      profilePath: null,
    }));

    return {
      ...saved,
      cast,
      similar: [],
      videos: [],
      seasons: [],
      initialEpisodes: [],
    };
  } catch {
    return null;
  }
}
