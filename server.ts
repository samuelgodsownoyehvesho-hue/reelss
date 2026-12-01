import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import next from "next";
import { openMovieboxRelayResponse } from "./lib/moviebox-relay-core";
import {
  MAX_BUFFERED_CONTENT_LENGTH_BYTES,
  resolveSafeStreamContentLength,
} from "./lib/stream-headers";

const require = createRequire(import.meta.url);

const STREAMING_API_PREFIXES = [
  "/api/download",
  "/api/stream",
  "/api/datasaver",
  "/api/mux",
  "/api/dl",
  "/api/file",
  "/api/batch-zip",
];

function verifyFfmpegAtStartup(): {
  available: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
} {
  let staticPath: string | null = null;
  try {
    const resolved: unknown = require("ffmpeg-static");
    if (typeof resolved === "string" && resolved.trim()) {
      staticPath = resolved.trim();
    }
  } catch {
    staticPath = null;
  }

  const candidates = Array.from(
    new Set(
      [
        process.env.FFMPEG_PATH?.trim(),
        "/usr/bin/ffmpeg",
        "/usr/local/bin/ffmpeg",
        "ffmpeg",
        staticPath,
        path.join(process.cwd(), "node_modules", "ffmpeg-static", "ffmpeg"),
      ].filter((v): v is string => Boolean(v))
    )
  );

  const errors: string[] = [];
  for (const bin of candidates) {
    try {
      if (bin !== "ffmpeg" && !fs.existsSync(bin)) {
        errors.push(`${bin}: not found`);
        continue;
      }
      const version = execFileSync(bin, ["-version"], {
        timeout: 3000,
        stdio: ["ignore", "pipe", "pipe"],
      })
        .toString("utf8")
        .split("\n")[0]
        ?.trim();
      console.log(`[server] FFmpeg ready: ${bin} (${version || "ffmpeg"})`);
      return { available: true, path: bin, version: version || "ffmpeg", error: null };
    } catch (err: unknown) {
      errors.push(`${bin}: ${err instanceof Error ? err.message : "exec failed"}`);
    }
  }

  const message = `FFmpeg executable unavailable (${errors.join("; ")})`;
  console.error(`[server] ${message}`);
  return { available: false, path: null, version: null, error: message };
}

function isStreamingApiRequest(reqPath: string): boolean {
  return STREAMING_API_PREFIXES.some(
    (prefix) => reqPath === prefix || reqPath.startsWith(`${prefix}/`)
  );
}

function parseContentRangeSpan(raw: string | number | string[] | undefined): number | null {
  if (!raw || Array.isArray(raw)) return null;
  const m = String(raw)
    .trim()
    .match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  const start = Number.parseInt(m[1], 10);
  const end = Number.parseInt(m[2], 10);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return end - start + 1;
}

function shouldStripContentLength(
  method: string,
  statusCode: number,
  rawLen: string | number | string[] | undefined,
  contentRange: string | number | string[] | undefined
): boolean {
  const upperMethod = method.toUpperCase();
  if (upperMethod === "HEAD") return false;
  if (statusCode !== 200 && statusCode !== 206) return false;

  if (statusCode === 200) {
    // Cloud Run buffers responses with Content-Length and rejects > 32 MiB.
    // Omit Content-Length on GET 200 streaming/download routes unless <= 4 MiB JSON/small payload.
    const ctSafe = resolveSafeStreamContentLength(
      Array.isArray(rawLen) ? rawLen[0] : rawLen,
      MAX_BUFFERED_CONTENT_LENGTH_BYTES
    );
    return ctSafe === null;
  }

  // 206 Partial Content: allow Content-Length ONLY if bounded <= 4 MiB
  const span = parseContentRangeSpan(contentRange);
  if (span !== null) {
    return resolveSafeStreamContentLength(span, MAX_BUFFERED_CONTENT_LENGTH_BYTES) === null;
  }
  return (
    resolveSafeStreamContentLength(
      Array.isArray(rawLen) ? rawLen[0] : rawLen,
      MAX_BUFFERED_CONTENT_LENGTH_BYTES
    ) === null
  );
}

function applySafeStreamContentLength(
  res: Response,
  rawLength: string | number | null | undefined
): void {
  res.removeHeader("Content-Length");
  const safeLen = resolveSafeStreamContentLength(rawLength);
  if (safeLen) {
    res.setHeader("Content-Length", safeLen);
  }
}

