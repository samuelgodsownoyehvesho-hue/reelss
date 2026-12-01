import { NextRequest, NextResponse } from "next/server";
import { openMovieboxRelayResponse } from "./moviebox-relay-core";
import {
  applyChunkedStreamingHeaders,
  applySafeContentLengthHeader,
} from "./stream-headers";

export {
  assertSafeMovieboxRelayUrl,
  buildMovieboxFfmpegHeaders,
  isMovieboxRelayHostAllowed,
  openMovieboxRelayResponse,
  openMovieboxRelayUpstreamStream,
  type RelayOpenedMedia,
  type RelayOpenError,
} from "./moviebox-relay-core";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function handleMovieboxRelay(
  req: NextRequest,
  mode: "stream" | "download"
): Promise<NextResponse> {
  const upstreamAbort = new AbortController();
  const onAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const opened = await openMovieboxRelayResponse({
      searchParams: req.nextUrl.searchParams,
      method: req.method,
      rangeHeader: req.headers.get("range"),
      mode,
      signal: upstreamAbort.signal,
    });

    if (!opened.ok) {
      upstreamAbort.abort();
      return NextResponse.json(
        { error: opened.error, code: opened.status },
        { status: opened.status, headers: CORS_HEADERS }
      );
    }

    const outHeaders = new Headers(CORS_HEADERS);
    applyChunkedStreamingHeaders(outHeaders, {
      contentType: opened.contentType,
      attachmentFilename: mode === "download" ? opened.safeFilename : null,
      acceptRanges: true,
    });
    if (opened.contentRange) outHeaders.set("Content-Range", opened.contentRange);
    outHeaders.set("Accept-Ranges", opened.acceptRanges);
    applySafeContentLengthHeader(outHeaders, opened.safeContentLength);

    if (opened.isHead) {
      void opened.upstreamRes.body?.cancel().catch(() => {});
      return new NextResponse(null, { status: 200, headers: outHeaders });
    }

    // For small bounded 206 byte ranges <= 4 MiB, return Uint8Array so NextResponse preserves Content-Length
    if (opened.status === 206 && opened.safeContentLength) {
      const smallBuf = new Uint8Array(await opened.upstreamRes.arrayBuffer());
      applySafeContentLengthHeader(outHeaders, String(smallBuf.byteLength));
      return new NextResponse(smallBuf, {
        status: 206,
        headers: outHeaders,
      });
    }

    const reader = opened.upstreamRes.body!.getReader();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value) controller.enqueue(value);
        } catch (err) {
          upstreamAbort.abort();
          controller.error(err);
        }
      },
      cancel() {
        upstreamAbort.abort();
        void reader.cancel().catch(() => {});
      },
    });

    return new NextResponse(stream, {
      status: opened.status,
      headers: outHeaders,
    });
  } catch {
    upstreamAbort.abort();
    return NextResponse.json(
      { error: "Upstream media relay failed", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  } finally {
    req.signal.removeEventListener("abort", onAbort);
  }
}
