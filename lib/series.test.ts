import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEpisodeMp4Filename,
  formatSeriesEpisodeCode,
  groupEpisodesIntoSeasons,
  normalizeCinemetaVideos,
  parseEpisodeListParam,
  sanitizeZipFilename,
  selectBatchLinkByPreference,
  synthesizeMovieboxSeasons,
} from "./series";
import type { MovieboxLinkItem } from "./moviebox";
import {
  buildDataSaver360Href,
  buildSafeMediaDownloadFilename,
  computeEpisodeAbsoluteNumber,
  estimateDataSaver360Bytes,
  generateSafeEpisodeId,
  pickDataSaverSourceLink,
  STRICT_DATA_SAVER_MAX_BYTES,
} from "./series-utils";
import {
  extractPreflightErrorMessage,
  isValidMediaPreflightResponse,
  validateSameOriginApiDownloadUrl,
} from "./client-download";
import { shouldIncludeContentLength } from "./stream-headers";

test("normalizeCinemetaVideos filters specials/zeros, deduplicates, and sorts episodes across seasons", () => {
  const episodes = normalizeCinemetaVideos([
    { season: 0, episode: 1, name: "Special" },
    { season: 2, episode: 2, name: "Two" },
    { season: 1, episode: 2, title: "Second", released: "2008-01-27T00:00:00.000Z" },
    { season: 1, episode: 1, name: "Pilot", released: "2008-01-20T00:00:00.000Z" },
    { season: 1, episode: 1, name: "Duplicate Pilot" },
    { season: 2, episode: 1, name: "One" },
  ]);

  assert.equal(episodes.length, 4);
  assert.deepEqual(
    episodes.map((e) => `${e.season}:${e.episode}:${e.name}`),
    ["1:1:Pilot", "1:2:Second", "2:1:One", "2:2:Two"]
  );
  assert.equal(episodes[0].airDate, "2008-01-20");

  const seasons = groupEpisodesIntoSeasons(episodes);
  assert.equal(seasons.length, 2);
  assert.equal(seasons[0].seasonNumber, 1);
  assert.equal(seasons[0].episodeCount, 2);
  assert.equal(seasons[1].seasonNumber, 2);
  assert.equal(seasons[1].episodeCount, 2);
});

test("synthesizeMovieboxSeasons creates complete seasons distributing totalEpisode cleanly", () => {
  const seasons = synthesizeMovieboxSeasons(5, 42);
  assert.equal(seasons.length, 5);
  const total = seasons.reduce((acc, s) => acc + s.episodes.length, 0);
  assert.equal(total, 42);
  assert.equal(seasons[0].episodes[0].episode, 1);
});

test("parseEpisodeListParam validates bounds, deduplicates, and caps batch length", () => {
  const parsed = parseEpisodeListParam(
    "1:1, 1:2, 1:1, 0:1, 999:1, invalid, 2x3, 3-4",
    5
  );
  assert.deepEqual(parsed, [
    { se: 1, ep: 1 },
    { se: 1, ep: 2 },
    { se: 2, ep: 3 },
    { se: 3, ep: 4 },
  ]);

  const capped = parseEpisodeListParam("1:1,1:2,1:3,1:4", 2);
  assert.equal(capped.length, 2);
});

