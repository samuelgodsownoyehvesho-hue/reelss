import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  buildFfmpegDataSaverArgs,
  getFfmpegPathOrNull,
  isFragmentedMp4Header,
  isStaticFfmpegBinary,
  STRICT_DATA_SAVER_MAX_BYTES,
  type DataSaverFormat,
  type DataSaverPlan,
} from "./ffmpeg";
import {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
  openMovieboxRelayUpstreamStream,
} from "./moviebox-relay";
import {
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
  rewriteUrlHost,
} from "./file-resolver";

export interface DataSaverJobCandidate {
  url: string;
  signCookie?: string;
  plan: DataSaverPlan;
  isBraflixFallback?: boolean;
}

export interface DataSaverJobRecord {
  jobId: string;
  cacheKey?: string;
  state: "queued" | "preparing" | "done" | "error";
  progress: number;
  url: string | null;
  filePath: string | null;
  filename: string;
  format: DataSaverFormat;
  fileSize?: number;
  error?: string;
  expiresAt: number;
}

const JOB_TTL_MS = 30 * 60 * 1000;
const DATASAVER_BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const datasaverJobs = new Map<string, DataSaverJobRecord>();

function getMetaPath(jobId: string): string {
  return path.join(os.tmpdir(), `ds-job-${jobId}.json`);
}

function saveJobMeta(job: DataSaverJobRecord) {
  try {
    fs.writeFileSync(getMetaPath(job.jobId), JSON.stringify(job), "utf8");
  } catch {
    // Non-fatal
  }
}

export function pruneExpiredDataSaverJobs() {
  const now = Date.now();
  for (const [id, job] of datasaverJobs.entries()) {
    if (job.expiresAt <= now) {
      datasaverJobs.delete(id);
      if (job.filePath) {
        void fs.promises.unlink(job.filePath).catch(() => {});
      }
      void fs.promises.unlink(getMetaPath(id)).catch(() => {});
    }
  }
}

export function getDataSaverJob(jobId: string): DataSaverJobRecord | null {
  pruneExpiredDataSaverJobs();
  let job = datasaverJobs.get(jobId) ?? null;
  if (!job) {
    try {
      const metaRaw = fs.readFileSync(getMetaPath(jobId), "utf8");
      const parsed = JSON.parse(metaRaw) as DataSaverJobRecord;
      if (parsed && parsed.jobId === jobId) {
        datasaverJobs.set(jobId, parsed);
        job = parsed;
      }
    } catch {
      return null;
    }
  }
  if (!job || job.expiresAt <= Date.now()) return null;
  return job;
}

export function findReusableDataSaverJob(
  cacheKey: string | undefined
): DataSaverJobRecord | null {
  if (!cacheKey) return null;
  pruneExpiredDataSaverJobs();
  const now = Date.now();
  for (const job of datasaverJobs.values()) {
    if (job.cacheKey !== cacheKey || job.expiresAt <= now) continue;
    if (job.state === "preparing") {
      return job;
    }
    if (job.state === "done" && job.filePath && fs.existsSync(job.filePath)) {
      return job;
    }
  }
  return null;
}

function parseOutTimeSecondsFromProgress(chunkText: string): number | null {
  let latestSeconds: number | null = null;
  const lines = chunkText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("out_time_us=")) {
      const val = Number.parseInt(trimmed.slice("out_time_us=".length), 10);
      if (Number.isFinite(val) && val >= 0) {
        latestSeconds = val / 1_000_000;
      }
    } else if (trimmed.startsWith("out_time_ms=")) {
      const val = Number.parseInt(trimmed.slice("out_time_ms=".length), 10);
      if (Number.isFinite(val) && val >= 0) {
        latestSeconds = val / 1_000_000;
      }
    }
  }
  return latestSeconds;
}

