-- ===========================================================================
-- 0236: «فواتير المبيعات» — the client invoices of the rental cycle
-- ===========================================================================
-- Owner decisions (2026-12-03 approval of the Figma section «3 · فواتير
-- العملاء» `406:11718`; 2026-12-09 in the invoices conversation: «فاتورة
-- العميل غيرها الى فاتورة المبيعات في جميع الاماكن», two ways to issue one
-- — its own page and «اصدار فاتورة» on «ساعات التشغيل» for one unit or the
-- selected units —, and «بدال كلمة جاهزة للفوترة, يصير بدالها رقم الفاتورة
-- وقابل انه يضغط عليها ويروح الفاتورة»):
--   - The invoice is issued OUTSIDE the program. We record its number
--     (typed), its date, an optional file and the unit-months it covers.
--   - One company (the client) per invoice; it may cover several projects
--     and several months.
--   - Only a month record «جاهز للفوترة» (status ready) is invoiced. Its
--     amount is COMPUTED, never typed, and FROZEN in the invoice line at the
--     moment it is added (the Figma database note «تتثبت في الفاتورة»): a
--     later change of a price, a percentage, an additional amount or the
--     month's standard hours does not move an invoice.
--   - VAT 15% on top of the total before VAT.
--   - A unit left out while the invoice is made needs a reason
--     (billing_hold_reasons, «اخرى» with a note) and stays «موقوف عن
--     الفوترة» for a later invoice; a held ready month put on an invoice
--     loses its hold.
--   - Deleting an invoice, or taking a month off it, returns the month to
--     «جاهز للفوترة».
--
-- A. Tables: sales_invoices (the header and its frozen totals) and
--    sales_invoice_lines (one per month record, UNIQUE card_month_id: a
--    month is on one invoice at most; the snapshot of the figures, the
--    price, the unit, the standard hours, the additional way and the
--    amounts). Read by sales.view OR purchasing.view (as the month records,
--    0172); no client write: the functions below are the only writers.
--    Lines are never updated (added or removed only), so they keep
--    created_at; every writer recomputes the header totals, which moves the
--    header's updated_at.
-- B. The card events gain month_invoiced / month_uninvoiced.
-- C. The writers (sales.manage; a hold or a release inside them also needs
--    sales.approve, as hold_card_month / release_card_month_hold, which they
--    call): create_sales_invoice, update_sales_invoice,
--    add_sales_invoice_months, remove_sales_invoice_months,
--    delete_sales_invoice, set_sales_invoice_file; internal helpers
--    sales_invoice_attach_months and sales_invoice_refresh_totals.
-- D. The list view sales_invoice_list (security_invoker) and the figures
--    over it, sales_invoice_summary() (security invoker).
-- E. The private bucket sales-invoices (5 MB, PDF / JPEG / PNG / WEBP), path
--    <invoice id>/<file>, and its storage policies.
--
-- The month status 'invoiced' exists since 0225 and is set here for the
-- first time: the hours writers already refuse an invoiced month
-- (card_month_invoiced_locked), set_project_month_standard_hours skips it,
-- and the views show display_status 'invoiced'.
--
-- Reads 0235's sales_card_months columns (client_due_basic,
-- client_due_additional, client_due_total, additional_pct_missing,
-- client_additional_mode, client_additional_amount, effective_client_price
-- …) inside plpgsql: apply 0235 FIRST. Recreates no view or function of
-- 0235.
--
-- Stable tokens: sales_manage_required, sales_approve_required (42501);
-- invalid_company, invalid_invoice_number, invalid_invoice_date,
-- invalid_items, invalid_file (22023); sales_invoice_number_taken (23505);
-- sales_invoice_not_found, card_month_not_found (P0002);
-- sales_invoice_company_mismatch, card_month_already_invoiced,
-- card_month_not_ready, card_month_unpriced, additional_shift_pct_missing,
-- card_month_not_on_invoice, sales_invoice_empty (55000); and those of
-- hold_card_month / release_card_month_hold (invalid_hold_reason,
-- hold_note_required, invalid_note, card_month_invoiced_locked …).
--
-- No data statement: no row of an existing table changes, no updated_at
-- moves.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT status, count(*) FROM public.equipment_card_months GROUP BY 1;
--   SELECT count(*) FROM public.sales_invoices;           -- 0
--   SELECT id, public FROM storage.buckets WHERE id = 'sales-invoices';
-- ===========================================================================

