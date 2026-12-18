import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSignedMovieboxHeaders,
  decodeUrlPrefixFromSignCookie,
  filterDuplicateEpisodeStreams,
  filterDuplicatePilotStreams,
  formatByteSizeLabel,
  isDecoyUrl,
  isPlaceholderMovieboxTitle,
  normalizeH5DetailResponse,
  normalizeMovieboxLinks,
  rankMovieboxMatches,
  recordEpisodeStreamUrls,
  recordPilotStreamUrls,
  sanitizeMp4Filename,
} from "./moviebox";
import { isMovieboxRelayHostAllowed } from "./moviebox-relay";

test("buildSignedMovieboxHeaders generates exact X-Client-Token and x-tr-signature using node:crypto MD5", () => {
  const ts = 1700000000123;
  const headers = buildSignedMovieboxHeaders({
    method: "POST",
    url: "https://api6.aoneroom.com/wefeed-mobile-bff/subject-api/search?b=2&a=1",
    body: JSON.stringify({ keyword: "Fight Club", page: 1 }),
    token: "jwt-token-xyz",
    deviceId: "0123456789abcdef0123456789abcdef",
    gaid: "11111111-2222-4333-8444-555555555555",
    ts,
    secretBase64: "NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==",
  });

  assert.match(headers["X-Client-Token"], /^1700000000123,[a-f0-9]{32}$/);
  assert.match(headers["x-tr-signature"], /^1700000000123\|2\|[A-Za-z0-9+/=]+$/);
  assert.equal(headers.Authorization, "Bearer jwt-token-xyz");
  assert.equal(headers["X-Play-Mode"], "2");
});

test("isDecoyUrl and decodeUrlPrefixFromSignCookie detect /other/ decoys and extract real CDN prefix", () => {
  assert.equal(
    isDecoyUrl("https://macdn.aoneroom.com/other/2026/10/10/80da5272.mp4"),
    true
  );
  assert.equal(
    isDecoyUrl("https://bcdnxw.hakunaymatata.com/convert-h264/abc.mp4"),
    false
  );

  const realPrefix = "https://valcdn.aoneroom.com/media/12345/";
  const b64 = Buffer.from(realPrefix, "utf8").toString("base64");
  const cookie = `CloudFront-Policy=abc; urlprefix=${b64}; CloudFront-Signature=xyz`;

  assert.equal(decodeUrlPrefixFromSignCookie(cookie), realPrefix);
  assert.equal(decodeUrlPrefixFromSignCookie("CloudFront-Policy=abc"), null);
});

test("sanitizeMp4Filename strips invalid characters, collapses whitespace, caps length, and ensures .mp4", () => {
  assert.equal(
    sanitizeMp4Filename("Fight Club: (1999) / [1080p]?*"),
    "Fight Club 1999 1080p.mp4"
  );
  assert.equal(sanitizeMp4Filename("   "), "moviebox-video.mp4");
  const long = sanitizeMp4Filename("a".repeat(200));
  assert.ok(long.length <= 120);
  assert.ok(long.endsWith(".mp4"));
});

test("isMovieboxRelayHostAllowed permits MovieBox CDNs and rejects arbitrary or spoofed hosts", () => {
  assert.equal(isMovieboxRelayHostAllowed("bcdnxw.hakunaymatata.com"), true);
  assert.equal(isMovieboxRelayHostAllowed("api6.aoneroom.com"), true);
  assert.equal(isMovieboxRelayHostAllowed("inmoviebox.com"), true);
  assert.equal(isMovieboxRelayHostAllowed("evil.com"), false);
  assert.equal(isMovieboxRelayHostAllowed("notaoneroom.com"), false);
  assert.equal(isMovieboxRelayHostAllowed("localhost"), false);
});

