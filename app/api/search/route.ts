import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { searchCinemeta, fetchCinemetaTitleDetail } from "@/lib/cinemeta";
import { searchMoviebox } from "@/lib/moviebox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 25;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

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

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  if (!q) {
    return NextResponse.json(
      { code: 0, results: [] },
      { status: 200, headers: CORS_HEADERS }
    );
  }

  // Raw ID shortcut (IMDb tt... or TMDB/MovieBox numeric ID)
  if (/^tt\d{5,10}$/.test(q)) {
    const detail =
      (await fetchCinemetaTitleDetail("movie", q).catch(() => null)) ||
      (await fetchCinemetaTitleDetail("tv", q).catch(() => null));
    if (detail) {
      return NextResponse.json(
        {
          code: 0,
          results: [
            {
              id: detail.id,
              type: detail.type,
              title: detail.title,
              year: detail.year,
              poster: detail.poster,
            },
          ],
        },
        { status: 200, headers: CORS_HEADERS }
      );
    }
    return NextResponse.json(
      {
        code: 0,
        results: [
          {
            id: q,
            type: "movie",
            title: `IMDb ${q}`,
            year: "",
            poster: null,
          },
        ],
      },
      { status: 200, headers: CORS_HEADERS }
    );
  } else if (/^\d+$/.test(q)) {
    return NextResponse.json(
      {
        code: 0,
        results: [
          {
            id: q,
            subjectId: q.length >= 13 ? q : undefined,
            type: "movie",
            title: `Title #${q}`,
            year: "",
            poster: null,
          },
        ],
      },
      { status: 200, headers: CORS_HEADERS }
    );
  }

  // Primary: MovieBox live search (POST /wefeed-mobile-bff/subject-api/search, max perPage=20)
  try {
    const mbItems = await searchMoviebox(q, 1, 20);
    if (mbItems.length > 0) {
      return NextResponse.json(
        {
          code: 0,
          results: mbItems.map((item) => ({
            id: item.subjectId,
            subjectId: item.subjectId,
            type: item.type,
            title: item.title,
            year: item.year,
            poster: item.poster,
            detailPath: item.detailPath,
          })),
        },
        {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "Cache-Control": "public, max-age=120",
          },
        }
      );
    }
  } catch {
    // Fall back to Cinemeta/TMDB if MovieBox search fails transiently
  }

  const tmdbKey = process.env.TMDB_API_KEY?.trim();
  if (!tmdbKey) {
    const cinemetaResults = await searchCinemeta(q);
    const resolved = await Promise.all(
      cinemetaResults.slice(0, 12).map(async (item) => {
        const mappedType: "movie" | "tv" = item.type === "series" ? "tv" : "movie";
        if (item.moviedb_id) {
          return {
            id: item.moviedb_id,
            type: mappedType,
            title: item.name,
            year: (item.year || item.releaseInfo || "").slice(0, 4),
            poster: item.poster || null,
          };
        }
        const metaDetail = await fetchCinemetaTitleDetail(
          mappedType,
          item.id
        ).catch(() => null);
        return {
          id: metaDetail?.id || item.id,
          type: mappedType,
          title: item.name,
          year: (item.year || item.releaseInfo || "").slice(0, 4),
          poster: item.poster || null,
        };
      })
    );

    return NextResponse.json(
      { code: 0, results: resolved },
      { status: 200, headers: CORS_HEADERS }
    );
  }

  try {
    const url = new URL("https://api.themoviedb.org/3/search/multi");
    url.searchParams.set("api_key", tmdbKey);
    url.searchParams.set("query", q);
    url.searchParams.set("include_adult", "false");

    const res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: "Search failed", code: res.status },
        { status: res.status, headers: CORS_HEADERS }
      );
    }

    const data = (await res.json()) as {
      results?: Array<{
        id: number;
        media_type?: string;
        title?: string;
        name?: string;
        release_date?: string;
        first_air_date?: string;
        poster_path?: string | null;
      }>;
    };

    const results = (data.results || [])
      .filter((item) => item.media_type === "movie" || item.media_type === "tv")
      .map((item) => ({
        id: item.id,
        type: item.media_type as "movie" | "tv",
        title: item.title || item.name || "Untitled",
        year: (item.release_date || item.first_air_date || "").slice(0, 4),
        poster: item.poster_path
          ? `https://image.tmdb.org/t/p/w342${item.poster_path}`
          : null,
      }));

    return NextResponse.json(
      { code: 0, results },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "Search error", code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