test("selectBatchLinkByPreference selects smallest, 720p, or 1080p direct MP4 accurately", () => {
  const sampleLinks: MovieboxLinkItem[] = [
    {
      id: "360",
      quality: "360p",
      resolution: 360,
      codec: "H264",
      url: "https://bcdnxw.hakunaymatata.com/a.mp4",
      size: 150_000_000,
      sizeLabel: "143.1 MB",
      direct: true,
      signCookie: "",
      streamUrl: "/api/stream?u=a",
      downloadUrl: "/api/download?u=a",
    },
    {
      id: "720",
      quality: "720p",
      resolution: 720,
      codec: "H264",
      url: "https://bcdnxw.hakunaymatata.com/b.mp4",
      size: 420_000_000,
      sizeLabel: "400.5 MB",
      direct: true,
      signCookie: "",
      streamUrl: "/api/stream?u=b",
      downloadUrl: "/api/download?u=b",
    },
    {
      id: "1080",
      quality: "1080p",
      resolution: 1080,
      codec: "H264",
      url: "https://bcdnxw.hakunaymatata.com/c.mp4",
      size: 900_000_000,
      sizeLabel: "858.3 MB",
      direct: true,
      signCookie: "",
      streamUrl: "/api/stream?u=c",
      downloadUrl: "/api/download?u=c",
    },
  ];

  assert.equal(selectBatchLinkByPreference(sampleLinks, "smallest")?.id, "360");
  assert.equal(selectBatchLinkByPreference(sampleLinks, "720p")?.id, "720");
  assert.equal(selectBatchLinkByPreference(sampleLinks, "1080p")?.id, "1080");
});

test("formatSeriesEpisodeCode, buildEpisodeMp4Filename, and sanitizeZipFilename produce safe names", () => {
  assert.equal(formatSeriesEpisodeCode(1, 5), "S01E05");
  assert.equal(
    buildEpisodeMp4Filename("Breaking Bad: Remastered", 5, 16, "480p"),
    "Breaking Bad Remastered S05E16 480p.mp4"
  );
  assert.equal(
    sanitizeZipFilename("../Stranger/Things? Season 1"),
    "Stranger Things Season 1.zip"
  );
});

test("computeEpisodeAbsoluteNumber, estimateDataSaver360Bytes, and buildDataSaver360Href work across seasons and cap <= 200 MB", () => {
  const seasons = synthesizeMovieboxSeasons(3, 60); // 20 per season
  assert.equal(computeEpisodeAbsoluteNumber(seasons, 1, 5), 5);
  assert.equal(computeEpisodeAbsoluteNumber(seasons, 3, 4), 44);
  const cumulativeSeasons = [
    { seasonNumber: 1, name: "S1", episodeCount: 61, episodes: Array.from({ length: 61 }, (_, i) => ({ season: 1, episode: i + 1, name: `E${i + 1}` })) },
    { seasonNumber: 2, name: "S2", episodeCount: 16, episodes: Array.from({ length: 16 }, (_, i) => ({ season: 2, episode: 62 + i, name: `E${62 + i}` })) },
    { seasonNumber: 3, name: "S3", episodeCount: 14, episodes: Array.from({ length: 14 }, (_, i) => ({ season: 3, episode: 78 + i, name: `E${78 + i}` })) },
  ];
  assert.equal(computeEpisodeAbsoluteNumber(cumulativeSeasons, 3, 78), 78);
  assert.equal(computeEpisodeAbsoluteNumber(cumulativeSeasons, 3, 81), 81);
  assert.ok(estimateDataSaver360Bytes(7200, null) <= STRICT_DATA_SAVER_MAX_BYTES);

  const href = buildDataSaver360Href({
    format: "mkv",
    type: "tv",
    id: 37854,
    title: "One Piece",
    year: "1999",
    se: 3,
    ep: 4,
    absEp: 65,
    durationSeconds: 1440,
    u: "https://bcdnxw.hakunaymatata.com/video/360.mp4",
    c: "CloudFront-Policy=abc",
    size: 120_000_000,
  });
  assert.ok(href.startsWith("/api/datasaver?"));
  assert.ok(href.includes("format=mkv"));
  assert.ok(href.includes("absEp=65"));
  assert.ok(href.includes("size=120000000"));
  assert.ok(href.includes("u=https%3A%2F%2Fbcdnxw.hakunaymatata.com"));
});

