CREATE TYPE "public"."impact" AS ENUM('critical', 'serious', 'moderate', 'minor');--> statement-breakpoint
CREATE TYPE "public"."scan_status" AS ENUM('queued', 'running', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scan_id" uuid NOT NULL,
	"rule_id" text NOT NULL,
	"impact" "impact" NOT NULL,
	"help" text NOT NULL,
	"description" text NOT NULL,
	"help_url" text NOT NULL,
	"tags" text[] NOT NULL,
	"element_count" integer NOT NULL,
	"examples" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pages_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE TABLE "scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL,
	"status" "scan_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"final_url" text,
	"page_title" text,
	"score" integer,
	"critical_count" integer,
	"serious_count" integer,
	"moderate_count" integer,
	"minor_count" integer,
	"passed_rule_count" integer,
	"needs_review_rule_count" integer,
	"axe_version" text,
	"duration_ms" integer
);
--> statement-breakpoint
ALTER TABLE "issues" ADD CONSTRAINT "issues_scan_id_scans_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "issues_scan_idx" ON "issues" USING btree ("scan_id");--> statement-breakpoint
CREATE INDEX "scans_queue_idx" ON "scans" USING btree ("queued_at") WHERE "scans"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "scans_page_history_idx" ON "scans" USING btree ("page_id","queued_at" DESC NULLS LAST);