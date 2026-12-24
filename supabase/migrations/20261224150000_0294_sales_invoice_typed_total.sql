-- ===========================================================================
-- 0294: «مبلغ الفاتورة شامل الضريبة» typed on a sales invoice
-- ===========================================================================
-- Owner 2026-12-24, his final word on the due: «خلاص خليه يحسب نفس ماهو, بس
-- اضف في فواتير المبيعات انه يدخل مبلغ الفاتورة يدويا». Sales invoice 15245
-- reads 879,911.43 in the program and 879,915.65 on the accounting system's
-- paper (that system rounds the hourly rate first); 15235 reads 1,320,710.27
-- here and 1,320,710.25 on paper (the accountant deducted 8.11 by hand). No
-- formula gives the paper, so the calculation stays EXACTLY as it is
-- (card_month_due, the views, the frozen lines are not touched) and the
-- user types the paper's total on the invoice.
--
-- A. sales_invoices.typed_total numeric(14, 2) NULL (> 0): the total WITH
--    its VAT as the paper reads it. NULL = today's calculated total; no row
--    changes here (no backfill), so the 54 existing invoices read the same
--    until someone types an amount on one. Its change is an UPDATE of the
--    invoice, so sales_invoices_updated_at (0236) moves updated_at.
-- B. sales_invoice_refresh_totals (whole, from 0236): without a typed total
--    as before (subtotal = the sum of the lines, VAT = round(subtotal × rate
--    / 100, 2), total = both). With one: total = the typed amount, subtotal
--    = round(typed × 100 / (100 + rate), 2), vat_amount = total − subtotal,
--    so the two always add up to the typed total (1,320,710.25 → 1,148,443.70
--    + 172,266.55, where 15% of the subtotal would be 172,266.56). A change of
--    the lines never overwrites a typed total.
-- C. receivable_sync_sales_invoice (whole, from 0276): one item per project
--    as before. When the invoice's subtotal is the sum of its lines (no typed
--    total) every figure is 0276's to the halala. With a typed total each
--    project gets the invoice subtotal in proportion to its lines (rounded;
--    the halalas left go to the largest share, as 0276 does with the VAT),
--    its VAT at the rate (the halalas left of the invoice's vat_amount on the
--    largest share), so the items add up to the typed total. A paid item
--    brought below what is paid or credited is still refused by
--    receivable_items_guard (receivable_below_paid); raising one is free.
-- D. create_sales_invoice gains a trailing p_typed_total numeric DEFAULT
--    NULL; update_sales_invoice gains p_typed_total numeric DEFAULT NULL and
--    p_set_typed_total boolean DEFAULT false (false = keep the stored typed
--    total, so the call of the screen that is live until the new one is
--    pushed — number and date only — never clears one). The old signatures
--    are dropped and the new ones created in their place, so PostgREST has
--    ONE candidate each and both calls resolve by name. Everything else is
--    0236's word for word: the key (sales.manage), the checks, the tokens,
--    the locks. New token: invalid_invoice_total (22023): > 0, two decimals
--    at most, below 10^12. No refusal for a difference from the calculated
--    total, however large (the screen shows the difference).
-- E. sales_invoice_list (0236) gains, at the end: typed_total,
--    calculated_subtotal (the sum of the lines), calculated_vat,
--    calculated_total and total_difference (typed − calculated, NULL
--    without a typed total). Every earlier column is 0236's.
--
-- Readers that follow without a change: sales_invoice_summary() sums the
-- stored subtotal; the list's export reads subtotal / vat_amount / total;
-- the receivables lists, «نظرة عامة», the statements (0277, 0290, 0293)
-- read receivable_items. The frozen lines, card_month_due and every view of
-- the hours are untouched.
--
-- Rollout: apply, then push the screens. Until then the screens hide the
-- field (they read typed_total and fall back without it).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*), sum(total) FROM public.sales_invoices;       -- same after
--   SELECT count(*), sum(total) FROM public.receivable_items WHERE kind = 'sales';
--   SELECT max(updated_at) FROM public.sales_invoices;            -- same after
-- ===========================================================================

-- ===========================================================================
-- A. The column
-- ===========================================================================
ALTER TABLE public.sales_invoices
  ADD COLUMN typed_total numeric(14, 2)
    CONSTRAINT sales_invoices_typed_total_check CHECK (typed_total IS NULL OR typed_total > 0);

