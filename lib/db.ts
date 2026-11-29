import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { count, eq } from "drizzle-orm";
import * as schema from "./schema";
import { SeedHostDefinitions } from "./hosts";
import { SEED_CATALOG } from "./seed-catalog";

function isServerlessReadOnlyEnv(): boolean {
  if (
    process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NETLIFY
  ) {
    return true;
  }
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return false;
  } catch {
    return true;
  }
}

function resolveDbFilePath(): string {
  const defaultPath = isServerlessReadOnlyEnv()
    ? "/tmp/reel.db"
    : path.resolve(process.cwd(), "reel.db");

  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) {
    return defaultPath;
  }

  let resolved: string;
  if (raw.startsWith("file:")) {
    const stripped = raw.slice(5);
    resolved = path.isAbsolute(stripped)
      ? stripped
      : path.resolve(process.cwd(), stripped);
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    return defaultPath;
  } else {
    resolved = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
  }

  // Vercel /var/task is read-only; redirect relative paths under cwd to /tmp
  if (isServerlessReadOnlyEnv() && !resolved.startsWith("/tmp/")) {
    return "/tmp/reel.db";
  }

  return resolved;
}

type DbInstance = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as unknown as {
  __reelSqlite?: Database.Database;
  __reelDb?: DbInstance;
  __reelInitialized?: boolean;
};

export function buildSearchVector(
  title: string,
  originalTitle: string = "",
  category: string = ""
): string {
  const raw = `${title} ${originalTitle} ${category}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return raw;
}

function openSqliteAt(targetPath: string): Database.Database {
  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const sqlite = new Database(targetPath);
  try {
    sqlite.pragma("journal_mode = WAL");
  } catch {
    // Read-only or tmpfs environments may disallow WAL
  }
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("temp_store = MEMORY");
  return sqlite;
}

function createSqliteClient(): Database.Database {
  const candidates = Array.from(
    new Set([resolveDbFilePath(), "/tmp/reel.db", ":memory:"])
  );
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      return openSqliteAt(candidate);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to open SQLite database");
}

function columnExists(
  sqlite: Database.Database,
  table: string,
  column: string
): boolean {
  const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
  }>;
  return rows.some((r) => r.name === column);
}

function ensureTitlesColumns(sqlite: Database.Database): void {
  const additions: Array<[string, string]> = [
    ["original_title", "TEXT NOT NULL DEFAULT ''"],
    ["popularity", "REAL NOT NULL DEFAULT 0"],
    ["genres", "TEXT NOT NULL DEFAULT '[]'"],
    ["hydrated_at", "INTEGER"],
    ["category", "TEXT NOT NULL DEFAULT 'movie'"],
    ["status", "TEXT NOT NULL DEFAULT 'active'"],
    ["search_vector", "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [col, def] of additions) {
    if (!columnExists(sqlite, "titles", col)) {
      sqlite.exec(`ALTER TABLE titles ADD COLUMN ${col} ${def};`);
    }
  }
}

export function ensureFtsAndIndexes(sqlite: Database.Database): void {
  const ftsExisted = Boolean(
    sqlite
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='titles_fts'"
      )
      .get()
  );

  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS titles_tmdb_idx ON titles(tmdb_id);
    CREATE INDEX IF NOT EXISTS titles_popularity_idx ON titles(popularity);
    CREATE INDEX IF NOT EXISTS titles_popularity_desc_idx ON titles(popularity DESC);
    CREATE INDEX IF NOT EXISTS titles_category_idx ON titles(category);
    CREATE INDEX IF NOT EXISTS titles_status_pop_idx ON titles(status, popularity DESC);

    CREATE TABLE IF NOT EXISTS ingest_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      export_date TEXT NOT NULL,
      file_path TEXT,
      rows_read INTEGER NOT NULL DEFAULT 0,
      rows_skipped INTEGER NOT NULL DEFAULT 0,
      rows_upserted INTEGER NOT NULL DEFAULT 0,
      rows_marked_removed INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'running',
      error TEXT,
      started_at INTEGER NOT NULL,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS ingest_runs_kind_started_idx ON ingest_runs(kind, started_at);

    CREATE TABLE IF NOT EXISTS source_cache (
      cache_key TEXT PRIMARY KEY,
      tmdb_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      torrents_json TEXT NOT NULL DEFAULT '[]',
      direct_json TEXT NOT NULL DEFAULT '[]',
      has_sources INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS source_cache_tmdb_type_idx ON source_cache(tmdb_id, type);
    CREATE INDEX IF NOT EXISTS source_cache_playable_idx ON source_cache(has_sources, expires_at);

    CREATE VIRTUAL TABLE IF NOT EXISTS titles_fts USING fts5(
      title,
      original_title,
      category,
      search_vector,
      content='titles',
      content_rowid='id',
      tokenize='trigram'
    );

    CREATE TRIGGER IF NOT EXISTS titles_ai AFTER INSERT ON titles BEGIN
      INSERT INTO titles_fts(rowid, title, original_title, category, search_vector)
      VALUES (new.id, new.title, new.original_title, new.category, new.search_vector);
    END;

    CREATE TRIGGER IF NOT EXISTS titles_ad AFTER DELETE ON titles BEGIN
      INSERT INTO titles_fts(titles_fts, rowid, title, original_title, category, search_vector)
      VALUES ('delete', old.id, old.title, old.original_title, old.category, old.search_vector);
    END;

    CREATE TRIGGER IF NOT EXISTS titles_au AFTER UPDATE OF title, original_title, category, search_vector ON titles BEGIN
      INSERT INTO titles_fts(titles_fts, rowid, title, original_title, category, search_vector)
      VALUES ('delete', old.id, old.title, old.original_title, old.category, old.search_vector);
      INSERT INTO titles_fts(rowid, title, original_title, category, search_vector)
      VALUES (new.id, new.title, new.original_title, new.category, new.search_vector);
    END;
  `);

  let needsRebuild = !ftsExisted;
  if (!needsRebuild) {
    try {
      const titlesCount = (
        sqlite.prepare("SELECT COUNT(*) as c FROM titles").get() as { c: number }
      ).c;
      const ftsDocCount = (
        sqlite.prepare("SELECT COUNT(*) as c FROM titles_fts_docsize").get() as {
          c: number;
        }
      ).c;
      if (titlesCount !== ftsDocCount) {
        needsRebuild = true;
      }
    } catch {
      needsRebuild = true;
    }
  }

  if (needsRebuild) {
    sqlite.exec("INSERT INTO titles_fts(titles_fts) VALUES('rebuild');");
  }
}

