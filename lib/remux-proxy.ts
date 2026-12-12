import { NextRequest, NextResponse } from "next/server";

const PROXY_HOP_HEADER = "x-reel-remux-proxy";

const FORWARDED_REQ_HEADERS = [
  "accept",
  "content-type",
  "range",
  "if-range",
  "user-agent",
] as const;

const FORWARDED_RES_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "content-disposition",
  "accept-ranges",
  "cache-control",
  "location",
  "x-resolved-download-url",
  "x-content-type-options",
  "x-accel-buffering",
] as const;

export function getRemuxServerOrigin(): string | null {
  const raw = process.env.REMUX_SERVER_URL?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function proxyToRemuxServer(
  req: NextRequest
): Promise<NextResponse | null> {
  const origin = getRemuxServerOrigin();
  if (!origin) return null;

  // Prevent infinite loops if REMUX_SERVER_URL points back to this deployment
  if (req.headers.get(PROXY_HOP_HEADER) === "1") {
    return null;
  }
  try {
    if (req.nextUrl.origin === origin) {
      return null;
    }
  } catch {
    // Ignore malformed origin
  }

  const targetUrl = `${origin}${req.nextUrl.pathname}${req.nextUrl.search}`;
  const headers = new Headers();
  for (const name of FORWARDED_REQ_HEADERS) {
    const val = req.headers.get(name);
    if (val) headers.set(name, val);
  }
  headers.set(PROXY_HOP_HEADER, "1");

  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  const upstreamRes = await fetch(targetUrl, {
    method,
    headers,
    body,
    redirect: "manual",
    signal: req.signal,
  });

  const outHeaders = new Headers({
    "Access-Control-Allow-Origin": "*",
  });
  for (const name of FORWARDED_RES_HEADERS) {
    const val = upstreamRes.headers.get(name);
    if (val !== null) {
      outHeaders.set(name, val);
    }
  }

  if (method === "HEAD" || upstreamRes.status === 302 || upstreamRes.status === 301) {
    void upstreamRes.body?.cancel().catch(() => {});
    return new NextResponse(null, {
      status: upstreamRes.status,
      headers: outHeaders,
    });
  }

  return new NextResponse(upstreamRes.body, {
    status: upstreamRes.status,
    headers: outHeaders,
  });
}
