-- ===========================================================================
-- 0299: «مديونيات العملاء» › «العملاء» — the client's status on its row, for
-- the filter «الحالة» (نشط / غير نشط)
-- ===========================================================================
-- Owner 2026-12-26, «فلتر باسم العميل, والحالة». The list is filtered and
-- paged in the database (receivable_client_list, 0277), so the filter needs
-- the status IN the view: 0289's stored companies.has_units_inside (the
-- badge the rows already show), as ONE new column at the END.
--
-- receivable_client_list is replaced with the same SELECT as 0277, column for
-- column and in the same order, plus
--   has_units_inside — the client's companies.has_units_inside (0289), read
--   by a scalar subquery on the grouped company_id, so the FROM, the GROUP BY
--   and every existing figure stay as they were.
-- security_invoker stays on (the caller's RLS decides the rows, as before:
-- receivables.view on the 0276 tables, and the companies read that 0277's
-- item list already joins). No other object changes; no data statement.
--
-- Apply 0289 first (the column it reads).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*), sum(remaining), sum(total), sum(paid) FROM public.receivable_client_list;
--   SELECT has_units_inside, count(*) FROM public.receivable_client_list GROUP BY 1;
--   SELECT count(*) FROM public.receivable_client_list l
--   JOIN public.companies c ON c.id = l.company_id
--   WHERE l.has_units_inside IS DISTINCT FROM c.has_units_inside;   -- 0
-- ===========================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.companies'::regclass
      AND attname = 'has_units_inside'
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION '0299: apply 0289 first';
  END IF;
END;
$$;

CREATE OR REPLACE VIEW public.receivable_client_list
WITH (security_invoker = true)
AS
SELECT
  p.company_id,
  min(p.company_name_ar) AS company_name_ar,
  min(p.company_name_en) AS company_name_en,
  count(*) FILTER (WHERE p.project_id IS NOT NULL)::integer AS projects,
  bool_or(p.project_id IS NULL) AS has_no_project,
  sum(p.invoices)::integer AS invoices,
  sum(p.total)::numeric(14, 2) AS total,
  sum(p.paid)::numeric(14, 2) AS paid,
  sum(p.remaining)::numeric(14, 2) AS remaining,
  sum(p.overdue)::numeric(14, 2) AS overdue,
  sum(p.late_items)::integer AS late_items,
  sum(p.open_items)::integer AS open_items,
  max(p.oldest_open_age) AS oldest_open_age,
  max(p.last_paid_on) AS last_paid_on,
  concat_ws(' ', min(p.company_name_ar), min(p.company_name_en),
            string_agg(concat_ws(' ', p.project_name_ar, p.project_name_en), ' ')) AS search_text,
  (SELECT c.has_units_inside FROM public.companies c WHERE c.id = p.company_id) AS has_units_inside
FROM public.receivable_project_list p
GROUP BY p.company_id;

COMMENT ON VIEW public.receivable_client_list IS
  '0277: one row per client: his projects (and whether a «بدون مشروع» line shows), invoices, total, paid, remaining, overdue, late and open items, the oldest open age, the last payment day; search_text covers his projects. 0299: has_units_inside, the client''s status «نشط» / «غير نشط» (companies.has_units_inside of 0289), for the filter «الحالة». security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_client_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_client_list TO authenticated;

DO $$
DECLARE
  v_view oid := 'public.receivable_client_list'::regclass;
  v_last text;
BEGIN
  SELECT attname INTO v_last
  FROM pg_attribute
  WHERE attrelid = v_view AND attnum > 0 AND NOT attisdropped
  ORDER BY attnum DESC
  LIMIT 1;
  IF v_last IS DISTINCT FROM 'has_units_inside' THEN
    RAISE EXCEPTION '0299: has_units_inside is not the last column of receivable_client_list';
  END IF;
  IF (SELECT count(*) FROM pg_attribute
      WHERE attrelid = v_view AND attnum > 0 AND NOT attisdropped) <> 16 THEN
    RAISE EXCEPTION '0299: receivable_client_list does not have its 16 columns';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
    WHERE oid = v_view AND 'security_invoker=true' = ANY (reloptions)
  ) THEN
    RAISE EXCEPTION '0299: receivable_client_list lost security_invoker';
  END IF;
  IF NOT has_table_privilege('authenticated', v_view, 'SELECT')
     OR has_table_privilege('anon', v_view, 'SELECT') THEN
    RAISE EXCEPTION '0299: the grants of receivable_client_list are wrong';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
