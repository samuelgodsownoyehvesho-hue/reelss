import test from "node:test";
import assert from "node:assert/strict";
import { matchTmdbAllowlist } from "./tmdb-allowlist";
import { resolveTmdbImage } from "./images";
import {
  cinemetaItemToNormalizedTitle,
  fetchCinemetaTitleDetail,
} from "./cinemeta";
import { rotateAndMixList, toRelativeTmdbPath } from "./tmdb";

test("matchTmdbAllowlist permits only allowlisted paths and assigns revalidate TTL", () => {
  assert.deepEqual(matchTmdbAllowlist(["trending", "movie", "day"]), {
    allowed: true,
    path: "trending/movie/day",
    revalidate: 3600,
  });
  assert.deepEqual(matchTmdbAllowlist(["movie", "27205", "credits"]), {
    allowed: true,
    path: "movie/27205/credits",
    revalidate: 86400,
  });
  assert.deepEqual(matchTmdbAllowlist(["search", "multi"]), {
    allowed: true,
    path: "search/multi",
    revalidate: 3600,
  });
  assert.deepEqual(matchTmdbAllowlist(["configuration"]), {
    allowed: true,
    path: "configuration",
    revalidate: 86400,
  });

  assert.equal(matchTmdbAllowlist(["account", "123"]).allowed, false);
  assert.equal(matchTmdbAllowlist(["movie", "0"]).allowed, false);
  assert.equal(matchTmdbAllowlist(["..", "secret"]).allowed, false);
  assert.equal(matchTmdbAllowlist(["tv", "1396", "season", "1"]).allowed, false);
});

test("resolveTmdbImage emits w342/w500/w1280 URLs, gates /demo behind COVERS=ai, and uses deterministic gradients", () => {
  const prevCovers = process.env.COVERS;
  delete process.env.COVERS;

  const card = resolveTmdbImage("/abc123.jpg", "card", 27205);
  assert.equal(card.src, "https://image.tmdb.org/t/p/w342/abc123.jpg");
  assert.match(card.blurDataURL, /^data:image\/svg\+xml/);

  const detail = resolveTmdbImage("/det.jpg", "detail", 27205);
  assert.equal(detail.src, "https://image.tmdb.org/t/p/w500/det.jpg");

  const hero = resolveTmdbImage("/hero.jpg", "hero", 27205);
  assert.equal(hero.src, "https://image.tmdb.org/t/p/w1280/hero.jpg");

  const aiBlocked = resolveTmdbImage("/demo/scifi.jpg", "card", 27205);
  assert.equal(aiBlocked.src, null);

  process.env.COVERS = "ai";
  const aiAllowed = resolveTmdbImage("/demo/scifi.jpg", "card", 27205);
  assert.equal(aiAllowed.src, "/demo/scifi.jpg");

  if (prevCovers === undefined) delete process.env.COVERS;
  else process.env.COVERS = prevCovers;

  const empty1 = resolveTmdbImage(null, "card", 157336);
  const empty2 = resolveTmdbImage(null, "card", 157336);
  assert.equal(empty1.src, null);
  assert.equal(empty1.gradient, empty2.gradient);
});

test("toRelativeTmdbPath preserves external non-TMDB URLs and normalizes TMDB URLs", () => {
  assert.equal(
    toRelativeTmdbPath("https://image.tmdb.org/t/p/w500/poster.jpg"),
    "/poster.jpg"
  );
  assert.equal(
    toRelativeTmdbPath("https://images.metahub.space/poster/medium/tt18224594/img"),
    "https://images.metahub.space/poster/medium/tt18224594/img"
  );
  assert.equal(
    toRelativeTmdbPath("https://pbcdn.aoneroom.com/image/cover.jpg"),
    "https://pbcdn.aoneroom.com/image/cover.jpg"
  );
  assert.equal(toRelativeTmdbPath("abc.jpg"), "/abc.jpg");
  assert.equal(toRelativeTmdbPath(null), null);
});

test("rotateAndMixList deterministically rotates items across different seeds without duplicates", () => {
  const pool = Array.from({ length: 20 }, (_, i) => ({ id: i + 1 }));
  const r1 = rotateAndMixList(pool, 1001, 12);
  const r2 = rotateAndMixList(pool, 1002, 12);
  assert.equal(r1.length, 12);
  assert.equal(r2.length, 12);
  assert.equal(new Set(r1.map((x) => x.id)).size, 12);
  assert.notDeepEqual(
    r1.map((x) => x.id),
    r2.map((x) => x.id)
  );
});

test("cinemetaItemToNormalizedTitle preserves IMDb IDs, TMDB IDs, and external posters", () => {
  const mapped = cinemetaItemToNormalizedTitle({
    id: "tt18224594",
    imdb_id: "tt18224594",
    moviedb_id: 171802,
    name: "Blade Runner 2099",
    type: "series",
    releaseInfo: "2026-",
    genres: ["Sci-Fi", "Drama"],
    poster: "https://images.metahub.space/poster/medium/tt18224594/img",
    background: "https://images.metahub.space/background/medium/tt18224594/img",
    imdbRating: "8.1",
  });

  assert.equal(mapped.id, 171802);
  assert.equal(mapped.imdbId, "tt18224594");
  assert.equal(mapped.type, "tv");
  assert.equal(mapped.year, "2026");
  assert.equal(
    resolveTmdbImage(mapped.poster, "card", mapped.id).src,
    "https://images.metahub.space/poster/medium/tt18224594/img"
  );
});

test("fetchCinemetaTitleDetail extracts TV seasons/episodes and ignores unreachable DB", async () => {
  const originalFetch = globalThis.fetch;
  const prevTurso = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = "https://invalid.turso.local";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        meta: {
          id: "tt0903747",
          imdb_id: "tt0903747",
          moviedb_id: 1396,
          name: "Breaking Bad",
          type: "series",
          releaseInfo: "2008-2013",
          cast: ["Bryan Cranston", "Aaron Paul"],
          videos: [
            { season: 2, episode: 1, title: "Seven Thirty-Seven" },
            { season: 1, episode: 2, title: "Cat's in the Bag..." },
            { season: 1, episode: 1, title: "Pilot" },
          ],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )) as typeof fetch;

  try {
    const detail = await fetchCinemetaTitleDetail("tv", "tt0903747");
    assert.ok(detail);
    assert.equal(detail.id, 1396);
    assert.equal(detail.title, "Breaking Bad");
    assert.equal(detail.seasons.length, 2);
    assert.deepEqual(
      detail.seasons.map((s) => ({ n: s.seasonNumber, count: s.episodeCount })),
      [
        { n: 1, count: 2 },
        { n: 2, count: 1 },
      ]
    );
    assert.deepEqual(
      detail.initialEpisodes.map((e) => ({ ep: e.episodeNumber, name: e.name })),
      [
        { ep: 1, name: "Pilot" },
        { ep: 2, name: "Cat's in the Bag..." },
      ]
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevTurso === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = prevTurso;
  }
});