test("normalizeMovieboxLinks sorts smallest direct H264 MP4 first, filters 4K by default, and flags decoys for mux", () => {
  const realPrefix = "https://valcdn.aoneroom.com/stream/999/";
  const signCookie = `urlprefix=${Buffer.from(realPrefix).toString("base64")}`;

  const links = normalizeMovieboxLinks(
    [
      {
        id: "720-h264",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/720.mp4",
        resolution: 720,
        codecName: "h264",
        size: 872092884,
      },
      {
        id: "360-h264",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/360.mp4",
        resolution: 360,
        codecName: "h264",
        size: 363984526,
      },
      {
        id: "4k-h264",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/2160.mp4",
        resolution: 2160,
        codecName: "h264",
        size: 4200000000,
      },
      {
        id: "decoy-no-cookie",
        url: "https://macdn.aoneroom.com/other/2026/10/10/decoy.mp4",
        resolution: 480,
        codecName: "hevc",
        size: 824720,
      },
      {
        id: "decoy-with-cookie",
        url: "https://macdn.aoneroom.com/other/2026/10/10/decoy.mp4",
        resolution: 1080,
        codecName: "hevc",
        size: 1400000000,
        signCookie,
      },
    ],
    { subjectId: "7148079028095045304", title: "Fight Club", allow4k: false }
  );

  // Smallest direct H.264 MP4 is first (360p), then 720p, then DASH index.mpd (non-direct), 4K omitted
  assert.equal(links.length, 3);
  assert.equal(links[0].quality, "360p");
  assert.equal(links[0].direct, true);
  assert.ok(links[0].downloadUrl.startsWith("/api/download?"));
  assert.ok(links[0].downloadUrl.includes("mid=7148079028095045304"));
  assert.ok(links[0].downloadUrl.includes("mq=360"));
  assert.ok(links[0].streamUrl.startsWith("/api/stream?"));
  assert.equal(links[1].quality, "720p");
  assert.equal(links[1].direct, true);
  assert.equal(links[2].quality, "1080p");
  assert.equal(links[2].direct, false);
  assert.equal(links[2].url, `${realPrefix}index.mpd`);
});

test("rankMovieboxMatches prioritizes hasResource:true and unbracketed titles", () => {
  const ranked = rankMovieboxMatches(
    [
      {
        subjectId: "dub-1",
        title: "House of the Dragon [Hindi]",
        year: "2022",
        poster: null,
        subjectType: 2,
        type: "tv",
        hasResource: false,
      },
      {
        subjectId: "orig-2",
        title: "House of the Dragon",
        year: "2022",
        poster: null,
        subjectType: 2,
        type: "tv",
        hasResource: true,
      },
    ],
    { title: "House of the Dragon", type: "tv", year: "2022" }
  );

  assert.equal(ranked[0].subjectId, "orig-2");
  assert.equal(formatByteSizeLabel(363_984_526), "347.1 MB");

  const homeAloneRanked = rankMovieboxMatches(
    [
      {
        subjectId: "ha1",
        title: "Home Alone",
        year: "1990",
        poster: null,
        subjectType: 1,
        type: "movie",
        hasResource: true,
      },
      {
        subjectId: "ha2",
        title: "Home Alone 2: Lost in New York",
        year: "1992",
        poster: null,
        subjectType: 1,
        type: "movie",
        hasResource: true,
      },
      {
        subjectId: "ha3",
        title: "Home Alone 3",
        year: "1997",
        poster: null,
        subjectType: 1,
        type: "movie",
        hasResource: true,
      },
    ],
    { title: "Home Alone 3", type: "movie", year: "1997" }
  );
  assert.equal(homeAloneRanked.length, 1);
  assert.equal(homeAloneRanked[0].subjectId, "ha3");
});

test("isPlaceholderMovieboxTitle flags generated fallback labels and accepts real titles", () => {
  assert.equal(isPlaceholderMovieboxTitle(""), true);
  assert.equal(isPlaceholderMovieboxTitle("   "), true);
  assert.equal(isPlaceholderMovieboxTitle("Title #8778533184783928176"), true);
  assert.equal(isPlaceholderMovieboxTitle("IMDb tt1234567"), true);
  assert.equal(isPlaceholderMovieboxTitle("movie 550"), true);
  assert.equal(isPlaceholderMovieboxTitle("MovieBox"), true);
  assert.equal(isPlaceholderMovieboxTitle("MovieBox Release"), true);

  assert.equal(isPlaceholderMovieboxTitle("Home Alone 6: Home Sweet Home"), false);
  assert.equal(isPlaceholderMovieboxTitle("1917"), false);
  assert.equal(isPlaceholderMovieboxTitle("Breaking Bad S1-S5"), false);
});