-- ===========================================================================
-- A. Tables
-- ===========================================================================
CREATE TABLE public.sales_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  -- The number the invoice carries in the system that issued it.
  invoice_number text NOT NULL
    CONSTRAINT sales_invoices_number_check
      CHECK (invoice_number = btrim(invoice_number) AND char_length(invoice_number) BETWEEN 1 AND 50),
  invoice_date date NOT NULL,
  vat_rate numeric(5, 2) NOT NULL DEFAULT 15
    CONSTRAINT sales_invoices_vat_rate_check CHECK (vat_rate >= 0 AND vat_rate <= 100),
  -- The frozen totals: the sum of the lines' amounts, the VAT on it, both.
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  vat_amount numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL DEFAULT 0,
  -- The optional file in the bucket sales-invoices.
  file_path text
    CONSTRAINT sales_invoices_file_path_key UNIQUE,
  file_name text
    CONSTRAINT sales_invoices_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT sales_invoices_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 5242880),
  file_type text
    CONSTRAINT sales_invoices_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT sales_invoices_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One number once, whatever the case and the spaces.
CREATE UNIQUE INDEX sales_invoices_number_unique
  ON public.sales_invoices (upper(btrim(invoice_number)));
CREATE INDEX sales_invoices_company_date_idx
  ON public.sales_invoices (company_id, invoice_date DESC);
CREATE INDEX sales_invoices_date_idx
  ON public.sales_invoices (invoice_date DESC, created_at DESC);

CREATE TRIGGER sales_invoices_updated_at
  BEFORE UPDATE ON public.sales_invoices
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.sales_invoices IS
  '0236: «فاتورة المبيعات» — a client invoice issued outside the program: its number (unique, case and spaces ignored), date, company, the frozen totals (subtotal = the sum of its lines, vat_amount = round(subtotal × vat_rate / 100, 2), total) and an optional file in the private bucket sales-invoices. Read by sales.view or purchasing.view; written only by the sales invoice functions (sales.manage).';

CREATE TABLE public.sales_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  -- The month record; a month is on one invoice at most.
  card_month_id uuid NOT NULL REFERENCES public.equipment_card_months(id) ON DELETE RESTRICT
    CONSTRAINT sales_invoice_lines_card_month_key UNIQUE,
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE RESTRICT,
  month date NOT NULL,
  -- The snapshot at the moment the month was put on the invoice.
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE RESTRICT,
  equipment_code text,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  client_po_id uuid REFERENCES public.client_pos(id) ON DELETE SET NULL,
  rate_unit text,
  price numeric(12, 2) NOT NULL,
  price_source text,
  standard_hours integer,
  hours numeric(8, 2),
  days numeric(5, 2),
  additional_hours numeric(8, 2),
  additional_days numeric(5, 2),
  additional_mode text,
  additional_pct numeric(6, 2),
  additional_amount numeric(12, 2),
  amount_basic numeric(14, 2) NOT NULL,
  amount_additional numeric(14, 2) NOT NULL DEFAULT 0,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT sales_invoice_lines_amount_check CHECK (amount = amount_basic + amount_additional),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sales_invoice_lines_invoice_idx
  ON public.sales_invoice_lines (invoice_id);
CREATE INDEX sales_invoice_lines_card_month_idx
  ON public.sales_invoice_lines (equipment_card_id, month);

COMMENT ON TABLE public.sales_invoice_lines IS
  '0236: one unit-month of a «فاتورة المبيعات» (card_month_id unique: a month record is on one invoice at most) with the FROZEN snapshot of sales_card_months at the moment it was added: the figures (hours / days and the additional ones), the effective client price, its unit and source, the effective standard hours, the contract''s additional way (pct / amount) with its figure, amount_basic (client_due_basic), amount_additional (client_due_additional or 0) and amount. Never updated: added and removed by the sales invoice functions only. Read by sales.view or purchasing.view.';

ALTER TABLE public.sales_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_invoice_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_sales_invoices ON public.sales_invoices
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

