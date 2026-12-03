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

export function verifyFfmpegStartup(forceRefresh = false): FfmpegStartupStatus {
  if (cachedFfmpegStatus && !forceRefresh) {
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

// Verify once when this server module loads in Node.js production
verifyFfmpegStartup();

export function getFfmpegPathOrNull(): string | null {
  const status = verifyFfmpegStartup();
  return status.available ? status.path : null;
}

export function computeDataSaver360Plan(options: {
  durationSeconds?: number | null;
  format: DataSaverFormat;
  direct360Stream?: {
    size: number;
    codec: string;
    isMp4: boolean;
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
    if (options.format === "mp4" && s360.isMp4 && isH264) {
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

    if (s360.isMp4 && s360.size <= MAX_MKV_REMUX_SOURCE_BYTES) {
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

  return {
    strategy: "transcode",
    format: options.format,
    durationSeconds,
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
}): string[] {
  const args: string[] = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-nostdin",
  ];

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

  if (options.plan.strategy === "remux") {
    args.push("-threads", "0", "-c", "copy");
  } else {
    args.push(
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-vf",
      "scale=-2:360:flags=fast_bilinear",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-tune",
      "zerolatency",
      "-g",
      "48",
      "-keyint_min",
      "24",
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
      "-b:a",
      `${options.plan.audioKbps}k`,
      "-ac",
      "2"
    );
  }

  args.push("-fs", String(HARD_FFMPEG_FS_CAP_BYTES));

  if (options.plan.format === "mkv") {
    args.push("-f", "matroska", "pipe:1");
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

  // 2. Otherwise pick best source to downscale cleanly: 480p first, then 720p, then lowest >= 360p, then any
  const rank = (l: T): number => {
    let score = 0;
    if (l.direct) score += 1000;
    if (l.resolution === 480) score += 500;
    else if (l.resolution === 720) score += 400;
    else if (l.resolution === 360) score += 300;
    else if (l.resolution === 1080) score += 200;
    else if (l.resolution > 0) score += 100 - Math.abs(480 - l.resolution) / 20;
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
