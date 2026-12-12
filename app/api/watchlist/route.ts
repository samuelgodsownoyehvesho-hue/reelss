import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { titles, watchlist } from "@/lib/schema";
import { getTitleDetail, upsertCachedTitle } from "@/lib/tmdb";

export const runtime = "nodejs";

const deviceIdSchema = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

const toggleWatchlistSchema = z.object({
  deviceId: deviceIdSchema,
  tmdbId: z.coerce.number().int().positive(),
  type: z.enum(["movie", "tv"]),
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
  const deviceId = req.nextUrl.searchParams.get("deviceId") ?? "";
  if (!deviceIdSchema.safeParse(deviceId).success) {
    return NextResponse.json({ items: [] }, { status: 200 });
  }

  try {
    const db = await getDb();
    const rows = await db
      .select()
      .from(watchlist)
      .where(eq(watchlist.deviceId, deviceId))
      .orderBy(desc(watchlist.addedAt))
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

        if (cached) {
          return {
            id: cached.tmdbId,
            imdbId: cached.imdbId,
            type: cached.type,
            title: cached.title,
            year: cached.year ?? "",
            rating: cached.rating ?? 0,
            overview: cached.overview,
            backdrop: cached.backdropPath,
            poster: cached.posterPath,
            genres: [],
            runtime: cached.runtime,
            addedAt: row.addedAt,
          };
        }

        const detail = await getTitleDetail(row.type, row.tmdbId).catch(() => null);
        if (detail) {
          return { ...detail, addedAt: row.addedAt };
        }

        return {
          id: row.tmdbId,
          imdbId: null,
          type: row.type,
          title: `Title #${row.tmdbId}`,
          year: "",
          rating: 0,
          overview: "",
          backdrop: null,
          poster: null,
          genres: [],
          addedAt: row.addedAt,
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

  const parsed = toggleWatchlistSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid watchlist payload" },
      { status: 400 }
    );
  }

  const { deviceId, tmdbId, type, titleMeta } = parsed.data;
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

  try {
    const db = await getDb();
    await db
      .insert(watchlist)
      .values({
        deviceId,
        tmdbId,
        type,
        addedAt: Date.now(),
      })
      .onConflictDoNothing()
      .run();

    return NextResponse.json({ saved: true }, { status: 201 });
  } catch {
    return NextResponse.json({ saved: false }, { status: 200 });
  }
}

export async function DELETE(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const deviceId = sp.get("deviceId") ?? "";
  const tmdbId = Number(sp.get("tmdbId"));
  const type = sp.get("type");

  if (
    !deviceIdSchema.safeParse(deviceId).success ||
    !Number.isInteger(tmdbId) ||
    tmdbId <= 0 ||
    (type !== "movie" && type !== "tv")
  ) {
    return NextResponse.json(
      { error: "Invalid delete parameters" },
      { status: 400 }
    );
  }

  try {
    const db = await getDb();
    await db
      .delete(watchlist)
      .where(
        and(
          eq(watchlist.deviceId, deviceId),
          eq(watchlist.tmdbId, tmdbId),
          eq(watchlist.type, type)
        )
      )
      .run();

    return NextResponse.json({ removed: true }, { status: 200 });
  } catch {
    return NextResponse.json({ removed: false }, { status: 200 });
  }
}
