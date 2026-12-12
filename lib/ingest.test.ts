import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import Database from "better-sqlite3";
import { ensureFtsAndIndexes, wrapNativeSqlite, type AsyncSqliteClient } from "./db";
import {
  buildExportUrl,
  downloadExportWithFallback,
  parseExportLine,
  pruneOldExports,
  streamIngestNdjsonFile,
} from "./ingest";

async function createTestSqlite(): Promise<AsyncSqliteClient> {
  const nativeDb = new Database(":memory:");
  nativeDb.exec(`
    CREATE TABLE titles (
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
    CREATE UNIQUE INDEX titles_tmdb_type_idx ON titles(tmdb_id, type);
  `);
  const { sqlite } = wrapNativeSqlite(nativeDb as unknown as Parameters<typeof wrapNativeSqlite>[0]);
  await ensureFtsAndIndexes(sqlite);
  return sqlite;
}

test("parseExportLine skips adult=true, video=true, and malformed rows", () => {
  assert.equal(parseExportLine("", "movie").skip, true);
  assert.equal(parseExportLine("{bad json", "movie").skip, true);
  assert.equal(
    parseExportLine(
      JSON.stringify({ id: 1, title: "Adult Film", adult: true, video: false, popularity: 10 }),
      "movie"
    ).skip,
    true
  );
  assert.equal(
    parseExportLine(
      JSON.stringify({ id: 2, title: "Bonus Video", adult: false, video: true, popularity: 10 }),
      "movie"
    ).skip,
    true
  );

  const ok = parseExportLine(
    JSON.stringify({
      id: 157336,
      title: "Interstellar",
      original_title: "Interstellar",
      popularity: 255.4,
      adult: false,
      video: false,
    }),
    "movie"
  );
  assert.equal(ok.skip, false);
  assert.equal(ok.tmdbId, 157336);
  assert.equal(ok.title, "Interstellar");
  assert.equal(ok.popularity, 255.4);
});

test("streamIngestNdjsonFile streams gzipped NDJSON, upserts idempotently, and reconciles removed titles", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reel-ingest-"));
  const gzPath = path.join(tmpDir, "movie_ids_test.json.gz");

  const lines = [
    JSON.stringify({ id: 10, title: "Alpha", original_title: "Alpha", popularity: 12.5, adult: false, video: false }),
    JSON.stringify({ id: 11, title: "Skip Adult", adult: true, video: false, popularity: 99 }),
    JSON.stringify({ id: 12, title: "Skip Video", adult: false, video: true, popularity: 99 }),
    JSON.stringify({ id: 20, title: "Beta", original_title: "Beta Orig", popularity: 88.2, adult: false, video: false }),
  ].join("\n");

  fs.writeFileSync(gzPath, zlib.gzipSync(Buffer.from(lines, "utf8")));

  const db = await createTestSqlite();
  // Seed stale title 999 that should become status='removed' on reconcile
  await db.run(
    `INSERT INTO titles (tmdb_id, type, title, popularity, status, updated_at)
     VALUES (999, 'movie', 'Old Removed Movie', 5, 'active', 1000)`
  );

  const stats = await streamIngestNdjsonFile(gzPath, "movie", db, {
    batchSize: 2,
    reconcile: true,
    exportDate: "11_25_2026",
  });

  assert.equal(stats.rowsRead, 4);
  assert.equal(stats.rowsSkipped, 2);
  assert.equal(stats.rowsUpserted, 2);
  assert.equal(stats.rowsMarkedRemoved, 1);

  const removedRow = (await db.get<{ status: string }>(
    "SELECT status FROM titles WHERE tmdb_id = 999"
  ))!;
  assert.equal(removedRow.status, "removed");

  // Re-run with Alpha updated popularity and 999 restored
  const lines2 = [
    JSON.stringify({ id: 10, title: "Alpha", original_title: "Alpha", popularity: 45.0, adult: false, video: false }),
    JSON.stringify({ id: 999, title: "Old Removed Movie", popularity: 15.0, adult: false, video: false }),
  ].join("\n");
  fs.writeFileSync(gzPath, zlib.gzipSync(Buffer.from(lines2, "utf8")));

  await streamIngestNdjsonFile(gzPath, "movie", db, {
    batchSize: 2,
    reconcile: false,
    exportDate: "11_26_2026",
  });

  const alpha = (await db.get<{ popularity: number }>(
    "SELECT popularity FROM titles WHERE tmdb_id = 10"
  ))!;
  assert.equal(alpha.popularity, 45.0);

  const restored = (await db.get<{ status: string }>(
    "SELECT status FROM titles WHERE tmdb_id = 999"
  ))!;
  assert.equal(restored.status, "active");

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("downloadExportWithFallback falls back to previous days and pruneOldExports keeps last 3 files", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reel-prune-"));

  for (let i = 1; i <= 5; i += 1) {
    const f = path.join(tmpDir, `movie_ids_11_0${i}_2026.json.gz`);
    fs.writeFileSync(f, zlib.gzipSync(Buffer.from('{"id":1,"title":"A"}\n')));
    const t = new Date(Date.now() - (10 - i) * 1000);
    fs.utimesSync(f, t, t);
  }

  const removed = pruneOldExports(tmpDir, "movie", 3);
  assert.equal(removed.length, 2);
  const remaining = fs.readdirSync(tmpDir);
  assert.equal(remaining.length, 3);

  const baseDate = new Date("2026-11-26T12:00:00Z");
  const expectedYesterday = buildExportUrl(
    "movie",
    new Date(baseDate.getTime() - 86_400_000)
  );
  const gzBytes = zlib.gzipSync(
    Buffer.from(JSON.stringify({ id: 1, title: "Fallback" }) + "\n")
  );

  let attempts = 0;
  const fakeFetch: typeof fetch = async (input) => {
    attempts += 1;
    const urlStr = String(input);
    if (urlStr === buildExportUrl("movie", baseDate)) {
      return new Response("Not found", { status: 404 });
    }
    assert.equal(urlStr, expectedYesterday);
    return new Response(gzBytes, { status: 200 });
  };

  const outDir = path.join(tmpDir, "dl");
  const res = await downloadExportWithFallback("movie", {
    baseDate,
    maxFallbackDays: 3,
    exportDir: outDir,
    fetcher: fakeFetch,
  });

  assert.equal(attempts, 2);
  assert.equal(res.exportDate, "11_25_2026");
  assert.ok(fs.existsSync(res.filePath));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
