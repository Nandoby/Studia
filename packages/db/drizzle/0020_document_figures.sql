-- Illustrations repérées sur la photo d'un cours (STU-101) : lecture seule pour l'élève, via
-- son document (RLS) ; écrites par le worker d'ingestion (rôle propriétaire).
CREATE TABLE "document_figures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"figure_index" integer NOT NULL,
	"page_index" integer NOT NULL,
	"label" text NOT NULL,
	"decorative" boolean DEFAULT false NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	CONSTRAINT "document_figures_ranges" CHECK ("document_figures"."figure_index" >= 1 and "document_figures"."page_index" >= 0 and "document_figures"."width" > 0 and "document_figures"."height" > 0 and char_length("document_figures"."label") <= 200)
);
--> statement-breakpoint
ALTER TABLE "document_figures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "document_figures" ADD CONSTRAINT "document_figures_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_figures_document_figure_unique" ON "document_figures" USING btree ("document_id","figure_index");--> statement-breakpoint
CREATE POLICY "document_figures_select_via_document" ON "document_figures" AS PERMISSIVE FOR SELECT TO "studia_app" USING (exists (select 1 from "documents" where "documents"."id" = "document_figures"."document_id"));--> statement-breakpoint
GRANT SELECT ON document_figures TO studia_app;
