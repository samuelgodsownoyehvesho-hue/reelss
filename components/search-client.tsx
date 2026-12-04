"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Hash, Loader2, Search as SearchIcon } from "lucide-react";
import type { SearchResultItem } from "@/lib/search";
import type { MovieboxLinkItem } from "@/lib/moviebox";
import { resolveTmdbImage } from "@/lib/images";
import { preflightAndTriggerDownload } from "@/lib/client-download";
import { buildSafeMediaDownloadFilename } from "@/lib/series-utils";

interface SearchCardItem {
  id: number | string;
  subjectId?: string;
  type: "movie" | "tv";
  title: string;
  year: string;
  poster: string | null;
  category?: string;
}

interface SearchClientProps {
  initialQuery: string;
  initialCategory?: string;
  initialResults: SearchResultItem[];
  initialHasMore?: boolean;
  fallbackTrending: SearchResultItem[];
}

interface CardResolveState {
  status: "idle" | "resolving" | "ready" | "error";
  link?: MovieboxLinkItem;
  error?: string;
}

export function SearchClient({
  initialQuery,
  initialResults,
  fallbackTrending,
}: SearchClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? initialQuery;

  const [input, setInput] = useState(urlQuery);
  useEffect(() => {
    setInput(urlQuery);
  }, [urlQuery]);

  const [rawIdInput, setRawIdInput] = useState("");
  const [results, setResults] = useState<SearchCardItem[]>(initialResults);
  const [trending] = useState<SearchCardItem[]>(fallbackTrending);
  const [loading, setLoading] = useState(false);
  const [cardStates, setCardStates] = useState<Record<string, CardResolveState>>(
    {}
  );
  const cardStatesRef = useRef(cardStates);
  cardStatesRef.current = cardStates;
  const inflightKeysRef = useRef<Set<string>>(new Set());

  // Debounced MovieBox search (350ms) with AbortController
  useEffect(() => {
    const trimmed = input.trim();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (trimmed.length < 2) {
        setResults([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      const params = new URLSearchParams({ q: trimmed });

      fetch(`/api/search?${params.toString()}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { results?: SearchCardItem[] } | null) => {
          if (!controller.signal.aborted) {
            setResults(data?.results ?? []);
          }
        })
        .catch((err: unknown) => {
          if (err instanceof Error && err.name === "AbortError") return;
          setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input]);

  const handleRawIdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = rawIdInput.trim();
    if (!cleanId) return;
    if (/^tt\d{5,10}$/.test(cleanId) || /^\d+$/.test(cleanId)) {
      router.push(`/title/movie/${cleanId}`);
    }
  };

  // Resolve smallest direct H.264 MP4 on pointerdown (4s budget, per interaction only)
  const resolveCardSmallestMp4 = async (item: SearchCardItem) => {
    const key = `${item.type}-${item.id}`;
    const current = cardStatesRef.current[key];
    if (
      inflightKeysRef.current.has(key) ||
      current?.status === "ready" ||
      current?.status === "resolving"
    ) {
      return;
    }

    inflightKeysRef.current.add(key);
    setCardStates((prev) => ({ ...prev, [key]: { status: "resolving" } }));

    const params = new URLSearchParams({
      type: item.type,
      id: String(item.id),
      title: item.title,
    });
    if (item.year) params.set("year", item.year);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(`/api/moviebox?${params.toString()}`, {
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => null)) as {
        links?: MovieboxLinkItem[];
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }

      const direct = (json?.links ?? []).find((l) => l.direct);
      if (!direct) {
        throw new Error("No direct MP4; open title");
      }

      setCardStates((prev) => ({
        ...prev,
        [key]: { status: "ready", link: direct },
      }));
    } catch (err: unknown) {
      setCardStates((prev) => ({
        ...prev,
        [key]: {
          status: "error",
          error:
            err instanceof Error && err.name === "AbortError"
              ? "Slow lookup — open title"
              : err instanceof Error
                ? err.message
                : "Unavailable",
        },
      }));
    } finally {
      clearTimeout(timer);
      inflightKeysRef.current.delete(key);
    }
  };

  const activeItems = results.length > 0 ? results : input.length >= 2 ? [] : trending;

  return (
    <div className="min-h-dvh bg-[#141414] text-white px-4 pt-24 pb-12 space-y-10 max-w-7xl mx-auto">
      {/* Search Header */}
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-extrabold">Search MovieBox</h1>
          <p className="text-sm text-white/60 mt-1">
            Search any movie or series and download the smallest H.264 MP4 in one click.
          </p>
        </div>

        <div className="flex flex-col md:flex-row gap-4">
          <div className="relative flex-1">
            <SearchIcon
              className="absolute left-4 top-3.5 h-5 w-5 text-white/40"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Search MovieBox titles"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search movies or TV (e.g. Fight Club, Stranger Things)..."
              className="w-full rounded-xl bg-[#1f1f1f] pl-12 pr-4 py-3 text-sm text-white placeholder-white/40 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
            />
          </div>

          <form onSubmit={handleRawIdSubmit} className="relative flex w-full md:w-80">
            <Hash
              className="absolute left-4 top-3.5 h-5 w-5 text-white/40"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="MovieBox, TMDB, or IMDb ID"
              value={rawIdInput}
              onChange={(e) => setRawIdInput(e.target.value)}
              placeholder="Enter ID (IMDb / MB)"
              className="w-full rounded-xl bg-[#1f1f1f] pl-12 pr-24 py-3 text-sm text-white placeholder-white/40 ring-1 ring-white/10 focus:outline-none focus:ring-2 focus:ring-[#E50914]"
            />
            <button
              type="submit"
              className="absolute right-1 top-1 bottom-1 px-4 rounded-lg bg-[#E50914] text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
            >
              Open ID
            </button>
          </form>
        </div>
      </div>

      {/* Results Grid */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold">
          {loading
            ? "Searching MovieBox..."
            : results.length > 0
              ? `Results (${results.length})`
              : input.length >= 2
                ? "No results found"
                : "Popular Titles"}
        </h2>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {activeItems.map((item) => {
            const key = `${item.type}-${item.id}`;
            const img = resolveTmdbImage(item.poster, "card", item.id);
            const hasRealTitle =
              Boolean(item.title?.trim()) &&
              !/^(Title #|IMDb |movie |tv |MovieBox(?: Release)?$)/i.test(item.title.trim());
            const hintParams = new URLSearchParams();
            if (hasRealTitle) hintParams.set("t", item.title.trim());
            if (item.year) hintParams.set("y", item.year.slice(0, 4));
            const hintQs = hintParams.toString();
            const detailHref = `/title/${item.type}/${item.id}${hintQs ? `?${hintQs}` : ""}`;
            const state = cardStates[key];

            return (
              <div
                key={key}
                className="flex flex-col rounded-xl bg-[#1a1a1a] overflow-hidden ring-1 ring-white/10"
              >
                <Link
                  href={detailHref}
                  className="relative aspect-[2/3] w-full overflow-hidden bg-[#181818] block group"
                  style={{ background: img.gradient }}
                >
                  {img.src ? (
                    <Image
                      src={img.src}
                      alt={item.title}
                      fill
                      sizes="(max-width: 640px) 46vw, (max-width: 1024px) 24vw, 200px"
                      referrerPolicy="no-referrer"
                      className="object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-end p-3">
                      <span className="text-xs font-bold text-white line-clamp-3">
                        {item.title}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent p-2.5">
                    <p className="truncate text-xs font-semibold text-white">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-white/65">
                      {item.year || (item.type === "tv" ? "Series" : "Movie")}
                    </p>
                  </div>
                </Link>

                <div className="p-2 bg-[#141414]">
                  {state?.status === "error" ? (
                    <Link
                      href={detailHref}
                      className="block w-full text-center text-[11px] font-medium text-amber-300 py-1.5 hover:underline"
                    >
                      {state.error}
                    </Link>
                  ) : state?.status === "ready" && state.link ? (
                    <a
                      href={state.link.downloadUrl}
                      download={buildSafeMediaDownloadFilename({
                        title: item.title,
                        tag: state.link.quality,
                        ext: "mp4",
                        type: item.type,
                      })}
                      onClick={(e) => {
                        e.preventDefault();
                        const readyLink = state.link;
                        if (!readyLink) return;
                        void preflightAndTriggerDownload({
                          url: readyLink.downloadUrl,
                          filename: buildSafeMediaDownloadFilename({
                            title: item.title,
                            tag: readyLink.quality,
                            ext: "mp4",
                            type: item.type,
                          }),
                        });
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#E50914] py-1.5 px-2 text-xs font-bold text-white hover:bg-[#c80812] transition-colors"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {state.link.quality} ({state.link.sizeLabel})
                      </span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void resolveCardSmallestMp4(item)}
                      disabled={state?.status === "resolving"}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 py-1.5 px-2 text-xs font-semibold text-white hover:bg-[#E50914] transition-colors disabled:opacity-70"
                    >
                      {state?.status === "resolving" ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          <span>Resolving...</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>1-Click MP4</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
