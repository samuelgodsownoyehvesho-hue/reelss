import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHolidayCardShareMessage,
  buildHolidayCardSharePath,
  CHRISTMAS_MOVIES,
  filterChristmasMovies,
  findChristmasMovie,
  getHolidayCardTheme,
  HOLIDAY_CARD_THEMES,
  pickRotatingChristmasPicks,
} from "./christmas";

test("CHRISTMAS_MOVIES has verified unique TMDB & IMDb identifiers and art", () => {
  assert.ok(CHRISTMAS_MOVIES.length >= 16, "should curate a rich holiday lineup");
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

test("holiday card theme lookup and share URL/message builders format cleanly", () => {
  const fallbackTheme = getHolidayCardTheme("nonexistent");
  assert.equal(fallbackTheme.id, HOLIDAY_CARD_THEMES[0].id);

  const path = buildHolidayCardSharePath({
    themeId: "fireside-reel",
    movieId: 508965,
    recipient: "Maya",
    sender: "Alex",
    message: "Cozy film night awaits.",
  });
  assert.ok(path.startsWith("/genre/christmas?"));
  assert.ok(path.includes("card=fireside-reel"));
  assert.ok(path.includes("movie=508965"));
  assert.ok(path.includes("to=Maya"));
  assert.ok(path.endsWith("#holiday-cards"));

  const msg = buildHolidayCardShareMessage({
    recipient: "Maya",
    sender: "Alex",
    message: "Cozy film night awaits.",
    movie: { id: 508965, title: "Klaus", year: "2019" },
    origin: "https://reel.example.com/",
    themeId: "fireside-reel",
  });
  assert.ok(msg.includes("For Maya,"));
  assert.ok(msg.includes("Klaus (2019)"));
  assert.ok(msg.includes("https://reel.example.com/title/movie/508965"));
  assert.ok(msg.includes("— Alex"));
});
