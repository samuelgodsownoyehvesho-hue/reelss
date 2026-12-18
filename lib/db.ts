import { createRequire } from "node:module";
import { createClient as createWebLibsqlClient, type Client as LibsqlClient, type InValue } from "@libsql/client/web";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";
import { SeedHostDefinitions } from "./hosts";
import { SEED_CATALOG } from "./seed-catalog";

export interface AsyncSqliteRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface AsyncSqliteBatchStatement {
  sql: string;
  params?: unknown[];
}

export interface AsyncSqliteClient {
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  run(sql: string, ...params: unknown[]): Promise<AsyncSqliteRunResult>;
  exec(sql: string): Promise<void>;
  batch(statements: AsyncSqliteBatchStatement[]): Promise<void>;
  close?: () => void;
}

export type DbInstance = SqliteRemoteDatabase<typeof schema>;

interface NativeBetterSqliteStatement {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  raw(rawMode?: boolean): {
    all(...params: unknown[]): unknown[][];
    get(...params: unknown[]): unknown[] | undefined;
  };
}

interface NativeBetterSqliteDatabase {
  pragma(sql: string): unknown;
  exec(sql: string): unknown;
  prepare(sql: string): NativeBetterSqliteStatement;
  transaction<T extends (...args: never[]) => unknown>(fn: T): T;
  close(): void;
}

const globalForDb = globalThis as unknown as {
  __reelClientKey?: string;
  __reelRawClient?: AsyncSqliteClient;
  __reelDb?: DbInstance;
  __reelInitialized?: boolean;
  __reelInitPromise?: Promise<void> | null;
  __reelTursoFallback?: boolean;
};

function isCloudflareWorkerEnv(): boolean {
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return true;
  }
  const g = globalThis as unknown as { WebSocketPair?: unknown; caches?: unknown };
  return Boolean(
    process.env.CLOUDFLARE_WORKERS ||
      process.env.CF_PAGES ||
      process.env.WORKERS_ENV ||
      (typeof g.WebSocketPair !== "undefined" && !process.versions?.node)
  );
}

function isRemoteLibsqlUrl(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  return /^(libsql|https?|wss?):\/\//i.test(trimmed);
}

function resolveConnectionConfig(): {
  mode: "turso" | "local";
  url: string;
  authToken?: string;
} {
  if (!globalForDb.__reelTursoFallback) {
    const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
    const tursoToken = process.env.TURSO_AUTH_TOKEN?.trim() || undefined;
    if (tursoUrl && isRemoteLibsqlUrl(tursoUrl)) {
      return {
        mode: "turso",
        url: tursoUrl,
        authToken: tursoToken,
      };
    }

    const dbUrl = process.env.DATABASE_URL?.trim();
    if (dbUrl && isRemoteLibsqlUrl(dbUrl)) {
      return {
        mode: "turso",
        url: dbUrl,
        authToken: tursoToken || process.env.DATABASE_AUTH_TOKEN?.trim() || undefined,
      };
    }
  }
  const dbUrl = process.env.DATABASE_URL?.trim();

  if (isCloudflareWorkerEnv()) {
    throw new Error(
      "TURSO_DATABASE_URL is required on Cloudflare Workers. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Cloudflare Workers Variables and Secrets."
    );
  }

  const isReadOnly = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NETLIFY
  );
  const defaultPath = isReadOnly ? "/tmp/reel.db" : `${process.cwd()}/reel.db`;

  if (!dbUrl || isRemoteLibsqlUrl(dbUrl)) {
    return { mode: "local", url: defaultPath };
  }
  if (dbUrl === ":memory:" || dbUrl === "file::memory:") {
    return { mode: "local", url: ":memory:" };
  }
  if (dbUrl.startsWith("file:")) {
    const stripped = dbUrl.slice(5);
    if (isReadOnly && !stripped.startsWith("/tmp/")) {
      return { mode: "local", url: "/tmp/reel.db" };
    }
    return { mode: "local", url: stripped };
  }

  return { mode: "local", url: dbUrl };
}

function normalizeSqlArgs(params: unknown[]): InValue[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p as InValue;
  });
}

function libsqlRowToObject(columns: string[], row: Record<string, unknown> & { length?: number; [i: number]: unknown }): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    obj[col] = row[i] !== undefined ? row[i] : row[col];
  }
  return obj;
}

