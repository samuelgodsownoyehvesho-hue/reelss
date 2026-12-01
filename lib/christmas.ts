import type { NormalizedGenre, NormalizedTitle } from "./seed-catalog";

export type ChristmasMood = "all" | "classics" | "family" | "romance" | "action";

export type HolidayCardThemeId =
  | "midnight-marquee"
  | "fireside-reel"
  | "snowbound-express";

export interface ChristmasMovieEntry extends NormalizedTitle {
  mood: Exclude<ChristmasMood, "all">;
  curatedNote: string;
}

export interface HolidayCardTheme {
  id: HolidayCardThemeId;
  name: string;
  subtitle: string;
  image: string;
  frameClass: string;
  accentColor: string;
  defaultMovieId: number;
  defaultHeadline: string;
}

export interface HolidayGreetingPreset {
  id: string;
  label: string;
  headline: string;
  message: string;
}

export const CHRISTMAS_MOODS: ReadonlyArray<{
  id: ChristmasMood;
  label: string;
  blurb: string;
}> = [
  {
    id: "all",
    label: "All Picks",
    blurb: "Verified holiday features ready to stream or download in MP4.",
  },
  {
    id: "classics",
    label: "Timeless Classics",
    blurb: "Beloved seasonal staples built for a quiet winter evening.",
  },
  {
    id: "family",
    label: "Family & Animated",
    blurb: "Hand-crafted animation and warm all-ages Christmas adventures.",
  },
  {
    id: "romance",
    label: "Winter Romance",
    blurb: "Snowbound cottages, London lights, and second-chance December stories.",
  },
  {
    id: "action",
    label: "Festive Action",
    blurb: "High-stakes Christmas Eve blockbusters with plenty of sparks.",
  },
];

function makeGenres(names: string[]): NormalizedGenre[] {
  const idByName: Record<string, number> = {
    Action: 28,
    Adventure: 12,
    Animation: 16,
    Comedy: 35,
    Drama: 18,
    Family: 10751,
    Fantasy: 14,
    Romance: 10749,
    Thriller: 53,
  };
  return names.map((name, index) => ({
    id: idByName[name] ?? 900 + index,
    name,
  }));
}

