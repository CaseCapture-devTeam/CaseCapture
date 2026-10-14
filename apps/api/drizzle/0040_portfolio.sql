-- Public portfolio: five NEW tables (no existing table is touched, no data step). A dentist's page (`portfolio_pages`, one per account), the cases on it (`portfolio_cases`, with the consent time),
-- the pictures of a case (`portfolio_pictures`: at most 4 positions, one before and one after, 350 KB each, enforced by the table itself), addresses that were left and are held for 30 days
-- (`portfolio_handle_holds`), and visitors' reports (`portfolio_reports`). Everything cascades with the account. The picture BYTES live in the file store; their keys are queued in `team_trash` when they go.
-- Numbered 0040 on purpose (0038 and 0039 belong to other branches); in this tree it is journal entry 38.
CREATE TABLE `portfolio_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`case_ref` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	`specialty` text NOT NULL,
	`month` text NOT NULL,
	`highlights` text NOT NULL,
	`consent_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `portfolio_pages`(`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_cases_text_check" CHECK(length("portfolio_cases"."title") + length("portfolio_cases"."highlights") <= 4600)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_cases_user_ref_unique` ON `portfolio_cases` (`user_id`,`case_ref`);--> statement-breakpoint
CREATE INDEX `portfolio_cases_user_position_idx` ON `portfolio_cases` (`user_id`,`position`);--> statement-breakpoint
CREATE TABLE `portfolio_handle_holds` (
	`handle` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`until` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `portfolio_handle_holds_user_idx` ON `portfolio_handle_holds` (`user_id`);--> statement-breakpoint
CREATE TABLE `portfolio_pages` (
	`user_id` text PRIMARY KEY NOT NULL,
	`handle` text NOT NULL,
	`name` text NOT NULL,
	`clinic` text DEFAULT '' NOT NULL,
	`city` text DEFAULT '' NOT NULL,
	`specialty` text,
	`whatsapp_on` integer DEFAULT 0 NOT NULL,
	`whatsapp` text,
	`published` integer DEFAULT 1 NOT NULL,
	`open_count` integer DEFAULT 0 NOT NULL,
	`last_opened_at` integer,
	`taken_down_at` integer,
	`handle_changed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_pages_flags_check" CHECK("portfolio_pages"."whatsapp_on" IN (0, 1) AND "portfolio_pages"."published" IN (0, 1)),
	CONSTRAINT "portfolio_pages_whatsapp_check" CHECK("portfolio_pages"."whatsapp_on" = 0 OR "portfolio_pages"."whatsapp" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_pages_handle_unique` ON `portfolio_pages` (`handle`);--> statement-breakpoint
CREATE TABLE `portfolio_pictures` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`user_id` text NOT NULL,
	`position` integer NOT NULL,
	`role` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `portfolio_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_pictures_check" CHECK("portfolio_pictures"."position" BETWEEN 0 AND 3 AND "portfolio_pictures"."role" IN ('before', 'after', 'other') AND "portfolio_pictures"."size" BETWEEN 1 AND 358400)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_pictures_case_position_unique` ON `portfolio_pictures` (`case_id`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_pictures_case_role_unique` ON `portfolio_pictures` (`case_id`,`role`) WHERE "portfolio_pictures"."role" <> 'other';--> statement-breakpoint
CREATE INDEX `portfolio_pictures_user_idx` ON `portfolio_pictures` (`user_id`);--> statement-breakpoint
CREATE TABLE `portfolio_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`case_id` text,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL,
	`dismissed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_reports_reason_check" CHECK("portfolio_reports"."reason" IN ('not_real', 'shows_a_person', 'misleading', 'other'))
);
--> statement-breakpoint
CREATE INDEX `portfolio_reports_user_idx` ON `portfolio_reports` (`user_id`,`created_at`);