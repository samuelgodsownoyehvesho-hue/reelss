"use client";

import React, { useTransition } from "react";
import { RotateCw } from "lucide-react";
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
  const [isPending, startTransition] = useTransition();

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

  const handleRefresh = () => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("refresh", String(Date.now()));
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
      router.refresh();
    });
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

      <button
        type="button"
        onClick={handleRefresh}
        disabled={isPending}
        aria-label="Refresh movie and series recommendations"
        className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-[#181818] px-3.5 text-xs font-semibold text-white ring-1 ring-white/15 hover:bg-[#262626] disabled:opacity-60 whitespace-nowrap transition-colors"
      >
        <RotateCw
          className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`}
          aria-hidden="true"
        />
        <span>{isPending ? "Refreshing..." : "Refresh Picks"}</span>
      </button>
    </div>
  );
}