export const CHRISTMAS_MOVIES: readonly ChristmasMovieEntry[] = [
  {
    id: 508965,
    imdbId: "tt4729430",
    type: "movie",
    title: "Klaus",
    originalTitle: "Klaus",
    year: "2019",
    rating: 8.2,
    popularity: 245,
    category: "animation",
    mood: "family",
    curatedNote:
      "Luminous hand-drawn 2D artistry that turns an icy Arctic outpost into a heartfelt origin story.",
    overview:
      "A simple act of kindness always sparks another, even in a frozen, faraway place. When Smeerensburg's new postman, Jesper, befriends toymaker Klaus, their gifts melt an age-old feud and deliver a sleigh full of holiday traditions.",
    poster: "https://images.metahub.space/poster/small/tt4729430/img",
    backdrop: "https://images.metahub.space/background/medium/tt4729430/img",
    genres: makeGenres(["Animation", "Adventure", "Comedy", "Family"]),
    runtime: 97,
    status: "Released",
    releaseDate: "2019-11-15",
  },
  {
    id: 1585,
    imdbId: "tt0038650",
    type: "movie",
    title: "It's a Wonderful Life",
    originalTitle: "It's a Wonderful Life",
    year: "1947",
    rating: 8.6,
    popularity: 240,
    category: "drama",
    mood: "classics",
    curatedNote:
      "Frank Capra's essential Christmas Eve portrait of small-town grace and quiet resilience.",
    overview:
      "An angel is sent from Heaven to help a desperately frustrated businessman see the value of his own life.",
    poster: "https://images.metahub.space/poster/small/tt0038650/img",
    backdrop: "https://images.metahub.space/background/medium/tt0038650/img",
    genres: makeGenres(["Drama", "Family", "Fantasy"]),
    runtime: 131,
    status: "Released",
    releaseDate: "1947-01-07",
  },
  {
    id: 840430,
    imdbId: "tt14849194",
    type: "movie",
    title: "The Holdovers",
    originalTitle: "The Holdovers",
    year: "2023",
    rating: 7.9,
    popularity: 235,
    category: "drama",
    mood: "classics",
    curatedNote:
      "Crisp 1970s winter grain, sharp humor, and unexpected warmth inside a snowed-in New England prep school.",
    overview:
      "In 1970, a curmudgeonly history teacher at a New England boarding school remains on campus during Christmas break to supervise held over students, and ends up forming an unlikely bond with a brainy but damaged troublemaker.",
    poster: "https://images.metahub.space/poster/small/tt14849194/img",
    backdrop: "https://images.metahub.space/background/medium/tt14849194/img",
    genres: makeGenres(["Comedy", "Drama"]),
    runtime: 133,
    status: "Released",
    releaseDate: "2023-10-27",
  },
  {
    id: 771,
    imdbId: "tt0099785",
    type: "movie",
    title: "Home Alone",
    originalTitle: "Home Alone",
    year: "1990",
    rating: 7.8,
    popularity: 252,
    category: "comedy",
    mood: "classics",
    curatedNote:
      "John Williams' sleigh-bell score and Winnetka holiday lights make this the definitive December crowd-pleaser.",
    overview:
      "An eight-year-old troublemaker, mistakenly left home alone, must defend his home against a pair of burglars on Christmas Eve.",
    poster: "https://images.metahub.space/poster/small/tt0099785/img",
    backdrop: "https://images.metahub.space/background/medium/tt0099785/img",
    genres: makeGenres(["Comedy", "Family"]),
    runtime: 103,
    status: "Released",
    releaseDate: "1990-11-16",
  },
  {
    id: 10719,
    imdbId: "tt0319343",
    type: "movie",
    title: "Elf",
    originalTitle: "Elf",
    year: "2003",
    rating: 7.1,
    popularity: 248,
    category: "comedy",
    mood: "classics",
    curatedNote:
      "Pure New York storefront magic led by Buddy's infectious enthusiasm.",
    overview:
      "A man raised by Santa's elves travels from the North Pole to New York City to meet his biological father, who doesn't know he exists and is in desperate need of some Christmas spirit.",
    poster: "https://images.metahub.space/poster/small/tt0319343/img",
    backdrop: "https://images.metahub.space/background/medium/tt0319343/img",
    genres: makeGenres(["Adventure", "Comedy", "Family"]),
    runtime: 97,
    status: "Released",
    releaseDate: "2003-11-07",
  },
  {
    id: 562,
    imdbId: "tt0095016",
    type: "movie",
    title: "Die Hard",
    originalTitle: "Die Hard",
    year: "1988",
    rating: 8.2,
    popularity: 238,
    category: "action",
    mood: "action",
    curatedNote:
      "Nakatomi Plaza's holiday office party remains the sharpest Christmas Eve action thriller ever filmed.",
    overview:
      "A New York City cop tries to save his wife and several others taken hostage by terrorists during a Christmas party in a Los Angeles skyscraper.",
    poster: "https://images.metahub.space/poster/small/tt0095016/img",
    backdrop: "https://images.metahub.space/background/medium/tt0095016/img",
    genres: makeGenres(["Action", "Thriller"]),
    runtime: 132,
    status: "Released",
    releaseDate: "1988-07-15",
  },
  {
    id: 1581,
    imdbId: "tt0457939",
    type: "movie",
    title: "The Holiday",
    originalTitle: "The Holiday",
    year: "2006",
    rating: 7.0,
    popularity: 220,
    category: "comedy",
    mood: "romance",
    curatedNote:
      "Snow-dusted Surrey cottage interiors and Nancy Meyers comfort cinema at its finest.",
    overview:
      "Amanda lives in LA and is a movie trailer editor. Iris lives in Surrey and is a journalist. The two decide to swap houses for two weeks at Christmas - both trying to forget their troubled love lives, until love finds them anyway.",
    poster: "https://images.metahub.space/poster/small/tt0457939/img",
    backdrop: "https://images.metahub.space/background/medium/tt0457939/img",
    genres: makeGenres(["Comedy", "Romance"]),
    runtime: 136,
    status: "Released",
    releaseDate: "2006-12-08",
  },
  {
    id: 549053,
    imdbId: "tt8623904",
    type: "movie",
    title: "Last Christmas",
    originalTitle: "Last Christmas",
    year: "2019",
    rating: 6.5,
    popularity: 196,
    category: "comedy",
    mood: "romance",
    curatedNote:
      "Twilight walks down Covent Garden's fairy-lit arcades set to George Michael.",
    overview:
      "Kate is a young woman subscribed to bad decisions. Working as an elf in a year-round Christmas store is not good for the wannabe singer. However, she meets Tom there. Her life takes a new turn--that seems too good to be true.",
    poster: "https://images.metahub.space/poster/small/tt8623904/img",
    backdrop: "https://images.metahub.space/background/medium/tt8623904/img",
    genres: makeGenres(["Comedy", "Drama", "Romance"]),
    runtime: 103,
    status: "Released",
    releaseDate: "2019-11-08",
  },
  {
    id: 5255,
    imdbId: "tt0338348",
    type: "movie",
    title: "The Polar Express",
    originalTitle: "The Polar Express",
    year: "2004",
    rating: 6.6,
    popularity: 229,
    category: "animation",
    mood: "family",
    curatedNote:
      "A steaming midnight locomotive bound for the Arctic Circle with hot cocoa on board.",
    overview:
      "On Christmas Eve, a young boy embarks on a magical adventure to the North Pole on the Polar Express, while learning about friendship, bravery, and the spirit of Christmas.",
    poster: "https://images.metahub.space/poster/small/tt0338348/img",
    backdrop: "https://images.metahub.space/background/medium/tt0338348/img",
    genres: makeGenres(["Animation", "Adventure", "Family"]),
    runtime: 100,
    status: "Released",
    releaseDate: "2004-11-10",
  },
  {
    id: 51052,
    imdbId: "tt1430607",
    type: "movie",
    title: "Arthur Christmas",
    originalTitle: "Arthur Christmas",
    year: "2011",
    rating: 7.1,
    popularity: 210,
    category: "animation",
    mood: "family",
    curatedNote:
      "Aardman's clever, warm-hearted dash to deliver one forgotten bicycle before sunrise.",
    overview:
      "Santa's clumsy son Arthur sets out on a mission with Grandsanta to give out a misplaced present to a young girl in less than two hours on Christmas Day.",
    poster: "https://images.metahub.space/poster/small/tt1430607/img",
    backdrop: "https://images.metahub.space/background/medium/tt1430607/img",
    genres: makeGenres(["Animation", "Adventure", "Comedy", "Family"]),
    runtime: 97,
    status: "Released",
    releaseDate: "2011-11-11",
  },
  {
    id: 9479,
    imdbId: "tt0107688",
    type: "movie",
    title: "The Nightmare Before Christmas",
    originalTitle: "The Nightmare Before Christmas",
    year: "1993",
    rating: 7.9,
    popularity: 230,
    category: "animation",
    mood: "family",
    curatedNote:
      "Stop-motion gothic whimsy underscored by Danny Elfman's unforgettable winter melodies.",
    overview:
      "Jack Skellington, king of Halloween Town, discovers Christmas Town, but his attempts to bring Christmas to his home causes confusion.",
    poster: "https://images.metahub.space/poster/small/tt0107688/img",
    backdrop: "https://images.metahub.space/background/medium/tt0107688/img",
    genres: makeGenres(["Animation", "Adventure", "Family", "Fantasy"]),
    runtime: 76,
    status: "Released",
    releaseDate: "1993-10-29",
  },
  {
    id: 17979,
    imdbId: "tt1067106",
    type: "movie",
    title: "A Christmas Carol",
    originalTitle: "A Christmas Carol",
    year: "2009",
    rating: 6.8,
    popularity: 204,
    category: "animation",
    mood: "classics",
    curatedNote:
      "Victorian London fog, candlelight, and Dickens' timeless midnight reckoning.",
    overview:
      "Ebenezer Scrooge, a miserly old moneylender, is visited by three Christmas spirits on Christmas Eve. Scrooge embarks on a journey of self-redemption to mend his miserly ways.",
    poster: "https://images.metahub.space/poster/small/tt1067106/img",
    backdrop: "https://images.metahub.space/background/medium/tt1067106/img",
    genres: makeGenres(["Animation", "Drama", "Family"]),
    runtime: 96,
    status: "Released",
    releaseDate: "2009-11-06",
  },
  {
    id: 8871,
    imdbId: "tt0170016",
    type: "movie",
    title: "How the Grinch Stole Christmas",
    originalTitle: "How the Grinch Stole Christmas",
    year: "2000",
    rating: 6.4,
    popularity: 215,
    category: "comedy",
    mood: "family",
    curatedNote:
      "Jim Carrey's towering comedic turn atop Mount Crumpit overlooking Whoville.",
    overview:
      "On the outskirts of Whoville lives a green, revenge-seeking Grinch who plans to ruin Christmas for all of the citizens of the town.",
    poster: "https://images.metahub.space/poster/small/tt0170016/img",
    backdrop: "https://images.metahub.space/background/medium/tt0170016/img",
    genres: makeGenres(["Comedy", "Family", "Fantasy"]),
    runtime: 105,
    status: "Released",
    releaseDate: "2000-11-17",
  },
  {
    id: 360920,
    imdbId: "tt2709692",
    type: "movie",
    title: "The Grinch",
    originalTitle: "The Grinch",
    year: "2018",
    rating: 6.4,
    popularity: 212,
    category: "animation",
    mood: "family",
    curatedNote:
      "Bright snowy Whoville rooftops and playful family slapstick for younger viewers.",
    overview:
      "A grumpy Grinch plots to ruin Christmas for the village of Whoville.",
    poster: "https://images.metahub.space/poster/small/tt2709692/img",
    backdrop: "https://images.metahub.space/background/medium/tt2709692/img",
    genres: makeGenres(["Animation", "Comedy", "Family"]),
    runtime: 85,
    status: "Released",
    releaseDate: "2018-11-09",
  },
  {
    id: 527435,
    imdbId: "tt2990140",
    type: "movie",
    title: "The Christmas Chronicles",
    originalTitle: "The Christmas Chronicles",
    year: "2018",
    rating: 7.0,
    popularity: 209,
    category: "comedy",
    mood: "family",
    curatedNote:
      "Kurt Russell steers a roaring sleigh chase across Chicago on Christmas Eve.",
    overview:
      "The story of sister and brother, Kate and Teddy Pierce, whose Christmas Eve plan to catch Santa Claus on camera turns into an unexpected journey that most kids could only dream about.",
    poster: "https://images.metahub.space/poster/small/tt2990140/img",
    backdrop: "https://images.metahub.space/background/medium/tt2990140/img",
    genres: makeGenres(["Adventure", "Comedy", "Family"]),
    runtime: 104,
    status: "Released",
    releaseDate: "2018-11-22",
  },
  {
    id: 632856,
    imdbId: "tt10999120",
    type: "movie",
    title: "Spirited",
    originalTitle: "Spirited",
    year: "2022",
    rating: 6.6,
    popularity: 194,
    category: "comedy",
    mood: "family",
    curatedNote:
      "Big-band Broadway showstoppers twist A Christmas Carol upside down.",
    overview:
      'In this sharp-witted musical comedy, the Ghost of Christmas Present decides to shake up the afterlife\'s annual redemption program by targeting a man the system has officially labeled "unredeemable."',
    poster: "https://images.metahub.space/poster/small/tt10999120/img",
    backdrop: "https://images.metahub.space/background/medium/tt10999120/img",
    genres: makeGenres(["Comedy", "Family", "Fantasy"]),
    runtime: 127,
    status: "Released",
    releaseDate: "2022-11-11",
  },
  {
    id: 9043,
    imdbId: "tt0356680",
    type: "movie",
    title: "The Family Stone",
    originalTitle: "The Family Stone",
    year: "2005",
    rating: 6.3,
    popularity: 185,
    category: "drama",
    mood: "romance",
    curatedNote:
      "A chaotic New England family gathering filled with sharp dialogue and genuine holiday heart.",
    overview:
      "An uptight businesswoman accompanies her boyfriend to his eccentric and outgoing family's annual Christmas celebration and finds that she's a fish out of water in their free-spirited way of life.",
    poster: "https://images.metahub.space/poster/small/tt0356680/img",
    backdrop: "https://images.metahub.space/background/medium/tt0356680/img",
    genres: makeGenres(["Comedy", "Drama", "Romance"]),
    runtime: 103,
    status: "Released",
    releaseDate: "2005-12-16",
  },
  {
    id: 899112,
    imdbId: "tt12003946",
    type: "movie",
    title: "Violent Night",
    originalTitle: "Violent Night",
    year: "2022",
    rating: 6.7,
    popularity: 218,
    category: "action",
    mood: "action",
    curatedNote:
      "David Harbour's weary, hammer-wielding Santa turns a mansion siege into festive mayhem.",
    overview:
      "When an elite team of mercenaries breaks into a family compound on Christmas Eve, a disgruntled Santa Claus must take them out to save both the hostages and his Holiday.",
    poster: "https://images.metahub.space/poster/small/tt12003946/img",
    backdrop: "https://images.metahub.space/background/medium/tt12003946/img",
    genres: makeGenres(["Action", "Comedy", "Thriller"]),
    runtime: 112,
    status: "Released",
    releaseDate: "2022-12-02",
  },
  {
    id: 845781,
    imdbId: "tt14948432",
    type: "movie",
    title: "Red One",
    originalTitle: "Red One",
    year: "2024",
    rating: 6.2,
    popularity: 224,
    category: "action",
    mood: "action",
    curatedNote:
      "Big-screen North Pole security rescue mission built for popcorn-night spectacle.",
    overview:
      "After Santa Claus is kidnapped, the North Pole's Head of Security must team up with a notorious hacker in a globe-trotting, action-packed mission to save Christmas.",
    poster: "https://images.metahub.space/poster/small/tt14948432/img",
    backdrop: "https://images.metahub.space/background/medium/tt14948432/img",
    genres: makeGenres(["Action", "Adventure", "Fantasy"]),
    runtime: 124,
    status: "Released",
    releaseDate: "2024-11-15",
  },
];

