import { NextRequest, NextResponse } from "next/server";
import { getTitleDetail } from "@/lib/tmdb";
import {
  getMovieboxSubjectDetail,
  isPlaceholderMovieboxTitle,
} from "@/lib/moviebox";
import { fetchCinemetaTitleDetail } from "@/lib/cinemeta";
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
              seasons: [],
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
