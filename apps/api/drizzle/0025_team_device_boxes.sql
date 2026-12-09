-- Team cases, in-app invites: a lock per DEVICE, so a colleague picked by name gets the case key without a link and our server still cannot read a case (see packages/shared/src/teamCase.ts).
--   * team_devices: one row per device of a dentist: the 12-character id the device made and its PUBLIC key (RSA-OAEP 2048, SPKI, base64url). The private half never leaves the device.
--   * team_key_boxes: the case key locked for one device ("a box": 256 bytes, base64url, exactly 342 characters). It is ciphertext the server cannot open; it only stores and hands it out.
--   * The "Colleagues can find me by name" preference is retired (every active dentist is findable), so its rows are deleted from user_prefs.
-- It only ADDS two tables and removes one retired preference; a Worker that does not know device locks yet keeps working on the same database (it ignores an unknown preference key).
CREATE TABLE `team_devices` (
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`public_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `device_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_devices_device_id_check" CHECK(length("team_devices"."device_id") = 12),
	CONSTRAINT "team_devices_public_key_check" CHECK(length("team_devices"."public_key") BETWEEN 380 AND 420)
);
--> statement-breakpoint
CREATE INDEX `team_devices_user_idx` ON `team_devices` (`user_id`,`seen_at`);--> statement-breakpoint
CREATE TABLE `team_key_boxes` (
	`team_case_id` text NOT NULL,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`box` text NOT NULL,
	`by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`team_case_id`, `user_id`, `device_id`),
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_key_boxes_box_check" CHECK(length("team_key_boxes"."box") = 342)
);
--> statement-breakpoint
CREATE INDEX `team_key_boxes_user_idx` ON `team_key_boxes` (`user_id`,`device_id`);--> statement-breakpoint
DELETE FROM `user_prefs` WHERE `key` = 'findable';