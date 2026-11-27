import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { searchCinemeta, fetchCinemetaTitleDetail } from "@/lib/cinemeta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  if (!q) {
    return NextResponse.json({ results: [] }, { status: 200 });
  }

  // Check if q is a raw ID (e.g. tt1375666 or numeric 27205)
  if (/^tt\d{5,10}$/.test(q)) {
    const detail =
      (await fetchCinemetaTitleDetail("movie", q).catch(() => null)) ||
      (await fetchCinemetaTitleDetail("tv", q).catch(() => null));
    if (detail) {
      return NextResponse.json(
        {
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
        { status: 200 }
      );
    }
    return NextResponse.json(
      {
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
      { status: 200 }
    );
  } else if (/^\d+$/.test(q)) {
    const numericId = Number(q);
    return NextResponse.json(
      {
        results: [
          {
            id: numericId,
            type: "movie",
            title: `Title #${numericId}`,
            year: "",
            poster: null,
          },
        ],
      },
      { status: 200 }
    );
  }

  const tmdbKey = process.env.TMDB_API_KEY?.trim();
  if (!tmdbKey) {
    // Fallback to Cinemeta search when TMDB_KEY is unset and resolve real TMDB IDs via /meta/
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
        const metaDetail = await fetchCinemetaTitleDetail(mappedType, item.id).catch(
          () => null
        );
        return {
          id: metaDetail?.id || item.id,
          type: mappedType,
          title: item.name,
          year: (item.year || item.releaseInfo || "").slice(0, 4),
          poster: item.poster || null,
        };
      })
    );

    if (resolved.length === 0) {
      return NextResponse.json({ error: "No results found" }, { status: 404 });
    }

    return NextResponse.json({ results: resolved }, { status: 200 });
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
      return NextResponse.json({ error: "Search failed" }, { status: res.status });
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

    return NextResponse.json({ results }, { status: 200 });
  } catch {
    return NextResponse.json({ error: "Search error" }, { status: 500 });
  }
}
