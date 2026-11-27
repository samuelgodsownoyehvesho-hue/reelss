"use client";

import React from "react";
import Link from "next/link";
import { Check, Download, Play, Plus } from "lucide-react";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { useWatchlist } from "./watchlist-provider";

interface DetailActionsProps {
  item: NormalizedTitle;
}

export function DetailActions({ item }: DetailActionsProps) {
  const { isSaved, toggleItem } = useWatchlist();
  const saved = isSaved(item.type, item.id);

  return (
    <div className="flex flex-wrap items-center gap-3 pt-2">
      <Link
        href={`/watch/${item.type}/${item.id}`}
        className="inline-flex h-10 min-h-[40px] items-center justify-center gap-2 rounded-[4px] bg-white px-6 text-sm font-semibold text-black transition-colors duration-150 hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
      >
        <Play className="h-4 w-4 fill-current" aria-hidden="true" />
        <span>Play</span>
      </Link>

      <button
        type="button"
        onClick={() => void toggleItem(item)}
        className="inline-flex h-10 min-h-[40px] items-center justify-center gap-2 rounded-[4px] bg-[rgba(109,109,110,0.7)] px-5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[rgba(109,109,110,0.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
      >
        {saved ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Plus className="h-4 w-4" aria-hidden="true" />
        )}
        <span>{saved ? "In My List" : "My List"}</span>
      </button>

      <a
        href="#downloads"
        className="inline-flex h-10 min-h-[40px] items-center justify-center gap-2 rounded-[4px] bg-[#181818] px-5 text-sm font-semibold text-white ring-1 ring-white/25 transition-colors duration-150 hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>Download</span>
      </a>
    </div>
  );
}
