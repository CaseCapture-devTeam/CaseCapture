-- One patient = one link: a patient page now remembers WHICH case it belongs to (`case_ref`: the case's anonymous sync id, a random UUID, lower-cased) and keeps a LOCKED copy of its key (`key_box`: the page key locked for the dentist's account;
-- the server cannot open it). Only additions: two nullable columns and a partial unique index (one row per dentist and case; rows without a case are not constrained). Existing pages keep working and simply have no case yet; a device fills it in at its next update.
ALTER TABLE `patient_pages` ADD `case_ref` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `key_box` text;--> statement-breakpoint
CREATE UNIQUE INDEX `patient_pages_user_case_unique` ON `patient_pages` (`user_id`,`case_ref`) WHERE "patient_pages"."case_ref" is not null;
