import type { Metadata } from "next";
import { Suspense } from "react";
import { searchLocalCatalog } from "@/lib/search";
import { SearchClient } from "@/components/search-client";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Search",
  description: "Search movies and TV series on Reel.",
};

interface SearchPageProps {
  searchParams: Promise<{ q?: string; category?: string }>;
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const { q = "", category } = await searchParams;
  const initial = await searchLocalCatalog({
    query: q,
    category: category ?? null,
    limit: 40,
    offset: 0,
  });

  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#141414]" />}>
      <SearchClient
        initialQuery={q}
        initialCategory={category ?? ""}
        initialResults={initial.results}
        initialHasMore={initial.hasMore}
        fallbackTrending={initial.fallbackTrending}
      />
    </Suspense>
  );
}
