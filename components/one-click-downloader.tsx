"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Download, Play } from "lucide-react";
import type { MovieboxLinkItem } from "@/lib/moviebox";
import {
  formatSeriesEpisodeCode,
  type CompleteSeriesPayload,
  type SeriesSeasonInfo,
} from "@/lib/series-utils";
import { MovieboxMp4Section } from "@/components/moviebox-mp4-section";
import { SeriesBatchPanel } from "@/components/series-batch-panel";

interface OneClickDownloaderProps {
  type: "movie" | "tv";
  id: number | string;
  imdbId?: string | null;
  title: string;
  year?: string;
  poster?: string | null;
  backdrop?: string | null;
  overview?: string;
}

export function OneClickDownloader({
  type,
  id,
  imdbId,
  title,
  year,
  poster,
  backdrop,
  overview,
}: OneClickDownloaderProps) {
  const [seasons, setSeasons] = useState<SeriesSeasonInfo[]>([]);
  const [seriesLoading, setSeriesLoading] = useState(type === "tv");
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);

  const [links, setLinks] = useState<MovieboxLinkItem[]>([]);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);

  // Load complete seasons & episodes for any TV series (MovieBox, TMDB, or IMDb)
  useEffect(() => {
    if (type !== "tv") return;
    let mounted = true;
    setSeriesLoading(true);
    setSeriesError(null);

    const params = new URLSearchParams({
      id: String(id),
      title,
    });
    if (year) params.set("year", year);
    if (imdbId) params.set("imdbId", imdbId);

    fetch(`/api/series?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: (CompleteSeriesPayload & { code?: number }) | null) => {
        if (!mounted) return;
        if (payload?.seasons?.length) {
          setSeasons(payload.seasons);
          const firstSeason = payload.seasons[0];
          setSelectedSeason(firstSeason.seasonNumber);
          setSelectedEpisode(firstSeason.episodes[0]?.episode ?? 1);
        } else {
          setSeriesError("Could not load full episode guide; manual selector active.");
        }
      })
      .catch(() => {
        if (!mounted) return;
        setSeriesError("Could not load full episode guide.");
      })
      .finally(() => {
        if (mounted) setSeriesLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [type, id, imdbId, title, year]);

  const currentSeasonEpisodes = useMemo(() => {
    return (
      seasons.find((s) => s.seasonNumber === selectedSeason)?.episodes ?? []
    );
  }, [seasons, selectedSeason]);

  const handleSelectEpisodeFromPanel = useCallback(
    (season: number, episode: number) => {
      setSelectedSeason(season);
      setSelectedEpisode(episode);
    },
    []
  );

  const handleLinksChange = useCallback((nextLinks: MovieboxLinkItem[]) => {
    setLinks(nextLinks);
    const smallestDirect =
      nextLinks.find((l) => l.direct) || nextLinks[0] || null;
    setSelectedLinkId(smallestDirect?.id ?? null);
  }, []);

  const handleSelectLink = useCallback((link: MovieboxLinkItem) => {
    setSelectedLinkId(link.id);
  }, []);

  const activeLink = useMemo(() => {
    return (
      links.find((l) => l.id === selectedLinkId) ||
      links.find((l) => l.direct) ||
      links[0] ||
      null
    );
  }, [links, selectedLinkId]);

  const watchHref = `/watch/${type}/${id}${
    type === "tv" ? `?s=${selectedSeason}&e=${selectedEpisode}` : ""
  }`;

  const activeEpisodeLabel = useMemo(() => {
    if (type !== "tv") return null;
    const code = formatSeriesEpisodeCode(selectedSeason, selectedEpisode);
    const epObj = currentSeasonEpisodes.find(
      (e) => e.episode === selectedEpisode
    );
    return epObj ? `${code} · ${epObj.name}` : code;
  }, [type, selectedSeason, selectedEpisode, currentSeasonEpisodes]);

  return (
    <div className="min-h-dvh bg-[#141414] text-white pb-24">
      {/* Backdrop Header */}
      <div className="relative h-[42vh] min-h-[320px] w-full overflow-hidden bg-black">
        {backdrop && (
          <Image
            src={backdrop}
            alt=""
            fill
            priority
            sizes="100vw"
            referrerPolicy="no-referrer"
            className="object-cover object-center opacity-40 blur-xs"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-[#141414]/60 to-transparent" />

        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-7xl px-4 pb-8 flex flex-col md:flex-row items-start md:items-end gap-6">
          {poster && (
            <div className="relative hidden sm:block w-[150px] shrink-0 rounded-lg overflow-hidden ring-1 ring-white/20 shadow-2xl aspect-[2/3]">
              <Image
                src={poster}
                alt={title}
                fill
                sizes="150px"
                referrerPolicy="no-referrer"
                className="object-cover"
              />
            </div>
          )}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded bg-[#E50914] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider">
                {type === "tv" ? "TV Series" : "Movie"}
              </span>
              {year && (
                <span className="text-sm font-medium text-white/80 tabular-nums">
                  {year}
                </span>
              )}
              {type === "tv" && seasons.length > 0 && (
                <span className="text-sm font-medium text-white/75 tabular-nums">
                  {seasons.length}{" "}
                  {seasons.length === 1 ? "Season" : "Seasons"}
                </span>
              )}
              <Link
                href={watchHref}
                className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Ad-Free Player</span>
              </Link>
            </div>

            <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight">
              {title}
            </h1>
            {overview && (
              <p className="max-w-3xl text-sm md:text-base text-white/80 line-clamp-3">
                {overview}
              </p>
            )}
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-7xl px-4 pt-8 space-y-8">
        {/* Complete Series Episode List & Batch Downloader */}
        {type === "tv" && (
          <SeriesBatchPanel
            id={id}
            title={title}
            year={year}
            seasons={seasons}
            loading={seriesLoading}
            error={seriesError}
            activeSeason={selectedSeason}
            activeEpisode={selectedEpisode}
            onSelectEpisode={handleSelectEpisodeFromPanel}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            {/* Quick Season / Episode Switcher for TV */}
            {type === "tv" && (
              <div className="rounded-xl bg-[#1f1f1f] p-5 ring-1 ring-white/10 flex flex-wrap items-end gap-4">
                <div className="space-y-1">
                  <label
                    htmlFor="reel-season-select"
                    className="block text-xs text-white/60"
                  >
                    Season
                  </label>
                  <select
                    id="reel-season-select"
                    value={selectedSeason}
                    onChange={(e) => {
                      const nextSe = Number(e.target.value);
                      setSelectedSeason(nextSe);
                      const firstEp =
                        seasons.find((s) => s.seasonNumber === nextSe)
                          ?.episodes[0]?.episode ?? 1;
                      setSelectedEpisode(firstEp);
                    }}
                    className="block w-48 rounded-lg bg-[#2a2a2a] px-3 py-2 text-sm font-medium text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
                  >
                    {seasons.length > 0 ? (
                      seasons.map((s) => (
                        <option key={s.seasonNumber} value={s.seasonNumber}>
                          {s.name} ({s.episodeCount} eps)
                        </option>
                      ))
                    ) : (
                      Array.from({ length: 10 }, (_, idx) => idx + 1).map(
                        (n) => (
                          <option key={n} value={n}>
                            Season {n}
                          </option>
                        )
                      )
                    )}
                  </select>
                </div>

                <div className="space-y-1 flex-1 min-w-[200px]">
                  <label
                    htmlFor="reel-episode-select"
                    className="block text-xs text-white/60"
                  >
                    Episode
                  </label>
                  <select
                    id="reel-episode-select"
                    value={selectedEpisode}
                    onChange={(e) => setSelectedEpisode(Number(e.target.value))}
                    className="block w-full rounded-lg bg-[#2a2a2a] px-3 py-2 text-sm font-medium text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
                  >
                    {currentSeasonEpisodes.length > 0 ? (
                      currentSeasonEpisodes.map((ep) => (
                        <option key={ep.episode} value={ep.episode}>
                          Ep {ep.episode}: {ep.name}
                        </option>
                      ))
                    ) : (
                      Array.from({ length: 24 }, (_, idx) => idx + 1).map(
                        (n) => (
                          <option key={n} value={n}>
                            Episode {n}
                          </option>
                        )
                      )
                    )}
                  </select>
                </div>
              </div>
            )}

            <MovieboxMp4Section
              type={type}
              id={id}
              title={title}
              year={year}
              season={selectedSeason}
              episode={selectedEpisode}
              selectedLinkId={activeLink?.id ?? null}
              onSelectLink={handleSelectLink}
              onLinksChange={handleLinksChange}
            />
          </div>

          {/* Sidebar Download Summary */}
          <div className="space-y-6">
            <div className="rounded-xl bg-[#1f1f1f] p-6 ring-1 ring-white/10 space-y-6 sticky top-6">
              <h3 className="text-base font-bold border-b border-white/10 pb-3">
                Download Summary
              </h3>

              <div className="space-y-4 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-white/60">Title</span>
                  <span className="font-semibold text-right truncate max-w-[190px]">
                    {title}
                  </span>
                </div>
                {activeEpisodeLabel && (
                  <div className="flex justify-between gap-2">
                    <span className="text-white/60">Episode</span>
                    <span className="font-mono text-xs font-semibold text-right truncate max-w-[190px]">
                      {activeEpisodeLabel}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-white/60">Selected Quality</span>
                  <span className="font-mono font-bold text-[#E50914]">
                    {activeLink?.quality || "Loading..."}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Codec / Format</span>
                  <span className="font-mono uppercase">
                    {activeLink
                      ? `${activeLink.codec} ${activeLink.direct ? "MP4" : "DASH"}`
                      : "H264 MP4"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">File Size</span>
                  <span className="font-mono text-emerald-400">
                    {activeLink?.sizeLabel || "Resolving..."}
                  </span>
                </div>
              </div>

              <div className="pt-2 space-y-3">
                {activeLink?.direct ? (
                  <a
                    href={activeLink.downloadUrl}
                    download
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#E50914] py-3.5 px-4 text-sm font-bold text-white shadow-xl shadow-red-950/40 hover:bg-[#c80812] transition-colors"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Download {activeLink.quality} MP4 ({activeLink.sizeLabel})
                    </span>
                  </a>
                ) : (
                  <span className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2a2a2a] py-3.5 px-4 text-sm font-semibold text-white/60">
                    {links.length === 0
                      ? "Resolving smallest MP4..."
                      : "Use Prepare on stream row"}
                  </span>
                )}
                <p className="text-[11px] text-center text-white/45">
                  Smallest H.264 MP4 is selected automatically for fast one-click download.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
