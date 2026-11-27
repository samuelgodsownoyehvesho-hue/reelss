"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import * as Select from "@radix-ui/react-select";
import { Check, ChevronDown, Play } from "lucide-react";
import { getOrCreateDeviceId } from "@/lib/device";
import { formatRuntime } from "@/lib/format";
import { resolveTmdbImage } from "@/lib/images";
import type { NormalizedEpisode, NormalizedSeason } from "@/lib/seed-catalog";

interface EpisodesSectionProps {
  tmdbId: number;
  seasons: NormalizedSeason[];
  initialEpisodes: NormalizedEpisode[];
}

interface EpisodeProgressEntry {
  season: number;
  episode: number;
  seconds: number;
  duration: number;
}

export function EpisodesSection({
  tmdbId,
  seasons,
  initialEpisodes,
}: EpisodesSectionProps) {
  const [selectedSeason, setSelectedSeason] = useState<number>(
    seasons[0]?.seasonNumber ?? 1
  );
  const [episodes, setEpisodes] = useState<NormalizedEpisode[]>(initialEpisodes);
  const [loadingSeason, setLoadingSeason] = useState(false);
  const [progressMap, setProgressMap] = useState<
    Record<string, EpisodeProgressEntry>
  >({});

  useEffect(() => {
    const deviceId = getOrCreateDeviceId();
    if (!deviceId) return;
    fetch(
      `/api/progress?deviceId=${encodeURIComponent(
        deviceId
      )}&tmdbId=${tmdbId}&type=tv`,
      { cache: "no-store" }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { items?: EpisodeProgressEntry[] } | null) => {
        if (!data?.items) return;
        const map: Record<string, EpisodeProgressEntry> = {};
        for (const row of data.items) {
          map[`${row.season}:${row.episode}`] = row;
        }
        setProgressMap(map);
      })
      .catch(() => {});
  }, [tmdbId]);

  const handleSeasonChange = async (value: string) => {
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1) return;
    setSelectedSeason(num);
    setLoadingSeason(true);
    try {
      const res = await fetch(`/api/seasons/${tmdbId}/${num}`);
      if (res.ok) {
        const data = (await res.json()) as { episodes?: NormalizedEpisode[] };
        setEpisodes(data.episodes ?? []);
      }
    } catch {
      // Keep current episodes on error
    } finally {
      setLoadingSeason(false);
    }
  };

  if (seasons.length === 0) return null;

  return (
    <section aria-label="Episodes" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold text-white">Episodes</h2>

        <Select.Root
          value={String(selectedSeason)}
          onValueChange={(v) => void handleSeasonChange(v)}
        >
          <Select.Trigger
            aria-label="Select season"
            className="inline-flex h-10 min-w-[160px] items-center justify-between gap-3 rounded-[4px] bg-[#181818] px-4 text-sm font-medium text-white ring-1 ring-white/20 hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <Select.Value />
            <Select.Icon>
              <ChevronDown className="h-4 w-4 text-[#b3b3b3]" aria-hidden="true" />
            </Select.Icon>
          </Select.Trigger>

          <Select.Portal>
            <Select.Content
              position="popper"
              sideOffset={4}
              className="z-50 min-w-[180px] overflow-hidden rounded-[8px] bg-[#181818] p-1 text-white shadow-xl ring-1 ring-white/15"
            >
              <Select.Viewport>
                {seasons.map((s) => (
                  <Select.Item
                    key={s.seasonNumber}
                    value={String(s.seasonNumber)}
                    className="relative flex h-10 cursor-pointer select-none items-center justify-between rounded-[4px] px-3 text-sm text-white outline-none data-[highlighted]:bg-[#2a2a2a]"
                  >
                    <Select.ItemText>{s.name}</Select.ItemText>
                    <Select.ItemIndicator>
                      <Check className="h-4 w-4 text-[#E50914]" aria-hidden="true" />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.Viewport>
            </Select.Content>
          </Select.Portal>
        </Select.Root>
      </div>

      {loadingSeason ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-28 w-full animate-pulse rounded-[8px] bg-[#181818]"
            />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-white/10 rounded-[8px] bg-[#181818]">
          {episodes.map((ep) => {
            const still = resolveTmdbImage(
              ep.stillPath,
              "card",
              `ep-${tmdbId}-${ep.seasonNumber}-${ep.episodeNumber}`
            );
            const prog =
              progressMap[`${ep.seasonNumber}:${ep.episodeNumber}`];
            const ratio =
              prog && prog.duration > 0
                ? Math.min(1, prog.seconds / prog.duration)
                : 0;

            return (
              <Link
                key={ep.id}
                href={`/watch/tv/${tmdbId}?s=${ep.seasonNumber}&e=${ep.episodeNumber}${
                  prog && prog.seconds > 10 ? `&t=${prog.seconds}` : ""
                }`}
                className="group flex flex-col gap-4 p-4 transition-colors duration-150 hover:bg-[#2a2a2a]/60 sm:flex-row sm:items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
              >
                <div className="hidden sm:flex w-8 shrink-0 items-center justify-center text-lg font-semibold text-[#b3b3b3] tabular-nums">
                  {ep.episodeNumber}
                </div>

                <div
                  className="relative aspect-video w-full sm:w-44 shrink-0 overflow-hidden rounded-[4px] bg-[#141414]"
                  style={{ background: still.gradient }}
                >
                  {still.src && (
                    <Image
                      src={still.src}
                      alt={ep.name}
                      width={342}
                      height={192}
                      loading="lazy"
                      sizes="(max-width: 640px) 100vw, 176px"
                      placeholder="blur"
                      blurDataURL={still.blurDataURL}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black">
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>
                  {ratio > 0 && (
                    <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                      <div
                        className="h-full bg-[#E50914]"
                        style={{
                          width: `${Math.min(100, Math.max(4, ratio * 100))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-white">
                      <span className="sm:hidden mr-1.5 text-[#b3b3b3] tabular-nums">
                        {ep.episodeNumber}.
                      </span>
                      {ep.name}
                    </h3>
                    {ep.runtime && (
                      <span className="shrink-0 text-xs text-[#b3b3b3] tabular-nums">
                        {formatRuntime(ep.runtime)}
                      </span>
                    )}
                  </div>
                  <p className="line-clamp-2 text-xs leading-relaxed text-[#b3b3b3]">
                    {ep.overview || "No synopsis available for this episode."}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
