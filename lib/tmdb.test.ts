import test from "node:test";
import assert from "node:assert/strict";
import { matchTmdbAllowlist } from "./tmdb-allowlist";
import { resolveTmdbImage } from "./images";
import { cinemetaItemToNormalizedTitle } from "./cinemeta";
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
