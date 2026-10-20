-- The Developer staff role (people who fix problems: support inbox, usage and hosting, issues, audit log, feature switches, a technical view of a dentist; no money, no accounts).
-- NUMBERING: written assuming 0053 exists (another branch owns it). The journal entry below is idx 54; the snapshot chains from 0052 (the previous one in this tree).
-- WHY THE `users` TABLE IS NOT REBUILT: its role CHECK lists the roles, but a rebuild means dropping `users`, which about thirty tables point at with ON DELETE CASCADE:
--   inside a migration the foreign_keys pragma is a no-op, so dropping it would cascade-delete their rows. So a developer is a `viewer` account plus a row in the new
--   `staff_role_marks` table (the mark wins, see services/staffRoles.ts); `users` is untouched. The two tables that only name a role and are pointed at by nobody
--   (`role_permissions`, `staff_invites`) are rebuilt to accept 'developer'.
-- The last part gives the roles that already have a stored row the new permissions they effectively had before (seeing phone/e-mail and plans of a dentist, the feature
--   switches, Issues for the manager, the new view pages for the viewer). A role with no stored row simply uses the new defaults in code.
CREATE TABLE `staff_role_marks` (
	`user_id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "staff_role_marks_role_check" CHECK("staff_role_marks"."role" IN ('developer'))
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_role_permissions` (
	`role` text PRIMARY KEY NOT NULL,
	`permissions` text DEFAULT '[]' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT "role_permissions_role_check" CHECK("__new_role_permissions"."role" IN ('owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer'))
);
--> statement-breakpoint
INSERT INTO `__new_role_permissions`("role", "permissions", "updated_at") SELECT "role", "permissions", "updated_at" FROM `role_permissions`;--> statement-breakpoint
DROP TABLE `role_permissions`;--> statement-breakpoint
ALTER TABLE `__new_role_permissions` RENAME TO `role_permissions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_staff_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`invited_by` text,
	`accepted_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "staff_invites_role_check" CHECK("__new_staff_invites"."role" IN ('owner', 'manager', 'payments', 'support', 'content', 'marketing', 'developer', 'viewer'))
);
--> statement-breakpoint
INSERT INTO `__new_staff_invites`("id", "email", "name", "role", "token_hash", "expires_at", "invited_by", "accepted_at", "created_at") SELECT "id", "email", "name", "role", "token_hash", "expires_at", "invited_by", "accepted_at", "created_at" FROM `staff_invites`;--> statement-breakpoint
DROP TABLE `staff_invites`;--> statement-breakpoint
ALTER TABLE `__new_staff_invites` RENAME TO `staff_invites`;--> statement-breakpoint
CREATE UNIQUE INDEX `staff_invites_token_hash_unique` ON `staff_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `staff_invites_email_idx` ON `staff_invites` (lower("email"));;--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'users.contact') WHERE `role` <> 'developer' AND EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'users.view') AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'users.contact');--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'users.billing') WHERE `role` <> 'developer' AND EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'users.view') AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'users.billing');--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'settings.features') WHERE `role` <> 'developer' AND EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'settings.view') AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'settings.features');--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'issues.view') WHERE `role` IN ('manager', 'viewer') AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'issues.view');--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'issues.manage') WHERE `role` = 'manager' AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'issues.manage');--> statement-breakpoint
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'usage.view') WHERE `role` = 'viewer' AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'usage.view');
