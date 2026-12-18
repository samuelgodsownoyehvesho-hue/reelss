"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import {
  dedupeNollywoodTitles,
  NOLLYWOOD_SORTS,
  NOLLYWOOD_SUBGENRES,
  type NollywoodMediaType,
  type NollywoodSort,
} from "@/lib/nollywood-utils";
import { TitleCard } from "./title-card";

interface NollywoodBrowserProps {
  initialItems: NormalizedTitle[];
  initialTotalCount: number;
  initialHasMore: boolean;
}

export function NollywoodBrowser({
  initialItems,
  initialTotalCount,
  initialHasMore,
}: NollywoodBrowserProps) {
  const [items, setItems] = useState<NormalizedTitle[]>(initialItems);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [totalCount, setTotalCount] = useState(initialTotalCount);
  const [mediaType, setMediaType] = useState<NollywoodMediaType>("movie");
  const [sort, setSort] = useState<NollywoodSort>("Hottest");
  const [subGenre, setSubGenre] = useState<string>("All");
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NormalizedTitle[] | null>(null);
  const [searching, setSearching] = useState(false);
  const isInitialRender = useRef(true);

  useEffect(() => {
    if (isInitialRender.current) {
      isInitialRender.current = false;
      return;
    }

    const controller = new AbortController();
    setLoadingPage(true);

    const params = new URLSearchParams({
      page: "1",
      perPage: "24",
      sort,
      type: mediaType,
      genre: subGenre,
    });

    fetch(`/api/nollywood?${params.toString()}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            items?: NormalizedTitle[];
            hasMore?: boolean;
            totalCount?: number;
          } | null
        ) => {
          if (controller.signal.aborted || !data) return;
          setItems(data.items ?? []);
          setPage(1);
          setHasMore(Boolean(data.hasMore));
          setTotalCount(data.totalCount ?? (data.items?.length || 0));
        }
      )
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingPage(false);
        }
      });

    return () => controller.abort();
  }, [mediaType, sort, subGenre]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then(
          (
            data: {
              results?: Array<{
                id: string | number;
                subjectId?: string;
                type: "movie" | "tv";
                title: string;
                year: string;
                poster: string | null;
              }>;
            } | null
          ) => {
            if (controller.signal.aborted || !data?.results) return;
            const mapped: NormalizedTitle[] = data.results.map((r, idx) => ({
              id: typeof r.id === "number" ? r.id : 100000 + idx,
              subjectId: r.subjectId || String(r.id),
              imdbId: null,
              type: r.type,
              title: r.title,
              year: r.year || "",
              rating: 0,
              category: "nollywood",
              overview: "",
              backdrop: r.poster,
              poster: r.poster,
              genres: [{ id: 990, name: "Nollywood" }],
            }));
            setSearchResults(mapped);
          }
        )
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearching(false);
          }
        });
    }, 320);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    const nextPage = page + 1;
    try {
      const params = new URLSearchParams({
        page: String(nextPage),
        perPage: "24",
        sort,
        type: mediaType,
        genre: subGenre,
      });
      const res = await fetch(`/api/nollywood?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        items?: NormalizedTitle[];
        hasMore?: boolean;
        totalCount?: number;
      };
      const incoming = data.items ?? [];
      setItems((prev) => dedupeNollywoodTitles([...prev, ...incoming]));
      setPage(nextPage);
      setHasMore(Boolean(data.hasMore) && incoming.length > 0);
      if (data.totalCount) {
        setTotalCount(data.totalCount);
      }
    } finally {
      setLoadingMore(false);
    }
  };

  const activeItems = searchResults !== null ? searchResults : items;
  const formattedTotal =
    totalCount >= 50000
      ? "54,000+"
      : totalCount > 0
        ? totalCount.toLocaleString()
        : `${items.length}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-[8px] border border-white/10 bg-[#181818] p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Nollywood format"
              className="inline-flex items-center gap-1 rounded-[6px] bg-[#121212] p-1 ring-1 ring-white/10"
            >
              {[
                { id: "movie" as const, label: "Movies" },
                { id: "tv" as const, label: "TV Series" },
                { id: "all" as const, label: "All" },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMediaType(tab.id)}
                  aria-pressed={mediaType === tab.id}
                  className={`h-8 rounded-[4px] px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                    mediaType === tab.id
                      ? "bg-[#E50914] text-white"
                      : "text-[#b3b3b3] hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Nollywood sort order"
              className="inline-flex items-center gap-1 rounded-[6px] bg-[#121212] p-1 ring-1 ring-white/10"
            >
              {NOLLYWOOD_SORTS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSort(opt.id)}
                  aria-pressed={sort === opt.id}
                  className={`h-8 rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                    sort === opt.id
                      ? "bg-white text-black"
                      : "text-[#b3b3b3] hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full lg:max-w-sm">
            <label htmlFor="nollywood-search-input" className="sr-only">
              Search Nollywood movies and series
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#b3b3b3]"
              aria-hidden="true"
            />
            <input
              id="nollywood-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any Nollywood movie, actor, Yoruba..."
              className="h-10 w-full rounded-[6px] border border-white/15 bg-[#121212] pl-9 pr-9 text-xs text-white placeholder:text-[#8c8c8c] focus:border-white/40 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear Nollywood search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#b3b3b3] hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Nollywood subgenres">
            {NOLLYWOOD_SUBGENRES.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setSubGenre(g.id)}
                aria-pressed={subGenre === g.id}
                className={`h-8 rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  subGenre === g.id
                    ? "bg-emerald-600 text-white"
                    : "bg-[#222222] text-[#c7c7c7] hover:bg-[#2c2c2c] hover:text-white"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          <p className="text-xs text-[#b3b3b3] tabular-nums">
            {searchResults !== null
              ? `${searchResults.length} matching results`
              : `Showing ${items.length} of ${formattedTotal} Nollywood titles`}
          </p>
        </div>
      </div>

      {loadingPage || searching ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-[#E50914]" aria-label="Loading Nollywood catalog" />
        </div>
      ) : activeItems.length === 0 ? (
        <div className="rounded-[8px] bg-[#181818] p-12 text-center ring-1 ring-white/10 space-y-3">
          <p className="text-base font-medium text-white">
            No Nollywood titles matched this filter
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSubGenre("All");
              setMediaType("movie");
              setSort("Hottest");
            }}
            className="inline-flex h-9 items-center rounded-[4px] bg-white px-4 text-xs font-semibold text-black hover:bg-white/85"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {activeItems.map((item, idx) => (
              <TitleCard
                key={`${item.type}:${item.subjectId || item.id}`}
                item={item}
                variant="portrait"
                priority={idx < 6}
                subLabel={item.genres[0]?.name || "Nollywood"}
              />
            ))}
          </div>

          {searchResults === null && hasMore && (
            <div className="flex justify-center pt-4">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="inline-flex h-11 items-center gap-2 rounded-[6px] bg-[#E50914] px-6 text-sm font-semibold text-white hover:bg-[#c80812] disabled:opacity-60 transition-colors"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Loading more Nollywood movies...</span>
                  </>
                ) : (
                  <span>Load More Nollywood Titles (Page {page + 1})</span>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
