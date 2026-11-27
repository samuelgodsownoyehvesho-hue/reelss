const ALLOWLIST_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  revalidate: number;
}> = [
  { pattern: /^trending\/(movie|tv)\/(day|week)$/, revalidate: 3600 },
  { pattern: /^movie\/(popular|top_rated|now_playing|upcoming)$/, revalidate: 3600 },
  { pattern: /^tv\/(popular|top_rated|airing_today|on_the_air)$/, revalidate: 3600 },
  { pattern: /^discover\/(movie|tv)$/, revalidate: 3600 },
  { pattern: /^(movie|tv)\/[1-9]\d*$/, revalidate: 86400 },
  { pattern: /^(movie|tv)\/[1-9]\d*\/(credits|similar|videos)$/, revalidate: 86400 },
  { pattern: /^search\/(movie|tv|multi)$/, revalidate: 3600 },
  { pattern: /^genre\/(movie|tv)\/list$/, revalidate: 86400 },
  { pattern: /^configuration$/, revalidate: 86400 },
];

export function matchTmdbAllowlist(
  segments: string[]
): { allowed: true; path: string; revalidate: number } | { allowed: false } {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { allowed: false };
  }

  for (const seg of segments) {
    if (!seg || seg.includes("..") || seg.includes("/") || seg.includes("\\")) {
      return { allowed: false };
    }
  }

  const joined = segments.join("/");
  for (const entry of ALLOWLIST_PATTERNS) {
    if (entry.pattern.test(joined)) {
      return {
        allowed: true,
        path: joined,
        revalidate: entry.revalidate,
      };
    }
  }

  return { allowed: false };
}
