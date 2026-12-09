-- Team cases, round 10 "colleagues edit the tooth charts": a sixth journal entry kind, `chart` (a colleague's edit of the two tooth charts, which the lead approves or refuses; the server only ever sees the word, never what the edit says).
-- SQLite cannot change a CHECK in place, so `team_entries` is rebuilt with the wider check, the way migrations 0023 and 0027 did: every entry is copied with every column (`seq` included, so the order every device reads in and the
-- numbers they already cached do not change), the unique (team_case_id, id) and the (team_case_id, seq) index are created again, and the AUTOINCREMENT counter in `sqlite_sequence` is carried over to the new table (the counter can be
-- higher than the highest `seq` left, because a deleted case takes its entries; a number that was handed out is never handed out again).
-- It only WIDENS a check, so a Worker that does not know the new word yet keeps working on the same database (it never writes `chart`, and an older reader skips a kind it does not know).
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_team_entries` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_case_id` text NOT NULL,
	`id` text NOT NULL,
	`author_id` text NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_entries_kind_check" CHECK("__new_team_entries"."kind" IN ('step', 'comment', 'proposal', 'decision', 'photo', 'chart'))
);
--> statement-breakpoint
INSERT INTO `__new_team_entries`("seq", "team_case_id", "id", "author_id", "kind", "data", "created_at") SELECT "seq", "team_case_id", "id", "author_id", "kind", "data", "created_at" FROM `team_entries`;--> statement-breakpoint
UPDATE `sqlite_sequence` SET `seq` = (SELECT `seq` FROM `sqlite_sequence` WHERE `name` = 'team_entries') WHERE `name` = '__new_team_entries';--> statement-breakpoint
INSERT INTO `sqlite_sequence` (`name`, `seq`) SELECT '__new_team_entries', `seq` FROM `sqlite_sequence` WHERE `name` = 'team_entries' AND NOT EXISTS (SELECT 1 FROM `sqlite_sequence` WHERE `name` = '__new_team_entries');--> statement-breakpoint
DROP TABLE `team_entries`;--> statement-breakpoint
ALTER TABLE `__new_team_entries` RENAME TO `team_entries`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `team_entries_case_id_unique` ON `team_entries` (`team_case_id`,`id`);--> statement-breakpoint
CREATE INDEX `team_entries_case_seq_idx` ON `team_entries` (`team_case_id`,`seq`);