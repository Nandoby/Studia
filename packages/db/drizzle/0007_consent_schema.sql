ALTER TABLE "guardian_consents" ADD COLUMN "token_hash" text;--> statement-breakpoint
ALTER TABLE "guardian_consents" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "birth_month" smallint;--> statement-breakpoint
ALTER TABLE "guardian_consents" ADD CONSTRAINT "guardian_consents_tokenHash_unique" UNIQUE("token_hash");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_birth_month_range" CHECK ("users"."birth_month" is null or ("users"."birth_month" between 1 and 12 and "users"."birth_year" is not null));--> statement-breakpoint
CREATE POLICY "guardian_consents_auth_select" ON "guardian_consents" AS PERMISSIVE FOR SELECT TO "studia_auth" USING (true);--> statement-breakpoint
CREATE POLICY "guardian_consents_auth_insert" ON "guardian_consents" AS PERMISSIVE FOR INSERT TO "studia_auth" WITH CHECK ("guardian_consents"."granted_at" is null and "guardian_consents"."revoked_at" is null and "guardian_consents"."evidence_hash" is null
        and "guardian_consents"."token_hash" is not null and "guardian_consents"."expires_at" is not null
        and not exists (select 1 from users u where u.id = "guardian_consents"."user_id"
                        and lower(u.email) = lower("guardian_consents"."guardian_email")));--> statement-breakpoint
CREATE POLICY "guardian_consents_auth_update" ON "guardian_consents" AS PERMISSIVE FOR UPDATE TO "studia_auth" USING (true) WITH CHECK (true);--> statement-breakpoint
ALTER POLICY "users_auth_insert" ON "users" TO studia_auth WITH CHECK ("users"."role" = 'student' and "users"."age_band" is null and "users"."birth_year" is null
        and "users"."birth_month" is null and "users"."deleted_at" is null);--> statement-breakpoint
ALTER POLICY "documents_owner_insert" ON "documents" TO studia_app WITH CHECK ("documents"."owner_id" = nullif(current_setting('app.user_id', true), '')::uuid
        and "documents"."storage_key" is null and "documents"."status" = 'uploaded' and "documents"."error" is null
        and "documents"."retention_until" is null and "documents"."deleted_at" is null
        and studia_current_user_has_full_access());