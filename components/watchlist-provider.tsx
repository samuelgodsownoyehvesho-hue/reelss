"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getOrCreateDeviceId } from "@/lib/device";
import type { NormalizedTitle } from "@/lib/seed-catalog";

export interface WatchlistItem extends NormalizedTitle {
  addedAt?: number;
}

interface WatchlistContextValue {
  deviceId: string;
  items: WatchlistItem[];
  loading: boolean;
  isSaved: (type: "movie" | "tv", tmdbId: number) => boolean;
  toggleItem: (item: NormalizedTitle) => Promise<void>;
  refresh: () => Promise<void>;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

function keyOf(type: "movie" | "tv", id: number): string {
  return `${type}:${id}`;
}

export function WatchlistProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [deviceId, setDeviceId] = useState("");
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchWatchlist = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await fetch(
        `/api/watchlist?deviceId=${encodeURIComponent(id)}`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const data = (await res.json()) as { items?: WatchlistItem[] };
        setItems(data.items ?? []);
      }
    } catch {
      // Preserve existing state on transient error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = getOrCreateDeviceId();
    setDeviceId(id);
    if (id) {
      void fetchWatchlist(id);
    } else {
      setLoading(false);
    }
  }, [fetchWatchlist]);

  const savedKeys = useMemo(
    () => new Set(items.map((item) => keyOf(item.type, item.id))),
    [items]
  );

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const savedKeysRef = useRef(savedKeys);
  savedKeysRef.current = savedKeys;

  const isSaved = useCallback(
    (type: "movie" | "tv", tmdbId: number) =>
      savedKeys.has(keyOf(type, tmdbId)),
    [savedKeys]
  );

  const toggleItem = useCallback(
    async (item: NormalizedTitle) => {
      const activeDeviceId = deviceId || getOrCreateDeviceId();
      if (!activeDeviceId) return;

      const currentlySaved = savedKeysRef.current.has(keyOf(item.type, item.id));
      const previousItems = itemsRef.current;

      // Optimistic write
      if (currentlySaved) {
        setItems((prev) =>
          prev.filter((x) => !(x.id === item.id && x.type === item.type))
        );
      } else {
        setItems((prev) => [{ ...item, addedAt: Date.now() }, ...prev]);
      }

      try {
        if (currentlySaved) {
          const res = await fetch(
            `/api/watchlist?deviceId=${encodeURIComponent(
              activeDeviceId
            )}&tmdbId=${item.id}&type=${item.type}`,
            { method: "DELETE" }
          );
          if (!res.ok) throw new Error("Failed to remove");
        } else {
          const res = await fetch("/api/watchlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              deviceId: activeDeviceId,
              tmdbId: item.id,
              type: item.type,
              titleMeta: {
                title: item.title,
                year: item.year,
                runtime: item.runtime ?? null,
                rating: item.rating,
                overview: item.overview,
                backdrop: item.backdrop,
                poster: item.poster,
                imdbId: item.imdbId,
              },
            }),
          });
          if (!res.ok) throw new Error("Failed to save");
        }
      } catch {
        // Rollback on failure
        setItems(previousItems);
      }
    },
    [deviceId]
  );

  const refresh = useCallback(async () => {
    const id = deviceId || getOrCreateDeviceId();
    if (id) {
      await fetchWatchlist(id);
    }
  }, [deviceId, fetchWatchlist]);

  const value = useMemo(
    () => ({ deviceId, items, loading, isSaved, toggleItem, refresh }),
    [deviceId, items, loading, isSaved, toggleItem, refresh]
  );

  return (
    <WatchlistContext.Provider value={value}>
      {children}
    </WatchlistContext.Provider>
  );
}

export function useWatchlist(): WatchlistContextValue {
  const ctx = useContext(WatchlistContext);
  if (!ctx) {
    throw new Error("useWatchlist must be used inside WatchlistProvider");
  }
  return ctx;
}
