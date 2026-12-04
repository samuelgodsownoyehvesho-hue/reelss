import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateTitleMatchStrength,
  isServerlessDeployment,
  resolveBraflixTargetId,
} from "./braflix-fallback";
import { normalizeMovieboxLinks } from "./moviebox";
import { buildDataSaver360Href } from "./series-utils";

test("isServerlessDeployment detects Vercel, Netlify, and AWS Lambda runtimes", () => {
  const prev = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    NETLIFY: process.env.NETLIFY,
    AWS_LAMBDA_FUNCTION_NAME: process.env.AWS_LAMBDA_FUNCTION_NAME,
  };

  try {
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.NETLIFY;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    assert.equal(isServerlessDeployment(), false);

    process.env.VERCEL = "1";
    assert.equal(isServerlessDeployment(), true);
    delete process.env.VERCEL;

    process.env.VERCEL_ENV = "production";
    assert.equal(isServerlessDeployment(), true);
    delete process.env.VERCEL_ENV;

    process.env.NETLIFY = "true";
    assert.equal(isServerlessDeployment(), true);
    delete process.env.NETLIFY;

    process.env.AWS_LAMBDA_FUNCTION_NAME = "fn";
    assert.equal(isServerlessDeployment(), true);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("evaluateTitleMatchStrength rejects unrelated trigram overlaps like LOTR vs Wheel of Time", () => {
  const wrong = evaluateTitleMatchStrength(
    "The Lord of the Rings: The War of the Rohirrim",
    "The Wheel of Time"
  );
  assert.equal(wrong.strong, false);

  const exact = evaluateTitleMatchStrength(
    "The Lord of the Rings: The War of the Rohirrim",
    "The Lord of the Rings: The War of the Rohirrim"
  );
  assert.equal(exact.strong, true);
  assert.equal(exact.score, 1000);

  const sub = evaluateTitleMatchStrength("Fight Club", "Fight Club");
  assert.equal(sub.strong, true);

  assert.equal(evaluateTitleMatchStrength("Home Alone 3", "Home Alone").strong, false);
  assert.equal(
    evaluateTitleMatchStrength("Home Alone 3", "Home Alone 2: Lost in New York").strong,
    false
  );
  assert.equal(
    evaluateTitleMatchStrength("Home Alone 3", "Home Alone 3", {
      queryYear: "1997",
      candidateYear: "1997",
    }).strong,
    true
  );
});

test("resolveBraflixTargetId preserves valid TMDB and IMDb identifiers", async () => {
  const tmdb = await resolveBraflixTargetId({ tid: "550", type: "movie" });
  assert.ok(tmdb);
  assert.equal(tmdb.id, "550");
  assert.equal(tmdb.type, "movie");

  const imdb = await resolveBraflixTargetId({ tid: "tt14824600", type: "movie" });
  assert.ok(imdb);
  assert.equal(imdb.id, "tt14824600");
  assert.equal(imdb.type, "movie");

  const placeholder = await resolveBraflixTargetId({
    title: "Title #8778533184783928176",
    type: "movie",
  });
  assert.equal(placeholder, null);
});

test("normalizeMovieboxLinks preserves tid and mtype on downloadUrl and streamUrl", () => {
  const links = normalizeMovieboxLinks(
    [
      {
        id: "360-h264",
        url: "https://bcdnxw.hakunaymatata.com/convert-h264/360.mp4",
        resolution: 360,
        codecName: "h264",
        size: 300_000_000,
      },
    ],
    {
      subjectId: "1170253118890877048",
      tmdbOrImdbId: "466272",
      mediaType: "movie",
      title: "Once Upon a Time in Hollywood",
    }
  );

  assert.equal(links.length, 1);
  const dlParams = new URLSearchParams(links[0].downloadUrl.split("?")[1]);
  const streamParams = new URLSearchParams(links[0].streamUrl.split("?")[1]);

  assert.equal(dlParams.get("tid"), "466272");
  assert.equal(dlParams.get("mtype"), "movie");
  assert.equal(dlParams.get("mid"), "1170253118890877048");
  assert.equal(streamParams.get("tid"), "466272");
  assert.equal(streamParams.get("mtype"), "movie");
});

test("buildDataSaver360Href preserves tid when distinct from subject id", () => {
  const hrefSame = buildDataSaver360Href({
    format: "mp4",
    type: "movie",
    id: 466272,
    tid: 466272,
    title: "Once Upon a Time in Hollywood",
  });
  const sameParams = new URLSearchParams(hrefSame.split("?")[1]);
  assert.equal(sameParams.get("id"), "466272");
  assert.equal(sameParams.get("tid"), null);

  const hrefDistinct = buildDataSaver360Href({
    format: "mkv",
    type: "tv",
    id: "1170253118890877048",
    tid: "1396",
    title: "Breaking Bad",
    se: 1,
    ep: 2,
  });
  const distinctParams = new URLSearchParams(hrefDistinct.split("?")[1]);
  assert.equal(distinctParams.get("id"), "1170253118890877048");
  assert.equal(distinctParams.get("tid"), "1396");
  assert.equal(distinctParams.get("se"), "1");
  assert.equal(distinctParams.get("ep"), "2");
  assert.equal(distinctParams.get("format"), "mkv");
});
