import fs from "node:fs";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { getMuxJob } from "@/lib/moviebox-mux";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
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
    if (job.state !== "done" || !job.filePath || !fs.existsSync(job.filePath)) {
      return NextResponse.json(
        { error: "Prepared MP4 is not ready yet", code: 409 },
        { status: 409, headers: CORS_HEADERS }
      );
    }

    const stat = await fs.promises.stat(job.filePath);
    const nodeStream = fs.createReadStream(job.filePath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "video/mp4",
        "Content-Length": String(stat.size),
        "Content-Disposition": `attachment; filename="${job.filename}"`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      },
    });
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
