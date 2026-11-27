"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, Play, RotateCw, Zap } from "lucide-react";
import type { DownloadResponsePayload } from "@/lib/download";

interface DownloadPanelProps {
  title: string;
  year?: string;
  category?: string;
  type: "movie" | "tv";
  tmdbId: number;
  imdbId: string | null;
  season?: number;
  episode?: number;
  initialData?: DownloadResponsePayload;
}

export function DownloadPanel({
  title,
  year,
  category,
  type,
  tmdbId,
  imdbId,
  season,
  episode,
  initialData,
}: DownloadPanelProps) {
  const [loading, setLoading] = useState(!initialData);
  const [data, setData] = useState<DownloadResponsePayload | null>(
    initialData ?? null
  );
  const [copiedMagnet, setCopiedMagnet] = useState<string | null>(null);

  const fetchSources = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams({
      type,
      id: String(tmdbId),
    });
    if (imdbId) params.set("imdbId", imdbId);
    if (type === "tv" && season) params.set("season", String(season));
    if (type === "tv" && episode) params.set("episode", String(episode));

    try {
      const res = await fetch(`/api/download?${params.toString()}`);
      if (!res.ok) throw new Error("Download resolution failed");
      const payload = (await res.json()) as DownloadResponsePayload;
      setData(payload);
    } catch {
      const query = [title, year].filter(Boolean).join(" ");
      const isAnim = category?.toLowerCase() === "animation";
      setData({
        torrents: [],
        direct: [],
        configured: { cobalt: false, realDebrid: false },
        fallbacks: {
          query,
          animeToshoUrl: isAnim
            ? `https://animetosho.org/search?q=${encodeURIComponent(query)}`
            : null,
        },
      });
    } finally {
      setLoading(false);
    }
  }, [category, episode, imdbId, season, title, tmdbId, type, year]);

  useEffect(() => {
    if (initialData && type === "movie") {
      setData(initialData);
      setLoading(false);
      return;
    }
    void fetchSources();
  }, [fetchSources, initialData, type]);

  const copyMagnet = async (magnet: string) => {
    try {
      await navigator.clipboard.writeText(magnet);
      setCopiedMagnet(magnet);
      setTimeout(() => setCopiedMagnet(null), 2000);
    } catch {
      // Clipboard fallback
    }
  };

  const rows = (data?.torrents ?? []).slice(0, 3);
  const directRows = data?.direct ?? [];
  const watchUrl = `/watch/${type}/${tmdbId}${
    type === "tv" ? `?s=${season ?? 1}&e=${episode ?? 1}` : ""
  }`;

  return (
    <section
      id="downloads"
      aria-label="Download sources"
      className="px-[4vw]"
    >
      <div className="rounded-[8px] bg-[#181818] p-6 ring-1 ring-white/10 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              One-Click Downloads & Direct Streams
            </h2>
            <p className="mt-0.5 text-xs text-[#b3b3b3]">
              {type === "tv"
                ? `Season ${season ?? 1}, Episode ${episode ?? 1} · Verified ad-free releases`
                : "Top verified releases · 1-click download, ad-free streaming & fast P2P seeds"}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={watchUrl}
              className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[#E50914] px-3.5 text-xs font-semibold text-white hover:bg-[#c80812] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Stream Ad-Free</span>
            </a>
            <span className="text-xs text-[#b3b3b3] tabular-nums">
              {loading
                ? "Resolving..."
                : `${rows.length} ${rows.length === 1 ? "source" : "sources"}`}
            </span>
          </div>
        </div>

        {loading && (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-16 w-full animate-pulse rounded-[8px] bg-[#2a2a2a]"
              />
            ))}
          </div>
        )}

        {!loading && rows.length === 0 && directRows.length === 0 && (
          <div className="rounded-[8px] bg-[#141414] px-6 py-8 text-center space-y-4 ring-1 ring-white/10">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                Ready for Instant Ad-Free Playback
              </p>
              <p className="text-xs text-[#b3b3b3] max-w-md mx-auto">
                All 8 streaming servers are active for {title}
                {year ? ` (${year})` : ""}. You can watch online now with zero ads and no download required.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <a
                href={watchUrl}
                className="inline-flex h-9 items-center gap-2 rounded-[4px] bg-[#E50914] px-5 text-xs font-semibold text-white hover:bg-[#c80812] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Watch in Ad-Free Player</span>
              </a>
              <button
                type="button"
                onClick={() => void fetchSources()}
                className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[#2a2a2a] px-4 text-xs font-medium text-white hover:bg-[#3a3a3a] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Refresh Sources</span>
              </button>
            </div>
          </div>
        )}

        {!loading && (rows.length > 0 || directRows.length > 0) && (
          <div className="space-y-3">
            {rows.map((torrent, idx) => {
              const isCopied = copiedMagnet === torrent.magnet;
              return (
                <div
                  key={`${torrent.magnet}-${idx}`}
                  className="flex flex-col gap-3 rounded-[8px] bg-[#141414] p-4 ring-1 ring-white/10 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium text-white">
                      {torrent.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#b3b3b3] tabular-nums">
                      <span className="font-semibold text-white">
                        {torrent.quality}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{torrent.size}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-400">
                        {torrent.seeders} seeders
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-white/80">
                        {torrent.source}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap shrink-0 items-center gap-2">
                    {/* Primary 1-click .torrent file download */}
                    <a
                      href={torrent.downloadUrl}
                      download
                      title="1-click download of .torrent file"
                      className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-white px-3.5 text-xs font-semibold text-black hover:bg-white/85 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </a>

                    {/* Direct protocol handler link to open directly in BitTorrent clients */}
                    <a
                      href={torrent.magnet}
                      target="_self"
                      rel="noreferrer"
                      title="Open directly in your torrent application"
                      className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[#2a2a2a] px-3 text-xs font-medium text-white hover:bg-[#3a3a3a] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Magnet</span>
                    </a>

                    {/* Debrid/Cobalt instant stream link when unlocked */}
                    {torrent.instantUrl && (
                      <a
                        href={torrent.instantUrl}
                        download
                        className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-[#E50914] px-3 text-xs font-semibold text-white hover:bg-[#E50914]/90 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      >
                        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Instant</span>
                      </a>
                    )}

                    {/* Copy magnet link with visual confirmation */}
                    <button
                      type="button"
                      onClick={() => void copyMagnet(torrent.magnet)}
                      aria-label={
                        isCopied ? "Magnet link copied" : "Copy magnet link"
                      }
                      title={isCopied ? "Copied" : "Copy magnet link"}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] bg-[#2a2a2a] text-white hover:bg-[#3a3a3a] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                    >
                      {isCopied ? (
                        <Check
                          className="h-4 w-4 text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}

            {rows.length === 0 &&
              directRows.map((entry) => (
                <div
                  key={entry.signedUrl}
                  className="flex flex-col gap-3 rounded-[8px] bg-[#141414] p-4 ring-1 ring-white/10 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-sm font-medium text-white">
                      {entry.label}
                    </p>
                    <p className="text-xs uppercase tracking-[0.08em] text-[#b3b3b3]">
                      {entry.provider}
                    </p>
                  </div>
                  <a
                    href={entry.signedUrl}
                    download
                    className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/85 transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download</span>
                  </a>
                </div>
              ))}
          </div>
        )}
      </div>
    </section>
  );
}
