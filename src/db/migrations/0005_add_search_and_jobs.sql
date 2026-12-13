CREATE TABLE "job" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"max_attempts" smallint DEFAULT 5 NOT NULL,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "ck_job_type" CHECK ("job"."job_type" IN ('embed_content', 'screen_content', 'tag_content', 'send_email', 'expire_requests')),
	CONSTRAINT "ck_job_status" CHECK ("job"."status" IN ('pending', 'running', 'completed', 'failed')),
	CONSTRAINT "ck_job_attempts" CHECK ("job"."attempts" >= 0),
	CONSTRAINT "ck_job_max_attempts" CHECK ("job"."max_attempts" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "ai_request_count" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "ai_count_date" date;--> statement-breakpoint
ALTER TABLE "post" ADD COLUMN "embedding" vector(768);--> statement-breakpoint
ALTER TABLE "post" ADD COLUMN "embedding_model" text;--> statement-breakpoint
ALTER TABLE "post" ADD COLUMN "search_text" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(body, '')), 'B')) STORED;--> statement-breakpoint
CREATE INDEX "ix_job_due" ON "job" USING btree ("run_after","id") WHERE "job"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ix_post_embedding_hnsw" ON "post" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64) WHERE "post"."status" = 'published' AND "post"."post_type" <> 'comment';--> statement-breakpoint
CREATE INDEX "ix_post_search_gin" ON "post" USING gin ("search_text") WHERE "post"."status" = 'published' AND "post"."post_type" <> 'comment';--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "ck_app_user_ai_request_count" CHECK ("app_user"."ai_request_count" >= 0);