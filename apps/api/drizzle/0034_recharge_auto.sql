-- Recharge without typing: what the device read from the payment screenshot, what the automatic checks decided, and when an automatic approval can still be undone. Only additions (five nullable columns, two indexes), nothing existing changes.
ALTER TABLE `payment_requests` ADD `read_json` text;--> statement-breakpoint
ALTER TABLE `payment_requests` ADD `auto_json` text;--> statement-breakpoint
ALTER TABLE `payment_requests` ADD `auto_approved_at` integer;--> statement-breakpoint
ALTER TABLE `payment_requests` ADD `undo_until` integer;--> statement-breakpoint
ALTER TABLE `payment_requests` ADD `image_hash` text;--> statement-breakpoint
CREATE INDEX `payment_requests_image_hash_idx` ON `payment_requests` (`image_hash`);--> statement-breakpoint
CREATE INDEX `payment_requests_transaction_ref_idx` ON `payment_requests` (`transaction_ref`);