async function runSingleCandidateToFile(options: {
  ffmpegBin: string;
  inputMode: "url" | "pipe";
  candidate: DataSaverJobCandidate;
  outPath: string;
  durationSeconds: number;
  onProgress: (pct: number) => void;
}): Promise<{ ok: true; size: number } | { ok: false; error: string }> {
  const { ffmpegBin, inputMode, candidate, outPath, durationSeconds, onProgress } = options;
  const upstreamAbort = new AbortController();
  let inputReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  if (inputMode === "pipe") {
    try {
      if (candidate.isBraflixFallback) {
        const res = await fetch(candidate.url, {
          method: "GET",
          headers: {
            "User-Agent": DATASAVER_BROWSER_UA,
            Accept: "*/*",
          },
          redirect: "follow",
          signal: upstreamAbort.signal,
        });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (!res.ok || !res.body || ct.includes("text/html") || ct.includes("application/json")) {
          void res.body?.cancel().catch(() => {});
          return { ok: false, error: `Upstream fallback HTTP ${res.status}` };
        }
        inputReader = res.body.getReader();
      } else {
        const check = await assertSafeMovieboxRelayUrl(candidate.url);
        if (!check.ok) {
          return { ok: false, error: check.reason };
        }
        const upstream = await openMovieboxRelayUpstreamStream({
          rawUrl: check.url.toString(),
          signCookie: candidate.signCookie || undefined,
          signal: upstreamAbort.signal,
        });
        if (!upstream.ok) {
          return { ok: false, error: upstream.reason };
        }
        inputReader = upstream.stream.getReader();
      }
    } catch {
      return { ok: false, error: "Upstream stream failed" };
    }
  }

  const headersRaw =
    inputMode === "url"
      ? candidate.isBraflixFallback
        ? `User-Agent: ${DATASAVER_BROWSER_UA}\r\n`
        : buildMovieboxFfmpegHeaders(candidate.signCookie || undefined)
      : undefined;

  const args = buildFfmpegDataSaverArgs({
    inputUrl: inputMode === "pipe" ? "pipe:0" : candidate.url,
    headersRaw,
    plan: candidate.plan,
    outputPath: outPath,
    progressPipe: true,
  });

  return new Promise((resolve) => {
    const child = spawn(ffmpegBin, args, {
      stdio: [inputMode === "pipe" ? "pipe" : "ignore", "pipe", "pipe"],
    });

    let settled = false;
    let stderrTail = "";
    let lastReportedPct = 5;

    const killAll = () => {
      upstreamAbort.abort();
      if (inputReader) {
        void inputReader.cancel().catch(() => {});
      }
      if (!child.killed) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    };

    // Guard runaway jobs (max 9 minutes)
    const wallTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        killAll();
        void fs.promises.unlink(outPath).catch(() => {});
        resolve({ ok: false, error: "Data Saver prepare timed out" });
      }
    }, 9 * 60 * 1000);

    if (inputMode === "pipe" && inputReader) {
      child.stdin?.on("error", () => {
        upstreamAbort.abort();
        void inputReader?.cancel().catch(() => {});
      });

      void (async () => {
        try {
          while (!settled && inputReader) {
            const { done, value } = await inputReader.read();
            if (done) {
              child.stdin?.end();
              break;
            }
            if (value && child.stdin && !child.stdin.destroyed) {
              const ok = child.stdin.write(value);
              if (!ok) {
                await new Promise<void>((resDrain) => {
                  const onDrain = () => {
                    child.stdin?.off("close", onDrain);
                    resDrain();
                  };
                  child.stdin?.once("drain", onDrain);
                  child.stdin?.once("close", onDrain);
                });
              }
            }
          }
        } catch {
          try {
            child.stdin?.end();
          } catch {
            // ignore
          }
        }
      })();
    }

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      const outSecs = parseOutTimeSecondsFromProgress(text);
      if (outSecs !== null && durationSeconds > 0) {
        const pct = Math.min(
          95,
          Math.max(lastReportedPct, Math.round((outSecs / durationSeconds) * 94))
        );
        if (pct > lastReportedPct) {
          lastReportedPct = pct;
          onProgress(pct);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(wallTimer);
      upstreamAbort.abort();
      if (inputReader) {
        void inputReader.cancel().catch(() => {});
      }

      if (code === 0 && fs.existsSync(outPath)) {
        const stat = fs.statSync(outPath);
        if (stat.size > 0 && stat.size <= STRICT_DATA_SAVER_MAX_BYTES) {
          resolve({ ok: true, size: stat.size });
          return;
        }
        void fs.promises.unlink(outPath).catch(() => {});
        resolve({
          ok: false,
          error:
            stat.size > STRICT_DATA_SAVER_MAX_BYTES
              ? "Prepared file exceeded strict 200 MB Data Saver limit"
              : "Prepared file was empty",
        });
        return;
      }

      void fs.promises.unlink(outPath).catch(() => {});
      resolve({
        ok: false,
        error: stderrTail.trim() || `FFmpeg exited with code ${code ?? "null"}`,
      });
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(wallTimer);
      killAll();
      void fs.promises.unlink(outPath).catch(() => {});
      resolve({ ok: false, error: err.message || "Failed to launch ffmpeg" });
    });
  });
}

