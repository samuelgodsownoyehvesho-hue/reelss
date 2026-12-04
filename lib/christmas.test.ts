import test from "node:test";
import assert from "node:assert/strict";
import {
  CHRISTMAS_MOVIES,
  filterChristmasMovies,
  findChristmasMovie,
  pickRotatingChristmasPicks,
} from "./christmas";

test("CHRISTMAS_MOVIES has verified unique TMDB & IMDb identifiers, art, and Home Alone trilogy", () => {
  assert.ok(CHRISTMAS_MOVIES.length >= 18, "should curate a rich holiday lineup");
  const seenIds = new Set<number>();
  for (const movie of CHRISTMAS_MOVIES) {
    assert.ok(movie.id > 0, `invalid tmdb id for ${movie.title}`);
    assert.ok(!seenIds.has(movie.id), `duplicate movie id ${movie.id}`);
    seenIds.add(movie.id);
    assert.match(movie.imdbId ?? "", /^tt\d{6,10}$/, `invalid imdbId on ${movie.title}`);
    assert.ok(movie.poster?.startsWith("https://"), `missing poster on ${movie.title}`);
    assert.ok(movie.overview.length > 20, `missing overview on ${movie.title}`);
    assert.ok(movie.curatedNote.length > 15, `missing curated note on ${movie.title}`);
  }

  assert.equal(findChristmasMovie("movie", 771)?.title, "Home Alone");
  assert.equal(
    findChristmasMovie("movie", 772)?.title,
    "Home Alone 2: Lost in New York"
  );
  assert.equal(findChristmasMovie("movie", 9714)?.title, "Home Alone 3");
});

test("filterChristmasMovies filters by mood and preserves full list for 'all'", () => {
  const all = filterChristmasMovies(CHRISTMAS_MOVIES, "all");
  assert.equal(all.length, CHRISTMAS_MOVIES.length);

  for (const mood of ["classics", "family", "romance", "action"] as const) {
    const subset = filterChristmasMovies(CHRISTMAS_MOVIES, mood);
    assert.ok(subset.length >= 3, `expected >= 3 titles for mood ${mood}`);
    assert.ok(subset.every((m) => m.mood === mood));
  }
});

test("pickRotatingChristmasPicks rotates picks deterministically per seed without duplicates", () => {
  const pickA = pickRotatingChristmasPicks(CHRISTMAS_MOVIES, 101, 12);
  const pickB = pickRotatingChristmasPicks(CHRISTMAS_MOVIES, 909, 12);

  assert.equal(pickA.length, 12);
  assert.equal(pickB.length, 12);
  assert.equal(new Set(pickA.map((m) => m.id)).size, 12);
  assert.equal(new Set(pickB.map((m) => m.id)).size, 12);
  assert.notDeepEqual(
    pickA.map((m) => m.id),
    pickB.map((m) => m.id)
  );
});

test("findChristmasMovie resolves movie entries and rejects tv lookups", () => {
  const klaus = findChristmasMovie("movie", 508965);
  assert.ok(klaus);
  assert.equal(klaus.title, "Klaus");
  assert.equal(findChristmasMovie("tv", 508965), null);
  assert.equal(findChristmasMovie("movie", 99999999), null);
});