function libsqlRowToArray(columns: string[], row: Record<string, unknown> & { length?: number; [i: number]: unknown }): unknown[] {
  const arr: unknown[] = new Array(columns.length);
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i];
    arr[i] = row[i] !== undefined ? row[i] : row[col];
  }
  return arr;
}

function createLibsqlAsyncAdapter(client: LibsqlClient): {
  sqlite: AsyncSqliteClient;
  proxyCallback: (
    sql: string,
    params: unknown[],
    method: "run" | "all" | "values" | "get"
  ) => Promise<{ rows: unknown[] }>;
} {
  const sqlite: AsyncSqliteClient = {
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const res = await client.execute({ sql, args: normalizeSqlArgs(params) });
      return res.rows.map((r) =>
        libsqlRowToObject(res.columns, r as unknown as Record<string, unknown> & { length: number; [i: number]: unknown })
      ) as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const res = await client.execute({ sql, args: normalizeSqlArgs(params) });
      const first = res.rows[0];
      if (!first) return undefined;
      return libsqlRowToObject(
        res.columns,
        first as unknown as Record<string, unknown> & { length: number; [i: number]: unknown }
      ) as T;
    },
    async run(sql: string, ...params: unknown[]): Promise<AsyncSqliteRunResult> {
      const res = await client.execute({ sql, args: normalizeSqlArgs(params) });
      return {
        changes: res.rowsAffected ?? 0,
        lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      };
    },
    async exec(sql: string): Promise<void> {
      await client.executeMultiple(sql);
    },
    async batch(statements: AsyncSqliteBatchStatement[]): Promise<void> {
      if (statements.length === 0) return;
      const chunkSize = 250;
      for (let i = 0; i < statements.length; i += chunkSize) {
        const chunk = statements.slice(i, i + chunkSize).map((s) => ({
          sql: s.sql,
          args: normalizeSqlArgs(s.params ?? []),
        }));
        await client.batch(chunk, "write");
      }
    },
    close() {
      client.close();
    },
  };

  const proxyCallback = async (
    sql: string,
    params: unknown[],
    method: "run" | "all" | "values" | "get"
  ): Promise<{ rows: unknown[] }> => {
    const res = await client.execute({ sql, args: normalizeSqlArgs(params) });
    if (method === "run") {
      return { rows: [] };
    }
    if (method === "get") {
      const first = res.rows[0];
      if (!first) {
        return { rows: undefined as unknown as unknown[] };
      }
      return {
        rows: libsqlRowToArray(
          res.columns,
          first as unknown as Record<string, unknown> & { length: number; [i: number]: unknown }
        ),
      };
    }
    return {
      rows: res.rows.map((r) =>
        libsqlRowToArray(
          res.columns,
          r as unknown as Record<string, unknown> & { length: number; [i: number]: unknown }
        )
      ),
    };
  };

  return { sqlite, proxyCallback };
}

function getRuntimeRequire(): NodeRequire {
  const proc = process as unknown as {
    getBuiltinModule?: (id: string) => { createRequire?: typeof createRequire } | undefined;
  };
  const builtinModule = proc.getBuiltinModule?.("module");
  if (builtinModule?.createRequire) {
    return builtinModule.createRequire(`${process.cwd()}/package.json`);
  }
  return createRequire(`${process.cwd()}/package.json`);
}

function loadNativeBetterSqliteConstructor(): new (path: string) => NativeBetterSqliteDatabase {
  const req = getRuntimeRequire();
  const pkgName = ["better", "sqlite3"].join("-");
  return req(pkgName) as new (path: string) => NativeBetterSqliteDatabase;
}

