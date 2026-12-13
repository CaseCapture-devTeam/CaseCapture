-- One case = one share link on every device: a share link now remembers WHICH case it was made for (`case_ref`: the case's anonymous sync id, a random UUID that tells nothing about the patient),
-- a LOCKED copy of its key (`key_box`: the link key locked for the dentist's account; the server cannot open it), and the two choices the dentist made (`scope`: highlights or full; `hide_patient`).
-- Only additions: four nullable columns and one index. Existing links keep working and simply have no case; they stay on the device that made them.
ALTER TABLE `share_links` ADD `case_ref` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `key_box` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `scope` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `hide_patient` integer;--> statement-breakpoint
CREATE INDEX `share_links_user_case_idx` ON `share_links` (`user_id`,`case_ref`);
