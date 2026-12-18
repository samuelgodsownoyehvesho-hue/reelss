import {
  fetchMovieboxFilterCatalog,
  fetchMovieboxLiveFeed,
  type MovieboxSearchItem,
} from "./moviebox";
import type { NormalizedGenre, NormalizedTitle } from "./seed-catalog";
import {
  dedupeNollywoodTitles,
  hashSubjectIdToSafeInt,
  isNollywoodSearchQuery,
  NOLLYWOOD_SORTS,
  NOLLYWOOD_SUBGENRES,
  type NollywoodMediaType,
  type NollywoodSort,
} from "./nollywood-utils";

export {
  dedupeNollywoodTitles,
  hashSubjectIdToSafeInt,
  isNollywoodSearchQuery,
  NOLLYWOOD_SORTS,
  NOLLYWOOD_SUBGENRES,
  type NollywoodMediaType,
  type NollywoodSort,
};

export interface NollywoodPageResult {
  items: NormalizedTitle[];
  page: number;
  perPage: number;
  hasMore: boolean;
  totalCount: number;
  sort: NollywoodSort;
  mediaType: NollywoodMediaType;
  genre: string;
}

const NOLLYWOOD_CACHE_TTL_MS = 4 * 60 * 1000;
const nollywoodPageCache = new Map<
  string,
  { expiresAt: number; data: NollywoodPageResult }
>();
const nollywoodFeaturedCache: {
  expiresAt: number;
  data: NormalizedTitle[] | null;
} = {
  expiresAt: 0,
  data: null,
};

function parseMovieboxGenres(rawGenre?: string): NormalizedGenre[] {
  const names = (rawGenre || "")
    .split(/[,/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: NormalizedGenre[] = [];
  const seen = new Set<string>();
  const addGenre = (name: string, idOffset: number) => {
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: 950 + idOffset, name });
  };

  names.slice(0, 3).forEach((name, idx) => {
    const titled = name.charAt(0).toUpperCase() + name.slice(1);
    addGenre(titled, idx);
  });
  if (!seen.has("nollywood")) {
    out.push({ id: 990, name: "Nollywood" });
  }
  return out;
}

export function movieboxItemToNormalizedTitle(
  item: MovieboxSearchItem,
  category = "nollywood"
): NormalizedTitle {
  const subjectId = item.subjectId.trim();
  const numericId = hashSubjectIdToSafeInt(subjectId);
  const runtimeMinutes =
    item.durationSeconds && item.durationSeconds > 60
      ? Math.round(item.durationSeconds / 60)
      : null;

  return {
    id: numericId,
    subjectId,
    imdbId: null,
    type: item.type,
    title: item.title,
    originalTitle: item.title,
    year: item.year || (item.releaseDate || "").slice(0, 4),
    rating: item.rating ?? 0,
    popularity: 200,
    category,
    overview:
      item.overview ||
      `Nollywood ${item.type === "tv" ? "series" : "movie"} streaming in HD and ready for direct MP4 download.`,
    backdrop: item.poster,
    poster: item.poster,
    genres: parseMovieboxGenres(item.genre),
    runtime: runtimeMinutes,
    releaseDate: item.releaseDate,
  };
}

