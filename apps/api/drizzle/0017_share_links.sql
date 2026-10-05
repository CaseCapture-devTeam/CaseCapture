-- Share links: a dentist can share one case as an encrypted web page. The device encrypts the page and uploads only the ciphertext; the key stays in the link's fragment and never reaches us.
-- share_links holds no case information at all (no case id, name, specialty or text): the owner, a random share id, a random key of the stored bytes, a size, times and an open count.
-- users.signup_source: where a new dentist first met us ('share' or 'file'); the allowed values are checked in code (SQLite cannot add a CHECK to an existing table). NULL for every existing dentist.
-- A new table and one plain ADD COLUMN: no table rebuild, no data steps.
CREATE TABLE `share_links` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	`first_opened_at` integer,
	`revoked_at` integer,
	`open_count` integer DEFAULT 0 NOT NULL,
	`last_opened_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "share_links_size_check" CHECK("share_links"."size" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_storage_key_unique` ON `share_links` (`storage_key`);--> statement-breakpoint
CREATE INDEX `share_links_user_created_idx` ON `share_links` (`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `signup_source` text;