function pipeWebBodyToResponse(
  body: ReadableStream<Uint8Array>,
  res: Response,
  onCleanup?: () => void
): void {
  const readable = Readable.fromWeb(
    body as unknown as import("node:stream/web").ReadableStream
  );
  let cleaned = false;
  const finishCleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      onCleanup?.();
    } catch {
      // ignore cleanup failures
    }
  };
  readable.on("error", () => {
    if (!res.headersSent) {
      res.status(502).json({ error: "Upstream stream failed", code: 502 });
    } else if (!res.writableEnded) {
      res.destroy();
    }
    finishCleanup();
  });
  res.on("close", () => {
    if (!res.writableFinished && !readable.destroyed) {
      readable.destroy();
    }
    finishCleanup();
  });
  res.on("finish", finishCleanup);
  if (!res.headersSent && typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }
  readable.pipe(res);
}

async function handleDirectRelayRoute(
  req: Request,
  res: Response,
  mode: "stream" | "download"
): Promise<void> {
  const upstreamAbort = new AbortController();
  const onDisconnect = () => {
    if (!res.writableFinished) {
      upstreamAbort.abort();
    }
  };
  res.on("close", onDisconnect);
  const unwatch = () => {
    res.off("close", onDisconnect);
  };

  try {
    const parsedUrl = new URL(req.originalUrl, "http://localhost");
    const opened = await openMovieboxRelayResponse({
      searchParams: parsedUrl.searchParams,
      method: req.method,
      rangeHeader: req.header("range") || null,
      mode,
      signal: upstreamAbort.signal,
    });

    if (!opened.ok) {
      unwatch();
      upstreamAbort.abort();
      if (!res.headersSent) {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Cache-Control", "no-store");
        res.status(opened.status).json({
          error: opened.error,
          code: opened.status,
        });
      }
      return;
    }

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Content-Type", opened.contentType);
    if (opened.disposition) {
      res.setHeader("Content-Disposition", opened.disposition);
    }
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Accept-Ranges", opened.acceptRanges);
    if (opened.contentRange) {
      res.setHeader("Content-Range", opened.contentRange);
    }

    if (opened.isHead) {
      void opened.upstreamRes.body?.cancel().catch(() => {});
      unwatch();
      res.status(200);
      if (opened.safeContentLength) {
        res.setHeader("Content-Length", opened.safeContentLength);
      }
      res.end();
      return;
    }

    res.status(opened.status);
    if (opened.status === 206) {
      applySafeStreamContentLength(res, opened.safeContentLength);
    } else {
      res.removeHeader("Content-Length");
    }

    pipeWebBodyToResponse(opened.upstreamRes.body!, res, unwatch);
  } catch {
    unwatch();
    upstreamAbort.abort();
    if (!res.headersSent) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.status(502).json({
        error: "Upstream media relay failed",
        code: 502,
      });
    } else if (!res.writableEnded) {
      res.destroy();
    }
  }
}

