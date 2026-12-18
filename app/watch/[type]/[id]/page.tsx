import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTitleDetail, getTvSeasonEpisodes } from "@/lib/tmdb";
import { fetchCinemetaTitleDetail } from "@/lib/cinemeta";
import { fetchBraflixBundle } from "@/lib/braflix-fallback";
import { fetchBraflixMeta } from "@/lib/file-resolver";
import {
  getMovieboxSubjectDetail,
  isPlaceholderMovieboxTitle,
  resolveMovieboxLinks,
} from "@/lib/moviebox";
import { sortAndDedupeSubtitles } from "@/lib/subtitles";
import { getCompleteSeriesCatalog } from "@/lib/series";
import { generateSafeEpisodeId } from "@/lib/series-utils";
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

  const trimmed = id.trim();
  if (/^\d{13,}$/.test(trimmed)) {
    const mb = await getMovieboxSubjectDetail(trimmed).catch(() => null);
    return {
      title: mb?.title ? `Watch ${mb.title}` : "Watch",
      robots: { index: false, follow: false },
    };
  }

  if (/^tt\d{5,10}$/.test(trimmed)) {
    const cine =
      (await fetchCinemetaTitleDetail(type, trimmed).catch(() => null)) ||
      (await fetchCinemetaTitleDetail(
        type === "movie" ? "tv" : "movie",
        trimmed
      ).catch(() => null));
    return {
      title: cine?.title ? `Watch ${cine.title}` : "Watch",
      robots: { index: false, follow: false },
    };
  }

  const tmdbId = Number(trimmed);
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

  const trimmed = id.trim();
  const isDirectSubjectId = /^\d{13,}$/.test(trimmed);
  const isImdbId = /^tt\d{5,10}$/.test(trimmed);
  const tmdbId = isDirectSubjectId || isImdbId ? 0 : Number(trimmed);

  if (
    !isDirectSubjectId &&
    !isImdbId &&
    (!Number.isInteger(tmdbId) || tmdbId <= 0)
  ) {
    notFound();
  }

  const { s, e, t } = await searchParams;
  const season = Math.max(1, Number.parseInt(s ?? "1", 10) || 1);
  const episode = Math.max(1, Number.parseInt(e ?? "1", 10) || 1);
  const initialSeconds = Math.max(0, Number.parseInt(t ?? "0", 10) || 0);

  if (isDirectSubjectId) {
    const mb = await getMovieboxSubjectDetail(trimmed).catch(() => null);
    const effectiveType = mb?.type ?? type;
    const resolved = await resolveMovieboxLinks({
      id: trimmed,
      type: effectiveType,
      title: mb?.title,
      se: effectiveType === "tv" ? season : 0,
      ep: effectiveType === "tv" ? episode : 0,
    }).catch(() => null);

    const resolvedName =
      mb?.title ||
      (resolved?.title && !isPlaceholderMovieboxTitle(resolved.title)
        ? resolved.title
        : `Title #${trimmed}`);

    let directStreams = (resolved?.links ?? []).filter((l) => l.direct);
    let directSubtitles = resolved?.subtitles ?? [];
    if (directStreams.length === 0) {
      const bf = await fetchBraflixBundle({
        id: trimmed,
        type: effectiveType,
        title: mb?.title,
        year: mb?.year,
        se: effectiveType === "tv" ? season : undefined,
        ep: effectiveType === "tv" ? episode : undefined,
      }).catch(() => ({ links: [], subtitles: [] }));
      directStreams = bf.links;
      directSubtitles = sortAndDedupeSubtitles([...directSubtitles, ...bf.subtitles]);
    }

    const completeSeries =
      effectiveType === "tv"
        ? await getCompleteSeriesCatalog({
            id: trimmed,
            title: resolvedName,
            year: mb?.year,
          }).catch(() => null)
        : null;
    const matchedSeason = completeSeries?.seasons.find(
      (s) => s.seasonNumber === season
    );
    const episodes = matchedSeason
      ? matchedSeason.episodes.map((ep) => ({
          id: generateSafeEpisodeId(0, season, ep.episode),
          episodeNumber: ep.episode,
          seasonNumber: ep.season,
          name: ep.name,
          overview: ep.overview || "",
          runtime: ep.runtime ?? null,
          stillPath: null,
          airDate: ep.airDate || "",
        }))
      : [];

    return (
      <Player
        title={{
          id: 0,
          imdbId: null,
          type: effectiveType,
          title: resolvedName,
          year: mb?.year ?? "",
          rating: 0,
          category: effectiveType,
          overview: mb?.overview ?? "",
          backdrop: mb?.backdrop ?? null,
          poster: mb?.poster ?? null,
          genres: [],
        }}
        watchId={trimmed}
        directStreams={directStreams}
        directSubtitles={directSubtitles}
        season={season}
        episode={episode}
        episodes={episodes}
        initialSeconds={initialSeconds}
      />
    );
  }

  if (isImdbId) {
    const cine =
      (await fetchCinemetaTitleDetail(type, trimmed).catch(() => null)) ||
      (await fetchCinemetaTitleDetail(
        type === "movie" ? "tv" : "movie",
        trimmed
      ).catch(() => null));
    const effectiveType = cine?.type ?? type;
    const braflix = await fetchBraflixMeta(effectiveType, trimmed).catch(() => ({
      status: 0,
      media: null,
    }));
    const resolvedName =
      cine?.title || braflix.media?.title || `IMDb ${trimmed}`;
    const resolvedYear = cine?.year || braflix.media?.year || "";
    const resolvedId = braflix.media?.tmdbId || cine?.id || 0;

    const mbResolved = await resolveMovieboxLinks({
      id: trimmed,
      type: effectiveType,
      title: resolvedName,
      year: resolvedYear,
      se: effectiveType === "tv" ? season : 0,
      ep: effectiveType === "tv" ? episode : 0,
    }).catch(() => null);
    let directStreams = (mbResolved?.links ?? []).filter((l) => l.direct);
    let directSubtitles = mbResolved?.subtitles ?? [];

    if (directStreams.length === 0) {
      const bfBundle = await fetchBraflixBundle({
        id: resolvedId ? String(resolvedId) : trimmed,
        type: effectiveType,
        title: resolvedName,
        year: resolvedYear,
        se: effectiveType === "tv" ? season : undefined,
        ep: effectiveType === "tv" ? episode : undefined,
      }).catch(() => ({ links: [], subtitles: [] }));
      directStreams = bfBundle.links;
      directSubtitles = sortAndDedupeSubtitles([
        ...directSubtitles,
        ...bfBundle.subtitles,
      ]);
    }

    let episodes =
      effectiveType === "tv"
        ? cine?.initialEpisodes && season === cine.seasons[0]?.seasonNumber
          ? cine.initialEpisodes
          : resolvedId > 0
            ? await getTvSeasonEpisodes(resolvedId, season).catch(() => [])
            : []
        : [];
    if (effectiveType === "tv" && episodes.length === 0) {
      const complete = await getCompleteSeriesCatalog({
        id: trimmed,
        title: resolvedName,
        year: resolvedYear,
        imdbId: trimmed,
      }).catch(() => null);
      const matchedSeason = complete?.seasons.find(
        (s) => s.seasonNumber === season
      );
      if (matchedSeason) {
        episodes = matchedSeason.episodes.map((ep) => ({
          id: generateSafeEpisodeId(resolvedId, season, ep.episode),
          episodeNumber: ep.episode,
          seasonNumber: ep.season,
          name: ep.name,
          overview: ep.overview || "",
          runtime: ep.runtime ?? null,
          stillPath: null,
          airDate: ep.airDate || "",
        }));
      }
    }

    return (
      <Player
        title={{
          id: resolvedId,
          imdbId: trimmed,
          type: effectiveType,
          title: resolvedName,
          year: resolvedYear,
          rating: cine?.rating ?? 0,
          category: effectiveType,
          overview: cine?.overview ?? "",
          backdrop: cine?.backdrop ?? braflix.media?.backdrop ?? null,
          poster: cine?.poster ?? braflix.media?.poster ?? null,
          genres: cine?.genres ?? [],
        }}
        watchId={trimmed}
        directStreams={directStreams.length > 0 ? directStreams : undefined}
        directSubtitles={directSubtitles}
        season={season}
        episode={episode}
        episodes={episodes}
        initialSeconds={initialSeconds}
      />
    );
  }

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
      watchId={tmdbId}
      season={season}
      episode={episode}
      episodes={episodes}
      initialSeconds={initialSeconds}
    />
  );
}
