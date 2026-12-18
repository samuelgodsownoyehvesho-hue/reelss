export interface NormalizedGenre {
  id: number;
  name: string;
}

export interface NormalizedTitle {
  id: number;
  subjectId?: string;
  imdbId: string | null;
  type: "movie" | "tv";
  title: string;
  originalTitle?: string;
  year: string;
  rating: number;
  popularity?: number;
  category?: string;
  overview: string;
  backdrop: string | null;
  poster: string | null;
  genres: NormalizedGenre[];
  runtime?: number | null;
  status?: string;
  studio?: string;
  releaseDate?: string;
  numberOfSeasons?: number;
  hydratedAt?: number | null;
}

export interface NormalizedCastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
}

export interface NormalizedVideo {
  id: string;
  key: string;
  name: string;
  site: string;
  type: string;
}

export interface NormalizedEpisode {
  id: number;
  episodeNumber: number;
  seasonNumber: number;
  name: string;
  overview: string;
  runtime: number | null;
  stillPath: string | null;
  airDate: string;
}

export interface NormalizedSeason {
  seasonNumber: number;
  name: string;
  episodeCount: number;
}

export interface SeedTitleEntry extends NormalizedTitle {
  aiCover?: string;
  cast: NormalizedCastMember[];
  seasons?: NormalizedSeason[];
  episodesBySeason?: Record<number, NormalizedEpisode[]>;
  similarIds: number[];
  bucket: Array<
    | "trending"
    | "now_playing"
    | "top_ten"
    | "action"
    | "comedy"
    | "sci-fi"
    | "horror"
    | "drama"
    | "animation"
  >;
}

