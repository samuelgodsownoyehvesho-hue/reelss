import { NextRequest, NextResponse } from "next/server";
import { getTvSeasonEpisodes, hasLiveTmdbKey } from "@/lib/tmdb";
import { getCompleteSeriesCatalog } from "@/lib/series";
import { generateSafeEpisodeId } from "@/lib/series-utils";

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

  let episodes = hasLiveTmdbKey()
    ? await getTvSeasonEpisodes(tmdbId, seasonNumber)
    : [];

  if (episodes.length === 0) {
    const complete = await getCompleteSeriesCatalog({ id: String(tmdbId) }).catch(
      () => null
    );
    const matchedSeason = complete?.seasons.find(
      (s) => s.seasonNumber === seasonNumber
    );
    if (matchedSeason) {
      episodes = matchedSeason.episodes.map((ep) => ({
        id: generateSafeEpisodeId(tmdbId, seasonNumber, ep.episode),
        episodeNumber: ep.episode,
        seasonNumber: ep.season,
        name: ep.name,
        overview: ep.overview || "",
        runtime: ep.runtime ?? null,
        stillPath: null,
        airDate: ep.airDate || "",
      }));
    } else {
      episodes = await getTvSeasonEpisodes(tmdbId, seasonNumber);
    }
  }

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
