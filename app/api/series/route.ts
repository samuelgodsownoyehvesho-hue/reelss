import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { getCompleteSeriesCatalog } from "@/lib/series";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const seriesQuerySchema = z.object({
  id: z.union([
    z.string().regex(/^\d{1,25}$/),
    z.string().regex(/^tt\d{5,10}$/),
  ]),
  title: z.string().trim().max(200).optional(),
  year: z.string().trim().max(10).optional(),
  imdbId: z.string().regex(/^tt\d{5,10}$/).optional(),
});

export async function GET(req: NextRequest) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many requests", code: 429 },
      {
        status: 429,
        headers: {
          ...CORS_HEADERS,
          "Retry-After": String(rateCheck.retryAfterSeconds),
        },
      }
    );
  }

  const sp = req.nextUrl.searchParams;
  const parsed = seriesQuerySchema.safeParse({
    id: sp.get("id") ?? "",
    title: sp.get("title") ?? undefined,
    year: sp.get("year") ?? undefined,
    imdbId: sp.get("imdbId") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid series parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    const payload = await getCompleteSeriesCatalog(parsed.data);
    return NextResponse.json(
      { code: 0, ...payload },
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Cache-Control": "public, max-age=1800",
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load complete series metadata", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
