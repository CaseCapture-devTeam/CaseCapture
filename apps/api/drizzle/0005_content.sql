CREATE TABLE "content_drafts" (
	"id" text PRIMARY KEY DEFAULT 'main' NOT NULL,
	"doc" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_versions" (
	"version" serial PRIMARY KEY NOT NULL,
	"doc" jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_rollback_of" integer,
	CONSTRAINT "content_versions_note_check" CHECK (char_length("content_versions"."note") <= 300),
	CONSTRAINT "content_versions_rollback_check" CHECK ("content_versions"."is_rollback_of" IS NULL OR "content_versions"."is_rollback_of" >= 1)
);
--> statement-breakpoint
ALTER TABLE "content_drafts" ADD CONSTRAINT "content_drafts_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_versions" ADD CONSTRAINT "content_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;