import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { assertSafeMovieboxRelayUrl, buildMovieboxFfmpegHeaders } from "./moviebox-relay";
import { sanitizeMp4Filename } from "./moviebox";
import { getFfmpegPathOrNull, verifyFfmpegStartup } from "./ffmpeg";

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

function getMetaPath(jobId: string): string {
  return path.join(os.tmpdir(), `mb-mux-${jobId}.json`);
}

function saveJobMeta(job: MuxJobRecord) {
  try {
    fs.writeFileSync(getMetaPath(job.jobId), JSON.stringify(job), "utf8");
  } catch {
    // Non-fatal
  }
}

function pruneExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of muxJobs.entries()) {
    if (job.expiresAt <= now) {
      muxJobs.delete(id);
      if (job.filePath) {
        void fs.promises.unlink(job.filePath).catch(() => {});
      }
      void fs.promises.unlink(getMetaPath(id)).catch(() => {});
    }
  }
}

export function isFfmpegAvailable(): boolean {
  return verifyFfmpegStartup().available;
}

export function getMuxJob(jobId: string): MuxJobRecord | null {
  pruneExpiredJobs();
  let job = muxJobs.get(jobId) ?? null;
  if (!job) {
    try {
      const metaRaw = fs.readFileSync(getMetaPath(jobId), "utf8");
      const parsed = JSON.parse(metaRaw) as MuxJobRecord;
      if (parsed && parsed.jobId === jobId) {
        muxJobs.set(jobId, parsed);
        job = parsed;
      }
    } catch {
      return null;
    }
  }
  if (!job || job.expiresAt <= Date.now()) return null;
  return job;
}

export async function startMuxJob(options: {
  manifestUrl: string;
  signCookie?: string;
  filename: string;
}): Promise<{ ok: true; jobId: string } | { ok: false; status: number; error: string }> {
  pruneExpiredJobs();

  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    return {
      ok: false,
      status: 503,
      error: "DASH/4K muxing requires FFmpeg, which is unavailable on this runtime",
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
  saveJobMeta(record);

  const args = [
    "-y",
    "-threads",
    "2",
    "-headers",
    buildMovieboxFfmpegHeaders(options.signCookie),
    "-i",
    check.url.toString(),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-dn",
    "-sn",
    "-map_chapters",
    "-1",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    outPath,
  ];

  const child = spawn(ffmpegBin, args, { stdio: ["ignore", "ignore", "pipe"] });
  let stderrTail = "";

  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1000);
    if (record.state === "muxing" && record.progress < 90) {
      record.progress = Math.min(90, record.progress + 5);
      saveJobMeta(record);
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
    saveJobMeta(record);
  });

  child.on("error", () => {
    record.state = "error";
    record.progress = 0;
    record.error = "Failed to launch ffmpeg";
    saveJobMeta(record);
  });

  return { ok: true, jobId };
}
