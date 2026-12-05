import { NextRequest, NextResponse } from "next/server";
import { getTitleDetail } from "@/lib/tmdb";
import { getMovieboxSubjectDetail } from "@/lib/moviebox";
import { fetchCinemetaTitleDetail } from "@/lib/cinemeta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const typeParam = sp.get("type") === "tv" ? "tv" : "movie";
  const rawId = sp.get("id")?.trim() || "";

  if (!rawId) {
    return NextResponse.json(
      { error: "Missing id parameter", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    if (/^\d{13,}$/.test(rawId)) {
      const mb = await getMovieboxSubjectDetail(rawId).catch(() => null);
      if (mb) {
        return NextResponse.json(
          {
            code: 0,
            detail: {
              id: 0,
              subjectId: mb.subjectId,
              imdbId: null,
              type: mb.type,
              title: mb.title,
              originalTitle: mb.title,
              year: mb.year,
              rating: 0,
              popularity: 0,
              overview: mb.overview,
              backdrop: mb.backdrop,
              poster: mb.poster,
              genres: [],
              runtime: mb.durationSeconds ? Math.round(mb.durationSeconds / 60) : null,
              cast: [],
              similar: [],
              videos: [],
              seasons: [],
              initialEpisodes: [],
            },
          },
          { status: 200, headers: CORS_HEADERS }
        );
      }
    }

    if (/^tt\d{5,10}$/.test(rawId)) {
      const cine =
        (await fetchCinemetaTitleDetail(typeParam, rawId).catch(() => null)) ||
        (await fetchCinemetaTitleDetail(
          typeParam === "movie" ? "tv" : "movie",
          rawId
        ).catch(() => null));
      if (cine) {
        return NextResponse.json(
          {
            code: 0,
            detail: {
              ...cine,
              cast: [],
              similar: [],
              videos: [],
              seasons: [],
              initialEpisodes: [],
            },
          },
          { status: 200, headers: CORS_HEADERS }
        );
      }
    }

    const numId = Number(rawId);
    if (Number.isInteger(numId) && numId > 0) {
      const detail = await getTitleDetail(typeParam, numId).catch(() => null);
      if (detail) {
        return NextResponse.json(
          { code: 0, detail },
          { status: 200, headers: CORS_HEADERS }
        );
      }
    }

    return NextResponse.json(
      { error: "Title not found", code: 404 },
      { status: 404, headers: CORS_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to load title details", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
