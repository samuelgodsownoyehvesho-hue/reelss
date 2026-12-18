"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Info, Play, Plus } from "lucide-react";
import { resolveTmdbImage } from "@/lib/images";
import { formatRuntime, formatStarRating } from "@/lib/format";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { SnowfallOverlay } from "./snowfall-overlay";
import { useWatchlist } from "./watchlist-provider";

interface BillboardProps {
  titles: NormalizedTitle[];
}

export function Billboard({ titles }: BillboardProps) {
  const featured = titles.slice(0, 3);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [failedKeys, setFailedKeys] = useState<Record<string, boolean>>({});
  const { isSaved, toggleItem } = useWatchlist();

  useEffect(() => {
    if (typeof window !== "undefined") {
      setReducedMotion(
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    }
  }, []);

  useEffect(() => {
    if (featured.length <= 1 || hovered || reducedMotion) return;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % featured.length);
    }, 9000);
    return () => clearInterval(timer);
  }, [featured.length, hovered, reducedMotion]);

  if (featured.length === 0) return null;

  const activeItem = featured[activeIndex] ?? featured[0];
  const saved = isSaved(activeItem.type, activeItem.id);
  const runtimeText = formatRuntime(activeItem.runtime);

  return (
    <section
      aria-label="Featured title"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="relative aspect-video min-h-[480px] max-h-[720px] w-full overflow-hidden bg-[#141414]"
    >
      {featured.map((item, idx) => {
        const key = `${item.type}:${item.id}`;
        const isCurrent = idx === activeIndex;
        if (!isCurrent) return null;
        const img = resolveTmdbImage(
          item.backdrop || item.poster,
          "hero",
          item.id
        );
        const src = failedKeys[key] ? null : img.src;
        return (
          <div
            key={key}
            className="absolute inset-0 z-0"
            style={{ background: img.gradient }}
          >
            {src && (
              <Image
                src={src}
                alt={item.title}
                width={1280}
                height={720}
                priority
                sizes="100vw"
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedKeys((prev) => ({ ...prev, [key]: true }))
                }
                className="h-full w-full object-cover object-center"
              />
            )}
          </div>
        );
      })}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-b from-transparent via-[rgba(20,20,20,0.6)] to-[#141414]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#141414]/90 via-[#141414]/45 to-transparent"
      />
      <SnowfallOverlay density={26} className="z-10 opacity-75" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-px bg-gradient-to-r from-transparent via-[#D8B979]/25 to-transparent"
      />

      <div className="relative z-20 flex h-full flex-col justify-end px-[4vw] pb-16 sm:pb-24">
        <div className="max-w-2xl space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-white/90">
            <span className="inline-block bg-[#E50914] px-2 py-0.5 rounded-[2px] text-[0.6875rem] text-white">
              {activeItem.type === "tv" ? "Series" : "Film"}
            </span>
            {activeItem.genres[0] && (
              <span className="text-[#b3b3b3]">{activeItem.genres[0].name}</span>
            )}
          </div>

          <h1 className="text-[clamp(2rem,6vw,4.5rem)] font-bold leading-[1.04] tracking-[-0.02em] text-white text-balance">
            {activeItem.title}
          </h1>

          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-white/90 tabular-nums">
            <span className="text-emerald-400 font-semibold">
              {formatStarRating(activeItem.rating)}★
            </span>
            {activeItem.year && (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeItem.year}</span>
              </>
            )}
            {runtimeText && (
              <>
                <span aria-hidden="true">·</span>
                <span>{runtimeText}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="border border-white/35 px-1.5 py-0.5 text-[0.65rem] uppercase tracking-[0.08em]">
              HD
            </span>
          </div>

          <p className="line-clamp-3 max-w-xl text-[0.95rem] leading-[1.5] text-[#e5e5e5]">
            {activeItem.overview}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link
              href={`/watch/${activeItem.type}/${activeItem.subjectId || activeItem.id}`}
              className="inline-flex h-9 min-h-[36px] items-center justify-center gap-2 rounded-[4px] bg-white px-5 text-sm font-semibold text-black transition-colors duration-150 hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>Play</span>
            </Link>

            <button
              type="button"
              onClick={() => void toggleItem(activeItem)}
              className="inline-flex h-9 min-h-[36px] items-center justify-center gap-2 rounded-[4px] bg-[rgba(109,109,110,0.7)] px-5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[rgba(109,109,110,0.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              {saved ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{saved ? "In My List" : "My List"}</span>
            </button>

            <Link
              href={`/title/${activeItem.type}/${activeItem.subjectId || activeItem.id}`}
              aria-label={`More details about ${activeItem.title}`}
              className="inline-flex h-9 min-h-[36px] items-center justify-center gap-2 rounded-[4px] bg-[#181818]/85 px-4 text-sm font-medium text-white ring-1 ring-white/20 transition-colors duration-150 hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
            >
              <Info className="h-4 w-4" aria-hidden="true" />
              <span>Details</span>
            </Link>
          </div>
        </div>

        {featured.length > 1 && (
          <div
            aria-label="Featured rotation"
            className="mt-6 flex items-center gap-2"
          >
            {featured.map((item, idx) => (
              <button
                key={`${item.type}:${item.id}`}
                type="button"
                aria-label={`Show featured title ${idx + 1}: ${item.title}`}
                aria-current={idx === activeIndex}
                onClick={() => setActiveIndex(idx)}
                className={`h-1.5 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] ${
                  idx === activeIndex
                    ? "w-8 bg-white"
                    : "w-4 bg-white/35 hover:bg-white/60"
                }`}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