function openNativeSqliteAt(targetPath: string): NativeBetterSqliteDatabase {
  if (targetPath !== ":memory:") {
    const req = getRuntimeRequire();
    const fs = req("node:fs") as typeof import("node:fs");
    const path = req("node:path") as typeof import("node:path");
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const Database = loadNativeBetterSqliteConstructor();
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

export function wrapNativeSqlite(nativeDb: NativeBetterSqliteDatabase): {
  sqlite: AsyncSqliteClient;
  proxyCallback: (
    sql: string,
    params: unknown[],
    method: "run" | "all" | "values" | "get"
  ) => Promise<{ rows: unknown[] }>;
} {
  const normalizeLocalParams = (params: unknown[]) =>
    params.map((p) => {
      if (p === undefined) return null;
      if (typeof p === "boolean") return p ? 1 : 0;
      return p;
    });

  const sqlite: AsyncSqliteClient = {
    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      return nativeDb.prepare(sql).all(...normalizeLocalParams(params)) as T[];
    },
    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      return nativeDb.prepare(sql).get(...normalizeLocalParams(params)) as T | undefined;
    },
    async run(sql: string, ...params: unknown[]): Promise<AsyncSqliteRunResult> {
      const res = nativeDb.prepare(sql).run(...normalizeLocalParams(params));
      return {
        changes: res.changes,
        lastInsertRowid: Number(res.lastInsertRowid),
      };
    },
    async exec(sql: string): Promise<void> {
      nativeDb.exec(sql);
    },
    async batch(statements: AsyncSqliteBatchStatement[]): Promise<void> {
      if (statements.length === 0) return;
      const tx = nativeDb.transaction(() => {
        for (const stmt of statements) {
          nativeDb.prepare(stmt.sql).run(...normalizeLocalParams(stmt.params ?? []));
        }
      });
      tx();
    },
    close() {
      nativeDb.close();
    },
  };

  const proxyCallback = async (
    sql: string,
    params: unknown[],
    method: "run" | "all" | "values" | "get"
  ): Promise<{ rows: unknown[] }> => {
    const normalized = normalizeLocalParams(params);
    const stmt = nativeDb.prepare(sql);
    if (method === "run") {
      stmt.run(...normalized);
      return { rows: [] };
    }
    if (method === "get") {
      const row = stmt.raw(true).get(...normalized);
      return { rows: row as unknown[] };
    }
    return { rows: stmt.raw(true).all(...normalized) };
  };

  return { sqlite, proxyCallback };
}

function createLocalAsyncAdapter(targetPath: string): {
  sqlite: AsyncSqliteClient;
  proxyCallback: (
    sql: string,
    params: unknown[],
    method: "run" | "all" | "values" | "get"
  ) => Promise<{ rows: unknown[] }>;
} {
  const candidates = Array.from(new Set([targetPath, "/tmp/reel.db", ":memory:"]));
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const nativeDb = openNativeSqliteAt(candidate);
      return wrapNativeSqlite(nativeDb);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to open local SQLite database");
}

export function buildSearchVector(
  title: string,
  originalTitle: string = "",
  category: string = ""
): string {
  return `${title} ${originalTitle} ${category}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CORE_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS titles (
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
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS titles_tmdb_type_idx ON titles(tmdb_id, type)`,
  `CREATE INDEX IF NOT EXISTS titles_tmdb_idx ON titles(tmdb_id)`,
  `CREATE INDEX IF NOT EXISTS titles_popularity_idx ON titles(popularity)`,
  `CREATE INDEX IF NOT EXISTS titles_popularity_desc_idx ON titles(popularity DESC)`,
  `CREATE INDEX IF NOT EXISTS titles_category_idx ON titles(category)`,
  `CREATE INDEX IF NOT EXISTS titles_status_pop_idx ON titles(status, popularity DESC)`,

  `CREATE TABLE IF NOT EXISTS ingest_runs (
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
  )`,
  `CREATE INDEX IF NOT EXISTS ingest_runs_kind_started_idx ON ingest_runs(kind, started_at)`,

  `CREATE TABLE IF NOT EXISTS source_cache (
    cache_key TEXT PRIMARY KEY,
    tmdb_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    torrents_json TEXT NOT NULL DEFAULT '[]',
    direct_json TEXT NOT NULL DEFAULT '[]',
    has_sources INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS source_cache_tmdb_type_idx ON source_cache(tmdb_id, type)`,
  `CREATE INDEX IF NOT EXISTS source_cache_playable_idx ON source_cache(has_sources, expires_at)`,

  `CREATE TABLE IF NOT EXISTS hosts (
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
  )`,

  `CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    tmdb_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS reports_host_idx ON reports(host_id)`,

  `CREATE TABLE IF NOT EXISTS watchlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    added_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS watchlist_device_title_idx ON watchlist(device_id, tmdb_id, type)`,
  `CREATE INDEX IF NOT EXISTS watchlist_device_idx ON watchlist(device_id)`,

  `CREATE TABLE IF NOT EXISTS progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    season INTEGER NOT NULL DEFAULT 0,
    episode INTEGER NOT NULL DEFAULT 0,
    seconds INTEGER NOT NULL DEFAULT 0,
    duration INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS progress_device_title_ep_idx ON progress(device_id, tmdb_id, type, season, episode)`,
  `CREATE INDEX IF NOT EXISTS progress_device_updated_idx ON progress(device_id, updated_at)`,
];

