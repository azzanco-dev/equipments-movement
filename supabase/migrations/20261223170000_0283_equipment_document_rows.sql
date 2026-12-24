-- 0283: the readers of «قائمة المستندات» (/equipment/documents), one row per
-- followed document of the active fleet, and its counts.
--
-- Owner 2026-12-23, «صفحة مستندات المعدات حلوة, بيصير تاب المعدات تحته اثنين,
-- قائمة المعدات, قائمة المستندات», over the Figma page «المعدات», section 6
-- (the page's frame 612:78288). READERS ONLY: a view and two functions, no
-- table, no column, no trigger, no permission key, no data.
--
-- WHAT A ROW IS (equipment_document_rows):
--   * every document a unit NEEDS (equipment_document_requirements, 0216: the
--     rules of the types are read from it and not written again here), with
--     its current file, or none («لا يوجد»);
--   * the current file of a type the unit does NOT need (an `optional` type,
--     or a rule that stopped binding the unit): its expiry is followed, and
--     it is never missing — without a file there is no row;
--   * every named document («مستندات اخرى», document_type_id NULL), each file
--     a row of its own, as the unit's documents tab shows them.
--   `needed` tells the first from the other two.
-- Units: the active fleet (is_active AND status = 'active') and never «مالك
-- اخر» (external_supplier), whose units have no documents.
--
-- THE STATE is 0216's word for word over the same current file (the newest
-- by created_at, id): missing, expired (before the Saudi day), expiring
-- (within equipment_document_expiring_days()), valid (later, or no expiry).
-- It is computed here once for the three kinds of row, because the
-- requirements view knows the first kind only.
--
-- THE GATE is that of the other documents readers: security_invoker, the row
-- policy of equipment_documents and has_permission('equipment.documents.view')
-- in the units, so a reader without the key gets no row and zeros. A signed-in
-- reader of the view sees storage_path as in equipment_documents itself (the
-- page opens the file with it; Storage has its own policies).
--
-- SHAPE FOR SPEED (the 0248 / 0257 lessons):
--   * one FULL JOIN of the requirements with the current files, so the
--     requirements view is computed once a read, never once for the needed
--     rows and again to exclude them;
--   * the Saudi day, the 30 days and the permission are uncorrelated scalar
--     subqueries (evaluated once, not once a row);
--   * the numbers of the page come from ONE call,
--     equipment_document_counts(): one row with expired, expiring, valid and
--     missing under the page's filters. The tabs are expired + expiring,
--     valid and missing; the two pressable figures are the first two; the
--     total of the open list is one of them, so the list asks PostgREST for
--     no exact count;
--   * the tab «لا يوجد» opens on one row per type,
--     equipment_document_missing_by_type(), grouped in one pass.
--
-- THE ARGUMENTS (the same meaning in both functions, all NULL = no filter):
--   p_search          the sanitised term (src/lib/search.ts, no LIKE wildcard
--                     can reach it), ILIKE '%term%' on equipment_code;
--   p_search_text     the same term normalised, on document_name_search
--                     (normalize_search_text, 0116);
--   p_equipment_ids   the units whose PREVIOUS code matched the term
--                     (equipment_code_changes, as the equipment list); joins
--                     the search as one more OR part, read only with p_search;
--   p_owners          ownership_status, one or more;
--   p_type_ids        document_type_id, one or more; a NULL ELEMENT is
--                     «مستندات اخرى» (as EMPTY_FILTER_VALUE in applyListFilters);
--   p_expires_from / p_expires_to   the expiry period, both ends included
--                     (equipment_document_counts only). It binds expired,
--                     expiring and valid. MISSING ignores it: a document that
--                     does not exist has no expiry, and that tab has no
--                     period filter.
--
-- LANGUAGE sql, STABLE, SECURITY INVOKER and NO SET clause on purpose (0247);
-- every name in the bodies carries its schema.
--
-- Rollout: everything is new and nothing is dropped or changed, so the
-- screens of before keep working. The page and the two figures above the
-- equipment list need it: apply before deploying them. Until then they show
-- their load error (the two figures show a dash), never an empty list.
--
-- WHAT THE LEAD PROVES in the rolled-back rehearsal, as the admin (claims,
-- SET LOCAL ROLE authenticated):
--   1. the needed rows equal the requirements view on the active fleet:
--        SELECT r.equipment_id, r.document_type_id, r.document_id, r.state, r.days_left
--        FROM public.equipment_document_requirements r
--        JOIN public.equipment e ON e.id = r.equipment_id
--        WHERE e.is_active AND e.status = 'active'
--      EXCEPT (both ways) the same columns of equipment_document_rows WHERE
--      needed: empty both ways;
--   2. row_key is unique (count(*) = count(DISTINCT row_key));
--   3. rows with document_type_id IS NULL = the files of equipment_documents
--      without a type on the active fleet (92 on 2026-12-22), none missing;
--   4. equipment_document_counts() with no argument = count(*) by state of the
--      view; expired and expiring were 26 and 62 on 2026-12-22 (22 + 56 typed
--      on 2026-12-23, plus the named ones);
--   5. the same equality for: p_search 'A281' / a type's word; two owners; one
--      type; ARRAY[NULL]::uuid[]; a period; an empty array (zeros);
--   6. sum(missing_count) of equipment_document_missing_by_type() = the
--      missing of (4), and an optional type is not in it;
--   7. a user without equipment.documents.view (a foreman): no row, zeros, no
--      error; anon: permission denied on the three;
--   8. EXPLAIN (ANALYZE) as the admin: one page of the view (state IN
--      ('expired', 'expiring') ORDER BY expires_on, row_key LIMIT 20) and one
--      call of each function; the requirements view appears once in each.

