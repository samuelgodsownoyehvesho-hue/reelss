CREATE TABLE `ingest_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`export_date` text NOT NULL,
	`file_path` text,
	`rows_read` integer DEFAULT 0 NOT NULL,
	`rows_skipped` integer DEFAULT 0 NOT NULL,
	`rows_upserted` integer DEFAULT 0 NOT NULL,
	`rows_marked_removed` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`error` text,
	`started_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE INDEX `ingest_runs_kind_started_idx` ON `ingest_runs` (`kind`,`started_at`);--> statement-breakpoint
CREATE TABLE `source_cache` (
	`cache_key` text PRIMARY KEY NOT NULL,
	`tmdb_id` integer NOT NULL,
	`type` text NOT NULL,
	`torrents_json` text DEFAULT '[]' NOT NULL,
	`direct_json` text DEFAULT '[]' NOT NULL,
	`has_sources` integer DEFAULT false NOT NULL,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `source_cache_tmdb_type_idx` ON `source_cache` (`tmdb_id`,`type`);--> statement-breakpoint
CREATE INDEX `source_cache_playable_idx` ON `source_cache` (`has_sources`,`expires_at`);--> statement-breakpoint
ALTER TABLE `titles` ADD `original_title` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `popularity` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `genres` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `hydrated_at` integer;--> statement-breakpoint
ALTER TABLE `titles` ADD `category` text DEFAULT 'movie' NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `search_vector` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `titles_tmdb_idx` ON `titles` (`tmdb_id`);--> statement-breakpoint
CREATE INDEX `titles_popularity_idx` ON `titles` (`popularity`);--> statement-breakpoint
CREATE INDEX `titles_category_idx` ON `titles` (`category`);--> statement-breakpoint
CREATE INDEX `titles_status_pop_idx` ON `titles` (`status`,`popularity`);