-- Share links: the sign-up invitation has three places (the top bar `signup`, the card at the end of the case `signup_end`, the bar that slides up while reading `signup_nudge`), and Insights now says where the taps came from.
-- SQLite cannot change a CHECK in place, so `share_visits` is rebuilt with the wider `share_visits_cta_check`, the way migrations 0021 and 0029 did: every visit is copied with every column, the five indexes (the unique (share_id, visitor) one included) are created again.
-- No other table points AT share_visits (users.signup_visitor is a plain text column, not a foreign key) and the table has no AUTOINCREMENT, so there is no counter or reference to carry over; the two foreign keys FROM it to users are rebuilt as they were.
-- It only WIDENS a check: the old values stay valid, and a Worker that does not know the new words yet keeps working on the same database. A NEW Worker needs this migration applied first (it writes the new words).
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_share_visits` (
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
	CONSTRAINT "share_visits_scroll_check" CHECK("__new_share_visits"."scroll_pct" BETWEEN 0 AND 100),
	CONSTRAINT "share_visits_seconds_check" CHECK("__new_share_visits"."seconds" >= 0),
	CONSTRAINT "share_visits_cta_check" CHECK("__new_share_visits"."cta" IS NULL OR "__new_share_visits"."cta" IN ('signup', 'login', 'signup_end', 'signup_nudge'))
);
--> statement-breakpoint
INSERT INTO `__new_share_visits`("id", "share_id", "visitor", "owner_user_id", "opened_at", "last_seen_at", "seconds", "scroll_pct", "cta", "signup_user_id") SELECT "id", "share_id", "visitor", "owner_user_id", "opened_at", "last_seen_at", "seconds", "scroll_pct", "cta", "signup_user_id" FROM `share_visits`;--> statement-breakpoint
DROP TABLE `share_visits`;--> statement-breakpoint
ALTER TABLE `__new_share_visits` RENAME TO `share_visits`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `share_visits_share_visitor_unique` ON `share_visits` (`share_id`,`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_opened_idx` ON `share_visits` (`opened_at`);--> statement-breakpoint
CREATE INDEX `share_visits_signup_user_idx` ON `share_visits` (`signup_user_id`);--> statement-breakpoint
CREATE INDEX `share_visits_visitor_idx` ON `share_visits` (`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_owner_idx` ON `share_visits` (`owner_user_id`);