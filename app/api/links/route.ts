import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  PRIMARY_DOWNLOAD_HOST,
  SECONDARY_DOWNLOAD_HOST,
} from "@/lib/file-resolver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const memoryCache = new Map<string, { expiresAt: number; data: unknown }>();

export async function GET(req: NextRequest) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const type = sp.get("type");
  const id = sp.get("id")?.trim();
  const se = sp.get("se") || sp.get("season");
  const ep = sp.get("ep") || sp.get("episode");

  if ((type !== "movie" && type !== "tv") || !id) {
    return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });
  }

  const cacheKey = `${type}:${id}:${se || ""}:${ep || ""}`;
  const now = Date.now();
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return NextResponse.json(cached.data, {
      status: 200,
      headers: { "Cache-Control": "public, max-age=300" },
    });
  }

  const apiKey = process.env.DOWNLOAD_API_KEY?.trim() || "";

  let pathSuffix = `/api/download/${type}/${encodeURIComponent(id)}`;
  if (type === "tv") {
    if (se && ep) {
      pathSuffix = `/api/download/tv/${encodeURIComponent(id)}/${encodeURIComponent(se)}/${encodeURIComponent(ep)}`;
    } else if (se) {
      pathSuffix = `/api/download/tv/${encodeURIComponent(id)}/${encodeURIComponent(se)}?json=1`;
    }
  }

  const fetchFromHost = async (host: string) => {
    const url = `${host}${pathSuffix}`;
    return fetch(url, {
      headers: apiKey ? { "x-api-key": apiKey } : undefined,
      signal: AbortSignal.timeout(7000),
    });
  };

  try {
    let res = await fetchFromHost(PRIMARY_DOWNLOAD_HOST).catch(() => null);

    // Fallback to secondary host when primary fails, times out, or returns 503/429
    if (!res || (!res.ok && res.status !== 404)) {
      const secRes = await fetchFromHost(SECONDARY_DOWNLOAD_HOST).catch(() => null);
      if (secRes && (secRes.ok || !res)) {
        res = secRes;
      }
    }

    if (!res) {
      return NextResponse.json(
        { error: "Upstream request failed" },
        { status: 502 }
      );
    }

    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const retryRes = await fetchFromHost(PRIMARY_DOWNLOAD_HOST).catch(() => null);
      if (retryRes && retryRes.ok) {
        res = retryRes;
      } else {
        return NextResponse.json(
          { error: "busy, try again shortly" },
          { status: 429 }
        );
      }
    }

    if (res.status === 404) {
      return NextResponse.json(
        { error: "no source for this title" },
        { status: 404 }
      );
    }

    if (res.status === 503) {
      return NextResponse.json({ error: "server busy" }, { status: 503 });
    }

    if (!res.ok) {
      return NextResponse.json(
        { error: `Upstream error ${res.status}` },
        { status: res.status }
      );
    }

    const data = await res.json();
    memoryCache.set(cacheKey, { expiresAt: now + 300000, data });

    return NextResponse.json(data, {
      status: 200,
      headers: { "Cache-Control": "public, max-age=300" },
    });
  } catch {
    return NextResponse.json(
      { error: "Upstream request failed" },
      { status: 502 }
    );
  }
}
