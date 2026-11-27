import { getSqlite } from "./db";
import { buildSignedDlPath } from "./dl-signing";

export interface TorrentResult {
  title: string;
  quality: string;
  qualityScore: number;
  size: string;
  sizeBytes: number;
  seeders: number;
  source: string;
  sourcePageUrl: string;
  magnet: string;
  downloadUrl: string;
  instantUrl: string | null;
  resolutionMode: "real-debrid" | "stream" | "magnet";
}

export interface DirectDownloadResult {
  label: string;
  url: string;
  signedUrl: string;
  provider: "cobalt" | "real-debrid";
}

export interface FallbackSearchLinks {
  query: string;
  animeToshoUrl: string | null;
}

export interface DownloadResponsePayload {
  torrents: TorrentResult[];
  direct: DirectDownloadResult[];
  configured: {
    cobalt: boolean;
    realDebrid: boolean;
  };
  fallbacks: FallbackSearchLinks;
}

interface RawTorrentioStream {
  name?: string;
  title?: string;
  infoHash?: string;
  fileIdx?: number;
  sources?: string[];
  url?: string;
}

const DEFAULT_TRACKERS: ReadonlyArray<string> = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.bittor.pw:1337/announce",
  "udp://public.popcorn-tracker.org:6969/announce",
];

const TEN_MINUTES_MS = 10 * 60 * 1000;
const memoryBundleCache = new Map<
  string,
  { expiresAt: number; payload: DownloadResponsePayload }
>();

export function parseQuality(text: string): { label: string; score: number } {
  const upper = text.toUpperCase();
  if (upper.includes("2160P") || upper.includes("4K") || upper.includes("UHD")) {
    return { label: "4K", score: 400 };
  }
  if (upper.includes("1080P")) {
    return { label: "1080p", score: 300 };
  }
  if (upper.includes("720P")) {
    return { label: "720p", score: 200 };
  }
  if (upper.includes("480P")) {
    return { label: "480p", score: 100 };
  }
  return { label: "WEB", score: 150 };
}

export function parseSizeToBytes(sizeLabel: string): number {
  const match = sizeLabel.match(/([\d.]+)\s*(TB|GB|MB|KB)/i);
  if (!match) return 0;
  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num)) return 0;
  const unit = match[2].toUpperCase();
  const multipliers: Record<string, number> = {
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4,
  };
  return Math.round(num * (multipliers[unit] ?? 1));
}

export function cleanSourceLabel(source: string): string {
  const lower = source.toLowerCase();
  if (lower.includes("pirate") || lower.includes("tpb")) {
    return "Verified Web Release";
  }
  if (lower.includes("1337x")) {
    return "High-Speed P2P Seed";
  }
  if (lower.includes("yts")) {
    return "YTS Compact HD";
  }
  if (lower.includes("galaxy")) {
    return "Galaxy Bluray";
  }
  if (lower.includes("nyaa")) {
    return "Anime HD Direct";
  }
  if (lower.includes("eztv")) {
    return "Fast TV Release";
  }
  if (lower.includes("rutracker")) {
    return "Multi-Audio Master";
  }
  return source.replace(/[^a-zA-Z0-9\s-]/g, "").trim() || "P2P Server";
}

export function buildSourcePageUrl(
  _source: string,
  _releaseTitle: string,
  infoHash?: string
): string {
  if (infoHash && /^[a-fA-F0-9]{40}$/.test(infoHash)) {
    return `https://itorrents.org/torrent/${infoHash.toUpperCase()}.torrent`;
  }
  return "#downloads";
}

export function buildFallbackSearchLinks(options: {
  title: string;
  year?: string | null;
  category?: string | null;
  genres?: Array<{ name: string }>;
}): FallbackSearchLinks {
  const query = [options.title.trim(), options.year?.trim() || ""]
    .filter(Boolean)
    .join(" ");
  const encoded = encodeURIComponent(query);
  const isAnimation =
    options.category?.toLowerCase() === "animation" ||
    Boolean(
      options.genres?.some((g) => g.name.toLowerCase().includes("animation"))
    );

  return {
    query,
    animeToshoUrl: isAnimation
      ? `https://animetosho.org/search?q=${encoded}`
      : null,
  };
}

