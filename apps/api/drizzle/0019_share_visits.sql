-- Share-link visits (the anonymous funnel of OUTSIDERS who open a share link): a random id their own browser makes, how long they stayed, how far they scrolled, which button they tapped, and which account they went on to create.
-- Nothing identifies the person (no IP, no name) and nothing describes the case (the server never knows it). owner_user_id is only the dentist who made the link, copied at the first visit so the numbers outlive the link itself.
-- users.signup_visitor: the visit id the browser carried to the sign-up page. A new table, its indexes and one plain ADD COLUMN: no table rebuild, no data steps.
CREATE TABLE `share_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`visitor` text NOT NULL,
	`owner_user_id` text,
	`opened_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`seconds` integer DEFAULT 0 NOT NULL,
	`scroll_pct` integer DEFAULT 0 NOT NULL,
	`cta` text,
	`signup_user_id` text,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`signup_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "share_visits_scroll_check" CHECK("share_visits"."scroll_pct" BETWEEN 0 AND 100),
	CONSTRAINT "share_visits_seconds_check" CHECK("share_visits"."seconds" >= 0),
	CONSTRAINT "share_visits_cta_check" CHECK("share_visits"."cta" IS NULL OR "share_visits"."cta" IN ('signup', 'login'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_visits_share_visitor_unique` ON `share_visits` (`share_id`,`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_opened_idx` ON `share_visits` (`opened_at`);--> statement-breakpoint
CREATE INDEX `share_visits_signup_user_idx` ON `share_visits` (`signup_user_id`);--> statement-breakpoint
CREATE INDEX `share_visits_visitor_idx` ON `share_visits` (`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_owner_idx` ON `share_visits` (`owner_user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `signup_visitor` text;