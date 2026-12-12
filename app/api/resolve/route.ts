import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { hosts, titles } from "@/lib/schema";
import {
  SeedHostDefinitions,
  rankHosts,
  resolveRequestSchema,
  type HostRecord,
} from "@/lib/hosts";
import { getTitleDetail } from "@/lib/tmdb";
import { resolveMovieboxLinks } from "@/lib/moviebox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
};

function getFallbackHostRecords(): HostRecord[] {
  return SeedHostDefinitions.map((h, idx) => ({
    id: idx + 1,
    name: h.name,
    baseUrl: h.baseUrl,
    movieTemplate: h.movieTemplate,
    tvTemplate: h.tvTemplate,
    adFree: h.adFree,
    weight: h.weight,
    upCount: 0,
    downCount: 0,
    consecutiveFails: 0,
    disabled: false,
    lastCheckedAt: null,
    lastOkAt: null,
  }));
}

async function handleWatchHostResolve(rawInput: unknown) {
  const parsed = resolveRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid playback resolution parameters", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  const { type, id, season, episode } = parsed.data;
  let imdbId = parsed.data.imdbId ?? null;

  let hostRows: HostRecord[] = [];
  try {
    const db = await getDb();

    if (!imdbId) {
      const cached = await db
        .select({ imdbId: titles.imdbId })
        .from(titles)
        .where(and(eq(titles.tmdbId, id), eq(titles.type, type)))
        .get();

      if (cached?.imdbId) {
        imdbId = cached.imdbId;
      }
    }

    hostRows = await db.select().from(hosts).all();
  } catch {
    // Fall back to in-memory host definitions if SQLite is unavailable
  }

  if (!imdbId) {
    const detail = await getTitleDetail(type, id).catch(() => null);
    imdbId = detail?.imdbId ?? null;
  }

  if (hostRows.length === 0) {
    hostRows = getFallbackHostRecords();
  }

  const sources = rankHosts(hostRows, {
    type,
    tmdbId: id,
    imdbId,
    season: type === "tv" ? season ?? 1 : undefined,
    episode: type === "tv" ? episode ?? 1 : undefined,
  }).map(({ hostId, name, adFree, url }) => ({
    hostId,
    name,
    adFree,
    url,
  }));

  return NextResponse.json({ sources }, { status: 200, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id")?.trim() || "";
  const typeParam = sp.get("type");
  const seRaw = sp.get("se") ?? sp.get("season");
  const epRaw = sp.get("ep") ?? sp.get("episode");
  const absEpRaw = sp.get("absEp");
  const allow4k = sp.get("allow4k") === "1" || sp.get("allow4k") === "true";

  // Spec MovieBox resolve mode: /api/resolve?id=<subjectId>&se=&ep=
  if (id && (!typeParam || /^\d{13,}$/.test(id))) {
    try {
      const se = seRaw ? Number.parseInt(seRaw, 10) : undefined;
      const ep = epRaw ? Number.parseInt(epRaw, 10) : undefined;
      const absEp = absEpRaw ? Number.parseInt(absEpRaw, 10) : undefined;
      const payload = await resolveMovieboxLinks({
        id,
        type: typeParam === "tv" || typeParam === "movie" ? typeParam : undefined,
        title: sp.get("title") ?? undefined,
        year: sp.get("year") ?? undefined,
        se: Number.isFinite(se) ? se : undefined,
        ep: Number.isFinite(ep) ? ep : undefined,
        absEp: absEp && Number.isFinite(absEp) ? absEp : undefined,
        allow4k,
      });
      return NextResponse.json(payload, {
        status: 200,
        headers: { ...CORS_HEADERS, "Cache-Control": "no-store" },
      });
    } catch {
      return NextResponse.json(
        { error: "MovieBox resolution failed", code: 502 },
        { status: 502, headers: CORS_HEADERS }
      );
    }
  }

  return handleWatchHostResolve({
    type: typeParam,
    id,
    season: seRaw ?? undefined,
    episode: epRaw ?? undefined,
    imdbId: sp.get("imdbId") ?? undefined,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    return handleWatchHostResolve(body);
  } catch {
    return NextResponse.json(
      { error: "Malformed JSON request", code: 400 },
      { status: 400, headers: CORS_HEADERS }
    );
  }
}
