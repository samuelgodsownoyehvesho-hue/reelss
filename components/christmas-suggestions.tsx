"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Gift,
  Info,
  Play,
  Sparkles,
} from "lucide-react";
import {
  CHRISTMAS_MOODS,
  filterChristmasMovies,
  type ChristmasMood,
  type ChristmasMovieEntry,
} from "@/lib/christmas";
import { formatRuntime, formatStarRating } from "@/lib/format";
import { resolveTmdbImage } from "@/lib/images";
import { TitleCard } from "./title-card";

interface ChristmasSuggestionsProps {
  movies: ChristmasMovieEntry[];
  onSelectForCard?: (movieId: number) => void;
  showViewAllLink?: boolean;
}

export function ChristmasSuggestions({
  movies,
  onSelectForCard,
  showViewAllLink = true,
}: ChristmasSuggestionsProps) {
  const [mood, setMood] = useState<ChristmasMood>("all");
  const [spotlightFailed, setSpotlightFailed] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const visibleMovies = useMemo(
    () => filterChristmasMovies(movies, mood),
    [movies, mood]
  );

  const activeMoodMeta = useMemo(
    () => CHRISTMAS_MOODS.find((m) => m.id === mood) ?? CHRISTMAS_MOODS[0],
    [mood]
  );

  const spotlight = visibleMovies[0] ?? movies[0];

  const updateScrollBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    setSpotlightFailed(false);
  }, [spotlight?.id]);

  useEffect(() => {
    const el = trackRef.current;
    if (el) el.scrollLeft = 0;
    const raf = requestAnimationFrame(updateScrollBounds);
    window.addEventListener("resize", updateScrollBounds, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", updateScrollBounds);
    };
  }, [mood, visibleMovies.length, updateScrollBounds]);

  if (movies.length === 0) return null;

  const scrollTrack = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(280, Math.round(el.clientWidth * 0.78)) * direction;
    el.scrollBy({ left: distance, behavior: "smooth" });
  };

  const spotlightImg = spotlight
    ? resolveTmdbImage(
        spotlight.backdrop || spotlight.poster,
        "hero",
        spotlight.id
      )
    : null;

  return (
    <section
      aria-label="Christmas Movie Suggestions"
      className="relative px-[4vw] py-4"
    >
      <div className="relative overflow-hidden rounded-[8px] border border-[#D8B979]/20 bg-gradient-to-b from-[#131c17] via-[#151817] to-[#141414]">
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-transparent via-[#D8B979]/70 to-transparent"
        />

        <div className="p-5 sm:p-7 space-y-6">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[#D8B979]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>December Curation</span>
              </div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Christmas Movie Suggestions
              </h2>
              <p className="max-w-2xl text-sm text-[#b3b3b3]">
                {activeMoodMeta.blurb}
              </p>
            </div>

            {showViewAllLink && (
              <Link
                href="/genre/christmas"
                className="inline-flex h-9 w-fit shrink-0 items-center gap-2 rounded-[4px] border border-[#D8B979]/35 bg-[#19231d] px-4 text-xs font-semibold text-[#F4E7C8] transition-colors hover:border-[#D8B979]/65 hover:bg-[#223028] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
              >
                <span>Open Holiday Hub</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Christmas film moods"
            className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-4"
          >
            {CHRISTMAS_MOODS.map((tab) => {
              const active = mood === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMood(tab.id)}
                  className={`inline-flex h-9 items-center rounded-[4px] px-3.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979] ${
                    active
                      ? "bg-[#9E1B24] text-white ring-1 ring-[#D8B979]/35"
                      : "bg-[#1a1f1c] text-[#b3b3b3] hover:bg-[#232b26] hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {spotlight && (
            <div className="grid gap-5 overflow-hidden rounded-[6px] border border-white/10 bg-[#101412]/90 md:grid-cols-[1.15fr_1fr]">
              <div
                className="relative aspect-video min-h-[210px] w-full overflow-hidden bg-[#181818]"
                style={{ background: spotlightImg?.gradient }}
              >
                {spotlightImg?.src && !spotlightFailed && (
                  <Image
                    src={spotlightImg.src}
                    alt={spotlight.title}
                    fill
                    sizes="(max-width: 768px) 100vw, 45vw"
                    referrerPolicy="no-referrer"
                    onError={() => setSpotlightFailed(true)}
                    className="object-cover object-center"
                  />
                )}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-[#101412]/90 hidden md:block"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#101412] via-transparent to-transparent md:hidden"
                />
              </div>

              <div className="flex flex-col justify-between gap-4 p-5 sm:p-6">
                <div className="space-y-2.5">
                  <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-[#D8B979]">
                    Tonight&apos;s Spotlight
                  </p>
                  <h3 className="font-display text-xl font-semibold text-white sm:text-2xl">
                    {spotlight.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#b3b3b3] tabular-nums">
                    <span className="font-semibold text-emerald-400">
                      {formatStarRating(spotlight.rating)}★
                    </span>
                    {spotlight.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{spotlight.year}</span>
                      </>
                    )}
                    {spotlight.runtime ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatRuntime(spotlight.runtime)}</span>
                      </>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{spotlight.mood}</span>
                  </div>
                  <p className="text-sm leading-relaxed text-[#e5e5e5]">
                    {spotlight.curatedNote}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Link
                    href={`/watch/movie/${spotlight.id}`}
                    className="inline-flex h-9 items-center gap-2 rounded-[4px] bg-white px-4 text-xs font-semibold text-black transition-colors hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    <span>Watch Now</span>
                  </Link>
                  <Link
                    href={`/title/movie/${spotlight.id}`}
                    className="inline-flex h-9 items-center gap-2 rounded-[4px] border border-white/20 bg-[#1a1f1c] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#262e29] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
                  >
                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Details &amp; MP4</span>
                  </Link>
                  {onSelectForCard ? (
                    <button
                      type="button"
                      onClick={() => onSelectForCard(spotlight.id)}
                      className="inline-flex h-9 items-center gap-2 rounded-[4px] border border-[#D8B979]/35 bg-[#1b241f] px-3.5 text-xs font-semibold text-[#F4E7C8] transition-colors hover:border-[#D8B979]/70 hover:bg-[#24322a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
                    >
                      <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Send as Card</span>
                    </button>
                  ) : (
                    <a
                      href={`#holiday-cards`}
                      className="inline-flex h-9 items-center gap-2 rounded-[4px] border border-[#D8B979]/35 bg-[#1b241f] px-3.5 text-xs font-semibold text-[#F4E7C8] transition-colors hover:border-[#D8B979]/70 hover:bg-[#24322a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
                    >
                      <Gift className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pair with Card</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="group/xmas relative">
            {canLeft && (
              <button
                type="button"
                onClick={() => scrollTrack(-1)}
                aria-label="Scroll Christmas suggestions left"
                className="hidden md:flex absolute left-0 top-1/2 z-30 -translate-y-1/2 h-10 w-10 items-center justify-center rounded-full bg-[#141414]/85 text-white ring-1 ring-[#D8B979]/35 transition-opacity hover:bg-[#141414] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </button>
            )}

            <div
              ref={trackRef}
              onScroll={updateScrollBounds}
              className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto py-1"
            >
              {visibleMovies.map((item, idx) => (
                <div
                  key={item.id}
                  className="w-[40vw] sm:w-[22vw] md:w-[17vw] lg:w-[13.5vw] xl:w-[12vw] shrink-0 snap-start"
                >
                  <TitleCard
                    item={item}
                    variant="portrait"
                    priority={idx < 4}
                    subLabel={item.mood}
                  />
                </div>
              ))}
            </div>

            {canRight && (
              <button
                type="button"
                onClick={() => scrollTrack(1)}
                aria-label="Scroll Christmas suggestions right"
                className="hidden md:flex absolute right-0 top-1/2 z-30 -translate-y-1/2 h-10 w-10 items-center justify-center rounded-full bg-[#141414]/85 text-white ring-1 ring-[#D8B979]/35 transition-opacity hover:bg-[#141414] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
