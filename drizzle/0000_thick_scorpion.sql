CREATE TABLE `hosts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`base_url` text NOT NULL,
	`movie_template` text NOT NULL,
	`tv_template` text NOT NULL,
	`ad_free` integer DEFAULT false NOT NULL,
	`weight` integer DEFAULT 100 NOT NULL,
	`up_count` integer DEFAULT 0 NOT NULL,
	`down_count` integer DEFAULT 0 NOT NULL,
	`consecutive_fails` integer DEFAULT 0 NOT NULL,
	`disabled` integer DEFAULT false NOT NULL,
	`last_checked_at` integer,
	`last_ok_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hosts_name_unique` ON `hosts` (`name`);--> statement-breakpoint
CREATE TABLE `progress` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`type` text NOT NULL,
	`season` integer DEFAULT 0 NOT NULL,
	`episode` integer DEFAULT 0 NOT NULL,
	`seconds` integer DEFAULT 0 NOT NULL,
	`duration` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `progress_device_title_ep_idx` ON `progress` (`device_id`,`tmdb_id`,`type`,`season`,`episode`);--> statement-breakpoint
CREATE INDEX `progress_device_updated_idx` ON `progress` (`device_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`host_id` integer NOT NULL,
	`tmdb_id` integer NOT NULL,
	`type` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reports_host_idx` ON `reports` (`host_id`);--> statement-breakpoint
CREATE TABLE `titles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tmdb_id` integer NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`year` text,
	`runtime` integer,
	`rating` real,
	`overview` text DEFAULT '' NOT NULL,
	`backdrop_path` text,
	`poster_path` text,
	`imdb_id` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `titles_tmdb_type_idx` ON `titles` (`tmdb_id`,`type`);--> statement-breakpoint
CREATE TABLE `watchlist` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`device_id` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`type` text NOT NULL,
	`added_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `watchlist_device_title_idx` ON `watchlist` (`device_id`,`tmdb_id`,`type`);--> statement-breakpoint
CREATE INDEX `watchlist_device_idx` ON `watchlist` (`device_id`);