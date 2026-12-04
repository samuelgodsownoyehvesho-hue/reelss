import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFfmpegDataSaverArgs,
  computeDataSaver360Plan,
  HARD_FFMPEG_FS_CAP_BYTES,
  isFragmentedMp4Header,
  isStaticFfmpegBinary,
  selectSourceForDataSaver360,
  STRICT_DATA_SAVER_MAX_BYTES,
  verifyFfmpegStartup,
} from "./ffmpeg";
import {
  applySafeContentLengthHeader,
  formatAttachmentContentDisposition,
  parseContentRangeHeader,
  resolveSafeStreamContentLength,
  SAFE_CONTENT_LENGTH_HEADER,
  sanitizeMediaFilename,
  shouldIncludeContentLength,
} from "./stream-headers";

test("verifyFfmpegStartup locates and verifies executable FFmpeg binary (system / ffmpeg-static / FFMPEG_PATH)", () => {
  const status = verifyFfmpegStartup(true);
  assert.equal(status.available, true);
  assert.ok(status.path && status.path.length > 0);
  assert.ok(status.version && status.version.toLowerCase().includes("ffmpeg"));
  assert.equal(isStaticFfmpegBinary("/usr/bin/ffmpeg"), false);
  assert.equal(isStaticFfmpegBinary("/app/node_modules/ffmpeg-static/ffmpeg"), true);
});

test("isFragmentedMp4Header distinguishes fragmented iso5/moof containers from progressive isom faststart", () => {
  // Progressive standard ISO MP4: ftyp(isom) + free + moov (no mvex/moof)
  const ftypIsom = Buffer.alloc(24);
  ftypIsom.writeUInt32BE(24, 0);
  ftypIsom.write("ftypisomisomiso2", 4, "ascii");
  const moovProg = Buffer.alloc(16);
  moovProg.writeUInt32BE(16, 0);
  moovProg.write("moovmvhd", 4, "ascii");
  assert.equal(isFragmentedMp4Header(Buffer.concat([ftypIsom, moovProg])), false);

  // Fragmented iso5 MP4 (e.g. Braflix / empty_moov)
  const ftypIso5 = Buffer.alloc(24);
  ftypIso5.writeUInt32BE(24, 0);
  ftypIso5.write("ftypiso5iso5iso6", 4, "ascii");
  assert.equal(isFragmentedMp4Header(ftypIso5), true);

  // MP4 with mvex box inside moov
  const moovFrag = Buffer.alloc(24);
  moovFrag.writeUInt32BE(24, 0);
  moovFrag.write("moovmvhdmvex", 4, "ascii");
  assert.equal(isFragmentedMp4Header(Buffer.concat([ftypIsom, moovFrag])), true);
});

test("computeDataSaver360Plan uses passthrough/remux only strictly < 200 MB decimal, otherwise transcodes <= 199 MB", () => {
  assert.ok(STRICT_DATA_SAVER_MAX_BYTES < 200_000_000);
  assert.ok(HARD_FFMPEG_FS_CAP_BYTES < 200_000_000);

  // Upstream progressive 360p H.264 MP4 under 199 MB -> passthrough for MP4, remux for MKV
  const passthroughPlan = computeDataSaver360Plan({
    durationSeconds: 1440,
    format: "mp4",
    direct360Stream: {
      size: 105_000_000,
      codec: "H264",
      isMp4: true,
      isFragmented: false,
    },
  });
  assert.equal(passthroughPlan.strategy, "passthrough");
  assert.equal(passthroughPlan.estimatedBytes, 105_000_000);

  // Upstream fragmented (iso5) 360p H.264 MP4 under 199 MB MUST remux to +faststart isom
  const fragmentedRemuxPlan = computeDataSaver360Plan({
    durationSeconds: 1440,
    format: "mp4",
    direct360Stream: {
      size: 105_000_000,
      codec: "H264",
      isMp4: true,
      isFragmented: true,
    },
  });
  assert.equal(fragmentedRemuxPlan.strategy, "remux");

  const remuxMkvPlan = computeDataSaver360Plan({
    durationSeconds: 1440,
    format: "mkv",
    direct360Stream: {
      size: 105_000_000,
      codec: "H264",
      isMp4: true,
    },
  });
  assert.equal(remuxMkvPlan.strategy, "remux");

  // Upstream 360p at 200.15 MB decimal (190.9 MiB) MUST transcode instead of passthrough
  const decimalEdgePlan = computeDataSaver360Plan({
    durationSeconds: 3501,
    format: "mp4",
    direct360Stream: {
      size: 200_149_402,
      codec: "H264",
      isMp4: true,
    },
  });
  assert.equal(decimalEdgePlan.strategy, "transcode");
  assert.ok(decimalEdgePlan.estimatedBytes < 200_000_000);

  // Upstream 360p at 196 MB for MKV MUST transcode rather than remux to prevent Matroska overhead > 200 MB
  const mkvHeadroomPlan = computeDataSaver360Plan({
    durationSeconds: 3501,
    format: "mkv",
    direct360Stream: {
      size: 196_000_000,
      codec: "H264",
      isMp4: true,
    },
  });
  assert.equal(mkvHeadroomPlan.strategy, "transcode");
  assert.ok(mkvHeadroomPlan.estimatedBytes < 200_000_000);

  // Upstream 360p > 200 MB (e.g. 347 MB movie) -> transcode under strict < 200 MB decimal cap
  for (const durationSeconds of [1440, 5400, 8400, 14400]) {
    for (const format of ["mp4", "mkv"] as const) {
      const plan = computeDataSaver360Plan({
        durationSeconds,
        format,
        direct360Stream: {
          size: 363_984_526,
          codec: "H264",
          isMp4: true,
        },
      });
      assert.equal(plan.strategy, "transcode");
      assert.ok(
        plan.estimatedBytes <= STRICT_DATA_SAVER_MAX_BYTES,
        `Estimated ${plan.estimatedBytes} exceeded ${STRICT_DATA_SAVER_MAX_BYTES} for ${durationSeconds}s ${format}`
      );
      assert.ok(plan.estimatedBytes < 200_000_000);
      assert.ok(plan.videoKbps >= 48);
      assert.equal(plan.maxrateKbps, plan.videoKbps);
    }
  }
});

