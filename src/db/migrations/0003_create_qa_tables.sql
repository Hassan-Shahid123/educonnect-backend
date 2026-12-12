CREATE TABLE "answer_vote" (
	"post_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"value" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_answer_vote" PRIMARY KEY("post_id","user_id"),
	CONSTRAINT "ck_answer_vote_value" CHECK ("answer_vote"."value" IN (-1, 1))
);
--> statement-breakpoint
CREATE TABLE "post" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"post_type" text NOT NULL,
	"community_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"parent_id" uuid,
	"title" text,
	"body" text,
	"status" text DEFAULT 'published' NOT NULL,
	"thread_state" text,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	CONSTRAINT "uq_post_id_community_id" UNIQUE("id","community_id"),
	CONSTRAINT "ck_post_type" CHECK ("post"."post_type" IN ('question', 'answer', 'comment', 'resource')),
	CONSTRAINT "ck_post_status" CHECK ("post"."status" IN ('awaiting_file', 'published', 'removed')),
	CONSTRAINT "ck_post_not_self_parent" CHECK ("post"."parent_id" IS NULL OR "post"."parent_id" <> "post"."id"),
	CONSTRAINT "ck_post_parent_by_type" CHECK (("post"."post_type" IN ('question', 'resource') AND "post"."parent_id" IS NULL) OR ("post"."post_type" IN ('answer', 'comment') AND "post"."parent_id" IS NOT NULL)),
	CONSTRAINT "ck_post_title_by_type" CHECK (("post"."post_type" IN ('question', 'resource') AND "post"."title" IS NOT NULL AND length(trim("post"."title")) BETWEEN 5 AND 200) OR ("post"."post_type" IN ('answer', 'comment') AND "post"."title" IS NULL)),
	CONSTRAINT "ck_post_body_by_type" CHECK (("post"."post_type" = 'resource' AND ("post"."body" IS NULL OR length("post"."body") <= 20000)) OR ("post"."post_type" IN ('question', 'answer', 'comment') AND "post"."body" IS NOT NULL AND length(trim("post"."body")) > 0 AND length("post"."body") <= 20000)),
	CONSTRAINT "ck_post_thread_state" CHECK (("post"."post_type" = 'question' AND "post"."thread_state" IN ('open', 'closed', 'locked')) OR ("post"."post_type" <> 'question' AND "post"."thread_state" IS NULL)),
	CONSTRAINT "ck_post_accepted_answer_only" CHECK ("post"."accepted_at" IS NULL OR "post"."post_type" = 'answer')
);
--> statement-breakpoint
ALTER TABLE "answer_vote" ADD CONSTRAINT "answer_vote_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_vote" ADD CONSTRAINT "answer_vote_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_author_id_app_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "fk_post_parent_community" FOREIGN KEY ("parent_id","community_id") REFERENCES "public"."post"("id","community_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_answer_vote_user_id" ON "answer_vote" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ix_post_feed" ON "post" USING btree ("community_id","post_type","created_at" DESC NULLS LAST) WHERE "post"."status" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_post_one_accepted" ON "post" USING btree ("parent_id") WHERE "post"."post_type" = 'answer' AND "post"."accepted_at" IS NOT NULL AND "post"."status" = 'published';--> statement-breakpoint
CREATE INDEX "ix_post_parent_id" ON "post" USING btree ("parent_id","post_type","created_at") WHERE "post"."parent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ix_post_author_id" ON "post" USING btree ("author_id");