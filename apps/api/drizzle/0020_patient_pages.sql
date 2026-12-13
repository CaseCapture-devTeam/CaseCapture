-- Patient pages: ONE living, encrypted web page per patient. The dentist's device encrypts the page and uploads only the ciphertext; the key stays in the link's fragment and never reaches us.
-- The device replaces the bytes after each visit (same id, same link): storage_key then points at the new bytes and updated_at moves forward. A page lives 90 days from its last update, or until the dentist stops it (revoked_at).
-- patient_pages holds nothing about the patient or the case (no case id, name, language or text): the owner, a random page id, a random key of the stored bytes, a size, times and an open count.
-- A new table and two indexes: no table rebuild, no data steps.
CREATE TABLE `patient_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`size` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`revoked_at` integer,
	`open_count` integer DEFAULT 0 NOT NULL,
	`last_opened_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "patient_pages_size_check" CHECK("patient_pages"."size" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `patient_pages_storage_key_unique` ON `patient_pages` (`storage_key`);--> statement-breakpoint
CREATE INDEX `patient_pages_user_updated_idx` ON `patient_pages` (`user_id`,`updated_at`);