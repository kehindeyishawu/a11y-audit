CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visitor_key" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "submissions_visitor_idx" ON "submissions" USING btree ("visitor_key","submitted_at");--> statement-breakpoint
CREATE INDEX "submissions_time_idx" ON "submissions" USING btree ("submitted_at");