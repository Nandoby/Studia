-- Dépôt de fichiers (STU-016, ADR-0011).
-- L'élève crée la ligne du document sous RLS, sans pouvoir toucher aux champs techniques
-- (policy documents_owner_insert). Une fois le fichier reçu et contrôlé par l'API (taille et
-- type réels), cette fonction l'enregistre : c'est le seul chemin par lequel storage_key, mime
-- et bytes prennent une valeur vérifiée. La clé de stockage est calculée ici, jamais reçue.
CREATE FUNCTION studia_confirm_upload(p_document uuid, p_mime text, p_bytes bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_max bigint;
BEGIN
  IF v_user IS NULL OR NOT public.studia_current_user_has_full_access() THEN
    RETURN false;
  END IF;
  -- Mêmes types et tailles que UPLOAD_TYPES (@studia/schemas) : second contrôle, en base.
  v_max := CASE p_mime
    WHEN 'image/jpeg' THEN 20 * 1024 * 1024
    WHEN 'image/png' THEN 20 * 1024 * 1024
    WHEN 'image/webp' THEN 20 * 1024 * 1024
    WHEN 'application/pdf' THEN 100 * 1024 * 1024
  END;
  IF v_max IS NULL OR p_bytes IS NULL OR p_bytes < 1 OR p_bytes > v_max THEN
    RETURN false;
  END IF;

  UPDATE public.documents
     SET storage_key = 'documents/' || owner_id || '/' || id,
         mime = p_mime,
         bytes = p_bytes,
         kind = CASE WHEN p_mime = 'application/pdf' THEN 'pdf' ELSE 'image' END::public.document_kind,
         -- Fichier brut gardé 30 jours (purge : ticket de rétention).
         retention_until = now() + interval '30 days'
   WHERE id = p_document AND owner_id = v_user
     AND storage_key IS NULL AND status = 'uploaded' AND deleted_at IS NULL;
  RETURN FOUND;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION studia_confirm_upload(uuid, text, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studia_confirm_upload(uuid, text, bigint) TO studia_app;--> statement-breakpoint
-- Dépôts annoncés mais pas encore confirmés : comptés à chaque nouveau dépôt.
CREATE INDEX "documents_pending_idx" ON "documents" USING btree ("owner_id","created_at") WHERE "documents"."storage_key" is null;
