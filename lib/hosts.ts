import { z } from "zod";

export const ONE_HOUR_MS = 60 * 60 * 1000;

export interface HostRecord {
  id: number;
  name: string;
  baseUrl: string;
  movieTemplate: string;
  tvTemplate: string;
  adFree: boolean;
  weight: number;
  upCount: number;
  downCount: number;
  consecutiveFails: number;
  disabled: boolean;
  lastCheckedAt: number | null;
  lastOkAt: number | null;
}

export interface ResolvedHostSource {
  hostId: number;
  name: string;
  adFree: boolean;
  url: string;
  score: number;
}

export const SeedHostDefinitions = [
  {
    name: "bingeapi.st",
    baseUrl: "https://bingeapi.st",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: true,
    weight: 600,
  },
  {
    name: "vidlink.pro",
    baseUrl: "https://vidlink.pro",
    movieTemplate: "/movie/{id}",
    tvTemplate: "/tv/{id}/{s}/{e}",
    adFree: false,
    weight: 500,
  },
  {
    name: "vidsrc.to",
    baseUrl: "https://vidsrc.to",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: false,
    weight: 450,
  },
  {
    name: "autoembed.co",
    baseUrl: "https://autoembed.co",
    movieTemplate: "/movie/tmdb/{id}",
    tvTemplate: "/tv/tmdb/{id}-{s}-{e}",
    adFree: false,
    weight: 400,
  },
  {
    name: "vidsrc.mov",
    baseUrl: "https://vidsrc.mov",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: false,
    weight: 350,
  },
  {
    name: "smashystream",
    baseUrl: "https://embed.smashystream.com",
    movieTemplate: "/playere.php?tmdb={id}",
    tvTemplate: "/playere.php?tmdb={id}&season={s}&episode={e}",
    adFree: false,
    weight: 300,
  },
  {
    name: "vidcore.io",
    baseUrl: "https://vidcore.io",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: false,
    weight: 250,
  },
  {
    name: "2embed.cc",
    baseUrl: "https://2embed.cc",
    movieTemplate: "/embed/movie/{id}",
    tvTemplate: "/embed/tv/{id}/{s}/{e}",
    adFree: false,
    weight: 200,
  },
] as const;

export const resolveRequestSchema = z.object({
  type: z.enum(["movie", "tv"]),
  id: z.coerce.number().int().positive(),
  season: z.coerce.number().int().min(1).max(200).optional(),
  episode: z.coerce.number().int().min(1).max(2000).optional(),
  imdbId: z
    .string()
    .regex(/^tt\d{5,10}$/)
    .nullish(),
});

export type ResolveRequestInput = z.infer<typeof resolveRequestSchema>;

// Hosts that strictly expect TMDB numeric IDs vs hosts that prefer IMDb IDs when available
const TMDB_ONLY_HOSTS = new Set([
  "vidlink.pro",
  "bingeapi.st",
  "vidsrc.to",
  "autoembed.co",
  "smashystream",
]);
const IMDB_ORIENTED_HOSTS = new Set([
  "vidsrc.mov",
  "2embed.cc",
  "vidcore.io",
]);

export function scoreHost(host: HostRecord, nowMs: number = Date.now()): number {
  const recentOk =
    host.lastOkAt !== null && nowMs - host.lastOkAt <= ONE_HOUR_MS ? 50 : 0;
  return (
    (host.adFree ? 1000 : 0) +
    host.weight -
    host.downCount * 5 +
    recentOk -
    (host.disabled ? 10000 : 0)
  );
}

export function selectIdentifierForHost(
  hostName: string,
  tmdbId: number,
  imdbId?: string | null
): string {
  const normalizedName = hostName.toLowerCase().trim();
  if (TMDB_ONLY_HOSTS.has(normalizedName)) {
    return String(tmdbId);
  }
  if (
    IMDB_ORIENTED_HOSTS.has(normalizedName) &&
    imdbId &&
    /^tt\d{5,10}$/.test(imdbId)
  ) {
    return imdbId;
  }
  return String(tmdbId);
}

export function buildEmbedUrl(
  host: Pick<HostRecord, "name" | "baseUrl" | "movieTemplate" | "tvTemplate">,
  input: {
    type: "movie" | "tv";
    tmdbId: number;
    imdbId?: string | null;
    season?: number;
    episode?: number;
  }
): string {
  const idToken = selectIdentifierForHost(host.name, input.tmdbId, input.imdbId);
  const base = host.baseUrl.replace(/\/+$/, "");

  if (input.type === "movie") {
    const path = host.movieTemplate.replace("{id}", encodeURIComponent(idToken));
    return `${base}${path.startsWith("/") ? path : `/${path}`}`;
  }

  const s = String(input.season ?? 1);
  const e = String(input.episode ?? 1);
  const path = host.tvTemplate
    .replace("{id}", encodeURIComponent(idToken))
    .replace("{s}", encodeURIComponent(s))
    .replace("{e}", encodeURIComponent(e));
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function rankHosts(
  hostRows: HostRecord[],
  input: {
    type: "movie" | "tv";
    tmdbId: number;
    imdbId?: string | null;
    season?: number;
    episode?: number;
  },
  nowMs: number = Date.now()
): ResolvedHostSource[] {
  const scored = hostRows.map((host) => ({
    host,
    score: scoreHost(host, nowMs),
  }));

  scored.sort((a, b) => {
    // Active hosts always precede disabled hosts
    if (a.host.disabled !== b.host.disabled) {
      return a.host.disabled ? 1 : -1;
    }
    // Among active hosts, ad-free hosts always precede ad-supported hosts
    if (!a.host.disabled && a.host.adFree !== b.host.adFree) {
      return a.host.adFree ? -1 : 1;
    }
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return b.host.weight - a.host.weight;
  });

  return scored
    .filter((item) => !item.host.disabled)
    .map((item) => ({
      hostId: item.host.id,
      name: item.host.name,
      adFree: item.host.adFree,
      url: buildEmbedUrl(item.host, input),
      score: item.score,
    }));
}
