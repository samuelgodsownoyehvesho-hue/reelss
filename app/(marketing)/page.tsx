import Link from "next/link";
import { Suspense } from "react";
import { getCachedPlayableTitleKeys, getHomeCatalog } from "@/lib/tmdb";
import { Billboard } from "@/components/billboard";
import { ContinueWatchingRow } from "@/components/continue-watching-row";
import { PlayableFilterBar } from "@/components/playable-filter-bar";
import { Row } from "@/components/row";
import { TopTenRow } from "@/components/top-ten-row";
import { ChristmasShowcase } from "@/components/christmas-showcase";

export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams: Promise<{ playable?: string; refresh?: string }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const { playable, refresh } = await searchParams;
  const playableOnly = playable === "1" || playable === "true";

  const [catalog, playableKeys] = await Promise.all([
    getHomeCatalog({ forceRefresh: Boolean(refresh) }),
    Promise.resolve(getCachedPlayableTitleKeys()),
  ]);

  const compactRowItem = <
    T extends {
      type: "movie" | "tv";
      id: number;
      overview?: string;
      genres?: Array<{ id: number; name: string }>;
    },
  >(
    item: T
  ): T => ({
    ...item,
    overview: "",
    genres: [],
  });

  const filterByPlayable = <
    T extends {
      type: "movie" | "tv";
      id: number;
      overview?: string;
      genres?: Array<{ id: number; name: string }>;
    },
  >(
    list: T[]
  ): T[] => {
    const filtered = playableOnly
      ? list.filter((item) => playableKeys.has(`${item.type}:${item.id}`))
      : list;
    return filtered.map(compactRowItem);
  };

  const trending = filterByPlayable(catalog.trending);
  const newReleases = filterByPlayable(catalog.newReleases);
  const topTen = filterByPlayable(catalog.topTen);
  const christmasMovies = playableOnly
    ? catalog.christmas.filter((item) => playableKeys.has(`${item.type}:${item.id}`))
    : catalog.christmas;
  const genreRows = catalog.genreRows
    .map((g) => ({ ...g, items: filterByPlayable(g.items) }))
    .filter((g) => g.items.length > 0);

  const hasAnyVisible =
    christmasMovies.length > 0 ||
    trending.length > 0 ||
    newReleases.length > 0 ||
    topTen.length > 0 ||
    genreRows.length > 0;

  return (
    <div className="pb-8">
      <Billboard titles={catalog.billboard} />

      <div className="relative z-20 mt-4 sm:-mt-6 space-y-6">
        <Suspense fallback={null}>
          <PlayableFilterBar
            playableOnly={playableOnly}
            cachedPlayableCount={playableKeys.size}
          />
        </Suspense>

        {!playableOnly && <ContinueWatchingRow />}

        {playableOnly && !hasAnyVisible ? (
          <section className="px-[4vw]">
            <div className="rounded-[8px] bg-[#181818] px-6 py-12 text-center ring-1 ring-white/10">
              <p className="text-base font-medium text-white">
                No cached playable sources yet
              </p>
              <p className="mt-1 text-sm text-[#b3b3b3]">
                Open any title to resolve and cache download sources, or switch
                back to view the full catalog.
              </p>
              <Link
                href="/"
                className="mt-5 inline-flex h-10 items-center rounded-[4px] bg-white px-5 text-sm font-semibold text-black hover:bg-white/85"
              >
                Show All Titles
              </Link>
            </div>
          </section>
        ) : (
          <>
            {christmasMovies.length > 0 && (
              <ChristmasShowcase movies={christmasMovies} />
            )}

            <Row
              title="Trending Now"
              items={trending}
              priorityCount={4}
              variant="portrait"
            />

            <Row
              title="New Releases"
              items={newReleases}
              variant="portrait"
            />

            <TopTenRow items={topTen} />

            {genreRows.map((genre) => (
              <Row
                key={genre.slug}
                title={genre.name}
                items={genre.items}
                href={`/genre/${genre.slug}`}
                variant="portrait"
              />
            ))}
          </>
        )}
      </div>
    </div>
  );
}
