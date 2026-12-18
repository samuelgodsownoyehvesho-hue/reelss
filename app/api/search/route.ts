import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { searchCinemeta, fetchCinemetaTitleDetail, parseImdbNumericId } from "@/lib/cinemeta";
import { getMovieboxSubjectDetail, searchMoviebox } from "@/lib/moviebox";
import { getSqlite } from "@/lib/db";
import { resolveTmdbImage } from "@/lib/images";
import { getTitleDetail } from "@/lib/tmdb";
import { dedupeSearchResultsByKey } from "@/lib/search";
import {
  getNollywoodFeaturedTitles,
  isNollywoodSearchQuery,
} from "@/lib/nollywood";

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
    if (q.length >= 13) {
      const detail = await getMovieboxSubjectDetail(q).catch(() => null);
      if (detail) {
        return NextResponse.json(
          {
            code: 0,
            results: [
              {
                id: detail.subjectId,
                subjectId: detail.subjectId,
                type: detail.type,
                title: detail.title,
                year: detail.year,
                poster: detail.poster,
                detailPath: detail.detailPath,
              },
            ],
          },
          { status: 200, headers: CORS_HEADERS }
        );
      }
    } else {
      const tmdbNum = Number(q);
      if (Number.isInteger(tmdbNum) && tmdbNum > 0) {
        try {
          const sqlite = await getSqlite();
          const row = await sqlite.get<{
            tmdb_id: number;
            type: "movie" | "tv";
            title: string;
            year: string | null;
            poster_path: string | null;
          }>(
            `SELECT tmdb_id, type, title, year, poster_path
             FROM titles
             WHERE tmdb_id = ? AND status = 'active'
             ORDER BY popularity DESC
             LIMIT 1`,
            tmdbNum
          );
          if (row) {
            return NextResponse.json(
              {
                code: 0,
                results: [
                  {
                    id: row.tmdb_id,
                    type: row.type,
                    title: row.title,
                    year: row.year ?? "",
                    poster: resolveTmdbImage(row.poster_path, "card", row.tmdb_id).src,
                  },
                ],
              },
              { status: 200, headers: CORS_HEADERS }
            );
          }
        } catch {
          // Continue to live lookup
        }

        const live =
          (await getTitleDetail("movie", tmdbNum).catch(() => null)) ||
          (await getTitleDetail("tv", tmdbNum).catch(() => null));
        if (live) {
          return NextResponse.json(
            {
              code: 0,
              results: [
                {
                  id: live.id,
                  type: live.type,
                  title: live.title,
                  year: live.year,
                  poster: resolveTmdbImage(live.poster, "card", live.id).src,
                },
              ],
            },
            { status: 200, headers: CORS_HEADERS }
          );
        }
      }
    }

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
      let combinedResults: Array<{
        id: string;
        subjectId?: string;
        type: "movie" | "tv";
        title: string;
        year: string;
        poster: string | null;
        detailPath?: string;
      }> = mbItems.map((item) => ({
        id: item.subjectId,
        subjectId: item.subjectId,
        type: item.type,
        title: item.title,
        year: item.year,
        poster: item.poster,
        detailPath: item.detailPath,
      }));

      // If user searched specifically for "nollywood" / "nigerian movies", enrich with top trending Nollywood movies
      if (isNollywoodSearchQuery(q)) {
        const nollyFeatured = await getNollywoodFeaturedTitles(20).catch(() => []);
        const extraNolly = nollyFeatured
          .filter((item) => Boolean(item.subjectId))
          .map((item) => ({
            id: String(item.subjectId || item.id),
            subjectId: item.subjectId,
            type: item.type,
            title: item.title,
            year: item.year,
            poster: item.poster,
            detailPath: undefined,
          }));
        if (extraNolly.length > 0) {
          combinedResults = [...extraNolly, ...combinedResults];
        }
      }

      // If MovieBox returned only movies (no TV series), supplement with Cinemeta series matches
      if (!combinedResults.some((item) => item.type === "tv")) {
        const cineExtra = await searchCinemeta(q).catch(() => []);
        const extraSeries = cineExtra
          .filter((item) => item.type === "series")
          .slice(0, 6)
          .map((item) => ({
            id: item.moviedb_id ? String(item.moviedb_id) : item.id,
            subjectId: undefined,
            type: "tv" as const,
            title: item.name,
            year: (item.year || item.releaseInfo || "").slice(0, 4),
            poster: item.poster || null,
            detailPath: undefined,
          }));
        if (extraSeries.length > 0) {
          const baseMovies = combinedResults.slice(0, 14);
          const merged: typeof combinedResults = [];
          const maxLen = Math.max(baseMovies.length, extraSeries.length);
          for (let i = 0; i < maxLen; i += 1) {
            if (i < baseMovies.length) merged.push(baseMovies[i]);
            if (i < extraSeries.length) merged.push(extraSeries[i]);
          }
          combinedResults = merged;
        }
      }

      const results = dedupeSearchResultsByKey(combinedResults);
      return NextResponse.json(
        {
          code: 0,
          results,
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
      cinemetaResults.slice(0, 20).map(async (item) => {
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
        const realMetaId =
          metaDetail && metaDetail.id !== parseImdbNumericId(item.id)
            ? metaDetail.id
            : null;
        return {
          id: realMetaId || item.id,
          type: mappedType,
          title: item.name,
          year: (item.year || item.releaseInfo || "").slice(0, 4),
          poster: item.poster || null,
        };
      })
    );

    return NextResponse.json(
      { code: 0, results: dedupeSearchResultsByKey(resolved) },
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
      { code: 0, results: dedupeSearchResultsByKey(results) },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "Search error", code: 500 },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
