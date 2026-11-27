import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSearchVector, getSqlite } from "./db";
import { scoreCandidate, searchLocalCatalog } from "./search";

test("scoreCandidate honors exact (1000), starts-with (500), similarity>=0.3 (0-400), popularity/100, and hydrated boost", () => {
  const exactHydrated = scoreCandidate("inception", {
    title: "Inception",
    originalTitle: "Inception",
    popularity: 200,
    hydratedAt: 1700000000,
  });
  assert.equal(exactHydrated.matched, true);
  assert.ok(exactHydrated.score >= 1450);

  const startsWith = scoreCandidate("incept", {
    title: "Inception",
    originalTitle: "Inception",
    popularity: 100,
    hydratedAt: null,
  });
  assert.equal(startsWith.matched, true);
  assert.ok(startsWith.score >= 500 && startsWith.score < 1000);

  const typo = scoreCandidate("intersteller", {
    title: "Interstellar",
    originalTitle: "Interstellar",
    popularity: 255,
    hydratedAt: 1700000000,
  });
  assert.equal(typo.matched, true);
  assert.ok(typo.similarity >= 0.3);
});

test("searchLocalCatalog handles typos ('intersteller', 'spiritted away'), min 2 chars, category fallback, and excludes removed rows", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "reel-search-"));
  const dbFile = path.join(tmpDir, "search.db");
  const prevUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${dbFile}`;

  // Reset cached DB handle for isolated test DB
  const resetDbGlobals = () => {
    const g = globalThis as unknown as {
      __reelSqlite?: { close: () => void };
      __reelDb?: unknown;
      __reelInitialized?: boolean;
    };
    if (g.__reelSqlite) {
      try {
        g.__reelSqlite.close();
      } catch {
        // ignore
      }
    }
    g.__reelSqlite = undefined;
    g.__reelDb = undefined;
    g.__reelInitialized = false;
  };
  resetDbGlobals();

  const sqlite = getSqlite();

  // Add an active and a removed title to verify removed exclusion
  sqlite
    .prepare(
      `INSERT INTO titles (tmdb_id, type, title, original_title, year, popularity, category, status, search_vector, updated_at)
       VALUES (999001, 'movie', 'Removed Ghost Film', 'Removed Ghost Film', '2020', 500, 'horror', 'removed', ?, ?)`
    )
    .run(buildSearchVector("Removed Ghost Film", "", "horror"), Date.now());

  // 1-char query returns empty results + 3 trending fallbacks in same category
  const tooShort = searchLocalCatalog({ query: "i", category: "animation" });
  assert.equal(tooShort.results.length, 0);
  assert.equal(tooShort.fallbackTrending.length, 3);
  assert.equal(tooShort.fallbackTrending[0].category, "animation");

  // Typo query 1: "intersteller"
  const inter = searchLocalCatalog({ query: "intersteller" });
  assert.ok(inter.results.length >= 1);
  assert.equal(inter.results[0].title, "Interstellar");
  assert.deepEqual(
    Object.keys(inter.results[0]).sort(),
    ["category", "id", "poster", "title", "type", "year"]
  );

  // Typo query 2: "spiritted away"
  const spir = searchLocalCatalog({ query: "spiritted away" });
  assert.ok(spir.results.length >= 1);
  assert.equal(spir.results[0].title, "Spirited Away");

  // Removed row must not appear
  const removedSearch = searchLocalCatalog({ query: "Removed Ghost Film" });
  assert.equal(
    removedSearch.results.some((r) => r.id === 999001),
    false
  );

  resetDbGlobals();
  if (prevUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = prevUrl;

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
