-- TAKWEEN'S DATABASE ONLY, ahead of an update from main. Kept outside
-- supabase/migrations on purpose (see t0001). Apply it by hand, in one
-- transaction, after a rolled-back rehearsal. It is safe to run again.
--
-- t0004: home_document_completeness — the two figures of the admin home's
-- «نسبة اكتمال مستندات المعدات» (owner 2026-12-30, «اضف لهم برضه قسم
-- المستندات المكتملة»).
--
-- It is main's migration 0307, the function WORD FOR WORD, with CREATE OR
-- REPLACE so this file can run twice. ONE READER: no table, column, trigger,
-- permission key or data. It counts, over the `needed` rows of
-- equipment_document_rows (0283): the units that need documents, the units
-- with a file for every one of them, the needed documents, and the ones with
-- a file (an expired document is entered). SECURITY INVOKER: zeros without
-- equipment.documents.view.
--
-- WHEN 0307 ARRIVES HERE with an update from main: do NOT run it (its plain
-- CREATE FUNCTION would fail on the existing function); record it as applied.

CREATE OR REPLACE FUNCTION public.home_document_completeness()
RETURNS TABLE (
  units integer,
  complete_units integer,
  required_documents integer,
  entered_documents integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH per_unit AS (
    SELECT
      r.equipment_id,
      count(*) AS required,
      count(*) FILTER (WHERE r.state <> 'missing') AS entered
    FROM public.equipment_document_rows r
    WHERE r.needed
    GROUP BY r.equipment_id
  )
  SELECT
    count(*)::integer,
    (count(*) FILTER (WHERE u.entered = u.required))::integer,
    coalesce(sum(u.required), 0)::integer,
    coalesce(sum(u.entered), 0)::integer
  FROM per_unit u
$$;

COMMENT ON FUNCTION public.home_document_completeness() IS
  '0307: ONE row for the admin home''s «نسبة اكتمال مستندات المعدات»: over the needed rows of equipment_document_rows, the units that need documents, the units with a file for every one of them, the needed documents and the ones with a file (expired ones included). Runs as the caller; zeros without equipment.documents.view.';

REVOKE ALL ON FUNCTION public.home_document_completeness() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.home_document_completeness() TO authenticated;

NOTIFY pgrst, 'reload schema';
