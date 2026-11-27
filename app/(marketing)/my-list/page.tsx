"use client";

import Link from "next/link";
import { useWatchlist } from "@/components/watchlist-provider";
import { TitleCard } from "@/components/title-card";

export default function MyListPage() {
  const { items, loading } = useWatchlist();

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-[4vw] pb-16 pt-24">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-bold text-white sm:text-3xl">My List</h1>
        {!loading && items.length > 0 && (
          <span className="text-sm text-[#b3b3b3] tabular-nums">
            {items.length} {items.length === 1 ? "title" : "titles"}
          </span>
        )}
      </div>

      {loading && (
        <div
          aria-busy="true"
          className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
        >
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="aspect-[2/3] w-full animate-pulse rounded-[4px] bg-[#181818]"
            />
          ))}
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="rounded-[8px] bg-[#181818] px-6 py-16 text-center ring-1 ring-white/10">
          <h2 className="text-lg font-semibold text-white">
            Your list is empty
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[#b3b3b3]">
            Add movies and series with the + button to save them for quick
            access on this device.
          </p>
          <Link
            href="/"
            className="mt-6 inline-flex h-10 items-center rounded-[4px] bg-white px-5 text-sm font-semibold text-black hover:bg-white/85"
          >
            Browse Catalog
          </Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.map((item, idx) => (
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
