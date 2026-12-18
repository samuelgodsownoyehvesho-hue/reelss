"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, Play, Plus } from "lucide-react";
import { resolveTmdbImage } from "@/lib/images";
import { formatStarRating } from "@/lib/format";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { useWatchlist } from "./watchlist-provider";
import { HoverPreview } from "./hover-preview";

interface TitleCardProps {
  item: NormalizedTitle;
  variant?: "landscape" | "portrait";
  priority?: boolean;
  progressRatio?: number;
  subLabel?: string;
  watchHref?: string;
}

export const TitleCard = React.memo(function TitleCard({
  item,
  variant = "portrait",
  priority = false,
  progressRatio,
  subLabel,
  watchHref,
}: TitleCardProps) {
  const { isSaved, toggleItem } = useWatchlist();
  const saved = isSaved(item.type, item.id);
  const cardRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [previewRect, setPreviewRect] = useState<DOMRect | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const imagePath =
    variant === "portrait" ? item.poster : item.backdrop || item.poster;
  const routeId = item.subjectId || item.id;
  const img = resolveTmdbImage(imagePath, "card", routeId);
  const activeSrc = imgFailed ? null : img.src;
  const detailHref = `/title/${item.type}/${routeId}`;
  const playTarget = watchHref || `/watch/${item.type}/${routeId}`;

  const clearTimers = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    setImgFailed(false);
  }, [imagePath]);

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, []);

  useEffect(() => {
    if (!previewRect) return;
    const onScroll = () => {
      clearTimers();
      setPreviewRect(null);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, [previewRect]);

  const handleMouseEnter = () => {
    if (variant === "portrait") return;
    if (
      typeof window === "undefined" ||
      window.innerWidth < 1024 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    clearTimers();
    hoverTimerRef.current = setTimeout(() => {
      if (cardRef.current) {
        setPreviewRect(cardRef.current.getBoundingClientRect());
      }
    }, 320);
  };

  const handleMouseLeave = () => {
    clearTimers();
    closeTimerRef.current = setTimeout(() => {
      setPreviewRect(null);
    }, 100);
  };

  const handlePreviewEnter = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handlePreviewLeave = () => {
    clearTimers();
    setPreviewRect(null);
  };

  return (
    <div
      ref={cardRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="group/card relative shrink-0"
    >
      <div
        className={`relative w-full overflow-hidden rounded-[4px] bg-[#181818] transition-transform duration-[180ms] ease-[cubic-bezier(0.2,0,0.2,1)] motion-safe:group-hover/card:scale-[1.04] group-hover/card:z-20 ${
          variant === "portrait" ? "aspect-[2/3]" : "aspect-video"
        }`}
        style={{ background: img.gradient }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] bg-[#E50914] opacity-0 transition-opacity duration-[180ms] group-hover/card:opacity-100 group-focus-within/card:opacity-100"
        />

        <Link
          href={detailHref}
          aria-label={item.title}
          className="relative block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] focus-visible:ring-offset-2 focus-visible:ring-offset-[#141414] rounded-[4px]"
        >
          {activeSrc ? (
            <Image
              src={activeSrc}
              alt={item.title}
              width={variant === "portrait" ? 342 : 608}
              height={variant === "portrait" ? 513 : 342}
              priority={priority}
              loading={priority ? undefined : "lazy"}
              sizes={
                variant === "portrait"
                  ? "(max-width: 640px) 44vw, (max-width: 1024px) 24vw, 200px"
                  : "(max-width: 640px) 62vw, (max-width: 1024px) 32vw, 240px"
              }
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col justify-between p-3.5">
              <span className="text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-white/55">
                {item.type === "tv" ? "Series" : "Film"}
              </span>
              <div className="pb-9">
                <p className="line-clamp-3 text-sm font-bold leading-snug text-white">
                  {item.title}
                </p>
              </div>
            </div>
          )}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#141414]/95 via-[#141414]/20 to-transparent opacity-85 transition-opacity duration-[180ms] group-hover/card:opacity-100"
          />
        </Link>

        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 opacity-0 transition-opacity duration-[180ms] group-hover/card:opacity-100 group-focus-within/card:opacity-100">
          <Link
            href={playTarget}
            aria-label={`Play ${item.title}`}
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-black shadow-md hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <Play className="h-5 w-5 fill-current ml-0.5" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void toggleItem(item);
            }}
            aria-label={
              saved
                ? `Remove ${item.title} from My List`
                : `Add ${item.title} to My List`
            }
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-white/50 bg-[#141414]/80 text-white hover:border-white hover:bg-[#2a2a2a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            {saved ? (
              <Check className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-2.5">
          <p className="truncate text-xs font-semibold text-white">
            {item.title}
          </p>
          <div className="mt-0.5 flex items-center gap-1.5 text-[0.7rem] uppercase tracking-[0.08em] text-[#b3b3b3] tabular-nums">
            {item.rating > 0 && (
              <>
                <span>{formatStarRating(item.rating)}★</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            {item.year && (
              <>
                <span>{item.year}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="truncate">{subLabel || item.category || "HD"}</span>
          </div>
        </div>

        {typeof progressRatio === "number" && progressRatio > 0 && (
          <div
            aria-label={`${Math.round(progressRatio * 100)}% watched`}
            className="absolute inset-x-0 bottom-0 z-20 h-1 bg-white/25"
          >
            <div
              className="h-full bg-[#E50914]"
              style={{
                width: `${Math.min(100, Math.max(4, progressRatio * 100))}%`,
              }}
            />
          </div>
        )}
      </div>

      {previewRect && (
        <HoverPreview
          item={item}
          anchorRect={previewRect}
          onMouseEnterPreview={handlePreviewEnter}
          onMouseLeavePreview={handlePreviewLeave}
        />
      )}
    </div>
  );
});
