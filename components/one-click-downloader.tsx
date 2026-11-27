"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { Download, RotateCw, ShieldAlert, WifiOff } from "lucide-react";

interface DownloadItem {
  quality: string;
  height?: number;
  size?: number;
  sizeLabel?: string;
  mp4?: string;
  mkv?: string;
}

interface SubtitleItem {
  label: string;
  lang: string;
  vtt?: string;
}

interface RawSeasonInfo {
  seasonNumber?: number;
  season?: number;
  name?: string;
  episodeCount?: number;
  episodes?: number;
}

interface SeasonInfo {
  seasonNumber: number;
  name: string;
  episodeCount: number;
}

interface EpisodeItem {
  episode: number;
  name: string;
  airDate?: string;
  page?: string;
  info?: string;
  mp4?: string;
  mkv?: string;
}

interface OneClickDownloaderProps {
  type: "movie" | "tv";
  id: number | string;
  title: string;
  year?: string;
  poster?: string | null;
  backdrop?: string | null;
  overview?: string;
}

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function normalizeSeasons(raw?: RawSeasonInfo[]): SeasonInfo[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => {
      const seasonNumber = s.seasonNumber ?? s.season ?? 1;
      const episodeCount = s.episodeCount ?? s.episodes ?? 0;
      const name = s.name || `Season ${seasonNumber}`;
      return { seasonNumber, name, episodeCount };
    })
    .filter((s) => s.seasonNumber >= 1);
}