CREATE VIEW public.equipment_document_rows
WITH (security_invoker = true) AS
WITH units AS (
  SELECT e.id, e.code, e.type, e.ownership_status
  FROM public.equipment e
  WHERE e.is_active
    AND e.status = 'active'
    AND e.ownership_status <> 'external_supplier'
    AND (SELECT public.has_permission('equipment.documents.view'))
),
current_files AS (
  SELECT DISTINCT ON (d.equipment_id, d.document_type_id)
    d.equipment_id, d.document_type_id, d.id, d.variant, d.issued_on, d.expires_on,
    d.storage_path, d.file_name, d.mime_type, d.size_bytes, d.created_at, d.updated_at
  FROM public.equipment_documents d
  WHERE d.document_type_id IS NOT NULL
  ORDER BY d.equipment_id, d.document_type_id, d.created_at DESC, d.id DESC
),
followed AS (
  SELECT
    coalesce(r.equipment_id, c.equipment_id) AS equipment_id,
    coalesce(r.document_type_id, c.document_type_id) AS document_type_id,
    r.equipment_id IS NOT NULL AS needed,
    NULL::text AS title,
    c.id AS document_id, c.variant, c.issued_on, c.expires_on,
    c.storage_path, c.file_name, c.mime_type, c.size_bytes, c.created_at, c.updated_at
  FROM public.equipment_document_requirements r
  FULL JOIN current_files c
    ON c.equipment_id = r.equipment_id
   AND c.document_type_id = r.document_type_id
  UNION ALL
  SELECT
    d.equipment_id, NULL::uuid, false, d.title,
    d.id, d.variant, d.issued_on, d.expires_on,
    d.storage_path, d.file_name, d.mime_type, d.size_bytes, d.created_at, d.updated_at
  FROM public.equipment_documents d
  WHERE d.document_type_id IS NULL
)
SELECT
  f.equipment_id::text || ':' || coalesce(f.document_type_id, f.document_id)::text AS row_key,
  f.equipment_id,
  u.code AS equipment_code,
  u.type AS equipment_type,
  u.ownership_status,
  f.document_type_id,
  dt.key AS document_type_key,
  coalesce(dt.name, f.title) AS document_name,
  -- The registration is found by the name of its kind too, as the page
  -- shows it («استمارة», «بطاقة جمركية»).
  public.normalize_search_text(
    coalesce(dt.name, f.title, '')
    || CASE f.variant WHEN 'istimara' THEN ' استمارة' WHEN 'customs_card' THEN ' بطاقة جمركية' ELSE '' END
  ) AS document_name_search,
  coalesce(dt.position, 2147483647) AS document_position,
  coalesce(dt.expiry, 'optional') AS expiry,
  f.needed,
  f.title,
  f.document_id,
  f.variant,
  f.issued_on,
  f.expires_on,
  f.storage_path,
  f.file_name,
  f.mime_type,
  f.size_bytes,
  f.created_at AS uploaded_at,
  f.updated_at AS document_updated_at,
  CASE
    WHEN f.document_id IS NULL THEN 'missing'
    WHEN f.expires_on IS NULL THEN 'valid'
    WHEN f.expires_on < (SELECT public.saudi_today()) THEN 'expired'
    WHEN f.expires_on <= (SELECT public.saudi_today() + public.equipment_document_expiring_days()) THEN 'expiring'
    ELSE 'valid'
  END AS state,
  f.expires_on - (SELECT public.saudi_today()) AS days_left
