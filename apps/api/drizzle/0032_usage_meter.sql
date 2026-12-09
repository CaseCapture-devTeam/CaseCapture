-- The usage meter: what each dentist's requests cost us, per day and per feature group (live, library, shared_cases ...). Only additions: two new tables and their day indexes.
-- `usage_daily` holds plain counters (requests, database and file-store operations, bytes); `usage_storage` the bytes a dentist holds on our side that day. Neither has a foreign key
-- (a deleted dentist's past usage stays in the totals; '-' is "nobody signed in") and neither can hold a path, an id of a case or any content. Nothing is back-filled: it counts from the day it is published.
-- Number 0031 belongs to another branch (left as a gap on purpose).
CREATE TABLE `usage_daily` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`feature` text NOT NULL,
	`requests` integer DEFAULT 0 NOT NULL,
	`d1_reads` integer DEFAULT 0 NOT NULL,
	`d1_writes` integer DEFAULT 0 NOT NULL,
	`rows_read` integer DEFAULT 0 NOT NULL,
	`rows_written` integer DEFAULT 0 NOT NULL,
	`kv_reads` integer DEFAULT 0 NOT NULL,
	`kv_writes` integer DEFAULT 0 NOT NULL,
	`kv_deletes` integer DEFAULT 0 NOT NULL,
	`kv_bytes` integer DEFAULT 0 NOT NULL,
	`bytes_in` integer DEFAULT 0 NOT NULL,
	`bytes_out` integer DEFAULT 0 NOT NULL,
	`cpu_ms` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `day`, `feature`)
);
--> statement-breakpoint
CREATE INDEX `usage_daily_day_idx` ON `usage_daily` (`day`);--> statement-breakpoint
CREATE TABLE `usage_storage` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`team_bytes` integer DEFAULT 0 NOT NULL,
	`pages_bytes` integer DEFAULT 0 NOT NULL,
	`share_bytes` integer DEFAULT 0 NOT NULL,
	`logo_bytes` integer DEFAULT 0 NOT NULL,
	`library_bytes` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `usage_storage_day_idx` ON `usage_storage` (`day`);