"use client";

import React, { useEffect, useMemo, useState } from "react";
import { getOrCreateDeviceId } from "@/lib/device";
import type { NormalizedTitle } from "@/lib/seed-catalog";
import { Row } from "./row";

interface ProgressRowItem {
  tmdbId: number;
  type: "movie" | "tv";
  season: number;
  episode: number;
  seconds: number;
  duration: number;
  updatedAt: number;
  title: string;
  year: string;
  rating: number;
  overview: string;
  backdrop: string | null;
  poster: string | null;
  runtime: number | null;
}

export function ContinueWatchingRow() {
  const [rows, setRows] = useState<ProgressRowItem[]>([]);
  const [becauseItems, setBecauseItems] = useState<NormalizedTitle[]>([]);
  const [becauseTitle, setBecauseTitle] = useState<string>("");

  useEffect(() => {
    const deviceId = getOrCreateDeviceId();
    if (!deviceId) return;

    fetch(`/api/progress?deviceId=${encodeURIComponent(deviceId)}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { items?: ProgressRowItem[] } | null) => {
        const list = data?.items ?? [];
        setRows(list);

        const latest = list[0];
        if (latest) {
          setBecauseTitle(latest.title);
          fetch(`/api/tmdb/${latest.type}/${latest.tmdbId}/similar`)
            .then((r) => (r.ok ? r.json() : null))
            .then((sim: { results?: NormalizedTitle[] } | null) => {
              setBecauseItems((sim?.results ?? []).slice(0, 16));
            })
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, []);

  const { items, progressByKey } = useMemo(() => {
    const seen = new Set<string>();
    const normalized: NormalizedTitle[] = [];
    const progMap: Record<
      string,
      { ratio: number; subLabel?: string; watchHref?: string }
    > = {};

    for (const row of rows) {
      const key = `${row.type}:${row.tmdbId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      normalized.push({
        id: row.tmdbId,
        imdbId: null,
        type: row.type,
        title: row.title,
        year: row.year,
        rating: row.rating,
        overview: row.overview,
        backdrop: row.backdrop,
        poster: row.poster,
        genres: [],
        runtime: row.runtime,
      });

      const ratio =
        row.duration > 0 ? Math.min(0.98, row.seconds / row.duration) : 0.15;
      const subLabel =
        row.type === "tv" ? `S${row.season} E${row.episode}` : undefined;
      const watchHref =
        row.type === "tv"
          ? `/watch/tv/${row.tmdbId}?s=${row.season}&e=${row.episode}&t=${row.seconds}`
          : `/watch/movie/${row.tmdbId}?t=${row.seconds}`;

      progMap[key] = { ratio, subLabel, watchHref };
    }

    return { items: normalized, progressByKey: progMap };
  }, [rows]);

  if (items.length === 0) return null;

  return (
    <>
      <Row
        title="Continue Watching"
        items={items}
        progressByKey={progressByKey}
      />
      {becauseItems.length > 0 && becauseTitle && (
        <Row
          title={`Because You Watched ${becauseTitle}`}
          items={becauseItems}
        />
      )}
    </>
  );
}
