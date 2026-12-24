-- 0288: the four cards of «قائمة المستندات» (/equipment/documents) count
-- UNITS, and one of them, «مكتملة», lists the documents of complete units.
--
-- Owner 2026-12-23: «قائمة المستندات خلي الفلاتر العامة زي الصورة», the
-- picture being his Figma frame «لوحة المعدات (ارقام تجريبية)»: «منتهية»,
-- «تنتهي خلال شهر», «ناقصة» and «مكتملة», each a number of «معدة». TWO
-- READERS ONLY over equipment_document_rows (0283, applied and unchanged): no
-- table, no column, no trigger, no permission key, no data.
--
-- THE FOUR (a unit is of the active fleet and never «مالك اخر», as the view):
--   * منتهية         at least one followed document expired;
--   * تنتهي خلال شهر  at least one expiring (the 30 days of 0216);
--   * ناقصة          at least one NEEDED document with no file (the view has
--                    no other missing row);
--   * مكتملة         EVERY followed document of the unit is «ساري»: none
--                    expired, none expiring, none missing.
-- A unit may be in more than one of the first three; it is in «مكتملة» only
-- when it is in none of them, and every unit is in at least one of the four.
--
-- UNDER THE PAGE'S FILTERS: a number is the distinct units of the rows its
-- card lists, so it always equals what a press opens. Whether a unit is
-- complete is a fact of the WHOLE unit, looked at before the search, the type
-- and the period: «مكتملة» with the type «التامين» lists the insurance of
-- complete units, never a unit with a valid insurance and an expired
-- registration. The owner filter is a unit's own column, so it may come first.
--
-- THE ARGUMENTS are those of equipment_document_counts (0283), same names,
-- order and meaning; the period never binds a missing row.
--
--   equipment_document_unit_counts(...)    one row: the four numbers of units,
--       and beside them the numbers of ROWS the page needs for its paging, so
--       the page keeps ONE call for every number (it no longer calls
--       equipment_document_counts, which stays for older screens);
--   equipment_document_complete_rows(...)  the rows of complete units, as
--       SETOF the view: PostgREST selects, orders and pages it like the view.
--       The other cards need no function: they are a state of the view.
--
-- GATE: SECURITY INVOKER over the security_invoker view, so a caller without
-- equipment.documents.view gets zeros and no row. LANGUAGE sql, STABLE and NO
-- SET clause on purpose, as 0283; every name in the bodies carries its schema.
-- The view is read once in each (MATERIALIZED).
--
-- Rollout: everything is new, nothing is dropped or changed. Apply before
-- deploying the page; until then the page shows its load error.
--
-- WHAT THE LEAD PROVES in the rolled-back rehearsal, as the admin (claims,
-- SET LOCAL ROLE authenticated):
--   1. with no argument, expired_units / expiring_units / missing_units =
--      count(DISTINCT equipment_id) of the view by state; expired_documents,
--      expiring_documents, valid_documents = equipment_document_counts();
--   2. complete_units = the units of the view with no row whose state is not
--      'valid'; no such unit has an expired, expiring or missing row; the
--      units in none of the first three = complete_units;
--   3. complete_documents = count(*) of equipment_document_complete_rows(),
--      and complete_units = its count(DISTINCT equipment_id); no state there
--      but 'valid';
--   4. (1) and (3) again under: a search ('A281' / a type's word), two owners,
--      one type, ARRAY[NULL]::uuid[], a period, an empty owners array (zeros);
--   5. a user without equipment.documents.view: zeros, no row, no error; anon:
--      permission denied on both;
--   6. EXPLAIN (ANALYZE) of one call of each: the view once.

CREATE FUNCTION public.equipment_document_unit_counts(
  p_search text DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_equipment_ids uuid[] DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_type_ids uuid[] DEFAULT NULL,
  p_expires_from date DEFAULT NULL,
  p_expires_to date DEFAULT NULL
)
RETURNS TABLE (
  expired_units integer,
  expiring_units integer,
  missing_units integer,
  complete_units integer,
  expired_documents integer,
  expiring_documents integer,
  valid_documents integer,
  complete_documents integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH docs AS MATERIALIZED (
    SELECT d.equipment_id, d.equipment_code, d.document_type_id, d.document_name_search,
      d.expires_on, d.state,
      bool_and(d.state = 'valid') OVER (PARTITION BY d.equipment_id) AS complete
    FROM public.equipment_document_rows d
    WHERE p_owners IS NULL OR d.ownership_status = ANY (p_owners)
  )
  SELECT
    (count(DISTINCT r.equipment_id) FILTER (WHERE r.state = 'expired'))::integer,
    (count(DISTINCT r.equipment_id) FILTER (WHERE r.state = 'expiring'))::integer,
    (count(DISTINCT r.equipment_id) FILTER (WHERE r.state = 'missing'))::integer,
    (count(DISTINCT r.equipment_id) FILTER (WHERE r.complete))::integer,
    (count(*) FILTER (WHERE r.state = 'expired'))::integer,
    (count(*) FILTER (WHERE r.state = 'expiring'))::integer,
    (count(*) FILTER (WHERE r.state = 'valid'))::integer,
    (count(*) FILTER (WHERE r.complete))::integer
  FROM docs r
  WHERE (
      p_search IS NULL
      OR r.equipment_code ILIKE '%' || p_search || '%'
      OR (p_search_text IS NOT NULL AND r.document_name_search ILIKE '%' || p_search_text || '%')
      OR r.equipment_id = ANY (p_equipment_ids)
    )
    AND (
      p_type_ids IS NULL
      OR r.document_type_id = ANY (p_type_ids)
      OR (r.document_type_id IS NULL AND array_position(p_type_ids, NULL) IS NOT NULL)
    )
    AND (
      r.state = 'missing'
      OR (
        (p_expires_from IS NULL OR r.expires_on >= p_expires_from)
        AND (p_expires_to IS NULL OR r.expires_on <= p_expires_to)
      )
    )
$$;

COMMENT ON FUNCTION public.equipment_document_unit_counts(text, text, uuid[], text[], uuid[], date, date) IS
  '0288: ONE row for «قائمة المستندات»: the UNITS with at least one expired, expiring or missing row of equipment_document_rows and the units whose every followed document is valid (complete: a fact of the whole unit, before the search, the type and the period), then the rows behind them for the paging. The arguments of equipment_document_counts (0283). Runs as the caller; zeros without equipment.documents.view.';

REVOKE ALL ON FUNCTION public.equipment_document_unit_counts(text, text, uuid[], text[], uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_document_unit_counts(text, text, uuid[], text[], uuid[], date, date) TO authenticated;

CREATE FUNCTION public.equipment_document_complete_rows(
  p_search text DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_equipment_ids uuid[] DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_type_ids uuid[] DEFAULT NULL,
  p_expires_from date DEFAULT NULL,
  p_expires_to date DEFAULT NULL
)
RETURNS SETOF public.equipment_document_rows
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH docs AS MATERIALIZED (
    SELECT d.*
    FROM public.equipment_document_rows d
    WHERE p_owners IS NULL OR d.ownership_status = ANY (p_owners)
  )
  SELECT r.*
  FROM docs r
  WHERE r.equipment_id IN (
      SELECT u.equipment_id FROM docs u GROUP BY u.equipment_id HAVING bool_and(u.state = 'valid')
    )
    AND (
      p_search IS NULL
      OR r.equipment_code ILIKE '%' || p_search || '%'
      OR (p_search_text IS NOT NULL AND r.document_name_search ILIKE '%' || p_search_text || '%')
      OR r.equipment_id = ANY (p_equipment_ids)
    )
    AND (
      p_type_ids IS NULL
      OR r.document_type_id = ANY (p_type_ids)
      OR (r.document_type_id IS NULL AND array_position(p_type_ids, NULL) IS NOT NULL)
    )
    AND (
      r.state = 'missing'
      OR (
        (p_expires_from IS NULL OR r.expires_on >= p_expires_from)
        AND (p_expires_to IS NULL OR r.expires_on <= p_expires_to)
      )
    )
$$;

COMMENT ON FUNCTION public.equipment_document_complete_rows(text, text, uuid[], text[], uuid[], date, date) IS
  '0288: the card «مكتملة» of «قائمة المستندات»: the rows of equipment_document_rows whose unit has every followed document valid, under the filters of equipment_document_unit_counts (complete_documents counts them). Runs as the caller; no row without equipment.documents.view.';

REVOKE ALL ON FUNCTION public.equipment_document_complete_rows(text, text, uuid[], text[], uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_document_complete_rows(text, text, uuid[], text[], uuid[], date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
