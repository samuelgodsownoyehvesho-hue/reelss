import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

export const STRICT_DATA_SAVER_MAX_BYTES = 199_000_000; // Strictly < 200 MB decimal (199.0 MB / 189.8 MiB)
export const SAFE_DATA_SAVER_TARGET_BYTES = 180_000_000; // ~180 MB target budget with container & VBV headroom
export const HARD_FFMPEG_FS_CAP_BYTES = 196_000_000; // Hard FFmpeg -fs safety stop (< 199 MB)
export const MAX_MKV_REMUX_SOURCE_BYTES = 194_000_000; // Headroom for Matroska container overhead when remuxing

export type DataSaverFormat = "mp4" | "mkv";

export interface FfmpegStartupStatus {
  checked: boolean;
  available: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export interface DataSaverPlan {
  strategy: "passthrough" | "remux" | "transcode";
  format: DataSaverFormat;
  durationSeconds: number;
  sourceResolution?: number;
  videoKbps: number;
  audioKbps: number;
  maxrateKbps: number;
  bufsizeKbps: number;
  estimatedBytes: number;
  estimatedSizeLabel: string;
}

let cachedFfmpegStatus: FfmpegStartupStatus | null = null;
let loggedStartupFailure = false;

function formatMbLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "<= 200 MB";
  return `~${Math.min(199, Math.max(1, Math.round(bytes / 1_000_000)))} MB`;
}

function resolveStaticFfmpegViaRequire(): string | null {
  try {
    const resolved: unknown = require("ffmpeg-static");
    return typeof resolved === "string" && resolved.trim() ? resolved.trim() : null;
  } catch {
    return null;
  }
}

function resolveCandidatePaths(): string[] {
  const candidates: Array<string | null | undefined> = [
    process.env.FFMPEG_PATH?.trim(),
    "/usr/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
    "ffmpeg",
    resolveStaticFfmpegViaRequire(),
    path.join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg"),
  ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const cand of candidates) {
    if (!cand || seen.has(cand)) continue;
    seen.add(cand);
    out.push(cand);
  }
  return out;
}

export function isStaticFfmpegBinary(binPath: string | null | undefined): boolean {
  if (!binPath) return false;
  return binPath.includes("ffmpeg-static");
}

function testFfmpegBinary(binPath: string): { ok: true; version: string } | { ok: false; error: string } {
  try {
    if (binPath !== "ffmpeg" && !fs.existsSync(binPath)) {
      return { ok: false, error: `Binary not found at ${binPath}` };
    }
    const output = execFileSync(binPath, ["-version"], {
      timeout: 3000,
      stdio: ["ignore", "pipe", "pipe"],
    })
      .toString("utf8")
      .split("\n")[0]
      ?.trim();

    return { ok: true, version: output || "ffmpeg" };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to execute ffmpeg",
    };
  }
}

function isCloudflareWorkerRuntime(): boolean {
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return true;
  }
  const g = globalThis as unknown as { WebSocketPair?: unknown };
  return Boolean(
    process.env.CLOUDFLARE_WORKERS ||
      process.env.CF_PAGES ||
      process.env.WORKERS_ENV ||
      (typeof g.WebSocketPair !== "undefined" && !process.versions?.node)
  );
}

export function verifyFfmpegStartup(forceRefresh = false): FfmpegStartupStatus {
  if (cachedFfmpegStatus && !forceRefresh) {
    return cachedFfmpegStatus;
  }

  if (isCloudflareWorkerRuntime()) {
    cachedFfmpegStatus = {
      checked: true,
      available: false,
      path: null,
      version: null,
      error: "FFmpeg binary is not available inside Cloudflare Workers isolates",
    };
    return cachedFfmpegStatus;
  }

  const candidates = resolveCandidatePaths();
  const errors: string[] = [];

  for (const candidate of candidates) {
    const res = testFfmpegBinary(candidate);
    if (res.ok) {
      cachedFfmpegStatus = {
        checked: true,
        available: true,
        path: candidate,
        version: res.version,
        error: null,
      };
      return cachedFfmpegStatus;
    }
    errors.push(`${candidate}: ${res.error}`);
  }

  const errorMessage = `FFmpeg executable unavailable (checked FFMPEG_PATH, ffmpeg-static, /usr/bin/ffmpeg, PATH). Direct downloads work, while Data Saver transcode & DASH muxing return HTTP 503. Details: ${errors.join("; ")}`;

  if (!loggedStartupFailure) {
    loggedStartupFailure = true;
    console.error(`[ffmpeg-startup] ${errorMessage}`);
  }

  cachedFfmpegStatus = {
    checked: true,
    available: false,
    path: null,
    version: null,
    error: errorMessage,
  };
  return cachedFfmpegStatus;
}

