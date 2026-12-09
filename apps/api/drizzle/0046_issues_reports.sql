-- Issues: the app reports its own troubles. Only additions (three new tables), nothing is changed or rebuilt, so a Worker that does not know them keeps working on the same database.
--   * issue_reports: one row per report (kind, signature, build, device words, scrubbed facts, the dentist's own note for "Report a problem") plus Cloudflare's request facts added by the server
--     (country, region, internet provider = asn + as_org, data center = colo, protocol, the connection type the browser told). NO IP address is stored. Kept 30 days (a dentist's own report 90).
--   * issues: the groups the Console lists, one per signature (status new / watching / fixed, the build it was fixed in, the owner's note).
--   * issue_request_stats: the daily tally of requests per device and kind (count, failed, slow, a response-time histogram, failures by status), which is what makes a failure RATE possible.
CREATE TABLE `issue_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`kind` text NOT NULL,
	`signature` text NOT NULL,
	`build` text,
	`build_at` integer,
	`form_factor` text DEFAULT 'unknown' NOT NULL,
	`os` text,
	`browser` text,
	`installed` integer,
	`device_json` text NOT NULL,
	`facts_json` text NOT NULL,
	`note` text,
	`country` text,
	`region` text,
	`asn` integer,
	`as_org` text,
	`colo` text,
	`http` text,
	`net_type` text,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "issue_reports_kind_check" CHECK("issue_reports"."kind" IN ('sync_slow', 'sync_failed', 'requests_failing', 'app_error', 'update_failed', 'video_failed', 'pictures_stuck', 'user_report')),
	CONSTRAINT "issue_reports_form_check" CHECK("issue_reports"."form_factor" IN ('phone', 'tablet', 'pc', 'unknown'))
);
--> statement-breakpoint
CREATE INDEX `issue_reports_created_idx` ON `issue_reports` (`created_at`);--> statement-breakpoint
CREATE INDEX `issue_reports_signature_idx` ON `issue_reports` (`signature`,`created_at`);--> statement-breakpoint
CREATE INDEX `issue_reports_user_idx` ON `issue_reports` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `issue_reports_device_idx` ON `issue_reports` (`device_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `issue_reports_asn_idx` ON `issue_reports` (`asn`,`created_at`);--> statement-breakpoint
CREATE INDEX `issue_reports_colo_idx` ON `issue_reports` (`colo`,`created_at`);--> statement-breakpoint
CREATE TABLE `issue_request_stats` (
	`device_id` text NOT NULL,
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`user_id` text NOT NULL,
	`n` integer NOT NULL,
	`failed` integer NOT NULL,
	`slow` integer NOT NULL,
	`hist` text NOT NULL,
	`codes` text NOT NULL,
	`build` text,
	`build_at` integer,
	`form_factor` text DEFAULT 'unknown' NOT NULL,
	`os` text,
	`browser` text,
	`country` text,
	`region` text,
	`asn` integer,
	`as_org` text,
	`colo` text,
	`http` text,
	`net_type` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`device_id`, `day`, `kind`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "issue_request_stats_kind_check" CHECK("issue_request_stats"."kind" IN ('list', 'details', 'download', 'upload', 'write', 'token', 'refresh', 'server', 'other'))
);
--> statement-breakpoint
CREATE INDEX `issue_request_stats_day_idx` ON `issue_request_stats` (`day`);--> statement-breakpoint
CREATE INDEX `issue_request_stats_user_idx` ON `issue_request_stats` (`user_id`,`day`);--> statement-breakpoint
CREATE INDEX `issue_request_stats_asn_idx` ON `issue_request_stats` (`asn`,`day`);--> statement-breakpoint
CREATE INDEX `issue_request_stats_colo_idx` ON `issue_request_stats` (`colo`,`day`);--> statement-breakpoint
CREATE INDEX `issue_request_stats_country_idx` ON `issue_request_stats` (`country`,`region`,`day`);--> statement-breakpoint
CREATE TABLE `issues` (
	`signature` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`first_seen` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`fixed_build` text,
	`fixed_build_at` integer,
	`owner_note` text,
	`count_reports` integer DEFAULT 0 NOT NULL,
	`count_users` integer DEFAULT 0 NOT NULL,
	`count_devices` integer DEFAULT 0 NOT NULL,
	`last_build` text,
	`last_build_at` integer,
	`sample_report_id` text,
	`reopened_at` integer,
	`updated_at` integer NOT NULL,
	CONSTRAINT "issues_status_check" CHECK("issues"."status" IN ('new', 'watching', 'fixed')),
	CONSTRAINT "issues_kind_check" CHECK("issues"."kind" IN ('sync_slow', 'sync_failed', 'requests_failing', 'app_error', 'update_failed', 'video_failed', 'pictures_stuck', 'user_report'))
);
--> statement-breakpoint
CREATE INDEX `issues_last_seen_idx` ON `issues` (`last_seen`);--> statement-breakpoint
CREATE INDEX `issues_status_idx` ON `issues` (`status`,`last_seen`);