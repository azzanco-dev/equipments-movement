-- 0249: supplier_dues_summary — the chip counts and the figures over
-- «استحقاقات وفواتير الموردين» in ONE read (speed only).
--
-- Owner 2026-12-15, the slow pages: «طيب الحين فواتير الموردين». After 0247
-- the page still computed the unit-months view four times for one opening:
-- the rows, the rows' exact count, supplier_dues_counts and
-- supplier_dues_stats; and the two last were planned and run as two requests
-- over the very same rows (the stats without the search, the counts with it).
--
-- This function returns ONE row holding the ten columns of
-- supplier_dues_counts followed by the sixteen of supplier_dues_stats, with
-- the same names, types and meaning, from one pass over the month's rows:
--   * the figures (the sixteen) are over the month under the four
--     multi-select filters, never the search, exactly as supplier_dues_stats;
--   * the counts (the ten) are over the same rows that also match p_search,
--     exactly as supplier_dues_counts. The search test is the one of
--     supplier_dues_units, word for word (normalize_search_text on both
--     sides, LIKE wildcards escaped, the plate digits for a digits-only
--     term), written here as a column instead of a WHERE so one pass serves
--     both.
-- The rehearsal compared its row with the two functions' rows for several
-- months, filters and searches: equal, column by column.
--
-- supplier_dues_counts and supplier_dues_stats stay as they are (the export
-- and any caller of today keep working); the page moves to this function.
--
-- LANGUAGE sql, STABLE, SECURITY INVOKER and NO SET clause on purpose (0247:
-- a sql function with a SET clause is never inlined; this one and
-- supplier_dues_units fold into one plan, and the view's unused columns are
-- not computed). Every name in the body carries its schema. The gate is the
-- view's own (purchasing.view, security_invoker) and RLS.

CREATE FUNCTION public.supplier_dues_summary(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  -- supplier_dues_counts, in its order.
  all_count integer,
  no_hours integer,
  awaiting_approval integer,
  ready integer,
  held integer,
  not_delivered integer,
  invoiced integer,
  invoiced_unpaid integer,
  invoiced_paid integer,
  invoiced_held integer,
  -- supplier_dues_stats, in its order.
  units_total integer,
  units_with_hours integer,
  waiting_units integer,
  waiting_amount numeric,
  invoiced_units integer,
  invoiced_amount numeric,
  invoiced_invoices integer,
  unpaid_units integer,
  unpaid_amount numeric,
  unpaid_invoices integer,
  paid_units integer,
  paid_amount numeric,
  paid_invoices integer,
  held_units integer,
  held_amount numeric,
  held_invoices integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH base AS MATERIALIZED (
    SELECT
      u.recorded,
      u.supplier_invoiced,
      u.due_state,
      u.not_delivered,
      u.supplier_invoice_payment_status,
      u.supplier_invoice_id,
      u.due_amount,
      -- The search of supplier_dues_units, as a column.
      (
        q.term IS NULL
        OR public.normalize_search_text(u.equipment_code) LIKE '%' || q.term || '%'
        OR public.normalize_search_text(u.equipment_plate_number) LIKE '%' || q.term || '%'
        OR (q.term ~ '^[0-9 ]+$' AND u.equipment_plate_digits LIKE '%' || replace(q.term, ' ', '') || '%')
        OR public.normalize_search_text(u.contractor_equipment_code) LIKE '%' || q.term || '%'
        OR public.normalize_search_text(u.party_name) LIKE '%' || q.term || '%'
        OR public.normalize_search_text(u.supplier_invoice_number) LIKE '%' || q.term || '%'
        OR public.normalize_search_text(u.sales_invoice_number) LIKE '%' || q.term || '%'
      ) AS hit
    FROM public.supplier_dues_units(
      p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, NULL
    ) u
    CROSS JOIN LATERAL (
      SELECT NULLIF(
        replace(replace(replace(COALESCE(public.normalize_search_text(p_search), ''), '\', '\\'), '%', '\%'), '_', '\_'),
        ''
      ) AS term
    ) q
  )
  SELECT
    -- The chip counts: the rows that match the search.
    (count(*) FILTER (WHERE b.hit AND NOT b.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE b.hit AND b.due_state = 'no_hours'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.due_state = 'awaiting_approval'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.due_state = 'ready'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.due_state = 'held'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.not_delivered))::integer,
    (count(*) FILTER (WHERE b.hit AND b.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE b.hit AND b.supplier_invoiced AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.supplier_invoiced AND b.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.supplier_invoiced AND b.supplier_invoice_payment_status = 'held'))::integer,
    -- The figures: every row of the month under the filters, not the search.
    count(*)::integer,
    (count(*) FILTER (WHERE b.recorded))::integer,
    (count(*) FILTER (WHERE b.recorded AND NOT b.supplier_invoiced))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.recorded AND NOT b.supplier_invoiced), 0),
    (count(*) FILTER (WHERE b.supplier_invoiced))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.supplier_invoiced), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'unpaid'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'paid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'paid'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'held'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'held'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.supplier_invoiced AND b.supplier_invoice_payment_status = 'held'))::integer
  FROM base b
$$;

COMMENT ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) IS
  '0249: ONE row for «استحقاقات وفواتير الموردين»: the ten chip counts of supplier_dues_counts (over the month, the four multi-select filters AND the search p_search) followed by the sixteen figures of supplier_dues_stats (over the month and the filters, never the search), same names, types and meaning, from one pass over supplier_dues_units. The page reads this instead of the two functions; they stay for other callers. No SET clause on purpose (0247): it folds into the caller''s plan. SECURITY INVOKER: the view''s gate (purchasing.view) and RLS.';

REVOKE ALL ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

NOTIFY pgrst, 'reload schema';