// Lazy-checked on demand via verifyFfmpegStartup() / getFfmpegPathOrNull()

export function getFfmpegPathOrNull(): string | null {
  const status = verifyFfmpegStartup();
  return status.available ? status.path : null;
}

const FRAGMENTED_BRANDS = new Set(["iso5", "iso6", "dash", "msdh", "msix"]);

/**
 * Inspects initial bytes of an MP4 stream/file to detect fragmented MP4
 * (`iso5`/`iso6`/`dash`/`moof`/`mvex` without standalone progressive `isom` seek tables).
 * Stock mobile players often treat fragmented MP4 like an unseekable WebM stream.
 */
export function isFragmentedMp4Header(sample: Buffer | Uint8Array): boolean {
  if (!sample || sample.byteLength < 12) return false;
  const buf = Buffer.isBuffer(sample) ? sample : Buffer.from(sample);

  let offset = 0;
  while (offset + 8 <= buf.byteLength) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    let headerSize = 8;

    if (size === 1 && offset + 16 <= buf.byteLength) {
      const bigSize = Number(buf.readBigUInt64BE(offset + 8));
      size = Number.isFinite(bigSize) && bigSize > 16 ? bigSize : 0;
      headerSize = 16;
    } else if (size === 0) {
      size = buf.byteLength - offset;
    }

    if (size < 8) break;

    if (type === "ftyp") {
      const boxEnd = Math.min(buf.byteLength, offset + size);
      if (offset + 12 <= boxEnd) {
        const major = buf.toString("ascii", offset + 8, offset + 12);
        if (FRAGMENTED_BRANDS.has(major)) {
          return true;
        }
      }
      for (let b = offset + 16; b + 4 <= boxEnd; b += 4) {
        const compat = buf.toString("ascii", b, b + 4);
        if (FRAGMENTED_BRANDS.has(compat)) {
          return true;
        }
      }
    }

    if (type === "moof" || type === "styp" || type === "sidx") {
      return true;
    }

    if (type === "moov") {
      const moovEnd = Math.min(buf.byteLength, offset + size);
      const moovSlice = buf.subarray(offset + headerSize, moovEnd);
      if (moovSlice.includes(Buffer.from("mvex", "ascii"))) {
        return true;
      }
      // Standard moov with no mvex seen -> progressive MP4 unless truncated later
      return false;
    }

    if (offset + size <= offset) break;
    offset += size;
  }

  // Fallback ASCII scan for truncated probe buffers inside nested headers
  if (buf.includes(Buffer.from("moof", "ascii")) || buf.includes(Buffer.from("mvex", "ascii"))) {
    return true;
  }

  return false;
}

