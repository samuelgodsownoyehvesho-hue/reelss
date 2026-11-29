export const MAX_BUFFERED_CONTENT_LENGTH_BYTES = 4 * 1024 * 1024; // 4 MiB Cloud Run safety limit

export interface ParsedContentRange {
  start: number;
  end: number;
  span: number;
  total?: number;
}

export function parseContentRangeHeader(
  raw: string | null | undefined
): ParsedContentRange | null {
  if (!raw) return null;
  const match = raw.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number.parseInt(match[1], 10);
  const end = Number.parseInt(match[2], 10);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  const span = end - start + 1;
  const total =
    match[3] && match[3] !== "*" ? Number.parseInt(match[3], 10) : undefined;
  return {
    start,
    end,
    span,
    total: total && Number.isFinite(total) ? total : undefined,
  };
}

/**
 * Prevents Cloud Run 32 MiB response buffer HTTP 500 failures:
 * - Returns a safe Content-Length ONLY for HEAD requests (no body)
 *   or small bounded 206 Partial Content byte ranges <= 4 MiB.
 * - Returns null for 200 streaming/download responses, open-ended ranges,
 *   or payloads > 4 MiB / unknown size so Node streams via Transfer-Encoding: chunked.
 */
export function shouldIncludeContentLength(options: {
  method: string;
  status: number;
  rawContentLength?: string | number | null;
  contentRange?: string | null;
}): string | null {
  const method = options.method.toUpperCase();
  const parsedRange = parseContentRangeHeader(options.contentRange);

  const numericRawLength =
    typeof options.rawContentLength === "number"
      ? options.rawContentLength
      : typeof options.rawContentLength === "string" &&
          /^\d+$/.test(options.rawContentLength.trim())
        ? Number.parseInt(options.rawContentLength.trim(), 10)
        : null;

  if (method === "HEAD") {
    if (parsedRange?.total && parsedRange.total > 0) {
      return String(parsedRange.total);
    }
    if (numericRawLength && Number.isFinite(numericRawLength) && numericRawLength > 0) {
      return String(numericRawLength);
    }
    return null;
  }

  if (options.status === 206) {
    if (parsedRange) {
      return parsedRange.span <= MAX_BUFFERED_CONTENT_LENGTH_BYTES
        ? String(parsedRange.span)
        : null;
    }
    if (
      numericRawLength &&
      Number.isFinite(numericRawLength) &&
      numericRawLength > 0 &&
      numericRawLength <= MAX_BUFFERED_CONTENT_LENGTH_BYTES
    ) {
      return String(numericRawLength);
    }
    return null;
  }

  return null;
}

export function sanitizeMediaFilename(
  raw: string,
  ext: "mp4" | "mkv" | "zip" = "mp4"
): string {
  const withoutExt = raw.replace(/\.(mp4|mkv|zip|webm)$/i, "");
  const cleaned = withoutExt
    .replace(/\.\.+/g, " ")
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s_-]+/, "")
    .trim()
    .slice(0, 116)
    .trim();
  return `${cleaned || "moviebox-video"}.${ext}`;
}

export function applyChunkedStreamingHeaders(
  headers: Headers,
  options: {
    contentType: string;
    attachmentFilename?: string | null;
    acceptRanges?: boolean;
  }
): void {
  headers.set("Content-Type", options.contentType);
  headers.set("Cache-Control", "no-store, no-transform");
  headers.set("X-Accel-Buffering", "no");
  headers.set("X-Content-Type-Options", "nosniff");
  if (options.acceptRanges !== false) {
    headers.set("Accept-Ranges", "bytes");
  }
  if (options.attachmentFilename) {
    headers.set(
      "Content-Disposition",
      `attachment; filename="${options.attachmentFilename}"`
    );
  }
}
