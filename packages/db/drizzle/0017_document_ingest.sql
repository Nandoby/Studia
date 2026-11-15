ALTER TABLE "documents" ADD COLUMN "ingest_model" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "ingest_cost_micro_eur" bigint;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "ingest_started_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "documents_ingest_running_idx" ON "documents" USING btree ("ingest_started_at") WHERE "documents"."status" = 'processing';--> statement-breakpoint
CREATE INDEX "documents_ingest_waiting_idx" ON "documents" USING btree ("created_at") WHERE "documents"."status" = 'uploaded' and "documents"."kind" = 'image' and "documents"."storage_key" is not null and "documents"."deleted_at" is null;--> statement-breakpoint
ALTER POLICY "documents_owner_insert" ON "documents" TO studia_app WITH CHECK ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid
        and "documents"."storage_key" is null and "documents"."status" = 'uploaded' and "documents"."error" is null
        and "documents"."retention_until" is null and "documents"."deleted_at" is null
        and "documents"."ingest_model" is null and "documents"."ingest_cost_micro_eur" is null
        and "documents"."ingest_started_at" is null
        and (select studia_current_user_has_full_access()));