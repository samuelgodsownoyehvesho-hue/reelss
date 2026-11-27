import { NextRequest, NextResponse } from "next/server";
import { getTvSeasonEpisodes } from "@/lib/tmdb";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string; season: string }> }
) {
  const { id, season } = await context.params;
  const tmdbId = Number(id);
  const seasonNumber = Number(season);

  if (
    !Number.isInteger(tmdbId) ||
    tmdbId <= 0 ||
    !Number.isInteger(seasonNumber) ||
    seasonNumber < 1
  ) {
    return NextResponse.json(
      { error: "Invalid TV season parameters" },
      { status: 400 }
    );
  }

  const episodes = await getTvSeasonEpisodes(tmdbId, seasonNumber);
  return NextResponse.json(
    { episodes },
    {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=600",
      },
    }
  );
}
