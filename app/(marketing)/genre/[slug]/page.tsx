import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getGenreBySlug, HOME_GENRES } from "@/lib/format";
import {
  getCachedPlayableTitleKeys,
  getGenreTitles,
  proxyTmdbPath,
} from "@/lib/tmdb";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { PlayableFilterBar } from "@/components/playable-filter-bar";
import { TitleCard } from "@/components/title-card";
import { SnowfallOverlay } from "@/components/snowfall-overlay";
import { ChristmasSuggestions } from "@/components/christmas-suggestions";
import { NollywoodBrowser } from "@/components/nollywood-browser";
import { CHRISTMAS_MOVIES } from "@/lib/christmas";
import { getNollywoodCatalogPage } from "@/lib/nollywood";

export const dynamic = "force-dynamic";

interface GenrePageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    playable?: string;
    refresh?: string;
  }>;
}

export async function generateMetadata({
  params,
}: GenrePageProps): Promise<Metadata> {
  const { slug } = await params;
  if (slug === "tv") {
    return {
      title: "TV Series",
      description: "Browse popular and trending television series on Reel.",
    };
  }
  const genre = getGenreBySlug(slug);
  if (!genre) {
    return { title: "Genre Not Found" };
  }
  return {
    title:
      slug === "christmas"
        ? "Holiday & Christmas Movie Selections"
        : `${genre.name} Movies & Series`,
    description:
      slug === "christmas"
        ? "Curated Christmas movie selections and direct MP4 downloads on Reel."
        : `Browse ${genre.name} movies and series on Reel.`,
  };
}

