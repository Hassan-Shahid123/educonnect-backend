CREATE TABLE "community" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_community_status" CHECK ("community"."status" IN ('active', 'archived')),
	CONSTRAINT "ck_community_code_nonempty" CHECK (length(trim("community"."code")) > 0),
	CONSTRAINT "ck_community_name_nonempty" CHECK (length(trim("community"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "community_membership" (
	"user_id" uuid NOT NULL,
	"community_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pk_community_membership" PRIMARY KEY("user_id","community_id")
);
--> statement-breakpoint
ALTER TABLE "community_membership" ADD CONSTRAINT "community_membership_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_membership" ADD CONSTRAINT "community_membership_community_id_community_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."community"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_community_code" ON "community" USING btree (lower("code")) WHERE "community"."status" IN ('active', 'archived');--> statement-breakpoint
CREATE INDEX "ix_community_status_name" ON "community" USING btree ("status","name");--> statement-breakpoint
CREATE INDEX "ix_community_membership_community_id" ON "community_membership" USING btree ("community_id");