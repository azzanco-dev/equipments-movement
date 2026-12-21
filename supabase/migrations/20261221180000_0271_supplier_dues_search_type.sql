-- 0271: «فواتير الموردين» finds a unit by its equipment type
-- (owner 2026-12-21: «اضف نوع المعدة لبحث فواتير الموردين»).
--
-- The page's search box (p_search) matched the unit code, the plate (and
-- the plate digits for a digits-only term), «ترقيم الشركة», the supplier's
-- name, the supplier invoice number and the sales invoice number. It now
-- matches the unit's type too («FORKLIFT 5 TON», «رافعة شوكية»), the same
-- way as the others: normalize_search_text on both sides (0116: case,
-- hamza / alif forms, Arabic digits, spaces), a LIKE '%term%' with the
-- wildcards of the term escaped.
--
-- The readers that take the search, and where each one's match lives:
--   A. supplier_dues_units — the list's rows, the open tab's own exact
--      count («تحديد الكل», the export's count and pages, the pager's
--      fallback) and supplier_dues_counts (0246), which calls it with
--      p_search. Re-created from its LATEST body: 0245 (C. The list)
--      verbatim, as 0247 left it (0247 only RESET its search_path, so the
--      SET clause is not written here), plus ONE line in the search.
--   B. supplier_dues_summary — the chips and the tab counts the page reads
--      (0249, re-created by 0256 section E3); it reads supplier_dues_units
--      with NULL and applies the same search itself as the column `hit`.
--      Re-created from 0256 (E3) verbatim, plus the same ONE line, so the
--      numbers above the list agree with the list.
--   supplier_dues_stats takes no search (its figures are under the month and
--   the filters only) and is not touched; supplier_dues_counts follows A.
-- No signature, return type, security mode, grant or other line changes;
-- the comments name 0271. CREATE OR REPLACE keeps the grants; they are
-- written again as the source files wrote them.
--
-- Cost: the type is a column the view supplier_dues_unit_months already
-- carries (0261 F1: the card month's / the slot's equipment_type), so no
-- join and no second scan; normalize_search_text is a one-expression
-- IMMUTABLE SQL function the planner inlines, as for the seven other
-- fields; the extra OR runs only when a term is given (q.term IS NULL short
-- circuits it on a page without a search). No index: the match is on the
-- view's rows of one month after the filters (equipment has 864 rows), and
-- equipment.type_search (0116, trigram-indexed) is not a column of the view.
--
-- Rehearsal (rolled back, the lead's): as the signed-in admin, for the
-- current month and the month before, BEFORE and AFTER the migration:
--   1. without a search: supplier_dues_units(<month>) rows (row_id list)
--      and supplier_dues_summary(<month>) identical before and after;
--   2. with a type word (one of the month's types, e.g. a word of
--      «FORKLIFT 5 TON», also typed in other case): after, the rows include
--      every unit of that type; before, only those matched by another field;
--   3. after, with that word: count(*) of supplier_dues_units with
--      p_search per tab (supplier_invoiced false / tax / cash) equals the
--      summary's all_count / invoiced / cash, and supplier_dues_counts'
--      all_count equals the summary's;
--   4. with a code or plate term: the same rows before and after.

-- ===========================================================================
-- A. The list (0245 C, as 0247 left it) + the type
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.supplier_dues_units(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS SETOF public.supplier_dues_unit_months
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT v.*
  FROM public.supplier_dues_unit_months v
  CROSS JOIN LATERAL (
    -- The search term: normalised as the stored text is compared, LIKE
    -- wildcards escaped; NULL when nothing is left.
    SELECT NULLIF(
      replace(replace(replace(COALESCE(public.normalize_search_text(p_search), ''), '\', '\\'), '%', '\%'), '_', '\_'),
      ''
    ) AS term
  ) q
  WHERE v.month = date_trunc('month', p_month::timestamp)::date
    -- The suppliers: lessors and owner classes together (either list).
    AND (
      (COALESCE(cardinality(p_lessor_ids), 0) = 0 AND COALESCE(cardinality(p_owner_classes), 0) = 0)
      OR v.lessor_id = ANY (COALESCE(p_lessor_ids, '{}'::uuid[]))
      OR v.owner_class = ANY (COALESCE(p_owner_classes, '{}'::text[]))
    )
    AND (COALESCE(cardinality(p_company_ids), 0) = 0 OR v.company_id = ANY (p_company_ids))
    AND (COALESCE(cardinality(p_project_ids), 0) = 0 OR v.project_id = ANY (p_project_ids))
    AND (
      q.term IS NULL
      OR public.normalize_search_text(v.equipment_code) LIKE '%' || q.term || '%'
      -- 0271: the unit's type (owner 2026-12-21, «اضف نوع المعدة لبحث فواتير الموردين»).
      OR public.normalize_search_text(v.equipment_type) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.equipment_plate_number) LIKE '%' || q.term || '%'
      OR (q.term ~ '^[0-9 ]+$' AND v.equipment_plate_digits LIKE '%' || replace(q.term, ' ', '') || '%')
      OR public.normalize_search_text(v.contractor_equipment_code) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.party_name) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.supplier_invoice_number) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.sales_invoice_number) LIKE '%' || q.term || '%'
    )
  ORDER BY v.equipment_code, v.row_id
$$;

COMMENT ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) IS
  '0245, 0271: the rows of supplier_dues_unit_months of the Saudi work month of p_month, under the page''s multi-select filters (owner 2026-12-14, «اختيار متعدد للشركات والموردين»; NULL or an empty array = all): the suppliers as lessor ids and owner classes together (a row matches either list), the companies, the projects; and the search p_search (normalize_search_text on both sides, LIKE wildcards escaped) over the unit code, the unit''s type (0271), the plate (and the plate digits for a digits-only term), «ترقيم الشركة», the supplier''s name, the supplier invoice number and the sales invoice number. PostgREST filters (supplier_invoiced for the tab, due_state for a chip, not_delivered for «لم يُسلّم الكرت»), order (end it with row_id), range and count=exact apply on top. Ordered by unit code then row_id. No SET clause (0247: it folds into the caller''s plan). SECURITY INVOKER: the view''s gate (purchasing.view) and RLS.';

