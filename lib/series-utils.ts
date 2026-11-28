import type { MovieboxLinkItem } from "./moviebox";

export interface SeriesEpisodeInfo {
  season: number;
  episode: number;
  name: string;
  overview?: string;
  airDate?: string;
  runtime?: number | null;
}

export interface SeriesSeasonInfo {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  episodes: SeriesEpisodeInfo[];
}

export interface CompleteSeriesPayload {
  title: string;
  imdbId: string | null;
  subjectId: string | null;
  totalSeasons: number;
  totalEpisodes: number;
  source: "tmdb" | "cinemeta" | "moviebox" | "seed";
  seasons: SeriesSeasonInfo[];
}

export type BatchQualityPreference = "smallest" | "720p" | "1080p";

export function formatByteSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "Unknown";
  if (bytes >= 1024 ** 3) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function formatSeriesEpisodeCode(se: number, ep: number): string {
  const s = String(Math.max(1, se)).padStart(2, "0");
  const e = String(Math.max(1, ep)).padStart(2, "0");
  return `S${s}E${e}`;
}

export function selectBatchLinkByPreference(
  links: MovieboxLinkItem[],
  preference: BatchQualityPreference = "smallest"
): MovieboxLinkItem | null {
  if (!Array.isArray(links) || links.length === 0) return null;
  const directLinks = links.filter((l) => l.direct);
  const pool = directLinks.length > 0 ? directLinks : links;

  if (preference === "smallest") {
    return [...pool].sort((a, b) => {
      if (a.size > 0 && b.size > 0 && a.size !== b.size) return a.size - b.size;
      return a.resolution - b.resolution;
    })[0];
  }

  const targetMax = preference === "720p" ? 720 : 1080;
  const withinTarget = pool.filter((l) => l.resolution <= targetMax);
  if (withinTarget.length > 0) {
    return [...withinTarget].sort((a, b) => {
      if (b.resolution !== a.resolution) return b.resolution - a.resolution;
      if (a.size > 0 && b.size > 0) return a.size - b.size;
      return 0;
    })[0];
  }

  return [...pool].sort((a, b) => a.resolution - b.resolution)[0];
}
