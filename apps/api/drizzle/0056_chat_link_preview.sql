-- CHAT LINK PREVIEWS (the eighth stated exception in CLAUDE.md rule 7): the small READABLE record a chat app may show for a shared-case link and for a patient page, and the file-store key of the card picture.
-- ADDITIVE for a Worker that does not know it yet: eight nullable columns on each table; null = no record (the generic card).
ALTER TABLE `patient_pages` ADD `preview_title` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_desc` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_ribbon` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_by` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_lang` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_card` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_image_key` text;--> statement-breakpoint
ALTER TABLE `patient_pages` ADD `preview_at` integer;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_title` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_desc` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_ribbon` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_by` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_lang` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_card` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_image_key` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `preview_at` integer;