test("buildSafeMediaDownloadFilename, pickDataSaverSourceLink, and client download preflight validation", () => {
  assert.equal(
    buildSafeMediaDownloadFilename({
      title: "Blade Runner: 2099?",
      tag: "360p DataSaver",
      ext: "mp4",
      type: "tv",
      se: 1,
      ep: 4,
    }),
    "Blade Runner 2099 S01E04 360p DataSaver.mp4"
  );
  assert.equal(
    buildSafeMediaDownloadFilename({
      title: "../Street/Fighter",
      tag: "480p",
      ext: "mkv",
      type: "movie",
    }),
    "Street Fighter 480p.mkv"
  );

  const picked = pickDataSaverSourceLink([
    {
      id: "1080",
      quality: "1080p",
      resolution: 1080,
      codec: "H264",
      url: "https://bcdnxw.hakunaymatata.com/1080.mp4",
      size: 1_200_000_000,
      sizeLabel: "1.1 GB",
      direct: true,
      signCookie: "",
      streamUrl: "",
      downloadUrl: "",
    },
    {
      id: "480",
      quality: "480p",
      resolution: 480,
      codec: "H264",
      url: "https://bcdnxw.hakunaymatata.com/480.mp4",
      size: 400_000_000,
      sizeLabel: "381 MB",
      direct: true,
      signCookie: "",
      streamUrl: "",
      downloadUrl: "",
    },
  ]);
  assert.equal(picked?.id, "480");

  assert.equal(isValidMediaPreflightResponse(200, "video/mp4"), true);
  assert.equal(isValidMediaPreflightResponse(200, "video/x-matroska"), true);
  assert.equal(isValidMediaPreflightResponse(200, "application/zip"), true);
  assert.equal(isValidMediaPreflightResponse(200, "application/json"), false);
  assert.equal(isValidMediaPreflightResponse(200, "text/html; charset=utf-8"), false);
  assert.equal(isValidMediaPreflightResponse(502, "video/mp4"), false);
  assert.equal(isValidMediaPreflightResponse(404, "application/json"), false);
  assert.match(extractPreflightErrorMessage(502), /HTTP 502/i);
  assert.match(extractPreflightErrorMessage(404), /No playable stream/i);

  assert.equal(
    validateSameOriginApiDownloadUrl("/api/datasaver?format=mp4&u=https%3A%2F%2Fa.mp4"),
    "/api/datasaver?format=mp4&u=https%3A%2F%2Fa.mp4"
  );
  assert.equal(validateSameOriginApiDownloadUrl("https://evil.com/x.mp4"), null);
  assert.equal(validateSameOriginApiDownloadUrl("//evil.com/api/x"), null);
  assert.equal(validateSameOriginApiDownloadUrl("/api/x\r\nBad: header"), null);

  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 206,
      rawContentLength: "16384",
      contentRange: "bytes 0-16383/94567954",
    }),
    "16384"
  );
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 206,
      rawContentLength: "94567954",
      contentRange: "bytes 0-94567953/94567954",
    }),
    null
  );
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 200,
      rawContentLength: "94567954",
      contentRange: null,
    }),
    null
  );
  assert.equal(
    shouldIncludeContentLength({
      method: "HEAD",
      status: 200,
      rawContentLength: "94567954",
      contentRange: null,
    }),
    "94567954"
  );
});

test("generateSafeEpisodeId generates stable IDs strictly bounded within 32-bit signed int limit", () => {
  const KOTLIN_INT_MAX = 2_147_483_647;

  // The exact crashing case reported by user: titleId 288672, S1 E1
  const idSuperman = generateSafeEpisodeId(288672, 1, 1);
  assert.equal(idSuperman, 867201001);
  assert.ok(idSuperman <= KOTLIN_INT_MAX);
  assert.ok(idSuperman > 0);

  // Maximum possible outputs
  const idMax = generateSafeEpisodeId(99999999, 99, 999);
  assert.ok(idMax <= 1_999_999_999);
  assert.ok(idMax <= KOTLIN_INT_MAX);

  // IMDB string id
  const idImdb = generateSafeEpisodeId("tt2886720", 2, 5);
  assert.ok(idImdb <= KOTLIN_INT_MAX);
  assert.ok(idImdb > 0);
});