test("buildFfmpegDataSaverArgs emits +faststart isom for outputPath and strips data/subtitles", () => {
  const mp4Plan = computeDataSaver360Plan({
    durationSeconds: 7200,
    format: "mp4",
    direct360Stream: null,
  });

  // File output mode -> progressive +faststart ISO MP4 (compatible with all mobile players)
  const fileArgs = buildFfmpegDataSaverArgs({
    inputUrl: "https://bcdnxw.hakunaymatata.com/video/480.mp4",
    headersRaw: "Referer: https://123moviesfree.club/\r\n",
    plan: mp4Plan,
    outputPath: "/tmp/test-ds.mp4",
    progressPipe: true,
  });
  assert.ok(fileArgs.includes("-dn"));
  assert.ok(fileArgs.includes("-sn"));
  assert.ok(fileArgs.includes("-map_chapters"));
  assert.ok(fileArgs.includes("+faststart"));
  assert.ok(!fileArgs.includes("frag_keyframe+empty_moov+default_base_moof"));
  assert.ok(!fileArgs.includes("zerolatency"));
  assert.ok(fileArgs.includes("44100"));
  assert.equal(fileArgs[fileArgs.length - 1], "/tmp/test-ds.mp4");

  // Streaming pipe fallback mode
  const pipeArgs = buildFfmpegDataSaverArgs({
    inputUrl: "https://bcdnxw.hakunaymatata.com/video/480.mp4",
    headersRaw: "Referer: https://123moviesfree.club/\r\n",
    plan: mp4Plan,
  });
  assert.ok(pipeArgs.includes("scale=-2:360:flags=fast_bilinear"));
  assert.ok(pipeArgs.includes("frag_keyframe+empty_moov+default_base_moof"));
  assert.ok(pipeArgs.includes("ultrafast"));
  assert.ok(pipeArgs.includes("-threads"));
  assert.equal(pipeArgs[pipeArgs.length - 1], "pipe:1");

  const mkvPlan = computeDataSaver360Plan({
    durationSeconds: 7200,
    format: "mkv",
    direct360Stream: null,
  });
  const mkvArgs = buildFfmpegDataSaverArgs({
    inputUrl: "pipe:0",
    headersRaw: "Referer: https://123moviesfree.club/\r\n",
    plan: mkvPlan,
  });
  assert.ok(mkvArgs.includes("matroska"));
  assert.ok(!mkvArgs.includes("-headers"));
  assert.ok(!mkvArgs.includes("-reconnect"));
  assert.equal(mkvArgs[mkvArgs.length - 1], "pipe:1");
  // Input already at 360p skips redundant scale filter for faster encoding
  const plan360 = computeDataSaver360Plan({
    durationSeconds: 6145,
    format: "mp4",
    sourceResolution: 360,
    direct360Stream: null,
  });
  const args360 = buildFfmpegDataSaverArgs({
    inputUrl: "https://bcdnxw.hakunaymatata.com/video/360.mp4",
    plan: plan360,
    outputPath: "/tmp/test-360.mp4",
    progressPipe: true,
  });
  assert.ok(!args360.includes("-vf"));
  assert.ok(args360.includes("fastdecode"));
});

