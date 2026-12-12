import { NextRequest } from "next/server";
import {
  getActiveTitleCount,
  getBaseUrl,
  SITEMAP_CHUNK_SIZE,
  streamSitemapIndex,
  streamSitemapUrlsetChunk,
} from "@/lib/sitemap";
import { HOME_GENRES } from "@/lib/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const baseUrl = getBaseUrl();
  const chunkParam = req.nextUrl.searchParams.get("chunk");

  if (chunkParam !== null) {
    const chunkIndex = Number.parseInt(chunkParam, 10);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      return new Response("Invalid sitemap chunk", { status: 400 });
    }
    return new Response(streamSitemapUrlsetChunk(baseUrl, chunkIndex), {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  }

  const totalTitles = await getActiveTitleCount();
  const staticCount = 7 + HOME_GENRES.length;
  const body =
    totalTitles + staticCount > SITEMAP_CHUNK_SIZE
      ? streamSitemapIndex(baseUrl, totalTitles)
      : streamSitemapUrlsetChunk(baseUrl, 0);

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
