"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Download, Loader2, Play } from "lucide-react";
import type { MovieboxLinkItem, MovieboxResolvePayload } from "@/lib/moviebox";
import {
  buildDataSaver360Href,
  buildSafeMediaDownloadFilename,
  computeEpisodeAbsoluteNumber,
  estimateDataSaver360Label,
  formatSeriesEpisodeCode,
  pickDataSaverSourceLink,
  STRICT_DATA_SAVER_MAX_BYTES,
  type CompleteSeriesPayload,
  type SeriesSeasonInfo,
} from "@/lib/series-utils";
import {
  preflightAndTriggerDownload,
} from "@/lib/client-download";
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
  const [displayTitle, setDisplayTitle] = useState<string>(title);
  const displayTitleRef = useRef(displayTitle);
  displayTitleRef.current = displayTitle;
  useEffect(() => {
    setDisplayTitle(title);
  }, [title]);

  const handleResolvedTitleChange = useCallback((nextTitle: string) => {
    if (!nextTitle.trim()) return;
    setDisplayTitle((prev) =>
      /^(Title #|IMDb |movie |tv |MovieBox(?: Release)?$)/i.test(prev.trim())
        ? nextTitle
        : prev
    );
  }, []);

  const [seasons, setSeasons] = useState<SeriesSeasonInfo[]>([]);
  const [seriesLoading, setSeriesLoading] = useState(type === "tv");
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);

  const [links, setLinks] = useState<MovieboxLinkItem[]>([]);
  const [resolvedSubjectId, setResolvedSubjectId] = useState<string | null>(null);
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const [sidebarVerifying, setSidebarVerifying] = useState<string | null>(null);
  const [sidebarDsProgress, setSidebarDsProgress] = useState<number | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);

  useEffect(() => {
    setSeasons([]);
    setSeriesError(null);
    setSelectedSeason(1);
    setSelectedEpisode(1);
    setLinks([]);
    setResolvedSubjectId(null);
    setSelectedLinkId(null);
    setDurationSeconds(null);
    setSidebarError(null);
  }, [type, id]);

  // Load complete seasons & episodes for any TV series (MovieBox, TMDB, or IMDb)
  useEffect(() => {
    if (type !== "tv") return;
    let mounted = true;
    setSeriesLoading(true);
    setSeriesError(null);

    const params = new URLSearchParams({
      id: String(id),
      title: displayTitleRef.current,
    });
    if (year) params.set("year", year);
    if (imdbId) params.set("imdbId", imdbId);

    fetch(`/api/series?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: (CompleteSeriesPayload & { code?: number }) | null) => {
        if (!mounted) return;
        if (payload?.title) {
          handleResolvedTitleChange(payload.title);
        }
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
  }, [type, id, imdbId, year, handleResolvedTitleChange]);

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

  const activeAbsEp = useMemo(() => {
    if (type !== "tv") return undefined;
    return computeEpisodeAbsoluteNumber(seasons, selectedSeason, selectedEpisode);
  }, [type, seasons, selectedSeason, selectedEpisode]);

  const bestDataSaverSource = useMemo(() => {
    return pickDataSaverSourceLink(links);
  }, [links]);

  const sidebarDataSaverLabel = useMemo(() => {
    const s360 = links.find(
      (l) =>
        l.resolution > 0 &&
        l.resolution <= 360 &&
        l.size > 0 &&
        l.size <= STRICT_DATA_SAVER_MAX_BYTES
    );
    return estimateDataSaver360Label(durationSeconds, s360?.size ?? null);
  }, [links, durationSeconds]);

  const sidebarDataSaverMp4 = useMemo(
    () =>
      buildDataSaver360Href({
        format: "mp4",
        type,
        id: resolvedSubjectId || id,
        tid: id,
        title: displayTitle,
        year,
        se: selectedSeason,
        ep: selectedEpisode,
        absEp: activeAbsEp,
        durationSeconds,
        u: bestDataSaverSource?.url,
        c: bestDataSaverSource?.signCookie || undefined,
        size: bestDataSaverSource?.size || undefined,
      }),
    [
      type,
      resolvedSubjectId,
      id,
      displayTitle,
      year,
      selectedSeason,
      selectedEpisode,
      activeAbsEp,
      durationSeconds,
      bestDataSaverSource,
    ]
  );

  const sidebarDataSaverMkv = useMemo(
    () =>
      buildDataSaver360Href({
        format: "mkv",
        type,
        id: resolvedSubjectId || id,
        tid: id,
        title: displayTitle,
        year,
        se: selectedSeason,
        ep: selectedEpisode,
        absEp: activeAbsEp,
        durationSeconds,
        u: bestDataSaverSource?.url,
        c: bestDataSaverSource?.signCookie || undefined,
        size: bestDataSaverSource?.size || undefined,
      }),
    [
      type,
      resolvedSubjectId,
      id,
      displayTitle,
      year,
      selectedSeason,
      selectedEpisode,
      activeAbsEp,
      durationSeconds,
      bestDataSaverSource,
    ]
  );

  const activeLinkFilename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title: displayTitle,
        tag: activeLink?.quality || "MP4",
        ext: "mp4",
        type,
        se: selectedSeason,
        ep: selectedEpisode,
      }),
    [displayTitle, activeLink?.quality, type, selectedSeason, selectedEpisode]
  );

  const sidebarDsMp4Filename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title: displayTitle,
        tag: "360p DataSaver",
        ext: "mp4",
        type,
        se: selectedSeason,
        ep: selectedEpisode,
      }),
    [displayTitle, type, selectedSeason, selectedEpisode]
  );

  const sidebarDsMkvFilename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title: displayTitle,
        tag: "360p DataSaver",
        ext: "mkv",
        type,
        se: selectedSeason,
        ep: selectedEpisode,
      }),
    [displayTitle, type, selectedSeason, selectedEpisode]
  );

  const refreshSidebarLinks = useCallback(async () => {
    const params = new URLSearchParams({
      type,
      id: String(id),
      refresh: "1",
    });
    if (displayTitle) params.set("title", displayTitle);
    if (year) params.set("year", year);
    if (type === "tv") {
      params.set("se", String(selectedSeason));
      params.set("ep", String(selectedEpisode));
      if (activeAbsEp && activeAbsEp > 0) {
        params.set("absEp", String(activeAbsEp));
      }
    }
    const res = await fetch(`/api/moviebox?${params.toString()}`, {
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as MovieboxResolvePayload | null;
    if (!res.ok || !json) return null;
    if (json.title) {
      handleResolvedTitleChange(json.title);
    }
    if (json.links?.length) {
      setLinks(json.links);
    }
    if (json.subjectId) {
      setResolvedSubjectId(json.subjectId);
    }
    if (typeof json.durationSeconds === "number" && json.durationSeconds > 0) {
      setDurationSeconds(json.durationSeconds);
    }
    return json;
  }, [type, id, displayTitle, year, selectedSeason, selectedEpisode, activeAbsEp, handleResolvedTitleChange]);

  const handleSidebarDownloadClick = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    key: string,
    href: string,
    filename: string,
    kind: "direct" | "ds-mp4" | "ds-mkv"
  ) => {
    e.preventDefault();
    if (sidebarVerifying === key) return;
    setSidebarError(null);
    setSidebarVerifying(key);

    if (kind === "ds-mp4" || kind === "ds-mkv") {
      setSidebarDsProgress(null);
      const format = kind === "ds-mkv" ? "mkv" : "mp4";
      const result = await preflightAndTriggerDownload({
        url: href,
        filename,
        onRefreshUrl: async () => {
          const fresh = await refreshSidebarLinks();
          if (!fresh?.links?.length) return null;
          const dsSrc = pickDataSaverSourceLink(fresh.links);
          return buildDataSaver360Href({
            format,
            type,
            id: fresh.subjectId || id,
            tid: id,
            title: fresh.title || displayTitle,
            year,
            se: type === "tv" ? selectedSeason : undefined,
            ep: type === "tv" ? selectedEpisode : undefined,
            absEp: type === "tv" ? activeAbsEp : undefined,
            durationSeconds: fresh.durationSeconds ?? durationSeconds,
            u: dsSrc?.url,
            c: dsSrc?.signCookie || undefined,
            size: dsSrc?.size || undefined,
          });
        },
      });
      setSidebarVerifying(null);
      setSidebarDsProgress(null);
      if (!result.ok) {
        setSidebarError(result.error);
      }
      return;
    }

    const result = await preflightAndTriggerDownload({
      url: href,
      filename,
      onRefreshUrl: async () => {
        const fresh = await refreshSidebarLinks();
        if (!fresh?.links?.length) return null;
        const matched =
          fresh.links.find(
            (l) => l.direct && activeLink && l.resolution === activeLink.resolution
          ) || fresh.links.find((l) => l.direct);
        return matched?.downloadUrl || null;
      },
    });

    setSidebarVerifying(null);
    if (!result.ok) {
      setSidebarError(result.error);
    }
  };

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
                alt={displayTitle}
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
              {displayTitle}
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
            title={displayTitle}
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
              title={displayTitle}
              year={year}
              season={selectedSeason}
              episode={selectedEpisode}
              absEp={activeAbsEp}
              selectedLinkId={activeLink?.id ?? null}
              onSelectLink={handleSelectLink}
              onLinksChange={handleLinksChange}
              onDurationChange={setDurationSeconds}
              onSubjectIdChange={setResolvedSubjectId}
              onTitleChange={handleResolvedTitleChange}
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
                    {displayTitle}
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
                  <span className="font-mono text-emerald-400 tabular-nums">
                    {activeLink?.sizeLabel || "Resolving..."}
                  </span>
                </div>
              </div>

              <div className="pt-2 space-y-3">
                {activeLink?.direct ? (
                  <a
                    href={activeLink.downloadUrl}
                    download={activeLinkFilename}
                    onClick={(e) =>
                      void handleSidebarDownloadClick(
                        e,
                        "sidebar-direct",
                        activeLink.downloadUrl,
                        activeLinkFilename,
                        "direct"
                      )
                    }
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#E50914] py-3.5 px-4 text-sm font-bold text-white shadow-xl shadow-red-950/40 hover:bg-[#c80812] transition-colors"
                  >
                    {sidebarVerifying === "sidebar-direct" ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {sidebarVerifying === "sidebar-direct"
                        ? "Checking stream..."
                        : `Download ${activeLink.quality} MP4 (${activeLink.sizeLabel})`}
                    </span>
                  </a>
                ) : (
                  <span className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#2a2a2a] py-3.5 px-4 text-sm font-semibold text-white/60">
                    {links.length === 0
                      ? "Resolving smallest MP4..."
                      : "Use Prepare on stream row"}
                  </span>
                )}

                <div className="border-t border-white/10 pt-3 space-y-2">
                  <p className="text-[11px] font-mono text-emerald-300 text-center tabular-nums">
                    360p {sidebarDataSaverLabel}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={sidebarDataSaverMp4}
                      download={sidebarDsMp4Filename}
                      onClick={(e) =>
                        void handleSidebarDownloadClick(
                          e,
                          "sidebar-ds-mp4",
                          sidebarDataSaverMp4,
                          sidebarDsMp4Filename,
                          "ds-mp4"
                        )
                      }
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[#262626] py-2 px-3 text-xs font-bold text-white hover:bg-[#333] ring-1 ring-white/10 transition-colors"
                    >
                      {sidebarVerifying === "sidebar-ds-mp4" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {sidebarVerifying === "sidebar-ds-mp4"
                          ? "Starting..."
                          : "360p .MP4"}
                      </span>
                    </a>
                    <a
                      href={sidebarDataSaverMkv}
                      download={sidebarDsMkvFilename}
                      onClick={(e) =>
                        void handleSidebarDownloadClick(
                          e,
                          "sidebar-ds-mkv",
                          sidebarDataSaverMkv,
                          sidebarDsMkvFilename,
                          "ds-mkv"
                        )
                      }
                      className="flex items-center justify-center gap-1.5 rounded-lg bg-[#262626] py-2 px-3 text-xs font-bold text-white hover:bg-[#333] ring-1 ring-white/10 transition-colors"
                    >
                      {sidebarVerifying === "sidebar-ds-mkv" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {sidebarVerifying === "sidebar-ds-mkv"
                          ? "Starting..."
                          : "360p .MKV"}
                      </span>
                    </a>
                  </div>
                </div>

                {sidebarError && (
                  <p role="alert" className="text-xs text-amber-300 text-center">
                    {sidebarError}
                  </p>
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
