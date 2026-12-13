"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Loader2, Play, RotateCw, Wrench, X } from "lucide-react";
import type { MovieboxLinkItem, MovieboxResolvePayload } from "@/lib/moviebox";
import type { SubtitleTrackItem } from "@/lib/subtitles";
import {
  buildDataSaver360Href,
  buildSafeMediaDownloadFilename,
  estimateDataSaver360Label,
  pickDataSaverSourceLink,
  STRICT_DATA_SAVER_MAX_BYTES,
} from "@/lib/series-utils";
import {
  preflightAndTriggerDownload,
  recordOfflineDownload,
} from "@/lib/client-download";

interface MovieboxMp4SectionProps {
  type: "movie" | "tv";
  id: number | string;
  title: string;
  year?: string;
  season: number;
  episode: number;
  absEp?: number;
  selectedLinkId: string | null;
  onSelectLink: (link: MovieboxLinkItem) => void;
  onLinksChange: (links: MovieboxLinkItem[]) => void;
  onDurationChange?: (durationSeconds: number | null) => void;
  onSubjectIdChange?: (subjectId: string | null) => void;
  onTitleChange?: (title: string) => void;
}

function isPlaceholderUiTitle(val: string | null | undefined): boolean {
  const clean = (val || "").trim();
  if (!clean) return true;
  return /^(Title #|IMDb |movie |tv |MovieBox(?: Release)?$)/i.test(clean);
}

interface MuxState {
  status: "idle" | "muxing" | "done" | "error";
  progress: number;
  url: string | null;
  error: string | null;
}

export function MovieboxMp4Section({
  type,
  id,
  title,
  year,
  season,
  episode,
  absEp,
  selectedLinkId,
  onSelectLink,
  onLinksChange,
  onDurationChange,
  onSubjectIdChange,
  onTitleChange,
}: MovieboxMp4SectionProps) {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [links, setLinks] = useState<MovieboxLinkItem[]>([]);
  const [subtitles, setSubtitles] = useState<SubtitleTrackItem[]>([]);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const [sortOrder, setSortOrder] = useState<"smallest" | "highest">("smallest");
  const [allow4k, setAllow4k] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [activeStream, setActiveStream] = useState<MovieboxLinkItem | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [dataSaverError, setDataSaverError] = useState<string | null>(null);
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);
  const [dataSaverProgress, setDataSaverProgress] = useState<number | null>(null);
  const [muxStates, setMuxStates] = useState<Record<string, MuxState>>({});

  const titleRef = useRef(title);
  titleRef.current = title;
  const onLinksChangeRef = useRef(onLinksChange);
  onLinksChangeRef.current = onLinksChange;
  const onDurationChangeRef = useRef(onDurationChange);
  onDurationChangeRef.current = onDurationChange;
  const onSubjectIdChangeRef = useRef(onSubjectIdChange);
  onSubjectIdChangeRef.current = onSubjectIdChange;
  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const selectionKey = `${type}:${id}:${season}:${episode}`;
  const activeSelectionKeyRef = useRef(selectionKey);
  activeSelectionKeyRef.current = selectionKey;

  useEffect(() => {
    setActiveStream(null);
    setMuxStates({});
    setRowErrors({});
    setDataSaverError(null);
  }, [selectionKey]);

  const fetchMovieboxLinksList = useCallback(
    async (forceRefresh: boolean, signal?: AbortSignal) => {
      const currentTitle = titleRef.current;
      const params = new URLSearchParams({
        type,
        id: String(id),
      });
      if (currentTitle) params.set("title", currentTitle);
      if (year) params.set("year", year);
      if (type === "tv") {
        params.set("se", String(season));
        params.set("ep", String(episode));
        if (absEp && absEp > 0) {
          params.set("absEp", String(absEp));
        }
      }
      if (allow4k) {
        params.set("allow4k", "1");
      }
      if (forceRefresh) {
        params.set("refresh", "1");
      }

      const res = await fetch(`/api/moviebox?${params.toString()}`, {
        signal,
        cache: forceRefresh ? "no-store" : "default",
      });
      const json = (await res.json().catch(() => null)) as
        | (MovieboxResolvePayload & { error?: string })
        | null;
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      return json;
    },
    [type, id, year, season, episode, absEp, allow4k]
  );

  const loadLinks = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setErrorMsg(null);
      setRowErrors({});
      setDataSaverError(null);

      try {
        const json = await fetchMovieboxLinksList(refreshToken > 0, signal);
        if (signal?.aborted) return;
        const list = json?.links ?? [];
        const dur =
          typeof json?.durationSeconds === "number" && json.durationSeconds > 0
            ? json.durationSeconds
            : null;
        const resolvedSubId = json?.subjectId ?? null;
        if (json?.title && !isPlaceholderUiTitle(json.title)) {
          onTitleChangeRef.current?.(json.title);
        }
        setSubjectId(resolvedSubId);
        onSubjectIdChangeRef.current?.(resolvedSubId);
        setDurationSeconds(dur);
        onDurationChangeRef.current?.(dur);
        setLinks(list);
        setSubtitles(json?.subtitles ?? []);
        onLinksChangeRef.current(list);
        setLoading(false);
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        setLinks([]);
        setSubtitles([]);
        setSubjectId(null);
        onSubjectIdChangeRef.current?.(null);
        setDurationSeconds(null);
        onDurationChangeRef.current?.(null);
        onLinksChangeRef.current([]);
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to resolve MovieBox streams"
        );
        setLoading(false);
      }
    },
    [fetchMovieboxLinksList, refreshToken]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLinks(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadLinks]);

  const orderedLinks = useMemo(() => {
    const copy = [...links];
    if (sortOrder === "highest") {
      return copy.sort((a, b) => {
        if (a.direct !== b.direct) return a.direct ? -1 : 1;
        return b.resolution - a.resolution;
      });
    }
    return copy;
  }, [links, sortOrder]);

  const smallestDirectId = useMemo(() => {
    const direct = links.filter((l) => l.direct);
    if (direct.length === 0) return null;
    return direct.reduce((best, cur) => {
      if (cur.size > 0 && best.size > 0) {
        return cur.size < best.size ? cur : best;
      }
      return cur.resolution < best.resolution ? cur : best;
    }).id;
  }, [links]);

  const direct360Under200Size = useMemo(() => {
    const match = links.find(
      (l) =>
        l.resolution > 0 &&
        l.resolution <= 360 &&
        l.size > 0 &&
        l.size <= STRICT_DATA_SAVER_MAX_BYTES
    );
    return match?.size ?? null;
  }, [links]);

  const dataSaverLabel = useMemo(() => {
    return estimateDataSaver360Label(durationSeconds, direct360Under200Size);
  }, [durationSeconds, direct360Under200Size]);

  const bestDataSaverSource = useMemo(() => {
    return pickDataSaverSourceLink(links);
  }, [links]);

  const dataSaverMp4Filename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title,
        tag: "360p DataSaver",
        ext: "mp4",
        type,
        se: season,
        ep: episode,
      }),
    [title, type, season, episode]
  );

  const dataSaverMkvFilename = useMemo(
    () =>
      buildSafeMediaDownloadFilename({
        title,
        tag: "360p DataSaver",
        ext: "mkv",
        type,
        se: season,
        ep: episode,
      }),
    [title, type, season, episode]
  );

  const dataSaverMp4Href = useMemo(() => {
    return buildDataSaver360Href({
      format: "mp4",
      type,
      id: subjectId || id,
      tid: id,
      title,
      year,
      se: season,
      ep: episode,
      absEp,
      durationSeconds,
      u: bestDataSaverSource?.url,
      c: bestDataSaverSource?.signCookie || undefined,
      size: bestDataSaverSource?.size || undefined,
    });
  }, [
    type,
    subjectId,
    id,
    title,
    year,
    season,
    episode,
    absEp,
    durationSeconds,
    bestDataSaverSource,
  ]);

  const dataSaverMkvHref = useMemo(() => {
    return buildDataSaver360Href({
      format: "mkv",
      type,
      id: subjectId || id,
      tid: id,
      title,
      year,
      se: season,
      ep: episode,
      absEp,
      durationSeconds,
      u: bestDataSaverSource?.url,
      c: bestDataSaverSource?.signCookie || undefined,
      size: bestDataSaverSource?.size || undefined,
    });
  }, [
    type,
    subjectId,
    id,
    title,
    year,
    season,
    episode,
    absEp,
    durationSeconds,
    bestDataSaverSource,
  ]);

  const refreshAndBuildHref = useCallback(
    async (
      matcher: (
        freshLinks: MovieboxLinkItem[],
        freshSubjectId: string | null,
        freshDuration: number | null
      ) => string | null
    ): Promise<string | null> => {
      try {
        const json = await fetchMovieboxLinksList(true);
        if (!json) return null;
        const freshLinks = json.links ?? [];
        const freshSubId = json.subjectId ?? null;
        const freshDur =
          typeof json.durationSeconds === "number" && json.durationSeconds > 0
            ? json.durationSeconds
            : null;
        if (json.title && !isPlaceholderUiTitle(json.title)) {
          onTitleChange?.(json.title);
        }
        if (freshLinks.length > 0) {
          setLinks(freshLinks);
          onLinksChange(freshLinks);
          setSubjectId(freshSubId);
          onSubjectIdChange?.(freshSubId);
          setDurationSeconds(freshDur);
          onDurationChange?.(freshDur);
        }
        return matcher(freshLinks, freshSubId, freshDur);
      } catch {
        return null;
      }
    },
    [fetchMovieboxLinksList, onDurationChange, onLinksChange, onSubjectIdChange, onTitleChange]
  );

  const handleDataSaverClick = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    format: "mp4" | "mkv"
  ) => {
    e.preventDefault();
    const key = format === "mp4" ? "ds-mp4" : "ds-mkv";
    if (verifyingKey === key) return;
    setDataSaverError(null);
    setVerifyingKey(key);
    setDataSaverProgress(null);

    const href = format === "mp4" ? dataSaverMp4Href : dataSaverMkvHref;
    const filename =
      format === "mp4" ? dataSaverMp4Filename : dataSaverMkvFilename;

    const result = await preflightAndTriggerDownload({
      url: href,
      filename,
      onRefreshUrl: async () => {
        return refreshAndBuildHref((freshLinks, freshSubId, freshDur) => {
          const freshSrc = pickDataSaverSourceLink(freshLinks);
          return buildDataSaver360Href({
            format,
            type,
            id: freshSubId || id,
            tid: id,
            title,
            year,
            se: season,
            ep: episode,
            absEp,
            durationSeconds: freshDur ?? durationSeconds,
            u: freshSrc?.url,
            c: freshSrc?.signCookie || undefined,
            size: freshSrc?.size || undefined,
          });
        });
      },
    });

    setVerifyingKey(null);
    setDataSaverProgress(null);
    if (!result.ok) {
      setDataSaverError(result.error);
    } else {
      recordOfflineDownload({
        title,
        type,
        season: type === "tv" ? season : undefined,
        episode: type === "tv" ? episode : undefined,
        resolution: "360p",
        format,
        fileSizeLabel: bestDataSaverSource?.sizeLabel || "360p DataSaver",
        downloadUrl: result.finalUrl,
      });
    }
  };

  const handleRowDownloadClick = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    link: MovieboxLinkItem,
    ext: "mp4" | "mkv",
    href: string,
    filename: string,
    key: string
  ) => {
    e.preventDefault();
    if (verifyingKey === key) return;
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[link.id];
      return next;
    });
    setVerifyingKey(key);

    const result = await preflightAndTriggerDownload({
      url: href,
      filename,
      onRefreshUrl: () =>
        refreshAndBuildHref((freshLinks) => {
          const match =
            freshLinks.find(
              (l) => l.direct && l.resolution === link.resolution
            ) || freshLinks.find((l) => l.direct);
          if (!match) return null;
          return ext === "mkv"
            ? `${match.downloadUrl}${match.downloadUrl.includes("?") ? "&" : "?"}format=mkv`
            : match.downloadUrl;
        }),
    });

    setVerifyingKey(null);
    if (!result.ok) {
      setRowErrors((prev) => ({ ...prev, [link.id]: result.error }));
    } else {
      recordOfflineDownload({
        title,
        type,
        season: type === "tv" ? season : undefined,
        episode: type === "tv" ? episode : undefined,
        resolution: link.quality,
        format: ext,
        fileSizeLabel: link.sizeLabel || "HD",
        downloadUrl: result.finalUrl,
      });
    }
  };

  const handleMuxDownloadClick = async (
    e: React.MouseEvent<HTMLAnchorElement>,
    link: MovieboxLinkItem,
    href: string,
    filename: string
  ) => {
    e.preventDefault();
    const key = `mux-${link.id}`;
    if (verifyingKey === key) return;
    setVerifyingKey(key);
    const result = await preflightAndTriggerDownload({
      url: href,
      filename,
    });
    setVerifyingKey(null);
    if (!result.ok) {
      setMuxStates((prev) => ({
        ...prev,
        [link.id]: {
          status: "error",
          progress: 0,
          url: null,
          error: result.error,
        },
      }));
    }
  };

  const handlePrepareMux = async (link: MovieboxLinkItem) => {
    const startedSelectionKey = selectionKey;
    const pollDeadline = Date.now() + 10 * 60 * 1000;
    const isStale = () =>
      !mountedRef.current || activeSelectionKeyRef.current !== startedSelectionKey;

    setMuxStates((prev) => ({
      ...prev,
      [link.id]: { status: "muxing", progress: 15, url: null, error: null },
    }));

    try {
      const res = await fetch("/api/mux", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: subjectId || String(id),
          se: type === "tv" ? season : 0,
          ep: type === "tv" ? episode : 0,
          url: link.url,
          signCookie: link.signCookie,
          title,
          quality: link.quality,
          allow4k,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        jobId?: string;
        state?: string;
        url?: string;
        error?: string;
      } | null;

      if (isStale()) return;

      if (!res.ok || (!json?.jobId && !json?.url)) {
        throw new Error(json?.error || `Prepare failed (${res.status})`);
      }

      if (json.state === "done" && json.url) {
        setMuxStates((prev) => ({
          ...prev,
          [link.id]: {
            status: "done",
            progress: 100,
            url: json.url!,
            error: null,
          },
        }));
        return;
      }

      const jobId = json.jobId!;
      const poll = async () => {
        if (isStale()) return;
        if (Date.now() > pollDeadline) {
          setMuxStates((prev) => ({
            ...prev,
            [link.id]: {
              status: "error",
              progress: 0,
              url: null,
              error: "Prepare timed out",
            },
          }));
          return;
        }
        try {
          const pRes = await fetch(`/api/mux/${jobId}`);
          if (isStale()) return;
          const pJson = (await pRes.json().catch(() => null)) as {
            state?: string;
            progress?: number;
            url?: string | null;
            error?: string | null;
          } | null;
          if (isStale()) return;
          if (!pRes.ok || !pJson) {
            throw new Error("Prepare status check failed");
          }
          if (pJson.state === "done" && pJson.url) {
            setMuxStates((prev) => ({
              ...prev,
              [link.id]: {
                status: "done",
                progress: 100,
                url: pJson.url!,
                error: null,
              },
            }));
            return;
          }
          if (pJson.state === "error" || pJson.state === "unsupported") {
            throw new Error(pJson.error || "Prepare failed");
          }
          setMuxStates((prev) => ({
            ...prev,
            [link.id]: {
              status: "muxing",
              progress: pJson.progress ?? 35,
              url: null,
              error: null,
            },
          }));
          if (!isStale()) {
            setTimeout(() => void poll(), 2000);
          }
        } catch (err: unknown) {
          if (isStale()) return;
          setMuxStates((prev) => ({
            ...prev,
            [link.id]: {
              status: "error",
              progress: 0,
              url: null,
              error: err instanceof Error ? err.message : "Prepare failed",
            },
          }));
        }
      };

      if (!isStale()) {
        setTimeout(() => void poll(), 2000);
      }
    } catch (err: unknown) {
      if (isStale()) return;
      setMuxStates((prev) => ({
        ...prev,
        [link.id]: {
          status: "error",
          progress: 0,
          url: null,
          error: err instanceof Error ? err.message : "Prepare unavailable",
        },
      }));
    }
  };

  return (
    <section
      aria-label="MovieBox One-Click MP4 Downloads"
      className="rounded-xl bg-[#1f1f1f] p-4 sm:p-6 ring-1 ring-white/10 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            One-Click Video Downloads
          </h2>
          <p className="text-xs text-white/60 mt-0.5">
            Sorted smallest file size first (H.264 MP4 up to 1080p) · Chunked streaming without buffering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="File size sort order"
            className="inline-flex rounded-lg bg-[#2a2a2a] p-1 ring-1 ring-white/10"
          >
            <button
              type="button"
              aria-pressed={sortOrder === "smallest"}
              onClick={() => setSortOrder("smallest")}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                sortOrder === "smallest"
                  ? "bg-[#E50914] text-white"
                  : "text-white/70 hover:text-white"
              }`}
            >
              Smallest First
            </button>
            <button
              type="button"
              aria-pressed={sortOrder === "highest"}
              onClick={() => setSortOrder("highest")}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                sortOrder === "highest"
                  ? "bg-[#E50914] text-white"
                  : "text-white/70 hover:text-white"
              }`}
            >
              HD First
            </button>
          </div>

          <button
            type="button"
            aria-pressed={allow4k}
            onClick={() => setAllow4k((v) => !v)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 whitespace-nowrap shrink-0 transition-colors ${
              allow4k
                ? "bg-amber-500/20 text-amber-300 ring-amber-500/40"
                : "bg-[#2a2a2a] text-white/70 ring-white/10 hover:text-white"
            }`}
          >
            {allow4k ? "4K Enabled" : "1080p Cap"}
          </button>

          <button
            type="button"
            onClick={() => setRefreshToken((c) => c + 1)}
            aria-label="Refresh MovieBox streams"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#2a2a2a] text-white/80 hover:bg-[#3a3a3a] hover:text-white transition-colors"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Data Saver 360p (<= 200 MB Max) MP4 & MKV Row */}
      <div
        data-testid="datasaver-360p-card"
        className="rounded-xl bg-[#161e19] p-4 ring-1 ring-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 font-mono text-xs font-bold text-emerald-300">
            360p
          </div>
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-sm text-white">
              360p Data Saver · MP4 & MKV
            </p>
            <p className="text-xs text-emerald-300/90 font-mono tabular-nums">
              {verifyingKey === "ds-mp4" || verifyingKey === "ds-mkv"
                ? "Compressing on-the-fly <= 200 MB directly to your browser download"
                : dataSaverLabel}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!loading && (Boolean(errorMsg) || (links.length === 0 && isPlaceholderUiTitle(title))) ? (
            <span className="text-xs text-white/50">
              Unavailable for this selection
            </span>
          ) : (
            <>
              <a
                href={dataSaverMp4Href}
                download={dataSaverMp4Filename}
                onClick={(e) => void handleDataSaverClick(e, "mp4")}
                aria-label="Download 360p Data Saver MP4 (<= 200 MB)"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E50914] px-3.5 text-xs font-bold text-white hover:bg-[#c80812] whitespace-nowrap shrink-0 transition-colors"
              >
                {verifyingKey === "ds-mp4" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {verifyingKey === "ds-mp4"
                    ? "Starting..."
                    : "360p .MP4"}
                </span>
              </a>
              <a
                href={dataSaverMkvHref}
                download={dataSaverMkvFilename}
                onClick={(e) => void handleDataSaverClick(e, "mkv")}
                aria-label="Download 360p Data Saver MKV (<= 200 MB)"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-3.5 text-xs font-bold text-white hover:bg-[#3a3a3a] ring-1 ring-white/15 whitespace-nowrap shrink-0 transition-colors"
              >
                {verifyingKey === "ds-mkv" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {verifyingKey === "ds-mkv"
                    ? "Starting..."
                    : "360p .MKV"}
                </span>
              </a>
            </>
          )}
        </div>
      </div>

      {dataSaverError && (
        <div
          role="alert"
          className="rounded-lg bg-amber-500/10 px-3.5 py-2 text-xs text-amber-300 ring-1 ring-amber-500/30 flex items-center justify-between gap-3"
        >
          <span>{dataSaverError}</span>
          <button
            type="button"
            onClick={() => {
              setDataSaverError(null);
              setRefreshToken((c) => c + 1);
            }}
            className="rounded bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30 shrink-0"
          >
            Refresh Links
          </button>
        </div>
      )}

      {activeStream && (
        <div className="rounded-xl bg-black p-3 ring-1 ring-white/15 space-y-2">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-white/85">
              Inline Stream · {title} ({activeStream.quality})
            </span>
            <button
              type="button"
              onClick={() => setActiveStream(null)}
              aria-label="Close inline video player"
              className="rounded-md p-1 text-white/70 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <video
            key={activeStream.streamUrl}
            src={activeStream.streamUrl}
            crossOrigin="anonymous"
            controls
            autoPlay
            playsInline
            className="w-full max-h-[420px] rounded-lg bg-black"
          >
            {subtitles.map((sub, idx) => (
              <track
                key={sub.id}
                kind="subtitles"
                src={sub.vttUrl}
                srcLang={sub.lang}
                label={sub.label}
                default={idx === 0}
              />
            ))}
          </video>
        </div>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 w-full animate-pulse rounded-xl bg-[#2a2a2a]"
            />
          ))}
        </div>
      ) : errorMsg ? (
        <div className="py-8 text-center space-y-3">
          <p className="text-sm text-amber-300">{errorMsg}</p>
          <button
            type="button"
            onClick={() => setRefreshToken((c) => c + 1)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#2a2a2a] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3a3a3a] transition-colors"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : orderedLinks.length === 0 ? (
        <div className="py-6 text-center text-sm text-white/60">
          No direct MovieBox streams found for this selection.
        </div>
      ) : (
        <div className="space-y-3">
          {orderedLinks.map((link) => {
            const isSelected = selectedLinkId === link.id;
            const isSmallest = link.id === smallestDirectId;
            const rowErr = rowErrors[link.id];
            const mux = muxStates[link.id];
            const mkvHref = `${link.downloadUrl}${link.downloadUrl.includes("?") ? "&" : "?"}format=mkv`;
            const rowMp4Filename = buildSafeMediaDownloadFilename({
              title,
              tag: link.quality,
              ext: "mp4",
              type,
              se: season,
              ep: episode,
            });
            const rowMkvFilename = buildSafeMediaDownloadFilename({
              title,
              tag: link.quality,
              ext: "mkv",
              type,
              se: season,
              ep: episode,
            });
            const mp4Key = `row-mp4-${link.id}`;
            const mkvKey = `row-mkv-${link.id}`;
            const muxKey = `mux-${link.id}`;

            return (
              <div
                key={link.id}
                className={`rounded-xl p-4 transition-all ring-1 space-y-2 ${
                  isSelected
                    ? "bg-[#2a2a2a] ring-[#E50914] shadow-lg shadow-red-950/20"
                    : "bg-[#181818] ring-white/10 hover:bg-[#222]"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectLink(link)}
                    className="flex flex-1 items-center gap-3 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-lg"
                  >
                    <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg bg-white/5 font-mono text-xs font-bold text-white tabular-nums">
                      {link.quality}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold text-sm text-white">
                        {link.quality} {link.direct ? "MP4" : "Stream"}
                        <span className="text-white/50 font-normal">
                          {" "}· {link.codec}
                          {isSmallest ? " · Smallest File" : ""}
                        </span>
                      </p>
                      <p className="text-xs text-white/65 font-mono tabular-nums">
                        File size:{" "}
                        <span className="text-white font-semibold">
                          {link.sizeLabel}
                        </span>
                      </p>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveStream(link)}
                      aria-label={`Play ${link.quality} inline`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-3 text-xs font-semibold text-white hover:bg-[#3a3a3a] whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Play</span>
                    </button>

                    {rowErr ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-amber-300 max-w-[220px]">
                          {rowErr}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setRowErrors((prev) => {
                              const next = { ...prev };
                              delete next[link.id];
                              return next;
                            });
                            setRefreshToken((c) => c + 1);
                          }}
                          className="inline-flex h-8 items-center rounded-md bg-amber-500/20 px-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
                        >
                          Retry
                        </button>
                      </div>
                    ) : link.direct ? (
                      <>
                        <a
                          href={link.downloadUrl}
                          download={rowMp4Filename}
                          onClick={(e) =>
                            void handleRowDownloadClick(
                              e,
                              link,
                              "mp4",
                              link.downloadUrl,
                              rowMp4Filename,
                              mp4Key
                            )
                          }
                          aria-label={`Download ${link.quality} MP4 (${link.sizeLabel})`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E50914] px-3.5 text-xs font-bold text-white hover:bg-[#c80812] whitespace-nowrap shrink-0 transition-colors"
                        >
                          {verifyingKey === mp4Key ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>
                            {verifyingKey === mp4Key ? "Checking..." : "Download MP4"}
                          </span>
                        </a>
                        <a
                          href={mkvHref}
                          download={rowMkvFilename}
                          onClick={(e) =>
                            void handleRowDownloadClick(
                              e,
                              link,
                              "mkv",
                              mkvHref,
                              rowMkvFilename,
                              mkvKey
                            )
                          }
                          aria-label={`Download ${link.quality} MKV (${link.sizeLabel})`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <span>{verifyingKey === mkvKey ? "..." : "MKV"}</span>
                        </a>
                      </>
                    ) : mux?.status === "done" && mux.url ? (
                      <a
                        href={mux.url}
                        download={rowMp4Filename}
                        onClick={(e) =>
                          void handleMuxDownloadClick(
                            e,
                            link,
                            mux.url!,
                            rowMp4Filename
                          )
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0 transition-colors"
                      >
                        {verifyingKey === muxKey ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {verifyingKey === muxKey ? "Checking..." : "Save Prepared MP4"}
                        </span>
                      </a>
                    ) : mux?.status === "muxing" ? (
                      <span className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-3 text-xs font-semibold text-white/80 whitespace-nowrap shrink-0">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Preparing {mux.progress}%</span>
                      </span>
                    ) : mux?.status === "error" ? (
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-amber-300">{mux.error}</span>
                        <button
                          type="button"
                          onClick={() => void handlePrepareMux(link)}
                          className="inline-flex h-8 items-center rounded-md bg-amber-500/20 px-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
                        >
                          Retry
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handlePrepareMux(link)}
                        aria-label={`Prepare ${link.quality} MP4`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-bold text-black hover:bg-white/90 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Prepare</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
