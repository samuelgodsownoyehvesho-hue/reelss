"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

interface PlayableFilterBarProps {
  playableOnly: boolean;
  cachedPlayableCount: number;
}

export function PlayableFilterBar({
  playableOnly,
  cachedPlayableCount,
}: PlayableFilterBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const toggle = (next: boolean) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next) {
      params.set("playable", "1");
    } else {
      params.delete("playable");
    }
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-[4vw]">
      <div
        role="group"
        aria-label="Availability filter"
        className="inline-flex items-center gap-1 rounded-[6px] bg-[#181818] p-1 ring-1 ring-white/10"
      >
        <button
          type="button"
          onClick={() => toggle(false)}
          aria-pressed={!playableOnly}
          className={`h-8 rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
            !playableOnly
              ? "bg-white text-black"
              : "text-[#b3b3b3] hover:text-white"
          }`}
        >
          All Titles
        </button>
        <button
          type="button"
          onClick={() => toggle(true)}
          aria-pressed={playableOnly}
          className={`h-8 rounded-[4px] px-3 text-xs font-medium whitespace-nowrap transition-colors tabular-nums ${
            playableOnly
              ? "bg-[#E50914] text-white"
              : "text-[#b3b3b3] hover:text-white"
          }`}
        >
          Playable only ({cachedPlayableCount})
        </button>
      </div>
    </div>
  );
}
