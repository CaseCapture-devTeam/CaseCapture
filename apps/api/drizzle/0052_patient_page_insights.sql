-- Patient-page insights: how a patient's page was opened, with nothing about the patient. Only an addition (one new table), nothing is changed or rebuilt, so a Worker that does not know it keeps working on the same database.
--   * patient_page_visits: one row per page + browser (a random id the patient's browser made up, 16-32 characters). The time on the page, how far it was scrolled (null = the page cannot say), the kind of screen,
--     the country and region Cloudflare itself reported for the first request (NEVER an IP address) and which cards were tapped (`taps`, one bit per card; the NAME of a card, never what the patient typed).
--     Removed with the page (cascade, and when the page is stopped or lapses), after 180 days, and not added beyond 5000 per page.
-- NOTE: numbered 0052 after 0051 (0050 is reserved for another branch; the gap is fine).
CREATE TABLE `patient_page_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	`visitor` text NOT NULL,
	`opened_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`seconds` integer DEFAULT 0 NOT NULL,
	`scroll_pct` integer,
	`device` text,
	`country` text,
	`region` text,
	`taps` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `patient_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "patient_page_visits_scroll_check" CHECK("patient_page_visits"."scroll_pct" IS NULL OR "patient_page_visits"."scroll_pct" BETWEEN 0 AND 100),
	CONSTRAINT "patient_page_visits_seconds_check" CHECK("patient_page_visits"."seconds" >= 0),
	CONSTRAINT "patient_page_visits_device_check" CHECK("patient_page_visits"."device" IS NULL OR "patient_page_visits"."device" IN ('phone', 'tablet', 'pc')),
	CONSTRAINT "patient_page_visits_taps_check" CHECK("patient_page_visits"."taps" BETWEEN 0 AND 511)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `patient_page_visits_page_visitor_unique` ON `patient_page_visits` (`page_id`,`visitor`);--> statement-breakpoint
CREATE INDEX `patient_page_visits_page_opened_idx` ON `patient_page_visits` (`page_id`,`opened_at`);