CREATE POLICY select_sales_invoice_lines ON public.sales_invoice_lines
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.sales_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.sales_invoice_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sales_invoices TO authenticated;
GRANT SELECT ON public.sales_invoice_lines TO authenticated;

-- ===========================================================================
-- B. The card events gain the invoice
-- ===========================================================================
ALTER TABLE public.equipment_card_events
  DROP CONSTRAINT equipment_card_events_type_check;
ALTER TABLE public.equipment_card_events
  ADD CONSTRAINT equipment_card_events_type_check CHECK (
    event_type IN (
      'month_recorded', 'month_updated', 'month_deleted',
      'client_price_changed', 'pricing_approved', 'pricing_returned',
      'card_ended', 'card_reopened',
      'month_submitted', 'month_approved', 'month_returned',
      'month_held', 'month_released', 'standard_hours_changed',
      'month_invoiced', 'month_uninvoiced'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}) and, since 0236, the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

-- ===========================================================================
-- C. The writers
-- ===========================================================================

-- C1. The totals of one invoice, from its lines (internal).
CREATE FUNCTION public.sales_invoice_refresh_totals(p_invoice_id uuid)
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
  SET subtotal = v_subtotal,
      vat_amount = round(v_subtotal * i.vat_rate / 100, 2),
      total = v_subtotal + round(v_subtotal * i.vat_rate / 100, 2)
  WHERE i.id = p_invoice_id;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_refresh_totals(uuid) IS
  '0236: internal — recomputes a sales invoice''s subtotal (the sum of its lines), vat_amount and total; the update moves the invoice''s updated_at. Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_refresh_totals(uuid) FROM PUBLIC, anon, authenticated;