export function OneClickDownloader({
  type,
  id,
  title,
  year,
  poster,
  backdrop,
  overview,
}: OneClickDownloaderProps) {
  const [dataSaver, setDataSaver] = useState<boolean>(true);
  const dataSaverRef = useRef<boolean>(true);
  const [prefsHydrated, setPrefsHydrated] = useState(false);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleItem[]>([]);
  const [seasons, setSeasons] = useState<SeasonInfo[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeItem[]>([]);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<number>(1);

  const [format, setFormat] = useState<"mp4" | "mkv">("mp4");
  const [selectedQuality, setSelectedQuality] = useState<string>("");
  const [selectedSub, setSelectedSub] = useState<string>("");
  const [confirmModalData, setConfirmModalData] = useState<{
    url: string;
    sizeGb: number;
    titleStr: string;
  } | null>(null);

  // Hydrate persisted preferences & navigator.connection after mount (prevents SSR mismatch)
  useEffect(() => {
    const savedDataSaver = localStorage.getItem("reel_data_saver");
    let resolvedDataSaver = true;
    if (savedDataSaver !== null) {
      resolvedDataSaver = savedDataSaver === "true";
    } else {
      const conn = (navigator as Navigator & { connection?: NetworkInfoLike })
        .connection;
      if (
        conn &&
        (conn.saveData === true ||
          conn.effectiveType === "slow-2g" ||
          conn.effectiveType === "2g" ||
          conn.effectiveType === "3g")
      ) {
        resolvedDataSaver = true;
      }
    }
    dataSaverRef.current = resolvedDataSaver;
    setDataSaver(resolvedDataSaver);

    const savedFormat = localStorage.getItem("reel_format");
    if (savedFormat === "mkv" || savedFormat === "mp4") {
      setFormat(savedFormat);
    }

    setPrefsHydrated(true);
  }, []);

  const applyDefaultQuality = useCallback(
    (list: DownloadItem[], useDataSaver: boolean) => {
      const sorted = [...list].sort(
        (a, b) => (a.height || 0) - (b.height || 0)
      );
      const savedQuality = localStorage.getItem("reel_quality");
      if (
        savedQuality &&
        sorted.some(
          (d) => d.quality.toLowerCase() === savedQuality.toLowerCase()
        )
      ) {
        setSelectedQuality(savedQuality);
        return;
      }
      if (useDataSaver) {
        setSelectedQuality(sorted[0]?.quality || "360p");
      } else {
        setSelectedQuality(sorted[sorted.length - 1]?.quality || "480p");
      }
    },
    []
  );

  // Fetch season list / movie downloads
  useEffect(() => {
    if (!prefsHydrated) return;
    let isMounted = true;
    setLoading(true);
    setErrorMsg(null);

    const params = new URLSearchParams({ type, id: String(id) });
    if (type === "tv") {
      params.set("se", String(selectedSeason));
    }

    fetch(`/api/links?${params.toString()}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as {
          error?: string;
          downloads?: DownloadItem[];
          subtitles?: SubtitleItem[];
          seasons?: RawSeasonInfo[];
          episodes?: EpisodeItem[];
        } | null;
        if (!res.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        return json;
      })
      .then((payload) => {
        if (!isMounted || !payload) return;

        if (payload.seasons) {
          setSeasons(normalizeSeasons(payload.seasons));
        }

        if (payload.episodes) {
          setEpisodes(payload.episodes);
        }

        if (type === "movie") {
          const list = payload.downloads || [];
          setDownloads(list);
          setSubtitles(payload.subtitles || []);
          applyDefaultQuality(list, dataSaverRef.current);
          setLoading(false);
        } else if (payload.downloads && payload.downloads.length > 0) {
          setDownloads(payload.downloads);
          setSubtitles(payload.subtitles || []);
          applyDefaultQuality(payload.downloads, dataSaverRef.current);
          setLoading(false);
        } else if (!payload.episodes || payload.episodes.length === 0) {
          setDownloads([]);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!isMounted) return;
        setDownloads([]);
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load download links"
        );
        setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [type, id, selectedSeason, retryToken, prefsHydrated, applyDefaultQuality]);

  // Fetch episode downloads for TV shows
  useEffect(() => {
    if (!prefsHydrated || type !== "tv" || episodes.length === 0) return;
    let isMounted = true;
    setLoading(true);
    setErrorMsg(null);

    const epParams = new URLSearchParams({
      type: "tv",
      id: String(id),
      se: String(selectedSeason),
      ep: String(selectedEpisode),
    });

    fetch(`/api/links?${epParams.toString()}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as {
          error?: string;
          downloads?: DownloadItem[];
          subtitles?: SubtitleItem[];
        } | null;
        if (!res.ok) {
          throw new Error(json?.error || `HTTP ${res.status}`);
        }
        return json;
      })
      .then((data) => {
        if (!isMounted) return;
        const list = data?.downloads || [];
        setDownloads(list);
        if (data?.subtitles) {
          setSubtitles(data.subtitles);
        }
        applyDefaultQuality(list, dataSaverRef.current);
      })
      .catch((err: unknown) => {
        if (!isMounted) return;
        setDownloads([]);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Failed to load episode download links"
        );
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [
    prefsHydrated,
    type,
    id,
    selectedSeason,
    selectedEpisode,
    episodes,
    retryToken,
    applyDefaultQuality,
  ]);

  const toggleDataSaver = () => {
    const next = !dataSaver;
    dataSaverRef.current = next;
    setDataSaver(next);
    localStorage.setItem("reel_data_saver", String(next));
    if (downloads.length > 0) {
      const sorted = [...downloads].sort(
        (a, b) => (a.height || 0) - (b.height || 0)
      );
      const nextQ = next
        ? sorted[0]?.quality || "360p"
        : sorted[sorted.length - 1]?.quality || "480p";
      setSelectedQuality(nextQ);
      localStorage.setItem("reel_quality", nextQ);
    }
  };

  const handleSelectFormat = (nextFormat: "mp4" | "mkv") => {
    setFormat(nextFormat);
    localStorage.setItem("reel_format", nextFormat);
  };

  const handleSelectQuality = (q: string) => {
    setSelectedQuality(q);
    localStorage.setItem("reel_quality", q);
  };

  const sortedDownloads = useMemo(() => {
    const copy = [...downloads];
    copy.sort((a, b) => (a.height || 0) - (b.height || 0));
    return dataSaver ? copy : copy.reverse();
  }, [downloads, dataSaver]);

  const activeDownload = useMemo(() => {
    return (
      downloads.find(
        (d) => d.quality.toLowerCase() === selectedQuality.toLowerCase()
      ) || downloads[0]
    );
  }, [downloads, selectedQuality]);

  const sizeBytes = activeDownload?.size || 1024 * 1024 * 300;
  const bulkSizeBytes = sizeBytes * (episodes.length || 10);

  const getFileApiUrl = (q: string) => {
    const p = new URLSearchParams({
      type,
      id: String(id),
      quality: q,
      format,
    });
    if (type === "tv") {
      p.set("se", String(selectedSeason));
      p.set("ep", String(selectedEpisode));
    }
    if (selectedSub) {
      p.set("sub", selectedSub);
    }
    return `/api/file?${p.toString()}`;
  };

  const executeDownload = (url: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const triggerDownload = (url: string, fileSizeBytes: number) => {
    const isSingleLarge = fileSizeBytes > 1024 * 1024 * 1024;
    const isBulkLarge = type === "tv" && bulkSizeBytes > 2 * 1024 * 1024 * 1024;

    if (isSingleLarge || isBulkLarge) {
      setConfirmModalData({
        url,
        sizeGb: Number((fileSizeBytes / 1024 ** 3).toFixed(2)),
        titleStr:
          type === "tv"
            ? `${title} S${selectedSeason} E${selectedEpisode}`
            : `${title} (${activeDownload?.quality || "360p"})`,
      });
      return;
    }

    executeDownload(url);
  };

  return (
    <div className="min-h-dvh bg-[#141414] text-white pb-24">
      {/* Backdrop Header */}
      <div className="relative h-[45vh] min-h-[340px] w-full overflow-hidden bg-black">
        {backdrop && (
          <Image
            src={backdrop}
            alt=""
            fill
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
                <span className="text-sm font-medium text-white/80">
                  {year}
                </span>
              )}

              <button
                type="button"
                onClick={toggleDataSaver}
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                  dataSaver
                    ? "bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/50"
                    : "bg-white/10 text-white/70 hover:bg-white/20"
                }`}
              >
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Data Saver:{" "}
                  {dataSaver ? "ON (360p default)" : "OFF (480p best)"}
                </span>
              </button>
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
        {/* TV Season & Episode Selectors */}
        {type === "tv" && (
          <div className="rounded-xl bg-[#1f1f1f] p-5 ring-1 ring-white/10 space-y-4">
            <h3 className="text-sm font-semibold uppercase tracking-wider text-white/70">
              Season &amp; Episode Selection
            </h3>
            <div className="flex flex-wrap gap-4">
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
                    setSelectedSeason(Number(e.target.value));
                    setSelectedEpisode(1);
                  }}
                  className="block w-48 rounded-lg bg-[#2a2a2a] px-3 py-2 text-sm font-medium text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
                >
                  {seasons.length > 0 ? (
                    seasons.map((s) => (
                      <option key={s.seasonNumber} value={s.seasonNumber}>
                        {s.name}
                        {s.episodeCount > 0 ? ` (${s.episodeCount} eps)` : ""}
                      </option>
                    ))
                  ) : (
                    <option value={1}>Season 1</option>
                  )}
                </select>
              </div>

              <div className="space-y-1">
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
                  className="block w-56 rounded-lg bg-[#2a2a2a] px-3 py-2 text-sm font-medium text-white ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
                >
                  {episodes.length > 0 ? (
                    episodes.map((ep) => (
                      <option key={ep.episode} value={ep.episode}>
                        Ep {ep.episode}: {ep.name}
                      </option>
                    ))
                  ) : (
                    <option value={1}>Episode 1</option>
                  )}
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Quality Ladder or Single Button */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            <div className="rounded-xl bg-[#1f1f1f] p-6 ring-1 ring-white/10 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                <div>
                  <h2 className="text-lg font-bold">Download Tiers</h2>
                  <p className="text-xs text-white/60 mt-0.5">
                    Actual quality source tiers (360p / 480p). Sizes estimated (~).
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Container format"
                  className="inline-flex rounded-lg bg-[#2a2a2a] p-1 ring-1 ring-white/10"
                >
                  <button
                    type="button"
                    aria-pressed={format === "mp4"}
                    onClick={() => handleSelectFormat("mp4")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      format === "mp4"
                        ? "bg-[#E50914] text-white"
                        : "text-white/70 hover:text-white"
                    }`}
                  >
                    MP4
                  </button>
                  <button
                    type="button"
                    aria-pressed={format === "mkv"}
                    onClick={() => handleSelectFormat("mkv")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      format === "mkv"
                        ? "bg-[#E50914] text-white"
                        : "text-white/70 hover:text-white"
                    }`}
                  >
                    MKV
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="py-12 text-center text-sm text-white/50 animate-pulse">
                  Querying dl.braflix.dev...
                </div>
              ) : errorMsg ? (
                <div className="py-10 text-center space-y-4">
                  <p className="text-sm text-amber-300">{errorMsg}</p>
                  <button
                    type="button"
                    onClick={() => setRetryToken((c) => c + 1)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#2a2a2a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3a3a3a] transition-colors"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              ) : sortedDownloads.length === 0 ? (
                <div className="py-12 text-center text-sm text-white/50 space-y-2">
                  <p>No download sources found.</p>
                </div>
              ) : sortedDownloads.length === 1 ? (
                <div className="p-6 rounded-xl bg-[#181818] ring-1 ring-white/10 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div>
                    <span className="font-mono text-xl font-bold">
                      {sortedDownloads[0].quality}
                    </span>
                    <p className="text-xs text-white/60 mt-1">
                      Estimated size: ~{sortedDownloads[0].sizeLabel || "Unknown"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      triggerDownload(
                        getFileApiUrl(sortedDownloads[0].quality),
                        sortedDownloads[0].size || 300000000
                      )
                    }
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-[#E50914] px-6 py-3 text-sm font-bold text-white hover:bg-[#c80812] transition-colors"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>
                      Download {sortedDownloads[0].quality} ({format.toUpperCase()})
                    </span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedDownloads.map((item) => {
                    const isSelected =
                      selectedQuality.toLowerCase() ===
                      item.quality.toLowerCase();
                    const isSmallest = (item.height || 0) <= 360;
                    const isLargest = (item.height || 0) >= 480;
                    const fileUrl = getFileApiUrl(item.quality);
                    const itemSizeBytes = item.size || 1024 * 1024 * 300;

                    return (
                      <div
                        key={item.quality}
                        className={`flex items-center justify-between p-4 rounded-xl transition-all ring-1 ${
                          isSelected
                            ? "bg-[#2a2a2a] ring-[#E50914] shadow-lg shadow-red-950/20"
                            : "bg-[#181818] ring-white/10 hover:bg-[#222]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectQuality(item.quality)}
                          className="flex flex-1 items-center gap-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-lg"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 font-mono text-sm font-bold">
                            {item.quality}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">
                                {item.quality}
                              </span>
                              {isSmallest && (
                                <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
                                  Smallest
                                </span>
                              )}
                              {isLargest && (
                                <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-400">
                                  Best (480p)
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-white/60">
                              Size:{" "}
                              <span className="text-white font-mono">
                                ~{item.sizeLabel || "Unknown"}
                              </span>
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-label={`Download ${item.quality} ${format.toUpperCase()}`}
                          onClick={() => triggerDownload(fileUrl, itemSizeBytes)}
                          className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-bold text-black hover:bg-white/90 transition-colors shrink-0 ml-3"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Download</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Subtitles Section */}
            <div className="rounded-xl bg-[#1f1f1f] p-6 ring-1 ring-white/10 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white/80">
                    Subtitles
                  </h3>
                  {dataSaver && (
                    <p className="text-xs text-emerald-400 mt-0.5">
                      + subtitles adds size (off by default)
                    </p>
                  )}
                </div>
                <span className="text-xs text-white/50">
                  {subtitles.length} available
                </span>
              </div>

              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-2">
                <button
                  type="button"
                  onClick={() => setSelectedSub("")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    !selectedSub
                      ? "bg-[#E50914] text-white"
                      : "bg-[#2a2a2a] text-white/70 hover:bg-[#333]"
                  }`}
                >
                  None (Off)
                </button>
                {subtitles.slice(0, 24).map((sub) => {
                  const isSubSelected =
                    selectedSub.toLowerCase() === sub.lang.toLowerCase();
                  return (
                    <button
                      key={`${sub.lang}-${sub.label}`}
                      type="button"
                      onClick={() => setSelectedSub(sub.lang)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        isSubSelected
                          ? "bg-[#E50914] text-white"
                          : "bg-[#2a2a2a] text-white/70 hover:bg-[#333]"
                      }`}
                    >
                      {sub.label || sub.lang.toUpperCase()}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Sidebar Summary Card */}
          <div className="space-y-6">
            <div className="rounded-xl bg-[#1f1f1f] p-6 ring-1 ring-white/10 space-y-6 sticky top-6">
              <h3 className="text-base font-bold border-b border-white/10 pb-3">
                Download Summary
              </h3>

              <div className="space-y-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-white/60">Title</span>
                  <span className="font-semibold text-right truncate max-w-[180px]">
                    {title}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Quality</span>
                  <span className="font-mono font-bold text-[#E50914]">
                    {activeDownload?.quality || "360p"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Format</span>
                  <span className="font-mono uppercase">{format}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-white/60">Estimated Size</span>
                  <span className="font-mono text-emerald-400">
                    ~{activeDownload?.sizeLabel || "Unknown"}
                  </span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (activeDownload) {
                      triggerDownload(
                        getFileApiUrl(activeDownload.quality),
                        sizeBytes
                      );
                    }
                  }}
                  disabled={!activeDownload}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#E50914] py-3.5 text-sm font-bold text-white shadow-xl shadow-red-950/40 hover:bg-[#c80812] transition-colors disabled:opacity-50"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Start Download ({format.toUpperCase()})</span>
                </button>
                <p className="text-[11px] text-center text-white/40 mt-3">
                  Direct 302 from dl.braflix.dev.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Confirmation Modal */}
      {confirmModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="large-dl-title"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#1f1f1f] p-6 ring-1 ring-white/20 shadow-2xl space-y-5">
            <div className="flex items-center gap-3 text-amber-400">
              <ShieldAlert className="h-6 w-6 shrink-0" aria-hidden="true" />
              <h3 id="large-dl-title" className="text-lg font-bold text-white">
                Large Download Confirmation
              </h3>
            </div>

            <p className="text-sm text-white/80 leading-relaxed">
              You are about to download{" "}
              <span className="font-semibold text-white">
                {confirmModalData.titleStr}
              </span>{" "}
              ({confirmModalData.sizeGb} GB).
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModalData(null)}
                className="rounded-xl bg-white/10 px-4 py-2.5 text-xs font-semibold text-white hover:bg-white/20 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const url = confirmModalData.url;
                  setConfirmModalData(null);
                  executeDownload(url);
                }}
                className="rounded-xl bg-[#E50914] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
              >
                Confirm Download
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
