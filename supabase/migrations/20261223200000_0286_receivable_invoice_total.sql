-- 0286: «اضافة فاتورة سابقة» takes ONE amount, the invoice's total with its
-- VAT (2026-12-23, owner «الحين مبلغ الفاتورة في اضافة فاتورة سابقة ليش فيه
-- حقل قبل الضريبة وحقل الضريبة 15%؟», then «خليه حقل واحد مبلغ الفاتورة شامل
-- الضريبة»), as the invoices listed under «رصيد افتتاحي» already do.
--
-- * save_receivable_invoice gains a trailing p_total numeric DEFAULT NULL,
--   and its p_amount_before_vat / p_vat_amount become DEFAULT NULL. Either
--   form, never both (invalid_amount):
--   - p_total alone: a total > 0 (invalid_amount), stored with NO breakdown
--     (amount_before_vat and vat_amount NULL, as 0276's vat check allows).
--     Nothing is derived from it: the old invoices are not all at 15% (5%
--     before July 2020, none before 2018), so a split would be invented.
--     An edit that keeps the stored total keeps a stored breakdown as it
--     is; a new total clears it (the old split no longer adds up).
--   - the breakdown, as 0276 (invalid_amount, invalid_vat; total = both):
--     the call of the screen that is live until the new one is pushed.
-- * Everything else is 0276's, word for word: the keys, the checks and
--   tokens, the lock, the number rule, the events (their payload carries the
--   total only, so they read the same either way).
--
-- The old nine-argument function is dropped and the new one created in its
-- place, so PostgREST has ONE candidate and both calls resolve by name: the
-- live screen's (p_amount_before_vat, p_vat_amount, p_note) and the new one's
-- (p_note, p_total). Rollout: apply, then push the screen.
--
-- The readers need no change: receivable_item_list (0277) passes the two
-- columns through, NULL for such an invoice; the statement, the lists and
-- «نظرة عامة» read the total only.

DROP FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text);

CREATE FUNCTION public.save_receivable_invoice(
  p_id uuid,
  p_company_id uuid,
  p_project_id uuid,
  p_invoice_number text,
  p_issue_date date,
  p_work_month date,
  p_amount_before_vat numeric DEFAULT NULL,
  p_vat_amount numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_total numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_items%ROWTYPE;
  v_number text;
  v_before numeric(14, 2);
  v_vat numeric(14, 2);
  v_total numeric(14, 2);
  v_month date;
  v_note text;
  v_id uuid;
BEGIN
  PERFORM public.assert_receivables_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  v_number := public.sales_invoice_clean_number(p_invoice_number);
  IF p_issue_date IS NULL OR p_issue_date > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  v_month := public.receivable_work_month(p_work_month);
  IF p_total IS NOT NULL THEN
    -- One amount with its VAT, no breakdown.
    IF p_amount_before_vat IS NOT NULL OR p_vat_amount IS NOT NULL
       OR round(p_total, 2) <= 0 OR p_total > 999999999999 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
    END IF;
    v_total := round(p_total, 2);
  ELSE
    -- 0276's breakdown.
    IF p_amount_before_vat IS NULL OR p_amount_before_vat <= 0 OR p_amount_before_vat > 999999999999 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
    END IF;
    v_before := round(p_amount_before_vat, 2);
    v_vat := round(COALESCE(p_vat_amount, 0), 2);
    IF v_vat < 0 OR v_vat > v_before THEN
      RAISE EXCEPTION 'invalid_vat' USING ERRCODE = '22023';
    END IF;
    v_total := v_before + v_vat;
  END IF;
  v_note := public.receivable_clean_note(p_note);

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old
    FROM public.receivable_items r
    WHERE r.id = p_id AND r.kind = 'old' AND r.opening_balance_id IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'receivable_invoice_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- The same total keeps a stored breakdown; a new total clears it.
    IF p_total IS NOT NULL AND v_old.amount_before_vat IS NOT NULL AND v_old.total = v_total THEN
      v_before := v_old.amount_before_vat;
      v_vat := v_old.vat_amount;
    END IF;
  END IF;

  PERFORM public.receivable_assert_number_free(p_company_id, v_number, p_id);

  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO public.receivable_items (
        kind, company_id, project_id, invoice_number, issue_date,
        work_month_from, work_month_to, amount_before_vat, vat_amount, total,
        note, created_by
      ) VALUES (
        'old', p_company_id, p_project_id, v_number, p_issue_date,
        v_month, v_month, v_before, v_vat, v_total,
        v_note, auth.uid()
      )
      RETURNING id INTO v_id;

      INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
      VALUES (p_company_id, p_project_id, 'invoice_added', v_id,
              jsonb_build_object('number', v_number, 'total', v_total, 'issue_date', p_issue_date),
              auth.uid());
    ELSE
      v_id := p_id;
      UPDATE public.receivable_items
      SET company_id = p_company_id,
          project_id = p_project_id,
          invoice_number = v_number,
          issue_date = p_issue_date,
          work_month_from = v_month,
          work_month_to = v_month,
          amount_before_vat = v_before,
          vat_amount = v_vat,
          total = v_total,
          note = v_note
      WHERE id = p_id;

      INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
      VALUES (p_company_id, p_project_id, 'invoice_updated', v_id,
              jsonb_build_object('number', v_number, 'total', v_total, 'old_total', v_old.total,
                                 'old_number', v_old.invoice_number, 'issue_date', p_issue_date),
              auth.uid());
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'receivable_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'This client already has an invoice with this number.';
  END;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text, numeric) IS
  '0276, 0286: «اضافة فاتورة سابقة» (p_id NULL) or its edit: an invoice of the accounting program typed by hand — client and project (invalid_company / invalid_project), number unique per client among typed and sales invoices (invalid_invoice_number, receivable_invoice_number_taken), issue date up to the Saudi today (invalid_issue_date), optional «شهر الاعمال» (any day of the month), a note (invalid_note), and its amount in ONE of two forms (both = invalid_amount): p_total alone (0286, > 0, invalid_amount), the total with its VAT stored with no breakdown — an edit keeping the stored total keeps a stored breakdown, a new total clears it; or 0276''s p_amount_before_vat > 0 (invalid_amount) and p_vat_amount 0 .. that amount (invalid_vat; total = both). An edit of an invoice with a posted payment keeps its client and project and never goes below what is paid (receivable_item_has_payments, receivable_below_paid). Not for the invoices listed under an opening balance (receivable_invoice_not_found). Event invoice_added / invoice_updated. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
