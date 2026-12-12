import fs from "node:fs";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { getMuxJob, isFfmpegAvailable } from "@/lib/moviebox-mux";
import { isServerlessDeployment } from "@/lib/braflix-fallback";
import { getRemuxServerOrigin, proxyToRemuxServer } from "@/lib/remux-proxy";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
  shouldIncludeContentLength,
} from "@/lib/stream-headers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

function handleDownloadResponse(req: NextRequest, job: NonNullable<ReturnType<typeof getMuxJob>>) {
  if (job.state !== "done" || !job.filePath || !fs.existsSync(job.filePath)) {
    return NextResponse.json(
      { error: "Prepared MP4 is not ready yet", code: 409 },
      { status: 409, headers: CORS_HEADERS }
    );
  }

  const stat = fs.statSync(job.filePath);
  if (stat.size <= 0) {
    return NextResponse.json(
      { error: "Prepared MP4 file is empty", code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }
  const outHeaders = new Headers(CORS_HEADERS);
  applyChunkedStreamingHeaders(outHeaders, {
    contentType: "video/mp4",
    attachmentFilename: job.filename,
    acceptRanges: true,
  });

  const rangeHeader = req.headers.get("range");
  if (req.method === "HEAD") {
    const safeLen = shouldIncludeContentLength({
      method: "HEAD",
      status: 200,
      rawContentLength: stat.size,
    });
    applySafeContentLengthHeader(outHeaders, safeLen);
    return new NextResponse(null, { status: 200, headers: outHeaders });
  }

  let start = 0;
  let end = stat.size - 1;
  let status = 200;

  if (rangeHeader) {
    const m = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
    if (m) {
      const parsedStart = Number.parseInt(m[1], 10);
      const parsedEnd = m[2] ? Number.parseInt(m[2], 10) : stat.size - 1;
      if (
        !Number.isFinite(parsedStart) ||
        parsedStart >= stat.size ||
        !Number.isFinite(parsedEnd) ||
        parsedEnd < parsedStart
      ) {
        return new NextResponse(null, {
          status: 416,
          headers: {
            ...CORS_HEADERS,
            "Content-Range": `bytes */${stat.size}`,
          },
        });
      }
      start = parsedStart;
      end = Math.min(stat.size - 1, parsedEnd);
      status = 206;
      outHeaders.set("Content-Range", `bytes ${start}-${end}/${stat.size}`);
    }
  }

  const safeLen = shouldIncludeContentLength({
    method: "GET",
    status,
    rawContentLength: end - start + 1,
    contentRange: outHeaders.get("content-range"),
  });
  applySafeContentLengthHeader(outHeaders, safeLen);

  const chunkLen = end - start + 1;
  if (status === 206 && safeLen && chunkLen > 0 && chunkLen <= 4 * 1024 * 1024) {
    const buf = Buffer.allocUnsafe(chunkLen);
    const fd = fs.openSync(job.filePath, "r");
    try {
      fs.readSync(fd, buf, 0, chunkLen, start);
    } finally {
      fs.closeSync(fd);
    }
    applySafeContentLengthHeader(outHeaders, String(chunkLen));
    return new NextResponse(new Uint8Array(buf), {
      status: 206,
      headers: outHeaders,
    });
  }

  const nodeStream = fs.createReadStream(job.filePath, { start, end });
  const destroyStream = () => {
    if (!nodeStream.destroyed) nodeStream.destroy();
  };
  req.signal.addEventListener("abort", destroyStream, { once: true });
  nodeStream.once("close", () => req.signal.removeEventListener("abort", destroyStream));

  const rawWebStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  const reader = rawWebStream.getReader();
  const webStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (err) {
        destroyStream();
        controller.error(err);
      }
    },
    cancel() {
      destroyStream();
      void reader.cancel().catch(() => {});
    },
  });

  return new NextResponse(webStream, {
    status,
    headers: outHeaders,
  });
}

export async function HEAD(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  if ((isServerlessDeployment() || !isFfmpegAvailable()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req);
      if (proxied) return proxied;
    } catch {
      // Fall through
    }
  }

  const { jobId } = await context.params;
  if (!/^[a-f0-9]{16,48}$/i.test(jobId)) {
    return NextResponse.json(
      { error: "Invalid jobId", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }
  const job = getMuxJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: "Mux job not found or expired", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }
  if (req.nextUrl.searchParams.get("download") === "1") {
    return handleDownloadResponse(req, job);
  }
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  if ((isServerlessDeployment() || !isFfmpegAvailable()) && getRemuxServerOrigin()) {
    try {
      const proxied = await proxyToRemuxServer(req);
      if (proxied) return proxied;
    } catch {
      // Fall through
    }
  }

  const { jobId } = await context.params;
  if (!/^[a-f0-9]{16,48}$/i.test(jobId)) {
    return NextResponse.json(
      { error: "Invalid jobId", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const job = getMuxJob(jobId);
  if (!job) {
    return NextResponse.json(
      { error: "Mux job not found or expired", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  }

  if (req.nextUrl.searchParams.get("download") === "1") {
    return handleDownloadResponse(req, job);
  }

  return NextResponse.json(
    {
      state: job.state,
      progress: job.progress,
      url: job.url,
      error: job.error ?? null,
    },
    { status: 200, headers: CORS_HEADERS }
  );
}