export async function probeUrlIsFragmentedMp4(options: {
  url: string;
  signCookie?: string;
  isBraflixFallback?: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; fragmented: boolean; size: number | null }> {
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 5000);
  const combinedSignal = options.signal
    ? AbortSignal.any([timeoutCtrl.signal, options.signal])
    : timeoutCtrl.signal;

  try {
    let sampleBuf: Buffer | null = null;
    let totalSize: number | null = null;

    if (options.isBraflixFallback) {
      const res = await fetch(options.url, {
        method: "GET",
        headers: {
          "User-Agent": DATASAVER_BROWSER_UA,
          Range: "bytes=0-1023",
          Accept: "*/*",
        },
        redirect: "follow",
        signal: combinedSignal,
      });
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        return { ok: false, fragmented: false, size: null };
      }
      const cr = res.headers.get("content-range");
      const m = cr?.match(/\/(\d+)$/);
      if (m) totalSize = Number.parseInt(m[1], 10);
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < 1024) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.byteLength;
      }
      void reader.cancel().catch(() => {});
      sampleBuf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    } else {
      const upstream = await openMovieboxRelayUpstreamStream({
        rawUrl: options.url,
        signCookie: options.signCookie || undefined,
        range: "bytes=0-1023",
        signal: combinedSignal,
      });
      if (!upstream.ok) {
        return { ok: false, fragmented: false, size: null };
      }
      const cr = upstream.contentRange;
      const m = cr?.match(/\/(\d+)$/);
      if (m) {
        totalSize = Number.parseInt(m[1], 10);
      } else if (upstream.contentLength && upstream.status === 200) {
        totalSize = upstream.contentLength;
      }
      const reader = upstream.stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < 1024) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.byteLength;
      }
      void reader.cancel().catch(() => {});
      sampleBuf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    }

    return {
      ok: true,
      fragmented: sampleBuf ? isFragmentedMp4Header(sampleBuf) : false,
      size: totalSize,
    };
  } catch {
    return { ok: false, fragmented: false, size: null };
  } finally {
    clearTimeout(timer);
  }
}

