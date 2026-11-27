import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";

export const titles = sqliteTable(
  "titles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tmdbId: integer("tmdb_id").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    title: text("title").notNull(),
    originalTitle: text("original_title").notNull().default(""),
    year: text("year"),
    popularity: real("popularity").notNull().default(0),
    runtime: integer("runtime"),
    rating: real("rating"),
    overview: text("overview").notNull().default(""),
    backdropPath: text("backdrop_path"),
    posterPath: text("poster_path"),
    imdbId: text("imdb_id"),
    genres: text("genres").notNull().default("[]"),
    hydratedAt: integer("hydrated_at"),
    category: text("category").notNull().default("movie"),
    status: text("status", { enum: ["active", "removed"] })
      .notNull()
      .default("active"),
    searchVector: text("search_vector").notNull().default(""),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("titles_tmdb_type_idx").on(table.tmdbId, table.type),
    index("titles_tmdb_idx").on(table.tmdbId),
    index("titles_popularity_idx").on(table.popularity),
    index("titles_category_idx").on(table.category),
    index("titles_status_pop_idx").on(table.status, table.popularity),
  ]
);

export const ingestRuns = sqliteTable(
  "ingest_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind", { enum: ["movie", "tv"] }).notNull(),
    exportDate: text("export_date").notNull(),
    filePath: text("file_path"),
    rowsRead: integer("rows_read").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    rowsUpserted: integer("rows_upserted").notNull().default(0),
    rowsMarkedRemoved: integer("rows_marked_removed").notNull().default(0),
    status: text("status", { enum: ["running", "completed", "failed"] })
      .notNull()
      .default("running"),
    error: text("error"),
    startedAt: integer("started_at").notNull(),
    finishedAt: integer("finished_at"),
  },
  (table) => [index("ingest_runs_kind_started_idx").on(table.kind, table.startedAt)]
);

export const sourceCache = sqliteTable(
  "source_cache",
  {
    cacheKey: text("cache_key").primaryKey(),
    tmdbId: integer("tmdb_id").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    torrentsJson: text("torrents_json").notNull().default("[]"),
    directJson: text("direct_json").notNull().default("[]"),
    hasSources: integer("has_sources", { mode: "boolean" })
      .notNull()
      .default(false),
    expiresAt: integer("expires_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    index("source_cache_tmdb_type_idx").on(table.tmdbId, table.type),
    index("source_cache_playable_idx").on(table.hasSources, table.expiresAt),
  ]
);

export const hosts = sqliteTable("hosts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  baseUrl: text("base_url").notNull(),
  movieTemplate: text("movie_template").notNull(),
  tvTemplate: text("tv_template").notNull(),
  adFree: integer("ad_free", { mode: "boolean" }).notNull().default(false),
  weight: integer("weight").notNull().default(100),
  upCount: integer("up_count").notNull().default(0),
  downCount: integer("down_count").notNull().default(0),
  consecutiveFails: integer("consecutive_fails").notNull().default(0),
  disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
  lastCheckedAt: integer("last_checked_at"),
  lastOkAt: integer("last_ok_at"),
});

export const reports = sqliteTable(
  "reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    tmdbId: integer("tmdb_id").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("reports_host_idx").on(table.hostId)]
);

export const watchlist = sqliteTable(
  "watchlist",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    deviceId: text("device_id").notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (table) => [
    uniqueIndex("watchlist_device_title_idx").on(
      table.deviceId,
      table.tmdbId,
      table.type
    ),
    index("watchlist_device_idx").on(table.deviceId),
  ]
);

export const progress = sqliteTable(
  "progress",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    deviceId: text("device_id").notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    type: text("type", { enum: ["movie", "tv"] }).notNull(),
    season: integer("season").notNull().default(0),
    episode: integer("episode").notNull().default(0),
    seconds: integer("seconds").notNull().default(0),
    duration: integer("duration").notNull().default(0),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("progress_device_title_ep_idx").on(
      table.deviceId,
      table.tmdbId,
      table.type,
      table.season,
      table.episode
    ),
    index("progress_device_updated_idx").on(table.deviceId, table.updatedAt),
  ]
);

export type TitleRow = typeof titles.$inferSelect;
export type IngestRunRow = typeof ingestRuns.$inferSelect;
export type SourceCacheRow = typeof sourceCache.$inferSelect;
export type HostRow = typeof hosts.$inferSelect;
export type ReportRow = typeof reports.$inferSelect;
export type WatchlistRow = typeof watchlist.$inferSelect;
export type ProgressRow = typeof progress.$inferSelect;