export function computeDataSaver360Plan(options: {
  durationSeconds?: number | null;
  format: DataSaverFormat;
  sourceResolution?: number | null;
  direct360Stream?: {
    size: number;
    codec: string;
    isMp4: boolean;
    isFragmented?: boolean;
  } | null;
}): DataSaverPlan {
  const durationSeconds =
    options.durationSeconds &&
    Number.isFinite(options.durationSeconds) &&
    options.durationSeconds >= 30
      ? Math.min(36000, Math.round(options.durationSeconds))
      : 5400; // Default 90m budget if runtime is unknown

  const s360 = options.direct360Stream;
  if (s360 && s360.size > 0 && s360.size <= STRICT_DATA_SAVER_MAX_BYTES) {
    const isH264 = s360.codec.toUpperCase() === "H264";
    if (options.format === "mp4" && s360.isMp4 && isH264 && !s360.isFragmented) {
      return {
        strategy: "passthrough",
        format: options.format,
        durationSeconds,
        videoKbps: 0,
        audioKbps: 0,
        maxrateKbps: 0,
        bufsizeKbps: 0,
        estimatedBytes: s360.size,
        estimatedSizeLabel: formatMbLabel(s360.size),
      };
    }

    if (s360.isMp4 && isH264 && s360.size <= MAX_MKV_REMUX_SOURCE_BYTES) {
      return {
        strategy: "remux",
        format: options.format,
        durationSeconds,
        videoKbps: 0,
        audioKbps: 0,
        maxrateKbps: 0,
        bufsizeKbps: 0,
        estimatedBytes: s360.size,
        estimatedSizeLabel: formatMbLabel(s360.size),
      };
    }
  }

  // Compute safe target bitrate for ~180 MB total including container & VBV headroom
  const totalBudgetKbps = Math.floor(
    (SAFE_DATA_SAVER_TARGET_BYTES * 8 * 0.93) / (durationSeconds * 1000)
  );

  let audioKbps = durationSeconds > 10800 ? 48 : durationSeconds > 5400 ? 64 : 96;
  if (totalBudgetKbps <= audioKbps + 64) {
    audioKbps = Math.max(32, Math.floor(totalBudgetKbps * 0.3));
  }

  const rawVideoKbps = Math.max(48, totalBudgetKbps - audioKbps);
  // 360p H.264 looks crisp up to ~700 kbps while downloading quickly
  const videoKbps = Math.min(700, rawVideoKbps);
  const maxrateKbps = videoKbps;
  const bufsizeKbps = Math.max(128, Math.round(videoKbps * 1.5));

  const estimatedBytes = Math.min(
    STRICT_DATA_SAVER_MAX_BYTES,
    Math.round(((videoKbps + audioKbps) * 1000 * durationSeconds) / 8 * 1.04)
  );

  const sourceResolution =
    options.sourceResolution && options.sourceResolution > 0
      ? options.sourceResolution
      : options.direct360Stream
        ? 360
        : undefined;

  return {
    strategy: "transcode",
    format: options.format,
    durationSeconds,
    sourceResolution,
    videoKbps,
    audioKbps,
    maxrateKbps,
    bufsizeKbps,
    estimatedBytes,
    estimatedSizeLabel: formatMbLabel(estimatedBytes),
  };
}

export function buildFfmpegDataSaverArgs(options: {
  inputUrl: string;
  headersRaw?: string;
  plan: DataSaverPlan;
  outputPath?: string;
  progressPipe?: boolean;
}): string[] {
  const args: string[] = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
  ];

  if (options.outputPath) {
    args.push("-y");
  }

  if (options.progressPipe && options.outputPath) {
    args.push("-progress", "pipe:1");
  }

  const isPipeInput = options.inputUrl === "pipe:0";

  if (!isPipeInput && options.headersRaw) {
    args.push("-headers", options.headersRaw);
  }

  if (!isPipeInput) {
    args.push(
      "-reconnect",
      "1",
      "-reconnect_streamed",
      "1",
      "-reconnect_delay_max",
      "2"
    );
  }

  args.push("-i", options.inputUrl);

  // Strip non-AV tracks (e.g. MovieBox bin_data), subtitles, and broken chapters so stock mobile players parse cleanly
  args.push("-map", "0:v:0", "-map", "0:a:0?", "-dn", "-sn", "-map_chapters", "-1");

  if (options.plan.strategy === "remux") {
    args.push("-threads", "0", "-c", "copy");
  } else {
    const alreadyAtOrBelow360 =
      typeof options.plan.sourceResolution === "number" &&
      options.plan.sourceResolution > 0 &&
      options.plan.sourceResolution <= 360;

    if (!alreadyAtOrBelow360) {
      args.push("-vf", "scale=-2:360:flags=fast_bilinear");
    }

    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-tune",
      "fastdecode",
      "-g",
      "96",
      "-keyint_min",
      "48",
      "-sc_threshold",
      "0",
      "-pix_fmt",
      "yuv420p",
      "-b:v",
      `${options.plan.videoKbps}k`,
      "-maxrate",
      `${options.plan.maxrateKbps}k`,
      "-bufsize",
      `${options.plan.bufsizeKbps}k`,
      "-threads",
      "0",
      "-c:a",
      "aac",
      "-ar",
      "44100",
      "-b:a",
      `${options.plan.audioKbps}k`,
      "-ac",
      "2"
    );
  }

  args.push("-fs", String(HARD_FFMPEG_FS_CAP_BYTES));

  const target = options.outputPath || "pipe:1";
  if (options.plan.format === "mkv") {
    args.push("-f", "matroska", target);
  } else if (options.outputPath) {
    // Progressive standard ISO MP4 (`isom` with moov + seek tables at byte ~36) for full mobile & desktop player compatibility
    args.push("-f", "mp4", "-movflags", "+faststart", target);
  } else {
    args.push(
      "-f",
      "mp4",
      "-movflags",
      "frag_keyframe+empty_moov+default_base_moof",
      "-frag_duration",
      "4000000",
      "pipe:1"
    );
  }

  return args;
}

