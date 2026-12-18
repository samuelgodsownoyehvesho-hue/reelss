import { NextRequest, NextResponse } from "next/server";
import {
  getNollywoodCatalogPage,
  type NollywoodMediaType,
  type NollywoodSort,
} from "@/lib/nollywood";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
  const perPage = Math.min(
    48,
    Math.max(12, Number.parseInt(sp.get("perPage") || "24", 10) || 24)
  );
  const rawSort = sp.get("sort")?.trim() || "Hottest";
  const sort: NollywoodSort =
    rawSort === "Latest" || rawSort === "ForYou" ? rawSort : "Hottest";
  const rawType = sp.get("type")?.trim().toLowerCase() || "movie";
  const mediaType: NollywoodMediaType =
    rawType === "tv" ? "tv" : rawType === "all" ? "all" : "movie";
  const genre = sp.get("genre")?.trim() || "All";
  const forceRefresh =
    sp.get("refresh") === "1" || sp.get("refresh") === "true";

  try {
    const result = await getNollywoodCatalogPage({
      page,
      perPage,
      sort,
      mediaType,
      genre,
      forceRefresh,
    });

    return NextResponse.json(
      {
        code: 0,
        slug: "nollywood",
        name: "Nollywood",
        ...result,
      },
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Cache-Control": "public, s-maxage=180, stale-while-revalidate=300",
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load Nollywood catalog", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
