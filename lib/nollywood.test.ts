import test from "node:test";
import assert from "node:assert/strict";
import {
  dedupeNollywoodTitles,
  hashSubjectIdToSafeInt,
  isNollywoodSearchQuery,
  movieboxItemToNormalizedTitle,
} from "./nollywood";
import { getGenreBySlug } from "./format";

test("hashSubjectIdToSafeInt produces deterministic 31-bit positive integers without collisions", () => {
  const idA = "3548010662540495040";
  const idB = "3548010662540495041";
  const idC = "6362380029225487048";

  const hashA1 = hashSubjectIdToSafeInt(idA);
  const hashA2 = hashSubjectIdToSafeInt(idA);
  const hashB = hashSubjectIdToSafeInt(idB);
  const hashC = hashSubjectIdToSafeInt(idC);

  assert.equal(hashA1, hashA2);
  assert.ok(Number.isSafeInteger(hashA1) && hashA1 >= 10000 && hashA1 <= 0x7fffffff);
  assert.ok(Number.isSafeInteger(hashB) && hashB >= 10000 && hashB <= 0x7fffffff);
  assert.ok(Number.isSafeInteger(hashC) && hashC >= 10000 && hashC <= 0x7fffffff);
  assert.notEqual(hashA1, hashB);
  assert.notEqual(hashA1, hashC);
});

test("movieboxItemToNormalizedTitle preserves full subjectId, metadata, and Nollywood genre tag", () => {
  const norm = movieboxItemToNormalizedTitle({
    subjectId: "3548010662540495040",
    title: "A Tribe Called Judah",
    year: "2023",
    poster: "https://pbcdnw.aoneroom.com/image/sample.jpg",
    subjectType: 1,
    type: "movie",
    rating: 6.4,
    genre: "Comedy,Drama",
    overview: "Five brothers plot a heist to save their mother.",
    durationSeconds: 7800,
    countryName: "Nigeria",
  });

  assert.equal(norm.subjectId, "3548010662540495040");
  assert.equal(norm.type, "movie");
  assert.equal(norm.title, "A Tribe Called Judah");
  assert.equal(norm.year, "2023");
  assert.equal(norm.rating, 6.4);
  assert.equal(norm.runtime, 130);
  assert.equal(norm.category, "nollywood");
  assert.ok(norm.genres.some((g) => g.name.toLowerCase() === "nollywood"));
  assert.ok(norm.genres.some((g) => g.name.toLowerCase() === "comedy"));
});

test("dedupeNollywoodTitles removes duplicate type+subjectId entries cleanly", () => {
  const a = movieboxItemToNormalizedTitle({
    subjectId: "6362380029225487048",
    title: "Jagun Jagun 2",
    year: "2026",
    poster: null,
    subjectType: 1,
    type: "movie",
  });
  const b = movieboxItemToNormalizedTitle({
    subjectId: "6362380029225487048",
    title: "Jagun Jagun 2",
    year: "2026",
    poster: null,
    subjectType: 1,
    type: "movie",
  });
  const c = movieboxItemToNormalizedTitle({
    subjectId: "4711765984854559208",
    title: "Blood Sisters",
    year: "2022",
    poster: null,
    subjectType: 2,
    type: "tv",
  });

  const deduped = dedupeNollywoodTitles([a, b, c]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].title, "Jagun Jagun 2");
  assert.equal(deduped[1].title, "Blood Sisters");
});

test("isNollywoodSearchQuery matches Nollywood and Nigerian film queries without false positives", () => {
  assert.equal(isNollywoodSearchQuery("nollywood"), true);
  assert.equal(isNollywoodSearchQuery("Latest Nollywood"), true);
  assert.equal(isNollywoodSearchQuery("Nigerian movies"), true);
  assert.equal(isNollywoodSearchQuery("yoruba movie"), true);
  assert.equal(isNollywoodSearchQuery("Inception"), false);
  assert.equal(isNollywoodSearchQuery("Solo Leveling"), false);
});

test("getGenreBySlug recognizes nollywood collection", () => {
  const genre = getGenreBySlug("nollywood");
  assert.ok(genre);
  assert.equal(genre.slug, "nollywood");
  assert.equal(genre.name, "Nollywood");
});