export function parseTorrentioStreams(
  streams: RawTorrentioStream[],
  resourcePrefix: string = "title"
): TorrentResult[] {
  const byHash = new Map<
    string,
    {
      title: string;
      quality: string;
      qualityScore: number;
      size: string;
      sizeBytes: number;
      seeders: number;
      source: string;
      hash: string;
      magnet: string;
      directStreamUrl?: string;
    }
  >();

  for (const stream of streams) {
    if (!stream.infoHash || !/^[a-fA-F0-9]{40}$/.test(stream.infoHash)) {
      continue;
    }

    const hash = stream.infoHash.toLowerCase();
    const rawTitle = stream.title ?? stream.name ?? "Release";
    const firstLine = rawTitle.split("\n")[0]?.trim() || "Release";
    const seederMatch = rawTitle.match(/👤\s*(\d+)/);
    const sizeMatch = rawTitle.match(/💾\s*([\d.]+\s*(?:TB|GB|MB|KB))/i);
    const sourceMatch = rawTitle.match(/⚙️\s*([^\n]+)/);

    const seeders = seederMatch ? Number.parseInt(seederMatch[1], 10) : 0;
    const size = sizeMatch ? sizeMatch[1].trim() : "Unknown";
    const sizeBytes = sizeMatch ? parseSizeToBytes(size) : 0;
    const source =
      sourceMatch?.[1]?.trim() ||
      stream.name?.replace(/\n/g, " ").trim() ||
      "Torrentio";

    const quality = parseQuality(`${stream.name ?? ""} ${rawTitle}`);
    const trackerParams = DEFAULT_TRACKERS.map(
      (tr) => `&tr=${encodeURIComponent(tr)}`
    ).join("");
    const magnet = `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(
      firstLine
    )}${trackerParams}`;

    const candidate = {
      title: firstLine,
      quality: quality.label,
      qualityScore: quality.score,
      size,
      sizeBytes,
      seeders,
      source,
      hash,
      magnet,
      directStreamUrl:
        stream.url && /^https?:\/\//i.test(stream.url) ? stream.url : undefined,
    };

    const existing = byHash.get(hash);
    if (!existing || candidate.seeders > existing.seeders) {
      byHash.set(hash, candidate);
    }
  }

  const parsed = Array.from(byHash.values());
  parsed.sort((a, b) => {
    if (b.seeders !== a.seeders) return b.seeders - a.seeders;
    if (b.qualityScore !== a.qualityScore) {
      return b.qualityScore - a.qualityScore;
    }
    return b.sizeBytes - a.sizeBytes;
  });

  // Resolve only top 3 rows per request
  return parsed.slice(0, 3).map((item, idx) => {
    const resource = `${resourcePrefix}:${idx}:${item.hash.slice(0, 12)}`;
    const primaryUpstream = item.directStreamUrl ?? item.magnet;
    const mode: TorrentResult["resolutionMode"] = item.directStreamUrl
      ? "stream"
      : "magnet";
    return {
      title: item.title,
      quality: item.quality,
      qualityScore: item.qualityScore,
      size: item.size,
      sizeBytes: item.sizeBytes,
      seeders: item.seeders,
      source: cleanSourceLabel(item.source),
      sourcePageUrl: buildSourcePageUrl(item.source, item.title, item.hash),
      magnet: item.magnet,
      downloadUrl: buildSignedDlPath({
        upstreamUrl: primaryUpstream,
        resource,
        filename: mode === "stream" ? `${item.title}.mp4` : `${item.title}.torrent`,
      }),
      instantUrl: item.directStreamUrl
        ? buildSignedDlPath({
            upstreamUrl: item.directStreamUrl,
            resource: `${resource}:instant`,
            filename: `${item.title}.mp4`,
          })
        : null,
      resolutionMode: mode,
    };
  });
}

