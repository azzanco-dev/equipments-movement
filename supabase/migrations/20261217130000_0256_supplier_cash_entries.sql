-- ===========================================================================
-- 0256: «نقدي» — supplier units paid without a tax invoice
-- ===========================================================================
-- Owner 2026-12-17:
--   - «بالنسبة للي بدون فواتير ضريببة كيف نسوي فيهم», then «المشكلة انه على
--     بعض معدات ال F و B, مش كلها» and «خلنا نحلها من صفحة فواتير الموردين
--     بدون اضافة للمعدات او الموردين»: the choice is made on the supplier
--     page, unit by unit; nothing is added to the equipment or the suppliers.
--   - «هي مفروض لكل معدة فاتورة», «البدون ضريبة بس»: ONE unit per entry, for
--     these only (a tax invoice keeps many units).
--   - «ليش مانخليهم في تاب لحالهم, نقدي؟», then «اعتمد في اللوكل»: a third tab
--     «نقدي» beside «بانتظار الفوترة» and «المفوتر»; the ticked units of
--     «بانتظار الفوترة» go there through «تسجيل نقدي» (a date, nothing else);
--     the program numbers each one; no VAT, no number typed, no file; a wrong
--     entry is deleted and done again.
--
-- WHERE IT LIVES: an entry is a row of supplier_invoices with kind 'cash'
-- and its one line, so everything built on the invoice keeps working as it
-- is: the frozen line, the payment and its log (0246), «مستخلص السداد» and
-- its number (0250), delete_supplier_invoice (the units wait again), the
-- card events, the guards on the months and the cards.
--
-- A. supplier_invoices.kind text NOT NULL DEFAULT 'tax' ('tax' | 'cash');
--    ADD COLUMN with a constant default: no row is rewritten, updated_at
--    stays. Two CHECKs: the list, and a cash entry has vat_rate 0, no
--    supplier's amount and no file.
-- B. supplier_cash_counters (a counter table, created_at only) and
--    next_supplier_cash_number(year) → BF-<year>-0001 onwards (four digits
--    at the least), as 0250's voucher counter.
-- C. create_supplier_cash_entries(p_month_ids uuid[], p_date date) RETURNS
--    integer — «تسجيل نقدي»: purchasing.manage; a non-empty list of distinct
--    record ids (invalid_items); every one exists (card_month_not_found);
--    the date (invalid_invoice_date: NULL or after the Saudi today). The
--    cards then the months are locked first, in the order of every hours
--    writer. Then, unit by unit in (card, month) order: the party of the
--    unit's supplier PO (none: card_month_no_supplier_po; internal or
--    alazani: card_month_owned; an internal supplier row:
--    supplier_invoice_internal_party; DETAIL = the record id), a cash entry
--    with the next number and vat_rate 0, its month put on it by 0239's
--    supplier_invoice_attach_months (every rule of a tax invoice: approved
--    hours, an approved PO, no missing-timesheet hold, priced, the
--    additional covered, not invoiced yet), the totals. One transaction: a
--    refused unit refuses them all (and no number is spent). Returns the
--    count.
-- D. The guards (triggers, so 0239's writers keep their bodies):
--    - supplier_invoices BEFORE UPDATE: the kind never changes
--      (supplier_invoice_kind_fixed); a cash entry keeps its number
--      (supplier_cash_number_fixed), takes no file (supplier_cash_no_file)
--      and no supplier's amount (supplier_cash_no_amount). The date stays
--      editable through update_supplier_invoice (the same number sent back
--      passes).
--    - supplier_invoice_lines BEFORE INSERT OR UPDATE OF invoice_id: a cash
--      entry holds one unit (supplier_cash_one_unit; add_supplier_invoice_
--      months locks the invoice row first, so two adds wait for each other).
--      Removing its unit is 0239's supplier_invoice_empty already.
-- E. The readers (columns added at the END, the others unchanged):
--    - supplier_invoice_list: kind.
--    - supplier_dues_unit_months: supplier_invoice_kind (NULL off an
--      invoice). supplier_dues_units returns SETOF the view (v.*), so it
--      returns it as it is (as 0246).
--    - supplier_dues_summary (0249) is DROPPED AND RECREATED (a RETURNS TABLE
--      function cannot gain columns): the same arguments and body, but
--      «المفوتر» is the TAX invoices only — invoiced, invoiced_unpaid /
--      _paid / _held and the invoiced_ / unpaid_ / paid_ / held_ figures
--      leave the cash entries out — then, at the end, «نقدي»: cash,
--      cash_unpaid, cash_paid, cash_held (the chip counts, with the search)
--      and cash_units, cash_amount, cash_unpaid_units, cash_unpaid_amount,
--      cash_paid_units, cash_paid_amount, cash_held_units, cash_held_amount
--      (the figures, without the search). No cash entry exists before the
--      page that makes them, so the live page reads the same numbers.
--      supplier_dues_counts / supplier_dues_stats (0246) are left as they
--      are: no screen reads them since 0249.
--    - supplier_dues_unit_months: can_deliver and not_delivered follow F
--      (a held month can be delivered, so it is «لم يُسلّم الكرت» until it
--      is); can_select is unchanged.
-- F. «تسليم الكرت» of a held month (owner 2026-12-17, «طيب افتح زر تسليم
--    الكرت للمعدات المعلقة»): set_card_month_supplier_delivered (0242)
--    replaced with one rule changed — card_month_not_deliverable now refuses
--    only a month whose hours are not approved (not_approved); a month held
--    for no_timesheet, po_not_approved or no_supplier_price is delivered like
--    a ready one. A unit with no supplier line stays refused
--    (card_month_no_supplier_po). The mark still blocks and changes nothing
--    else: the hold keeps the month off the «مستخلص» and a supplier invoice.
--
-- Stable tokens:
--   purchasing_manage_required     42501  (assert_purchasing_manage)
--   invalid_items                  22023  empty, NULL inside or repeated ids
--   card_month_not_found           P0002
--   invalid_invoice_date           22023  NULL or after the Saudi today
--   card_month_no_supplier_po      55000  DETAIL = the record id
--   card_month_owned               55000  DETAIL = the record id
--   supplier_invoice_internal_party 55000 DETAIL = the record id
--   (and every refusal of supplier_invoice_attach_months, DETAIL = the id)
--   supplier_invoice_kind_fixed    55000
--   supplier_cash_number_fixed     55000
--   supplier_cash_no_file          55000
--   supplier_cash_no_amount        55000
--   supplier_cash_one_unit         55000  DETAIL = the entry's number
--
-- Rollout: apply, then deploy the page with «نقدي».
-- ===========================================================================

-- ===========================================================================
-- A. The kind of a supplier invoice
-- ===========================================================================
ALTER TABLE public.supplier_invoices
  ADD COLUMN kind text NOT NULL DEFAULT 'tax';

ALTER TABLE public.supplier_invoices
  ADD CONSTRAINT supplier_invoices_kind_check CHECK (kind IN ('tax', 'cash')),
  ADD CONSTRAINT supplier_invoices_cash_check
    CHECK (kind <> 'cash' OR (vat_rate = 0 AND supplier_amount IS NULL AND file_path IS NULL));

COMMENT ON COLUMN public.supplier_invoices.kind IS
  '0256: ''tax'' — a supplier''s tax invoice recorded from outside the program (many units, the supplier''s number, VAT); ''cash'' «نقدي» — a unit paid without a tax invoice (owner 2026-12-17): one unit, a number given by the program (BF-<year>-NNNN, supplier_cash_counters), vat_rate 0, no supplier''s amount, no file (supplier_invoices_cash_check). Written only by create_supplier_cash_entries; never changes (supplier_invoice_kind_fixed).';

-- ===========================================================================
-- B. The numbers of «نقدي»
-- ===========================================================================
CREATE TABLE public.supplier_cash_counters (
  year integer PRIMARY KEY
    CONSTRAINT supplier_cash_counters_year_check CHECK (year BETWEEN 2000 AND 9999),
  last_number integer NOT NULL
    CONSTRAINT supplier_cash_counters_last_number_check CHECK (last_number >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.supplier_cash_counters IS
  '0256: the last number of «نقدي» given in each year (a counter table: created_at only). Written only by next_supplier_cash_number; read by no client.';

ALTER TABLE public.supplier_cash_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_cash_counters FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.next_supplier_cash_number(p_year integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number integer;
BEGIN
  -- The year's row lock serialises two entries of the same year.
  INSERT INTO public.supplier_cash_counters AS c (year, last_number)
  VALUES (p_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number INTO v_number;

  RETURN 'BF-' || p_year::text || '-'
    || CASE WHEN v_number < 10000 THEN lpad(v_number::text, 4, '0') ELSE v_number::text END;
END;
$$;

COMMENT ON FUNCTION public.next_supplier_cash_number(integer) IS
  '0256: the next number of «نقدي» for the year p_year, BF-<year>-0001 onwards (four digits at the least). Takes the year''s counter row, so a number is never given twice; a refused call rolls the counter back with it. Called by create_supplier_cash_entries only; not callable by clients.';

REVOKE ALL ON FUNCTION public.next_supplier_cash_number(integer) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. «تسجيل نقدي»
-- ===========================================================================
CREATE FUNCTION public.create_supplier_cash_entries(
  p_month_ids uuid[],
  p_date date
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_found integer;
  v_month record;
  v_po record;
  v_id uuid;
  v_number text;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_purchasing_manage();

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of distinct month record ids is required.';
  END IF;
  IF p_date IS NULL OR p_date > (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'invalid_invoice_date' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The cards first (in id order), then the months, as every hours writer
  -- and 0239's attach; the attach below takes the same locks again.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;
  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids)
  ORDER BY m.equipment_card_id, m.month
  FOR UPDATE;

  FOR v_month IN
    SELECT m.id, m.equipment_card_id, m.month
    FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.equipment_card_id, m.month
  LOOP
    -- The party: the unit's supplier PO of the month.
    SELECT sp.lessor_id, sp.owner_class, sp.is_internal,
           COALESCE(ls.is_internal, false) AS lessor_internal
    INTO v_po
    FROM public.sales_card_months s
    JOIN public.supplier_pos sp ON sp.id = s.supplier_po_id
    LEFT JOIN public.lessors ls ON ls.id = sp.lessor_id
    WHERE s.id = v_month.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'card_month_no_supplier_po'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit is on no supplier purchase order.';
    END IF;
    IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
      RAISE EXCEPTION 'card_month_owned'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Owned units have no supplier entry.';
    END IF;
    IF v_po.lessor_internal THEN
      RAISE EXCEPTION 'supplier_invoice_internal_party'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Owned units have no supplier entry.';
    END IF;

    v_number := public.next_supplier_cash_number(extract(year FROM p_date)::integer);
    BEGIN
      INSERT INTO public.supplier_invoices (
        lessor_id, owner_class, invoice_number, invoice_date, supplier_amount,
        vat_rate, kind, created_by
      )
      VALUES (
        v_po.lessor_id, v_po.owner_class, v_number, p_date, NULL,
        0, 'cash', auth.uid()
      )
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'supplier_invoice_number_taken'
        USING ERRCODE = '23505',
              DETAIL = v_number,
              HINT = 'Another invoice of this supplier carries this number.';
    END;

    PERFORM 1 FROM public.supplier_invoices i WHERE i.id = v_id FOR UPDATE;
    PERFORM public.supplier_invoice_attach_months(v_id, ARRAY[v_month.id]);
    PERFORM public.supplier_invoice_refresh_totals(v_id);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_cash_entries(uuid[], date) IS
  '0256: «تسجيل نقدي» (owner 2026-12-17) — one «نقدي» entry per given month record: a supplier_invoices row of kind cash with the next BF-<year of p_date>-NNNN number, vat_rate 0, the party of the unit''s supplier PO, and the month put on it by supplier_invoice_attach_months (every rule of a tax invoice). purchasing.manage; invalid_items; card_month_not_found; invalid_invoice_date (NULL or after the Saudi today); card_month_no_supplier_po, card_month_owned, supplier_invoice_internal_party (DETAIL = the record id). Locks the cards then the months first. One transaction: a refused unit refuses all. Returns the count.';

REVOKE ALL ON FUNCTION public.create_supplier_cash_entries(uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_cash_entries(uuid[], date) TO authenticated;

-- ===========================================================================
-- D. The guards
-- ===========================================================================
CREATE FUNCTION public.guard_supplier_invoice_kind()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'supplier_invoice_kind_fixed'
      USING ERRCODE = '55000',
            HINT = 'A supplier invoice keeps its kind.';
  END IF;
  IF NEW.kind = 'cash' THEN
    IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
      RAISE EXCEPTION 'supplier_cash_number_fixed'
        USING ERRCODE = '55000',
              HINT = 'A cash entry keeps the number the program gave it.';
    END IF;
    IF NEW.file_path IS NOT NULL THEN
      RAISE EXCEPTION 'supplier_cash_no_file'
        USING ERRCODE = '55000',
              HINT = 'A cash entry has no invoice file.';
    END IF;
    IF NEW.supplier_amount IS NOT NULL THEN
      RAISE EXCEPTION 'supplier_cash_no_amount'
        USING ERRCODE = '55000',
              HINT = 'A cash entry has no supplier''s amount.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_invoice_kind() IS
  '0256: BEFORE UPDATE on supplier_invoices — the kind never changes (supplier_invoice_kind_fixed); a cash entry keeps its number (supplier_cash_number_fixed) and takes no file (supplier_cash_no_file) nor supplier''s amount (supplier_cash_no_amount). Its date stays editable.';

REVOKE ALL ON FUNCTION public.guard_supplier_invoice_kind() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_invoices_kind_guard
  BEFORE UPDATE ON public.supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_invoice_kind();

CREATE FUNCTION public.guard_supplier_cash_one_unit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.invoice_id IS NOT DISTINCT FROM OLD.invoice_id THEN
    RETURN NEW;
  END IF;
  SELECT i.kind, i.invoice_number INTO v_invoice
  FROM public.supplier_invoices i
  WHERE i.id = NEW.invoice_id;
  IF v_invoice.kind = 'cash' AND EXISTS (
    SELECT 1 FROM public.supplier_invoice_lines l
    WHERE l.invoice_id = NEW.invoice_id AND l.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'supplier_cash_one_unit'
      USING ERRCODE = '55000',
            DETAIL = v_invoice.invoice_number,
            HINT = 'A cash entry holds one unit.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_cash_one_unit() IS
  '0256: BEFORE INSERT OR UPDATE OF invoice_id on supplier_invoice_lines — a cash entry («نقدي») holds one unit (supplier_cash_one_unit, DETAIL = its number). The writers lock the invoice row first, so two adds wait for each other.';

REVOKE ALL ON FUNCTION public.guard_supplier_cash_one_unit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_invoice_lines_cash_one_unit
  BEFORE INSERT OR UPDATE OF invoice_id ON public.supplier_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_cash_one_unit();

-- ===========================================================================
-- E. The readers
-- ===========================================================================

-- E1. The invoice list and page: 0250's columns, then the kind.
CREATE OR REPLACE VIEW public.supplier_invoice_list
WITH (security_invoker = true)
AS
SELECT
  i.id,
  i.lessor_id,
  i.owner_class,
  ls.name AS lessor_name,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, i.owner_class) AS party_name,
  i.invoice_number,
  i.invoice_date,
  i.supplier_amount,
  i.vat_rate,
  i.subtotal,
  i.vat_amount,
  i.total,
  -- The supplier's amount minus the computed total (both with VAT, 0243),
  -- NULL while the supplier's amount is not typed.
  CASE WHEN i.supplier_amount IS NULL THEN NULL ELSE i.supplier_amount - i.total END AS amount_difference,
  (i.file_path IS NOT NULL) AS has_file,
  i.file_path,
  i.file_name,
  i.file_size,
  i.file_type,
  COALESCE(s.units, 0) AS units,
  COALESCE(s.projects, 0) AS projects,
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
  -- 0246: the payment.
  i.payment_status,
  i.paid_on,
  i.paid_at,
  i.paid_by,
  ppn.full_name AS paid_by_name,
  i.hold_note,
  i.held_at,
  i.held_by,
  hpn.full_name AS held_by_name,
  -- 0250: the number of «مستخلص السداد».
  i.voucher_number,
  -- 0256: tax | cash («نقدي»).
  i.kind
FROM public.supplier_invoices i
LEFT JOIN public.lessors ls ON ls.id = i.lessor_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS units,
    count(DISTINCT l.project_id)::integer AS projects,
    min(l.month) AS month_from,
    max(l.month) AS month_to,
    count(DISTINCT l.month)::integer AS months,
    array_agg(DISTINCT l.project_id) AS project_ids,
    array_agg(DISTINCT l.month) AS month_list
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = i.id
) s ON true
LEFT JOIN public.profile_names pn ON pn.id = i.created_by
LEFT JOIN public.profile_names ppn ON ppn.id = i.paid_by
LEFT JOIN public.profile_names hpn ON hpn.id = i.held_by;

COMMENT ON COLUMN public.supplier_invoice_list.kind IS
  '0256: tax — a supplier''s tax invoice; cash — a «نقدي» entry (one unit, a program number, no VAT, no file).';

-- E2. The supplier page's unit-months: 0246's columns, then the kind of the
-- row's supplier invoice.
CREATE OR REPLACE VIEW public.supplier_dues_unit_months
WITH (security_invoker = true)
AS
WITH base AS (
  -- The recorded months: sales_card_months, the rows of the old reader.
  SELECT
    s.id::text AS row_id,
    s.id AS card_month_id,
    true AS recorded,
    s.card_id,
    s.month,
    s.equipment_id,
    s.equipment_code,
    s.equipment_type,
    s.equipment_plate_number,
    s.equipment_plate_digits,
    s.equipment_chassis_number,
    s.equipment_ownership_status,
    s.equipment_lessor_id,
    s.company_id,
    s.company_name_ar,
    s.company_name_en,
    s.project_id,
    s.project_name_ar,
    s.project_name_en,
    s.contractor_equipment_code,
    s.supplier_po_id,
    s.supplier_po_number,
    s.supplier_line_id,
    s.status,
    s.display_status,
    s.hold_reason_code,
    s.hold_reason_name_ar,
    s.hold_reason_name_en,
    s.hold_note,
    s.hours,
    s.days,
    s.additional_hours,
    s.additional_days,
    s.supplier_hours,
    s.supplier_days,
    s.supplier_additional_hours,
    s.supplier_additional_days,
    s.supplier_figures_set,
    s.supplier_figures_differ,
    s.supplier_figures_note,
    s.supplier_figures_updated_at,
    s.supplier_figures_updated_by,
    s.supplier_figures_reason,
    s.supplier_transfer_target_month_id,
    s.supplier_transfer_target_code,
    s.supplier_received_hours,
    s.supplier_received_days,
    s.supplier_received_additional_hours,
    s.supplier_received_additional_days,
    s.supplier_received_from,
    s.supplier_price,
    s.supplier_rate_unit,
    s.effective_standard_hours,
    s.supplier_additional_amount,
    s.supplier_due_basic,
    s.supplier_due_additional,
    s.supplier_due_total,
    s.supplier_additional_missing,
    s.supplier_po_price,
    s.supplier_month_price,
    s.supplier_month_price_reason,
    s.supplier_month_price_note,
    s.supplier_month_price_applied,
    s.supplier_month_price_updated_at,
    s.supplier_month_price_updated_by,
    s.supplier_due_basic_at_po_price,
    s.supplier_month_discount,
    -- The note operations typed with the month's hours (the hours page).
    s.note AS operations_note
  FROM public.sales_card_months s
  WHERE s.owned IS NOT TRUE
  UNION ALL
  -- The months of the card's visit with no hours record yet («بدون ساعات»).
  SELECT
    sl.slot_id,
    NULL::uuid,
    false,
    sl.card_id,
    sl.month,
    sl.equipment_id,
    sl.equipment_code,
    sl.equipment_type,
    sl.equipment_plate_number,
    sl.equipment_plate_digits,
    sl.equipment_chassis_number,
    sl.equipment_ownership_status,
    sl.equipment_lessor_id,
    sl.company_id,
    sl.company_name_ar,
    sl.company_name_en,
    sl.project_id,
    sl.project_name_ar,
    sl.project_name_en,
    sl.contractor_equipment_code,
    sl.supplier_po_id,
    sl.supplier_po_number,
    sl.supplier_line_id,
    sl.status,
    sl.display_status,
    sl.hold_reason_code,
    sl.hold_reason_name_ar,
    sl.hold_reason_name_en,
    sl.hold_note,
    sl.hours,
    sl.days,
    sl.additional_hours,
    sl.additional_days,
    sl.supplier_hours,
    sl.supplier_days,
    sl.supplier_additional_hours,
    sl.supplier_additional_days,
    sl.supplier_figures_set,
    sl.supplier_figures_differ,
    sl.supplier_figures_note,
    sl.supplier_figures_updated_at,
    sl.supplier_figures_updated_by,
    sl.supplier_figures_reason,
    sl.supplier_transfer_target_month_id,
    sl.supplier_transfer_target_code,
    sl.supplier_received_hours,
    sl.supplier_received_days,
    sl.supplier_received_additional_hours,
    sl.supplier_received_additional_days,
    sl.supplier_received_from,
    sl.supplier_price,
    sl.supplier_rate_unit,
    sl.effective_standard_hours,
    sl.supplier_additional_amount,
    sl.supplier_due_basic,
    sl.supplier_due_additional,
    sl.supplier_due_total,
    sl.supplier_additional_missing,
    sl.supplier_po_price,
    sl.supplier_month_price,
    sl.supplier_month_price_reason,
    sl.supplier_month_price_note,
    sl.supplier_month_price_applied,
    sl.supplier_month_price_updated_at,
    sl.supplier_month_price_updated_by,
    sl.supplier_due_basic_at_po_price,
    sl.supplier_month_discount,
    -- «ملاحظة بدون ساعات» (0232), the note of a month with no record.
    sl.pending_note
  FROM public.sales_card_month_slots sl
  WHERE NOT sl.recorded
    AND sl.owned IS NOT TRUE
)
SELECT
  -- 1. Every column of supplier_invoice_waiting_units, in its order.
  b.card_month_id,
  b.card_id,
  b.month,
  pt.lessor_id,
  pt.owner_class,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, pt.owner_class) AS party_name,
  ls.contact_person AS party_contact_person,
  ls.contact_number AS party_contact_number,
  b.equipment_id,
  b.equipment_code,
  b.equipment_type,
  b.equipment_plate_number,
  b.equipment_chassis_number,
  b.company_id,
  b.company_name_ar,
  b.company_name_en,
  b.project_id,
  b.project_name_ar,
  b.project_name_en,
  b.contractor_equipment_code,
  b.supplier_po_id,
  b.supplier_po_number,
  sp.approval_status AS supplier_po_approval_status,
  b.supplier_line_id,
  b.status,
  b.display_status,
  b.hold_reason_code,
  b.hold_reason_name_ar,
  b.hold_reason_name_en,
  b.hold_note,
  b.hours,
  b.days,
  b.additional_hours,
  b.additional_days,
  b.supplier_hours,
  b.supplier_days,
  b.supplier_additional_hours,
  b.supplier_additional_days,
  b.supplier_figures_set,
  b.supplier_figures_differ,
  b.supplier_figures_note,
  b.supplier_figures_updated_at,
  sfn.full_name AS supplier_figures_updated_by_name,
  b.supplier_figures_reason,
  b.supplier_transfer_target_month_id,
  b.supplier_transfer_target_code,
  b.supplier_received_hours,
  b.supplier_received_days,
  b.supplier_received_additional_hours,
  b.supplier_received_additional_days,
  b.supplier_received_from,
  b.supplier_price,
  b.supplier_rate_unit,
  b.effective_standard_hours AS standard_hours,
  b.supplier_additional_amount,
  b.supplier_due_basic,
  b.supplier_due_additional,
  b.supplier_due_total,
  r.blocked_reason,
  si.id AS supplier_invoice_id,
  si.invoice_number AS supplier_invoice_number,
  sil.amount AS invoiced_amount,
  b.supplier_po_price,
  b.supplier_month_price,
  b.supplier_month_price_reason,
  b.supplier_month_price_note,
  b.supplier_month_price_applied,
  b.supplier_month_price_updated_at,
  smn.full_name AS supplier_month_price_updated_by_name,
  b.supplier_due_basic_at_po_price,
  b.supplier_month_discount,
  -- 2. 0245: the row, the state, the marks, the invoices and the note.
  b.row_id,
  b.recorded,
  (b.supplier_line_id IS NOT NULL) AS has_supplier_po,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  st.due_state,
  st.due_state_order,
  -- The amount the list shows, before VAT: the frozen line amount once
  -- invoiced, the basic alone while the additional amount is missing, else
  -- the total (shownDue of the page); NULL without a record.
  CASE
    WHEN NOT b.recorded THEN NULL
    WHEN sil.id IS NOT NULL THEN sil.amount
    WHEN r.blocked_reason = 'additional_missing' THEN b.supplier_due_basic
    ELSE COALESCE(b.supplier_due_total, b.supplier_due_basic)
  END AS due_amount,
  (sil.id IS NULL AND r.blocked_reason = 'additional_missing' AND b.supplier_due_basic IS NOT NULL)
    AS due_without_additional,
  sel.can_select,
  (b.recorded AND sil.id IS NULL AND r.blocked_reason IS NULL) AS can_invoice,
  -- F: «تسليم الكرت» also on a held month (on a supplier line, hours
  -- approved, not on a supplier invoice), as the writer above.
  (b.recorded AND sil.id IS NULL AND b.supplier_line_id IS NOT NULL
    AND r.blocked_reason IS DISTINCT FROM 'not_approved') AS can_deliver,
  (b.recorded AND sil.id IS NULL AND b.supplier_line_id IS NOT NULL
    AND r.blocked_reason IS DISTINCT FROM 'not_approved'
    AND dl.card_month_id IS NULL) AS not_delivered,
  dl.created_at AS delivered_at,
  dl.created_by AS delivered_by,
  dln.full_name AS delivered_by_name,
  sai.id AS sales_invoice_id,
  sai.invoice_number AS sales_invoice_number,
  sai.file_path AS sales_invoice_file_path,
  b.operations_note,
  b.equipment_plate_digits,
  si.invoice_date AS supplier_invoice_date,
  si.subtotal AS supplier_invoice_subtotal,
  si.vat_amount AS supplier_invoice_vat_amount,
  si.total AS supplier_invoice_total,
  si.supplier_amount AS supplier_invoice_supplier_amount,
  si.file_path AS supplier_invoice_file_path,
  -- 0246: the payment of the row's supplier invoice (NULL off an invoice).
  si.payment_status AS supplier_invoice_payment_status,
  si.paid_on AS supplier_invoice_paid_on,
  si.hold_note AS supplier_invoice_hold_note,
  -- 0256: the kind of the row's supplier invoice (NULL off an invoice).
  si.kind AS supplier_invoice_kind
FROM base b
LEFT JOIN public.supplier_pos sp ON sp.id = b.supplier_po_id
-- The party: the supplier PO's; without a supplier line, the unit's own (its
-- lessor for «مالك اخر», else its owner class).
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sp.id IS NOT NULL THEN sp.lessor_id
      WHEN b.equipment_ownership_status = 'external_supplier' THEN b.equipment_lessor_id
    END AS lessor_id,
    CASE
      WHEN sp.id IS NOT NULL THEN sp.owner_class
      WHEN b.equipment_ownership_status IN ('takween', 'third_party_f', 'third_party_partnership_b')
        THEN b.equipment_ownership_status
    END AS owner_class
) pt
LEFT JOIN public.lessors ls ON ls.id = pt.lessor_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = b.card_month_id
LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
LEFT JOIN public.profile_names sfn ON sfn.id = b.supplier_figures_updated_by
LEFT JOIN public.profile_names smn ON smn.id = b.supplier_month_price_updated_by
-- 0242: «تسليم الكرت» (one mark per month record at most).
LEFT JOIN public.card_month_supplier_deliveries dl ON dl.card_month_id = b.card_month_id
LEFT JOIN public.profile_names dln ON dln.id = dl.created_by
-- 0236: the sales invoice of the month (one at most), under its own RLS.
LEFT JOIN public.sales_invoice_lines sal ON sal.card_month_id = b.card_month_id
LEFT JOIN public.sales_invoices sai ON sai.id = sal.invoice_id
-- Why the month cannot go on a supplier invoice: 0239's rule on every row the
-- old reader returns, no_hours without a record, no_supplier_po for approved
-- hours without a supplier line.
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN sil.id IS NOT NULL THEN NULL
    WHEN NOT b.recorded THEN 'no_hours'
    WHEN b.supplier_line_id IS NULL THEN
      CASE
        WHEN b.status IS NULL OR b.status NOT IN ('ready', 'invoiced') THEN 'not_approved'
        ELSE 'no_supplier_po'
      END
    ELSE public.supplier_invoice_blocked_reason(
      b.status, sp.approval_status, b.hold_reason_code,
      b.supplier_due_basic, b.supplier_due_additional, b.supplier_additional_missing
    )
  END AS blocked_reason
) r
-- The chip of the row, in the unit's order.
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN 'invoiced'
      WHEN r.blocked_reason = 'no_hours' THEN 'no_hours'
      WHEN r.blocked_reason = 'not_approved' THEN 'awaiting_approval'
      WHEN r.blocked_reason IS NULL THEN 'ready'
      ELSE 'held'
    END AS due_state,
    CASE
      WHEN sil.id IS NOT NULL THEN 5
      WHEN r.blocked_reason = 'no_hours' THEN 1
      WHEN r.blocked_reason = 'not_approved' THEN 2
      WHEN r.blocked_reason IS NULL THEN 3
      ELSE 4
    END AS due_state_order
) st
-- The ticking rule of the page (canSelect) and of 0242's «تسليم الكرت».
CROSS JOIN LATERAL (
  SELECT (
    b.recorded
    AND sil.id IS NULL
    AND (r.blocked_reason IS NULL OR r.blocked_reason = 'additional_missing')
  ) AS can_select
) sel
WHERE (SELECT public.has_permission('purchasing.view'))
  -- As the old reader: no supplier line of an internal / alazani PO.
  AND (sp.id IS NULL OR (sp.owner_class IS DISTINCT FROM 'alazani' AND NOT sp.is_internal))
  -- A supplier line the caller cannot see is not a «بدون امر شراء».
  AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);

COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_invoice_kind IS
  '0256: the kind of the row''s supplier invoice — tax («المفوتر») or cash («نقدي»); NULL when the row is on no supplier invoice. The tabs filter on it.';

-- E3. The chips, the tab counts and the strip in one read: 0249's columns
-- with «المفوتر» the tax invoices only, then «نقدي».
DROP FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text);

