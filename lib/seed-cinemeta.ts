import { fetchCinemetaCatalog, upsertCinemetaItemToDb } from "./cinemeta";

export async function populateRichMovieDataset(): Promise<{
  moviesCount: number;
  seriesCount: number;
  totalUpserted: number;
}> {
  console.log("Starting Cinemeta catalog ingest...");

  const fetchTasks = [
    // Top movies across pages
    fetchCinemetaCatalog({ type: "movie", skip: 0 }),
    fetchCinemetaCatalog({ type: "movie", skip: 50 }),
    fetchCinemetaCatalog({ type: "movie", skip: 100 }),
    fetchCinemetaCatalog({ type: "movie", skip: 150 }),
    fetchCinemetaCatalog({ type: "movie", skip: 200 }),
    // Top series across pages
    fetchCinemetaCatalog({ type: "series", skip: 0 }),
    fetchCinemetaCatalog({ type: "series", skip: 50 }),
    fetchCinemetaCatalog({ type: "series", skip: 100 }),
    // Genre top lists
    fetchCinemetaCatalog({ type: "movie", genre: "Action" }),
    fetchCinemetaCatalog({ type: "movie", genre: "Comedy" }),
    fetchCinemetaCatalog({ type: "movie", genre: "Science Fiction" }),
    fetchCinemetaCatalog({ type: "movie", genre: "Horror" }),
    fetchCinemetaCatalog({ type: "movie", genre: "Drama" }),
    fetchCinemetaCatalog({ type: "movie", genre: "Animation" }),
  ];

  const results = await Promise.all(fetchTasks);
  let moviesCount = 0;
  let seriesCount = 0;
  const seen = new Set<string>();

  for (const list of results) {
    for (const item of list) {
      const key = `${item.type}:${item.id || item.imdb_id || item.name}`;
      if (seen.has(key)) continue;
      seen.add(key);

      await upsertCinemetaItemToDb(item);
      if (item.type === "series") {
        seriesCount += 1;
      } else {
        moviesCount += 1;
      }
    }
  }

  console.log(
    `Ingested ${moviesCount} movies and ${seriesCount} series (${seen.size} total) from Cinemeta!`
  );

  return {
    moviesCount,
    seriesCount,
    totalUpserted: seen.size,
  };
}

void populateRichMovieDataset()
  .then((res) => {
    console.log("Dataset ingest completed successfully:", res);
  })
  .catch((err) => {
    console.error("Dataset ingest failed:", err);
  });