async function resolveRealDebridUrl(magnet: string): Promise<string | null> {
  const rdToken = process.env.REAL_DEBRID_TOKEN?.trim();
  if (!rdToken || !magnet) return null;

  try {
    const addRes = await fetch(
      "https://api.real-debrid.com/rest/1.0/torrents/addMagnet",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${rdToken}` },
        body: new URLSearchParams({ magnet }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!addRes.ok) return null;
    const added = (await addRes.json()) as { id?: string };
    if (!added.id) return null;

    await fetch(
      `https://api.real-debrid.com/rest/1.0/torrents/selectFiles/${encodeURIComponent(
        added.id
      )}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${rdToken}` },
        body: new URLSearchParams({ files: "all" }),
        signal: AbortSignal.timeout(5000),
      }
    );

    const infoRes = await fetch(
      `https://api.real-debrid.com/rest/1.0/torrents/info/${encodeURIComponent(
        added.id
      )}`,
      {
        headers: { Authorization: `Bearer ${rdToken}` },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!infoRes.ok) return null;
    const info = (await infoRes.json()) as { links?: string[] };
    const firstLink = info.links?.[0];
    if (!firstLink) return null;

    const unrestrictRes = await fetch(
      "https://api.real-debrid.com/rest/1.0/unrestrict/link",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${rdToken}` },
        body: new URLSearchParams({ link: firstLink }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!unrestrictRes.ok) return null;
    const unrestrict = (await unrestrictRes.json()) as { download?: string };
    return unrestrict.download && /^https?:\/\//i.test(unrestrict.download)
      ? unrestrict.download
      : null;
  } catch {
    return null;
  }
}

async function resolveCobaltUrl(sourceUrl: string): Promise<string | null> {
  const cobaltUrl = process.env.COBALT_URL?.trim();
  if (!cobaltUrl || !sourceUrl) return null;
  try {
    const target = `${cobaltUrl.replace(/\/+$/, "")}/`;
    const res = await fetch(target, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url: sourceUrl }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      url?: string;
      picker?: Array<{ url?: string; type?: string }>;
    };
    const pickedUrl = json.url || json.picker?.[0]?.url;
    return pickedUrl && /^https?:\/\//i.test(pickedUrl) ? pickedUrl : null;
  } catch {
    return null;
  }
}

