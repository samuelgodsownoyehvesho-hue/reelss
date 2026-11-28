"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Loader2, Play, RotateCw, Wrench, X } from "lucide-react";
import type { MovieboxLinkItem, MovieboxResolvePayload } from "@/lib/moviebox";

interface MovieboxMp4SectionProps {
  type: "movie" | "tv";
  id: number | string;
  title: string;
  year?: string;
  season: number;
  episode: number;
  selectedLinkId: string | null;
  onSelectLink: (link: MovieboxLinkItem) => void;
  onLinksChange: (links: MovieboxLinkItem[]) => void;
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
  selectedLinkId,
  onSelectLink,
  onLinksChange,
}: MovieboxMp4SectionProps) {
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [links, setLinks] = useState<MovieboxLinkItem[]>([]);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<"smallest" | "highest">("smallest");
  const [allow4k, setAllow4k] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [activeStream, setActiveStream] = useState<MovieboxLinkItem | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [muxStates, setMuxStates] = useState<Record<string, MuxState>>({});

  const loadLinks = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setRowErrors({});
    const params = new URLSearchParams({
      type,
      id: String(id),
    });
    if (title) params.set("title", title);
    if (year) params.set("year", year);
    if (type === "tv") {
      params.set("se", String(season));
      params.set("ep", String(episode));
    }
    if (allow4k) {
      params.set("allow4k", "1");
    }

    try {
      const res = await fetch(`/api/moviebox?${params.toString()}`);
      const json = (await res.json().catch(() => null)) as
        | (MovieboxResolvePayload & { error?: string })
        | null;
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      const list = json?.links ?? [];
      setSubjectId(json?.subjectId ?? null);
      setLinks(list);
      onLinksChange(list);
    } catch (err: unknown) {
      setLinks([]);
      onLinksChange([]);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to resolve MovieBox streams"
      );
    } finally {
      setLoading(false);
    }
  }, [type, id, title, year, season, episode, allow4k, onLinksChange]);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks, refreshToken]);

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

  const handlePointerPrecheck = (link: MovieboxLinkItem) => {
    // 2s fast background check when user presses down on a download anchor
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    fetch(link.downloadUrl, { method: "HEAD", signal: controller.signal })
      .then((res) => {
        if (!res.ok) {
          setRowErrors((prev) => ({
            ...prev,
            [link.id]: `Stream unavailable (${res.status}). Refresh to get a fresh URL.`,
          }));
        }
      })
      .catch(() => {
        // Ignore abort on slow mobile connections so native anchor still downloads
      })
      .finally(() => clearTimeout(timer));
  };

  const handlePrepareMux = async (link: MovieboxLinkItem) => {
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
        error?: string;
      } | null;

      if (!res.ok || !json?.jobId) {
        throw new Error(json?.error || `Prepare failed (${res.status})`);
      }

      const jobId = json.jobId;
      const poll = async () => {
        try {
          const pRes = await fetch(`/api/mux/${jobId}`);
          const pJson = (await pRes.json().catch(() => null)) as {
            state?: string;
            progress?: number;
            url?: string | null;
            error?: string | null;
          } | null;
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
          setTimeout(() => void poll(), 2000);
        } catch (err: unknown) {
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

      setTimeout(() => void poll(), 2000);
    } catch (err: unknown) {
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
      className="rounded-xl bg-[#1f1f1f] p-6 ring-1 ring-white/10 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            One-Click MP4 Downloads
          </h2>
          <p className="text-xs text-white/60 mt-0.5">
            Sorted smallest file size first (H.264 MP4 up to 1080p) · Relayed directly without buffering.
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
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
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
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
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
            className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition-colors ${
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
            controls
            autoPlay
            playsInline
            className="w-full max-h-[420px] rounded-lg bg-black"
          />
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
        <div className="py-8 text-center text-sm text-white/60">
          No direct MovieBox streams found for this title.
        </div>
      ) : (
        <div className="space-y-3">
          {orderedLinks.map((link) => {
            const isSelected = selectedLinkId === link.id;
            const isSmallest = link.id === smallestDirectId;
            const rowErr = rowErrors[link.id];
            const mux = muxStates[link.id];

            return (
              <div
                key={link.id}
                className={`rounded-xl p-4 transition-all ring-1 space-y-2 ${
                  isSelected
                    ? "bg-[#2a2a2a] ring-[#E50914] shadow-lg shadow-red-950/20"
                    : "bg-[#181818] ring-white/10 hover:bg-[#222]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectLink(link)}
                    className="flex flex-1 items-center gap-3 text-left min-w-[200px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-lg"
                  >
                    <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-lg bg-white/5 font-mono text-xs font-bold text-white">
                      {link.quality}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-white">
                          {link.quality} {link.direct ? "MP4" : "Stream"}
                        </span>
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white/80">
                          {link.codec}
                        </span>
                        {isSmallest && (
                          <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            Smallest File
                          </span>
                        )}
                      </div>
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
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-3 text-xs font-semibold text-white hover:bg-[#3a3a3a] transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Play</span>
                    </button>

                    {rowErr ? (
                      <span className="text-xs text-amber-300">{rowErr}</span>
                    ) : link.direct ? (
                      <a
                        href={link.downloadUrl}
                        download
                        target="_blank"
                        rel="noopener noreferrer"
                        onPointerDown={() => handlePointerPrecheck(link)}
                        aria-label={`Download ${link.quality} MP4 (${link.sizeLabel})`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E50914] px-4 text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download MP4</span>
                      </a>
                    ) : mux?.status === "done" && mux.url ? (
                      <a
                        href={mux.url}
                        download
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save Prepared MP4</span>
                      </a>
                    ) : mux?.status === "muxing" ? (
                      <span className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2a2a2a] px-3 text-xs font-semibold text-white/80">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Preparing {mux.progress}%</span>
                      </span>
                    ) : mux?.status === "error" ? (
                      <span className="text-xs text-amber-300">{mux.error}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handlePrepareMux(link)}
                        aria-label={`Prepare ${link.quality} MP4`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-bold text-black hover:bg-white/90 transition-colors"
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