export function startDataSaverJob(options: {
  candidates: DataSaverJobCandidate[];
  fallbackResolver?: () => Promise<DataSaverJobCandidate[]>;
  cacheKey?: string;
  filename: string;
  format: DataSaverFormat;
}):
  | {
      ok: true;
      jobId: string;
      state: "preparing" | "done";
      progress: number;
      url: string | null;
    }
  | { ok: false; status: number; error: string } {
  pruneExpiredDataSaverJobs();

  const existing = findReusableDataSaverJob(options.cacheKey);
  if (existing) {
    if (existing.state === "done" && existing.url) {
      return {
        ok: true,
        jobId: existing.jobId,
        state: "done",
        progress: 100,
        url: existing.url,
      };
    }
    if (existing.state === "preparing") {
      return {
        ok: true,
        jobId: existing.jobId,
        state: "preparing",
        progress: existing.progress,
        url: null,
      };
    }
  }

  const ffmpegBin = getFfmpegPathOrNull();
  if (!ffmpegBin) {
    return {
      ok: false,
      status: 503,
      error: "FFmpeg binary is unavailable on this runtime for 360p Data Saver transcoding",
    };
  }

  if (options.candidates.length === 0 && !options.fallbackResolver) {
    return {
      ok: false,
      status: 404,
      error: "No compatible video source found",
    };
  }

  const jobId = crypto.randomBytes(12).toString("hex");
  const outPath = path.join(os.tmpdir(), `ds-job-${jobId}.${options.format}`);

  const record: DataSaverJobRecord = {
    jobId,
    cacheKey: options.cacheKey,
    state: "preparing",
    progress: 5,
    url: null,
    filePath: outPath,
    filename: options.filename,
    format: options.format,
    expiresAt: Date.now() + JOB_TTL_MS,
  };
  datasaverJobs.set(jobId, record);
  saveJobMeta(record);

  const expandCandidates = (rawList: DataSaverJobCandidate[]): DataSaverJobCandidate[] => {
    const out: DataSaverJobCandidate[] = [];
    for (const c of rawList) {
      out.push(c);
      if (c.isBraflixFallback) {
        const altHost = c.url.startsWith(PRIMARY_DOWNLOAD_HOST)
          ? SECONDARY_DOWNLOAD_HOST
          : PRIMARY_DOWNLOAD_HOST;
        out.push({ ...c, url: rewriteUrlHost(c.url, altHost) });
      }
    }
    return out;
  };

  const runCandidateList = async (
    cands: DataSaverJobCandidate[]
  ): Promise<{ ok: true; size: number } | { ok: false; error: string }> => {
    let lastErr = "Failed to prepare Data Saver download";
    for (const cand of expandCandidates(cands)) {
      const duration = Math.max(60, cand.plan.durationSeconds || 5400);
      // Use direct native HTTP url mode first on system FFmpeg to eliminate Node pipe stalls/overhead; fall back to pipe:0
      const modes: Array<"url" | "pipe"> = isStaticFfmpegBinary(ffmpegBin)
        ? ["pipe"]
        : ["url", "pipe"];

      for (const mode of modes) {
        const result = await runSingleCandidateToFile({
          ffmpegBin,
          inputMode: mode,
          candidate: cand,
          outPath,
          durationSeconds: duration,
          onProgress: (pct) => {
            if (record.state === "preparing" && pct > record.progress) {
              record.progress = pct;
              saveJobMeta(record);
            }
          },
        });

        if (result.ok) {
          return result;
        }
        lastErr = result.error;
      }
    }
    return { ok: false, error: lastErr };
  };

  void (async () => {
    let finalResult = await runCandidateList(options.candidates);

    if (!finalResult.ok && options.fallbackResolver) {
      const lazyCands = await options.fallbackResolver().catch(() => []);
      if (lazyCands.length > 0) {
        finalResult = await runCandidateList(lazyCands);
      }
    }

    if (finalResult.ok) {
      record.state = "done";
      record.progress = 100;
      record.fileSize = finalResult.size;
      record.url = `/api/datasaver?jobId=${jobId}&download=1`;
      saveJobMeta(record);
      return;
    }

    record.state = "error";
    record.progress = 0;
    record.filePath = null;
    record.error = finalResult.error;
    saveJobMeta(record);
  })();

  return { ok: true, jobId, state: "preparing", progress: 5, url: null };
}