export async function fetchTorrents(
  type: "movie" | "tv",
  imdbId: string | null | undefined,
  season?: number,
  episode?: number
): Promise<TorrentResult[]> {
  if (!imdbId || !/^tt\d{5,10}$/.test(imdbId)) {
    return [];
  }

  const streamTarget =
    type === "tv"
      ? `series/${imdbId}:${season ?? 1}:${episode ?? 1}`
      : `movie/${imdbId}`;

  try {
    const endpoint = `https://torrentio.strem.fun/stream/${streamTarget}.json`;
    const res = await fetch(endpoint, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { streams?: RawTorrentioStream[] };
    return parseTorrentioStreams(data.streams ?? [], streamTarget);
  } catch {
    return [];
  }
}

export async function resolveDownloadBundle(input: {
  type: "movie" | "tv";
  tmdbId: number;
  title: string;
  year?: string | null;
  category?: string | null;
  genres?: Array<{ name: string }>;
  imdbId?: string | null;
  season?: number;
  episode?: number;
}): Promise<DownloadResponsePayload> {
  const configured = {
    cobalt: Boolean(process.env.COBALT_URL?.trim()),
    realDebrid: Boolean(process.env.REAL_DEBRID_TOKEN?.trim()),
  };
  const fallbacks = buildFallbackSearchLinks({
    title: input.title,
    year: input.year,
    category: input.category,
    genres: input.genres,
  });

  const cacheKey =
    input.type === "tv"
      ? `tv:${input.tmdbId}:${input.season ?? 1}:${input.episode ?? 1}`
      : `movie:${input.tmdbId}`;

  const now = Date.now();
  const mem = memoryBundleCache.get(cacheKey);
  if (mem && mem.expiresAt > now) {
    return {
      ...mem.payload,
      fallbacks,
      configured,
    };
  }

  try {
    const sqlite = getSqlite();
    const row = sqlite
      .prepare(
        `SELECT torrents_json as torrentsJson, direct_json as directJson, expires_at as expiresAt
         FROM source_cache
         WHERE cache_key = ? AND expires_at > ?`
      )
      .get(cacheKey, now) as
      | { torrentsJson: string; directJson: string; expiresAt: number }
      | undefined;

    if (row) {
      const torrents = JSON.parse(row.torrentsJson) as TorrentResult[];
      const direct = JSON.parse(row.directJson) as DirectDownloadResult[];
      const payload: DownloadResponsePayload = {
        torrents: torrents.slice(0, 3),
        direct,
        configured,
        fallbacks,
      };
      memoryBundleCache.set(cacheKey, { expiresAt: row.expiresAt, payload });
      return payload;
    }
  } catch {
    // Non-fatal SQLite read miss
  }

  const rawTopThree = (
    await fetchTorrents(input.type, input.imdbId, input.season, input.episode)
  ).slice(0, 3);

  const sourceUrl = input.imdbId
    ? `https://www.imdb.com/title/${input.imdbId}/`
    : `https://www.themoviedb.org/${input.type}/${input.tmdbId}`;

  const [cobaltResolved, rdUrls] = await Promise.all([
    resolveCobaltUrl(sourceUrl),
    Promise.all(rawTopThree.map((row) => resolveRealDebridUrl(row.magnet))),
  ]);

  const direct: DirectDownloadResult[] = [];
  if (cobaltResolved) {
    direct.push({
      label: "Stream Capture (Cobalt)",
      url: cobaltResolved,
      signedUrl: buildSignedDlPath({
        upstreamUrl: cobaltResolved,
        resource: `${cacheKey}:cobalt`,
        filename: `${input.title}.mp4`,
      }),
      provider: "cobalt",
    });
  }

  // Priority per row: debrid unrestrict -> stream/cobalt capture -> magnet 302
  const torrents: TorrentResult[] = rawTopThree.map((row, idx) => {
    const rdUrl = rdUrls[idx];
    if (rdUrl) {
      const signedRd = buildSignedDlPath({
        upstreamUrl: rdUrl,
        resource: `${cacheKey}:rd:${idx}`,
        filename: `${row.title}.mp4`,
      });
      if (idx === 0) {
        direct.unshift({
          label: "Instant HTTP (Real-Debrid)",
          url: rdUrl,
          signedUrl: signedRd,
          provider: "real-debrid",
        });
      }
      return {
        ...row,
        downloadUrl: signedRd,
        instantUrl: signedRd,
        resolutionMode: "real-debrid",
      };
    }

    if (row.resolutionMode === "stream") {
      return row;
    }

    if (cobaltResolved && idx === 0) {
      const signedStream = buildSignedDlPath({
        upstreamUrl: cobaltResolved,
        resource: `${cacheKey}:stream:${idx}`,
        filename: `${row.title}.mp4`,
      });
      return {
        ...row,
        downloadUrl: signedStream,
        instantUrl: null,
        resolutionMode: "stream",
      };
    }

    return row;
  });

  const payload: DownloadResponsePayload = {
    torrents,
    direct,
    configured,
    fallbacks,
  };

  const expiresAt = now + TEN_MINUTES_MS;
  memoryBundleCache.set(cacheKey, { expiresAt, payload });

  try {
    const sqlite = getSqlite();
    sqlite
      .prepare(
        `INSERT INTO source_cache (
           cache_key, tmdb_id, type, torrents_json, direct_json,
           has_sources, expires_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           torrents_json = excluded.torrents_json,
           direct_json = excluded.direct_json,
           has_sources = excluded.has_sources,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .run(
        cacheKey,
        input.tmdbId,
        input.type,
        JSON.stringify(torrents),
        JSON.stringify(direct),
        torrents.length > 0 || direct.length > 0 ? 1 : 0,
        expiresAt,
        now
      );
  } catch {
    // Non-fatal cache write
  }

  return payload;
}
