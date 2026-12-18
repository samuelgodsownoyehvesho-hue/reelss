import type { NormalizedTitle } from "./seed-catalog";

export type NollywoodSort = "Hottest" | "Latest" | "ForYou";
export type NollywoodMediaType = "all" | "movie" | "tv";

export const NOLLYWOOD_SORTS: ReadonlyArray<{
  id: NollywoodSort;
  label: string;
}> = [
  { id: "Hottest", label: "Hottest" },
  { id: "Latest", label: "Latest Releases" },
  { id: "ForYou", label: "Yoruba & Classics" },
];

export const NOLLYWOOD_SUBGENRES: ReadonlyArray<{
  id: string;
  label: string;
}> = [
  { id: "All", label: "All Genres" },
  { id: "Drama", label: "Drama" },
  { id: "Comedy", label: "Comedy" },
  { id: "Action", label: "Action" },
  { id: "Romance", label: "Romance" },
  { id: "Yoruba", label: "Yoruba" },
];

/**
 * Deterministic positive 31-bit safe integer from a MovieBox 18-digit subjectId.
 * Keeps SQLite/React numeric IDs valid while full subjectId preserves exact routing.
 */
export function hashSubjectIdToSafeInt(subjectId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < subjectId.length; i += 1) {
    hash ^= subjectId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive31 = (hash >>> 0) & 0x7fffffff;
  return positive31 >= 10000 ? positive31 : positive31 + 100_000_000;
}

export function dedupeNollywoodTitles(
  items: NormalizedTitle[]
): NormalizedTitle[] {
  const seenIds = new Set<string>();
  const out: NormalizedTitle[] = [];
  for (const item of items) {
    if (!item || !item.title) continue;
    const key = `${item.type}:${item.subjectId || item.id}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    out.push(item);
  }
  return out;
}

export function isNollywoodSearchQuery(query: string): boolean {
  const norm = query.trim().toLowerCase();
  return (
    norm === "nollywood" ||
    /\bnollywood\b/.test(norm) ||
    /\bnigerian\s+(movies?|films?|cinema|series|drama|comedy)\b/.test(norm) ||
    norm === "yoruba movies" ||
    norm === "yoruba movie"
  );
}
