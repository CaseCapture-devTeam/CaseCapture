-- Link for another app: an editable link of a team case that another company's system can show inside a frame (one alive link per case; making a new one stops the old).
-- It only ADDS one table, so a Worker that does not know it keeps working on the same database. The table holds a hash of the edit token, a keyed hash of the PIN's proof, a count of wrong PINs and the link's secrets locked for the dentist's account: never the token, the PIN or the case key.
CREATE TABLE `team_links` (
	`id` text PRIMARY KEY NOT NULL,
	`team_case_id` text NOT NULL,
	`lead_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`pin_hash` text NOT NULL,
	`wrong_pins` integer DEFAULT 0 NOT NULL,
	`locked_at` integer,
	`link_box` text,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lead_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `team_links_case_idx` ON `team_links` (`team_case_id`,`revoked_at`);