const FTS_TRIGGER_STATEMENTS: string[] = [
  `CREATE TRIGGER IF NOT EXISTS titles_ai AFTER INSERT ON titles BEGIN
    INSERT INTO titles_fts(rowid, title, original_title, category, search_vector)
    VALUES (new.id, new.title, new.original_title, new.category, new.search_vector);
  END`,
  `CREATE TRIGGER IF NOT EXISTS titles_ad AFTER DELETE ON titles BEGIN
    INSERT INTO titles_fts(titles_fts, rowid, title, original_title, category, search_vector)
    VALUES ('delete', old.id, old.title, old.original_title, old.category, old.search_vector);
  END`,
  `CREATE TRIGGER IF NOT EXISTS titles_au AFTER UPDATE OF title, original_title, category, search_vector ON titles BEGIN
    INSERT INTO titles_fts(titles_fts, rowid, title, original_title, category, search_vector)
    VALUES ('delete', old.id, old.title, old.original_title, old.category, old.search_vector);
    INSERT INTO titles_fts(rowid, title, original_title, category, search_vector)
    VALUES (new.id, new.title, new.original_title, new.category, new.search_vector);
  END`,
];

async function ensureTitlesColumns(sqlite: AsyncSqliteClient): Promise<void> {
  const rows = await sqlite.all<{ name: string }>("PRAGMA table_info(titles)");
  const existing = new Set(rows.map((r) => r.name));
  const additions: Array<[string, string]> = [
    ["original_title", "TEXT NOT NULL DEFAULT ''"],
    ["popularity", "REAL NOT NULL DEFAULT 0"],
    ["genres", "TEXT NOT NULL DEFAULT '[]'"],
    ["hydrated_at", "INTEGER"],
    ["category", "TEXT NOT NULL DEFAULT 'movie'"],
    ["status", "TEXT NOT NULL DEFAULT 'active'"],
    ["search_vector", "TEXT NOT NULL DEFAULT ''"],
  ];
  const alterStatements: AsyncSqliteBatchStatement[] = [];
  for (const [col, def] of additions) {
    if (!existing.has(col)) {
      alterStatements.push({ sql: `ALTER TABLE titles ADD COLUMN ${col} ${def}` });
    }
  }
  if (alterStatements.length > 0) {
    await sqlite.batch(alterStatements);
  }
}

export async function ensureFtsAndIndexes(sqlite: AsyncSqliteClient): Promise<void> {
  const ftsRow = await sqlite.get<{ ok: number }>(
    "SELECT 1 as ok FROM sqlite_master WHERE type='table' AND name='titles_fts'"
  );
  const ftsExisted = Boolean(ftsRow?.ok);

  const indexStatements: AsyncSqliteBatchStatement[] = [
    { sql: "CREATE INDEX IF NOT EXISTS titles_tmdb_idx ON titles(tmdb_id)" },
    { sql: "CREATE INDEX IF NOT EXISTS titles_popularity_idx ON titles(popularity)" },
    { sql: "CREATE INDEX IF NOT EXISTS titles_popularity_desc_idx ON titles(popularity DESC)" },
    { sql: "CREATE INDEX IF NOT EXISTS titles_category_idx ON titles(category)" },
    { sql: "CREATE INDEX IF NOT EXISTS titles_status_pop_idx ON titles(status, popularity DESC)" },
  ];
  await sqlite.batch(indexStatements);

  if (!ftsExisted) {
    try {
      await sqlite.run(
        `CREATE VIRTUAL TABLE IF NOT EXISTS titles_fts USING fts5(
          title,
          original_title,
          category,
          search_vector,
          content='titles',
          content_rowid='id',
          tokenize='trigram'
        )`
      );
    } catch {
      await sqlite.run(
        `CREATE VIRTUAL TABLE IF NOT EXISTS titles_fts USING fts5(
          title,
          original_title,
          category,
          search_vector,
          content='titles',
          content_rowid='id',
          tokenize='unicode61'
        )`
      );
    }
  }

  await sqlite.batch(FTS_TRIGGER_STATEMENTS.map((sql) => ({ sql })));

  let needsRebuild = !ftsExisted;
  if (!needsRebuild) {
    try {
      const titlesCount = (
        await sqlite.get<{ c: number }>("SELECT COUNT(*) as c FROM titles")
      )?.c ?? 0;
      const ftsDocCount = (
        await sqlite.get<{ c: number }>("SELECT COUNT(*) as c FROM titles_fts_docsize")
      )?.c ?? 0;
      if (titlesCount !== ftsDocCount) {
        needsRebuild = true;
      }
    } catch {
      needsRebuild = true;
    }
  }

  if (needsRebuild) {
    await sqlite.run("INSERT INTO titles_fts(titles_fts) VALUES('rebuild')");
  }
}

