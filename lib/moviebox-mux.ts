import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { assertSafeMovieboxRelayUrl } from "./moviebox-relay";
import { sanitizeMp4Filename } from "./moviebox";

export interface MuxJobRecord {
  jobId: string;
  state: "queued" | "muxing" | "done" | "error";
  progress: number;
  url: string | null;
  filePath: string | null;
  filename: string;
  error?: string;
  expiresAt: number;
}

const JOB_TTL_MS = 30 * 60 * 1000;
const muxJobs = new Map<string, MuxJobRecord>();

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of muxJobs.entries()) {
    if (job.expiresAt <= now) {
      muxJobs.delete(id);
      if (job.filePath) {
        void fs.promises.unlink(job.filePath).catch(() => {});
      }
    }
  }
}

export function isFfmpegAvailable(): boolean {
  return fs.existsSync("/usr/bin/ffmpeg") || fs.existsSync("/usr/local/bin/ffmpeg");
}

function getFfmpegPath(): string {
  if (fs.existsSync("/usr/bin/ffmpeg")) return "/usr/bin/ffmpeg";
  if (fs.existsSync("/usr/local/bin/ffmpeg")) return "/usr/local/bin/ffmpeg";
  return "ffmpeg";
}

export function getMuxJob(jobId: string): MuxJobRecord | null {
  pruneExpiredJobs();
  const job = muxJobs.get(jobId);
  if (!job || job.expiresAt <= Date.now()) return null;
  return job;
}

export async function startMuxJob(options: {
  manifestUrl: string;
  signCookie?: string;
  filename: string;
}): Promise<{ ok: true; jobId: string } | { ok: false; status: number; error: string }> {
  pruneExpiredJobs();

  if (!isFfmpegAvailable()) {
    return {
      ok: false,
      status: 501,
      error: "DASH/4K muxing requires ffmpeg (unavailable on this serverless runtime)",
    };
  }

  const check = await assertSafeMovieboxRelayUrl(options.manifestUrl);
  if (!check.ok) {
    return { ok: false, status: check.status, error: check.reason };
  }

  const jobId = crypto.randomBytes(12).toString("hex");
  const safeName = sanitizeMp4Filename(options.filename);
  const outPath = path.join(os.tmpdir(), `mb-mux-${jobId}.mp4`);

  const record: MuxJobRecord = {
    jobId,
    state: "muxing",
    progress: 15,
    url: null,
    filePath: outPath,
    filename: safeName,
    expiresAt: Date.now() + JOB_TTL_MS,
  };
  muxJobs.set(jobId, record);

  const headerLines = [
    "User-Agent: ExoPlayerLib/2.19.1",
    "Referer: https://www.movieboxpro.app/",
  ];
  if (options.signCookie) {
    headerLines.push(`Cookie: ${options.signCookie.replace(/[\r\n]/g, "")}`);
  }

  const args = [
    "-y",
    "-headers",
    `${headerLines.join("\r\n")}\r\n`,
    "-i",
    check.url.toString(),
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outPath,
  ];

  const child = spawn(getFfmpegPath(), args, { stdio: ["ignore", "ignore", "pipe"] });
  let stderrTail = "";

  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1000);
    if (record.state === "muxing" && record.progress < 90) {
      record.progress = Math.min(90, record.progress + 5);
    }
  });

  child.on("close", (code) => {
    if (code === 0 && fs.existsSync(outPath)) {
      record.state = "done";
      record.progress = 100;
      record.url = `/api/mux/${jobId}?download=1`;
    } else {
      record.state = "error";
      record.progress = 0;
      record.error = "Muxing failed for this stream";
      void fs.promises.unlink(outPath).catch(() => {});
      record.filePath = null;
    }
  });

  child.on("error", () => {
    record.state = "error";
    record.progress = 0;
    record.error = "Failed to launch ffmpeg";
  });

  return { ok: true, jobId };
}
