"use client";

import React, { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Copy, Film, Gift, Play, Printer } from "lucide-react";
import {
  buildHolidayCardShareMessage,
  CHRISTMAS_MOVIES,
  getHolidayCardTheme,
  HOLIDAY_CARD_THEMES,
  HOLIDAY_GREETING_PRESETS,
  type ChristmasMovieEntry,
  type HolidayCardThemeId,
} from "@/lib/christmas";
import { formatRuntime, formatStarRating } from "@/lib/format";
import { resolveTmdbImage } from "@/lib/images";

interface ChristmasCardsSectionProps {
  initialThemeId?: string | null;
  initialMovieId?: number | null;
  initialRecipient?: string | null;
  initialSender?: string | null;
  initialNote?: string | null;
  movies?: readonly ChristmasMovieEntry[];
}

export function ChristmasCardsSection({
  initialThemeId,
  initialMovieId,
  initialRecipient,
  initialSender,
  initialNote,
  movies = CHRISTMAS_MOVIES,
}: ChristmasCardsSectionProps) {
  const initialTheme = getHolidayCardTheme(initialThemeId);
  const [themeId, setThemeId] = useState<HolidayCardThemeId>(initialTheme.id);
  const [selectedMovieId, setSelectedMovieId] = useState<number>(() => {
    if (
      initialMovieId &&
      movies.some((movie) => movie.id === initialMovieId)
    ) {
      return initialMovieId;
    }
    return initialTheme.defaultMovieId;
  });
  const [recipient, setRecipient] = useState<string>(initialRecipient ?? "");
  const [sender, setSender] = useState<string>(initialSender ?? "");
  const [headline, setHeadline] = useState<string>(initialTheme.defaultHeadline);
  const [message, setMessage] = useState<string>(
    initialNote?.trim() || HOLIDAY_GREETING_PRESETS[0].message
  );
  const [copied, setCopied] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    if (
      initialMovieId &&
      movies.some((movie) => movie.id === initialMovieId)
    ) {
      setSelectedMovieId(initialMovieId);
    }
  }, [initialMovieId, movies]);

  const activeTheme = useMemo(() => getHolidayCardTheme(themeId), [themeId]);

  const activeMovie = useMemo(
    () =>
      movies.find((movie) => movie.id === selectedMovieId) ??
      movies[0] ??
      CHRISTMAS_MOVIES[0],
    [movies, selectedMovieId]
  );

  useEffect(() => {
    setPosterFailed(false);
  }, [activeMovie?.id]);

  const moviePoster = resolveTmdbImage(
    activeMovie.poster,
    "card",
    activeMovie.id
  );

  const handleSelectTheme = (nextThemeId: HolidayCardThemeId) => {
    const next = getHolidayCardTheme(nextThemeId);
    setThemeId(next.id);
    setHeadline(next.defaultHeadline);
  };

  const handlePreset = (presetId: string) => {
    const preset = HOLIDAY_GREETING_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setHeadline(preset.headline);
    setMessage(preset.message);
  };

  const handleCopyInvite = async () => {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
    const text = buildHolidayCardShareMessage({
      recipient,
      sender,
      message,
      movie: activeMovie,
      origin,
      themeId,
    });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const el = document.createElement("textarea");
        el.value = text;
        el.setAttribute("readonly", "");
        el.style.position = "absolute";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(false);
    }
  };

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  return (
    <section
      id="holiday-cards"
      aria-label="Christmas Screening Cards"
      className="scroll-mt-20 px-[4vw] py-4"
    >
      <div className="rounded-[8px] border border-[#D8B979]/20 bg-[#121614] p-5 sm:p-7 space-y-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[0.7rem] font-semibold uppercase tracking-[0.16em] text-[#D8B979]">
              <Gift className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Holiday Keepsake Edition</span>
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Christmas Screening Cards
            </h2>
            <p className="max-w-2xl text-sm text-[#b3b3b3]">
              Craft a winter cinema card paired with any holiday movie below, copy a ready-to-send watch invite, or print cleanly as a keepsake.
            </p>
          </div>
          <span className="text-xs font-medium text-[#D8B979]/85">
            {activeTheme.name}
          </span>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr] lg:items-start">
          {/* Printable Framed Keepsake Card */}
          <article
            id="printable-holiday-card"
            className={`relative overflow-hidden rounded-[8px] border ${activeTheme.frameClass} shadow-[0_24px_60px_rgba(0,0,0,0.55)]`}
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0e1210]">
              <Image
                src={activeTheme.image}
                alt={activeTheme.name}
                fill
                sizes="(max-width: 1024px) 100vw, 55vw"
                className="object-cover object-center"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/75 via-black/35 to-transparent"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#101412] via-[#101412]/30 to-transparent"
              />
              <div className="absolute left-4 top-4 right-4 sm:left-5 sm:top-5 sm:right-5 flex items-center justify-between gap-3 text-[0.65rem] sm:text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-[#F4E7C8] drop-shadow-sm">
                <span className="truncate">Reel Winter Showcase</span>
                <span className="truncate text-right">{activeTheme.subtitle}</span>
              </div>
            </div>

            <div className="relative border-t border-[#D8B979]/20 p-5 sm:p-7 space-y-5">
              <div className="space-y-2.5">
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-[#D8B979]">
                  {recipient.trim() ? `For ${recipient.trim()}` : "For Someone Special"}
                </p>
                <h3 className="font-display text-2xl font-semibold leading-tight text-white sm:text-3xl">
                  {headline}
                </h3>
                <p className="max-w-xl text-sm leading-relaxed text-[#e5e5e5]">
                  {message}
                </p>
              </div>

              {/* Embedded Christmas Film Pairing Ticket */}
              <div className="flex flex-col gap-4 rounded-[6px] border border-[#D8B979]/25 bg-[#161c19] p-3.5 sm:flex-row sm:items-center">
                <div
                  className="relative h-24 w-16 shrink-0 overflow-hidden rounded-[4px] bg-[#181818]"
                  style={{ background: moviePoster.gradient }}
                >
                  {moviePoster.src && !posterFailed && (
                    <Image
                      src={moviePoster.src}
                      alt={activeMovie.title}
                      width={128}
                      height={192}
                      referrerPolicy="no-referrer"
                      onError={() => setPosterFailed(true)}
                      className="h-full w-full object-cover"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-[#D8B979]">
                    <Film className="h-3 w-3" aria-hidden="true" />
                    <span>Featured Christmas Screening</span>
                  </div>
                  <p className="truncate text-base font-semibold text-white">
                    {activeMovie.title}
                  </p>
                  <p className="text-xs text-[#b3b3b3] tabular-nums">
                    {formatStarRating(activeMovie.rating)}★
                    {activeMovie.year ? ` · ${activeMovie.year}` : ""}
                    {activeMovie.runtime
                      ? ` · ${formatRuntime(activeMovie.runtime)}`
                      : ""}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Link
                    href={`/watch/movie/${activeMovie.id}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-white px-3.5 text-xs font-semibold text-black transition-colors hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                    <span>Play</span>
                  </Link>
                  <Link
                    href={`/title/movie/${activeMovie.id}`}
                    className="inline-flex h-9 items-center rounded-[4px] border border-white/20 px-3 text-xs font-semibold text-white transition-colors hover:bg-[#232b26] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
                  >
                    MP4 &amp; Info
                  </Link>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-3.5 text-xs text-[#b3b3b3]">
                <span>
                  {sender.trim() ? `With warmth, ${sender.trim()}` : "With warmth from Reel"}
                </span>
                <span className="font-mono text-[0.7rem] text-[#D8B979]/85">
                  DEC · EDITION
                </span>
              </div>
            </div>
          </article>

          {/* Interactive Card Composer */}
          <div className="rounded-[8px] border border-white/10 bg-[#161917] p-5 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-[0.1em] text-[#b3b3b3]">
                1. Card Illustration
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                {HOLIDAY_CARD_THEMES.map((theme) => {
                  const selected = theme.id === themeId;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() => handleSelectTheme(theme.id)}
                      className={`group overflow-hidden rounded-[6px] border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979] ${
                        selected
                          ? "border-[#D8B979] bg-[#1d2621]"
                          : "border-white/10 bg-[#121513] hover:border-white/30"
                      }`}
                    >
                      <div className="relative aspect-[16/10] w-full overflow-hidden">
                        <Image
                          src={theme.image}
                          alt={theme.name}
                          fill
                          sizes="160px"
                          className="object-cover"
                        />
                      </div>
                      <p className="truncate px-2 py-1.5 text-[0.7rem] font-semibold text-white">
                        {theme.name}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="holiday-card-movie"
                className="block text-xs font-semibold uppercase tracking-[0.1em] text-[#b3b3b3]"
              >
                2. Pair Christmas Movie
              </label>
              <select
                id="holiday-card-movie"
                value={activeMovie.id}
                onChange={(e) => setSelectedMovieId(Number(e.target.value))}
                className="h-10 w-full rounded-[4px] border border-white/15 bg-[#101311] px-3 text-sm text-white focus:border-[#D8B979] focus:outline-none"
              >
                {movies.map((movie) => (
                  <option key={movie.id} value={movie.id}>
                    {movie.title} ({movie.year})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="holiday-card-to"
                  className="block text-xs font-semibold uppercase tracking-[0.1em] text-[#b3b3b3]"
                >
                  To
                </label>
                <input
                  id="holiday-card-to"
                  type="text"
                  maxLength={48}
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="Recipient name"
                  className="h-10 w-full rounded-[4px] border border-white/15 bg-[#101311] px-3 text-sm text-white placeholder:text-white/35 focus:border-[#D8B979] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="holiday-card-from"
                  className="block text-xs font-semibold uppercase tracking-[0.1em] text-[#b3b3b3]"
                >
                  From
                </label>
                <input
                  id="holiday-card-from"
                  type="text"
                  maxLength={48}
                  value={sender}
                  onChange={(e) => setSender(e.target.value)}
                  placeholder="Your name"
                  className="h-10 w-full rounded-[4px] border border-white/15 bg-[#101311] px-3 text-sm text-white placeholder:text-white/35 focus:border-[#D8B979] focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="holiday-card-note"
                  className="text-xs font-semibold uppercase tracking-[0.1em] text-[#b3b3b3]"
                >
                  3. Holiday Note
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {HOLIDAY_GREETING_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePreset(preset.id)}
                      className="rounded-[4px] border border-white/15 bg-[#101311] px-2 py-1 text-[0.6875rem] font-medium text-[#b3b3b3] hover:border-[#D8B979]/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                id="holiday-card-note"
                rows={3}
                maxLength={240}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full rounded-[4px] border border-white/15 bg-[#101311] p-3 text-sm text-white placeholder:text-white/35 focus:border-[#D8B979] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-[4px] bg-[#9E1B24] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#b5222c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
              >
                {copied ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{copied ? "Card & Link Copied" : "Copy Holiday Card Link"}</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-[4px] border border-[#D8B979]/35 bg-[#19231d] px-4 text-xs font-semibold text-[#F4E7C8] transition-colors hover:border-[#D8B979]/65 hover:bg-[#223028] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8B979]"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>Print Card</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
