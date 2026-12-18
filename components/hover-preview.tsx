"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { Check, Info, Play, Plus } from "lucide-react";
import { resolveTmdbImage } from "@/lib/images";
import { formatRuntime, formatStarRating } from "@/lib/format";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { useWatchlist } from "./watchlist-provider";

interface HoverPreviewProps {
  item: NormalizedTitle;
  anchorRect: DOMRect;
  onMouseEnterPreview: () => void;
  onMouseLeavePreview: () => void;
}

export function HoverPreview({
  item,
  anchorRect,
  onMouseEnterPreview,
  onMouseLeavePreview,
}: HoverPreviewProps) {
  const { isSaved, toggleItem } = useWatchlist();
  const [mounted, setMounted] = useState(false);
  const [videoKey, setVideoKey] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const saved = isSaved(item.type, item.id);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      setReducedMotion(
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
      );
    }
  }, []);

  useEffect(() => {
    if (reducedMotion || item.subjectId) return;
    let cancelled = false;
    fetch(`/api/tmdb/${item.type}/${item.id}/videos`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            results?: Array<{ key: string; site: string; type: string }>;
            videos?: Array<{ key: string; site: string; type: string }>;
          } | null
        ) => {
          if (cancelled || !data) return;
          const list = data.results ?? data.videos ?? [];
          const trailer =
            list.find((v) => v.site === "YouTube" && v.type === "Trailer") ??
            list.find((v) => v.site === "YouTube");
          if (trailer?.key) {
            setVideoKey(trailer.key);
          }
        }
      )
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [item.id, item.subjectId, item.type, reducedMotion]);

  if (!mounted || typeof document === "undefined") return null;

  const previewWidth = Math.max(280, Math.round(anchorRect.width * 1.12));
  const rawLeft = anchorRect.left + anchorRect.width / 2 - previewWidth / 2;
  const clampedLeft = Math.max(
    16,
    Math.min(rawLeft, window.innerWidth - previewWidth - 16)
  );
  const top = Math.max(72, anchorRect.top - 24);

  const img = resolveTmdbImage(
    item.backdrop || item.poster,
    "card",
    item.id
  );
  const activeSrc = imgFailed ? null : img.src;
  const runtimeLabel = formatRuntime(item.runtime);

  return createPortal(
    <div
      role="dialog"
      aria-label={`${item.title} preview`}
      onMouseEnter={onMouseEnterPreview}
      onMouseLeave={onMouseLeavePreview}
      style={{
        position: "fixed",
        top,
        left: clampedLeft,
        width: previewWidth,
        zIndex: 45,
      }}
      className="hidden lg:block overflow-hidden rounded-[8px] bg-[#181818] shadow-[0_18px_48px_rgba(0,0,0,0.85)] ring-1 ring-white/15 transition-transform duration-180 ease-[cubic-bezier(0.2,0,0.2,1)]"
    >
      <div
        className="relative aspect-video w-full overflow-hidden bg-[#141414]"
        style={{ background: img.gradient }}
      >
        {activeSrc && (
          <Image
            src={activeSrc}
            alt={item.title}
            width={608}
            height={342}
            loading="lazy"
            sizes="360px"
            placeholder="blur"
            blurDataURL={img.blurDataURL}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        )}
        {videoKey && !reducedMotion && (
          <iframe
            title={`${item.title} trailer preview`}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
              videoKey
            )}?autoplay=1&mute=1&controls=0&loop=1&playlist=${encodeURIComponent(
              videoKey
            )}&modestbranding=1&rel=0`}
            allow="autoplay; encrypted-media"
            className="pointer-events-none absolute inset-0 h-full w-full scale-125 border-0"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#181818] via-transparent to-transparent"
        />
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Link
              href={`/watch/${item.type}/${item.subjectId || item.id}`}
              aria-label={`Play ${item.title}`}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:bg-white/85 transition-colors"
            >
              <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => void toggleItem(item)}
              aria-label={
                saved
                  ? `Remove ${item.title} from My List`
                  : `Add ${item.title} to My List`
              }
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/40 bg-[#2a2a2a]/80 text-white hover:border-white transition-colors"
            >
              {saved ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          <Link
            href={`/title/${item.type}/${item.subjectId || item.id}`}
            aria-label={`More info about ${item.title}`}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/40 bg-[#2a2a2a]/80 text-white hover:border-white transition-colors"
          >
            <Info className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        <div>
          <p className="truncate text-sm font-semibold text-white">
            {item.title}
          </p>
          <div className="mt-1 flex items-center gap-2 text-[0.7rem] uppercase tracking-[0.08em] text-[#b3b3b3]">
            <span className="text-emerald-400 font-semibold">
              {formatStarRating(item.rating)}★
            </span>
            {item.year && <span>{item.year}</span>}
            {runtimeLabel && <span>{runtimeLabel}</span>}
            <span className="border border-white/25 px-1 py-0.5 text-[0.625rem]">
              HD
            </span>
          </div>
        </div>

        {item.genres.length > 0 && (
          <p className="truncate text-xs text-[#b3b3b3]">
            {item.genres
              .slice(0, 3)
              .map((g) => g.name)
              .join(" · ")}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}