COMMENT ON COLUMN public.sales_invoices.typed_total IS
  '0294: «مبلغ الفاتورة شامل الضريبة» typed from the paper invoice (> 0), or NULL for the total calculated from the lines. When set it IS the invoice''s total: subtotal = round(typed × 100 / (100 + vat_rate), 2), vat_amount = the rest (sales_invoice_refresh_totals).';

COMMENT ON TABLE public.sales_invoices IS
  '0236, 0294: «فاتورة المبيعات» — a client invoice issued outside the program: its number (unique, case and spaces ignored), date, company, the frozen totals (without typed_total: subtotal = the sum of its lines, vat_amount = round(subtotal × vat_rate / 100, 2); with typed_total, 0294: total = typed_total, subtotal = round(typed × 100 / (100 + vat_rate), 2), vat_amount = the rest) and an optional file in the private bucket sales-invoices. Read by sales.view or purchasing.view; written only by the sales invoice functions (sales.manage).';

-- ===========================================================================
-- B. The totals
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.sales_invoice_refresh_totals(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_subtotal numeric(14, 2);
BEGIN
  SELECT COALESCE(sum(l.amount), 0) INTO v_subtotal
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;

  UPDATE public.sales_invoices i
  SET subtotal = CASE
        WHEN i.typed_total IS NULL THEN v_subtotal
        ELSE round(i.typed_total * 100 / (100 + i.vat_rate), 2)
      END,
      vat_amount = CASE
        WHEN i.typed_total IS NULL THEN round(v_subtotal * i.vat_rate / 100, 2)
        ELSE i.typed_total - round(i.typed_total * 100 / (100 + i.vat_rate), 2)
      END,
      total = CASE
        WHEN i.typed_total IS NULL THEN v_subtotal + round(v_subtotal * i.vat_rate / 100, 2)
        ELSE i.typed_total
      END
  WHERE i.id = p_invoice_id;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_refresh_totals(uuid) IS
  '0236, 0294: internal — recomputes a sales invoice''s subtotal, vat_amount and total: from its lines (the sum, round(sum × rate / 100, 2), both) or, with a typed_total, total = typed_total, subtotal = round(typed × 100 / (100 + rate), 2), vat_amount = the rest; a change of the lines never overwrites a typed total. The update moves the invoice''s updated_at. Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_refresh_totals(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. The receivable items of a sales invoice
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.receivable_sync_sales_invoice(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.sales_invoices%ROWTYPE;
  v_row record;
  v_lines_sum numeric(14, 2);
  v_sub_sum numeric(14, 2);
  v_vat_sum numeric(14, 2);
  v_sub numeric(14, 2);
  v_vat numeric(14, 2);
BEGIN
  SELECT * INTO v_inv FROM public.sales_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(sum(l.amount), 0) INTO v_lines_sum
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;

  -- Each project's share before VAT: its lines' sum, or with a typed total
  -- the invoice subtotal in proportion to it; then its VAT at the rate.
  SELECT COALESCE(sum(x.sub), 0), COALESCE(sum(round(x.sub * v_inv.vat_rate / 100, 2)), 0)
  INTO v_sub_sum, v_vat_sum
  FROM (
    SELECT CASE
             WHEN v_inv.subtotal = v_lines_sum OR v_lines_sum <= 0 THEN sum(l.amount)
             ELSE round(sum(l.amount) * v_inv.subtotal / v_lines_sum, 2)
           END AS sub
    FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id
    GROUP BY l.project_id
    HAVING sum(l.amount) > 0
  ) x;

  -- Projects no longer on the invoice (the guard refuses a paid one).
  DELETE FROM public.receivable_items r
  WHERE r.kind = 'sales'
    AND r.sales_invoice_id = p_invoice_id
    AND NOT EXISTS (
      SELECT 1 FROM public.sales_invoice_lines l
      WHERE l.invoice_id = p_invoice_id AND l.project_id = r.project_id
      GROUP BY l.project_id
      HAVING sum(l.amount) > 0
    );

  FOR v_row IN
    SELECT l.project_id,
           CASE
             WHEN v_inv.subtotal = v_lines_sum OR v_lines_sum <= 0 THEN sum(l.amount)::numeric(14, 2)
             ELSE round(sum(l.amount) * v_inv.subtotal / v_lines_sum, 2)
           END AS subtotal,
           min(l.month) AS month_from,
           max(l.month) AS month_to,
           row_number() OVER (ORDER BY sum(l.amount) DESC, l.project_id) AS rn
    FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id
    GROUP BY l.project_id
    HAVING sum(l.amount) > 0
    ORDER BY l.project_id
  LOOP
    v_sub := v_row.subtotal + CASE WHEN v_row.rn = 1 THEN v_inv.subtotal - v_sub_sum ELSE 0 END;
    v_vat := round(v_row.subtotal * v_inv.vat_rate / 100, 2)
             + CASE WHEN v_row.rn = 1 THEN v_inv.vat_amount - v_vat_sum ELSE 0 END;
    UPDATE public.receivable_items r
    SET invoice_number = v_inv.invoice_number,
        issue_date = v_inv.invoice_date,
        work_month_from = v_row.month_from,
        work_month_to = v_row.month_to,
        amount_before_vat = v_sub,
        vat_amount = v_vat,
        total = v_sub + v_vat
    WHERE r.kind = 'sales'
      AND r.sales_invoice_id = p_invoice_id
      AND r.project_id = v_row.project_id
      AND (r.invoice_number IS DISTINCT FROM v_inv.invoice_number
           OR r.issue_date IS DISTINCT FROM v_inv.invoice_date
           OR r.work_month_from IS DISTINCT FROM v_row.month_from
           OR r.work_month_to IS DISTINCT FROM v_row.month_to
           OR r.amount_before_vat IS DISTINCT FROM v_sub
           OR r.vat_amount IS DISTINCT FROM v_vat);
    IF NOT EXISTS (
      SELECT 1 FROM public.receivable_items r
      WHERE r.kind = 'sales' AND r.sales_invoice_id = p_invoice_id AND r.project_id = v_row.project_id
    ) THEN
      INSERT INTO public.receivable_items (
        kind, company_id, project_id, sales_invoice_id, invoice_number, issue_date,
        work_month_from, work_month_to, amount_before_vat, vat_amount, total,
        created_by, created_at
      ) VALUES (
        'sales', v_inv.company_id, v_row.project_id, p_invoice_id, v_inv.invoice_number, v_inv.invoice_date,
        v_row.month_from, v_row.month_to, v_sub, v_vat, v_sub + v_vat,
        v_inv.created_by, v_inv.created_at
      );
    END IF;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.receivable_sync_sales_invoice(uuid) IS
  '0276, 0294: internal — rebuilds the receivable items of kind sales of one «فاتورة المبيعات»: one per project of its lines, number and date from the header, the first and last month; removes a project no longer on it. Before VAT: the project''s lines'' sum or, with a typed total (0294), the invoice subtotal in proportion to it; VAT at the invoice rate; the halalas left of the invoice''s subtotal and VAT go to the largest share, so the items add up to the invoice total. A paid item that would shrink below its payments or vanish is refused by receivable_items_guard. Not callable by clients.';

REVOKE ALL ON FUNCTION public.receivable_sync_sales_invoice(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- D. The writers
-- ===========================================================================

-- D1. The typed total's own rule (internal): NULL stays NULL.
CREATE FUNCTION public.sales_invoice_clean_total(p_total numeric)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_total IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_total <= 0 OR p_total >= 1000000000000 OR p_total <> round(p_total, 2) THEN
    RAISE EXCEPTION 'invalid_invoice_total'
      USING ERRCODE = '22023',
            HINT = 'The invoice total with VAT is above zero with two decimals at most.';
  END IF;
  RETURN p_total;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_clean_total(numeric) IS
  '0294: internal — the typed total of a sales invoice: NULL, or > 0, below 10^12, two decimals at most (invalid_invoice_total). Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_clean_total(numeric) FROM PUBLIC, anon, authenticated;

-- D2. create_sales_invoice: 0236's, with p_typed_total.
DROP FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb);

CREATE FUNCTION public.create_sales_invoice(
  p_company_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_month_ids uuid[],
  p_holds jsonb DEFAULT '[]'::jsonb,
  p_typed_total numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_typed numeric(14, 2);
  v_id uuid;
  v_hold jsonb;
  v_card_id uuid;
  v_month date;
  v_reason_id uuid;
  v_company uuid;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  v_number := public.sales_invoice_clean_number(p_invoice_number);
  IF p_invoice_date IS NULL THEN
    RAISE EXCEPTION 'invalid_invoice_date' USING ERRCODE = '22023';
  END IF;
  v_typed := public.sales_invoice_clean_total(p_typed_total);
  IF p_holds IS NULL OR jsonb_typeof(p_holds) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'p_holds is an array of {card_id, month, reason_id, note}.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sales_invoices i WHERE upper(btrim(i.invoice_number)) = upper(v_number)
  ) THEN
    RAISE EXCEPTION 'sales_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice carries this number.';
  END IF;

  BEGIN
    INSERT INTO public.sales_invoices (company_id, invoice_number, invoice_date, typed_total, created_by)
    VALUES (p_company_id, v_number, p_invoice_date, v_typed, auth.uid())
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'sales_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice carries this number.';
  END;

  PERFORM 1 FROM public.sales_invoices i WHERE i.id = v_id FOR UPDATE;
  PERFORM public.sales_invoice_attach_months(v_id, p_month_ids);

  -- The units left out of this invoice, each with its reason: held through
  -- hold_card_month (sales.approve; its own month and note rules).
  FOR v_hold IN SELECT h FROM jsonb_array_elements(p_holds) AS h LOOP
    IF jsonb_typeof(v_hold) <> 'object' THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_hold ->> 'card_id')::uuid;
      v_month := date_trunc('month', (v_hold ->> 'month')::date::timestamp)::date;
      v_reason_id := (v_hold ->> 'reason_id')::uuid;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;
    IF v_card_id IS NULL OR v_month IS NULL THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    SELECT c.company_id INTO v_company FROM public.equipment_cards c WHERE c.id = v_card_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
    END IF;
    IF v_company IS DISTINCT FROM p_company_id THEN
      RAISE EXCEPTION 'sales_invoice_company_mismatch' USING ERRCODE = '55000';
    END IF;
    PERFORM public.hold_card_month(v_card_id, v_month, v_reason_id, v_hold ->> 'note');
  END LOOP;

  PERFORM public.sales_invoice_refresh_totals(v_id);
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb, numeric) IS
  '0236, 0294: «فاتورة جديدة» — records a sales invoice issued outside the program: the company (invalid_company), the number (trimmed, 1 to 50: invalid_invoice_number; unique whatever the case: sales_invoice_number_taken 23505), the date (invalid_invoice_date), the optional typed total with VAT (0294; NULL = calculated from the lines; invalid_invoice_total), the month records it covers (sales_invoice_attach_months: same company, ready, priced, not on another invoice; a held one loses its hold) and p_holds, the units left out [{card_id, month, reason_id, note}] held through hold_card_month (sales.approve). One transaction: a refused item refuses the invoice. Needs sales.manage. Returns the invoice id.';