const VERIFIED_NOLLYWOOD_FALLBACK: ReadonlyArray<NormalizedTitle> = [
  {
    id: hashSubjectIdToSafeInt("3548010662540495040"),
    subjectId: "3548010662540495040",
    imdbId: null,
    type: "movie",
    title: "A Tribe Called Judah",
    originalTitle: "A Tribe Called Judah",
    year: "2023",
    rating: 6.4,
    popularity: 240,
    category: "nollywood",
    overview:
      "A single mother's five sons plot a daring mall heist when she is diagnosed with a life-threatening illness, only to clash with ruthless armed robbers.",
    backdrop: null,
    poster: null,
    genres: [{ id: 35, name: "Comedy" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("3722062946269315024"),
    subjectId: "3722062946269315024",
    imdbId: null,
    type: "movie",
    title: "Jagun Jagun",
    originalTitle: "Jagun Jagun",
    year: "2023",
    rating: 7.4,
    popularity: 238,
    category: "nollywood",
    overview:
      "A young warrior joins an elite private army led by a ruthless warlord, only to uncover dark truths and forbidden love.",
    backdrop: null,
    poster: null,
    genres: [{ id: 28, name: "Action" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("6362380029225487048"),
    subjectId: "6362380029225487048",
    imdbId: null,
    type: "movie",
    title: "Jagun Jagun 2 (War of Warriors)",
    originalTitle: "Jagun Jagun 2 (War of Warriors)",
    year: "2026",
    rating: 6.9,
    popularity: 236,
    category: "nollywood",
    overview:
      "Rival kingdoms and warriors collide in an epic continuation of power, loyalty, and betrayal.",
    backdrop: null,
    poster: null,
    genres: [{ id: 28, name: "Action" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("3899255236564764328"),
    subjectId: "3899255236564764328",
    imdbId: null,
    type: "movie",
    title: "Gangs of Lagos",
    originalTitle: "Gangs of Lagos",
    year: "2023",
    rating: 6.5,
    popularity: 232,
    category: "nollywood",
    overview:
      "Childhood friends growing up on the streets of Isale Eko navigate political violence and gang warfare in Lagos.",
    backdrop: null,
    poster: null,
    genres: [{ id: 80, name: "Crime" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("5729660699144505504"),
    subjectId: "5729660699144505504",
    imdbId: null,
    type: "movie",
    title: "Brotherhood",
    originalTitle: "Brotherhood",
    year: "2022",
    rating: 6.2,
    popularity: 225,
    category: "nollywood",
    overview:
      "Two orphaned twin brothers find themselves on opposite sides of the law in Lagos—one a police detective, the other a daring heist mastermind.",
    backdrop: null,
    poster: null,
    genres: [{ id: 28, name: "Action" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("9049789850181927512"),
    subjectId: "9049789850181927512",
    imdbId: null,
    type: "movie",
    title: "Christmas in Lagos",
    originalTitle: "Christmas in Lagos",
    year: "2024",
    rating: 5.8,
    popularity: 215,
    category: "nollywood",
    overview:
      "Detty December festivities in Lagos spark tangled love triangles, family reunions, and high-energy romance.",
    backdrop: null,
    poster: null,
    genres: [{ id: 35, name: "Comedy" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("4711765984854559208"),
    subjectId: "4711765984854559208",
    imdbId: null,
    type: "tv",
    title: "Blood Sisters",
    originalTitle: "Blood Sisters",
    year: "2022",
    rating: 6.6,
    popularity: 220,
    category: "nollywood",
    overview:
      "Bound by a dangerous secret, best friends Sarah and Kemi become fugitives after a groom disappears during an engagement party.",
    backdrop: null,
    poster: null,
    genres: [{ id: 18, name: "Drama" }, { id: 990, name: "Nollywood" }],
  },
  {
    id: hashSubjectIdToSafeInt("6811329115606991904"),
    subjectId: "6811329115606991904",
    imdbId: null,
    type: "tv",
    title: "Seven Doors",
    originalTitle: "Seven Doors",
    year: "2024",
    rating: 7.1,
    popularity: 218,
    category: "nollywood",
    overview:
      "A Yoruba king marries outside his lineage, threatening an ancient dynasty as political scheming and supernatural reckonings unfold.",
    backdrop: null,
    poster: null,
    genres: [{ id: 18, name: "Drama" }, { id: 990, name: "Nollywood" }],
  },
];

export async function getNollywoodCatalogPage(options: {
  page?: number;
  perPage?: number;
  sort?: NollywoodSort;
  mediaType?: NollywoodMediaType;
  genre?: string;
  forceRefresh?: boolean;
} = {}): Promise<NollywoodPageResult> {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const perPage = Math.min(48, Math.max(12, Math.floor(options.perPage ?? 24)));
  const sort: NollywoodSort = options.sort ?? "Hottest";
  const mediaType: NollywoodMediaType = options.mediaType ?? "movie";
  const genre = (options.genre || "All").trim() || "All";
  const forceRefresh = Boolean(options.forceRefresh);

  const cacheKey = `${mediaType}:${sort}:${genre.toLowerCase()}:${page}:${perPage}`;
  const now = Date.now();
  const cached = !forceRefresh ? nollywoodPageCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  let items: NormalizedTitle[] = [];
  let hasMore = false;
  let totalCount = 0;

  if (mediaType === "all") {
    const half = Math.max(10, Math.ceil(perPage / 2));
    const [moviesRes, tvRes] = await Promise.all([
      fetchMovieboxFilterCatalog({
        country: "Nigeria",
        channelId: 1,
        sort,
        genre,
        page,
        perPage: half,
      }),
      fetchMovieboxFilterCatalog({
        country: "Nigeria",
        channelId: 2,
        sort,
        genre,
        page,
        perPage: half,
      }),
    ]);

    const movieNorm = moviesRes.items.map((x) =>
      movieboxItemToNormalizedTitle(x, "nollywood")
    );
    const tvNorm = tvRes.items.map((x) =>
      movieboxItemToNormalizedTitle(x, "nollywood")
    );
    const interleaved: NormalizedTitle[] = [];
    const maxLen = Math.max(movieNorm.length, tvNorm.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (i < movieNorm.length) interleaved.push(movieNorm[i]);
      if (i < tvNorm.length) interleaved.push(tvNorm[i]);
    }
    items = dedupeNollywoodTitles(interleaved);
    hasMore = moviesRes.hasMore || tvRes.hasMore;
    totalCount = Math.max(moviesRes.totalCount, tvRes.totalCount);
  } else {
    const res = await fetchMovieboxFilterCatalog({
      country: "Nigeria",
      channelId: mediaType === "tv" ? 2 : 1,
      sort,
      genre,
      page,
      perPage,
    });
    items = dedupeNollywoodTitles(
      res.items.map((x) => movieboxItemToNormalizedTitle(x, "nollywood"))
    );
    hasMore = res.hasMore;
    totalCount = res.totalCount;
  }

  // On page 1 with "All" genres and "movie" / "all", also prepend curated Nollywood home shelves if sparse or to keep blockbusters prominent
  if (
    page === 1 &&
    genre.toLowerCase() === "all" &&
    sort === "Hottest" &&
    mediaType !== "tv"
  ) {
    const feed = await fetchMovieboxLiveFeed().catch(() => ({
      trending: [],
      sections: [],
    }));
    const nollySections = feed.sections
      .filter((s) => /nollywood/i.test(s.title))
      .flatMap((s) => s.items)
      .map((x) => movieboxItemToNormalizedTitle(x, "nollywood"));
    if (nollySections.length > 0) {
      items = dedupeNollywoodTitles([...nollySections, ...items]);
    }
  }

  if (items.length === 0 && page === 1) {
    items = VERIFIED_NOLLYWOOD_FALLBACK.filter(
      (x) => mediaType === "all" || x.type === mediaType
    );
    totalCount = items.length;
    hasMore = false;
  }

  const result: NollywoodPageResult = {
    items,
    page,
    perPage,
    hasMore,
    totalCount,
    sort,
    mediaType,
    genre,
  };

  if (items.length > 0) {
    nollywoodPageCache.set(cacheKey, {
      expiresAt: Date.now() + NOLLYWOOD_CACHE_TTL_MS,
      data: result,
    });
  }

  return result;
}

export async function getNollywoodFeaturedTitles(
  limit = 20,
  forceRefresh = false
): Promise<NormalizedTitle[]> {
  const now = Date.now();
  if (
    !forceRefresh &&
    nollywoodFeaturedCache.data &&
    nollywoodFeaturedCache.expiresAt > now
  ) {
    return nollywoodFeaturedCache.data.slice(0, limit);
  }

  const [feed, hottestMovies, latestMovies] = await Promise.all([
    fetchMovieboxLiveFeed().catch(() => ({ trending: [], sections: [] })),
    fetchMovieboxFilterCatalog({
      country: "Nigeria",
      channelId: 1,
      sort: "Hottest",
      page: 1,
      perPage: 24,
    }).catch(() => ({ items: [], page: 1, perPage: 24, hasMore: false, totalCount: 0 })),
    fetchMovieboxFilterCatalog({
      country: "Nigeria",
      channelId: 1,
      sort: "Latest",
      page: 1,
      perPage: 12,
    }).catch(() => ({ items: [], page: 1, perPage: 12, hasMore: false, totalCount: 0 })),
  ]);

  const curatedFromHome = feed.sections
    .filter((s) => /nollywood/i.test(s.title))
    .flatMap((s) => s.items)
    .map((x) => movieboxItemToNormalizedTitle(x, "nollywood"));

  const hottestNorm = hottestMovies.items.map((x) =>
    movieboxItemToNormalizedTitle(x, "nollywood")
  );
  const latestNorm = latestMovies.items.map((x) =>
    movieboxItemToNormalizedTitle(x, "nollywood")
  );

  const combined = dedupeNollywoodTitles([
    ...curatedFromHome,
    ...hottestNorm,
    ...latestNorm,
  ]);

  const finalList =
    combined.length > 0 ? combined : [...VERIFIED_NOLLYWOOD_FALLBACK];

  nollywoodFeaturedCache.data = finalList;
  nollywoodFeaturedCache.expiresAt = Date.now() + NOLLYWOOD_CACHE_TTL_MS;

  return finalList.slice(0, limit);
}
