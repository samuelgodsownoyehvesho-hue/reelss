"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { TitleCard } from "./title-card";

interface TopTenRowProps {
  items: NormalizedTitle[];
}

export function TopTenRow({ items }: TopTenRowProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateScrollBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const nextLeft = el.scrollLeft > 8;
    const nextRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 8;
    setCanLeft((prev) => (prev === nextLeft ? prev : nextLeft));
    setCanRight((prev) => (prev === nextRight ? prev : nextRight));
  }, []);

  const scheduleUpdate = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      updateScrollBounds();
    });
  }, [updateScrollBounds]);

  useEffect(() => {
    updateScrollBounds();
    const el = trackRef.current;
    if (!el) return;
    el.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      el.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [items.length, updateScrollBounds, scheduleUpdate]);

  const topTen = items.slice(0, 10);
  if (topTen.length === 0) return null;

  const scrollByViewport = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(280, Math.round(el.clientWidth * 0.8)) * direction;
    el.scrollBy({ left: distance, behavior: "smooth" });
  };

  return (
    <section aria-label="Top 10 Today" className="group/row relative space-y-3 py-2">
      <div className="px-[4vw]">
        <h2 className="text-[1.1rem] font-medium text-[#b3b3b3] transition-colors duration-150 group-hover/row:text-white">
          Top 10 Today
        </h2>
      </div>

      <div className="relative">
        {canLeft && (
          <button
            type="button"
            onClick={() => scrollByViewport(-1)}
            aria-label="Scroll Top 10 Today left"
            className="hidden md:flex absolute left-2 top-1/2 z-30 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-[#141414]/80 text-white opacity-0 shadow-lg ring-1 ring-white/15 transition-opacity duration-150 group-hover/row:opacity-100 hover:bg-[#141414] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
        )}

        <div
          ref={trackRef}
          className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto px-[4vw] py-2"
        >
          {topTen.map((item, idx) => (
            <div
              key={`${item.type}:${item.subjectId || item.id}`}
              className="relative flex w-[210px] sm:w-[235px] shrink-0 snap-start items-end pl-[54px] sm:pl-[64px]"
            >
              <span
                aria-hidden="true"
                className="top-ten-numeral pointer-events-none absolute left-0 bottom-[-10px] z-0 select-none font-black leading-[0.82] tracking-tighter tabular-nums text-[128px] sm:text-[148px]"
              >
                {idx + 1}
              </span>
              <div className="relative z-10 w-full">
                <TitleCard item={item} variant="portrait" />
              </div>
            </div>
          ))}
        </div>

        {canRight && (
          <button
            type="button"
            onClick={() => scrollByViewport(1)}
            aria-label="Scroll Top 10 Today right"
            className="hidden md:flex absolute right-2 top-1/2 z-30 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-[#141414]/80 text-white opacity-0 shadow-lg ring-1 ring-white/15 transition-opacity duration-150 group-hover/row:opacity-100 hover:bg-[#141414] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
