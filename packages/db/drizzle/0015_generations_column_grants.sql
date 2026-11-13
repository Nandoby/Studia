-- Lecture des générations par l'élève, colonne par colonne (STU-086, ADR-0010).
-- Le rôle studia_app lisait toute la ligne. Les traces de modération (moderation_flags), le
-- modèle, les jetons et le coût ne regardent pas le navigateur : seules les colonnes utiles à
-- l'affichage et à l'historique restent lisibles. La RLS continue de limiter aux lignes de l'élève.
REVOKE SELECT ON "generations" FROM studia_app;--> statement-breakpoint
GRANT SELECT (
  id, user_id, document_id, conversation_id, exam_mode, type, status,
  input, output, error, created_at, finished_at
) ON "generations" TO studia_app;
