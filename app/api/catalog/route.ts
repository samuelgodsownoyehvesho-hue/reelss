import { NextRequest, NextResponse } from "next/server";
import { getHomeCatalog, getGenreTitles, proxyTmdbPath } from "@/lib/tmdb";
import { getGenreBySlug } from "@/lib/format";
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
  const genreSlug = sp.get("genre")?.trim().toLowerCase();
  const forceRefresh = sp.get("refresh") === "1" || sp.get("refresh") === "true";

  try {
    if (genreSlug === "tv") {
      const payload = (await proxyTmdbPath(
        "tv/popular",
        forceRefresh ? { refresh: "1" } : {},
        300
      )) as { results?: unknown[] };
      return NextResponse.json(
        { code: 0, slug: "tv", name: "TV Series", items: payload.results ?? [] },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    if (genreSlug === "nollywood") {
      const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
      const rawSort = sp.get("sort")?.trim() || "Hottest";
      const sort: NollywoodSort =
        rawSort === "Latest" || rawSort === "ForYou" ? rawSort : "Hottest";
      const rawType = sp.get("type")?.trim().toLowerCase() || "movie";
      const mediaType: NollywoodMediaType =
        rawType === "tv" ? "tv" : rawType === "all" ? "all" : "movie";
      const subGenre = sp.get("subgenre")?.trim() || "All";
      const result = await getNollywoodCatalogPage({
        page,
        perPage: 24,
        sort,
        mediaType,
        genre: subGenre,
        forceRefresh,
      });
      return NextResponse.json(
        {
          code: 0,
          slug: "nollywood",
          name: "Nollywood",
          items: result.items,
          page: result.page,
          hasMore: result.hasMore,
          totalCount: result.totalCount,
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    if (genreSlug) {
      const genre = getGenreBySlug(genreSlug);
      if (!genre) {
        return NextResponse.json(
          { error: "Genre not found", code: 404 },
          { status: 404, headers: CORS_HEADERS }
        );
      }
      const items = await getGenreTitles(
        genre.movieGenreId,
        genre.tvGenreId,
        genre.slug,
        { forceRefresh }
      );
      return NextResponse.json(
        { code: 0, slug: genre.slug, name: genre.name, items },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    const catalog = await getHomeCatalog({ forceRefresh });
    return NextResponse.json(
      { code: 0, ...catalog },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load catalog", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