export const HOLIDAY_CARD_THEMES: readonly HolidayCardTheme[] = [
  {
    id: "midnight-marquee",
    name: "Midnight Marquee",
    subtitle: "35mm Winter Premiere",
    image: "/christmas/midnight-marquee.jpg",
    frameClass: "border-[#D8B979]/40 bg-[#101412]",
    accentColor: "#D8B979",
    defaultMovieId: 1585,
    defaultHeadline: "Season's Screenings",
  },
  {
    id: "fireside-reel",
    name: "Fireside Reel",
    subtitle: "Christmas Eve Hearth Edition",
    image: "/christmas/fireside-reel.jpg",
    frameClass: "border-[#C81E2B]/45 bg-[#161110]",
    accentColor: "#E2C98A",
    defaultMovieId: 508965,
    defaultHeadline: "Warm Wishes & Cinema",
  },
  {
    id: "snowbound-express",
    name: "Snowbound Express",
    subtitle: "Twilight Alpine Dispatch",
    image: "/christmas/snowbound-express.jpg",
    frameClass: "border-[#7EA8A2]/35 bg-[#0D1517]",
    accentColor: "#9FD1C9",
    defaultMovieId: 5255,
    defaultHeadline: "A Winter Watch Night",
  },
];

export const HOLIDAY_GREETING_PRESETS: readonly HolidayGreetingPreset[] = [
  {
    id: "hearth",
    label: "Cozy Watch Night",
    headline: "Season's Screenings",
    message:
      "Pour something warm, turn down the lights, and queue this one up for a quiet Christmas night.",
  },
  {
    id: "classic",
    label: "Timeless Double Feature",
    headline: "Warm Wishes & Cinema",
    message:
      "Wishing you peaceful holidays, glowing lights, and a film worth rewatching every December.",
  },
  {
    id: "family",
    label: "Family Gathering",
    headline: "Home for the Holidays",
    message:
      "Saving you the best seat on the couch. Open the link below whenever you're ready to press play.",
  },
  {
    id: "action",
    label: "Late-Night Festive",
    headline: "Yippee-Ki-Yay, December",
    message:
      "Skip the sleepy carols—this is our official Christmas Eve feature presentation.",
  },
];