FROM followed f
JOIN units u ON u.id = f.equipment_id
LEFT JOIN public.equipment_document_types dt ON dt.id = f.document_type_id;

COMMENT ON VIEW public.equipment_document_rows IS
  '0283: «قائمة المستندات»: one row per followed document of an active unit (never «مالك اخر»): what it needs (equipment_document_requirements, state missing without a file), the current file of a type it does not need, and every named document («مستندات اخرى», document_type_id NULL); needed tells the first kind. State and days_left as 0216. Rows only for equipment.documents.view.';

REVOKE ALL ON public.equipment_document_rows FROM PUBLIC, anon;
GRANT SELECT ON public.equipment_document_rows TO authenticated;

CREATE FUNCTION public.equipment_document_counts(
  p_search text DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_equipment_ids uuid[] DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_type_ids uuid[] DEFAULT NULL,
  p_expires_from date DEFAULT NULL,
  p_expires_to date DEFAULT NULL
)
RETURNS TABLE (
  expired_count integer,
  expiring_count integer,
  valid_count integer,
  missing_count integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    (count(*) FILTER (WHERE r.state = 'expired'))::integer,
    (count(*) FILTER (WHERE r.state = 'expiring'))::integer,
    (count(*) FILTER (WHERE r.state = 'valid'))::integer,
    (count(*) FILTER (WHERE r.state = 'missing'))::integer
  FROM public.equipment_document_rows r
  WHERE (
      p_search IS NULL
      OR r.equipment_code ILIKE '%' || p_search || '%'
      OR (p_search_text IS NOT NULL AND r.document_name_search ILIKE '%' || p_search_text || '%')
      OR r.equipment_id = ANY (p_equipment_ids)
    )
    AND (p_owners IS NULL OR r.ownership_status = ANY (p_owners))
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

COMMENT ON FUNCTION public.equipment_document_counts(text, text, uuid[], text[], uuid[], date, date) IS
  '0283: ONE row for «قائمة المستندات» and the two figures above the equipment list: the expired, expiring, valid and missing rows of equipment_document_rows under the search (p_search on the unit code, p_search_text normalised on the document name, p_equipment_ids the units found by a previous code), the owners, the types (a NULL element = «مستندات اخرى») and the expiry period (never applied to missing). Runs as the caller; zeros without equipment.documents.view.';

REVOKE ALL ON FUNCTION public.equipment_document_counts(text, text, uuid[], text[], uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_document_counts(text, text, uuid[], text[], uuid[], date, date) TO authenticated;

CREATE FUNCTION public.equipment_document_missing_by_type(
  p_search text DEFAULT NULL,
  p_search_text text DEFAULT NULL,
  p_equipment_ids uuid[] DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_type_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  document_type_id uuid,
  document_type_key text,
  document_name text,
  expiry text,
  document_position integer,
  needed_count integer,
  uploaded_count integer,
  missing_count integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    r.document_type_id,
    r.document_type_key,
    r.document_name,
    r.expiry,
    r.document_position,
    (count(*))::integer,
    (count(*) FILTER (WHERE r.state <> 'missing'))::integer,
    (count(*) FILTER (WHERE r.state = 'missing'))::integer
  FROM public.equipment_document_rows r
  WHERE r.needed
    AND (
      p_search IS NULL
      OR r.equipment_code ILIKE '%' || p_search || '%'
      OR (p_search_text IS NOT NULL AND r.document_name_search ILIKE '%' || p_search_text || '%')
      OR r.equipment_id = ANY (p_equipment_ids)
    )
    AND (p_owners IS NULL OR r.ownership_status = ANY (p_owners))
    AND (p_type_ids IS NULL OR r.document_type_id = ANY (p_type_ids))
  GROUP BY r.document_type_id, r.document_type_key, r.document_name, r.expiry, r.document_position
  HAVING count(*) FILTER (WHERE r.state = 'missing') > 0
  ORDER BY count(*) FILTER (WHERE r.state = 'missing') DESC, r.document_position, r.document_type_id
$$;

COMMENT ON FUNCTION public.equipment_document_missing_by_type(text, text, uuid[], text[], uuid[]) IS
  '0283: the tab «لا يوجد» of «قائمة المستندات»: one row per document type with at least one active unit that needs it and has no file, most missing first: the units that need it, those with a file, those without. An optional type is never needed, so never here. Same arguments as equipment_document_counts without the period. Runs as the caller.';

REVOKE ALL ON FUNCTION public.equipment_document_missing_by_type(text, text, uuid[], text[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_document_missing_by_type(text, text, uuid[], text[], uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