test("normalizeH5DetailResponse parses movie and multi-season TV /wefeed-h5api-bff/detail payloads", () => {
  const movie = normalizeH5DetailResponse(
    {
      subject: {
        subjectId: "8778533184783928176",
        subjectType: 1,
        title: "Home Alone 6: Home Sweet Home",
        description: "Test overview",
        releaseDate: "2022-12-25",
        duration: 5594,
        detailPath: "home-alone-6-home-sweet-home-irbTKy3Mtsa",
        cover: { url: "https://pbcdnw.aoneroom.com/image/cover.jpg" },
        season: 0,
        dubs: [
          { subjectId: "8778533184783928176", lanName: "Original Audio" },
          { subjectId: "6052375467573871192", lanName: "Hindi dub" },
        ],
      },
      resource: {
        seasons: [{ se: 0, maxEp: 0 }],
      },
    },
    "8778533184783928176"
  );

  assert.ok(movie);
  assert.equal(movie.type, "movie");
  assert.equal(movie.title, "Home Alone 6: Home Sweet Home");
  assert.equal(movie.year, "2022");
  assert.equal(movie.detailPath, "home-alone-6-home-sweet-home-irbTKy3Mtsa");
  assert.equal(movie.poster, "https://pbcdnw.aoneroom.com/image/cover.jpg");
  assert.equal(movie.durationSeconds, 5594);
  assert.equal(movie.dubs.length, 2);

  const series = normalizeH5DetailResponse(
    {
      subject: {
        subjectId: "6207982430134357800",
        subjectType: 2,
        title: "Breaking Bad S1-S5",
        releaseDate: "2008-01-20",
        duration: 0,
        detailPath: "breaking-bad-ej6Bp0MCAo7",
        cover: { url: "https://pbcdnw.aoneroom.com/image/bb-cover.jpg" },
        stills: { url: "https://pbcdnw.aoneroom.com/image/bb-stills.jpg" },
        season: 0,
      },
      resource: {
        seasons: [
          { se: 1, maxEp: 7 },
          { se: 2, maxEp: 13 },
          { se: 3, maxEp: 13 },
          { se: 4, maxEp: 13 },
          { se: 5, maxEp: 16 },
        ],
      },
    },
    "6207982430134357800"
  );

  assert.ok(series);
  assert.equal(series.type, "tv");
  assert.equal(series.seNum, 5);
  assert.equal(series.totalEpisode, 62);
  assert.equal(series.backdrop, "https://pbcdnw.aoneroom.com/image/bb-stills.jpg");
  assert.equal(normalizeH5DetailResponse({}, "123"), null);
});

test("normalizeMovieboxLinks handles all->1080p filtering safely and forwards myear parameter", () => {
  const only4k = normalizeMovieboxLinks(
    [
      {
        id: "only-4k",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/2160.mp4",
        resolution: 2160,
        codecName: "h264",
        size: 4_500_000_000,
      },
    ],
    { subjectId: "999111222333444", title: "Home Alone 3", year: "1997", allow4k: false }
  );
  assert.deepEqual(only4k, []);

  const withYear = normalizeMovieboxLinks(
    [
      {
        id: "ha3-360",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/360.mp4",
        resolution: 360,
        codecName: "h264",
        size: 180_000_000,
      },
    ],
    { subjectId: "999111222333444", title: "Home Alone 3", year: "1997", allow4k: false }
  );
  assert.equal(withYear.length, 1);
  assert.ok(withYear[0].downloadUrl.includes("myear=1997"));
  assert.ok(withYear[0].streamUrl.includes("myear=1997"));
});