REVOKE ALL ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb, numeric) TO authenticated;

-- D3. update_sales_invoice: the number, the date and (0294) the typed total.
DROP FUNCTION public.update_sales_invoice(uuid, text, date);

CREATE FUNCTION public.update_sales_invoice(
  p_invoice_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_typed_total numeric DEFAULT NULL,
  p_set_typed_total boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.sales_invoices%ROWTYPE;
  v_number text;
  v_typed numeric(14, 2);
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_old FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_number := public.sales_invoice_clean_number(p_invoice_number);
  IF p_invoice_date IS NULL THEN
    RAISE EXCEPTION 'invalid_invoice_date' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_set_typed_total, false) THEN
    v_typed := public.sales_invoice_clean_total(p_typed_total);
  ELSE
    v_typed := v_old.typed_total;
  END IF;
  IF v_number = v_old.invoice_number
     AND p_invoice_date = v_old.invoice_date
     AND v_typed IS NOT DISTINCT FROM v_old.typed_total THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sales_invoices i
    WHERE upper(btrim(i.invoice_number)) = upper(v_number) AND i.id <> p_invoice_id
  ) THEN
    RAISE EXCEPTION 'sales_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice carries this number.';
  END IF;

  BEGIN
    UPDATE public.sales_invoices
    SET invoice_number = v_number, invoice_date = p_invoice_date, typed_total = v_typed
    WHERE id = p_invoice_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'sales_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice carries this number.';
  END;

  -- A new typed total (or its removal) moves the totals and, through the
  -- trigger of 0276, the receivable items (receivable_below_paid when a paid
  -- item would go below what is paid or credited).
  IF v_typed IS DISTINCT FROM v_old.typed_total THEN
    PERFORM public.sales_invoice_refresh_totals(p_invoice_id);
  END IF;
