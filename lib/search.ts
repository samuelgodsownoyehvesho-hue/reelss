import { getSqlite } from "./db";
import { resolveTmdbImage } from "./images";
import { searchCinemeta, upsertCinemetaItemToDb } from "./cinemeta";

export interface SearchResultItem {
  id: number;
  type: "movie" | "tv";
  title: string;
  year: string;
  poster: string | null;
  category: string;
}

export interface SearchResponse {
  results: SearchResultItem[];
  fallbackTrending: SearchResultItem[];
  category: string | null;
  offset: number;
  limit: number;
  hasMore: boolean;
}

interface CandidateRow {
  id: number;
  tmdb_id: number;
  type: "movie" | "tv";
  title: string;
  original_title: string;
  year: string | null;
  popularity: number;
  poster_path: string | null;
  hydrated_at: number | null;
  category: string;
  search_vector: string;
}

export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTrigrams(text: string): Set<string> {
  const padded = `  ${text} `;
  const grams = new Set<string>();
  if (padded.length < 3) return grams;
  for (let i = 0; i <= padded.length - 3; i += 1) {
    grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

export function computeTrigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const gramsA = extractTrigrams(a);
  const gramsB = extractTrigrams(b);
  if (gramsA.size === 0 || gramsB.size === 0) return 0;

  let intersection = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) intersection += 1;
  }
  const union = gramsA.size + gramsB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function scoreCandidate(
  queryNorm: string,
  row: {
    title: string;
    originalTitle: string;
    popularity: number;
    hydratedAt: number | null;
  }
): { score: number; similarity: number; matched: boolean } {
  const titleNorm = normalizeSearchText(row.title);
  const origNorm = normalizeSearchText(row.originalTitle || "");

  const isExact = titleNorm === queryNorm || (origNorm !== "" && origNorm === queryNorm);
  const isStartsWith =
    !isExact &&
    (titleNorm.startsWith(queryNorm) ||
      (origNorm !== "" && origNorm.startsWith(queryNorm)));

  const simTitle = computeTrigramSimilarity(queryNorm, titleNorm);
  const simOrig = origNorm ? computeTrigramSimilarity(queryNorm, origNorm) : 0;
  const similarity = Math.max(simTitle, simOrig);
  const contains =
    titleNorm.includes(queryNorm) || (origNorm !== "" && origNorm.includes(queryNorm));

  const matched = isExact || isStartsWith || contains || similarity >= 0.3;
  if (!matched) {
    return { score: 0, similarity, matched: false };
  }

  let score = 0;
  if (isExact) {
    score += 1000;
  } else if (isStartsWith) {
    score += 500;
  }

  if (similarity >= 0.3) {
    score += Math.round(similarity * 400);
  } else if (contains) {
    score += 120;
  }

  score += (row.popularity || 0) / 100;
  if (row.hydratedAt != null && row.hydratedAt > 0) {
    score += 50;
  }

  return { score, similarity, matched: true };
}