REVOKE ALL ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;


-- ===========================================================================
-- B. The chips and the strip in one read (0256 E3) + the type
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.supplier_dues_summary(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  -- The chip counts (0249), «المفوتر» = tax invoices.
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
  -- The figures (0249), «المفوتر» = tax invoices.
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
  held_invoices integer,
  -- 0256 «نقدي»: the chip counts (with the search) ...
  cash integer,
  cash_unpaid integer,
  cash_paid integer,
  cash_held integer,
  -- ... and the figures (without it). One unit per entry: no invoice count.
  cash_units integer,
  cash_amount numeric,
  cash_unpaid_units integer,
  cash_unpaid_amount numeric,
  cash_paid_units integer,
  cash_paid_amount numeric,
  cash_held_units integer,
  cash_held_amount numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH base AS MATERIALIZED (
    SELECT
      u.recorded,
      u.supplier_invoiced,
      -- 0256: on a tax invoice / on a cash entry.
      (u.supplier_invoiced AND u.supplier_invoice_kind IS DISTINCT FROM 'cash') AS on_tax,
      (u.supplier_invoiced AND u.supplier_invoice_kind = 'cash') AS on_cash,
      u.due_state,
      u.not_delivered,
      u.supplier_invoice_payment_status,
      u.supplier_invoice_id,
      u.due_amount,
      -- The search of supplier_dues_units, as a column.
      (
        q.term IS NULL
        OR public.normalize_search_text(u.equipment_code) LIKE '%' || q.term || '%'
        -- 0271: the unit's type, as supplier_dues_units.
        OR public.normalize_search_text(u.equipment_type) LIKE '%' || q.term || '%'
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
    (count(*) FILTER (WHERE b.hit AND b.on_tax))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_tax AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_tax AND b.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_tax AND b.supplier_invoice_payment_status = 'held'))::integer,
    -- The figures: every row of the month under the filters, not the search.
    count(*)::integer,
    (count(*) FILTER (WHERE b.recorded))::integer,
    (count(*) FILTER (WHERE b.recorded AND NOT b.supplier_invoiced))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.recorded AND NOT b.supplier_invoiced), 0),
    (count(*) FILTER (WHERE b.on_tax))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_tax), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.on_tax))::integer,
    (count(*) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'unpaid'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'paid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'paid'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'held'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'held'), 0),
    (count(DISTINCT b.supplier_invoice_id) FILTER (WHERE b.on_tax AND b.supplier_invoice_payment_status = 'held'))::integer,
    -- 0256 «نقدي»: the chip counts, with the search.
    (count(*) FILTER (WHERE b.hit AND b.on_cash))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_cash AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_cash AND b.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE b.hit AND b.on_cash AND b.supplier_invoice_payment_status = 'held'))::integer,
    -- The figures, without it (the frozen line amounts; no VAT on cash).
    (count(*) FILTER (WHERE b.on_cash))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_cash), 0),
    (count(*) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'unpaid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'unpaid'), 0),
    (count(*) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'paid'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'paid'), 0),
    (count(*) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'held'))::integer,
    COALESCE(sum(b.due_amount) FILTER (WHERE b.on_cash AND b.supplier_invoice_payment_status = 'held'), 0)
  FROM base b
$$;

COMMENT ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) IS
  '0249, 0256, 0271: ONE row for «استحقاقات وفواتير الموردين»: the ten chip counts (over the month, the four multi-select filters AND the search p_search, the same match as supplier_dues_units: since 0271 it covers the unit''s type too) and the sixteen figures (over the month and the filters, never the search) of 0249, where since 0256 «المفوتر» (invoiced, invoiced_unpaid / _paid / _held; invoiced_ / unpaid_ / paid_ / held_ figures) counts the TAX invoices only; then «نقدي» (0256): the counts cash, cash_unpaid, cash_paid, cash_held (with the search) and the figures cash_units, cash_amount and the units and amount of each payment state (without it; amounts are the frozen line amounts, no VAT). One pass over supplier_dues_units. No SET clause on purpose (0247). SECURITY INVOKER: the view''s gate (purchasing.view) and RLS.';

REVOKE ALL ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

NOTIFY pgrst, 'reload schema';
