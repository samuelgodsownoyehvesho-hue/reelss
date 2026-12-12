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

/**
 * Generates a stable numeric episode ID guaranteed to fit strictly into a
 * signed 32-bit integer (max 2,147,483,647), preventing mobile client deserialization crashes.
 * Max calculation: 19999 * 100000 + 99 * 1000 + 999 = 1,999,999,999 <= 2,147,483,647.
 */
export function generateSafeEpisodeId(
  titleId: number | string,
  seasonNumber: number,
  episodeNumber: number
): number {
  const numTitle =
    typeof titleId === "number"
      ? titleId
      : Number.parseInt(String(titleId).replace(/\D/g, ""), 10) || 1;
  const safeBase = (Math.abs(numTitle) % 20000) * 100000;
  const safeSeason = (Math.max(1, Number(seasonNumber) || 1) % 100) * 1000;
  const safeEp = Math.max(1, Number(episodeNumber) || 1) % 1000;
  return safeBase + safeSeason + safeEp;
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

export const STRICT_DATA_SAVER_MAX_BYTES = 199_000_000;

export function computeEpisodeAbsoluteNumber(
  seasons: SeriesSeasonInfo[],
  targetSeason: number,
  targetEpisode: number
): number | undefined {
  if (!Array.isArray(seasons) || seasons.length === 0) return undefined;
  let totalBefore = 0;
  for (const s of seasons) {
    if (s.seasonNumber < targetSeason) {
      totalBefore += s.episodes.length || s.episodeCount || 0;
    } else if (s.seasonNumber === targetSeason) {
      const idx = s.episodes.findIndex((e) => e.episode === targetEpisode);
      if (idx >= 0) {
        return totalBefore + idx + 1;
      }
      return totalBefore + Math.max(1, targetEpisode);
    }
  }
  return undefined;
}

export function estimateDataSaver360Bytes(
  durationSeconds?: number | null,
  direct360Size?: number | null
): number {
  if (
    direct360Size &&
    Number.isFinite(direct360Size) &&
    direct360Size > 0 &&
    direct360Size <= STRICT_DATA_SAVER_MAX_BYTES
  ) {
    return direct360Size;
  }
  const dur =
    durationSeconds && Number.isFinite(durationSeconds) && durationSeconds >= 30
      ? Math.min(36000, Math.round(durationSeconds))
      : 5400;

  const safeTargetBytes = 180_000_000;
  const totalBudgetKbps = Math.floor(
    (safeTargetBytes * 8 * 0.93) / (dur * 1000)
  );
  let audioKbps = dur > 10800 ? 48 : dur > 5400 ? 64 : 96;
  if (totalBudgetKbps <= audioKbps + 64) {
    audioKbps = Math.max(32, Math.floor(totalBudgetKbps * 0.3));
  }
  const videoKbps = Math.min(700, Math.max(48, totalBudgetKbps - audioKbps));
  return Math.min(
    STRICT_DATA_SAVER_MAX_BYTES,
    Math.round(((videoKbps + audioKbps) * 1000 * dur) / 8 * 1.04)
  );
}

export function estimateDataSaver360Label(
  durationSeconds?: number | null,
  direct360Size?: number | null
): string {
  const bytes = estimateDataSaver360Bytes(durationSeconds, direct360Size);
  const mb = Math.min(199, Math.max(1, Math.round(bytes / 1_000_000)));
  if (
    direct360Size &&
    Number.isFinite(direct360Size) &&
    direct360Size > 0 &&
    direct360Size <= STRICT_DATA_SAVER_MAX_BYTES
  ) {
    return `${formatByteSizeLabel(direct360Size)} · Data Saver <= 200 MB`;
  }
  return `Est. ~${mb} MB · Data Saver <= 200 MB`;
}

export function buildSafeMediaDownloadFilename(options: {
  title: string;
  tag?: string;
  ext: "mp4" | "mkv" | "zip";
  type?: "movie" | "tv";
  se?: number;
  ep?: number;
}): string {
  const epTag =
    options.type === "tv" && options.se && options.se > 0 && options.ep && options.ep > 0
      ? ` ${formatSeriesEpisodeCode(options.se, options.ep)}`
      : "";
  const tagPart = options.tag ? ` ${options.tag}` : "";
  const raw = `${options.title}${epTag}${tagPart}`.replace(/\.(mp4|mkv|zip|webm)$/i, "");
  const cleaned = raw
    .replace(/\.\.+/g, " ")
    .replace(/[^A-Za-z0-9 ._-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s_-]+/, "")
    .trim()
    .slice(0, 116)
    .trim();
  return `${cleaned || "moviebox-video"}.${options.ext}`;
}

export function pickDataSaverSourceLink(
  links: MovieboxLinkItem[]
): MovieboxLinkItem | null {
  if (!Array.isArray(links) || links.length === 0) return null;
  const small360 = links
    .filter(
      (l) =>
        l.resolution > 0 &&
        l.resolution <= 360 &&
        l.size > 0 &&
        l.size <= STRICT_DATA_SAVER_MAX_BYTES
    )
    .sort((a, b) => b.resolution - a.resolution || a.size - b.size)[0];
  if (small360) return small360;

  const rank = (l: MovieboxLinkItem): number => {
    let score = 0;
    if (l.direct) score += 1000;
    if (l.resolution === 360) score += 650;
    else if (l.resolution > 0 && l.resolution < 360) score += 600;
    else if (l.resolution === 480) score += 500;
    else if (l.resolution === 720) score += 400;
    else if (l.resolution === 1080) score += 200;
    else if (l.resolution > 0) score += 100 - Math.abs(360 - l.resolution) / 20;
    return score;
  };
  return [...links].sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

export function buildDataSaver360Href(options: {
  format: "mp4" | "mkv";
  type: "movie" | "tv";
  id: number | string;
  tid?: number | string;
  title: string;
  year?: string;
  se?: number;
  ep?: number;
  absEp?: number;
  durationSeconds?: number | null;
  u?: string;
  c?: string;
  size?: number;
}): string {
  const params = new URLSearchParams({
    format: options.format,
    type: options.type,
    id: String(options.id),
    title: options.title,
  });
  if (options.tid && String(options.tid) !== String(options.id)) {
    params.set("tid", String(options.tid));
  }
  if (options.year) params.set("year", options.year);
  if (options.type === "tv") {
    params.set("se", String(Math.max(1, options.se ?? 1)));
    params.set("ep", String(Math.max(1, options.ep ?? 1)));
    if (options.absEp && options.absEp > 0) {
      params.set("absEp", String(options.absEp));
    }
  }
  if (options.durationSeconds && options.durationSeconds > 0) {
    params.set("duration", String(Math.round(options.durationSeconds)));
  }
  if (options.u) params.set("u", options.u);
  if (options.c) params.set("c", options.c);
  if (options.size && options.size > 0) {
    params.set("size", String(Math.round(options.size)));
  }
  return `/api/datasaver?${params.toString()}`;
}