function buildFtsTerm(term: string): string {
  const clean = term.replace(/"/g, "").trim();
  return `"${clean}"`;
}

function buildTypoTrigramOrQuery(queryNorm: string): string | null {
  const compact = queryNorm.replace(/\s+/g, " ").trim();
  const rawTrigrams: string[] = [];
  for (const word of compact.split(" ")) {
    if (word.length < 3) continue;
    for (let i = 0; i <= word.length - 3; i += 1) {
      const gram = word.slice(i, i + 3);
      if (!rawTrigrams.includes(gram)) {
        rawTrigrams.push(gram);
      }
    }
  }
  if (rawTrigrams.length === 0) return null;

  // Select up to 8 evenly distributed distinctive trigrams to keep FTS5 OR union fast at 1M rows
  const selected =
    rawTrigrams.length <= 8
      ? rawTrigrams
      : Array.from({ length: 8 }, (_, idx) =>
          rawTrigrams[Math.floor((idx * (rawTrigrams.length - 1)) / 7)]
        );

  return Array.from(new Set(selected))
    .map((g) => buildFtsTerm(g))
    .join(" OR ");
}

function mapRowToSearchItem(row: CandidateRow): SearchResultItem {
  const img = resolveTmdbImage(row.poster_path, "card", row.tmdb_id);
  return {
    id: row.tmdb_id,
    type: row.type,
    title: row.title,
    year: row.year ?? "",
    poster: img.src,
    category: row.category || row.type,
  };
}

export function getTrendingFallback(
  category: string | null | undefined,
  limit: number = 3
): SearchResultItem[] {
  const sqlite = getSqlite();
  const normalizedCat = category?.trim().toLowerCase() || null;

  if (normalizedCat) {
    const byCat = sqlite
      .prepare(
        `SELECT id, tmdb_id, type, title, original_title, year, popularity,
                poster_path, hydrated_at, category, search_vector
         FROM titles
         WHERE status = 'active' AND LOWER(category) = ?
         ORDER BY popularity DESC
         LIMIT ?`
      )
      .all(normalizedCat, limit) as CandidateRow[];

    if (byCat.length >= limit) {
      return byCat.map(mapRowToSearchItem);
    }

    const seen = new Set(byCat.map((r) => `${r.type}:${r.tmdb_id}`));
    const extra = sqlite
      .prepare(
        `SELECT id, tmdb_id, type, title, original_title, year, popularity,
                poster_path, hydrated_at, category, search_vector
         FROM titles
         WHERE status = 'active'
         ORDER BY popularity DESC
         LIMIT ?`
      )
      .all(limit + seen.size) as CandidateRow[];

    for (const row of extra) {
      if (byCat.length >= limit) break;
      const key = `${row.type}:${row.tmdb_id}`;
      if (!seen.has(key)) {
        seen.add(key);
        byCat.push(row);
      }
    }
    return byCat.map(mapRowToSearchItem);
  }

  const rows = sqlite
    .prepare(
      `SELECT id, tmdb_id, type, title, original_title, year, popularity,
              poster_path, hydrated_at, category, search_vector
       FROM titles
       WHERE status = 'active'
       ORDER BY popularity DESC
       LIMIT ?`
    )
    .all(limit) as CandidateRow[];

  return rows.map(mapRowToSearchItem);
}

export function searchLocalCatalog(options: {
  query: string;
  category?: string | null;
  limit?: number;
  offset?: number;
}): SearchResponse {
  const limit = Math.max(1, Math.min(options.limit ?? 40, 40));
  const offset = Math.max(0, options.offset ?? 0);
  const category = options.category?.trim().toLowerCase() || null;
  const queryNorm = normalizeSearchText(options.query);

  if (queryNorm.length < 2) {
    return {
      results: [],
      fallbackTrending: getTrendingFallback(category, 3),
      category,
      offset,
      limit,
      hasMore: false,
    };
  }

  const sqlite = getSqlite();
  const candidatesByKey = new Map<string, CandidateRow>();

  const collect = (rows: CandidateRow[]) => {
    for (const row of rows) {
      const key = `${row.type}:${row.tmdb_id}`;
      if (!candidatesByKey.has(key)) {
        candidatesByKey.set(key, row);
      }
    }
  };

  if (queryNorm.length === 2) {
    const likePrefix = `${queryNorm}%`;
    const prefixRows = sqlite
      .prepare(
        `SELECT id, tmdb_id, type, title, original_title, year, popularity,
                poster_path, hydrated_at, category, search_vector
         FROM titles
         WHERE status = 'active'
           AND (search_vector LIKE ? OR LOWER(title) LIKE ?)
           ${category ? "AND LOWER(category) = ?" : ""}
         ORDER BY popularity DESC
         LIMIT 120`
      )
      .all(
        ...(category
          ? [likePrefix, likePrefix, category]
          : [likePrefix, likePrefix])
      ) as CandidateRow[];
    collect(prefixRows);
  } else {
    // Tier 1: Exact substring phrase match via FTS5 trigram index
    const words = queryNorm.split(" ").filter((w) => w.length >= 3);
    if (words.length > 0) {
      const andExpr = words.map(buildFtsTerm).join(" AND ");
      try {
        const exactRows = sqlite
          .prepare(
            `SELECT t.id, t.tmdb_id, t.type, t.title, t.original_title, t.year,
                    t.popularity, t.poster_path, t.hydrated_at, t.category, t.search_vector
             FROM titles_fts
             JOIN titles t ON t.id = titles_fts.rowid
             WHERE titles_fts MATCH ?
               AND t.status = 'active'
               ${category ? "AND LOWER(t.category) = ?" : ""}
             ORDER BY t.popularity DESC
             LIMIT 160`
          )
          .all(...(category ? [andExpr, category] : [andExpr])) as CandidateRow[];
        collect(exactRows);
      } catch {
        // Fallback safely if FTS query parser rejects punctuation
      }
    }

    // Tier 2: Typo-tolerant FTS5 trigram OR union ordered by BM25 relevance
    if (candidatesByKey.size < 40) {
      const orExpr = buildTypoTrigramOrQuery(queryNorm);
      if (orExpr) {
        try {
          const fuzzyRows = sqlite
            .prepare(
              `SELECT t.id, t.tmdb_id, t.type, t.title, t.original_title, t.year,
                      t.popularity, t.poster_path, t.hydrated_at, t.category, t.search_vector
               FROM titles_fts
               JOIN titles t ON t.id = titles_fts.rowid
               WHERE titles_fts MATCH ?
                 AND t.status = 'active'
                 ${category ? "AND LOWER(t.category) = ?" : ""}
               ORDER BY bm25(titles_fts)
               LIMIT 250`
            )
            .all(...(category ? [orExpr, category] : [orExpr])) as CandidateRow[];
          collect(fuzzyRows);
        } catch {
          // Ignore malformed FTS expression
        }
      }

      if (candidatesByKey.size === 0 && !orExpr) {
        const escapedNorm = queryNorm.replace(/[\\%_]/g, "\\$&");
        const likeNorm = `%${escapedNorm}%`;
        const tokenPatterns = queryNorm
          .split(" ")
          .filter((w) => w.length >= 1)
          .slice(0, 3)
          .map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
        const tokenClause =
          tokenPatterns.length > 0
            ? ` OR (${tokenPatterns
                .map(() => "search_vector LIKE ? ESCAPE '\\'")
                .join(" AND ")})`
            : "";

        const shortTokenRows = sqlite
          .prepare(
            `SELECT id, tmdb_id, type, title, original_title, year, popularity,
                    poster_path, hydrated_at, category, search_vector
             FROM titles
             WHERE status = 'active'
               AND (search_vector LIKE ? ESCAPE '\\' OR LOWER(title) LIKE ? ESCAPE '\\'${tokenClause})
               ${category ? "AND LOWER(category) = ?" : ""}
             ORDER BY popularity DESC
             LIMIT 120`
          )
          .all(
            ...([
              likeNorm,
              likeNorm,
              ...tokenPatterns,
              ...(category ? [category] : []),
            ] as string[])
          ) as CandidateRow[];
        collect(shortTokenRows);
      }
    }
  }

  const scored: Array<{ row: CandidateRow; score: number }> = [];
  for (const row of candidatesByKey.values()) {
    const res = scoreCandidate(queryNorm, {
      title: row.title,
      originalTitle: row.original_title,
      popularity: row.popularity,
      hydratedAt: row.hydrated_at,
    });
    if (res.matched) {
      scored.push({ row, score: res.score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.row.popularity - a.row.popularity;
  });

  const pageSlice = scored.slice(offset, offset + limit);
  const results = pageSlice.map((entry) => mapRowToSearchItem(entry.row));
  const hasMore = scored.length > offset + limit;

  const fallbackCategory = category ?? results[0]?.category ?? null;
  const fallbackTrending =
    results.length === 0 ? getTrendingFallback(fallbackCategory, 3) : [];

  return {
    results,
    fallbackTrending,
    category: fallbackCategory,
    offset,
    limit,
    hasMore,
  };
}

export function dedupeSearchResultsByKey<
  T extends { id: string | number; subjectId?: string | null; type: string }
>(items: ReadonlyArray<T>): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const rawId =
      item.subjectId && String(item.subjectId).trim()
        ? String(item.subjectId).trim()
        : String(item.id);
    const key = `${item.type}:${rawId}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }
  return unique;
}