export default async function GenrePage({
  params,
  searchParams,
}: GenrePageProps) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { playable, refresh } = query;
  const playableOnly = playable === "1" || playable === "true";
  const forceRefresh = Boolean(refresh);
  const normalizedSlug = slug.toLowerCase();
  const isTvHub = normalizedSlug === "tv";
  const isChristmasHub = normalizedSlug === "christmas";
  const isNollywoodHub = normalizedSlug === "nollywood";
  const genre = isTvHub ? null : getGenreBySlug(normalizedSlug);

  if (!isTvHub && !genre) {
    notFound();
  }

  let items: NormalizedTitle[] = [];
  let nollywoodInitial: Awaited<ReturnType<typeof getNollywoodCatalogPage>> | null = null;

  if (isNollywoodHub) {
    nollywoodInitial = await getNollywoodCatalogPage({
      page: 1,
      perPage: 24,
      sort: "Hottest",
      mediaType: "movie",
      forceRefresh,
    });
    items = nollywoodInitial.items;
  } else if (isTvHub) {
    const payload = (await proxyTmdbPath(
      "tv/popular",
      forceRefresh ? { refresh: "1" } : {},
      300
    )) as {
      results?: NormalizedTitle[];
    };
    items = payload.results ?? [];
  } else if (genre) {
    items = await getGenreTitles(
      genre.movieGenreId,
      genre.tvGenreId,
      genre.slug,
      { forceRefresh }
    );
  }

  const playableKeys = await getCachedPlayableTitleKeys();
  const visibleItems = playableOnly
    ? items.filter((item) => playableKeys.has(`${item.type}:${item.id}`))
    : items;

  const heading = isTvHub
    ? "TV Series"
    : isNollywoodHub
      ? "Nollywood Cinema"
      : isChristmasHub
        ? "Holiday & Christmas Cinema"
        : genre?.name ?? "Genre";

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-[4vw] pb-16 pt-24">
      {isChristmasHub && (
        <section
          aria-label="Winter Cinema Header"
          className="relative overflow-hidden rounded-[8px] border border-[#D8B979]/25 bg-gradient-to-br from-[#121c17] via-[#161515] to-[#1d1213] p-6 sm:p-8"
        >
          <SnowfallOverlay density={22} className="opacity-70" />
          <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-5">
              <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-[8px] border border-[#D8B979]/45 bg-[#101412] shadow-xl shadow-black/60 sm:h-28 sm:w-28">
                <Image
                  src="/christmas/santa-claus.jpg"
                  alt="Santa Claus holding a golden cinema film reel"
                  fill
                  sizes="112px"
                  priority
                  className="object-cover object-top"
                />
              </div>
              <div className="max-w-2xl space-y-2">
                <p className="text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-[#D8B979]">
                  December Seasonal Program
                </p>
                <h1 className="font-display text-3xl font-semibold tracking-tight text-white sm:text-5xl">
                  {heading}
                </h1>
                <p className="text-sm leading-relaxed text-[#d6d6d6]">
                  Santa&apos;s December movie selections—indexed for instant streaming and clean MP4 downloads on phone and desktop players.
                </p>
              </div>
            </div>
            <a
              href="#christmas-selections"
              className="inline-flex h-10 w-fit shrink-0 items-center justify-center rounded-[4px] bg-[#9E1B24] px-4 text-xs font-semibold text-white ring-1 ring-[#D8B979]/35 transition-colors hover:bg-[#b5222c]"
            >
              Browse Christmas Selections
            </a>
          </div>
        </section>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {!isChristmasHub && (
          <h1 className="text-2xl font-bold text-white sm:text-3xl">
            {heading}
          </h1>
        )}

        <nav aria-label="Genres" className="flex flex-wrap items-center gap-2">
          <Link
            href="/genre/nollywood"
            className={`inline-flex h-9 items-center rounded-[4px] px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
              isNollywoodHub
                ? "bg-emerald-600 text-white"
                : "bg-[#122019] text-emerald-400 hover:bg-[#1a3025]"
            }`}
          >
            Nollywood
          </Link>
          <Link
            href="/genre/christmas"
            className={`inline-flex h-9 items-center rounded-[4px] px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
              isChristmasHub
                ? "bg-[#9E1B24] text-white ring-1 ring-[#D8B979]/40"
                : "bg-[#161e1a] text-[#D8B979] hover:bg-[#223028]"
            }`}
          >
            Holiday
          </Link>
          <Link
            href="/genre/tv"
            className={`inline-flex h-9 items-center rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
              isTvHub
                ? "bg-[#E50914] text-white"
                : "bg-[#181818] text-[#b3b3b3] hover:bg-[#2a2a2a] hover:text-white"
            }`}
          >
            TV Series
          </Link>
          {HOME_GENRES.map((g) => {
            const active = genre?.slug === g.slug;
            return (
              <Link
                key={g.slug}
                href={`/genre/${g.slug}`}
                className={`inline-flex h-9 items-center rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-[#E50914] text-white"
                    : "bg-[#181818] text-[#b3b3b3] hover:bg-[#2a2a2a] hover:text-white"
                }`}
              >
                {g.name}
              </Link>
            );
          })}
        </nav>
      </div>

      {isChristmasHub && (
        <div id="christmas-selections" className="-mx-[4vw]">
          <ChristmasSuggestions
            movies={CHRISTMAS_MOVIES}
            showViewAllLink={false}
          />
        </div>
      )}

      {isNollywoodHub && nollywoodInitial ? (
        <NollywoodBrowser
          initialItems={nollywoodInitial.items}
          initialTotalCount={nollywoodInitial.totalCount}
          initialHasMore={nollywoodInitial.hasMore}
        />
      ) : (
        <>
          <div className="-mx-[4vw]">
            <Suspense fallback={null}>
              <PlayableFilterBar
                playableOnly={playableOnly}
                cachedPlayableCount={playableKeys.size}
              />
            </Suspense>
          </div>

          {visibleItems.length === 0 ? (
            <div className="rounded-[8px] bg-[#181818] p-12 text-center ring-1 ring-white/10 space-y-3">
              <p className="text-base font-medium text-white">
                {playableOnly
                  ? `No cached playable titles in ${heading} yet`
                  : `No titles found in ${heading}`}
              </p>
              {playableOnly && (
                <Link
                  href={`/genre/${slug}`}
                  className="inline-flex h-9 items-center rounded-[4px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/85"
                >
                  Show All Titles
                </Link>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {visibleItems.map((item, idx) => (
                <TitleCard
                  key={`${item.type}:${item.subjectId || item.id}`}
                  item={item}
                  variant="portrait"
                  priority={idx < 4}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