CREATE FUNCTION public.supplier_dues_summary(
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
  '0249, 0256: ONE row for «استحقاقات وفواتير الموردين»: the ten chip counts (over the month, the four multi-select filters AND the search p_search) and the sixteen figures (over the month and the filters, never the search) of 0249, where since 0256 «المفوتر» (invoiced, invoiced_unpaid / _paid / _held; invoiced_ / unpaid_ / paid_ / held_ figures) counts the TAX invoices only; then «نقدي» (0256): the counts cash, cash_unpaid, cash_paid, cash_held (with the search) and the figures cash_units, cash_amount and the units and amount of each payment state (without it; amounts are the frozen line amounts, no VAT). One pass over supplier_dues_units. No SET clause on purpose (0247). SECURITY INVOKER: the view''s gate (purchasing.view) and RLS.';

REVOKE ALL ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

-- ===========================================================================
-- F. «تسليم الكرت» of a held month
-- ===========================================================================
-- 0242's writer with one rule changed (the rest copied as it is).

CREATE OR REPLACE FUNCTION public.set_card_month_supplier_delivered(
  p_month_ids uuid[],
  p_delivered boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_po record;
  v_mark public.card_month_supplier_deliveries%ROWTYPE;
  v_reason text;
  v_found integer;
  v_count integer := 0;
BEGIN
  -- auth.uid() and purchasing.manage (purchasing_manage_required).
  PERFORM public.assert_purchasing_manage();

  IF p_delivered IS NULL THEN
    RAISE EXCEPTION 'invalid_delivered'
      USING ERRCODE = '22023',
            HINT = 'true sets «تم التسليم», false removes it.';
  END IF;

  -- A non-empty list of distinct ids, at most a page of the list (500).
  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR cardinality(p_month_ids) > 500
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of at most 500 distinct month record ids is required.';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The locks of 0239's supplier_invoice_attach_months: the cards first (in
  -- id order, as the hours writers lock a card before its month), then the
  -- month records. A supplier invoice and a press on the same month wait for
  -- each other.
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
    -- Frozen once on a supplier invoice, both ways.
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_supplier_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The month is on a supplier invoice: its «تم التسليم» mark stays as it is.';
    END IF;

    SELECT * INTO v_mark
    FROM public.card_month_supplier_deliveries d
    WHERE d.card_month_id = v_month.id;

    IF p_delivered THEN
      -- A repeat changes nothing (no event, not counted).
      CONTINUE WHEN v_mark.card_month_id IS NOT NULL;

      -- A supplier-payable unit-month that can be printed in the «مستخلص».
      SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
      IF v_row.owned IS TRUE THEN
        RAISE EXCEPTION 'card_month_owned'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'An owned unit has no supplier.';
      END IF;
      IF v_row.supplier_line_id IS NULL OR v_row.supplier_po_id IS NULL THEN
        RAISE EXCEPTION 'card_month_no_supplier_po'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'The unit is on no supplier purchase order.';
      END IF;
      SELECT sp.lessor_id, sp.owner_class, sp.is_internal, sp.approval_status INTO v_po
      FROM public.supplier_pos sp
      WHERE sp.id = v_row.supplier_po_id;
      IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
        RAISE EXCEPTION 'card_month_owned'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'An internal purchase order has no supplier.';
      END IF;
      v_reason := public.supplier_invoice_blocked_reason(
        v_row.status, v_po.approval_status, v_row.hold_reason_code,
        v_row.supplier_due_basic, v_row.supplier_due_additional, v_row.supplier_additional_missing
      );
      -- 0256 (owner 2026-12-17, «طيب افتح زر تسليم الكرت للمعدات المعلقة»):
      -- a held month is delivered too (no_timesheet, po_not_approved,
      -- no_supplier_price); only hours not approved yet are refused. The
      -- hold still keeps the month off the «مستخلص» and a supplier invoice.
      IF v_reason = 'not_approved' THEN
        RAISE EXCEPTION 'card_month_not_deliverable'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'The hours of the month are not approved yet.';
      END IF;

      INSERT INTO public.card_month_supplier_deliveries (card_month_id, created_by)
      VALUES (v_month.id, auth.uid());

      PERFORM public.record_equipment_card_event(
        v_month.equipment_card_id,
        'month_supplier_delivered',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_month.id,
          'lessor_id', v_po.lessor_id,
          'owner_class', v_po.owner_class
        )
      );
    ELSE
      -- Nothing to remove: a repeat changes nothing.
      CONTINUE WHEN v_mark.card_month_id IS NULL;

      DELETE FROM public.card_month_supplier_deliveries d
      WHERE d.card_month_id = v_month.id;

      PERFORM public.record_equipment_card_event(
        v_month.equipment_card_id,
        'month_supplier_undelivered',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_month.id,
          'delivered_at', v_mark.created_at,
          'delivered_by', v_mark.created_by
        )
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) IS
  '0242, 0256: «تم التسليم» of the supplier invoices'' «بانتظار الفوترة» — p_delivered true sets the mark of each month record of p_month_ids, false removes it. purchasing.manage (purchasing_manage_required); p_delivered not NULL (invalid_delivered); a non-empty list of at most 500 distinct ids (invalid_items), each existing (card_month_not_found). Locks the cards then the months as supplier_invoice_attach_months. Refuses a month on a supplier invoice both ways (card_month_supplier_invoiced). Setting asks a supplier-payable month that the «مستخلص» can print: not an owned unit nor on an internal / alazani PO (card_month_owned), with a supplier line (card_month_no_supplier_po), and hours approved: supplier_invoice_blocked_reason other than not_approved — since 0256 a held month (no_timesheet, po_not_approved, no_supplier_price) too (card_month_not_deliverable). Every per-month refusal carries DETAIL = the record id and refuses the whole call. A month already marked (set) or not marked (remove) is skipped: no change, no event. Records month_supplier_delivered {month, month_id, lessor_id, owner_class} or month_supplier_undelivered {month, month_id, delivered_at, delivered_by} on the card. Returns the number of months changed. Changes no status and nothing else.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
