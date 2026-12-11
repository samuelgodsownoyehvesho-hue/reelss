"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Download, Film, HardDrive, Play, Trash2, Tv, Sparkles, AlertCircle } from "lucide-react";
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";

interface DownloadedItem {
  id: string;
  title: string;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
  resolution?: string;
  format: "mp4" | "mkv";
  fileSizeLabel: string;
  downloadUrl: string;
  timestamp: number;
  poster?: string;
}

export default function DownloadsPage() {
  const [downloads, setDownloads] = useState<DownloadedItem[]>([]);
  const [filter, setFilter] = useState<"all" | "movie" | "tv">("all");

  useEffect(() => {
    try {
      const raw = localStorage.getItem("reel_downloads_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setDownloads(parsed);
        }
      }
    } catch {
      setDownloads([]);
    }
  }, []);

  const removeDownload = (id: string) => {
    try {
      const next = downloads.filter((d) => d.id !== id);
      setDownloads(next);
      localStorage.setItem("reel_downloads_v1", JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const clearAllDownloads = () => {
    if (window.confirm("Remove all downloaded offline media from vault?")) {
      setDownloads([]);
      localStorage.removeItem("reel_downloads_v1");
    }
  };

  const filteredDownloads = downloads.filter((d) => {
    if (filter === "all") return true;
    return d.type === filter;
  });

  // Group TV shows by series title and season
  const moviesList = filteredDownloads.filter((d) => d.type === "movie");
  const tvList = filteredDownloads.filter((d) => d.type === "tv");

  // Group TV episodes by show title -> season
  const tvGroups = tvList.reduce<Record<string, Record<number, DownloadedItem[]>>>((acc, item) => {
    const showTitle = item.title.replace(/\s*-\s*S\d+E\d+.*$/i, "").trim() || item.title;
    const seasonNum = item.season ?? 1;
    if (!acc[showTitle]) acc[showTitle] = {};
    if (!acc[showTitle][seasonNum]) acc[showTitle][seasonNum] = [];
    acc[showTitle][seasonNum].push(item);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-[#141414] text-white flex flex-col selection:bg-[#E50914] selection:text-white">
      <Nav />

      <main className="flex-1 px-[4vw] pt-24 pb-16 space-y-8 max-w-7xl mx-auto w-full">
        {/* Header Hero */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#1f1516] via-[#1a1414] to-[#141414] border border-[#E50914]/25 p-6 sm:p-10 shadow-2xl">
          <div className="absolute top-0 right-0 -mt-12 -mr-12 h-64 w-64 rounded-full bg-[#E50914]/10 blur-3xl pointer-events-none" />
          <div className="relative z-10 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full bg-[#E50914]/15 px-3 py-1 text-xs font-semibold text-[#E50914]">
                <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Offline Vault & APK Downloads Manager</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                My Downloads
              </h1>
              <p className="max-w-xl text-sm text-[#b3b3b3]">
                Well-arranged offline media downloaded with Data Saver compression (&lt;= 200 MB). Fully encoded for native phone media players and VLC codecs.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <a
                href="https://drive.google.com/file/d/1ViMAaSi8NC-wBiZpe645EV6wnLiQPcpK/view?usp=sharing"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-[#E50914] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#c80812] transition-colors shadow-lg"
              >
                <Download className="h-4 w-4" />
                <span>Download Android APK</span>
              </a>
              {downloads.length > 0 && (
                <button
                  type="button"
                  onClick={clearAllDownloads}
                  className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/20 transition-colors"
                >
                  <Trash2 className="h-4 w-4 text-red-400" />
                  <span>Clear Vault</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-2 border-b border-white/10 pb-4">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
              filter === "all"
                ? "bg-[#E50914] text-white"
                : "bg-[#1f1f1f] text-white/70 hover:bg-[#2a2a2a] hover:text-white"
            }`}
          >
            All Downloads ({downloads.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter("movie")}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
              filter === "movie"
                ? "bg-[#E50914] text-white"
                : "bg-[#1f1f1f] text-white/70 hover:bg-[#2a2a2a] hover:text-white"
            }`}
          >
            Movies ({moviesList.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter("tv")}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
              filter === "tv"
                ? "bg-[#E50914] text-white"
                : "bg-[#1f1f1f] text-white/70 hover:bg-[#2a2a2a] hover:text-white"
            }`}
          >
            TV Series ({tvList.length})
          </button>
        </div>

        {downloads.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl bg-[#1a1a1a] border border-white/10 py-16 px-4 text-center space-y-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#E50914]/15 text-[#E50914]">
              <Download className="h-8 w-8 animate-bounce" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold">No offline downloads yet</h2>
              <p className="text-sm text-white/50 max-w-md">
                Browse any movie or TV series, tap the 360p Data Saver download button, and it will be saved right here in your organized offline vault.
              </p>
            </div>
            <Link
              href="/"
              className="mt-2 inline-flex items-center gap-2 rounded-xl bg-[#E50914] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
            >
              <Sparkles className="h-4 w-4" />
              <span>Explore Catalog</span>
            </Link>
          </div>
        ) : (
          <div className="space-y-10">
            {/* Movies Section */}
            {(filter === "all" || filter === "movie") && moviesList.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-base font-bold text-white">
                  <Film className="h-5 w-5 text-[#E50914]" />
                  <span>Downloaded Movies ({moviesList.length})</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                  {moviesList.map((item) => (
                    <div
                      key={item.id}
                      className="group flex flex-col rounded-xl bg-[#1a1a1a] border border-white/10 overflow-hidden hover:border-[#E50914]/50 transition-all shadow-lg"
                    >
                      <div className="relative aspect-video w-full bg-[#101010] flex items-center justify-center overflow-hidden">
                        {item.poster ? (
                          <img
                            src={item.poster}
                            alt={item.title}
                            className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <Film className="h-10 w-10 text-white/20" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end p-3">
                          <span className="rounded bg-[#E50914] px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider text-white">
                            {item.format.toUpperCase()} · {item.resolution || "360p"}
                          </span>
                        </div>
                      </div>
                      <div className="p-4 flex flex-col flex-1 justify-between space-y-3">
                        <div className="space-y-1">
                          <h3 className="font-bold text-sm line-clamp-1">{item.title}</h3>
                          <p className="text-xs text-white/50">{item.fileSizeLabel}</p>
                        </div>
                        <div className="flex items-center gap-2 pt-2 border-t border-white/10">
                          <a
                            href={item.downloadUrl}
                            download={`${item.title}.${item.format}`}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#E50914] py-2 text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Play Offline</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => removeDownload(item.id)}
                            title="Remove from vault"
                            className="p-2 rounded-lg bg-white/5 hover:bg-red-500/20 hover:text-red-400 text-white/60 transition-colors"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TV Series Section Well-Arranged by Show -> Season -> Episodes */}
            {(filter === "all" || filter === "tv") && Object.keys(tvGroups).length > 0 && (
              <div className="space-y-6">
                <div className="flex items-center gap-2 text-base font-bold text-white">
                  <Tv className="h-5 w-5 text-[#E50914]" />
                  <span>Downloaded TV Series & Episodes</span>
                </div>

                {Object.entries(tvGroups).map(([showTitle, seasons]) => (
                  <div
                    key={showTitle}
                    className="rounded-2xl bg-[#181818] border border-white/10 p-5 sm:p-6 space-y-4 shadow-xl"
                  >
                    <div className="flex items-center justify-between border-b border-white/10 pb-3">
                      <h3 className="text-lg font-bold text-white flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#E50914]" />
                        {showTitle}
                      </h3>
                      <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/70">
                        TV Series Vault
                      </span>
                    </div>

                    <div className="space-y-5">
                      {Object.entries(seasons).map(([seasonNum, episodes]) => (
                        <div key={seasonNum} className="space-y-3 pl-2 sm:pl-4 border-l-2 border-[#E50914]/40">
                          <h4 className="text-sm font-bold text-[#D8B979]">
                            Season {seasonNum} ({episodes.length} downloaded {episodes.length === 1 ? "episode" : "episodes"})
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                            {episodes.map((ep) => (
                              <div
                                key={ep.id}
                                className="flex items-center justify-between p-3 rounded-xl bg-[#202020] border border-white/10 hover:border-white/25 transition-all"
                              >
                                <div className="space-y-0.5 min-w-0 pr-2">
                                  <p className="text-xs font-bold text-white truncate">
                                    Episode {ep.episode ?? 1}
                                  </p>
                                  <p className="text-[0.65rem] text-white/50 font-mono">
                                    {ep.fileSizeLabel} · {ep.format.toUpperCase()}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <a
                                    href={ep.downloadUrl}
                                    download={`${ep.title}.${ep.format}`}
                                    className="p-2 rounded-lg bg-[#E50914] text-white hover:bg-[#c80812] transition-colors"
                                    title="Play or Download Episode"
                                  >
                                    <Play className="h-3.5 w-3.5 fill-current" />
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => removeDownload(ep.id)}
                                    className="p-2 rounded-lg bg-white/5 hover:bg-red-500/20 hover:text-red-400 text-white/60 transition-colors"
                                    title="Delete"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