-- C2. Put month records on an invoice (internal). The caller has checked
-- sales.manage and locked the invoice row.
CREATE FUNCTION public.sales_invoice_attach_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.sales_invoices%ROWTYPE;
  v_month public.equipment_card_months%ROWTYPE;
  v_card public.equipment_cards%ROWTYPE;
  v_row record;
  v_found integer;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_invoice FROM public.sales_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of distinct month record ids is required.';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The cards first (in id order, as the hours writers lock a card before
  -- its month), then the month records.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  FOR v_month IN
    SELECT m.*
    FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.equipment_card_id, m.month
    FOR UPDATE
  LOOP
    SELECT * INTO v_card FROM public.equipment_cards c WHERE c.id = v_month.equipment_card_id;
    IF v_card.company_id IS DISTINCT FROM v_invoice.company_id THEN
      RAISE EXCEPTION 'sales_invoice_company_mismatch'
        USING ERRCODE = '55000',
              HINT = 'Every unit of an invoice belongs to the invoice''s company.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.sales_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_already_invoiced'
        USING ERRCODE = '55000',
              HINT = 'This month is already on an invoice.';
    END IF;
    IF v_month.status <> 'ready' THEN
      RAISE EXCEPTION 'card_month_not_ready'
        USING ERRCODE = '55000',
              HINT = 'Only a month ready for invoicing can be invoiced.';
    END IF;

    -- A held ready month put on an invoice loses its hold (sales.approve).
    IF EXISTS (
      SELECT 1 FROM public.equipment_card_month_holds h
      WHERE h.equipment_card_id = v_month.equipment_card_id AND h.month = v_month.month
    ) THEN
      PERFORM public.release_card_month_hold(v_month.equipment_card_id, v_month.month);
    END IF;

    -- The figures and the amounts as the hours page shows them now.
    SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
    IF v_row.client_due_basic IS NULL THEN
      RAISE EXCEPTION 'card_month_unpriced'
        USING ERRCODE = '55000',
              HINT = 'The unit has no client rent for this month.';
    END IF;
    IF v_row.additional_pct_missing THEN
      RAISE EXCEPTION 'additional_shift_pct_missing'
        USING ERRCODE = '55000',
              HINT = 'The additional work of this month has no rent of the additional shift.';
    END IF;

    INSERT INTO public.sales_invoice_lines (
      invoice_id, card_month_id, equipment_card_id, month,
      equipment_id, equipment_code, company_id, project_id, client_po_id,
      rate_unit, price, price_source, standard_hours,
      hours, days, additional_hours, additional_days,
      additional_mode, additional_pct, additional_amount,
      amount_basic, amount_additional, amount, created_by
    )
    VALUES (
      p_invoice_id, v_month.id, v_month.equipment_card_id, v_month.month,
      v_row.equipment_id, v_row.equipment_code, v_row.company_id, v_row.project_id, v_row.client_po_id,
      v_row.effective_client_price_unit, v_row.effective_client_price, v_row.client_price_source,
      v_row.effective_standard_hours,
      v_month.hours, v_month.days, v_month.additional_hours, v_month.additional_days,
      v_row.client_additional_mode, v_row.client_additional_pct, v_row.client_additional_amount,
      v_row.client_due_basic, COALESCE(v_row.client_due_additional, 0),
      v_row.client_due_basic + COALESCE(v_row.client_due_additional, 0),
      auth.uid()
    );

    UPDATE public.equipment_card_months m
    SET status = 'invoiced'
    WHERE m.id = v_month.id;

    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_invoiced',
      jsonb_build_object(
        'month', v_month.month,
        'invoice_id', p_invoice_id,
        'invoice_number', v_invoice.invoice_number,
        'amount', v_row.client_due_basic + COALESCE(v_row.client_due_additional, 0)
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_attach_months(uuid, uuid[]) IS
  '0236: internal — puts month records on a sales invoice: a non-empty list of distinct ids (invalid_items), each existing (card_month_not_found), of the invoice''s company (sales_invoice_company_mismatch), on no invoice yet (card_month_already_invoiced), ready (card_month_not_ready), priced (card_month_unpriced) and with its additional figure covered (additional_shift_pct_missing); locks the cards then the months; a hold of the month is released through release_card_month_hold (sales.approve); writes the frozen line from sales_card_months, sets the month invoiced and records month_invoiced. Returns the count. Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_attach_months(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- C3. The number and the date (internal checks shared by create / update).
CREATE FUNCTION public.sales_invoice_clean_number(p_number text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v text := btrim(p_number);
BEGIN
  IF v IS NULL OR v = '' OR char_length(v) > 50 THEN
    RAISE EXCEPTION 'invalid_invoice_number'
      USING ERRCODE = '22023',
            HINT = 'The invoice number is 1 to 50 characters.';
  END IF;
  RETURN v;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_clean_number(text) IS
  '0236: internal — the trimmed invoice number, 1 to 50 characters (invalid_invoice_number). Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_clean_number(text) FROM PUBLIC, anon, authenticated;

-- C4. create_sales_invoice.
CREATE FUNCTION public.create_sales_invoice(
  p_company_id uuid,
  p_invoice_number text,
  p_invoice_date date,
  p_month_ids uuid[],
  p_holds jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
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
    INSERT INTO public.sales_invoices (company_id, invoice_number, invoice_date, created_by)
    VALUES (p_company_id, v_number, p_invoice_date, auth.uid())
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

COMMENT ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb) IS
  '0236: «فاتورة جديدة» — records a sales invoice issued outside the program: the company (invalid_company), the number (trimmed, 1 to 50: invalid_invoice_number; unique whatever the case: sales_invoice_number_taken 23505), the date (invalid_invoice_date), the month records it covers (sales_invoice_attach_months: same company, ready, priced, not on another invoice; a held one loses its hold) and p_holds, the units left out [{card_id, month, reason_id, note}] held through hold_card_month (sales.approve). One transaction: a refused item refuses the invoice. Needs sales.manage. Returns the invoice id.';

REVOKE ALL ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sales_invoice(uuid, text, date, uuid[], jsonb) TO authenticated;

-- C5. update_sales_invoice: the number and the date.
CREATE FUNCTION public.update_sales_invoice(
  p_invoice_id uuid,
  p_invoice_number text,
  p_invoice_date date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.sales_invoices%ROWTYPE;
  v_number text;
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
  IF v_number = v_old.invoice_number AND p_invoice_date = v_old.invoice_date THEN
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
    SET invoice_number = v_number, invoice_date = p_invoice_date
    WHERE id = p_invoice_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'sales_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice carries this number.';
  END;
END;
$$;

COMMENT ON FUNCTION public.update_sales_invoice(uuid, text, date) IS
  '0236: changes a sales invoice''s number (invalid_invoice_number; sales_invoice_number_taken) and date (invalid_invoice_date); nothing else. sales_invoice_not_found. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_sales_invoice(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_sales_invoice(uuid, text, date) TO authenticated;

-- C6. add_sales_invoice_months.
CREATE FUNCTION public.add_sales_invoice_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM public.assert_sales_manage();

  PERFORM 1 FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_count := public.sales_invoice_attach_months(p_invoice_id, p_month_ids);
  PERFORM public.sales_invoice_refresh_totals(p_invoice_id);
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.add_sales_invoice_months(uuid, uuid[]) IS
  '0236: puts more month records on an existing sales invoice (the rules of sales_invoice_attach_months) and recomputes its totals. sales_invoice_not_found. Needs sales.manage. Returns the count added.';

REVOKE ALL ON FUNCTION public.add_sales_invoice_months(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_sales_invoice_months(uuid, uuid[]) TO authenticated;

-- C7. Take month records off an invoice (internal): back to ready, an event.
CREATE FUNCTION public.sales_invoice_detach_months(
  p_invoice_id uuid,
  p_month_ids uuid[],
  p_via text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_line public.sales_invoice_lines%ROWTYPE;
  v_count integer := 0;
BEGIN
  SELECT i.invoice_number INTO v_number FROM public.sales_invoices i WHERE i.id = p_invoice_id;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT l.equipment_card_id FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id AND l.card_month_id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids)
  ORDER BY m.equipment_card_id, m.month
  FOR UPDATE;

  FOR v_line IN
    DELETE FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id AND l.card_month_id = ANY (p_month_ids)
    RETURNING l.*
  LOOP
    UPDATE public.equipment_card_months m
    SET status = 'ready'
    WHERE m.id = v_line.card_month_id AND m.status = 'invoiced';

    PERFORM public.record_equipment_card_event(
      v_line.equipment_card_id,
      'month_uninvoiced',
      jsonb_build_object(
        'month', v_line.month,
        'invoice_id', p_invoice_id,
        'invoice_number', v_number,
        'amount', v_line.amount,
        'via', p_via
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.sales_invoice_detach_months(uuid, uuid[], text) IS
  '0236: internal — deletes the given month records'' lines of a sales invoice, returns each month to ready and records month_uninvoiced {via}. Locks the cards then the months. Not callable by clients.';

REVOKE ALL ON FUNCTION public.sales_invoice_detach_months(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;

-- C8. remove_sales_invoice_months: an invoice keeps at least one unit.
CREATE FUNCTION public.remove_sales_invoice_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_on integer;
  v_total integer;
  v_count integer;
BEGIN
  PERFORM public.assert_sales_manage();

  PERFORM 1 FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) FILTER (WHERE l.card_month_id = ANY (p_month_ids)), count(*)
  INTO v_on, v_total
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;
  IF v_on <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_on_invoice'
      USING ERRCODE = '55000',
            HINT = 'A month to remove is not on this invoice.';
  END IF;
  IF v_on = v_total THEN
    RAISE EXCEPTION 'sales_invoice_empty'
      USING ERRCODE = '55000',
            HINT = 'An invoice keeps at least one unit: delete the invoice instead.';
  END IF;

  v_count := public.sales_invoice_detach_months(p_invoice_id, p_month_ids, 'removed');
  PERFORM public.sales_invoice_refresh_totals(p_invoice_id);
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.remove_sales_invoice_months(uuid, uuid[]) IS
  '0236: takes month records off a sales invoice (invalid_items; card_month_not_on_invoice; never all of them: sales_invoice_empty), returns them to ready (event month_uninvoiced {via: removed}) and recomputes the totals. sales_invoice_not_found. Needs sales.manage. Returns the count removed.';

REVOKE ALL ON FUNCTION public.remove_sales_invoice_months(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_sales_invoice_months(uuid, uuid[]) TO authenticated;

-- C9. delete_sales_invoice: its months back to ready. Returns the stored
-- file path (the screen removes the object, which no row stores any more).
CREATE FUNCTION public.delete_sales_invoice(p_invoice_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.sales_invoices%ROWTYPE;
  v_ids uuid[];
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_old FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT array_agg(l.card_month_id) INTO v_ids
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;
  IF v_ids IS NOT NULL THEN
    PERFORM public.sales_invoice_detach_months(p_invoice_id, v_ids, 'invoice_deleted');
  END IF;

  DELETE FROM public.sales_invoices i WHERE i.id = p_invoice_id;
  RETURN v_old.file_path;
END;
$$;

COMMENT ON FUNCTION public.delete_sales_invoice(uuid) IS
  '0236: deletes a sales invoice; every month on it returns to ready (event month_uninvoiced {via: invoice_deleted}). sales_invoice_not_found. Needs sales.manage. Returns the file path it stored (NULL without a file) for the screen to remove the object.';

REVOKE ALL ON FUNCTION public.delete_sales_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_sales_invoice(uuid) TO authenticated;

-- C10. set_sales_invoice_file: after the upload to <invoice id>/<file>.
CREATE FUNCTION public.set_sales_invoice_file(
  p_invoice_id uuid,
  p_path text,
  p_name text DEFAULT NULL,
  p_size integer DEFAULT NULL,
  p_type text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.sales_invoices%ROWTYPE;
  v_parts text[];
  v_name text := NULLIF(btrim(p_name), '');
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_old FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_path IS NULL THEN
    UPDATE public.sales_invoices
    SET file_path = NULL, file_name = NULL, file_size = NULL, file_type = NULL
    WHERE id = p_invoice_id;
    RETURN v_old.file_path;
  END IF;

  v_parts := string_to_array(p_path, '/');
  IF cardinality(v_parts) <> 2
     OR v_parts[1] <> p_invoice_id::text
     OR v_parts[2] = ''
     OR v_name IS NULL OR char_length(v_name) > 200
     OR p_size IS NULL OR p_size < 1 OR p_size > 5242880
     OR p_type IS NULL OR p_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') THEN
    RAISE EXCEPTION 'invalid_file'
      USING ERRCODE = '22023',
            HINT = 'A file <invoice id>/<name>: PDF, JPEG, PNG or WEBP up to 5 MB.';
  END IF;

  UPDATE public.sales_invoices
  SET file_path = p_path, file_name = v_name, file_size = p_size, file_type = p_type
  WHERE id = p_invoice_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) IS
  '0236: stores (or with p_path NULL clears) the file of a sales invoice after its upload to the bucket sales-invoices at <invoice id>/<file> (invalid_file: the path shape, a name of 1 to 200, 1 byte to 5 MB, PDF / JPEG / PNG / WEBP). sales_invoice_not_found. Needs sales.manage. Returns the previous path when it changed (the screen removes that object), else NULL.';

REVOKE ALL ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) TO authenticated;

-- ===========================================================================
-- D. The list
-- ===========================================================================
CREATE VIEW public.sales_invoice_list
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
  i.updated_at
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
    array_agg(DISTINCT l.month) AS month_list
  FROM public.sales_invoice_lines l
  WHERE l.invoice_id = i.id
) s ON true
LEFT JOIN public.projects pr ON pr.id = s.project_id
LEFT JOIN public.profile_names pn ON pn.id = i.created_by;

COMMENT ON VIEW public.sales_invoice_list IS
  '0236: one row per sales invoice for the list «فواتير المبيعات»: the header, the company''s names, the frozen totals, the file, the number of units, projects (the project''s names when one) and months (first and last), the creator''s name, created_at / updated_at. security_invoker: the tables'' RLS applies (sales.view or purchasing.view).';

REVOKE ALL ON public.sales_invoice_list FROM PUBLIC, anon;
GRANT SELECT ON public.sales_invoice_list TO authenticated;

-- D2. The three figures over the list (security invoker: the caller's RLS).
CREATE FUNCTION public.sales_invoice_summary()
RETURNS TABLE (
  ready_units integer,
  ready_projects integer,
  held_units integer,
  invoiced_month_subtotal numeric,
  invoiced_month_invoices integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    (SELECT count(*)::integer
     FROM public.equipment_card_months m
     WHERE m.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM public.equipment_card_month_holds h
         WHERE h.equipment_card_id = m.equipment_card_id AND h.month = m.month
       )),
    (SELECT count(DISTINCT (c.company_id, c.project_id))::integer
     FROM public.equipment_card_months m
     JOIN public.equipment_cards c ON c.id = m.equipment_card_id
     WHERE m.status = 'ready'
       AND NOT EXISTS (
         SELECT 1 FROM public.equipment_card_month_holds h
         WHERE h.equipment_card_id = m.equipment_card_id AND h.month = m.month
       )),
    (SELECT count(*)::integer
     FROM public.equipment_card_month_holds h
     WHERE NOT EXISTS (
       SELECT 1 FROM public.equipment_card_months m
       WHERE m.equipment_card_id = h.equipment_card_id AND m.month = h.month AND m.status = 'invoiced'
     )),
    (SELECT COALESCE(sum(i.subtotal), 0)
     FROM public.sales_invoices i
     WHERE i.invoice_date >= date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date
       AND i.invoice_date < (date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') + interval '1 month')::date),
    (SELECT count(*)::integer
     FROM public.sales_invoices i
     WHERE i.invoice_date >= date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date
       AND i.invoice_date < (date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh') + interval '1 month')::date);
$$;

COMMENT ON FUNCTION public.sales_invoice_summary() IS
  '0236: the three figures over «فواتير المبيعات»: the month records ready for invoicing and not held (ready_units) with their company + project count (ready_projects), the held months not invoiced (held_units), and the invoices dated in the current Saudi month (their subtotal before VAT and their count). SECURITY INVOKER: the caller''s RLS applies (sales.view or purchasing.view).';

REVOKE ALL ON FUNCTION public.sales_invoice_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_invoice_summary() TO authenticated;

-- ===========================================================================
-- E. The files: the private bucket sales-invoices
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'sales-invoices',
  'sales-invoices',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE FUNCTION public.can_upload_sales_invoice_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 2 OR v_parts[2] = '' THEN
    RETURN false;
  END IF;
  IF NOT public.has_permission('sales.manage') THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[1]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN EXISTS (SELECT 1 FROM public.sales_invoices i WHERE i.id = v_id);
END;
$$;

COMMENT ON FUNCTION public.can_upload_sales_invoice_object(text) IS
  '0236: the storage INSERT rule of bucket sales-invoices: <existing sales invoice id>/<file> and the caller holds sales.manage.';

REVOKE ALL ON FUNCTION public.can_upload_sales_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_sales_invoice_object(text) TO authenticated;

CREATE FUNCTION public.can_read_sales_invoice_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    ((public.has_permission('sales.view') OR public.has_permission('purchasing.view'))
      AND EXISTS (SELECT 1 FROM public.sales_invoices i WHERE i.file_path = p_name))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after a row stores the path.
    OR public.has_permission('sales.manage')
  );
$$;

COMMENT ON FUNCTION public.can_read_sales_invoice_object(text) IS
  '0236: the storage SELECT rule of bucket sales-invoices: an invoice stores this path and the caller holds sales.view or purchasing.view, or the caller holds sales.manage (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_sales_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_sales_invoice_object(text) TO authenticated;

CREATE FUNCTION public.can_delete_sales_invoice_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.has_permission('sales.manage')
    AND NOT EXISTS (SELECT 1 FROM public.sales_invoices i WHERE i.file_path = p_name);
$$;

COMMENT ON FUNCTION public.can_delete_sales_invoice_object(text) IS
  '0236: the storage DELETE rule of bucket sales-invoices: the caller holds sales.manage and no invoice stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_sales_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_sales_invoice_object(text) TO authenticated;

DROP POLICY IF EXISTS select_sales_invoices_objects ON storage.objects;
CREATE POLICY select_sales_invoices_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'sales-invoices'
  AND public.can_read_sales_invoice_object(name)
);

DROP POLICY IF EXISTS insert_sales_invoices_objects ON storage.objects;
CREATE POLICY insert_sales_invoices_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'sales-invoices'
  AND public.can_upload_sales_invoice_object(name)
);

DROP POLICY IF EXISTS delete_sales_invoices_objects ON storage.objects;
CREATE POLICY delete_sales_invoices_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'sales-invoices'
  AND public.can_delete_sales_invoice_object(name)
);
