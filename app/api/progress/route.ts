import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { progress, titles } from "@/lib/schema";
import { getTitleDetail, upsertCachedTitle } from "@/lib/tmdb";

export const runtime = "nodejs";

const deviceIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

const progressPostSchema = z.object({
  deviceId: deviceIdSchema,
  tmdbId: z.coerce.number().int().positive(),
  type: z.enum(["movie", "tv"]),
  season: z.coerce.number().int().min(0).max(200).default(0),
  episode: z.coerce.number().int().min(0).max(2000).default(0),
  seconds: z.coerce.number().int().min(0).max(86400),
  duration: z.coerce.number().int().min(0).max(86400),
  titleMeta: z
    .object({
      title: z.string().min(1).max(300),
      year: z.string().max(16).optional(),
      runtime: z.number().int().nullable().optional(),
      rating: z.number().nullable().optional(),
      overview: z.string().max(2000).optional(),
      backdrop: z.string().nullable().optional(),
      poster: z.string().nullable().optional(),
      imdbId: z.string().nullable().optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const deviceId = sp.get("deviceId") ?? "";
  if (!deviceIdSchema.safeParse(deviceId).success) {
    return NextResponse.json({ items: [] }, { status: 200 });
  }

  const filterTmdbId = Number(sp.get("tmdbId") || 0);
  const filterType = sp.get("type");

  try {
    const db = await getDb();
    const rows =
      filterTmdbId > 0 && (filterType === "movie" || filterType === "tv")
        ? await db
            .select()
            .from(progress)
            .where(
              and(
                eq(progress.deviceId, deviceId),
                eq(progress.tmdbId, filterTmdbId),
                eq(progress.type, filterType)
              )
            )
            .orderBy(desc(progress.updatedAt))
            .all()
        : await db
            .select()
            .from(progress)
            .where(eq(progress.deviceId, deviceId))
            .orderBy(desc(progress.updatedAt))
            .limit(30)
            .all();

    const items = await Promise.all(
      rows.map(async (row) => {
        const cached = await db
          .select()
          .from(titles)
          .where(
            and(eq(titles.tmdbId, row.tmdbId), eq(titles.type, row.type))
          )
          .get();

        const detail = cached
          ? null
          : await getTitleDetail(row.type, row.tmdbId).catch(() => null);

        return {
          tmdbId: row.tmdbId,
          type: row.type,
          season: row.season,
          episode: row.episode,
          seconds: row.seconds,
          duration: row.duration,
          updatedAt: row.updatedAt,
          title: cached?.title ?? detail?.title ?? `Title #${row.tmdbId}`,
          year: cached?.year ?? detail?.year ?? "",
          rating: cached?.rating ?? detail?.rating ?? 0,
          overview: cached?.overview ?? detail?.overview ?? "",
          backdrop: cached?.backdropPath ?? detail?.backdrop ?? null,
          poster: cached?.posterPath ?? detail?.poster ?? null,
          runtime: cached?.runtime ?? detail?.runtime ?? null,
        };
      })
    );

    return NextResponse.json({ items }, { status: 200 });
  } catch {
    return NextResponse.json({ items: [] }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = progressPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid progress payload" },
      { status: 400 }
    );
  }

  const {
    deviceId,
    tmdbId,
    type,
    season,
    episode,
    seconds,
    duration,
    titleMeta,
  } = parsed.data;

  if (titleMeta) {
    await upsertCachedTitle({
      id: tmdbId,
      type,
      title: titleMeta.title,
      year: titleMeta.year ?? "",
      runtime: titleMeta.runtime ?? null,
      rating: titleMeta.rating ?? 0,
      overview: titleMeta.overview ?? "",
      backdrop: titleMeta.backdrop ?? null,
      poster: titleMeta.poster ?? null,
      imdbId: titleMeta.imdbId ?? null,
      genres: [],
    });
  }

  const normalizedSeason = type === "tv" ? Math.max(1, season) : 0;
  const normalizedEpisode = type === "tv" ? Math.max(1, episode) : 0;
  const now = Date.now();

  try {
    const db = await getDb();
    await db
      .insert(progress)
      .values({
        deviceId,
        tmdbId,
        type,
        season: normalizedSeason,
        episode: normalizedEpisode,
        seconds,
        duration,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          progress.deviceId,
          progress.tmdbId,
          progress.type,
          progress.season,
          progress.episode,
        ],
        set: {
          seconds,
          duration,
          updatedAt: now,
        },
      })
      .run();

    return NextResponse.json({ saved: true, updatedAt: now }, { status: 200 });
  } catch {
    return NextResponse.json({ saved: false, updatedAt: now }, { status: 200 });
  }
}