export interface DataSaverCandidateLink {
  resolution: number;
  codec: string;
  size: number;
  url: string;
  direct: boolean;
  signCookie: string;
}

export function selectSourceForDataSaver360<T extends DataSaverCandidateLink>(
  links: T[]
): {
  source: T | null;
  direct360Stream: { size: number; codec: string; isMp4: boolean } | null;
} {
  if (!Array.isArray(links) || links.length === 0) {
    return { source: null, direct360Stream: null };
  }

  const isMp4 = (l: T) => /\.mp4(\?|$)/i.test(l.url) || l.direct;

  // 1. Check if upstream already has a 360p (or <=360p) stream <= 200 MB
  const small360 = links
    .filter(
      (l) =>
        l.resolution > 0 &&
        l.resolution <= 360 &&
        l.size > 0 &&
        l.size <= STRICT_DATA_SAVER_MAX_BYTES
    )
    .sort((a, b) => b.resolution - a.resolution || a.size - b.size)[0];

  if (small360) {
    return {
      source: small360,
      direct360Stream: {
        size: small360.size,
        codec: small360.codec,
        isMp4: isMp4(small360),
      },
    };
  }

  // 2. Otherwise pick smallest direct source first (360p -> 480p -> 720p -> 1080p) so encoding & download are as fast as possible
  const rank = (l: T): number => {
    let score = 0;
    if (l.direct) score += 1000;
    if (l.resolution === 360) score += 650;
    else if (l.resolution > 0 && l.resolution < 360) score += 600;
    else if (l.resolution === 480) score += 500;
    else if (l.resolution === 720) score += 400;
    else if (l.resolution === 1080) score += 200;
    else if (l.resolution > 0) score += 100 - Math.abs(360 - l.resolution) / 20;
    return score;
  };

  const best = [...links].sort((a, b) => rank(b) - rank(a))[0] ?? null;
  return { source: best, direct360Stream: null };
}

export async function probeMediaDurationFromBuffer(
  sample: Buffer | Uint8Array
): Promise<number | null> {
  const ffmpegPath = getFfmpegPathOrNull();
  if (!ffmpegPath || sample.byteLength === 0) return null;

  return new Promise((resolve) => {
    const child = spawn(
      ffmpegPath,
      ["-hide_banner", "-nostdin", "-i", "pipe:0"],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    let settled = false;
    let stderr = "";
    const finish = (val: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch {
        // already exited
      }
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), 3000);

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const m = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?/);
      if (m) {
        const secs =
          Number.parseInt(m[1], 10) * 3600 +
          Number.parseInt(m[2], 10) * 60 +
          Number.parseInt(m[3], 10);
        finish(Number.isFinite(secs) && secs > 0 ? secs : null);
      }
      if (stderr.length > 8192) {
        stderr = stderr.slice(-4096);
      }
    });

    child.on("close", () => finish(null));
    child.on("error", () => finish(null));
    child.stdin?.on("error", () => {});
    child.stdin?.end(sample);
  });
}

/**
 * Probes media duration in seconds quickly using `ffmpeg -i <url>` stderr header
 * (kills child process immediately once Duration line appears, max 3.5s).
 */
export async function probeMediaDurationSeconds(
  inputUrl: string,
  headersRaw?: string
): Promise<number | null> {
  const ffmpegPath = getFfmpegPathOrNull();
  if (!ffmpegPath) return null;

  return new Promise((resolve) => {
    const args: string[] = ["-hide_banner", "-nostdin"];
    if (headersRaw) args.push("-headers", headersRaw);
    args.push("-i", inputUrl);

    const child = spawn(ffmpegPath, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });

    let settled = false;
    let stderr = "";
    const finish = (val: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill("SIGKILL");
      } catch {
        // already exited
      }
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), 3500);

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const m = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?/);
      if (m) {
        const secs =
          Number.parseInt(m[1], 10) * 3600 +
          Number.parseInt(m[2], 10) * 60 +
          Number.parseInt(m[3], 10);
        finish(Number.isFinite(secs) && secs > 0 ? secs : null);
      }
      if (stderr.length > 8192) {
        stderr = stderr.slice(-4096);
      }
    });

    child.on("close", () => finish(null));
    child.on("error", () => finish(null));
  });
}
