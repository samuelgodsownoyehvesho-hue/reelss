"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Download,
  FileArchive,
  Loader2,
  Play,
  Square,
  XCircle,
} from "lucide-react";
import type { MovieboxLinkItem } from "@/lib/moviebox";
import {
  buildDataSaver360Href,
  buildSafeMediaDownloadFilename,
  formatByteSizeLabel,
  formatSeriesEpisodeCode,
  pickDataSaverSourceLink,
  selectBatchLinkByPreference,
  type BatchQualityPreference,
  type SeriesEpisodeInfo,
  type SeriesSeasonInfo,
} from "@/lib/series-utils";
import { preflightAndTriggerDownload } from "@/lib/client-download";

const EPISODE_PAGE_SIZE = 50;

interface SeriesBatchPanelProps {
  id: number | string;
  title: string;
  year?: string;
  seasons: SeriesSeasonInfo[];
  loading: boolean;
  error: string | null;
  activeSeason: number;
  activeEpisode: number;
  onSelectEpisode: (season: number, episode: number) => void;
}

interface EpisodeDownloadState {
  status: "idle" | "resolving" | "ready" | "downloading" | "done" | "error";
  link?: MovieboxLinkItem;
  error?: string;
}

function episodeKey(se: number, ep: number): string {
  return `${se}:${ep}`;
}