async function startServer() {
  const dev = process.env.NODE_ENV !== "production";
  const hostname = process.env.HOST?.trim() || "0.0.0.0";
  const port = Number.parseInt(process.env.PORT || "3000", 10) || 3000;

  verifyFfmpegAtStartup();

  const createNextServer = next as unknown as (opts: {
    dev: boolean;
    hostname: string;
    port: number;
  }) => {
    prepare: () => Promise<void>;
    getRequestHandler: () => (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;
  };

  const nextApp = createNextServer({ dev, hostname, port });
  await nextApp.prepare();
  const handle = nextApp.getRequestHandler();

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Enforce Cloud Run safe streaming headers on all download/stream/mux routes
  app.use((req: Request, res: Response, nextFn: NextFunction) => {
    if (!isStreamingApiRequest(req.path)) {
      nextFn();
      return;
    }

    const origWriteHead = res.writeHead.bind(res);
    const origSetHeader = res.setHeader.bind(res);
    const origFlushHeaders = res.flushHeaders.bind(res);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    let headersFlushed = false;
    let capturedSafeLen: string | null = null;

    const capturePositiveLength = (raw: unknown): string | null => {
      const val = Array.isArray(raw) ? raw[0] : raw;
      if (val === undefined || val === null) return null;
      const trimmed = String(val).trim();
      if (!/^\d+$/.test(trimmed)) return null;
      const num = Number.parseInt(trimmed, 10);
      return Number.isFinite(num) && num > 0 ? String(num) : null;
    };

    const prepareFinalHeaders = (
      statusCode: number,
      headerObj?: http.OutgoingHttpHeaders
    ) => {
      if (headerObj) {
        for (const key of Object.keys(headerObj)) {
          if (key.toLowerCase() === "x-safe-content-length") {
            capturedSafeLen = capturePositiveLength(headerObj[key]) ?? capturedSafeLen;
            delete headerObj[key];
          }
        }
      }
      const headerSafe = res.getHeader("x-safe-content-length");
      if (headerSafe !== undefined) {
        capturedSafeLen = capturePositiveLength(headerSafe) ?? capturedSafeLen;
        res.removeHeader("x-safe-content-length");
        res.removeHeader("X-Safe-Content-Length");
      }

      const ctRaw =
        headerObj?.["content-type"] ??
        headerObj?.["Content-Type"] ??
        res.getHeader("content-type") ??
        "";
      const contentType = String(ctRaw).toLowerCase();
      const isJsonError = contentType.includes("application/json") || statusCode >= 400;
      const upperMethod = req.method.toUpperCase();

      if (isJsonError) return;

      origSetHeader("X-Content-Type-Options", "nosniff");

      if (upperMethod === "HEAD" && statusCode === 200) {
        if (capturedSafeLen) {
          res.removeHeader("Transfer-Encoding");
          res.removeHeader("transfer-encoding");
          origSetHeader("Content-Length", capturedSafeLen);
          if (headerObj) {
            delete headerObj["transfer-encoding"];
            delete headerObj["Transfer-Encoding"];
            headerObj["Content-Length"] = capturedSafeLen;
          }
        }
        return;
      }

      if (upperMethod === "GET" && statusCode === 206) {
        const crRaw =
          headerObj?.["content-range"] ??
          headerObj?.["Content-Range"] ??
          res.getHeader("content-range");
        const crStr = Array.isArray(crRaw) ? crRaw[0] : crRaw;
        const span = parseContentRangeSpan(crStr);
        const boundedLen =
          span !== null
            ? resolveSafeStreamContentLength(span, MAX_BUFFERED_CONTENT_LENGTH_BYTES)
            : resolveSafeStreamContentLength(
                capturedSafeLen ??
                  (headerObj?.["content-length"] ??
                    headerObj?.["Content-Length"] ??
                    res.getHeader("content-length"))?.toString(),
                MAX_BUFFERED_CONTENT_LENGTH_BYTES
              );

        if (boundedLen !== null) {
          res.removeHeader("Transfer-Encoding");
          res.removeHeader("transfer-encoding");
          origSetHeader("Content-Length", boundedLen);
          if (headerObj) {
            delete headerObj["transfer-encoding"];
            delete headerObj["Transfer-Encoding"];
            headerObj["Content-Length"] = boundedLen;
          }
        } else {
          res.removeHeader("Content-Length");
          res.removeHeader("content-length");
          if (headerObj) {
            delete headerObj["content-length"];
            delete headerObj["Content-Length"];
          }
        }
        return;
      }

      if (upperMethod === "GET" && statusCode === 200) {
        const rawLen =
          headerObj?.["content-length"] ??
          headerObj?.["Content-Length"] ??
          res.getHeader("content-length");
        const contentRange =
          headerObj?.["content-range"] ??
          headerObj?.["Content-Range"] ??
          res.getHeader("content-range");
        if (
          !contentType.includes("application/json") ||
          shouldStripContentLength(req.method, statusCode, rawLen, contentRange)
        ) {
          res.removeHeader("Content-Length");
          res.removeHeader("content-length");
          if (headerObj) {
            delete headerObj["content-length"];
            delete headerObj["Content-Length"];
          }
        }
      }
    };

    res.setHeader = ((name: string, value: number | string | readonly string[]) => {
      const lower = name.toLowerCase();
      if (lower === "x-safe-content-length") {
        capturedSafeLen = capturePositiveLength(value) ?? capturedSafeLen;
        return res;
      }
      if (lower === "content-length" && req.method.toUpperCase() === "GET") {
        const safe = resolveSafeStreamContentLength(
          Array.isArray(value) ? value[0] : value,
          MAX_BUFFERED_CONTENT_LENGTH_BYTES
        );
        if (safe === null) {
          res.removeHeader("Content-Length");
          return res;
        }
      }
      return origSetHeader(name, value);
    }) as typeof res.setHeader;

    if (typeof res.appendHeader === "function") {
      const origAppendHeader = res.appendHeader.bind(res);
      res.appendHeader = ((name: string, value: string | readonly string[]) => {
        const lower = name.toLowerCase();
        if (lower === "x-safe-content-length") {
          capturedSafeLen = capturePositiveLength(value) ?? capturedSafeLen;
          return res;
        }
        if (lower === "content-length" && req.method.toUpperCase() === "GET") {
          const safe = resolveSafeStreamContentLength(
            Array.isArray(value) ? value[0] : value,
            MAX_BUFFERED_CONTENT_LENGTH_BYTES
          );
          if (safe === null) {
            res.removeHeader("Content-Length");
            return res;
          }
        }
        return origAppendHeader(name, value);
      }) as typeof res.appendHeader;
    }

    res.flushHeaders = (() => {
      if (!headersFlushed && !res.headersSent) {
        prepareFinalHeaders(res.statusCode || 200);
        headersFlushed = true;
      }
      return origFlushHeaders();
    }) as typeof res.flushHeaders;

    res.writeHead = ((
      statusCode: number,
      reasonOrHeaders?: string | http.OutgoingHttpHeaders | http.OutgoingHttpHeader[],
      maybeHeaders?: http.OutgoingHttpHeaders | http.OutgoingHttpHeader[]
    ) => {
      const shouldFlushNow =
        req.method.toUpperCase() === "GET" &&
        (statusCode === 200 || statusCode === 206);

      if (
        typeof reasonOrHeaders === "object" &&
        reasonOrHeaders !== null &&
        !Array.isArray(reasonOrHeaders)
      ) {
        const cleanedHeaders: http.OutgoingHttpHeaders = { ...reasonOrHeaders };
        prepareFinalHeaders(statusCode, cleanedHeaders);
        headersFlushed = true;
        const ret = origWriteHead(statusCode, cleanedHeaders);
        const ct = String(
          cleanedHeaders["content-type"] ??
            cleanedHeaders["Content-Type"] ??
            res.getHeader("content-type") ??
            ""
        ).toLowerCase();
        if (shouldFlushNow && !ct.includes("application/json")) {
          origFlushHeaders();
        }
        return ret;
      }

      if (
        typeof reasonOrHeaders === "string" &&
        maybeHeaders &&
        typeof maybeHeaders === "object" &&
        !Array.isArray(maybeHeaders)
      ) {
        const cleanedHeaders: http.OutgoingHttpHeaders = { ...maybeHeaders };
        prepareFinalHeaders(statusCode, cleanedHeaders);
        headersFlushed = true;
        const ret = origWriteHead(statusCode, reasonOrHeaders, cleanedHeaders);
        const ct = String(
          cleanedHeaders["content-type"] ??
            cleanedHeaders["Content-Type"] ??
            res.getHeader("content-type") ??
            ""
        ).toLowerCase();
        if (shouldFlushNow && !ct.includes("application/json")) {
          origFlushHeaders();
        }
        return ret;
      }

      prepareFinalHeaders(statusCode);
      headersFlushed = true;
      const ret = origWriteHead(
        statusCode,
        reasonOrHeaders as string,
        maybeHeaders as http.OutgoingHttpHeaders
      );
      const ct = String(res.getHeader("content-type") ?? "").toLowerCase();
      if (shouldFlushNow && !ct.includes("application/json")) {
        origFlushHeaders();
      }
      return ret;
    }) as typeof res.writeHead;

    res.write = ((
      chunk: unknown,
      encodingOrCb?: BufferEncoding | ((error: Error | null | undefined) => void),
      cb?: (error: Error | null | undefined) => void
    ) => {
      if (!headersFlushed && !res.headersSent) {
        res.flushHeaders();
      }
      return origWrite(
        chunk as string | Uint8Array,
        encodingOrCb as BufferEncoding,
        cb
      );
    }) as typeof res.write;

    res.end = ((
      chunk?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ) => {
      if (!headersFlushed && !res.headersSent) {
        prepareFinalHeaders(res.statusCode || 200);
        headersFlushed = true;
      }
      return origEnd(
        chunk as string | Uint8Array,
        encodingOrCb as BufferEncoding,
        cb
      );
    }) as typeof res.end;

    nextFn();
  });

  // Direct Express streaming routes bypass NextResponse body buffering on Cloud Run
  app.head("/api/download", (req: Request, res: Response) => {
    void handleDirectRelayRoute(req, res, "download");
  });
  app.get("/api/download", (req: Request, res: Response) => {
    void handleDirectRelayRoute(req, res, "download");
  });
  app.head("/api/stream", (req: Request, res: Response) => {
    void handleDirectRelayRoute(req, res, "stream");
  });
  app.get("/api/stream", (req: Request, res: Response) => {
    void handleDirectRelayRoute(req, res, "stream");
  });

  app.use((req: Request, res: Response) => {
    void handle(req, res).catch((err: unknown) => {
      console.error("[server] Request error:", err);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (req.path.startsWith("/api/")) {
        res.status(500).json({
          error: "Internal server error",
          code: 500,
        });
        return;
      }
      res.status(500).send("Internal Server Error");
    });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error("[server] Unhandled Express error:", err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (req.path.startsWith("/api/")) {
      res.status(500).json({
        error: "Server error",
        code: 500,
      });
      return;
    }
    res.status(500).send("Internal Server Error");
  });

  const server = http.createServer(app);
  server.setTimeout(0);
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
  server.keepAliveTimeout = 65_000;

  server.listen(port, hostname, () => {
    console.log(`[server] Listening on http://${hostname}:${port} (dev=${dev})`);
  });
}

startServer().catch((err) => {
  console.error("[server] Failed to start:", err);
  process.exit(1);
});
