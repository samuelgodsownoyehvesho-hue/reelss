import test from "node:test";
import assert from "node:assert/strict";
import { matchTmdbAllowlist } from "./tmdb-allowlist";
import { resolveTmdbImage } from "./images";
import { parseTorrentioStreams } from "./download";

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

test("parseTorrentioStreams ranks, caps to top 3 rows, and builds signed /api/dl URLs", () => {
  const streams = parseTorrentioStreams([
    {
      name: "Torrentio\n720p",
      title: "Inception.2010.720p.BluRay\n👤 40 💾 1.5 GB ⚙️ YTS",
      infoHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
    {
      name: "Torrentio\n4K",
      title: "Inception.2010.2160p.UHD\n👤 120 💾 18.4 GB ⚙️ 1337x",
      infoHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    },
    {
      name: "Torrentio\n4K",
      title: "Inception.2010.2160p.UHD\n👤 90 💾 18.4 GB ⚙️ YTS",
      infoHash: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    },
    {
      name: "Torrentio\n1080p",
      title: "Inception.2010.1080p.WEB\n👤 120 💾 4.2 GB ⚙️ RARBG",
      infoHash: "cccccccccccccccccccccccccccccccccccccccc",
    },
    {
      name: "Torrentio\n480p",
      title: "Inception.2010.480p.WEB\n👤 10 💾 700 MB ⚙️ TPB",
      infoHash: "dddddddddddddddddddddddddddddddddddddddd",
    },
    {
      name: "Bad",
      title: "Invalid hash",
      infoHash: "not-a-hash",
    },
  ]);

  assert.equal(streams.length, 3);
  assert.equal(streams[0].quality, "4K");
  assert.equal(streams[0].seeders, 120);
  assert.equal(streams[1].quality, "1080p");
  assert.equal(streams[2].quality, "720p");
  assert.ok(streams[0].magnet.startsWith("magnet:?xt=urn:btih:bbbb"));
  assert.ok(streams[0].downloadUrl.startsWith("/api/dl?"));
  assert.ok(streams[0].sourcePageUrl.startsWith("https://"));
});
