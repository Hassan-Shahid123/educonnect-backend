CREATE TABLE "stored_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"post_id" uuid,
	"storage_path" text NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" char(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_stored_file_storage_path" UNIQUE("storage_path"),
	CONSTRAINT "ck_stored_file_storage_path_nonempty" CHECK (length(trim("stored_file"."storage_path")) > 0),
	CONSTRAINT "ck_stored_file_original_name_nonempty" CHECK (length(trim("stored_file"."original_name")) > 0 AND length("stored_file"."original_name") <= 255),
	CONSTRAINT "ck_stored_file_mime_type" CHECK ("stored_file"."mime_type" IN ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'text/plain', 'image/png', 'image/jpeg', 'video/mp4')),
	CONSTRAINT "ck_stored_file_size_bytes" CHECK ("stored_file"."size_bytes" > 0 AND "stored_file"."size_bytes" <= 26214400),
	CONSTRAINT "ck_stored_file_sha256" CHECK ("stored_file"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_owner_id_app_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_file" ADD CONSTRAINT "stored_file_post_id_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."post"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_stored_file_owner_id" ON "stored_file" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "ix_stored_file_post_id" ON "stored_file" USING btree ("post_id") WHERE "stored_file"."post_id" IS NOT NULL;