END;
$$;

COMMENT ON FUNCTION public.update_sales_invoice(uuid, text, date, numeric, boolean) IS
  '0236, 0294: changes a sales invoice''s number (invalid_invoice_number; sales_invoice_number_taken), date (invalid_invoice_date) and, when p_set_typed_total, its typed total with VAT (0294; NULL = back to the total calculated from the lines; invalid_invoice_total), which recomputes the totals and the receivable items (receivable_below_paid when a paid item would go below what is paid or credited). p_set_typed_total false keeps the stored typed total. sales_invoice_not_found. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_sales_invoice(uuid, text, date, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_sales_invoice(uuid, text, date, numeric, boolean) TO authenticated;

-- ===========================================================================
-- E. The list: 0236's columns, then the typed and the calculated totals
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_invoice_list
WITH (security_invoker = true)
AS
SELECT
  i.id,
  i.invoice_number,
  i.invoice_date,
  i.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  i.vat_rate,
  i.subtotal,
  i.vat_amount,
  i.total,
  i.file_path,
  i.file_name,
  i.file_size,
  i.file_type,
  COALESCE(s.units, 0) AS units,
  COALESCE(s.projects, 0) AS projects,
  -- The project when the invoice covers one, else NULL («3 مشاريع»).
  CASE WHEN s.projects = 1 THEN s.project_id END AS project_id,
  CASE WHEN s.projects = 1 THEN pr.name_ar END AS project_name_ar,
  CASE WHEN s.projects = 1 THEN pr.name_en END AS project_name_en,
  s.month_from,
  s.month_to,
  COALESCE(s.months, 0) AS months,
  -- For the list's project and month filters (contains).
  COALESCE(s.project_ids, '{}'::uuid[]) AS project_ids,
  COALESCE(s.month_list, '{}'::date[]) AS month_list,
  i.created_by,
  pn.full_name AS created_by_name,
  i.created_at,
  i.updated_at,
  -- 0294: the typed total, and what the lines calculate beside it.
  i.typed_total,
  COALESCE(s.lines_subtotal, 0)::numeric(14, 2) AS calculated_subtotal,
  round(COALESCE(s.lines_subtotal, 0) * i.vat_rate / 100, 2) AS calculated_vat,
  (COALESCE(s.lines_subtotal, 0) + round(COALESCE(s.lines_subtotal, 0) * i.vat_rate / 100, 2))::numeric(14, 2)
    AS calculated_total,
  CASE
    WHEN i.typed_total IS NOT NULL
      THEN i.typed_total - (COALESCE(s.lines_subtotal, 0) + round(COALESCE(s.lines_subtotal, 0) * i.vat_rate / 100, 2))
  END AS total_difference
