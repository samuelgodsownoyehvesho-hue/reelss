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

export const runtime = "nodejs";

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

async function handleResolve(rawInput: unknown) {
  const parsed = resolveRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid playback resolution parameters" },
      { status: 400 }
    );
  }

  const { type, id, season, episode } = parsed.data;
  let imdbId = parsed.data.imdbId ?? null;

  let hostRows: HostRecord[] = [];
  try {
    const db = getDb();

    if (!imdbId) {
      const cached = db
        .select({ imdbId: titles.imdbId })
        .from(titles)
        .where(and(eq(titles.tmdbId, id), eq(titles.type, type)))
        .get();

      if (cached?.imdbId) {
        imdbId = cached.imdbId;
      }
    }

    hostRows = db.select().from(hosts).all();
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

  return NextResponse.json({ sources }, { status: 200 });
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  return handleResolve({
    type: sp.get("type"),
    id: sp.get("id"),
    season: sp.get("season") ?? undefined,
    episode: sp.get("episode") ?? undefined,
    imdbId: sp.get("imdbId") ?? undefined,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    return handleResolve(body);
  } catch {
    return NextResponse.json(
      { error: "Malformed JSON request" },
      { status: 400 }
    );
  }
}
