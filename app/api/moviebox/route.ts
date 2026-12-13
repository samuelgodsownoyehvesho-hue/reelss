import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { checkRateLimit } from "@/lib/rate-limit";
import { getDb } from "@/lib/db";
import { titles } from "@/lib/schema";
import { getTitleDetail } from "@/lib/tmdb";
import { fetchCinemetaTitleDetail } from "@/lib/cinemeta";
import { fetchBraflixMeta } from "@/lib/file-resolver";
import {
  fetchBraflixBundle,
  isServerlessDeployment,
} from "@/lib/braflix-fallback";
import { getRemuxServerOrigin, proxyToRemuxServer } from "@/lib/remux-proxy";
import {
  getMovieboxSubjectDetail,
  isPlaceholderMovieboxTitle,
  resolveMovieboxLinks,
  type MovieboxResolvePayload,
} from "@/lib/moviebox";
import {
  fetchOpenSubtitlesTracks,
  sortAndDedupeSubtitles,
} from "@/lib/subtitles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

const movieboxQuerySchema = z.object({
  type: z.enum(["movie", "tv"]).optional(),
  id: z.union([
    z.string().regex(/^\d{1,25}$/),
    z.string().regex(/^tt\d{5,10}$/),
  ]),
  title: z.string().trim().max(200).optional(),
  year: z.string().trim().max(10).optional(),
  se: z.coerce.number().int().min(0).max(200).optional(),
  ep: z.coerce.number().int().min(0).max(2000).optional(),
  absEp: z.coerce.number().int().min(1).max(5000).optional(),
  allow4k: z.enum(["0", "1", "true", "false"]).optional(),
  refresh: z.enum(["0", "1", "true", "false"]).optional(),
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
  const parsed = movieboxQuerySchema.safeParse({
    type: sp.get("type") ?? undefined,
    id: sp.get("id") ?? "",
    title: sp.get("title") ?? undefined,
    year: sp.get("year") ?? undefined,
    se: sp.get("se") ?? sp.get("season") ?? undefined,
    ep: sp.get("ep") ?? sp.get("episode") ?? undefined,
    absEp: sp.get("absEp") ?? undefined,
    allow4k: sp.get("allow4k") ?? undefined,
    refresh: sp.get("refresh") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  if (
    isServerlessDeployment() &&
    getRemuxServerOrigin() &&
    req.headers.get("x-reel-remux-proxy") !== "1"
  ) {
    const proxied = await proxyToRemuxServer(req, { timeoutMs: 10_000 });
    if (proxied && proxied.ok) {
      const cloneJson = (await proxied
        .clone()
        .json()
        .catch(() => null)) as MovieboxResolvePayload | null;
      if (cloneJson && Array.isArray(cloneJson.links) && cloneJson.links.length > 0) {
        return NextResponse.json<MovieboxResolvePayload>(cloneJson, {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "Cache-Control": "no-store",
          },
        });
      }
    }
  }

  const { id, se, ep, absEp } = parsed.data;
  const rawType = parsed.data.type;
  const type: "movie" | "tv" | undefined =
    rawType === "tv" || rawType === "movie"
      ? rawType
      : ((se && se > 0) || (ep && ep > 0) || (absEp && absEp > 0))
      ? "tv"
      : undefined;
  const isDirectSubjectId = /^\d{13,}$/.test(id);
  const isImdb = /^tt\d{5,10}$/.test(id);

  let title = parsed.data.title || "";
  let year = parsed.data.year || null;

  if (isDirectSubjectId && isPlaceholderMovieboxTitle(title)) {
    const mbDetail = await getMovieboxSubjectDetail(id).catch(() => null);
    if (mbDetail) {
      title = mbDetail.title;
      year = year ?? (mbDetail.year || null);
    }
  } else if (!isDirectSubjectId && isPlaceholderMovieboxTitle(title)) {
    const tmdbId = isImdb
      ? Number.parseInt(id.replace(/\D/g, ""), 10) || 1
      : Number(id);
    const lookupType = type ?? "movie";

    try {
      const db = await getDb();
      const cached = await db
        .select({ title: titles.title, year: titles.year })
        .from(titles)
        .where(and(eq(titles.tmdbId, tmdbId), eq(titles.type, lookupType)))
        .get();
      if (cached) {
        title = cached.title;
        year = year ?? cached.year;
      }
    } catch {
      // Non-fatal DB lookup miss
    }

    if (isPlaceholderMovieboxTitle(title)) {
      if (isImdb) {
        const cine = await fetchCinemetaTitleDetail(lookupType, id).catch(
          () => null
        );
        if (cine) {
          title = cine.title;
          year = year ?? cine.year;
        }
      } else {
        const detail = await getTitleDetail(lookupType, tmdbId).catch(() => null);
        if (detail) {
          title = detail.title;
          year = year ?? detail.year;
        } else {
          const braflix = await fetchBraflixMeta(lookupType, String(tmdbId)).catch(
            () => ({ status: 500, media: null })
          );
          if (braflix.media?.title) {
            title = braflix.media.title;
            year = year ?? braflix.media.year ?? null;
          }
        }
      }
    }
  }

  const allow4k =
    parsed.data.allow4k === "1" || parsed.data.allow4k === "true";
  const bypassCache =
    parsed.data.refresh === "1" || parsed.data.refresh === "true";

  const cleanFallbackTitle = !isPlaceholderMovieboxTitle(title) ? title : undefined;

  try {
    const payload = await resolveMovieboxLinks({
      id,
      type,
      title: cleanFallbackTitle,
      year,
      se,
      ep,
      absEp,
      allow4k,
      bypassCache,
    });

    if (payload.links.length === 0) {
      const braflixTitle = !isPlaceholderMovieboxTitle(payload.title)
        ? payload.title
        : cleanFallbackTitle;
      const braflixBundle = await fetchBraflixBundle({
        id,
        type,
        title: braflixTitle,
        year: year || undefined,
        se,
        ep,
      }).catch(() => ({ links: [], subtitles: [] }));
      if (braflixBundle.links.length > 0) {
        payload.links = braflixBundle.links;
      }
      if (braflixBundle.subtitles.length > 0 || !payload.subtitles?.length) {
        const extraOs =
          braflixBundle.subtitles.length > 0
            ? []
            : await fetchOpenSubtitlesTracks({
                type: type ?? (se && ep ? "tv" : "movie"),
                id: isDirectSubjectId ? undefined : id,
                title: braflixTitle,
                year,
                se,
                ep,
              }).catch(() => []);
        payload.subtitles = sortAndDedupeSubtitles([
          ...(payload.subtitles ?? []),
          ...braflixBundle.subtitles,
          ...extraOs,
        ]);
      }
    }

    return NextResponse.json<MovieboxResolvePayload>(payload, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    const braflixBundle = await fetchBraflixBundle({
      id,
      type,
      title: cleanFallbackTitle,
      year: year || undefined,
      se,
      ep,
    }).catch(() => ({ links: [], subtitles: [] }));

    if (braflixBundle.links.length > 0) {
      const fallbackSubs = await fetchOpenSubtitlesTracks({
        type: type ?? (se && ep ? "tv" : "movie"),
        id: isDirectSubjectId ? undefined : id,
        title: cleanFallbackTitle,
        year,
        se,
        ep,
      }).catch(() => []);

      return NextResponse.json<MovieboxResolvePayload>(
        {
          code: 0,
          subjectId: null,
          detailPath: null,
          title: title || "MovieBox",
          durationSeconds: null,
          links: braflixBundle.links,
          subtitles: sortAndDedupeSubtitles([
            ...braflixBundle.subtitles,
            ...fallbackSubs,
          ]),
        },
        {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            "Cache-Control": "no-store",
          },
        }
      );
    }

    return NextResponse.json(
      { error: "MovieBox resolution failed", code: 502 },
      { status: 502, headers: CORS_HEADERS }
    );
  }
}
