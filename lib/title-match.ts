const ROMAN_NUMERALS: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

export interface TitleAnalysis {
  raw: string;
  normalized: string;
  baseTitle: string;
  installment: number | null;
  hasInstallment: boolean;
  tokens: string[];
}

function normalizeRawText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['"`’]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function analyzeTitle(title: string): TitleAnalysis {
  const raw = title.trim();
  const normalized = normalizeRawText(raw);

  // Strip common bracketed tags like [Hindi], (1997), [1080p]
  const unbracketed = raw
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .trim();
  const unbracketedNorm = normalizeRawText(unbracketed);

  // Look for installment numbers:
  // e.g. "Home Alone 3", "Home Alone: Part 2", "Home Alone Part II", "Rocky IV", "Avatar 2"
  let installment: number | null = null;
  let baseTitle = unbracketedNorm;

  // Pattern 1: "... part <num|roman>"
  const partMatch = unbracketedNorm.match(
    /\b(?:part|chapter|volume|vol|season)\s+(\d{1,2}|x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/i
  );
  if (partMatch) {
    const val = partMatch[1].toLowerCase();
    const num = Number.parseInt(val, 10);
    installment = Number.isFinite(num) ? num : (ROMAN_NUMERALS[val] ?? null);
    baseTitle = unbracketedNorm.slice(0, partMatch.index).trim();
  }

  // Pattern 2: trailing roman numeral (Rocky IV, Star Wars IV)
  if (installment === null) {
    const romanMatch = unbracketedNorm.match(/\b(x|ix|viii|vii|vi|v|iv|iii|ii)\b$/i);
    if (romanMatch) {
      const val = romanMatch[1].toLowerCase();
      installment = ROMAN_NUMERALS[val] ?? null;
      baseTitle = unbracketedNorm.slice(0, romanMatch.index).trim();
    }
  }

  // Pattern 3: trailing or standalone number after title (Home Alone 3, Shrek 2)
  if (installment === null) {
    const numMatch = unbracketedNorm.match(/\b(\d{1,2})\b(?:\s*[:\-].*)?$/i);
    if (numMatch) {
      const num = Number.parseInt(numMatch[1], 10);
      // Avoid matching years like 1997 or 2010
      if (num > 0 && num < 100) {
        installment = num;
        baseTitle = unbracketedNorm.slice(0, numMatch.index).trim();
      }
    }
  }

  // If subtitle exists with a colon, base title is the main title before colon
  if (baseTitle.includes(" ")) {
    const colonParts = unbracketed.split(/[:\-–—]/);
    if (colonParts.length > 1) {
      const firstPartNorm = normalizeRawText(colonParts[0]);
      if (firstPartNorm.length >= 3) {
        // If the first part itself had the installment, keep it
        const firstAnalysis = firstPartNorm.match(/\b(\d{1,2}|iv|iii|ii|v|vi)\b$/i);
        if (firstAnalysis && installment === null) {
          const v = firstAnalysis[1].toLowerCase();
          const n = Number.parseInt(v, 10);
          installment = Number.isFinite(n) ? n : (ROMAN_NUMERALS[v] ?? null);
        }
      }
    }
  }

  const tokens = baseTitle.split(" ").filter((t) => t.length > 0);

  return {
    raw,
    normalized,
    baseTitle: baseTitle || normalized,
    installment,
    hasInstallment: installment !== null,
    tokens,
  };
}

export interface TitleMatchOptions {
  queryTitle: string;
  candidateTitle: string;
  candidateOriginalTitle?: string;
  type?: "movie" | "tv";
  queryYear?: string | null;
  candidateYear?: string | null;
  maxYearDiff?: number;
}

export interface TitleMatchResult {
  strong: boolean;
  score: number;
  reason?: string;
}

export function evaluateStrictTitleMatch(options: TitleMatchOptions): TitleMatchResult {
  const query = analyzeTitle(options.queryTitle);
  const cand = analyzeTitle(options.candidateTitle);

  // If candidateOriginalTitle provided and candidateTitle didn't match, also analyze original title
  const candOrig = options.candidateOriginalTitle
    ? analyzeTitle(options.candidateOriginalTitle)
    : null;

  // Invariant 1: Installment numbers MUST match!
  // If query specifies installment 3 (e.g. "Home Alone 3"), candidate MUST have installment 3.
  // Matching "Home Alone" (installment null or 1) or "Home Alone 2" (installment 2) is STRICTLY REJECTED!
  if (query.hasInstallment) {
    if (!cand.hasInstallment && (!candOrig || !candOrig.hasInstallment)) {
      return { strong: false, score: 0, reason: "Query has installment but candidate does not" };
    }
    const candInst = cand.hasInstallment ? cand.installment : candOrig?.installment;
    if (candInst !== query.installment) {
      return {
        strong: false,
        score: 0,
        reason: `Installment mismatch: query=${query.installment} candidate=${candInst}`,
      };
    }
  } else if (cand.hasInstallment && cand.installment !== 1) {
    // Query does NOT have an installment, but candidate is a sequel (e.g. query "Home Alone", candidate "Home Alone 3")
    // Note: candidate having installment 1 (Part 1) can match unnumbered query, but installment > 1 is a sequel!
    return {
      strong: false,
      score: 0,
      reason: `Query is unnumbered but candidate is sequel installment ${cand.installment}`,
    };
  }

  // Invariant 2: Year difference check
  const qYear = options.queryYear ? Number.parseInt(options.queryYear.slice(0, 4), 10) : null;
  const cYear = options.candidateYear ? Number.parseInt(options.candidateYear.slice(0, 4), 10) : null;
  const maxYearDiff = options.maxYearDiff ?? 3;

  if (Number.isFinite(qYear) && Number.isFinite(cYear)) {
    const diff = Math.abs(qYear! - cYear!);
    if (diff > maxYearDiff) {
      return { strong: false, score: 0, reason: `Year difference ${diff} exceeds max ${maxYearDiff}` };
    }
  }

  // Base title matching
  const qBase = query.baseTitle;
  const cBase = cand.baseTitle;
  const cOrigBase = candOrig?.baseTitle;

  const isExactBase = qBase === cBase || (cOrigBase !== undefined && qBase === cOrigBase);
  const isExactFull = query.normalized === cand.normalized || (candOrig !== null && query.normalized === candOrig.normalized);

  let score = 0;
  if (isExactFull) {
    score = 1000;
  } else if (isExactBase) {
    score = 800;
  } else if (cBase.startsWith(qBase) || (cOrigBase && cOrigBase.startsWith(qBase))) {
    score = 600;
  } else if (qBase.startsWith(cBase)) {
    score = 500;
  } else {
    // Token overlap check
    const qTokens = new Set(query.tokens);
    const cTokens = new Set(cand.tokens);
    let common = 0;
    for (const t of qTokens) {
      if (cTokens.has(t)) common += 1;
    }
    const ratio = common / Math.max(qTokens.size, cTokens.size);
    if (ratio >= 0.75) {
      score = Math.round(ratio * 400);
    } else {
      return { strong: false, score: 0, reason: "Insufficient base title token overlap" };
    }
  }

  if (Number.isFinite(qYear) && Number.isFinite(cYear)) {
    const diff = Math.abs(qYear! - cYear!);
    if (diff === 0) score += 150;
    else if (diff === 1) score += 50;
    else score -= diff * 30;
  }

  return {
    strong: score >= 400,
    score,
  };
}
