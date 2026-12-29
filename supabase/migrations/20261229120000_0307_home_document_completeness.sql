-- 0307: home_document_completeness — the two figures of the admin home's
-- «نسبة اكتمال مستندات المعدات». ONE READER: no table, column, trigger,
-- permission key or data.
--
-- Owner 2026-12-29: a new section of the home in place of «الدخول والخروج
-- اليومي», with two figures: the units whose documents are complete, and the
-- documents entered out of all the documents.
--
-- WHAT IT COUNTS, over the `needed` rows of equipment_document_rows (0283),
-- which are the rows of equipment_document_requirements (0216) for the units
-- «قائمة المستندات» follows (active, never «مالك اخر»). The rules of the
-- types are read from there and never written again here:
--   units               units that need at least one document;
--   complete_units      of them, the units with a file for EVERY document
--                       they need;
--   required_documents  the documents those units need;
--   entered_documents   of them, the ones with a file.
-- ENTRY, not validity: an expired or expiring document is entered. An
-- `optional` document, a file of a type the unit does not need and «مستندات
-- اخرى» are in none of the four.
--
-- WHY A NEW READER: equipment_document_counts (0283) and
-- equipment_document_unit_counts (0288) count every followed row, so their
-- valid / expiring / expired hold the optional and the named files too, and
-- their «complete» unit is one whose every document is VALID;
-- equipment_document_missing_by_type (0283) leaves out the types with nothing
-- missing. None gives the number of units either.
--
-- GATE: SECURITY INVOKER over the security_invoker view, so a caller without
-- equipment.documents.view gets zeros. LANGUAGE sql, STABLE and NO SET clause
-- on purpose, as 0283; every name in the body carries its schema. The view is
-- read once.
--
-- Rollout: new, nothing is dropped or changed. Apply before deploying the
-- home; until then the section alone shows its load error with a retry.
--
-- WHAT THE LEAD PROVES in the rolled-back rehearsal, as the admin (claims,
-- SET LOCAL ROLE authenticated):
--   1. required_documents / entered_documents = count(*) and count(document_id)
--      of equipment_document_requirements joined to the equipment with
--      is_active AND status = 'active';
--   2. units - complete_units = missing_units of
--      equipment_document_unit_counts(), and required_documents -
--      entered_documents = missing_count of equipment_document_counts();
--   3. units against the active units that are not «مالك اخر»: a difference is
--      the units that need no document at all;
--   4. a user without equipment.documents.view: zeros, no error; anon:
--      permission denied;
--   5. EXPLAIN (ANALYZE) of one call: the view once.

CREATE FUNCTION public.home_document_completeness()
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