FROM public.sales_invoices i
LEFT JOIN public.companies co ON co.id = i.company_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS units,
    count(DISTINCT l.project_id)::integer AS projects,
    min(l.project_id::text)::uuid AS project_id,
    min(l.month) AS month_from,
    max(l.month) AS month_to,
    count(DISTINCT l.month)::integer AS months,
    array_agg(DISTINCT l.project_id) AS project_ids,
    array_agg(DISTINCT l.month) AS month_list,
    sum(l.amount) AS lines_subtotal
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = i.id
) s ON true
LEFT JOIN public.projects pr ON pr.id = s.project_id
LEFT JOIN public.profile_names pn ON pn.id = i.created_by;

COMMENT ON VIEW public.sales_invoice_list IS
  '0236, 0294: one row per sales invoice for the list «فواتير المبيعات»: the header, the company''s names, the frozen totals (the typed total''s when one is set), the file, the number of units, projects (the project''s names when one) and months (first and last), the creator''s name, created_at / updated_at; then (0294) typed_total, the totals the lines calculate (calculated_subtotal, calculated_vat, calculated_total) and total_difference = typed − calculated (NULL without a typed total). security_invoker: the tables'' RLS applies (sales.view or purchasing.view).';

REVOKE ALL ON public.sales_invoice_list FROM PUBLIC, anon;
GRANT SELECT ON public.sales_invoice_list TO authenticated;

NOTIFY pgrst, 'reload schema';
