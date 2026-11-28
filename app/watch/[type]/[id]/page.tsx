import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTitleDetail, getTvSeasonEpisodes } from "@/lib/tmdb";
import { Player } from "@/components/player";

export const dynamic = "force-dynamic";

interface WatchPageProps {
  params: Promise<{ type: string; id: string }>;
  searchParams: Promise<{ s?: string; e?: string; t?: string }>;
}

export async function generateMetadata({
  params,
}: WatchPageProps): Promise<Metadata> {
  const { type, id } = await params;
  if (type !== "movie" && type !== "tv") return { title: "Watch" };
  const tmdbId = Number(id);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return { title: "Watch" };

  const detail = await getTitleDetail(type, tmdbId).catch(() => null);
  return {
    title: detail ? `Watch ${detail.title}` : "Watch",
    robots: { index: false, follow: false },
  };
}

export default async function WatchPage({
  params,
  searchParams,
}: WatchPageProps) {
  const { type, id } = await params;
  if (type !== "movie" && type !== "tv") {
    notFound();
  }
  const tmdbId = Number(id);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    notFound();
  }

  const { s, e, t } = await searchParams;
  const season = Math.max(1, Number.parseInt(s ?? "1", 10) || 1);
  const episode = Math.max(1, Number.parseInt(e ?? "1", 10) || 1);
  const initialSeconds = Math.max(0, Number.parseInt(t ?? "0", 10) || 0);

  const detail = await getTitleDetail(type, tmdbId).catch(() => null);
  const resolvedTitle = detail ?? {
    id: tmdbId,
    imdbId: null,
    type,
    title: `Title #${tmdbId}`,
    year: "",
    rating: 0,
    category: type,
    overview: "",
    backdrop: null,
    poster: null,
    genres: [],
  };

  const episodes =
    type === "tv"
      ? detail && season === detail.seasons[0]?.seasonNumber
        ? detail.initialEpisodes
        : await getTvSeasonEpisodes(tmdbId, season)
      : [];

  return (
    <Player
      title={resolvedTitle}
      season={season}
      episode={episode}
      episodes={episodes}
      initialSeconds={initialSeconds}
    />
  );
}
