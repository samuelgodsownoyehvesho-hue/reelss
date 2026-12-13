export const PRIMARY_DOWNLOAD_HOST = "https://dl.braflix.dev";
export const SECONDARY_DOWNLOAD_HOST = "https://dl.vidsrc.party";

export interface BraflixMediaMeta {
  tmdbId?: number;
  imdbId?: string;
  type?: "movie" | "tv";
  title?: string;
  year?: string;
  poster?: string | null;
  backdrop?: string | null;
}

export async function fetchBraflixMeta(
  type: "movie" | "tv",
  id: string
): Promise<{ status: number; media: BraflixMediaMeta | null }> {
  const apiKey = process.env.DOWNLOAD_API_KEY?.trim() || "";
  const paths =
    type === "tv"
      ? [
          `/api/download/tv/${encodeURIComponent(id)}/1?json=1`,
          `/api/download/tv/${encodeURIComponent(id)}/1/1`,
        ]
      : [`/api/download/movie/${encodeURIComponent(id)}`];

  let saw404 = false;
  for (const path of paths) {
    for (const host of [PRIMARY_DOWNLOAD_HOST, SECONDARY_DOWNLOAD_HOST]) {
      try {
        const res = await fetch(`${host}${path}`, {
          headers: apiKey ? { "x-api-key": apiKey } : undefined,
          signal: AbortSignal.timeout(5000),
          next: { revalidate: 3600 },
        });
        if (res.status === 404) {
          saw404 = true;
          continue;
        }
        if (res.ok) {
          const json = (await res.json()) as { media?: BraflixMediaMeta };
          if (json.media) {
            return { status: 200, media: json.media };
          }
        }
      } catch {
        // try next host
      }
    }
  }
  return { status: saw404 ? 404 : 503, media: null };
}

export interface UpstreamDownloadItem {
  quality: string;
  height?: number;
  size?: number;
  sizeLabel?: string;
  mp4?: string;
  mkv?: string;
}

export interface UpstreamManifestPayload {
  media?: BraflixMediaMeta;
  downloads?: UpstreamDownloadItem[];
  subtitles?: Array<{ label?: string; lang?: string; vtt?: string; srt?: string }>;
}

export function sortDownloadsAscending(
  downloads: UpstreamDownloadItem[]
): UpstreamDownloadItem[] {
  return [...downloads].sort((a, b) => (a.height || 0) - (b.height || 0));
}

export function matchDownloadTier(
  downloads: UpstreamDownloadItem[],
  qualityParam: string
): UpstreamDownloadItem | null {
  if (!downloads || downloads.length === 0) return null;
  const sorted = sortDownloadsAscending(downloads);
  const q = qualityParam.trim().toLowerCase();

  const exact = sorted.find((d) => d.quality.toLowerCase() === q);
  if (exact) return exact;

  if (q === "worst" || q === "low" || q === "360p") {
    return sorted[0];
  }
  if (q === "best" || q === "high" || q === "480p") {
    return sorted[sorted.length - 1];
  }
  return sorted[0];
}

export function buildUpstreamDownloadUrl(options: {
  matched: UpstreamDownloadItem;
  format: "mp4" | "mkv";
  host: string;
  type: "movie" | "tv";
  id: string;
  season?: string;
  episode?: string;
  sub?: string;
}): string {
  const { matched, format, host, type, id, season = "1", episode = "1", sub } = options;

  let rawUrl = format === "mkv" ? matched.mkv : matched.mp4;

  if (!rawUrl) {
    const subPath =
      type === "tv"
        ? `tv/${encodeURIComponent(id)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`
        : `movie/${encodeURIComponent(id)}`;
    rawUrl = `${host}/download/${subPath}`;
  }

  const parsed = new URL(rawUrl, host);
  if (!parsed.searchParams.has("quality") && matched.quality) {
    parsed.searchParams.set("quality", matched.quality);
  }

  if (format === "mkv") {
    parsed.searchParams.set("format", "mkv");
    if (sub && sub.trim().length > 0) {
      parsed.searchParams.set("sub", sub.trim());
    }
  } else {
    parsed.searchParams.delete("format");
    // dl.braflix.dev & dl.vidsrc.party route MP4 reliably through the streaming MP4 builder
    // when `sub` is specified (`sub=none` when subtitles are disabled, or `sub=<lang>`).
    // Omitting `sub` on MP4 triggers upstream HTTP 429 "The server is busy right now".
    const cleanSub = sub?.trim();
    parsed.searchParams.set(
      "sub",
      cleanSub && cleanSub.length > 0 && cleanSub !== "none" ? cleanSub : "en"
    );
  }

  return parsed.toString();
}

export function rewriteUrlHost(rawUrl: string, targetHost: string): string {
  const parsed = new URL(rawUrl);
  const target = new URL(targetHost);
  parsed.protocol = target.protocol;
  parsed.host = target.host;
  return parsed.toString();
}
