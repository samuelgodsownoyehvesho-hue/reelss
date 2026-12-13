"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Maximize, Minimize, RotateCw, SkipForward } from "lucide-react";
import { getOrCreateDeviceId } from "@/lib/device";
import { formatRuntime, formatTimecode } from "@/lib/format";
import type { MovieboxLinkItem } from "@/lib/moviebox";
import type { SubtitleTrackItem } from "@/lib/subtitles";
import type { NormalizedEpisode, NormalizedTitle } from "@/lib/seed-catalog";
import { ServerTabs, type PublicHostSource } from "./server-tabs";

interface PlayerProps {
  title: NormalizedTitle;
  watchId?: string | number;
  directStreams?: MovieboxLinkItem[];
  directSubtitles?: SubtitleTrackItem[];
  season?: number;
  episode?: number;
  episodes?: NormalizedEpisode[];
  initialSeconds?: number;
}

const WATCHDOG_TIMEOUT_MS = 12_000;
const PROGRESS_INTERVAL_MS = 15_000;

export function Player({
  title,
  watchId,
  directStreams,
  directSubtitles,
  season = 1,
  episode = 1,
  episodes = [],
  initialSeconds = 0,
}: PlayerProps) {
  const router = useRouter();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const effectiveWatchId = watchId ?? title.id;
  const hasDirectStreams = Boolean(directStreams && directStreams.length > 0);
  const [activeDirectIdx, setActiveDirectIdx] = useState(0);
  const [subtitles, setSubtitles] = useState<SubtitleTrackItem[]>(
    directSubtitles ?? []
  );

  const [sources, setSources] = useState<PublicHostSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(!hasDirectStreams);
  const [activeIndex, setActiveIndex] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const [reportedHostIds, setReportedHostIds] = useState<Set<number>>(
    () => new Set()
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPlayingState, setIsPlayingState] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(initialSeconds);
  const navigatedEpisodeRef = useRef<string | null>(null);

  // Native Android app (APK): open direct streams in the native VLC player
  useEffect(() => {
    const cap = (
      window as unknown as {
        Capacitor?: {
          Plugins?: {
            VlcPlayer?: {
              play: (opts: { url: string; title: string }) => Promise<unknown>;
            };
          };
        };
      }
    ).Capacitor;
    const vlc = cap?.Plugins?.VlcPlayer;
    const stream = directStreams?.[activeDirectIdx]?.streamUrl;
    if (!vlc || !stream) return;
    try {
      void vlc.play({
        url: new URL(stream, window.location.href).toString(),
        title: title.title ?? "",
      });
    } catch {
      // Not running inside the native app
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directStreams, activeDirectIdx]);

  useEffect(() => {
    setElapsedSeconds(initialSeconds);
    setActiveDirectIdx(0);
    setSubtitles(directSubtitles ?? []);
    setActiveIndex(0);
    setIframeLoaded(false);
    setAllFailed(false);
    navigatedEpisodeRef.current = null;
  }, [effectiveWatchId, season, episode, initialSeconds, hasDirectStreams, directSubtitles]);

  useEffect(() => {
    if (!hasDirectStreams || (directSubtitles && directSubtitles.length > 0)) {
      return;
    }
    const controller = new AbortController();
    const sp = new URLSearchParams({
      type: title.type,
      title: title.title,
    });
    if (title.id > 0) sp.set("id", String(title.id));
    if (title.imdbId) sp.set("imdbId", title.imdbId);
    if (title.year) sp.set("year", title.year);
    if (title.type === "tv") {
      sp.set("se", String(season));
      sp.set("ep", String(episode));
    }
    fetch(`/api/subtitles?${sp.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { subtitles?: SubtitleTrackItem[] } | null) => {
        if (data?.subtitles?.length) {
          setSubtitles(data.subtitles);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [
    hasDirectStreams,
    directSubtitles,
    title.type,
    title.id,
    title.imdbId,
    title.title,
    title.year,
    season,
    episode,
  ]);

  const estimatedDurationSeconds = Math.max(
    600,
    (title.runtime ?? (title.type === "tv" ? 45 : 110)) * 60
  );

  const fetchSources = useCallback(async () => {
    if (hasDirectStreams || title.id <= 0) {
      setLoadingSources(false);
      setAllFailed(!hasDirectStreams);
      return;
    }
    setLoadingSources(true);
    setAllFailed(false);
    setIframeLoaded(false);
    setActiveIndex(0);
    try {
      const res = await fetch("/api/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: title.type,
          id: title.id,
          imdbId: title.imdbId,
          season: title.type === "tv" ? season : undefined,
          episode: title.type === "tv" ? episode : undefined,
        }),
      });
      if (!res.ok) throw new Error("Resolve failed");
      const data = (await res.json()) as { sources?: PublicHostSource[] };
      const list = data.sources ?? [];
      setSources(list);
      if (list.length === 0) {
        setAllFailed(true);
      }
    } catch {
      setSources([]);
      setAllFailed(true);
    } finally {
      setLoadingSources(false);
    }
  }, [hasDirectStreams, title.id, title.imdbId, title.type, season, episode]);

  useEffect(() => {
    void fetchSources();
  }, [fetchSources]);

  const advanceSource = useCallback(() => {
    setIframeLoaded(false);
    setActiveIndex((prev) => {
      if (prev + 1 < sources.length) {
        return prev + 1;
      }
      setAllFailed(true);
      return prev;
    });
  }, [sources.length]);

  // 12-second silent watchdog per source if iframe never emits load
  useEffect(() => {
    if (hasDirectStreams || loadingSources || sources.length === 0 || iframeLoaded || allFailed) {
      return;
    }
    const timer = setTimeout(() => {
      advanceSource();
    }, WATCHDOG_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [activeIndex, allFailed, advanceSource, hasDirectStreams, iframeLoaded, loadingSources, sources.length]);

  // Persist progress every 15 seconds + check 92% TV autoplay next episode
  const saveProgress = useCallback(
    async (secs: number) => {
      if (title.id <= 0 || !Number.isSafeInteger(title.id)) return;
      const deviceId = getOrCreateDeviceId();
      if (!deviceId) return;
      try {
        await fetch("/api/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deviceId,
            tmdbId: title.id,
            type: title.type,
            season: title.type === "tv" ? season : 0,
            episode: title.type === "tv" ? episode : 0,
            seconds: Math.max(0, Math.round(secs)),
            duration: estimatedDurationSeconds,
            titleMeta: {
              title: title.title,
              year: title.year,
              runtime: title.runtime ?? null,
              rating: title.rating,
              overview: title.overview,
              backdrop: title.backdrop,
              poster: title.poster,
              imdbId: title.imdbId,
            },
          }),
        });
      } catch {
        // Silent background persistence
      }
    },
    [
      episode,
      estimatedDurationSeconds,
      season,
      title.backdrop,
      title.id,
      title.imdbId,
      title.overview,
      title.poster,
      title.rating,
      title.runtime,
      title.title,
      title.type,
      title.year,
    ]
  );

  const elapsedRef = useRef(elapsedSeconds);
  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  useEffect(() => {
    const tick = setInterval(() => {
      setElapsedSeconds((prev) => (isPlayingState ? prev + 1 : prev));
    }, 1000);
    return () => clearInterval(tick);
  }, [isPlayingState]);

  useEffect(() => {
    // Save an initial heartbeat shortly after mount so Continue Watching works immediately
    const bootTimer = setTimeout(() => {
      void saveProgress(Math.max(15, elapsedRef.current));
    }, 1200);

    const interval = setInterval(() => {
      void saveProgress(elapsedRef.current);
    }, PROGRESS_INTERVAL_MS);

    return () => {
      clearTimeout(bootTimer);
      clearInterval(interval);
    };
  }, [saveProgress]);

  // Autoplay next episode when TV progress reaches 92%
  const nextEpisode =
    title.type === "tv"
      ? episodes.find((ep) => ep.episodeNumber === episode + 1)
      : undefined;

  useEffect(() => {
    const epKey = `${effectiveWatchId}:${season}:${episode}`;
    if (
      title.type === "tv" &&
      nextEpisode &&
      estimatedDurationSeconds > 0 &&
      elapsedSeconds / estimatedDurationSeconds >= 0.92 &&
      navigatedEpisodeRef.current !== epKey
    ) {
      navigatedEpisodeRef.current = epKey;
      router.push(
        `/watch/tv/${effectiveWatchId}?s=${season}&e=${nextEpisode.episodeNumber}`
      );
    }
  }, [
    effectiveWatchId,
    elapsedSeconds,
    episode,
    estimatedDurationSeconds,
    nextEpisode,
    router,
    season,
    title.type,
  ]);

  const toggleFullscreen = useCallback(async () => {
    const el = wrapperRef.current;
    if (!el || typeof document === "undefined") return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const cycleServer = useCallback(() => {
    if (sources.length <= 1) return;
    setIframeLoaded(false);
    setAllFailed(false);
    setActiveIndex((prev) => (prev + 1) % sources.length);
  }, [sources.length]);

  const handleClose = useCallback(() => {
    void saveProgress(elapsedSeconds);
    router.push(`/title/${title.type}/${effectiveWatchId}`);
  }, [effectiveWatchId, elapsedSeconds, router, saveProgress, title.type]);

  // Keyboard shortcuts: Space, f, s, Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setIsPlayingState((prev) => {
          const next = !prev;
          try {
            iframeRef.current?.contentWindow?.postMessage(
              JSON.stringify({ event: next ? "play" : "pause" }),
              "*"
            );
          } catch {
            // Cross-origin frame
          }
          return next;
        });
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        cycleServer();
      } else if (e.key === "Escape") {
        if (document.fullscreenElement) {
          void document.exitFullscreen();
        } else {
          handleClose();
        }
      }
    };

    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [cycleServer, handleClose, toggleFullscreen]);

  const handleReportBroken = async (hostId: number) => {
    setReportedHostIds((prev) => new Set(prev).add(hostId));
    try {
      await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostId,
          tmdbId: title.id,
          type: title.type,
        }),
      });
    } catch {
      // Ignore report failure
    }
    advanceSource();
  };

  const activeSource = sources[activeIndex];
  const currentEpisodeMeta =
    title.type === "tv"
      ? episodes.find((ep) => ep.episodeNumber === episode)
      : undefined;

  return (
    <div
      ref={wrapperRef}
      data-testid="reel-player"
      data-active-host={activeSource?.name || undefined}
      className="min-h-dvh w-full bg-black text-white flex flex-col"
    >
      {/* Top overlay header on desktop; compact bar above video on mobile (<720px) */}
      <div className="relative z-30 flex items-center justify-between gap-4 bg-black/90 px-4 py-3 min-[720px]:fixed min-[720px]:top-0 min-[720px]:inset-x-0 min-[720px]:bg-gradient-to-b min-[720px]:from-black/85 min-[720px]:to-transparent min-[720px]:px-6 min-[720px]:py-4">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Back to title details"
          className="inline-flex h-11 min-w-[44px] items-center gap-2 rounded-[4px] bg-[#141414]/80 px-3 text-sm font-medium text-white hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          <span>Back</span>
        </button>

        <div className="min-w-0 text-center">
          <p className="truncate text-sm sm:text-base font-semibold text-white">
            {title.title}
          </p>
          {title.type === "tv" && (
            <p className="truncate text-xs text-[#b3b3b3] tabular-nums">
              S{season} E{episode}
              {currentEpisodeMeta ? ` · ${currentEpisodeMeta.name}` : ""}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {nextEpisode && (
            <Link
              href={`/watch/tv/${effectiveWatchId}?s=${season}&e=${nextEpisode.episodeNumber}`}
              aria-label={`Next episode: S${season} E${nextEpisode.episodeNumber}`}
              className="hidden sm:inline-flex h-11 items-center gap-1.5 rounded-[4px] bg-[#141414]/80 px-3 text-xs font-medium text-white hover:bg-[#2a2a2a]"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
              <span>Next Ep</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="flex h-11 w-11 items-center justify-center rounded-[4px] bg-[#141414]/80 text-white hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            {isFullscreen ? (
              <Minimize className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Maximize className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Player surface: 16:9 letterboxed top on <720px, 100dvh full screen on >=720px */}
      <div className="relative w-full aspect-video min-[720px]:aspect-auto min-[720px]:h-dvh bg-black">
        {hasDirectStreams && directStreams?.[activeDirectIdx] ? (
          <video
            key={directStreams[activeDirectIdx].streamUrl}
            src={directStreams[activeDirectIdx].streamUrl}
            crossOrigin="anonymous"
            controls
            autoPlay
            playsInline
            className="h-full w-full bg-black"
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
        ) : (
          <>
            {loadingSources && (
              <div className="absolute inset-0 flex items-center justify-center bg-black">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#E50914]" />
              </div>
            )}

            {!loadingSources && activeSource && !allFailed && (
              <iframe
                ref={iframeRef}
                key={`${activeSource.hostId}:${activeSource.url}`}
                title={`${title.title}${
                  title.type === "tv" ? ` Season ${season} Episode ${episode}` : ""
                } player`}
                src={activeSource.url}
                onLoad={() => setIframeLoaded(true)}
                onError={() => advanceSource()}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                referrerPolicy="origin"
                className="h-full w-full border-0 bg-black"
              />
            )}

            {!loadingSources && allFailed && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#141414] px-6 text-center">
                <p className="text-lg font-semibold text-white">
                  Playback sources are currently unavailable
                </p>
                <p className="max-w-md text-sm text-[#b3b3b3]">
                  All configured embed hosts timed out or could not be reached from
                  this network.
                </p>
                <button
                  type="button"
                  onClick={() => void fetchSources()}
                  className="inline-flex h-10 items-center gap-2 rounded-[4px] bg-[#E50914] px-5 text-sm font-semibold text-white hover:bg-[#c80812]"
                >
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  <span>Retry Sources</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Below-player details on <720px, and single responsive ServerTabs */}
      <div className="bg-[#141414] px-4 py-5 space-y-5 min-[720px]:bg-transparent min-[720px]:p-0 min-[720px]:space-y-0">
        <div className="min-[720px]:fixed min-[720px]:bottom-5 min-[720px]:right-6 min-[720px]:z-30">
          {hasDirectStreams && directStreams ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#141414]/90 p-2 ring-1 ring-white/15 backdrop-blur-sm">
              {directStreams.map((stream, idx) => (
                <button
                  key={stream.id}
                  type="button"
                  onClick={() => setActiveDirectIdx(idx)}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    activeDirectIdx === idx
                      ? "bg-[#E50914] text-white"
                      : "bg-white/10 text-white/80 hover:bg-white/20"
                  }`}
                >
                  {stream.quality}
                </button>
              ))}
            </div>
          ) : (
            <ServerTabs
              sources={sources}
              activeIndex={activeIndex}
              onSelect={(idx) => {
                setIframeLoaded(false);
                setAllFailed(false);
                setActiveIndex(idx);
              }}
              onReportBroken={(id) => void handleReportBroken(id)}
              reportedHostIds={reportedHostIds}
            />
          )}
        </div>

        <div className="min-[720px]:hidden space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-lg font-bold text-white">{title.title}</h1>
            <span className="text-xs text-[#b3b3b3] tabular-nums">
              {formatTimecode(elapsedSeconds)}
              {title.runtime ? ` · ${formatRuntime(title.runtime)}` : ""}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-[#b3b3b3]">
            {currentEpisodeMeta?.overview || title.overview}
          </p>
        </div>

        {nextEpisode && (
          <Link
            href={`/watch/tv/${effectiveWatchId}?s=${season}&e=${nextEpisode.episodeNumber}`}
            className="min-[720px]:hidden flex h-11 w-full items-center justify-center gap-2 rounded-[4px] bg-white text-sm font-semibold text-black"
          >
            <SkipForward className="h-4 w-4" aria-hidden="true" />
            <span>
              Next: S{season} E{nextEpisode.episodeNumber} · {nextEpisode.name}
            </span>
          </Link>
        )}
      </div>
    </div>
  );
}