test("recordPilotStreamUrls and filterDuplicatePilotStreams prevent episode 2+ from returning episode 1 streams", () => {
  const subId = "test-subject-series-123";
  const pilotCandidates = [
    {
      id: "ep1-360",
      url: "https://bcdnxw.hakunaymatata.com/resource/pilot-video-360.mp4",
      resolution: 360,
      codecName: "h264",
      size: 50_000_000,
    },
    {
      id: "ep1-720",
      url: "https://bcdnxw.hakunaymatata.com/resource/pilot-video-720.mp4",
      resolution: 720,
      codecName: "h264",
      size: 120_000_000,
    },
  ];

  // Record pilot URLs when S1E1 resolves
  recordPilotStreamUrls(subId, pilotCandidates);

  // If a lazy mirror serves the exact same stream URLs for S1E2 or S2E1, filter them out
  const lazyEp2Candidates = [
    {
      id: "ep2-360-same",
      url: "https://bcdnxw.hakunaymatata.com/resource/pilot-video-360.mp4",
      resolution: 360,
      codecName: "h264",
      size: 50_000_000,
    },
    {
      id: "ep2-720-distinct",
      url: "https://bcdnxw.hakunaymatata.com/resource/ep2-distinct-720.mp4",
      resolution: 720,
      codecName: "h264",
      size: 125_000_000,
    },
  ];

  const filteredEp2 = filterDuplicatePilotStreams(subId, lazyEp2Candidates, 1, 2);
  assert.equal(filteredEp2.length, 1);
  assert.equal(filteredEp2[0].url, "https://bcdnxw.hakunaymatata.com/resource/ep2-distinct-720.mp4");

  // When all candidates are duplicates of pilot, filtered result is empty (triggering dub/season search or Braflix fallback)
  const allDuplicates = [
    {
      id: "ep3-360-same",
      url: "https://bcdnxw.hakunaymatata.com/resource/pilot-video-360.mp4",
      resolution: 360,
      codecName: "h264",
      size: 50_000_000,
    },
  ];
  const filteredEp3 = filterDuplicatePilotStreams(subId, allDuplicates, 1, 3);
  assert.equal(filteredEp3.length, 0);

  // E1 itself is never filtered by pilot deduplication
  const e1Check = filterDuplicatePilotStreams(subId, pilotCandidates, 1, 1);
  assert.equal(e1Check.length, 2);
});

test("recordEpisodeStreamUrls and filterDuplicateEpisodeStreams block E2==E3 and S2E1==S2E2 duplicates while allowing re-resolving the same episode", () => {
  const subId = "multi-season-dedup-show";
  const ep2Url = "https://bcdnxw.hakunaymatata.com/resource/s01e02.mp4";
  const s2e1Url = "https://bcdnxw.hakunaymatata.com/resource/s02e01.mp4";
  const s2e2RealUrl = "https://bcdnxw.hakunaymatata.com/resource/s02e02.mp4";

  recordEpisodeStreamUrls(subId, 1, 2, [
    { id: "s1e2", url: ep2Url, resolution: 720, codecName: "h264", size: 110_000_000 },
  ]);
  recordEpisodeStreamUrls(subId, 2, 1, [
    { id: "s2e1", url: s2e1Url, resolution: 720, codecName: "h264", size: 115_000_000 },
  ]);

  // E3 returning E2's URL must be filtered out
  const ep3Filtered = filterDuplicateEpisodeStreams(
    subId,
    [{ id: "s1e3-dup", url: ep2Url, resolution: 720, codecName: "h264", size: 110_000_000 }],
    1,
    3
  );
  assert.equal(ep3Filtered.length, 0);

  // S2E2 returning S2E1's URL plus its own distinct URL keeps only S2E2's URL
  const s2e2Filtered = filterDuplicateEpisodeStreams(
    subId,
    [
      { id: "s2e2-dup", url: s2e1Url, resolution: 720, codecName: "h264", size: 115_000_000 },
      { id: "s2e2-real", url: s2e2RealUrl, resolution: 720, codecName: "h264", size: 118_000_000 },
    ],
    2,
    2
  );
  assert.equal(s2e2Filtered.length, 1);
  assert.equal(s2e2Filtered[0].url, s2e2RealUrl);

  // Re-resolving S1E2 still allows S1E2's own URL
  const ep2Self = filterDuplicateEpisodeStreams(
    subId,
    [{ id: "s1e2-self", url: ep2Url, resolution: 720, codecName: "h264", size: 110_000_000 }],
    1,
    2
  );
  assert.equal(ep2Self.length, 1);
});