test("selectSourceForDataSaver360 prefers <=200MB 360p, else prefers 360p then 480p before 720p", () => {
  const { source: s480, direct360Stream } = selectSourceForDataSaver360([
    { resolution: 1080, codec: "H264", size: 1_500_000_000, url: "https://cdn.aoneroom.com/1080.mp4", direct: true, signCookie: "" },
    { resolution: 720, codec: "H264", size: 800_000_000, url: "https://cdn.aoneroom.com/720.mp4", direct: true, signCookie: "" },
    { resolution: 480, codec: "H264", size: 420_000_000, url: "https://cdn.aoneroom.com/480.mp4", direct: true, signCookie: "" },
  ]);
  assert.equal(direct360Stream, null);
  assert.equal(s480?.resolution, 480);

  const { source: s360 } = selectSourceForDataSaver360([
    { resolution: 720, codec: "H264", size: 800_000_000, url: "https://cdn.aoneroom.com/720.mp4", direct: true, signCookie: "" },
    { resolution: 480, codec: "H264", size: 365_000_000, url: "https://cdn.aoneroom.com/480.mp4", direct: true, signCookie: "" },
    { resolution: 360, codec: "H264", size: 317_000_000, url: "https://cdn.aoneroom.com/360.mp4", direct: true, signCookie: "" },
  ]);
  assert.equal(s360?.resolution, 360);
});

test("shouldIncludeContentLength enforces Cloud Run <= 4 MiB safety limit", () => {
  assert.equal(
    shouldIncludeContentLength({
      method: "HEAD",
      status: 200,
      rawContentLength: "363984526",
    }),
    "363984526"
  );

  // Full GET 200 stream MUST omit Content-Length (Transfer-Encoding: chunked)
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 200,
      rawContentLength: "363984526",
    }),
    null
  );
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 200,
      rawContentLength: "1024",
    }),
    null
  );

  // Small bounded 206 Partial Content <= 4 MiB keeps Content-Length
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 206,
      rawContentLength: "1048576",
      contentRange: "bytes 0-1048575/363984526",
    }),
    "1048576"
  );

  // Open-ended or large 206 Partial Content (> 4 MiB) omits Content-Length
  assert.equal(
    shouldIncludeContentLength({
      method: "GET",
      status: 206,
      rawContentLength: "363984526",
      contentRange: "bytes 0-363984525/363984526",
    }),
    null
  );

  assert.deepEqual(parseContentRangeHeader("bytes 100-599/1000"), {
    start: 100,
    end: 599,
    span: 500,
    total: 1000,
  });
  assert.equal(sanitizeMediaFilename("Fight Club: 1999", "mkv"), "Fight Club 1999.mkv");

  // resolveSafeStreamContentLength returns null for unknown, invalid, or > 4 MiB
  assert.equal(resolveSafeStreamContentLength(null), null);
  assert.equal(resolveSafeStreamContentLength(undefined), null);
  assert.equal(resolveSafeStreamContentLength("abc"), null);
  assert.equal(resolveSafeStreamContentLength(0), null);
  assert.equal(resolveSafeStreamContentLength(1024), "1024");
  assert.equal(resolveSafeStreamContentLength(4 * 1024 * 1024), String(4 * 1024 * 1024));
  assert.equal(resolveSafeStreamContentLength(4 * 1024 * 1024 + 1), null);
  assert.equal(resolveSafeStreamContentLength("363984526"), null);

  const cd = formatAttachmentContentDisposition("Fight Club (1999).mp4");
  assert.ok(cd.startsWith('attachment; filename="Fight Club (1999).mp4"; filename*=UTF-8\'\''));

  const h = new Headers();
  applySafeContentLengthHeader(h, "1024");
  assert.equal(h.get("Content-Length"), "1024");
  assert.equal(h.get(SAFE_CONTENT_LENGTH_HEADER), "1024");
  const hNull = new Headers();
  applySafeContentLengthHeader(hNull, null);
  assert.equal(hNull.get("Content-Length"), null);
  assert.equal(hNull.get(SAFE_CONTENT_LENGTH_HEADER), null);
});

test("Data Saver enforces reconnect flags for remote URLs and never passthroughs fragmented >200MB sources", () => {
  const oversizedFragPlan = computeDataSaver360Plan({
    durationSeconds: 5800,
    format: "mp4",
    direct360Stream: {
      size: 225_000_000,
      codec: "H264",
      isMp4: true,
      isFragmented: true,
    },
  });
  assert.equal(oversizedFragPlan.strategy, "transcode");
  assert.ok(oversizedFragPlan.estimatedBytes <= STRICT_DATA_SAVER_MAX_BYTES);

  const remoteArgs = buildFfmpegDataSaverArgs({
    inputUrl: "https://cdn.example.com/stream.mp4",
    headersRaw: "User-Agent: Test/1.0\r\n",
    plan: oversizedFragPlan,
    outputPath: "/tmp/out.mp4",
  });
  assert.ok(remoteArgs.includes("-reconnect"));
  assert.ok(remoteArgs.includes("-reconnect_streamed"));
  assert.ok(remoteArgs.includes("-reconnect_delay_max"));
});
