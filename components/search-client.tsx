"use client";

import React, { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search as SearchIcon, Hash } from "lucide-react";
import type { SearchResultItem } from "@/lib/search";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { TitleCard } from "./title-card";

interface SearchClientProps {
  initialQuery: string;
  initialCategory?: string;
  initialResults: SearchResultItem[];
  initialHasMore?: boolean;
  fallbackTrending: SearchResultItem[];
}

function toCardItem(entry: SearchResultItem): NormalizedTitle {
  return {
    id: entry.id,
    imdbId: null,
    type: entry.type,
    title: entry.title,
    year: entry.year,
    rating: 0,
    category: entry.category,
    overview: "",
    backdrop: null,
    poster: entry.poster,
    genres: [],
  };
}

export function SearchClient({
  initialQuery,
  initialCategory = "",
  initialResults,
  initialHasMore = false,
  fallbackTrending,
}: SearchClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? initialQuery;

  const [input, setInput] = useState(urlQuery);
  const [rawIdInput, setRawIdInput] = useState("");
  const [results, setResults] = useState<SearchResultItem[]>(initialResults);
  const [trending, setTrending] = useState<SearchResultItem[]>(fallbackTrending);
  const [loading, setLoading] = useState(false);

  // Debounced search (400ms)
  useEffect(() => {
    const trimmed = input.trim();
    const timer = setTimeout(() => {
      if (trimmed.length < 2) {
        setResults([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      const params = new URLSearchParams({ q: trimmed, limit: "40" });

      fetch(`/api/search?${params.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { results?: SearchResultItem[]; fallbackTrending?: SearchResultItem[] } | null) => {
          setResults(data?.results ?? []);
          if (data?.fallbackTrending && data.fallbackTrending.length > 0) {
            setTrending(data.fallbackTrending);
          }
        })
        .catch(() => {
          setResults([]);
        })
        .finally(() => {
          setLoading(false);
        });
    }, 400);

    return () => clearTimeout(timer);
  }, [input]);

  const handleRawIdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = rawIdInput.trim();
    if (!cleanId) return;
    if (/^tt\d{5,10}$/.test(cleanId)) {
      router.push(`/title/movie/${cleanId}`);
    } else if (/^\d+$/.test(cleanId)) {
      router.push(`/title/movie/${cleanId}`);
    }
  };

  return (
    <div className="min-h-dvh bg-[#141414] text-white px-4 py-8 space-y-10 max-w-7xl mx-auto">
      {/* Search Header */}
      <div className="space-y-6">
        <h1 className="text-3xl font-extrabold">Search Movies & TV</h1>

        <div className="flex flex-col md:flex-row gap-4">
          <div className="relative flex-1">
            <SearchIcon className="absolute left-4 top-3.5 h-5 w-5 text-white/40" />
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search by title (e.g. Furiosa, Inception)..."
              className="w-full rounded-xl bg-[#1f1f1f] pl-12 pr-4 py-3 text-sm text-white placeholder-white/40 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
            />
          </div>

          <form onSubmit={handleRawIdSubmit} className="relative flex w-full md:w-80">
            <Hash className="absolute left-4 top-3.5 h-5 w-5 text-white/40" />
            <input
              type="text"
              value={rawIdInput}
              onChange={(e) => setRawIdInput(e.target.value)}
              placeholder="Paste TMDB or IMDb ID..."
              className="w-full rounded-xl bg-[#1f1f1f] pl-12 pr-24 py-3 text-sm text-white placeholder-white/40 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
            />
            <button
              type="submit"
              className="absolute right-1 top-1 bottom-1 px-4 rounded-lg bg-[#E50914] text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
            >
              Go to ID
            </button>
          </form>
        </div>
      </div>

      {/* Results Grid */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold">
          {loading ? "Searching..." : results.length > 0 ? `Results (${results.length})` : input.length >= 2 ? "No results found" : "Trending & Popular"}
        </h2>

        {results.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {results.map((item) => (
              <TitleCard key={`${item.type}-${item.id}`} item={toCardItem(item)} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {trending.map((item) => (
              <TitleCard key={`${item.type}-${item.id}`} item={toCardItem(item)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