export function SeriesBatchPanel({
  id,
  title,
  year,
  seasons,
  loading,
  error,
  activeSeason,
  activeEpisode,
  onSelectEpisode,
}: SeriesBatchPanelProps) {
  const [viewTab, setViewTab] = useState<number | "all">(activeSeason || 1);
  const [visibleLimit, setVisibleLimit] = useState<number>(EPISODE_PAGE_SIZE);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [pref, setPref] = useState<BatchQualityPreference>("smallest");
  const [epStates, setEpStates] = useState<Record<string, EpisodeDownloadState>>(
    {}
  );
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchSummary, setBatchSummary] = useState<string | null>(null);
  const [zipVerifying, setZipVerifying] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const abortBatchRef = useRef<AbortController | null>(null);

  // Sync initial viewTab when seasons first populate if current tab isn't present
  const effectiveViewTab = useMemo(() => {
    if (viewTab === "all") return "all";
    if (seasons.some((s) => s.seasonNumber === viewTab)) return viewTab;
    return seasons[0]?.seasonNumber ?? 1;
  }, [viewTab, seasons]);

  const seasonOffsetMap = useMemo(() => {
    const map: Record<number, number> = {};
    let prior = 0;
    for (const s of seasons) {
      map[s.seasonNumber] = prior;
      prior += s.episodes.length || s.episodeCount || 0;
    }
    return map;
  }, [seasons]);

  const allEpisodes = useMemo(() => {
    return seasons.flatMap((s) => s.episodes);
  }, [seasons]);

  const visibleEpisodes: SeriesEpisodeInfo[] = useMemo(() => {
    if (effectiveViewTab === "all") return allEpisodes;
    return (
      seasons.find((s) => s.seasonNumber === effectiveViewTab)?.episodes ?? []
    );
  }, [effectiveViewTab, seasons, allEpisodes]);

  const displayedEpisodes = useMemo(() => {
    return visibleEpisodes.slice(0, visibleLimit);
  }, [visibleEpisodes, visibleLimit]);

  const totalEpisodesCount = allEpisodes.length;

  const selectedEpisodesList = useMemo(() => {
    return allEpisodes.filter((ep) =>
      selectedKeys.has(episodeKey(ep.season, ep.episode))
    );
  }, [allEpisodes, selectedKeys]);

  const allVisibleSelected = useMemo(() => {
    if (visibleEpisodes.length === 0) return false;
    return visibleEpisodes.every((ep) =>
      selectedKeys.has(episodeKey(ep.season, ep.episode))
    );
  }, [visibleEpisodes, selectedKeys]);

  const resolvedBatchBytes = useMemo(() => {
    let total = 0;
    for (const ep of selectedEpisodesList) {
      const st = epStates[episodeKey(ep.season, ep.episode)];
      if (st?.link?.size && st.link.size > 0) {
        total += st.link.size;
      }
    }
    return total;
  }, [selectedEpisodesList, epStates]);

  const toggleEpisode = useCallback((se: number, ep: number) => {
    const key = episodeKey(se, ep);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleVisibleSeasonSelection = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const ep of visibleEpisodes) {
          next.delete(episodeKey(ep.season, ep.episode));
        }
      } else {
        for (const ep of visibleEpisodes) {
          next.add(episodeKey(ep.season, ep.episode));
        }
      }
      return next;
    });
  };

  const selectCompleteSeries = () => {
    setSelectedKeys(
      new Set(allEpisodes.map((ep) => episodeKey(ep.season, ep.episode)))
    );
  };

  const clearSelection = () => {
    setSelectedKeys(new Set());
    setBatchSummary(null);
  };

  const handlePreflightAnchorDownload = useCallback(
    async (
      key: string,
      url: string,
      filename: string,
      se: number,
      ep: number,
      fallbackRefresh?: () => Promise<string | null>
    ) => {
      setEpStates((prev) => ({
        ...prev,
        [key]: { ...prev[key], status: "downloading", error: undefined },
      }));
      const result = await preflightAndTriggerDownload({
        url,
        filename,
        onRefreshUrl: fallbackRefresh,
      });
      if (!result.ok) {
        setEpStates((prev) => ({
          ...prev,
          [key]: { status: "error", error: result.error },
        }));
      } else {
        setEpStates((prev) => ({
          ...prev,
          [key]: { ...prev[key], status: "done" },
        }));
      }
      return result.ok;
    },
    []
  );

  const resolveSingleEpisode = useCallback(async (
    se: number,
    ep: number,
    signal?: AbortSignal,
    autoDownload = false
  ): Promise<MovieboxLinkItem | null> => {
    const key = episodeKey(se, ep);
    setEpStates((prev) => ({ ...prev, [key]: { status: "resolving" } }));

    const absEp = (seasonOffsetMap[se] ?? 0) + ep;

    const queryOnce = async (forceRefresh: boolean) => {
      const params = new URLSearchParams({
        type: "tv",
        id: String(id),
        title,
        se: String(se),
        ep: String(ep),
      });
      if (absEp > 0) params.set("absEp", String(absEp));
      if (year) params.set("year", year);
      if (forceRefresh) params.set("refresh", "1");

      const res = await fetch(`/api/moviebox?${params.toString()}`, {
        signal,
        cache: forceRefresh ? "no-store" : "default",
      });
      const json = (await res.json().catch(() => null)) as {
        links?: MovieboxLinkItem[];
        durationSeconds?: number | null;
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      return json;
    };

    try {
      let json: {
        links?: MovieboxLinkItem[];
        durationSeconds?: number | null;
      } | null = null;
      try {
        json = await queryOnce(false);
        if (!json?.links || json.links.length === 0) {
          json = await queryOnce(true);
        }
      } catch (firstErr: unknown) {
        if (firstErr instanceof Error && firstErr.name === "AbortError") {
          throw firstErr;
        }
        json = await queryOnce(true);
      }

      const buildDataSaverFallbackLink = (): MovieboxLinkItem => {
        const bestDs = pickDataSaverSourceLink(json?.links ?? []);
        const dsHref = buildDataSaver360Href({
          format: "mp4",
          type: "tv",
          id,
          title,
          year,
          se,
          ep,
          absEp,
          durationSeconds: json?.durationSeconds ?? null,
          u: bestDs?.url,
          c: bestDs?.signCookie || undefined,
          size: bestDs?.size || undefined,
        });
        return {
          ...(bestDs ??
            json?.links?.[0] ?? {
              id: "datasaver-360",
              resolution: 360,
              codec: "H264",
              url: dsHref,
              signCookie: "",
              streamUrl: dsHref,
            }),
          quality: "360p",
          size: bestDs?.size && bestDs.size <= 200 * 1024 * 1024 ? bestDs.size : 0,
          sizeLabel: "<= 200 MB",
          direct: true,
          downloadUrl: dsHref,
        };
      };

      const chosen = selectBatchLinkByPreference(json?.links ?? [], pref);
      const otherDirect = (json?.links ?? []).filter(
        (l) => l.direct && l.id !== chosen?.id
      );
      const candidates: MovieboxLinkItem[] = [];
      if (chosen && chosen.direct) {
        candidates.push(chosen, ...otherDirect);
      } else if (otherDirect.length > 0) {
        candidates.push(...otherDirect);
      }
      if (json?.links && json.links.length > 0) {
        candidates.push(buildDataSaverFallbackLink());
      }

      if (candidates.length === 0) {
        throw new Error("No direct MP4 available");
      }

      let resolvedLink = candidates[0];

      if (autoDownload) {
        let lastProbeError = "Stream unavailable";
        let succeeded = false;

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const cand = candidates[idx];
          const epFilename = buildSafeMediaDownloadFilename({
            title,
            tag: cand.downloadUrl.startsWith("/api/datasaver")
              ? "360p DataSaver"
              : cand.quality,
            ext: "mp4",
            type: "tv",
            se,
            ep,
          });
          const probe = await preflightAndTriggerDownload({
            url: cand.downloadUrl,
            filename: epFilename,
            signal,
            onRefreshUrl:
              idx === 0
                ? async () => {
                    const refreshed = await queryOnce(true).catch(() => null);
                    const freshChosen = selectBatchLinkByPreference(
                      refreshed?.links ?? [],
                      pref
                    );
                    if (freshChosen?.direct && freshChosen.url !== cand.url) {
                      resolvedLink = freshChosen;
                      return freshChosen.downloadUrl;
                    }
                    return null;
                  }
                : undefined,
          });
          if (probe.ok) {
            resolvedLink = cand;
            succeeded = true;
            break;
          }
          if (signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
          }
          lastProbeError = probe.error;
        }

        if (!succeeded) {
          throw new Error(lastProbeError);
        }
      }

      setEpStates((prev) => ({
        ...prev,
        [key]: { status: autoDownload ? "done" : "ready", link: resolvedLink },
      }));
      return resolvedLink;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setEpStates((prev) => ({ ...prev, [key]: { status: "idle" } }));
        return null;
      }
      setEpStates((prev) => ({
        ...prev,
        [key]: {
          status: "error",
          error: err instanceof Error ? err.message : "Unavailable",
        },
      }));
      return null;
    }
  }, [id, pref, seasonOffsetMap, title, year]);

  const handleBatchMp4Download = async () => {
    if (selectedEpisodesList.length === 0 || batchRunning) return;

    const controller = new AbortController();
    abortBatchRef.current = controller;
    setBatchRunning(true);
    setBatchSummary(`Resolving ${selectedEpisodesList.length} episodes...`);

    let completed = 0;
    let failed = 0;
    let totalBytes = 0;
    const queue = [...selectedEpisodesList];
    const resolvedItems: Array<{
      key: string;
      code: string;
      link: MovieboxLinkItem;
    }> = [];

    // Resolve up to 2 episodes concurrently without buffering any video bytes in memory
    const worker = async () => {
      while (queue.length > 0 && !controller.signal.aborted) {
        const nextEp = queue.shift();
        if (!nextEp) break;
        const key = episodeKey(nextEp.season, nextEp.episode);
        const code = formatSeriesEpisodeCode(nextEp.season, nextEp.episode);
        const link = await resolveSingleEpisode(
          nextEp.season,
          nextEp.episode,
          controller.signal
        );
        if (link) {
          completed += 1;
          totalBytes += link.size || 0;
          resolvedItems.push({ key, code, link });
          setBatchSummary(
            `Resolved ${completed}/${selectedEpisodesList.length} (${formatByteSizeLabel(totalBytes)})`
          );
        } else if (!controller.signal.aborted) {
          failed += 1;
        }
      }
    };

    await Promise.all([worker(), worker()]);

    // Sort in natural episode order before dispatching native downloads
    resolvedItems.sort((a, b) => a.code.localeCompare(b.code));

    for (let i = 0; i < resolvedItems.length; i += 1) {
      if (controller.signal.aborted) break;
      const item = resolvedItems[i];
      setEpStates((prev) => ({
        ...prev,
        [item.key]: { status: "downloading", link: item.link },
      }));

      const [sePart, epPart] = item.key.split(":").map(Number);
      const epFilename = buildSafeMediaDownloadFilename({
        title,
        tag: item.link.downloadUrl.startsWith("/api/datasaver")
          ? "360p DataSaver"
          : item.link.quality,
        ext: "mp4",
        type: "tv",
        se: sePart,
        ep: epPart,
      });

      const dlRes = await preflightAndTriggerDownload({
        url: item.link.downloadUrl,
        filename: epFilename,
        signal: controller.signal,
      });

      setEpStates((prev) => ({
        ...prev,
        [item.key]: dlRes.ok
          ? { status: "done", link: item.link }
          : { status: "error", link: item.link, error: dlRes.error },
      }));

      if (i + 1 < resolvedItems.length) {
        await new Promise((r) => setTimeout(r, 850));
      }
    }

    if (controller.signal.aborted) {
      setBatchSummary("Batch download cancelled.");
    } else {
      const sizeStr =
        totalBytes > 0 ? ` · ${formatByteSizeLabel(totalBytes)}` : "";
      setBatchSummary(
        failed > 0
          ? `Started ${completed} MP4 downloads${sizeStr} (${failed} unavailable)`
          : `Started ${completed} MP4 downloads${sizeStr}`
      );
    }

    setBatchRunning(false);
    abortBatchRef.current = null;
  };

  const cancelBatch = () => {
    abortBatchRef.current?.abort();
  };

  const batchZipHref = useMemo(() => {
    if (selectedEpisodesList.length === 0 || selectedEpisodesList.length > 25) {
      return null;
    }
    const epsParam = selectedEpisodesList
      .map((ep) => `${ep.season}:${ep.episode}`)
      .join(",");
    const archiveLabel =
      effectiveViewTab !== "all" && allVisibleSelected && selectedEpisodesList.length === visibleEpisodes.length
        ? `${title} Season ${effectiveViewTab}`
        : `${title} (${selectedEpisodesList.length} Episodes)`;

    const params = new URLSearchParams({
      id: String(id),
      title,
      eps: epsParam,
      pref,
      name: archiveLabel,
    });
    if (year) params.set("year", year);
    return `/api/batch-zip?${params.toString()}`;
  }, [
    selectedEpisodesList,
    effectiveViewTab,
    allVisibleSelected,
    visibleEpisodes.length,
    title,
    id,
    pref,
    year,
  ]);

  const batchZipFilename = useMemo(() => {
    const archiveLabel =
      effectiveViewTab !== "all" && allVisibleSelected && selectedEpisodesList.length === visibleEpisodes.length
        ? `${title} Season ${effectiveViewTab}`
        : `${title} (${selectedEpisodesList.length} Episodes)`;
    return buildSafeMediaDownloadFilename({
      title: archiveLabel,
      ext: "zip",
    });
  }, [effectiveViewTab, allVisibleSelected, selectedEpisodesList.length, visibleEpisodes.length, title]);

  const handleBatchZipClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!batchZipHref) return;
    e.preventDefault();
    if (zipVerifying) return;
    setZipError(null);
    setZipVerifying(true);
    const result = await preflightAndTriggerDownload({
      url: batchZipHref,
      filename: batchZipFilename,
    });
    setZipVerifying(false);
    if (!result.ok) {
      setZipError(result.error);
    }
  };

  return (
    <section
      aria-label="Complete Series Episodes and Batch Downloads"
      className="rounded-xl bg-[#1f1f1f] ring-1 ring-white/10 overflow-hidden"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 border-b border-white/10">
        <div>
          <h2 className="text-lg font-bold text-white">
            Complete Series Episodes
          </h2>
          <p className="text-xs text-white/60 mt-0.5 tabular-nums">
            {loading
              ? "Loading all seasons and episodes..."
              : `${seasons.length} ${seasons.length === 1 ? "Season" : "Seasons"} · ${totalEpisodesCount} Episodes`}
          </p>
        </div>

        {/* Batch Quality Preference */}
        <div
          role="group"
          aria-label="Batch download quality"
          className="inline-flex rounded-lg bg-[#141414] p-1 ring-1 ring-white/10"
        >
          {(
            [
              { key: "smallest", label: "Smallest MP4" },
              { key: "720p", label: "720p MP4" },
              { key: "1080p", label: "1080p MP4" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.key}
              type="button"
              aria-pressed={pref === opt.key}
              onClick={() => setPref(opt.key)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                pref === opt.key
                  ? "bg-[#E50914] text-white"
                  : "text-white/70 hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Season Tabs */}
      {!loading && seasons.length > 0 && (
        <div
          role="tablist"
          aria-label="Series seasons"
          className="flex items-center gap-2 overflow-x-auto px-6 py-3 bg-[#181818] border-b border-white/10"
        >
          {seasons.map((s) => {
            const active = effectiveViewTab === s.seasonNumber;
            return (
              <button
                key={s.seasonNumber}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setViewTab(s.seasonNumber);
                  setVisibleLimit(EPISODE_PAGE_SIZE);
                  onSelectEpisode(s.seasonNumber, s.episodes[0]?.episode ?? 1);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                  active
                    ? "bg-white text-black"
                    : "bg-[#262626] text-white/75 hover:text-white hover:bg-[#333]"
                }`}
              >
                Season {s.seasonNumber} ({s.episodeCount})
              </button>
            );
          })}
          {seasons.length > 1 && (
            <button
              type="button"
              role="tab"
              aria-selected={effectiveViewTab === "all"}
              onClick={() => {
                setViewTab("all");
                setVisibleLimit(EPISODE_PAGE_SIZE);
              }}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                effectiveViewTab === "all"
                  ? "bg-white text-black"
                  : "bg-[#262626] text-white/75 hover:text-white hover:bg-[#333]"
              }`}
            >
              All Seasons ({totalEpisodesCount})
            </button>
          )}
        </div>
      )}

      {/* Batch Action Bar */}
      {!loading && totalEpisodesCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 bg-[#161616] border-b border-white/10">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleVisibleSeasonSelection}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#262626] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#333] whitespace-nowrap shrink-0 transition-colors"
            >
              {allVisibleSelected ? (
                <CheckSquare className="h-3.5 w-3.5 text-[#E50914]" aria-hidden="true" />
              ) : (
                <Square className="h-3.5 w-3.5 text-white/60" aria-hidden="true" />
              )}
              <span>
                {allVisibleSelected
                  ? effectiveViewTab === "all"
                    ? "Deselect All"
                    : `Deselect Season ${effectiveViewTab}`
                  : effectiveViewTab === "all"
                    ? `Select All (${visibleEpisodes.length})`
                    : `Select Season ${effectiveViewTab} (${visibleEpisodes.length})`}
              </span>
            </button>

            {seasons.length > 1 && (
              <button
                type="button"
                onClick={selectCompleteSeries}
                className="rounded-lg bg-[#262626] px-3 py-1.5 text-xs font-semibold text-white/85 hover:bg-[#333] hover:text-white whitespace-nowrap shrink-0 tabular-nums transition-colors"
              >
                Select Complete Series ({totalEpisodesCount})
              </button>
            )}

            {selectedEpisodesList.length > 0 && (
              <button
                type="button"
                onClick={clearSelection}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/60 hover:text-white whitespace-nowrap shrink-0"
              >
                Clear ({selectedEpisodesList.length})
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {resolvedBatchBytes > 0 && (
              <span className="text-xs font-mono tabular-nums text-emerald-400">
                {formatByteSizeLabel(resolvedBatchBytes)}
              </span>
            )}

            {batchRunning ? (
              <button
                type="button"
                onClick={cancelBatch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-4 py-2 text-xs font-bold text-white hover:bg-[#3a3a3a] whitespace-nowrap shrink-0"
              >
                <XCircle className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                <span>Cancel Batch</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={selectedEpisodesList.length === 0}
                onClick={() => void handleBatchMp4Download()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-bold text-white hover:bg-[#c80812] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0 transition-colors"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Download Selected MP4s ({selectedEpisodesList.length})
                </span>
              </button>
            )}

            {batchZipHref ? (
              <a
                href={batchZipHref}
                download={batchZipFilename}
                onClick={(e) => void handleBatchZipClick(e)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap shrink-0 transition-colors"
              >
                {zipVerifying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {zipVerifying
                    ? "Checking .zip..."
                    : `Download .zip (${selectedEpisodesList.length})`}
                </span>
              </a>
            ) : selectedEpisodesList.length > 25 ? (
              <span className="text-[11px] text-white/50">
                .zip supports up to 25 eps at once (use MP4 batch above)
              </span>
            ) : null}
          </div>
        </div>
      )}

      {zipError && (
        <div
          role="alert"
          className="px-6 py-2 bg-amber-500/10 border-b border-white/10 text-xs font-medium text-amber-300"
        >
          {zipError}
        </div>
      )}

      {batchSummary && (
        <div className="px-6 py-2.5 bg-[#1b241d] border-b border-white/10 text-xs font-medium text-emerald-300 tabular-nums">
          {batchSummary}
        </div>
      )}

      {/* Episode List */}
      {loading ? (
        <div className="p-6 space-y-2.5" aria-busy="true">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-12 w-full animate-pulse rounded-lg bg-[#2a2a2a]"
            />
          ))}
        </div>
      ) : error ? (
        <div className="p-6 text-sm text-amber-300">{error}</div>
      ) : visibleEpisodes.length === 0 ? (
        <div className="p-6 text-sm text-white/60">
          No episodes listed for this selection.
        </div>
      ) : (
        <div className="divide-y divide-white/10 max-h-[520px] overflow-y-auto overflow-x-hidden">
          {displayedEpisodes.map((ep) => {
            const key = episodeKey(ep.season, ep.episode);
            const absEp = (seasonOffsetMap[ep.season] ?? 0) + ep.episode;
            return (
              <SeriesEpisodeRow
                key={key}
                ep={ep}
                id={id}
                title={title}
                year={year}
                absEp={absEp}
                checked={selectedKeys.has(key)}
                isInspecting={
                  activeSeason === ep.season && activeEpisode === ep.episode
                }
                state={epStates[key]}
                onToggle={toggleEpisode}
                onSelectEpisode={onSelectEpisode}
                onResolveEpisode={resolveSingleEpisode}
                onPreflightDownload={handlePreflightAnchorDownload}
              />
            );
          })}

          {visibleEpisodes.length > displayedEpisodes.length && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-[#181818]">
              <span className="text-xs text-white/60 tabular-nums">
                Showing {displayedEpisodes.length} of {visibleEpisodes.length}{" "}
                episodes
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimit((prev) => prev + EPISODE_PAGE_SIZE)
                  }
                  className="rounded-lg bg-[#2a2a2a] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#3a3a3a] transition-colors"
                >
                  Show{" "}
                  {Math.min(
                    EPISODE_PAGE_SIZE,
                    visibleEpisodes.length - displayedEpisodes.length
                  )}{" "}
                  More
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(visibleEpisodes.length)}
                  className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white/80 hover:text-white hover:bg-white/20 transition-colors"
                >
                  Show All ({visibleEpisodes.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

interface SeriesEpisodeRowProps {
  ep: SeriesEpisodeInfo;
  id: number | string;
  title: string;
  year?: string;
  absEp: number;
  checked: boolean;
  isInspecting: boolean;
  state?: EpisodeDownloadState;
  onToggle: (se: number, ep: number) => void;
  onSelectEpisode: (se: number, ep: number) => void;
  onResolveEpisode: (
    se: number,
    ep: number,
    signal?: AbortSignal,
    autoDownload?: boolean
  ) => Promise<MovieboxLinkItem | null>;
  onPreflightDownload: (
    key: string,
    url: string,
    filename: string,
    se: number,
    ep: number,
    fallbackRefresh?: () => Promise<string | null>
  ) => Promise<boolean>;
}

const SeriesEpisodeRow = React.memo(function SeriesEpisodeRow({
  ep,
  id,
  title,
  year,
  absEp,
  checked,
  isInspecting,
  state,
  onToggle,
  onSelectEpisode,
  onResolveEpisode,
  onPreflightDownload,
}: SeriesEpisodeRowProps) {
  const code = formatSeriesEpisodeCode(ep.season, ep.episode);
  const key = episodeKey(ep.season, ep.episode);

  const dataSaverEpMp4 = useMemo(
    () =>
      buildDataSaver360Href({
        format: "mp4",
        type: "tv",
        id,
        tid: id,
        title,
        year,
        se: ep.season,
        ep: ep.episode,
        absEp,
        durationSeconds: ep.runtime ? ep.runtime * 60 : null,
      }),
    [id, title, year, ep.season, ep.episode, absEp, ep.runtime]
  );

  const dataSaverEpMkv = useMemo(
    () =>
      buildDataSaver360Href({
        format: "mkv",
        type: "tv",
        id,
        tid: id,
        title,
        year,
        se: ep.season,
        ep: ep.episode,
        absEp,
        durationSeconds: ep.runtime ? ep.runtime * 60 : null,
      }),
    [id, title, year, ep.season, ep.episode, absEp, ep.runtime]
  );

  const dsMp4Filename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title,
        tag: "360p DataSaver",
        ext: "mp4",
        type: "tv",
        se: ep.season,
        ep: ep.episode,
      }),
    [title, ep.season, ep.episode]
  );

  const dsMkvFilename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title,
        tag: "360p DataSaver",
        ext: "mkv",
        type: "tv",
        se: ep.season,
        ep: ep.episode,
      }),
    [title, ep.season, ep.episode]
  );

  const resolvedMp4Filename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title,
        tag: state?.link?.quality || "MP4",
        ext: "mp4",
        type: "tv",
        se: ep.season,
        ep: ep.episode,
      }),
    [title, state?.link?.quality, ep.season, ep.episode]
  );

  const refreshDataSaverHref = useCallback(
    async (format: "mp4" | "mkv"): Promise<string | null> => {
      try {
        const params = new URLSearchParams({
          type: "tv",
          id: String(id),
          title,
          se: String(ep.season),
          ep: String(ep.episode),
          refresh: "1",
        });
        if (absEp > 0) params.set("absEp", String(absEp));
        if (year) params.set("year", year);

        const res = await fetch(`/api/moviebox?${params.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as {
          links?: MovieboxLinkItem[];
          durationSeconds?: number | null;
        } | null;
        if (!res.ok || !json?.links?.length) return null;

        const bestDs = pickDataSaverSourceLink(json.links);
        if (!bestDs) return null;

        return buildDataSaver360Href({
          format,
          type: "tv",
          id,
          tid: id,
          title,
          year,
          se: ep.season,
          ep: ep.episode,
          absEp,
          durationSeconds:
            json.durationSeconds ?? (ep.runtime ? ep.runtime * 60 : null),
          u: bestDs.url,
          c: bestDs.signCookie || undefined,
          size: bestDs.size || undefined,
        });
      } catch {
        return null;
      }
    },
    [id, title, year, ep.season, ep.episode, absEp, ep.runtime]
  );

  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 sm:px-6 py-3.5 min-w-0 overflow-hidden transition-colors ${
        isInspecting ? "bg-[#282828]" : "hover:bg-[#232323]"
      }`}
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(ep.season, ep.episode)}
          aria-label={`Select ${code} ${ep.name}`}
          className="h-4 w-4 rounded border-white/30 bg-[#141414] accent-[#E50914] cursor-pointer shrink-0"
        />

        <button
          type="button"
          onClick={() => onSelectEpisode(ep.season, ep.episode)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded"
        >
          <span className="font-mono text-xs font-bold text-[#E50914] tabular-nums shrink-0 w-14">
            {code}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white">
              {ep.name}
            </p>
            <p className="text-[11px] text-white/50 tabular-nums truncate">
              {ep.airDate ? ep.airDate : `Season ${ep.season}`}
              {state?.link?.sizeLabel
                ? ` · ${state.link.quality} (${state.link.sizeLabel})`
                : ""}
            </p>
          </div>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full sm:shrink-0 pl-7 sm:pl-0">
        <button
          type="button"
          onClick={() => onSelectEpisode(ep.season, ep.episode)}
          aria-label={`Inspect ${code}`}
          className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            isInspecting
              ? "bg-white text-black"
              : "bg-[#2a2a2a] text-white/80 hover:text-white hover:bg-[#3a3a3a]"
          }`}
        >
          <Play className="h-3 w-3 fill-current" aria-hidden="true" />
          <span>{isInspecting ? "Active" : "Select"}</span>
        </button>

        {state?.status === "error" ? (
          <>
            <button
              type="button"
              onClick={() =>
                void onResolveEpisode(ep.season, ep.episode, undefined, true)
              }
              title={state.error}
              className="inline-flex min-h-8 h-auto max-w-full items-center rounded-md bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/25 text-left leading-snug whitespace-normal break-words"
            >
              Retry MP4
            </button>
            <a
              href={dataSaverEpMp4}
              download={dsMp4Filename}
              onClick={(e) => {
                e.preventDefault();
                void onPreflightDownload(
                  key,
                  dataSaverEpMp4,
                  dsMp4Filename,
                  ep.season,
                  ep.episode,
                  () => refreshDataSaverHref("mp4")
                );
              }}
              aria-label={`Download ${code} 360p Data Saver MP4 (<= 200 MB)`}
              title="Data Saver 360p MP4 (<= 200 MB max)"
              className="inline-flex h-8 items-center rounded-md bg-[#262626] px-2.5 text-xs font-semibold text-emerald-300 hover:bg-[#333] whitespace-nowrap shrink-0"
            >
              360p
            </a>
            {state.error && (
              <span
                role="alert"
                className="w-full text-[11px] text-amber-300/90 leading-snug break-words"
              >
                {state.error}
              </span>
            )}
          </>
        ) : state?.link ? (
          <>
            <a
              href={state.link.downloadUrl}
              download={resolvedMp4Filename}
              onClick={(e) => {
                e.preventDefault();
                void onPreflightDownload(
                  key,
                  state.link!.downloadUrl,
                  resolvedMp4Filename,
                  ep.season,
                  ep.episode,
                  async () => {
                    const fresh = await onResolveEpisode(ep.season, ep.episode, undefined, false);
                    return fresh?.downloadUrl ?? null;
                  }
                );
              }}
              aria-label={`Download ${code} ${state.link.quality} MP4 (${state.link.sizeLabel})`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E50914] px-3 text-xs font-bold text-white hover:bg-[#c80812] whitespace-nowrap shrink-0 transition-colors"
            >
              {state.status === "downloading" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {state.status === "downloading"
                  ? "Checking..."
                  : `${state.link.quality} (${state.link.sizeLabel})`}
              </span>
            </a>
            <a
              href={dataSaverEpMkv}
              download={dsMkvFilename}
              onClick={(e) => {
                e.preventDefault();
                void onPreflightDownload(
                  key,
                  dataSaverEpMkv,
                  dsMkvFilename,
                  ep.season,
                  ep.episode,
                  () => refreshDataSaverHref("mkv")
                );
              }}
              aria-label={`Download ${code} 360p Data Saver MKV (<= 200 MB)`}
              className="inline-flex h-8 items-center rounded-md bg-white/10 px-2.5 text-xs font-semibold text-white/85 hover:bg-white/20 whitespace-nowrap shrink-0"
            >
              360p MKV
            </a>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={state?.status === "resolving" || state?.status === "downloading"}
              onClick={() =>
                void onResolveEpisode(ep.season, ep.episode, undefined, true)
              }
              aria-label={`Download ${code} MP4`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/10 px-3 text-xs font-semibold text-white hover:bg-[#E50914] disabled:opacity-60 whitespace-nowrap shrink-0 transition-colors"
            >
              {state?.status === "resolving" || state?.status === "downloading" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>
                    {state.status === "downloading" ? "Checking..." : "Resolving..."}
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>1-Click MP4</span>
                </>
              )}
            </button>
            <a
              href={dataSaverEpMp4}
              download={dsMp4Filename}
              onClick={(e) => {
                e.preventDefault();
                void onPreflightDownload(
                  key,
                  dataSaverEpMp4,
                  dsMp4Filename,
                  ep.season,
                  ep.episode,
                  () => refreshDataSaverHref("mp4")
                );
              }}
              aria-label={`Download ${code} 360p Data Saver MP4 (<= 200 MB)`}
              title="Data Saver 360p MP4 (<= 200 MB max)"
              className="inline-flex h-8 items-center rounded-md bg-[#262626] px-2.5 text-xs font-semibold text-emerald-300 hover:bg-[#333] whitespace-nowrap shrink-0"
            >
              360p
            </a>
          </>
        )}
      </div>
    </div>
  );
});