export async function seedHostsIdempotent(sqlite: AsyncSqliteClient): Promise<void> {
  const statements: AsyncSqliteBatchStatement[] = SeedHostDefinitions.map((host) => ({
    sql: `INSERT INTO hosts (
        name, base_url, movie_template, tv_template, ad_free, weight,
        up_count, down_count, consecutive_fails, disabled, last_checked_at, last_ok_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, NULL)
      ON CONFLICT(name) DO UPDATE SET
        base_url = excluded.base_url,
        movie_template = excluded.movie_template,
        tv_template = excluded.tv_template,
        ad_free = excluded.ad_free,
        weight = excluded.weight`,
    params: [
      host.name,
      host.baseUrl,
      host.movieTemplate,
      host.tvTemplate,
      host.adFree ? 1 : 0,
      host.weight,
    ],
  }));

  statements.push({
    sql: "UPDATE hosts SET disabled = 1 WHERE name = ?",
    params: ["embedwave.cc"],
  });

  await sqlite.batch(statements);
}

export async function seedCatalogIfEmpty(sqlite: AsyncSqliteClient): Promise<void> {
  const existingRows = await sqlite.all<{
    tmdb_id: number;
    type: string;
    search_vector: string;
    popularity: number;
    hydrated_at: number | null;
    poster_path: string | null;
    backdrop_path: string | null;
  }>(
    "SELECT tmdb_id, type, search_vector, popularity, hydrated_at, poster_path, backdrop_path FROM titles WHERE status = 'active' LIMIT 500"
  );

  const existingByKey = new Map(
    existingRows.map((r) => [`${r.type}:${r.tmdb_id}`, r])
  );

  const now = Date.now();
  const upsertSql = `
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
  `;

  const statements: AsyncSqliteBatchStatement[] = [];
  for (const item of SEED_CATALOG) {
    const existing = existingByKey.get(`${item.type}:${item.id}`);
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
    statements.push({
      sql: upsertSql,
      params: [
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
        now,
      ],
    });
  }

  const emptyVecRows = await sqlite.all<{
    id: number;
    title: string;
    original_title: string;
    category: string;
  }>("SELECT id, title, original_title, category FROM titles WHERE search_vector = '' LIMIT 500");

  for (const r of emptyVecRows) {
    statements.push({
      sql: "UPDATE titles SET search_vector = ? WHERE id = ?",
      params: [
        buildSearchVector(r.title, r.original_title || r.title, r.category),
        r.id,
      ],
    });
  }

  if (statements.length > 0) {
    await sqlite.batch(statements);
    await sqlite.run("INSERT INTO titles_fts(titles_fts) VALUES('rebuild')");
  }
}

