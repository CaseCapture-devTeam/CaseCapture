CREATE TABLE "bonus_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"cases" integer NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bonus_credits_cases_check" CHECK ("bonus_credits"."cases" > 0)
);
--> statement-breakpoint
CREATE TABLE "case_fingerprints" (
	"user_id" uuid NOT NULL,
	"case_uuid" uuid NOT NULL,
	"specialty" text,
	"case_type_index" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"first_exported_at" timestamp with time zone,
	"last_exported_at" timestamp with time zone,
	"export_count" integer DEFAULT 0 NOT NULL,
	"formats" text[] DEFAULT '{}'::text[] NOT NULL,
	"photo_count" integer DEFAULT 0 NOT NULL,
	"slide_count" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "case_fingerprints_user_id_case_uuid_pk" PRIMARY KEY("user_id","case_uuid"),
	CONSTRAINT "case_fingerprints_status_check" CHECK ("case_fingerprints"."status" IN ('draft', 'active', 'completed', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "quota_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"case_uuid" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"source" text NOT NULL,
	"period_start" timestamp with time zone,
	"counted_at" timestamp with time zone NOT NULL,
	"overage" boolean DEFAULT false NOT NULL,
	CONSTRAINT "quota_ledger_source_check" CHECK ("quota_ledger"."source" IN ('trial', 'plan', 'bonus'))
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"type" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "usage_events_type_check" CHECK ("usage_events"."type" IN ('app_opened', 'case_created', 'case_exported', 'case_counted', 'case_deleted', 'case_status_changed', 'feature_used'))
);
--> statement-breakpoint
ALTER TABLE "bonus_credits" ADD CONSTRAINT "bonus_credits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "case_fingerprints" ADD CONSTRAINT "case_fingerprints_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quota_ledger" ADD CONSTRAINT "quota_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bonus_credits_user_idx" ON "bonus_credits" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "case_fingerprints_specialty_idx" ON "case_fingerprints" USING btree ("specialty");--> statement-breakpoint
CREATE UNIQUE INDEX "quota_ledger_user_case_unique" ON "quota_ledger" USING btree ("user_id","case_uuid");--> statement-breakpoint
CREATE INDEX "quota_ledger_user_counted_idx" ON "quota_ledger" USING btree ("user_id","counted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_user_event_unique" ON "usage_events" USING btree ("user_id","event_id");--> statement-breakpoint
CREATE INDEX "usage_events_user_occurred_idx" ON "usage_events" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "usage_events_type_occurred_idx" ON "usage_events" USING btree ("type","occurred_at");