import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEmbedUrl,
  rankHosts,
  scoreHost,
  selectIdentifierForHost,
  type HostRecord,
} from "./hosts";

const NOW = 1_700_000_000_000;

function makeHost(overrides: Partial<HostRecord>): HostRecord {
  return {
    id: 1,
    name: "bingeapi.st",
    baseUrl: "https://bingeapi.st",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: true,
    weight: 600,
    upCount: 0,
    downCount: 0,
    consecutiveFails: 0,
    disabled: false,
    lastCheckedAt: NOW,
    lastOkAt: NOW - 10_000,
    ...overrides,
  };
}

test("scoreHost computes exact score formula", () => {
  const adFreeRecent = makeHost({ adFree: true, weight: 600, downCount: 2, lastOkAt: NOW - 1000 });
  // 1000 + 600 - 10 + 50 = 1640
  assert.equal(scoreHost(adFreeRecent, NOW), 1640);

  const adSupportedStale = makeHost({
    adFree: false,
    weight: 400,
    downCount: 1,
    lastOkAt: NOW - 7_200_000,
  });
  // 0 + 400 - 5 + 0 = 395
  assert.equal(scoreHost(adSupportedStale, NOW), 395);

  const disabledHost = makeHost({ disabled: true, adFree: true, weight: 600, lastOkAt: null });
  // 1000 + 600 - 10000 = -8400
  assert.equal(scoreHost(disabledHost, NOW), -8400);
});

test("selectIdentifierForHost respects vidlink.pro TMDB-only and IMDb-oriented hosts", () => {
  assert.equal(selectIdentifierForHost("vidlink.pro", 27205, "tt1375666"), "27205");
  assert.equal(selectIdentifierForHost("bingeapi.st", 27205, "tt1375666"), "27205");
  assert.equal(selectIdentifierForHost("vidsrc.mov", 27205, "tt1375666"), "tt1375666");
  assert.equal(selectIdentifierForHost("2embed.cc", 27205, "tt1375666"), "tt1375666");
  assert.equal(selectIdentifierForHost("vidsrc.mov", 27205, null), "27205");
});

test("buildEmbedUrl builds movie and tv embed URLs cleanly", () => {
  const vidlink = makeHost({
    name: "vidlink.pro",
    baseUrl: "https://vidlink.pro",
    movieTemplate: "/movie/{id}",
    tvTemplate: "/tv/{id}/{s}/{e}",
  });
  assert.equal(
    buildEmbedUrl(vidlink, { type: "movie", tmdbId: 27205, imdbId: "tt1375666" }),
    "https://vidlink.pro/movie/27205"
  );
  assert.equal(
    buildEmbedUrl(vidlink, {
      type: "tv",
      tmdbId: 1396,
      imdbId: "tt0903747",
      season: 2,
      episode: 5,
    }),
    "https://vidlink.pro/tv/1396/2/5"
  );
});

test("rankHosts places ad-free hosts strictly before ad-supported hosts and excludes disabled", () => {
  const hosts: HostRecord[] = [
    makeHost({ id: 3, name: "vidsrc.mov", adFree: false, weight: 900, downCount: 0 }),
    makeHost({ id: 2, name: "embedwave.cc", adFree: true, weight: 500, downCount: 3 }),
    makeHost({ id: 1, name: "bingeapi.st", adFree: true, weight: 600, downCount: 0 }),
    makeHost({ id: 4, name: "2embed.cc", adFree: true, weight: 999, disabled: true }),
  ];

  const ranked = rankHosts(
    hosts,
    { type: "movie", tmdbId: 27205, imdbId: "tt1375666" },
    NOW
  );
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].name, "bingeapi.st");
  assert.equal(ranked[1].name, "embedwave.cc");
  assert.equal(ranked[2].name, "vidsrc.mov");
  assert.equal(ranked[0].adFree, true);
  assert.equal(ranked[1].adFree, true);
  assert.equal(ranked[2].adFree, false);
});
