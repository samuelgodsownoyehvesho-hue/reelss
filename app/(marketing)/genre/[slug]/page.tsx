import type { Metadata } from "next";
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

export const dynamic = "force-dynamic";

interface GenrePageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ playable?: string; refresh?: string }>;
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
    title: `${genre.name} Movies & Series`,
    description: `Browse ${genre.name} movies and series on Reel.`,
  };
}

export default async function GenrePage({
  params,
  searchParams,
}: GenrePageProps) {
  const [{ slug }, { playable, refresh }] = await Promise.all([
    params,
    searchParams,
  ]);
  const playableOnly = playable === "1" || playable === "true";
  const forceRefresh = Boolean(refresh);
  const isTvHub = slug.toLowerCase() === "tv";
  const genre = isTvHub ? null : getGenreBySlug(slug);

  if (!isTvHub && !genre) {
    notFound();
  }

  let items: NormalizedTitle[] = [];
  if (isTvHub) {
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

  const playableKeys = getCachedPlayableTitleKeys();
  const visibleItems = playableOnly
    ? items.filter((item) => playableKeys.has(`${item.type}:${item.id}`))
    : items;

  const heading = isTvHub ? "TV Series" : genre?.name ?? "Genre";

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-[4vw] pb-16 pt-24">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold text-white sm:text-3xl">
          {heading}
        </h1>

        <nav aria-label="Genres" className="flex flex-wrap items-center gap-2">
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
              key={`${item.type}:${item.id}`}
              item={item}
              variant="portrait"
              priority={idx < 4}
            />
          ))}
        </div>
      )}
    </div>
  );
}
