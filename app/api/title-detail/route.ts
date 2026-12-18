import { NextRequest, NextResponse } from "next/server";
import { getTitleDetail } from "@/lib/tmdb";
import {
  getMovieboxSubjectDetail,
  isPlaceholderMovieboxTitle,
} from "@/lib/moviebox";
import { fetchCinemetaTitleDetail, searchCinemeta } from "@/lib/cinemeta";
import { isServerlessDeployment } from "@/lib/braflix-fallback";
import { getRemuxServerOrigin, proxyToRemuxServer } from "@/lib/remux-proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const typeParam = sp.get("type") === "tv" ? "tv" : "movie";
  const rawId = sp.get("id")?.trim() || "";
  const hintTitle = sp.get("title")?.trim() || "";
  const hintYear = sp.get("year")?.trim().slice(0, 4) || "";
  const hintImdbId = sp.get("imdbId")?.trim() || "";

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
        let seasons = mb.type === "tv" && mb.seNum > 0
          ? Array.from({ length: mb.seNum }, (_, i) => ({
              seasonNumber: i + 1,
              name: `Season ${i + 1}`,
              episodeCount: i === 0 && mb.totalEpisode > 0 ? mb.totalEpisode : 10,
            }))
          : [];

        // Enrich with real episode names from Cinemeta if available
        if (mb.type === "tv" && mb.title && !isPlaceholderMovieboxTitle(mb.title)) {
          const cineSearch = await searchCinemeta(mb.title).catch(() => []);
          const bestCine = cineSearch.find((c) => c.type === "series" && /^tt\d{5,10}$/.test(c.id));
          if (bestCine) {
            const cineDetail = await fetchCinemetaTitleDetail("tv", bestCine.id).catch(() => null);
            if (cineDetail?.seasons && cineDetail.seasons.length > 0) {
              seasons = cineDetail.seasons;
            }
          }
        }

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
              runtime: mb.durationSeconds
                ? Math.round(mb.durationSeconds / 60)
                : null,
              cast: [],
              similar: [],
              videos: [],
              seasons,
              initialEpisodes: [],
            },
          },
          { status: 200, headers: CORS_HEADERS }
        );
      }

      if (isServerlessDeployment() && getRemuxServerOrigin()) {
        const proxied = await proxyToRemuxServer(req, { timeoutMs: 8_000 });
        if (proxied && proxied.ok) {
          return proxied;
        }
      }

      if (hintTitle && !isPlaceholderMovieboxTitle(hintTitle)) {
        let seasons: Array<{ seasonNumber: number; name: string; episodeCount: number }> = [];
        if (typeParam === "tv") {
          const cineSearch = await searchCinemeta(hintTitle).catch(() => []);
          const bestCine = cineSearch.find((c) => c.type === "series" && /^tt\d{5,10}$/.test(c.id));
          if (bestCine) {
            const cineDetail = await fetchCinemetaTitleDetail("tv", bestCine.id).catch(() => null);
            if (cineDetail?.seasons && cineDetail.seasons.length > 0) {
              seasons = cineDetail.seasons;
            }
          }
        }

        return NextResponse.json(
          {
            code: 0,
            detail: {
              id: 0,
              subjectId: rawId,
              imdbId: /^tt\d{5,10}$/.test(hintImdbId) ? hintImdbId : null,
              type: typeParam,
              title: hintTitle,
              originalTitle: hintTitle,
              year: hintYear,
              rating: 0,
              popularity: 0,
              overview: "",
              backdrop: null,
              poster: null,
              genres: [],
              runtime: null,
              cast: [],
              similar: [],
              videos: [],
              seasons,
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
            detail: cine,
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

      if (/^tt\d{5,10}$/.test(hintImdbId)) {
        const cineByHint = await fetchCinemetaTitleDetail(
          typeParam,
          hintImdbId
        ).catch(() => null);
        if (cineByHint) {
          return NextResponse.json(
            {
              code: 0,
              detail: {
                ...cineByHint,
                id: numId,
              },
            },
            { status: 200, headers: CORS_HEADERS }
          );
        }
      }

      // Title-based search fallback for numeric IDs without TMDB API key
      if (hintTitle && !isPlaceholderMovieboxTitle(hintTitle)) {
        const cineSearch = await searchCinemeta(hintTitle).catch(() => []);
        const targetType = typeParam === "tv" ? "series" : "movie";
        const bestCine =
          cineSearch.find((c) => c.type === targetType && /^tt\d{5,10}$/.test(c.id)) ||
          cineSearch.find((c) => /^tt\d{5,10}$/.test(c.id));
        if (bestCine) {
          const cineDetail = await fetchCinemetaTitleDetail(typeParam, bestCine.id).catch(() => null);
          if (cineDetail) {
            return NextResponse.json(
              {
                code: 0,
                detail: {
                  ...cineDetail,
                  id: numId,
                  imdbId: bestCine.id,
                },
              },
              { status: 200, headers: CORS_HEADERS }
            );
          }
        }

        return NextResponse.json(
          {
            code: 0,
            detail: {
              id: numId,
              subjectId: null,
              imdbId: /^tt\d{5,10}$/.test(hintImdbId) ? hintImdbId : null,
              type: typeParam,
              title: hintTitle,
              originalTitle: hintTitle,
              year: hintYear,
              rating: 0,
              popularity: 0,
              overview: "",
              backdrop: null,
              poster: null,
              genres: [],
              runtime: null,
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

    if (isServerlessDeployment() && getRemuxServerOrigin()) {
      const proxied = await proxyToRemuxServer(req, { timeoutMs: 8_000 });
      if (proxied && proxied.ok) {
        return proxied;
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
