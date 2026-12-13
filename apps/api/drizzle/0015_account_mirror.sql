-- Account mirror: what the server remembers about a dentist so a second device (or a new browser) starts with the same choices.
-- users.drive_connected_at / drive_account_hint: when Google Drive backup was last confirmed connected and a masked hint of the account. Both NULL for every existing dentist.
-- user_prefs: one row per (dentist, preference key). The allowed keys and their value shapes are checked in code (packages/shared/src/prefs.ts), so a new preference needs no migration.
-- A new table and two plain ADD COLUMN statements: no table rebuild, no data steps.
CREATE TABLE `user_prefs` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `users` ADD `drive_connected_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `drive_account_hint` text;