export const SEED_CATALOG: SeedTitleEntry[] = [
  {
    id: 27205,
    imdbId: "tt1375666",
    type: "movie",
    title: "Inception",
    originalTitle: "Inception",
    year: "2010",
    rating: 8.4,
    popularity: 185.4,
    category: "sci-fi",
    overview:
      "A thief who steals corporate secrets through dream-sharing technology is given the inverse task of planting an idea into the mind of a C.E.O., plunging his team through nested layers of subconscious peril.",
    backdrop: "/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg",
    poster: "/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg",
    aiCover: "/demo/scifi.jpg",
    genres: [
      { id: 28, name: "Action" },
      { id: 878, name: "Sci-Fi" },
      { id: 12, name: "Adventure" },
    ],
    runtime: 148,
    status: "Released",
    studio: "Syncopy / Legendary",
    releaseDate: "2010-07-16",
    cast: [
      { id: 6193, name: "Leonardo DiCaprio", character: "Dom Cobb", profilePath: null },
      { id: 24045, name: "Joseph Gordon-Levitt", character: "Arthur", profilePath: null },
      { id: 27578, name: "Elliot Page", character: "Ariadne", profilePath: null },
      { id: 2524, name: "Tom Hardy", character: "Eames", profilePath: null },
      { id: 3899, name: "Ken Watanabe", character: "Saito", profilePath: null },
    ],
    similarIds: [157336, 693134, 155, 872585],
    bucket: ["trending", "top_ten", "sci-fi", "action"],
  },
  {
    id: 1396,
    imdbId: "tt0903747",
    type: "tv",
    title: "Breaking Bad",
    originalTitle: "Breaking Bad",
    year: "2008",
    rating: 9.0,
    popularity: 310.2,
    category: "drama",
    overview:
      "A chemistry teacher diagnosed with inoperable lung cancer turns to manufacturing and selling high-purity crystal meth with a former student to secure his family's financial future.",
    backdrop: "/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg",
    poster: "/ztkUQFLlC19CCMYHW9o1zWhJRNq.jpg",
    aiCover: "/demo/noir.jpg",
    genres: [
      { id: 18, name: "Drama" },
      { id: 80, name: "Crime" },
    ],
    runtime: 47,
    status: "Ended",
    studio: "High Bridge Productions",
    releaseDate: "2008-01-20",
    numberOfSeasons: 2,
    seasons: [
      { seasonNumber: 1, name: "Season 1", episodeCount: 4 },
      { seasonNumber: 2, name: "Season 2", episodeCount: 4 },
    ],
    episodesBySeason: {
      1: [
        {
          id: 62085,
          seasonNumber: 1,
          episodeNumber: 1,
          name: "Pilot",
          overview:
            "Diagnosed with terminal cancer, high school chemistry teacher Walter White teams up with former student Jesse Pinkman.",
          runtime: 58,
          stillPath: null,
          airDate: "2008-01-20",
        },
        {
          id: 62086,
          seasonNumber: 1,
          episodeNumber: 2,
          name: "Cat's in the Bag...",
          overview:
            "Walt and Jesse attempt to dispose of two bodies in the RV, which becomes increasingly complicated when one wakes up.",
          runtime: 48,
          stillPath: null,
          airDate: "2008-01-27",
        },
        {
          id: 62087,
          seasonNumber: 1,
          episodeNumber: 3,
          name: "...And the Bag's in the River",
          overview:
            "Walt faces an agonizing choice inside the basement while Jesse struggles to clean up their operation.",
          runtime: 48,
          stillPath: null,
          airDate: "2008-02-10",
        },
        {
          id: 62088,
          seasonNumber: 1,
          episodeNumber: 4,
          name: "Cancer Man",
          overview:
            "Walt finally reveals his diagnosis at a family barbecue, while Hank widens his search for the new kingpin.",
          runtime: 48,
          stillPath: null,
          airDate: "2008-02-17",
        },
      ],
      2: [
        {
          id: 62089,
          seasonNumber: 2,
          episodeNumber: 1,
          name: "Seven Thirty-Seven",
          overview:
            "Walt and Jesse realize how volatile Tuco is after witnessing his brutality at the junkyard.",
          runtime: 47,
          stillPath: null,
          airDate: "2009-03-08",
        },
        {
          id: 62090,
          seasonNumber: 2,
          episodeNumber: 2,
          name: "Grilled",
          overview:
            "Trapped in an isolated desert hideout, Walt and Jesse try to outmaneuver an unhinged Tuco before Hank arrives.",
          runtime: 47,
          stillPath: null,
          airDate: "2009-03-15",
        },
        {
          id: 62091,
          seasonNumber: 2,
          episodeNumber: 3,
          name: "Bit by a Dead Bee",
          overview:
            "Walt stages a fugue state to cover his absence while Jesse navigates an interrogation with the DEA.",
          runtime: 47,
          stillPath: null,
          airDate: "2009-03-22",
        },
        {
          id: 62092,
          seasonNumber: 2,
          episodeNumber: 4,
          name: "Down",
          overview:
            "Jesse hits rock bottom after losing his house while Walt tries to mend growing friction at home.",
          runtime: 47,
          stillPath: null,
          airDate: "2009-03-29",
        },
      ],
    },
    cast: [
      { id: 17419, name: "Bryan Cranston", character: "Walter White", profilePath: null },
      { id: 84497, name: "Aaron Paul", character: "Jesse Pinkman", profilePath: null },
      { id: 134531, name: "Anna Gunn", character: "Skyler White", profilePath: null },
      { id: 14329, name: "Dean Norris", character: "Hank Schrader", profilePath: null },
    ],
    similarIds: [95396, 1399, 66732],
    bucket: ["trending", "top_ten", "drama"],
  },
  {
    id: 95396,
    imdbId: "tt11280740",
    type: "tv",
    title: "Severance",
    originalTitle: "Severance",
    year: "2022",
    rating: 8.7,
    popularity: 225.8,
    category: "drama",
    overview:
      "Mark leads a team of office workers whose memories have been surgically divided between their work and personal lives, unraveling a chilling conspiracy inside Lumon Industries.",
    backdrop: "/2meX1nMdScFOoV4370rqHWKmXhY.jpg",
    poster: "/lFf6LLrQjYldcZItzOkGmMMigP7.jpg",
    aiCover: "/demo/drama.jpg",
    genres: [
      { id: 18, name: "Drama" },
      { id: 9648, name: "Mystery" },
      { id: 10765, name: "Sci-Fi" },
    ],
    runtime: 50,
    status: "Returning Series",
    studio: "Red Hour Productions",
    releaseDate: "2022-02-18",
    numberOfSeasons: 2,
    seasons: [
      { seasonNumber: 1, name: "Season 1", episodeCount: 3 },
      { seasonNumber: 2, name: "Season 2", episodeCount: 3 },
    ],
    episodesBySeason: {
      1: [
        {
          id: 245001,
          seasonNumber: 1,
          episodeNumber: 1,
          name: "Good News About Hell",
          overview:
            "Mark is promoted to lead Macrodata Refinement after his friend Petey abruptly leaves Lumon.",
          runtime: 57,
          stillPath: null,
          airDate: "2022-02-18",
        },
        {
          id: 245002,
          seasonNumber: 1,
          episodeNumber: 2,
          name: "Half Loop",
          overview:
            "Helly struggles to accept her severed existence while Mark meets someone unexpected outside work.",
          runtime: 47,
          stillPath: null,
          airDate: "2022-02-18",
        },
        {
          id: 245003,
          seasonNumber: 1,
          episodeNumber: 3,
          name: "In Perpetuity",
          overview:
            "The team visits the Perpetuity Wing as Irving uncovers disturbing clues about Lumon's founders.",
          runtime: 44,
          stillPath: null,
          airDate: "2022-02-25",
        },
      ],
      2: [
        {
          id: 245004,
          seasonNumber: 2,
          episodeNumber: 1,
          name: "Hello, Ms. Cobel",
          overview:
            "Mark returns to the severed floor after the Overtime Contingency to find everything quietly altered.",
          runtime: 55,
          stillPath: null,
          airDate: "2025-01-17",
        },
        {
          id: 245005,
          seasonNumber: 2,
          episodeNumber: 2,
          name: "Goodbye, Mrs. Selvig",
          overview:
            "Outie Mark confronts the aftermath outside Lumon while Milchick tightens security protocols.",
          runtime: 48,
          stillPath: null,
          airDate: "2025-01-24",
        },
        {
          id: 245006,
          seasonNumber: 2,
          episodeNumber: 3,
          name: "Who Is Alive?",
          overview:
            "The refiners follow a hand-drawn map toward the Exports Hall in search of answers.",
          runtime: 51,
          stillPath: null,
          airDate: "2025-01-31",
        },
      ],
    },
    cast: [
      { id: 36801, name: "Adam Scott", character: "Mark Scout", profilePath: null },
      { id: 1364639, name: "Britt Lower", character: "Helly Riggs", profilePath: null },
      { id: 1241, name: "John Turturro", character: "Irving Bailiff", profilePath: null },
      { id: 139, name: "Patricia Arquette", character: "Harmony Cobel", profilePath: null },
    ],
    similarIds: [1396, 66732, 27205],
    bucket: ["trending", "now_playing", "top_ten", "drama", "sci-fi"],
  },
  {
    id: 693134,
    imdbId: "tt15239678",
    type: "movie",
    title: "Dune: Part Two",
    originalTitle: "Dune: Part Two",
    year: "2024",
    rating: 8.3,
    popularity: 270.1,
    category: "sci-fi",
    overview:
      "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family, facing a choice between love and the fate of the known universe.",
    backdrop: "/xOMo8BRK7PfcJv9JCnx7s5hj0PX.jpg",
    poster: "/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
    aiCover: "/demo/scifi.jpg",
    genres: [
      { id: 878, name: "Sci-Fi" },
      { id: 12, name: "Adventure" },
    ],
    runtime: 166,
    status: "Released",
    studio: "Legendary Pictures",
    releaseDate: "2024-02-27",
    cast: [
      { id: 1190668, name: "Timothée Chalamet", character: "Paul Atreides", profilePath: null },
      { id: 505710, name: "Zendaya", character: "Chani", profilePath: null },
      { id: 933238, name: "Rebecca Ferguson", character: "Lady Jessica", profilePath: null },
      { id: 3810, name: "Javier Bardem", character: "Stilgar", profilePath: null },
    ],
    similarIds: [157336, 27205, 872585],
    bucket: ["trending", "now_playing", "top_ten", "sci-fi", "action"],
  },
  {
    id: 157336,
    imdbId: "tt0816692",
    type: "movie",
    title: "Interstellar",
    originalTitle: "Interstellar",
    year: "2014",
    rating: 8.6,
    popularity: 255.0,
    category: "sci-fi",
    overview:
      "When Earth becomes uninhabitable in the future, a former NASA pilot is tasked to pilot a spacecraft through a newly discovered wormhole to find a new home for humanity.",
    backdrop: "/xJHokMbljvjADYdit5fK5VQsXEG.jpg",
    poster: "/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg",
    aiCover: "/demo/scifi.jpg",
    genres: [
      { id: 12, name: "Adventure" },
      { id: 18, name: "Drama" },
      { id: 878, name: "Sci-Fi" },
    ],
    runtime: 169,
    status: "Released",
    studio: "Paramount / Syncopy",
    releaseDate: "2014-11-05",
    cast: [
      { id: 10297, name: "Matthew McConaughey", character: "Cooper", profilePath: null },
      { id: 1813, name: "Anne Hathaway", character: "Brand", profilePath: null },
      { id: 83002, name: "Jessica Chastain", character: "Murph", profilePath: null },
    ],
    similarIds: [27205, 693134, 872585],
    bucket: ["trending", "top_ten", "sci-fi", "drama"],
  },
  {
    id: 155,
    imdbId: "tt0468569",
    type: "movie",
    title: "The Dark Knight",
    originalTitle: "The Dark Knight",
    year: "2008",
    rating: 8.7,
    popularity: 205.5,
    category: "action",
    overview:
      "Batman raises the stakes in his war on crime. With Lt. Jim Gordon and District Attorney Harvey Dent, he sets out to dismantle the remaining criminal organizations plaguing Gotham.",
    backdrop: "/nMKdUUepR0i5zn0y1T4CsSB5chy.jpg",
    poster: "/qJ2tW6WMUDux911r6m7haRef0WH.jpg",
    aiCover: "/demo/action.jpg",
    genres: [
      { id: 28, name: "Action" },
      { id: 80, name: "Crime" },
      { id: 18, name: "Drama" },
    ],
    runtime: 152,
    status: "Released",
    studio: "Warner Bros. / Syncopy",
    releaseDate: "2008-07-16",
    cast: [
      { id: 3894, name: "Christian Bale", character: "Bruce Wayne", profilePath: null },
      { id: 1810, name: "Heath Ledger", character: "Joker", profilePath: null },
      { id: 64, name: "Gary Oldman", character: "James Gordon", profilePath: null },
    ],
    similarIds: [27205, 872585, 693134],
    bucket: ["trending", "top_ten", "action", "drama"],
  },
  {
    id: 503919,
    imdbId: "tt7984734",
    type: "movie",
    title: "The Lighthouse",
    originalTitle: "The Lighthouse",
    year: "2019",
    rating: 7.7,
    popularity: 92.3,
    category: "horror",
    overview:
      "Two lighthouse keepers try to maintain their sanity while living on a remote and mysterious New England island in the 1890s as a violent storm strands them.",
    backdrop: null,
    poster: "/3nk9UoepYmv1G9oP18q6JJCeYwN.jpg",
    aiCover: "/demo/horror.jpg",
    genres: [
      { id: 27, name: "Horror" },
      { id: 18, name: "Drama" },
      { id: 9648, name: "Mystery" },
    ],
    runtime: 109,
    status: "Released",
    studio: "A24 / RT Features",
    releaseDate: "2019-10-18",
    cast: [
      { id: 11288, name: "Robert Pattinson", character: "Ephraim Winslow", profilePath: null },
      { id: 5293, name: "Willem Dafoe", character: "Thomas Wake", profilePath: null },
    ],
    similarIds: [66732, 95396, 1396],
    bucket: ["now_playing", "top_ten", "horror", "drama"],
  },
  {
    id: 129,
    imdbId: "tt0245429",
    type: "movie",
    title: "Spirited Away",
    originalTitle: "千と千尋の神隠し",
    year: "2001",
    rating: 8.6,
    popularity: 198.4,
    category: "animation",
    overview:
      "A young girl wanders into a world ruled by gods, witches, and spirits, where humans are changed into beasts, and must work in a bathhouse to free her parents.",
    backdrop: "/Ab8mkHmkYADjU7wQiOkia9BzGvS.jpg",
    poster: "/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg",
    aiCover: "/demo/animation.jpg",
    genres: [
      { id: 16, name: "Animation" },
      { id: 14, name: "Fantasy" },
      { id: 10751, name: "Family" },
    ],
    runtime: 125,
    status: "Released",
    studio: "Studio Ghibli",
    releaseDate: "2001-07-20",
    cast: [
      { id: 19587, name: "Rumi Hiiragi", character: "Chihiro Ogino", profilePath: null },
      { id: 19588, name: "Miyu Irino", character: "Haku", profilePath: null },
    ],
    similarIds: [508442, 157336],
    bucket: ["trending", "top_ten", "animation"],
  },
  {
    id: 508442,
    imdbId: "tt2948372",
    type: "movie",
    title: "Soul",
    originalTitle: "Soul",
    year: "2020",
    rating: 8.1,
    popularity: 140.2,
    category: "animation",
    overview:
      "Joe Gardner is a middle school band teacher whose life hasn't quite gone the way he expected. His true passion is jazz — and he's good — until a misstep takes him to The Great Before.",
    backdrop: "/kf456ZqeC45XTvo6W9pW5clYKfQ.jpg",
    poster: "/hm58Jw4Lw8OIeECIq5qyPYhAeRJ.jpg",
    aiCover: "/demo/animation.jpg",
    genres: [
      { id: 16, name: "Animation" },
      { id: 35, name: "Comedy" },
      { id: 18, name: "Drama" },
    ],
    runtime: 101,
    status: "Released",
    studio: "Pixar Animation Studios",
    releaseDate: "2020-12-25",
    cast: [
      { id: 134, name: "Jamie Foxx", character: "Joe Gardner", profilePath: null },
      { id: 56323, name: "Tina Fey", character: "22", profilePath: null },
    ],
    similarIds: [129, 120467],
    bucket: ["now_playing", "comedy", "animation"],
  },
  {
    id: 120467,
    imdbId: "tt2278388",
    type: "movie",
    title: "The Grand Budapest Hotel",
    originalTitle: "The Grand Budapest Hotel",
    year: "2014",
    rating: 8.1,
    popularity: 118.9,
    category: "comedy",
    overview:
      "The adventures of Gustave H, a legendary concierge at a famous European hotel between the wars, and Zero Moustafa, the lobby boy who becomes his most trusted friend.",
    backdrop: null,
    poster: "/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg",
    aiCover: "/demo/noir.jpg",
    genres: [
      { id: 35, name: "Comedy" },
      { id: 18, name: "Drama" },
    ],
    runtime: 99,
    status: "Released",
    studio: "American Empirical Pictures",
    releaseDate: "2014-02-26",
    cast: [
      { id: 5469, name: "Ralph Fiennes", character: "M. Gustave", profilePath: null },
      { id: 1291504, name: "Tony Revolori", character: "Zero Moustafa", profilePath: null },
    ],
    similarIds: [508442, 872585],
    bucket: ["now_playing", "comedy", "drama"],
  },
  {
    id: 872585,
    imdbId: "tt15398776",
    type: "movie",
    title: "Oppenheimer",
    originalTitle: "Oppenheimer",
    year: "2023",
    rating: 8.2,
    popularity: 242.7,
    category: "drama",
    overview:
      "The story of J. Robert Oppenheimer's role in the development of the atomic bomb during World War II and the political fallout that followed.",
    backdrop: "/fm6KqXpk3M2HVveHwCrBSSBaO0V.jpg",
    poster: "/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg",
    aiCover: "/demo/drama.jpg",
    genres: [
      { id: 18, name: "Drama" },
      { id: 36, name: "History" },
    ],
    runtime: 181,
    status: "Released",
    studio: "Syncopy / Atlas Entertainment",
    releaseDate: "2023-07-19",
    cast: [
      { id: 2037, name: "Cillian Murphy", character: "J. Robert Oppenheimer", profilePath: null },
      { id: 5081, name: "Emily Blunt", character: "Katherine Oppenheimer", profilePath: null },
      { id: 1892, name: "Matt Damon", character: "Leslie Groves", profilePath: null },
    ],
    similarIds: [27205, 157336, 155],
    bucket: ["trending", "now_playing", "top_ten", "drama"],
  },
  {
    id: 66732,
    imdbId: "tt4574334",
    type: "tv",
    title: "Stranger Things",
    originalTitle: "Stranger Things",
    year: "2016",
    rating: 8.6,
    popularity: 280.4,
    category: "sci-fi",
    overview:
      "When a young boy vanishes, a small town uncovers a mystery involving secret experiments, terrifying supernatural forces, and one strange little girl.",
    backdrop: "/56v2KjBlU4XaOv9rVYEQypROD7P.jpg",
    poster: "/49WJfeN0moxb9IPfGn8AIqMGskD.jpg",
    aiCover: "/demo/horror.jpg",
    genres: [
      { id: 10765, name: "Sci-Fi" },
      { id: 9648, name: "Mystery" },
      { id: 18, name: "Drama" },
    ],
    runtime: 52,
    status: "Returning Series",
    studio: "21 Laps Entertainment",
    releaseDate: "2016-07-15",
    numberOfSeasons: 2,
    seasons: [
      { seasonNumber: 1, name: "Season 1", episodeCount: 3 },
      { seasonNumber: 2, name: "Season 2", episodeCount: 2 },
    ],
    episodesBySeason: {
      1: [
        {
          id: 1198665,
          seasonNumber: 1,
          episodeNumber: 1,
          name: "Chapter One: The Vanishing of Will Byers",
          overview:
            "On his way home from a friend's house, young Will sees something terrifying. Nearby, a sinister secret lurks in a government lab.",
          runtime: 49,
          stillPath: null,
          airDate: "2016-07-15",
        },
        {
          id: 1198666,
          seasonNumber: 1,
          episodeNumber: 2,
          name: "Chapter Two: The Weirdo on Maple Street",
          overview:
            "Lucas, Mike and Dustin try to talk to the girl they found in the woods. Hopper questions an anxious Joyce.",
          runtime: 56,
          stillPath: null,
          airDate: "2016-07-15",
        },
        {
          id: 1198667,
          seasonNumber: 1,
          episodeNumber: 3,
          name: "Chapter Three: Holly, Jolly",
          overview:
            "An increasingly concerned Nancy looks for Barb and finds out what Jonathan's been up to.",
          runtime: 52,
          stillPath: null,
          airDate: "2016-07-15",
        },
      ],
      2: [
        {
          id: 1322456,
          seasonNumber: 2,
          episodeNumber: 1,
          name: "Chapter One: MADMAX",
          overview:
            "As the town preps for Halloween, a high-scoring rival shakes things up at the arcade, and a skeptical Hopper inspects a field of rotting pumpkins.",
          runtime: 48,
          stillPath: null,
          airDate: "2017-10-27",
        },
        {
          id: 1322457,
          seasonNumber: 2,
          episodeNumber: 2,
          name: "Chapter Two: Trick or Treat, Freak",
          overview:
            "After Will sees something terrible on trick-or-treat night, Mike wonders whether Eleven's still out there.",
          runtime: 56,
          stillPath: null,
          airDate: "2017-10-27",
        },
      ],
    },
    cast: [
      { id: 1356210, name: "Millie Bobby Brown", character: "Eleven", profilePath: null },
      { id: 17401, name: "David Harbour", character: "Jim Hopper", profilePath: null },
      { id: 1920, name: "Winona Ryder", character: "Joyce Byers", profilePath: null },
    ],
    similarIds: [95396, 1396, 503919],
    bucket: ["trending", "top_ten", "sci-fi", "horror"],
  },
  {
    id: 1399,
    imdbId: "tt0944947",
    type: "tv",
    title: "Game of Thrones",
    originalTitle: "Game of Thrones",
    year: "2011",
    rating: 8.5,
    popularity: 295.0,
    category: "action",
    overview:
      "Seven noble families fight for control of the mythical land of Westeros. Friction between the houses leads to full-scale war while an ancient enemy awakens.",
    backdrop: "/2OMB0ynKlyIenMJWI2Dy9IWT4c.jpg",
    poster: "/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg",
    aiCover: "/demo/action.jpg",
    genres: [
      { id: 10759, name: "Action" },
      { id: 18, name: "Drama" },
      { id: 10765, name: "Sci-Fi" },
    ],
    runtime: 57,
    status: "Ended",
    studio: "HBO Entertainment",
    releaseDate: "2011-04-17",
    numberOfSeasons: 1,
    seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 3 }],
    episodesBySeason: {
      1: [
        {
          id: 63056,
          seasonNumber: 1,
          episodeNumber: 1,
          name: "Winter Is Coming",
          overview:
            "Eddard Stark is torn between his family and an old friend when asked to serve at the side of King Robert Baratheon.",
          runtime: 62,
          stillPath: null,
          airDate: "2011-04-17",
        },
        {
          id: 63057,
          seasonNumber: 1,
          episodeNumber: 2,
          name: "The Kingsroad",
          overview:
            "While Bran recovers from his fall, Ned takes only his daughters to King's Landing.",
          runtime: 56,
          stillPath: null,
          airDate: "2011-04-24",
        },
        {
          id: 63058,
          seasonNumber: 1,
          episodeNumber: 3,
          name: "Lord Snow",
          overview:
            "Jon begins his training at Castle Black while Ned discovers the crown's crushing debt.",
          runtime: 58,
          stillPath: null,
          airDate: "2011-05-01",
        },
      ],
    },
    cast: [
      { id: 1223786, name: "Emilia Clarke", character: "Daenerys Targaryen", profilePath: null },
      { id: 239019, name: "Kit Harington", character: "Jon Snow", profilePath: null },
      { id: 22970, name: "Peter Dinklage", character: "Tyrion Lannister", profilePath: null },
    ],
    similarIds: [1396, 95396],
    bucket: ["trending", "action", "drama"],
  },
  {
    id: 335984,
    imdbId: "tt1856101",
    type: "movie",
    title: "Blade Runner 2049",
    originalTitle: "Blade Runner 2049",
    year: "2017",
    rating: 7.9,
    popularity: 165.4,
    category: "sci-fi",
    overview:
      "Thirty years after the events of the first film, a new blade runner uncovers a long-buried secret that has the potential to plunge what's left of society into chaos.",
    backdrop: "/ilRyazdMJwN05exqhwK4tMKBYZs.jpg",
    poster: "/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg",
    aiCover: "/demo/noir.jpg",
    genres: [
      { id: 878, name: "Sci-Fi" },
      { id: 18, name: "Drama" },
    ],
    runtime: 164,
    status: "Released",
    studio: "Alcon Entertainment",
    releaseDate: "2017-10-04",
    cast: [
      { id: 30614, name: "Ryan Gosling", character: "K", profilePath: null },
      { id: 3, name: "Harrison Ford", character: "Rick Deckard", profilePath: null },
      { id: 224513, name: "Ana de Armas", character: "Joi", profilePath: null },
    ],
    similarIds: [27205, 693134, 157336],
    bucket: ["now_playing", "sci-fi", "action", "drama"],
  },
  {
    id: 76341,
    imdbId: "tt1392190",
    type: "movie",
    title: "Mad Max: Fury Road",
    originalTitle: "Mad Max: Fury Road",
    year: "2015",
    rating: 7.8,
    popularity: 158.1,
    category: "action",
    overview:
      "An apocalyptic story set in the furthest reaches of our planet, in a stark desert landscape where humanity is broken, and most everyone is crazed fighting for the necessities of life.",
    backdrop: "/nlCHUWjY9XWbuEUQauCBgnY8ymF.jpg",
    poster: "/8tZYtuWezp8JbcsvHYO0O46tFbo.jpg",
    aiCover: "/demo/action.jpg",
    genres: [
      { id: 28, name: "Action" },
      { id: 12, name: "Adventure" },
      { id: 878, name: "Sci-Fi" },
    ],
    runtime: 121,
    status: "Released",
    studio: "Kennedy Miller Mitchell",
    releaseDate: "2015-05-13",
    cast: [
      { id: 2524, name: "Tom Hardy", character: "Max Rockatansky", profilePath: null },
      { id: 6885, name: "Charlize Theron", character: "Imperator Furiosa", profilePath: null },
    ],
    similarIds: [155, 693134, 335984],
    bucket: ["action", "sci-fi", "now_playing"],
  },
  {
    id: 419430,
    imdbId: "tt5052448",
    type: "movie",
    title: "Get Out",
    originalTitle: "Get Out",
    year: "2017",
    rating: 7.6,
    popularity: 112.0,
    category: "horror",
    overview:
      "Chris and his girlfriend Rose go upstate to visit her parents for the weekend. At first, Chris reads the family's overly accommodating behavior as nervous attempts to deal with their interracial relationship.",
    backdrop: null,
    poster: "/tFXcEccSQMf3lfhfXKSU9iRBpa3.jpg",
    aiCover: "/demo/horror.jpg",
    genres: [
      { id: 27, name: "Horror" },
      { id: 9648, name: "Mystery" },
    ],
    runtime: 104,
    status: "Released",
    studio: "Blumhouse Productions",
    releaseDate: "2017-02-24",
    cast: [
      { id: 206919, name: "Daniel Kaluuya", character: "Chris Washington", profilePath: null },
      { id: 1031069, name: "Allison Williams", character: "Rose Armitage", profilePath: null },
    ],
    similarIds: [503919, 66732],
    bucket: ["horror", "now_playing"],
  },
  {
    id: 545611,
    imdbId: "tt6710474",
    type: "movie",
    title: "Everything Everywhere All at Once",
    originalTitle: "Everything Everywhere All at Once",
    year: "2022",
    rating: 7.8,
    popularity: 162.8,
    category: "comedy",
    overview:
      "An aging Chinese immigrant is swept up in an insane adventure, where she alone can save what's important to her by connecting with the lives she could have led in other universes.",
    backdrop: "/fOy2Jurz9k6RnJnMUMRDAgBwru2.jpg",
    poster: "/w3LxiVYdWWRvEVdn5RYq6jIqkb1.jpg",
    aiCover: "/demo/animation.jpg",
    genres: [
      { id: 28, name: "Action" },
      { id: 35, name: "Comedy" },
      { id: 878, name: "Sci-Fi" },
    ],
    runtime: 139,
    status: "Released",
    studio: "A24 / AGBO",
    releaseDate: "2022-03-24",
    cast: [
      { id: 1620, name: "Michelle Yeoh", character: "Evelyn Wang", profilePath: null },
      { id: 690, name: "Ke Huy Quan", character: "Waymond Wang", profilePath: null },
    ],
    similarIds: [27205, 120467, 508442],
    bucket: ["comedy", "action", "sci-fi", "top_ten"],
  },
  {
    id: 136699,
    imdbId: "tt1298644",
    type: "tv",
    title: "The Bear",
    originalTitle: "The Bear",
    year: "2022",
    rating: 8.3,
    popularity: 215.6,
    category: "comedy",
    overview:
      "A young chef from the fine dining world returns to Chicago to run his family sandwich shop after a heartbreaking death in his family.",
    backdrop: "/z2yahl2uefxDCl0nogcRBstwruJ.jpg",
    poster: "/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg",
    aiCover: "/demo/drama.jpg",
    genres: [
      { id: 18, name: "Drama" },
      { id: 35, name: "Comedy" },
    ],
    runtime: 34,
    status: "Returning Series",
    studio: "FX Productions",
    releaseDate: "2022-06-23",
    numberOfSeasons: 1,
    seasons: [{ seasonNumber: 1, name: "Season 1", episodeCount: 3 }],
    episodesBySeason: {
      1: [
        {
          id: 3774201,
          seasonNumber: 1,
          episodeNumber: 1,
          name: "System",
          overview:
            "Carmy attempts to institute order and culinary discipline inside his late brother's chaotic beef stand.",
          runtime: 30,
          stillPath: null,
          airDate: "2022-06-23",
        },
        {
          id: 3774202,
          seasonNumber: 1,
          episodeNumber: 2,
          name: "Hands",
          overview:
            "A surprise health inspection and mounting unpaid invoices force Carmy to lean on Sydney.",
          runtime: 28,
          stillPath: null,
          airDate: "2022-06-23",
        },
        {
          id: 3774203,
          seasonNumber: 1,
          episodeNumber: 3,
          name: "Brigade",
          overview:
            "Sydney implements a French brigade system in the kitchen with explosive friction.",
          runtime: 32,
          stillPath: null,
          airDate: "2022-06-23",
        },
      ],
    },
    cast: [
      { id: 206905, name: "Jeremy Allen White", character: "Carmen Berzatto", profilePath: null },
      { id: 2306601, name: "Ayo Edebiri", character: "Sydney Adamu", profilePath: null },
    ],
    similarIds: [120467, 1396, 95396],
    bucket: ["comedy", "drama", "now_playing"],
  },
];
