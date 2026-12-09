-- MAINTENANCE JOBS (Workstream 7): idempotent background work for the weekly digest, expiry notices, team clean-up, usage/issues snapshots, sorter rebuild, finance work, and wallet reconciliation.
CREATE TABLE IF NOT EXISTS `maintenance_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `kind` text NOT NULL,
  `dedupe_key` text NOT NULL,
  `status` text NOT NULL DEFAULT 'queued',
  `cursor` text,
  `attempts` integer NOT NULL DEFAULT 0,
  `result` text,
  `error` text,
  `scheduled_at` integer NOT NULL,
  `started_at` integer,
  `finished_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `maintenance_jobs_dedupe_key_unique` ON `maintenance_jobs` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `maintenance_jobs_kind_status_idx` ON `maintenance_jobs` (`kind`, `status`);