function ensureTablesFallback(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS titles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tmdb_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      original_title TEXT NOT NULL DEFAULT '',
      year TEXT,
      popularity REAL NOT NULL DEFAULT 0,
      runtime INTEGER,
      rating REAL,
      overview TEXT NOT NULL DEFAULT '',
      backdrop_path TEXT,
      poster_path TEXT,
      imdb_id TEXT,
      genres TEXT NOT NULL DEFAULT '[]',
      hydrated_at INTEGER,
      category TEXT NOT NULL DEFAULT 'movie',
      status TEXT NOT NULL DEFAULT 'active',
      search_vector TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS titles_tmdb_type_idx ON titles(tmdb_id, type);

    CREATE TABLE IF NOT EXISTS hosts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      base_url TEXT NOT NULL,
      movie_template TEXT NOT NULL,
      tv_template TEXT NOT NULL,
      ad_free INTEGER NOT NULL DEFAULT 0,
      weight INTEGER NOT NULL DEFAULT 100,
      up_count INTEGER NOT NULL DEFAULT 0,
      down_count INTEGER NOT NULL DEFAULT 0,
      consecutive_fails INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      last_checked_at INTEGER,
      last_ok_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
      tmdb_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reports_host_idx ON reports(host_id);

    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      tmdb_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      added_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS watchlist_device_title_idx ON watchlist(device_id, tmdb_id, type);
    CREATE INDEX IF NOT EXISTS watchlist_device_idx ON watchlist(device_id);

    CREATE TABLE IF NOT EXISTS progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      tmdb_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      season INTEGER NOT NULL DEFAULT 0,
      episode INTEGER NOT NULL DEFAULT 0,
      seconds INTEGER NOT NULL DEFAULT 0,
      duration INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS progress_device_title_ep_idx ON progress(device_id, tmdb_id, type, season, episode);
    CREATE INDEX IF NOT EXISTS progress_device_updated_idx ON progress(device_id, updated_at);
  `);
}

function bootstrapSchemaAndSeed(sqlite: Database.Database, db: DbInstance): void {
  if (globalForDb.__reelInitialized) return;

  const migrationsFolder = path.join(process.cwd(), "drizzle");
  if (fs.existsSync(migrationsFolder)) {
    try {
      migrate(db, { migrationsFolder });
    } catch {
      ensureTablesFallback(sqlite);
    }
  } else {
    ensureTablesFallback(sqlite);
  }

  ensureTitlesColumns(sqlite);
  ensureFtsAndIndexes(sqlite);
  seedHostsIdempotent(db);
  seedCatalogIfEmpty(sqlite, db);
  globalForDb.__reelInitialized = true;
}

export function seedHostsIdempotent(db: DbInstance): void {
  for (const host of SeedHostDefinitions) {
    db.insert(schema.hosts)
      .values({
        name: host.name,
        baseUrl: host.baseUrl,
        movieTemplate: host.movieTemplate,
        tvTemplate: host.tvTemplate,
        adFree: host.adFree,
        weight: host.weight,
        upCount: 0,
        downCount: 0,
        consecutiveFails: 0,
        disabled: false,
        lastCheckedAt: null,
        lastOkAt: null,
      })
      .onConflictDoUpdate({
        target: schema.hosts.name,
        set: {
          baseUrl: host.baseUrl,
          movieTemplate: host.movieTemplate,
          tvTemplate: host.tvTemplate,
          adFree: host.adFree,
          weight: host.weight,
        },
      })
      .run();
  }

  // Disable known non-functional hosts
  db.update(schema.hosts)
    .set({ disabled: true })
    .where(eq(schema.hosts.name, "embedwave.cc"))
    .run();
}

export function seedCatalogIfEmpty(
  sqlite: Database.Database,
  _db: DbInstance
): void {
  const now = Date.now();
  const insert = sqlite.prepare(`
    INSERT INTO titles (
      tmdb_id, type, title, original_title, year, popularity,
      runtime, rating, overview, backdrop_path, poster_path,
      imdb_id, genres, hydrated_at, category, status, search_vector, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    ON CONFLICT(tmdb_id, type) DO UPDATE SET
      title = excluded.title,
      original_title = CASE WHEN titles.original_title = '' THEN excluded.original_title ELSE titles.original_title END,
      year = COALESCE(titles.year, excluded.year),
      popularity = MAX(titles.popularity, excluded.popularity),
      runtime = COALESCE(titles.runtime, excluded.runtime),
      rating = COALESCE(titles.rating, excluded.rating),
      overview = CASE WHEN titles.overview = '' THEN excluded.overview ELSE titles.overview END,
      backdrop_path = CASE WHEN titles.backdrop_path IS NULL OR titles.backdrop_path LIKE '/demo/%' THEN excluded.backdrop_path ELSE titles.backdrop_path END,
      poster_path = CASE WHEN titles.poster_path IS NULL OR titles.poster_path LIKE '/demo/%' THEN excluded.poster_path ELSE titles.poster_path END,
      imdb_id = COALESCE(titles.imdb_id, excluded.imdb_id),
      genres = CASE WHEN titles.genres = '[]' THEN excluded.genres ELSE titles.genres END,
      hydrated_at = COALESCE(titles.hydrated_at, excluded.hydrated_at),
      category = CASE WHEN titles.category IN ('movie', 'tv', '') THEN excluded.category ELSE titles.category END,
      status = 'active',
      search_vector = CASE WHEN titles.search_vector = '' THEN excluded.search_vector ELSE titles.search_vector END,
      updated_at = excluded.updated_at
  `);

  const checkExisting = sqlite.prepare(
    "SELECT search_vector, popularity, hydrated_at, poster_path, backdrop_path FROM titles WHERE tmdb_id = ? AND type = ?"
  );

  let changed = false;
  const tx = sqlite.transaction(() => {
    for (const item of SEED_CATALOG) {
      const existing = checkExisting.get(item.id, item.type) as
        | {
            search_vector: string;
            popularity: number;
            hydrated_at: number | null;
            poster_path: string | null;
            backdrop_path: string | null;
          }
        | undefined;
      if (
        existing &&
        existing.search_vector !== "" &&
        existing.popularity > 0 &&
        existing.hydrated_at != null &&
        !(existing.poster_path ?? "").startsWith("/demo/") &&
        !(existing.backdrop_path ?? "").startsWith("/demo/")
      ) {
        continue;
      }
      const category = item.category || item.genres[0]?.name.toLowerCase() || item.type;
      const vec = buildSearchVector(
        item.title,
        item.originalTitle || item.title,
        category
      );
      insert.run(
        item.id,
        item.type,
        item.title,
        item.originalTitle || item.title,
        item.year || null,
        item.popularity ?? 100,
        item.runtime ?? null,
        item.rating ?? null,
        item.overview || "",
        item.backdrop,
        item.poster,
        item.imdbId,
        JSON.stringify(item.genres),
        now,
        category,
        vec,
        now
      );
      changed = true;
    }

    const emptyVecRows = sqlite
      .prepare("SELECT id, title, original_title, category FROM titles WHERE search_vector = ''")
      .all() as Array<{
      id: number;
      title: string;
      original_title: string;
      category: string;
    }>;

    if (emptyVecRows.length > 0) {
      const updateVec = sqlite.prepare(
        "UPDATE titles SET search_vector = ? WHERE id = ?"
      );
      for (const r of emptyVecRows) {
        updateVec.run(
          buildSearchVector(r.title, r.original_title || r.title, r.category),
          r.id
        );
      }
      changed = true;
    }
  });
  tx();

  if (changed) {
    sqlite.exec("INSERT INTO titles_fts(titles_fts) VALUES('rebuild');");
  }
}

export function getSqlite(): Database.Database {
  if (!globalForDb.__reelSqlite) {
    globalForDb.__reelSqlite = createSqliteClient();
  }
  if (!globalForDb.__reelDb) {
    globalForDb.__reelDb = drizzle(globalForDb.__reelSqlite, { schema });
  }
  bootstrapSchemaAndSeed(globalForDb.__reelSqlite, globalForDb.__reelDb);
  return globalForDb.__reelSqlite;
}

export function getDb(): DbInstance {
  getSqlite();
  return globalForDb.__reelDb!;
}
