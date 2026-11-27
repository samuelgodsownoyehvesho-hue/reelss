import { buildSearchVector, getSqlite } from "./db";
import { formatYear } from "./format";

const TMDB_BASE = "https://api.themoviedb.org/3";

export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private readonly capacity: number;
  private readonly refillPerMs: number;

  constructor(ratePerSecond: number = 40, capacity: number = 40) {
    this.capacity = Math.max(1, capacity);
    this.tokens = this.capacity;
    this.refillPerMs = Math.max(0.1, ratePerSecond) / 1000;
    this.lastRefillMs = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = Math.max(0, now - this.lastRefillMs);
    this.tokens = Math.min(
      this.capacity,
      this.tokens + elapsed * this.refillPerMs
    );
    this.lastRefillMs = now;
  }

  async acquire(): Promise<void> {
    while (true) {
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.max(
        5,
        Math.ceil((1 - this.tokens) / this.refillPerMs)
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

export async function withRetries<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelayMs: number = 250
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (attempt > maxRetries) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 100);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

interface TmdbHydratePayload {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  runtime?: number | null;
  episode_run_time?: number[];
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  popularity?: number;
  genres?: Array<{ id: number; name: string }>;
  imdb_id?: string | null;
  external_ids?: { imdb_id?: string | null };
}

function inferPrimaryCategory(
  type: "movie" | "tv",
  genres: Array<{ id: number; name: string }>
): string {
  const names = genres.map((g) => g.name.toLowerCase());
  if (names.some((n) => n.includes("animation"))) return "animation";
  if (names.some((n) => n.includes("sci-fi") || n.includes("science fiction"))) {
    return "sci-fi";
  }
  if (names.some((n) => n.includes("horror"))) return "horror";
  if (names.some((n) => n.includes("action"))) return "action";
  if (names.some((n) => n.includes("comedy"))) return "comedy";
  if (names.some((n) => n.includes("drama"))) return "drama";
  return type;
}

export async function fetchAndSaveHydratedTitle(
  type: "movie" | "tv",
  tmdbId: number,
  bucket?: TokenBucket
): Promise<boolean> {
  const apiKey = process.env.TMDB_API_KEY?.trim();
  if (!apiKey) return false;

  const raw = await withRetries(async () => {
    if (bucket) await bucket.acquire();
    const url = new URL(`${TMDB_BASE}/${type}/${tmdbId}`);
    url.searchParams.set("api_key", apiKey);
    url.searchParams.set("append_to_response", "external_ids");

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      return null;
    }
    if (res.status === 429 || res.status >= 500) {
      throw new Error(`TMDB temporary error ${res.status}`);
    }
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as TmdbHydratePayload;
  }, 3);

  const sqlite = getSqlite();
  const now = Date.now();

  if (!raw) {
    // Mark hydratedAt so queue doesn't retry 404s forever
    sqlite
      .prepare("UPDATE titles SET hydrated_at = ? WHERE tmdb_id = ? AND type = ?")
      .run(now, tmdbId, type);
    return false;
  }

  const title = (raw.title || raw.name || "Untitled").trim();
  const originalTitle = (
    raw.original_title ||
    raw.original_name ||
    title
  ).trim();
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map((g) => ({ id: g.id, name: g.name }))
    : [];
  const category = inferPrimaryCategory(type, genres);
  const runtime =
    typeof raw.runtime === "number"
      ? raw.runtime
      : Array.isArray(raw.episode_run_time) && raw.episode_run_time.length > 0
        ? raw.episode_run_time[0]
        : null;
  const year = formatYear(raw.release_date || raw.first_air_date || "") || null;
  const rating =
    typeof raw.vote_average === "number"
      ? Number(raw.vote_average.toFixed(1))
      : null;
  const imdbId = raw.external_ids?.imdb_id ?? raw.imdb_id ?? null;
  const searchVector = buildSearchVector(title, originalTitle, category);

  sqlite
    .prepare(
      `UPDATE titles
       SET title = ?,
           original_title = ?,
           year = COALESCE(?, year),
           popularity = CASE WHEN ? > 0 THEN ? ELSE popularity END,
           runtime = COALESCE(?, runtime),
           rating = COALESCE(?, rating),
           overview = ?,
           backdrop_path = COALESCE(?, backdrop_path),
           poster_path = COALESCE(?, poster_path),
           imdb_id = COALESCE(?, imdb_id),
           genres = ?,
           category = ?,
           hydrated_at = ?,
           search_vector = ?,
           updated_at = ?
       WHERE tmdb_id = ? AND type = ?`
    )
    .run(
      title,
      originalTitle,
      year,
      raw.popularity ?? 0,
      raw.popularity ?? 0,
      runtime,
      rating,
      (raw.overview ?? "").trim(),
      raw.backdrop_path ?? null,
      raw.poster_path ?? null,
      imdbId,
      JSON.stringify(genres),
      category,
      now,
      searchVector,
      now,
      tmdbId,
      type
    );

  return true;
}

export async function hydrateTopCatalog(
  options: {
    topCap?: number;
    batchLimit?: number;
    ratePerSecond?: number;
    concurrency?: number;
  } = {}
): Promise<{
  skipped: boolean;
  reason?: string;
  queued: number;
  hydrated: number;
  failed: number;
}> {
  if (!process.env.TMDB_API_KEY?.trim()) {
    return {
      skipped: true,
      reason: "TMDB_API_KEY not configured",
      queued: 0,
      hydrated: 0,
      failed: 0,
    };
  }

  const topCap = options.topCap ?? 50_000;
  const batchLimit = Math.min(options.batchLimit ?? 200, topCap);
  const ratePerSecond = options.ratePerSecond ?? 40;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 8, 20));

  const sqlite = getSqlite();
  const candidates = sqlite
    .prepare(
      `SELECT tmdb_id as tmdbId, type
       FROM (
         SELECT tmdb_id, type, hydrated_at, popularity
         FROM titles
         WHERE status = 'active'
         ORDER BY popularity DESC
         LIMIT ?
       )
       WHERE hydrated_at IS NULL
       LIMIT ?`
    )
    .all(topCap, batchLimit) as Array<{ tmdbId: number; type: "movie" | "tv" }>;

  if (candidates.length === 0) {
    return { skipped: false, queued: 0, hydrated: 0, failed: 0 };
  }

  const bucket = new TokenBucket(ratePerSecond, ratePerSecond);
  let idx = 0;
  let hydrated = 0;
  let failed = 0;

  const worker = async () => {
    while (idx < candidates.length) {
      const current = candidates[idx];
      idx += 1;
      if (!current) break;
      try {
        const ok = await fetchAndSaveHydratedTitle(
          current.type,
          current.tmdbId,
          bucket
        );
        if (ok) hydrated += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, candidates.length) }, () =>
      worker()
    )
  );

  return {
    skipped: false,
    queued: candidates.length,
    hydrated,
    failed,
  };
}