async function bootstrapSchemaAndSeed(sqlite: AsyncSqliteClient): Promise<void> {
  if (globalForDb.__reelInitialized) return;
  if (globalForDb.__reelInitPromise) {
    await globalForDb.__reelInitPromise;
    return;
  }

  const initTask = (async () => {
    // Fast single-roundtrip probe when DB is already provisioned & seeded (e.g. cold Worker isolate)
    const fastProbe = await sqlite
      .get<{ hostCount: number; titleCount: number; hasFts: number; hasSourceCache: number }>(
        `SELECT
          (SELECT COUNT(*) FROM hosts) AS hostCount,
          (SELECT COUNT(*) FROM titles) AS titleCount,
          (SELECT CASE WHEN EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='titles_fts') THEN 1 ELSE 0 END) AS hasFts,
          (SELECT CASE WHEN EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_cache') THEN 1 ELSE 0 END) AS hasSourceCache`
      )
      .catch(() => null);

    if (
      fastProbe &&
      fastProbe.hasFts === 1 &&
      fastProbe.hasSourceCache === 1 &&
      fastProbe.hostCount >= SeedHostDefinitions.length &&
      fastProbe.titleCount >= SEED_CATALOG.length
    ) {
      globalForDb.__reelInitialized = true;
      return;
    }

    await sqlite.batch(CORE_SCHEMA_STATEMENTS.map((sql) => ({ sql })));
    await ensureTitlesColumns(sqlite);
    await ensureFtsAndIndexes(sqlite);
    await seedHostsIdempotent(sqlite);
    await seedCatalogIfEmpty(sqlite);
    globalForDb.__reelInitialized = true;
  })().finally(() => {
    globalForDb.__reelInitPromise = null;
  });

  globalForDb.__reelInitPromise = initTask;
  await initTask;
}

function getOrCreateClients(): { sqlite: AsyncSqliteClient; db: DbInstance } {
  const cfg = resolveConnectionConfig();
  const clientKey = `${cfg.mode}:${cfg.url}:${cfg.authToken ?? ""}`;

  if (
    globalForDb.__reelClientKey !== clientKey ||
    !globalForDb.__reelRawClient ||
    !globalForDb.__reelDb
  ) {
    if (globalForDb.__reelRawClient?.close) {
      try {
        globalForDb.__reelRawClient.close();
      } catch {
        // Ignore close errors
      }
    }

    const adapter =
      cfg.mode === "turso"
        ? createLibsqlAsyncAdapter(
            createWebLibsqlClient({
              url: cfg.url,
              authToken: cfg.authToken,
            })
          )
        : createLocalAsyncAdapter(cfg.url);

    globalForDb.__reelClientKey = clientKey;
    globalForDb.__reelRawClient = adapter.sqlite;
    globalForDb.__reelDb = drizzle(adapter.proxyCallback, { schema });
    globalForDb.__reelInitialized = false;
    globalForDb.__reelInitPromise = null;
  }

  return {
    sqlite: globalForDb.__reelRawClient,
    db: globalForDb.__reelDb,
  };
}

export async function getSqlite(): Promise<AsyncSqliteClient> {
  const { sqlite } = getOrCreateClients();
  try {
    await bootstrapSchemaAndSeed(sqlite);
    return sqlite;
  } catch (err) {
    if (!isCloudflareWorkerEnv() && !globalForDb.__reelTursoFallback && globalForDb.__reelClientKey?.startsWith("turso:")) {
      console.warn("[db] Remote Turso bootstrap failed, falling back to local SQLite:", (err as Error)?.message || err);
      globalForDb.__reelTursoFallback = true;
      const fallbackClients = getOrCreateClients();
      await bootstrapSchemaAndSeed(fallbackClients.sqlite);
      return fallbackClients.sqlite;
    }
    throw err;
  }
}

export async function getDb(): Promise<DbInstance> {
  const { sqlite, db } = getOrCreateClients();
  try {
    await bootstrapSchemaAndSeed(sqlite);
    return db;
  } catch (err) {
    if (!isCloudflareWorkerEnv() && !globalForDb.__reelTursoFallback && globalForDb.__reelClientKey?.startsWith("turso:")) {
      console.warn("[db] Remote Turso bootstrap failed, falling back to local SQLite:", (err as Error)?.message || err);
      globalForDb.__reelTursoFallback = true;
      const fallbackClients = getOrCreateClients();
      await bootstrapSchemaAndSeed(fallbackClients.sqlite);
      return fallbackClients.db;
    }
    throw err;
  }
}

export function resetDbForTests(): void {
  if (globalForDb.__reelRawClient?.close) {
    try {
      globalForDb.__reelRawClient.close();
    } catch {
      // Ignore close errors
    }
  }
  globalForDb.__reelClientKey = undefined;
  globalForDb.__reelRawClient = undefined;
  globalForDb.__reelDb = undefined;
  globalForDb.__reelInitialized = false;
  globalForDb.__reelInitPromise = null;
  globalForDb.__reelTursoFallback = false;
}
