import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUpstreamDownloadUrl,
  matchDownloadTier,
  rewriteUrlHost,
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
  type UpstreamDownloadItem,
} from "./file-resolver";

const SAMPLE_DOWNLOADS: UpstreamDownloadItem[] = [
  {
    quality: "480p",
    height: 480,
    size: 388302664,
    sizeLabel: "370.3 MB",
    mp4: "https://dl.braflix.dev/download/movie/550?quality=480p",
    mkv: "https://dl.braflix.dev/download/movie/550?quality=480p&format=mkv",
  },
  {
    quality: "360p",
    height: 360,
    size: 363984526,
    sizeLabel: "347.1 MB",
    mp4: "https://dl.braflix.dev/download/movie/550?quality=360p",
    mkv: "https://dl.braflix.dev/download/movie/550?quality=360p&format=mkv",
  },
];

test("matchDownloadTier selects worst/360p and best/480p accurately", () => {
  assert.equal(matchDownloadTier(SAMPLE_DOWNLOADS, "worst")?.quality, "360p");
  assert.equal(matchDownloadTier(SAMPLE_DOWNLOADS, "360p")?.quality, "360p");
  assert.equal(matchDownloadTier(SAMPLE_DOWNLOADS, "best")?.quality, "480p");
  assert.equal(matchDownloadTier(SAMPLE_DOWNLOADS, "480p")?.quality, "480p");
  assert.equal(matchDownloadTier([], "360p"), null);
});

test("buildUpstreamDownloadUrl defaults sub=en on MP4 when subtitles are unspecified", () => {
  const matched = matchDownloadTier(SAMPLE_DOWNLOADS, "360p")!;
  const url = buildUpstreamDownloadUrl({
    matched,
    format: "mp4",
    host: PRIMARY_DOWNLOAD_HOST,
    type: "movie",
    id: "550",
  });
  const parsed = new URL(url);
  assert.equal(parsed.pathname, "/download/movie/550");
  assert.equal(parsed.searchParams.get("quality"), "360p");
  assert.equal(parsed.searchParams.get("format"), null);
  assert.equal(parsed.searchParams.get("sub"), "en");
});

test("buildUpstreamDownloadUrl preserves chosen subtitle language on MP4", () => {
  const matched = matchDownloadTier(SAMPLE_DOWNLOADS, "480p")!;
  const url = buildUpstreamDownloadUrl({
    matched,
    format: "mp4",
    host: PRIMARY_DOWNLOAD_HOST,
    type: "tv",
    id: "94997",
    season: "1",
    episode: "2",
    sub: "en",
  });
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get("quality"), "480p");
  assert.equal(parsed.searchParams.get("sub"), "en");
  assert.equal(parsed.searchParams.get("format"), null);
});

test("buildUpstreamDownloadUrl never substitutes MKV for MP4 and handles MKV strictly", () => {
  const matched = matchDownloadTier(SAMPLE_DOWNLOADS, "360p")!;
  const mkvUrl = buildUpstreamDownloadUrl({
    matched,
    format: "mkv",
    host: PRIMARY_DOWNLOAD_HOST,
    type: "movie",
    id: "550",
  });
  const parsed = new URL(mkvUrl);
  assert.equal(parsed.searchParams.get("format"), "mkv");
  assert.equal(parsed.searchParams.get("sub"), null);
});

test("rewriteUrlHost switches cleanly between primary and secondary hosts", () => {
  const switched = rewriteUrlHost(
    "https://dl.braflix.dev/download/movie/550?quality=360p&sub=none",
    SECONDARY_DOWNLOAD_HOST
  );
  assert.equal(
    switched,
    "https://dl.vidsrc.party/download/movie/550?quality=360p&sub=none"
  );
});