export function filterChristmasMovies(
  movies: readonly ChristmasMovieEntry[],
  mood: ChristmasMood
): ChristmasMovieEntry[] {
  if (mood === "all") return [...movies];
  return movies.filter((item) => item.mood === mood);
}

export function findChristmasMovie(
  type: "movie" | "tv",
  tmdbId: number
): ChristmasMovieEntry | null {
  if (type !== "movie") return null;
  return CHRISTMAS_MOVIES.find((item) => item.id === tmdbId) ?? null;
}

export function pickRotatingChristmasPicks(
  movies: readonly ChristmasMovieEntry[],
  seed: number,
  limit: number = 14
): ChristmasMovieEntry[] {
  if (movies.length === 0 || limit <= 0) return [];
  const pool = [...movies];
  let state = (Math.floor(seed) >>> 0) || 1;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, Math.min(limit, pool.length));
}

export function getHolidayCardTheme(
  id: string | null | undefined
): HolidayCardTheme {
  return (
    HOLIDAY_CARD_THEMES.find((theme) => theme.id === id) ??
    HOLIDAY_CARD_THEMES[0]
  );
}

export function buildHolidayCardSharePath(input: {
  themeId: HolidayCardThemeId;
  movieId: number;
  recipient: string;
  sender: string;
  message: string;
}): string {
  const params = new URLSearchParams();
  params.set("card", input.themeId);
  params.set("movie", String(input.movieId));
  if (input.recipient.trim()) params.set("to", input.recipient.trim());
  if (input.sender.trim()) params.set("from", input.sender.trim());
  if (input.message.trim()) params.set("note", input.message.trim());
  return `/genre/christmas?${params.toString()}#holiday-cards`;
}

export function buildHolidayCardShareMessage(input: {
  recipient: string;
  sender: string;
  message: string;
  movie: Pick<ChristmasMovieEntry, "id" | "title" | "year">;
  origin: string;
  themeId: HolidayCardThemeId;
}): string {
  const toLine = input.recipient.trim()
    ? `For ${input.recipient.trim()},`
    : "Season's Greetings,";
  const fromLine = input.sender.trim() ? `— ${input.sender.trim()}` : "— Sent via Reel";
  const baseOrigin = input.origin.replace(/\/+$/, "");
  const cardUrl = `${baseOrigin}${buildHolidayCardSharePath({
    themeId: input.themeId,
    movieId: input.movie.id,
    recipient: input.recipient,
    sender: input.sender,
    message: input.message,
  })}`;
  const watchUrl = `${baseOrigin}/title/movie/${input.movie.id}`;

  return [
    toLine,
    input.message.trim(),
    "",
    `Tonight's Christmas Pick: ${input.movie.title} (${input.movie.year})`,
    `Open Holiday Card: ${cardUrl}`,
    `Watch / Download MP4: ${watchUrl}`,
    fromLine,
  ].join("\n");
}
