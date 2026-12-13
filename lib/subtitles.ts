import { evaluateStrictTitleMatch } from "./title-match";

export interface SubtitleTrackItem {
  id: string;
  lang: string;
  label: string;
  format: "srt" | "vtt";
  url: string;
  vttUrl: string;
  source: "moviebox" | "braflix" | "opensubtitles";
}

export interface RawMovieboxCaption {
  id?: string | number;
  lan?: string;
  lanName?: string;
  url?: string;
  size?: number;
  delay?: number;
}

const ALLOWED_SUBTITLE_HOST_REGEX =
  /(^|\.)(strem\.io|braflix\.dev|vidsrc\.party|aoneroom\.com|hakunaymatata\.com|inmoviebox\.com|vdrk\.site|wyzie\.ru|opensubtitles\.org)$/;

const SUBTITLE_IMDB_CACHE_TTL_MS = 30 * 60 * 1000;
const subtitleImdbCache = new Map<string, { expiresAt: number; imdbId: string | null }>();

export function isAllowedSubtitleUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) return false;
    return ALLOWED_SUBTITLE_HOST_REGEX.test(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function normalizeSubtitleLangCode(raw: string | undefined | null): string {
  const clean = (raw || "").trim().toLowerCase();
  if (!clean) return "und";
  const map: Record<string, string> = {
    eng: "en",
    english: "en",
    spa: "es",
    spanish: "es",
    fre: "fr",
    fra: "fr",
    french: "fr",
    ara: "ar",
    arabic: "ar",
    por: "pt",
    portuguese: "pt",
    ger: "de",
    deu: "de",
    german: "de",
    ita: "it",
    italian: "it",
    ind: "id",
    indonesian: "id",
    jpn: "ja",
    japanese: "ja",
    kor: "ko",
    korean: "ko",
    chi: "zh",
    zho: "zh",
    chinese: "zh",
    hin: "hi",
    hindi: "hi",
    tur: "tr",
    turkish: "tr",
    rus: "ru",
    russian: "ru",
  };
  if (map[clean]) return map[clean];
  if (clean.length === 2) return clean;
  if (clean.startsWith("en-") || clean.startsWith("en_")) return "en";
  return clean.slice(0, 3);
}

export function getSubtitleLanguageLabel(langCode: string, explicitLabel?: string): string {
  const cleanLabel = explicitLabel?.trim();
  if (cleanLabel && cleanLabel.length >= 2 && !/^[a-z]{2,3}$/i.test(cleanLabel)) {
    return cleanLabel;
  }
  const labels: Record<string, string> = {
    en: "English",
    es: "Spanish",
    fr: "French",
    ar: "Arabic",
    pt: "Portuguese",
    de: "German",
    it: "Italian",
    id: "Indonesian",
    ja: "Japanese",
    ko: "Korean",
    zh: "Chinese",
    hi: "Hindi",
    tr: "Turkish",
    ru: "Russian",
  };
  return labels[langCode] || cleanLabel || langCode.toUpperCase();
}

export function convertSrtToVtt(rawSrt: string): string {
  const withoutBom = rawSrt.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^\s*WEBVTT/i.test(withoutBom)) {
    return withoutBom;
  }
  const convertedTimestamps = withoutBom.replace(
    /(\d{1,2}:\d{2}:\d{2}),(\d{3})(\s+-->\s+\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
    "$1.$2$3.$4"
  );
  return `WEBVTT\n\n${convertedTimestamps.trim()}\n`;
}

export function buildSubtitleProxyUrls(
  rawUpstreamUrl: string,
  format: "srt" | "vtt"
): { url: string; vttUrl: string } {
  const encoded = encodeURIComponent(rawUpstreamUrl);
  const rawPath = `/api/subtitles?u=${encoded}&ext=${format}`;
  const vttPath = `/api/subtitles?u=${encoded}&format=vtt`;
  return { url: rawPath, vttUrl: vttPath };
}

export function normalizeMovieboxCaptions(
  captions: RawMovieboxCaption[] | undefined
): SubtitleTrackItem[] {
  if (!Array.isArray(captions) || captions.length === 0) return [];
  const out: SubtitleTrackItem[] = [];
  const seen = new Set<string>();

  for (const cap of captions) {
    const rawUrl = cap.url?.trim() || "";
    if (!rawUrl || !isAllowedSubtitleUrl(rawUrl) || seen.has(rawUrl)) continue;
    seen.add(rawUrl);

    const lang = normalizeSubtitleLangCode(cap.lan || cap.lanName);
    const label = getSubtitleLanguageLabel(lang, cap.lanName);
    const format: "srt" | "vtt" = rawUrl.toLowerCase().includes(".vtt") ? "vtt" : "srt";
    const { url, vttUrl } = buildSubtitleProxyUrls(rawUrl, format);

    out.push({
      id: `mb-sub-${String(cap.id || out.length)}`,
      lang,
      label,
      format,
      url,
      vttUrl,
      source: "moviebox",
    });
  }
  return out;
}

export function normalizeBraflixSubtitles(
  subtitles: Array<{ label?: string; lang?: string; vtt?: string; srt?: string }> | undefined
): SubtitleTrackItem[] {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return [];
  const out: SubtitleTrackItem[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < subtitles.length; i += 1) {
    const item = subtitles[i];
    const rawUrl = (item.srt || item.vtt || "").trim();
    if (!rawUrl || !isAllowedSubtitleUrl(rawUrl) || seen.has(rawUrl)) continue;
    seen.add(rawUrl);

    const lang = normalizeSubtitleLangCode(item.lang || item.label);
    const label = getSubtitleLanguageLabel(lang, item.label);
    const format: "srt" | "vtt" = item.srt ? "srt" : "vtt";
    const { url, vttUrl } = buildSubtitleProxyUrls(rawUrl, format);

    out.push({
      id: `bf-sub-${lang}-${i}`,
      lang,
      label,
      format,
      url,
      vttUrl,
      source: "braflix",
    });
  }
  return out;
}

async function resolveImdbIdForSubtitles(options: {
  imdbId?: string | null;
  type: "movie" | "tv";
  id?: string | null;
  title?: string | null;
  year?: string | null;
}): Promise<string | null> {
  if (options.imdbId && /^tt\d{5,10}$/.test(options.imdbId.trim())) {
    return options.imdbId.trim();
  }
  const rawId = options.id?.trim() || "";
  if (/^tt\d{5,10}$/.test(rawId)) {
    return rawId;
  }

  // Try SQLite/Turso cached tmdb -> imdbId if numeric TMDB ID
  if (/^\d{1,10}$/.test(rawId)) {
    try {
      const { getSqlite } = await import("./db");
      const sqlite = await getSqlite();
      const row = await sqlite.get<{ imdb_id: string | null }>(
        "SELECT imdb_id FROM titles WHERE tmdb_id = ? AND type = ? LIMIT 1",
        Number(rawId),
        options.type
      );
      if (row?.imdb_id && /^tt\d{5,10}$/.test(row.imdb_id)) {
        return row.imdb_id;
      }
    } catch {
      // ignore DB miss
    }
  }

  // Fast Cinemeta catalog lookup by title (+ year) with in-memory cache
  const cleanTitle = options.title?.trim();
  if (!cleanTitle || cleanTitle.length < 2) return null;

  const cacheKey = `${options.type}:${cleanTitle.toLowerCase()}:${(options.year || "").slice(0, 4)}`;
  const now = Date.now();
  const cachedImdb = subtitleImdbCache.get(cacheKey);
  if (cachedImdb && cachedImdb.expiresAt > now) {
    return cachedImdb.imdbId;
  }

  try {
    const cineType = options.type === "tv" ? "series" : "movie";
    const res = await fetch(
      `https://v3-cinemeta.strem.io/catalog/${cineType}/top/search=${encodeURIComponent(cleanTitle)}.json`,
      {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2000),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      metas?: Array<{ id?: string; name?: string; releaseInfo?: string }>;
    } | null;
    const metas = json?.metas ?? [];
    const matched =
      metas.find((m) => {
        if (!m.id || !m.name || !/^tt\d{5,10}$/.test(m.id)) return false;
        const evalRes = evaluateStrictTitleMatch({
          queryTitle: cleanTitle,
          candidateTitle: m.name,
          queryYear: options.year,
          candidateYear: m.releaseInfo?.slice(0, 4),
        });
        return evalRes.strong;
      }) ||
      metas.find((m) => m.id && /^tt\d{5,10}$/.test(m.id));

    const foundId = matched?.id ?? null;
    subtitleImdbCache.set(cacheKey, {
      expiresAt: now + SUBTITLE_IMDB_CACHE_TTL_MS,
      imdbId: foundId,
    });
    return foundId;
  } catch {
    return null;
  }
}

export async function fetchOpenSubtitlesTracks(options: {
  imdbId?: string | null;
  type: "movie" | "tv";
  id?: string | null;
  title?: string | null;
  year?: string | null;
  se?: number;
  ep?: number;
}): Promise<SubtitleTrackItem[]> {
  const imdbId = await resolveImdbIdForSubtitles(options);
  if (!imdbId) return [];

  const targetPath =
    options.type === "tv"
      ? `series/${encodeURIComponent(imdbId)}:${Math.max(1, options.se ?? 1)}:${Math.max(1, options.ep ?? 1)}.json`
      : `movie/${encodeURIComponent(imdbId)}.json`;

  try {
    const res = await fetch(`https://opensubtitles-v3.strem.io/subtitles/${targetPath}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as {
      subtitles?: Array<{
        id?: string;
        url?: string;
        lang?: string;
        SubEncoding?: string;
        subtitleFileName?: string;
      }>;
    } | null;

    const rawSubs = data?.subtitles ?? [];
    if (rawSubs.length === 0) return [];

    // Prefer UTF-8 and English first, keep up to 2 per language (max 8 total)
    const sorted = [...rawSubs].sort((a, b) => {
      const aEn = normalizeSubtitleLangCode(a.lang) === "en" ? 1 : 0;
      const bEn = normalizeSubtitleLangCode(b.lang) === "en" ? 1 : 0;
      if (aEn !== bEn) return bEn - aEn;
      const aUtf = (a.SubEncoding || "").toUpperCase() === "UTF-8" ? 1 : 0;
      const bUtf = (b.SubEncoding || "").toUpperCase() === "UTF-8" ? 1 : 0;
      return bUtf - aUtf;
    });

    const langCounts = new Map<string, number>();
    const out: SubtitleTrackItem[] = [];

    for (const item of sorted) {
      const rawUrl = item.url?.trim() || "";
      if (!rawUrl || !isAllowedSubtitleUrl(rawUrl)) continue;
      const lang = normalizeSubtitleLangCode(item.lang);
      const count = langCounts.get(lang) ?? 0;
      if (count >= 2) continue;
      langCounts.set(lang, count + 1);

      const baseLabel = getSubtitleLanguageLabel(lang);
      const label = count > 0 ? `${baseLabel} #${count + 1}` : baseLabel;
      const format: "srt" | "vtt" = rawUrl.toLowerCase().includes(".vtt") ? "vtt" : "srt";
      const { url, vttUrl } = buildSubtitleProxyUrls(rawUrl, format);

      out.push({
        id: `os-${item.id || out.length}`,
        lang,
        label,
        format,
        url,
        vttUrl,
        source: "opensubtitles",
      });
      if (out.length >= 8) break;
    }

    return out;
  } catch {
    return [];
  }
}

export function sortAndDedupeSubtitles(
  tracks: SubtitleTrackItem[]
): SubtitleTrackItem[] {
  const seen = new Set<string>();
  const deduped: SubtitleTrackItem[] = [];
  for (const t of tracks) {
    if (!t.url || seen.has(t.url)) continue;
    seen.add(t.url);
    deduped.push(t);
  }
  return deduped.sort((a, b) => {
    const aEn = a.lang === "en" ? 0 : 1;
    const bEn = b.lang === "en" ? 0 : 1;
    if (aEn !== bEn) return aEn - bEn;
    const priority = { moviebox: 0, braflix: 1, opensubtitles: 2 };
    return priority[a.source] - priority[b.source];
  });
}
