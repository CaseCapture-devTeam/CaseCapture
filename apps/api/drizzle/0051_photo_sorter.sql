-- The shared photo sorter. Only an addition (one new table), nothing is changed or rebuilt, so a Worker that does not know it keeps working on the same database.
--   * sorter_examples: what a dentist's sorting taught the shared sorter. A numeric FINGERPRINT of a photo (64 whole numbers as base 64 text: made on the device, it cannot be turned back into
--     a picture), the photo's kind, the specialty id and whether the sorter was right (auto_ok) or corrected (corrected). NEVER the photo, a file name, a case id or any text.
--     One row per fingerprint per account (a later correction of the same picture replaces the earlier). Kept 365 days; removed with the account (cascade).
-- The shared MODEL (a few prototype fingerprints per kind, built by the daily job) lives in app_settings under the key `sorter.model`, its statistics under `sorter.stats`: no new table for them.
-- NOTE: numbered 0051 because 0048-0050 are taken by other branches; the journal below is written as if they exist (idx 51 after idx 47 here).
CREATE TABLE `sorter_examples` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`specialty` text NOT NULL,
	`vec` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sorter_examples_kind_check" CHECK("sorter_examples"."kind" IN ('face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final', 'profile')),
	CONSTRAINT "sorter_examples_source_check" CHECK("sorter_examples"."source" IN ('auto_ok', 'corrected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sorter_examples_user_vec_unique` ON `sorter_examples` (`user_id`,`vec`);--> statement-breakpoint
CREATE INDEX `sorter_examples_kind_idx` ON `sorter_examples` (`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `sorter_examples_created_idx` ON `sorter_examples` (`created_at`);
