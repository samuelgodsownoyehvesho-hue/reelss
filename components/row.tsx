"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { TitleCard } from "./title-card";

interface RowProps {
  title: string;
  items: NormalizedTitle[];
  href?: string;
  priorityCount?: number;
  variant?: "portrait" | "landscape";
  progressByKey?: Record<
    string,
    { ratio: number; subLabel?: string; watchHref?: string }
  >;
}

export function Row({
  title,
  items,
  href,
  priorityCount = 0,
  variant = "portrait",
  progressByKey,
}: RowProps) {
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

  if (items.length === 0) return null;

  const scrollByViewport = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(280, Math.round(el.clientWidth * 0.8)) * direction;
    el.scrollBy({ left: distance, behavior: "smooth" });
  };

  return (
    <section
      aria-label={title}
      className="group/row relative space-y-3 py-2"
    >
      <div className="flex items-baseline justify-between px-[4vw]">
        {href ? (
          <>
            <Link
              href={href}
              className="text-[1.1rem] font-medium text-[#b3b3b3] transition-colors duration-150 group-hover/row:text-white hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xs"
            >
              {title}
            </Link>
            <Link
              href={href}
              className="text-xs font-medium text-[#b3b3b3] transition-colors duration-150 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-xs"
            >
              Explore all &rarr;
            </Link>
          </>
        ) : (
          <h2 className="text-[1.1rem] font-medium text-[#b3b3b3] transition-colors duration-150 group-hover/row:text-white">
            {title}
          </h2>
        )}
      </div>

      <div className="relative">
        {canLeft && (
          <button
            type="button"
            onClick={() => scrollByViewport(-1)}
            aria-label={`Scroll ${title} left`}
            className="hidden md:flex absolute left-2 top-1/2 z-30 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-[#141414]/80 text-white opacity-0 shadow-lg ring-1 ring-white/15 transition-opacity duration-150 group-hover/row:opacity-100 hover:bg-[#141414] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
        )}

        <div
          ref={trackRef}
          className="no-scrollbar flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-[4vw] py-2"
        >
          {items.map((item, idx) => {
            const pKey = `${item.type}:${item.subjectId || item.id}`;
            const prog = progressByKey?.[pKey] ?? progressByKey?.[`${item.type}:${item.id}`];
            return (
              <div
                key={pKey}
                className={
                  variant === "portrait"
                    ? "w-[42vw] sm:w-[24vw] md:w-[18vw] lg:w-[14vw] xl:w-[12.5vw] shrink-0 snap-start"
                    : "w-[62vw] sm:w-[32vw] md:w-[24vw] lg:w-[19vw] xl:w-[16vw] shrink-0 snap-start"
                }
              >
                <TitleCard
                  item={item}
                  variant={variant}
                  priority={idx < priorityCount}
                  progressRatio={prog?.ratio}
                  subLabel={prog?.subLabel}
                  watchHref={prog?.watchHref}
                />
              </div>
            );
          })}
        </div>

        {canRight && (
          <button
            type="button"
            onClick={() => scrollByViewport(1)}
            aria-label={`Scroll ${title} right`}
            className="hidden md:flex absolute right-2 top-1/2 z-30 -translate-y-1/2 h-11 w-11 items-center justify-center rounded-full bg-[#141414]/80 text-white opacity-0 shadow-lg ring-1 ring-white/15 transition-opacity duration-150 group-hover/row:opacity-100 hover:bg-[#141414] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
