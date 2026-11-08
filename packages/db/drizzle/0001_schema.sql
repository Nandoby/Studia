CREATE TYPE "public"."age_band" AS ENUM('u15', '15_17', 'adult');--> statement-breakpoint
CREATE TYPE "public"."consent_purpose" AS ENUM('analytics', 'marketing', 'training_opt_in');--> statement-breakpoint
CREATE TYPE "public"."guardian_consent_method" AS ENUM('email_double_opt_in');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('student', 'teacher', 'admin');--> statement-breakpoint
CREATE TYPE "public"."ledger_reason" AS ENUM('monthly_grant', 'purchase', 'reservation', 'adjustment', 'refund');--> statement-breakpoint
CREATE TYPE "public"."plan_code" AS ENUM('free', 'plus', 'ultra');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('incomplete', 'trialing', 'active', 'past_due', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."document_kind" AS ENUM('image', 'pdf', 'slides', 'audio', 'live', 'youtube', 'text');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('uploaded', 'processing', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."generation_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."generation_type" AS ENUM('solution', 'tutor', 'notes', 'deck', 'quiz', 'summary');--> statement-breakpoint
CREATE TABLE "consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" "consent_purpose" NOT NULL,
	"granted" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "guardian_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"guardian_email" text NOT NULL,
	"method" "guardian_consent_method" DEFAULT 'email_double_opt_in' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"granted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"evidence_hash" text
);
--> statement-breakpoint
ALTER TABLE "guardian_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"birth_year" smallint,
	"age_band" "age_band" NOT NULL,
	"role" "user_role" DEFAULT 'student' NOT NULL,
	"locale" text DEFAULT 'fr' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_birth_year_range" CHECK ("users"."birth_year" between 1900 and 2100)
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "credit_ledger_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" "ledger_reason" NOT NULL,
	"idempotency_key" text NOT NULL,
	"generation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "credit_ledger_delta_non_zero" CHECK ("credit_ledger"."delta" <> 0)
);
--> statement-breakpoint
ALTER TABLE "credit_ledger" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" "plan_code" NOT NULL,
	"monthly_credits" integer NOT NULL,
	"features" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "plans_code_unique" UNIQUE("code"),
	CONSTRAINT "plans_monthly_credits_non_negative" CHECK ("plans"."monthly_credits" >= 0)
);
--> statement-breakpoint
ALTER TABLE "plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"stripe_subscription_id" text,
	"status" "subscription_status" NOT NULL,
	"current_period_end" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_stripe_subscription_id_unique" UNIQUE("stripe_subscription_id")
);
--> statement-breakpoint
ALTER TABLE "subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"page_id" uuid,
	"ord" integer NOT NULL,
	"text" text NOT NULL,
	"start_ms" integer,
	"end_ms" integer,
	"embedding" vector(1024),
	CONSTRAINT "chunks_ord_non_negative" CHECK ("chunks"."ord" >= 0),
	CONSTRAINT "chunks_time_range" CHECK ("chunks"."start_ms" is null or "chunks"."end_ms" is null or ("chunks"."start_ms" >= 0 and "chunks"."start_ms" <= "chunks"."end_ms"))
);
--> statement-breakpoint
ALTER TABLE "chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "document_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"page_index" integer NOT NULL,
	"text_md" text,
	"image_key" text,
	CONSTRAINT "document_pages_document_id_id_unique" UNIQUE("document_id","id"),
	CONSTRAINT "document_pages_page_index_non_negative" CHECK ("document_pages"."page_index" >= 0)
);
--> statement-breakpoint
ALTER TABLE "document_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"kind" "document_kind" NOT NULL,
	"title" text NOT NULL,
	"storage_key" text,
	"mime" text,
	"bytes" bigint,
	"page_count" integer,
	"duration_s" integer,
	"language" text,
	"subject" text,
	"status" "document_status" DEFAULT 'uploaded' NOT NULL,
	"error" text,
	"retention_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "documents_sizes_non_negative" CHECK (coalesce("documents"."bytes", 0) >= 0 and coalesce("documents"."page_count", 0) >= 0 and coalesce("documents"."duration_s", 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "generations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"document_id" uuid,
	"type" "generation_type" NOT NULL,
	"model" text NOT NULL,
	"status" "generation_status" DEFAULT 'queued' NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_eur" bigint DEFAULT 0 NOT NULL,
	"moderation_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "generations_usage_non_negative" CHECK ("generations"."input_tokens" >= 0 and "generations"."output_tokens" >= 0 and "generations"."cached_tokens" >= 0 and "generations"."cost_micro_eur" >= 0),
	CONSTRAINT "generations_finished_after_created" CHECK ("generations"."finished_at" is null or "generations"."finished_at" >= "generations"."created_at")
);
--> statement-breakpoint
ALTER TABLE "generations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_consents" ADD CONSTRAINT "guardian_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_generation_id_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."generations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_page_fk" FOREIGN KEY ("document_id","page_id") REFERENCES "public"."document_pages"("document_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pages" ADD CONSTRAINT "document_pages_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consents_user_created_idx" ON "consents" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "guardian_consents_user_idx" ON "guardian_consents" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_unique" ON "users" USING btree (lower("email")) WHERE "users"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "credit_ledger_user_created_idx" ON "credit_ledger" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_ledger_generation_idx" ON "credit_ledger" USING btree ("generation_id") WHERE "credit_ledger"."generation_id" is not null;--> statement-breakpoint
CREATE INDEX "subscriptions_user_idx" ON "subscriptions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "subscriptions_plan_idx" ON "subscriptions" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "chunks_document_ord_idx" ON "chunks" USING btree ("document_id","ord");--> statement-breakpoint
CREATE INDEX "chunks_page_idx" ON "chunks" USING btree ("page_id") WHERE "chunks"."page_id" is not null;--> statement-breakpoint
CREATE INDEX "chunks_embedding_hnsw_idx" ON "chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "document_pages_document_page_unique" ON "document_pages" USING btree ("document_id","page_index");--> statement-breakpoint
CREATE INDEX "documents_owner_created_idx" ON "documents" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_retention_idx" ON "documents" USING btree ("retention_until") WHERE "documents"."retention_until" is not null;--> statement-breakpoint
CREATE INDEX "generations_user_created_idx" ON "generations" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "generations_document_idx" ON "generations" USING btree ("document_id") WHERE "generations"."document_id" is not null;--> statement-breakpoint
CREATE POLICY "consents_owner_select" ON "consents" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("consents"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "consents_owner_insert" ON "consents" AS PERMISSIVE FOR INSERT TO "studia_app" WITH CHECK ("consents"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "guardian_consents_owner_select" ON "guardian_consents" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("guardian_consents"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "users_self_select" ON "users" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("users"."id" = nullif(current_setting('app.user_id', true), '')::uuid and "users"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "users_self_update" ON "users" AS PERMISSIVE FOR UPDATE TO "studia_app" USING ("users"."id" = nullif(current_setting('app.user_id', true), '')::uuid and "users"."deleted_at" is null) WITH CHECK ("users"."id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "credit_ledger_owner_select" ON "credit_ledger" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("credit_ledger"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "plans_read_all" ON "plans" AS PERMISSIVE FOR SELECT TO "studia_app" USING (true);--> statement-breakpoint
CREATE POLICY "subscriptions_owner_select" ON "subscriptions" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("subscriptions"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "chunks_select_via_document" ON "chunks" AS PERMISSIVE FOR SELECT TO "studia_app" USING (exists (select 1 from "documents" where "documents"."id" = "chunks"."document_id"));--> statement-breakpoint
CREATE POLICY "document_pages_select_via_document" ON "document_pages" AS PERMISSIVE FOR SELECT TO "studia_app" USING (exists (select 1 from "documents" where "documents"."id" = "document_pages"."document_id"));--> statement-breakpoint
CREATE POLICY "documents_owner_select" ON "documents" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid and "documents"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "documents_owner_insert" ON "documents" AS PERMISSIVE FOR INSERT TO "studia_app" WITH CHECK ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid
        and "documents"."storage_key" is null and "documents"."status" = 'uploaded' and "documents"."error" is null
        and "documents"."retention_until" is null and "documents"."deleted_at" is null);--> statement-breakpoint
CREATE POLICY "documents_owner_update" ON "documents" AS PERMISSIVE FOR UPDATE TO "studia_app" USING ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid and "documents"."deleted_at" is null) WITH CHECK ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "documents_owner_delete" ON "documents" AS PERMISSIVE FOR DELETE TO "studia_app" USING ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "generations_owner_select" ON "generations" AS PERMISSIVE FOR SELECT TO "studia_app" USING ("generations"."user_id" = nullif(current_setting('app.user_id', true), '')::uuid);