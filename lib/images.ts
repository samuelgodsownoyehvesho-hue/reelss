export type ImageSlot = "card" | "hero" | "detail";

export interface ResolvedImage {
  src: string | null;
  gradient: string;
  blurDataURL: string;
}

const TMDB_WIDTH_MAP: Record<ImageSlot, string> = {
  card: "w342",
  detail: "w500",
  hero: "w1280",
};

const GRADIENT_PALETTES: ReadonlyArray<readonly [string, string, string]> = [
  ["#1f1b24", "#2c1e24", "#141414"],
  ["#182028", "#232e3b", "#141414"],
  ["#24191c", "#3a161b", "#141414"],
  ["#1a221d", "#243128", "#141414"],
  ["#211e2b", "#2d283e", "#141414"],
  ["#26201a", "#382c21", "#141414"],
];

export function isAiCoversEnabled(): boolean {
  return process.env.COVERS?.trim().toLowerCase() === "ai";
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0);
}

export function deterministicGradient(seed: string | number): string {
  const index = hashSeed(String(seed)) % GRADIENT_PALETTES.length;
  const [c1, c2, c3] = GRADIENT_PALETTES[index];
  return `linear-gradient(135deg, ${c1} 0%, ${c2} 52%, ${c3} 100%)`;
}

export function createBlurDataUrl(seed: string | number): string {
  const index = hashSeed(String(seed)) % GRADIENT_PALETTES.length;
  const [c1, c2] = GRADIENT_PALETTES[index];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9" viewBox="0 0 16 9"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="16" height="9" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function resolveTmdbImage(
  path: string | null | undefined,
  slot: ImageSlot,
  fallbackSeed: string | number = "reel"
): ResolvedImage {
  const gradient = deterministicGradient(fallbackSeed);
  const blurDataURL = createBlurDataUrl(fallbackSeed);

  if (!path || typeof path !== "string") {
    return { src: null, gradient, blurDataURL };
  }

  const trimmed = path.trim();
  if (!trimmed) {
    return { src: null, gradient, blurDataURL };
  }

  // AI-generated demo stills are disabled by default and gated behind COVERS=ai
  if (trimmed.startsWith("/demo/")) {
    if (isAiCoversEnabled()) {
      return { src: trimmed, gradient, blurDataURL };
    }
    return { src: null, gradient, blurDataURL };
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return { src: trimmed, gradient, blurDataURL };
  }

  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const width = TMDB_WIDTH_MAP[slot];
  return {
    src: `https://image.tmdb.org/t/p/${width}${normalizedPath}`,
    gradient,
    blurDataURL,
  };
}
