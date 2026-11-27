import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { titles } from "@/lib/schema";
import { getTitleDetail } from "@/lib/tmdb";
import {
  buildFallbackSearchLinks,
  resolveDownloadBundle,
  type DownloadResponsePayload,
} from "@/lib/download";

export const runtime = "nodejs";

const downloadQuerySchema = z.object({
  type: z.enum(["movie", "tv"]),
  id: z.coerce.number().int().positive(),
  season: z.coerce.number().int().min(1).max(200).optional(),
  episode: z.coerce.number().int().min(1).max(2000).optional(),
  imdbId: z
    .string()
    .regex(/^tt\d{5,10}$/)
    .nullish(),
});

async function handleDownload(rawInput: unknown) {
  const configured = {
    cobalt: Boolean(process.env.COBALT_URL?.trim()),
    realDebrid: Boolean(process.env.REAL_DEBRID_TOKEN?.trim()),
  };

  const parsed = downloadQuerySchema.safeParse(rawInput);
  if (!parsed.success) {
    return NextResponse.json<DownloadResponsePayload>(
      {
        torrents: [],
        direct: [],
        configured,
        fallbacks: buildFallbackSearchLinks({ title: "" }),
      },
      { status: 400 }
    );
  }

  const { type, id, season, episode } = parsed.data;
  let imdbId = parsed.data.imdbId ?? null;
  let title = "";
  let year: string | null = null;
  let category: string | null = null;

  try {
    const db = getDb();
    const cached = db
      .select({
        imdbId: titles.imdbId,
        title: titles.title,
        year: titles.year,
        category: titles.category,
      })
      .from(titles)
      .where(and(eq(titles.tmdbId, id), eq(titles.type, type)))
      .get();

    if (cached) {
      imdbId = imdbId ?? cached.imdbId;
      title = cached.title;
      year = cached.year;
      category = cached.category;
    }

    if (!imdbId || !title) {
      const detail = await getTitleDetail(type, id).catch(() => null);
      if (detail) {
        imdbId = imdbId ?? detail.imdbId ?? null;
        title = title || detail.title;
        year = year ?? detail.year;
        category = category ?? detail.category ?? null;
      }
    }

    const payload = await resolveDownloadBundle({
      type,
      tmdbId: id,
      title: title || `${type} ${id}`,
      year,
      category,
      imdbId,
      season,
      episode,
    });

    return NextResponse.json<DownloadResponsePayload>(payload, { status: 200 });
  } catch {
    return NextResponse.json<DownloadResponsePayload>(
      {
        torrents: [],
        direct: [],
        configured,
        fallbacks: buildFallbackSearchLinks({ title, year, category }),
      },
      { status: 200 }
    );
  }
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  return handleDownload({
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
    return handleDownload(body);
  } catch {
    return handleDownload({});
  }
}
