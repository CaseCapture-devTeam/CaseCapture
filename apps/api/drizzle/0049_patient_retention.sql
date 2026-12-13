-- The patient page that brings patients back: a patient's answer (CIPHERTEXT only, the server checks the shape), the patient's phone address for "News about your treatment" (one row per page + phone), and when a page's phones were last notified.
-- It only ADDS two tables and three columns, so a Worker that does not know them keeps working on the same database.
CREATE TABLE `patient_page_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`box` text NOT NULL,
	`urgent` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`handled_at` integer,
	FOREIGN KEY (`page_id`) REFERENCES `patient_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "patient_page_answers_box_check" CHECK(length("patient_page_answers"."box") BETWEEN 400 AND 3000)
);
--> statement-breakpoint
CREATE INDEX `patient_page_answers_owner_idx` ON `patient_page_answers` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `patient_page_answers_page_idx` ON `patient_page_answers` (`page_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `patient_page_push` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`lang` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	`failed_at` integer,
	FOREIGN KEY (`page_id`) REFERENCES `patient_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "patient_page_push_lang_check" CHECK("patient_page_push"."lang" IN ('en', 'ar'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `patient_page_push_page_endpoint_unique` ON `patient_page_push` (`page_id`,`endpoint`);--> statement-breakpoint
CREATE INDEX `patient_page_push_page_idx` ON `patient_page_push` (`page_id`);--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `notified_at` integer;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `aftercare_from` integer;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `aftercare_n` integer DEFAULT 0 NOT NULL;