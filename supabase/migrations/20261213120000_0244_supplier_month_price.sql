-- ===========================================================================
-- 0244: «سعر الشهر» — a lower supplier price for one unit in one month
-- ===========================================================================
-- Owner 2026-12-13: «مرات الايجار الشهري للمورد يختلف في شهر من الشهور»,
-- «مثلا الشهر هذا فيه مورد طالب باستحقاقه بشكل مبكر مقابل خصم 1000 من قيمة
-- الايجار». His answers:
--   - It is set on the UNIT, for one work month (one month record of the
--     card), «وشرط مايقدر يزيد الايجار, فقط ينقص»: strictly LOWER than the
--     PO line's price, and above 0.
--   - It is «سعر مختلف للشهر»: the month's price REPLACES the PO line's price
--     for that unit-month and the supplier due is computed on the hours as
--     usual. Example: 11,000 a month → 10,000, at 230 of 260 hours =
--     8,846.15 instead of 9,730.77 (the real discount is 884.62).
--   - In the PO line's own price unit (month, week, day or hour), on the
--     BASIC price only: «ايجار الدوام الاضافي» stays the PO line's.
--   - For that month only: the PO does not change, the next month is back on
--     the PO price.
--   - The reason from a list: early_payment «سداد مبكر» or other «اخرى»,
--     with an optional note.
--   - The printed statement will show the unit's row at the PO price and a
--     negative discount row under it, so the readers expose BOTH dues.
--
-- A. The table card_month_supplier_prices: one row per month record at most
--    (none = the PO price), the price, the PO line's unit and price when
--    saved, the reason and the note; updated_at with update_updated_at().
--    A SEPARATE table, not columns of 0239's card_month_supplier_figures:
--    a figures row means «purchasing typed its own figures» (its CHECKs ask
--    a figure, a reason fine | other_unit and a deduction; the views' column
--    supplier_figures_set is "a row exists"), so a price-only row cannot
--    live there without changing what 0239's columns mean.
--    RLS: SELECT for sales.view OR purchasing.view (the hours views are
--    security_invoker and read it, as card_month_supplier_figures); no
--    client write.
-- B. The card events gain month_supplier_price_set,
--    month_supplier_price_changed and month_supplier_price_cleared.
-- C. supplier_invoice_lines gains four nullable snapshot columns, po_price,
--    month_price, month_price_reason and amount_basic_at_po_price (NULL on
--    every existing line: no month price existed), so an invoiced month
--    keeps both dues frozen.
-- D. The writer set_card_month_supplier_price(month, price, reason, note)
--    (purchasing.manage); NULL price clears. 0239's
--    set_card_month_supplier_figures is NOT touched (same signature, same
--    body).
-- E. The PO line guard: a BEFORE UPDATE OF price, rate_unit trigger on
--    supplier_po_equipment refuses a change of the card's CURRENT supplier
--    line that would leave a month price of a month not on a supplier
--    invoice no longer strictly lower or in another unit
--    (supplier_month_price_conflict): purchasing clears the month price
--    first. A new supplier line of the card or a deleted one is not refused;
--    the views then simply stop applying a month price that is not strictly
--    lower in the same unit (F).
-- F. The hours views sales_card_months and sales_card_month_slots (CREATE
--    OR REPLACE, 0239 verbatim but for the supplier price): the month's
--    EFFECTIVE supplier price mp.price is the frozen month price of its
--    supplier invoice line once on one, else purchasing's month price while
--    it is in the current PO line's unit and strictly below its current
--    price (and the unit is not owned), else the PO line's price. The
--    existing columns supplier_price, supplier_due, margin,
--    supplier_due_basic and supplier_due_total read it (so the hours page,
--    the margin, the waiting list, the statement and the frozen invoice line
--    follow it); supplier_due_additional is unchanged. Nine trailing
--    columns: supplier_po_price, supplier_month_price,
--    supplier_month_price_reason, supplier_month_price_note,
--    supplier_month_price_applied, supplier_month_price_updated_by,
--    supplier_month_price_updated_at, supplier_due_basic_at_po_price and
--    supplier_month_discount. Every existing column keeps its name, type,
--    place and, while no month price exists, its value.
-- G. The readers: supplier_invoice_waiting_units is DROPPED and re-created
--    (its RETURNS TABLE grows by nine trailing columns: the statement needs
--    the PO price and both dues; a RETURNS TABLE cannot be changed by CREATE
--    OR REPLACE), every existing column kept in name, type and place, the
--    grants restated. supplier_invoice_attach_months (CREATE OR REPLACE,
--    same signature) freezes the four new line columns.
--
-- Decisions (owner's words where he gave them; the lead's guidance else):
--   1. A «تعويض معدة اخرى» receiving unit with its own month price is paid
--      for ALL its supplier hours (its own plus those received) at its OWN
--      effective price, as 0239 pays received hours at the receiving unit's
--      own price. No special code: the views price sq with mp.price.
--   2. The PO line's price lowered to or below a month price (or its unit
--      changed) is REFUSED while the month is not on a supplier invoice
--      (E, supplier_month_price_conflict, DETAIL = the month record id), the
--      safe option: nothing changes silently. Paths that do not update the
--      line (a newer supplier PO of the card, a deleted line) are covered by
--      the views' rule: a month price applies only while strictly lower in
--      the same unit (supplier_month_price_applied tells the screen).
--   3. A month returned to «تحت المراجعة» (0225's return_card_months, a
--      figure change, a standard hours change) KEEPS its month price, as it
--      keeps «ساعات المورد»: the price is a separate row nothing but the
--      writer touches. Deleting the month record takes its month price with
--      it (ON DELETE CASCADE; the card already records month_deleted).
--
-- Stable tokens: purchasing_manage_required (42501, assert_purchasing_manage);
-- supplier_month_price_invalid (NaN, 0 or below after rounding to 2
-- decimals, above 9999999999.99), supplier_month_price_reason_required,
-- supplier_month_price_reason_invalid, invalid_note (above 500 characters,
-- 0239's token), supplier_month_price_not_lower (22023);
-- card_month_not_found (P0002); supplier_month_price_busy (40001, the card's
-- supplier line or the record's card changed meanwhile);
-- card_month_owned (an owned unit, an internal / alazani PO),
-- card_month_no_supplier_po (no supplier line), card_month_supplier_unpriced
-- (a supplier line with no price), supplier_month_price_invoiced (the month
-- is on a supplier invoice; setting and clearing), supplier_month_price_conflict
-- (E) (55000). Every refusal of a month carries DETAIL = the month record id
-- (the 0242 way). The new token names are chosen so none is a substring of
-- another (the screens match tokens with includes()).
--
-- Rollout: apply this migration before any screen uses it. Nothing the live
-- screens select disappears or changes type: the live waiting list
-- (WAITING_SELECT of src/lib/supplierInvoicesData.ts) selects only columns
-- that keep their name, type and place; the hours screens read the two
-- views' existing columns.
--
-- No data statement: no row of an existing table changes, no updated_at
-- moves. Every month starts with no month price, so every supplier due reads
-- as before until purchasing sets one.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*) FROM public.card_month_supplier_prices;    -- 0
--   SELECT count(*) FROM public.sales_card_months
--   WHERE supplier_month_price_applied
--      OR supplier_po_price IS DISTINCT FROM supplier_price
--         AND NOT supplier_invoiced;                           -- 0
--   SELECT count(*) FROM public.sales_card_months
--   WHERE supplier_month_discount <> 0;                        -- 0
-- ===========================================================================

-- ===========================================================================
-- A. The table
-- ===========================================================================
CREATE TABLE public.card_month_supplier_prices (
  -- The month record; one month price at most (none = the PO line's price).
  -- Deleting the record deletes its month price.
  card_month_id uuid PRIMARY KEY REFERENCES public.equipment_card_months(id) ON DELETE CASCADE,
  -- The month's price, excluding VAT, in rate_unit.
  price numeric(12, 2) NOT NULL
    CONSTRAINT card_month_supplier_prices_price_check
      CHECK (price > 0 AND price <= 9999999999.99),
  -- The PO line's unit when saved (the price is in it).
  rate_unit text NOT NULL
    CONSTRAINT card_month_supplier_prices_rate_unit_check
      CHECK (rate_unit IN ('month', 'week', 'day', 'hour')),
  -- The PO line and its price when saved: strictly higher (the audit; the
  -- views compare with the line's CURRENT price).
  supplier_line_id uuid REFERENCES public.supplier_po_equipment(id) ON DELETE SET NULL,
  po_price numeric(12, 2) NOT NULL,
  CONSTRAINT card_month_supplier_prices_lower_check CHECK (price < po_price),
  -- The reason, from a list: «سداد مبكر» or «اخرى».
  reason text NOT NULL
    CONSTRAINT card_month_supplier_prices_reason_check
      CHECK (reason IN ('early_payment', 'other')),
  -- An optional note beside the reason.
  note text
    CONSTRAINT card_month_supplier_prices_note_check
      CHECK (note IS NULL OR (note = btrim(note) AND char_length(note) BETWEEN 1 AND 500)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The SET NULL of a deleted supplier line finds its rows.
CREATE INDEX card_month_supplier_prices_line_idx
  ON public.card_month_supplier_prices (supplier_line_id)
  WHERE supplier_line_id IS NOT NULL;

CREATE TRIGGER card_month_supplier_prices_updated_at
  BEFORE UPDATE ON public.card_month_supplier_prices
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.card_month_supplier_prices IS
  '0244: «سعر الشهر» — a LOWER supplier price for one unit in one work month (owner 2026-12-13, «مرات الايجار الشهري للمورد يختلف في شهر من الشهور», «وشرط مايقدر يزيد الايجار, فقط ينقص»; e.g. a supplier paid early against a discount). It REPLACES the PO line''s basic price for that month record only, in the PO line''s unit; the additional amount stays the PO line''s; the PO and the other months do not change. One row per month record at most (none = the PO price). The hours views apply it while it is in the card''s current supplier line''s unit and strictly below that line''s current price (else the PO price, and supplier_month_price_applied is false); a supplier invoice line freezes it. Written only by set_card_month_supplier_price (purchasing.manage; every change a card event month_supplier_price_set / _changed / _cleared); refused while the month is on a supplier invoice. A change of the current PO line''s price or unit that would break it is refused (supplier_month_price_conflict). Follows its month record''s deletion. Read by sales.view or purchasing.view.';

COMMENT ON COLUMN public.card_month_supplier_prices.card_month_id IS
  '0244: the month record (equipment_card_months) of the month price; the row goes with the record.';
COMMENT ON COLUMN public.card_month_supplier_prices.price IS
  '0244: «سعر الشهر», excluding VAT, in rate_unit; above 0 and strictly below the PO line''s price.';
COMMENT ON COLUMN public.card_month_supplier_prices.rate_unit IS
  '0244: the PO line''s price unit (month, week, day, hour) when saved; the views apply the price only while the card''s current supplier line has the same unit.';
COMMENT ON COLUMN public.card_month_supplier_prices.supplier_line_id IS
  '0244: the supplier PO line whose price was replaced, when saved (SET NULL if that line is deleted). For the audit; the views read the card''s current supplier line.';
COMMENT ON COLUMN public.card_month_supplier_prices.po_price IS
  '0244: the PO line''s price when saved (strictly above price). For the audit; the views compare with the line''s current price.';
COMMENT ON COLUMN public.card_month_supplier_prices.reason IS
  '0244: the reason, required: early_payment («سداد مبكر») or other («اخرى»).';
COMMENT ON COLUMN public.card_month_supplier_prices.note IS
  '0244: an optional note beside the reason (trimmed, 1 to 500); each change and its note are also kept in the card events.';
COMMENT ON COLUMN public.card_month_supplier_prices.created_by IS
  '0244: the user who first set a month price for the month.';
COMMENT ON COLUMN public.card_month_supplier_prices.updated_by IS
  '0244: the user who last changed it.';
COMMENT ON COLUMN public.card_month_supplier_prices.created_at IS
  '0244: when a month price was first set for the month.';
COMMENT ON COLUMN public.card_month_supplier_prices.updated_at IS
  '0244: the last change of the price, the unit, the line, the reason or the note.';

ALTER TABLE public.card_month_supplier_prices ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_card_month_supplier_prices ON public.card_month_supplier_prices
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.card_month_supplier_prices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.card_month_supplier_prices TO authenticated;

-- ===========================================================================
-- B. The card events gain «سعر الشهر»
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
      'month_invoiced', 'month_uninvoiced',
      'month_supplier_invoiced', 'month_supplier_uninvoiced',
      'month_supplier_figures_set', 'month_supplier_figures_cleared',
      'month_supplier_hours_received', 'month_supplier_hours_withdrawn',
      'month_supplier_delivered', 'month_supplier_undelivered',
      'month_supplier_price_set', 'month_supplier_price_changed', 'month_supplier_price_cleared'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236 / 0239 / 0242 / 0244: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}), since 0236 the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) and, since 0239, the supplier invoice (month_supplier_invoiced {month, month_id, invoice_id, invoice_number, lessor_id, owner_class, amount and, since 0244, month_price}, month_supplier_uninvoiced {month, month_id, invoice_id, invoice_number, amount, via: removed | invoice_deleted}) and «ساعات المورد» (month_supplier_figures_set {month, month_id, hours, days, additional_hours, additional_days, reason, target_month_id, target_equipment_code, the four deducted_, their old_ values, old_reason, old_target_month_id, old_note, the client_ figures, note}, month_supplier_figures_cleared {month, month_id, the old_ figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client_ figures, note}; on the unit that receives a «تعويض معدة اخرى»: month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, hours, days, additional_hours, additional_days, their old_ values, note} and month_supplier_hours_withdrawn {month, month_id, from_month_id, from_equipment_code, the four, via: changed | cleared | source_deleted}), since 0242 «تم التسليم» (month_supplier_delivered {month, month_id, lessor_id, owner_class}, month_supplier_undelivered {month, month_id, delivered_at, delivered_by}) and, since 0244, «سعر الشهر» (month_supplier_price_set / month_supplier_price_changed {month, month_id, price, old_price, po_price, rate_unit, reason, old_reason, note, old_note, supplier_line_id, supplier_po_id, supplier_po_number}, month_supplier_price_cleared {month, month_id, old_price, old_rate_unit, old_reason, old_note, po_price, rate_unit, supplier_line_id, note}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

-- ===========================================================================
-- C. The supplier invoice line freezes «سعر الشهر»
-- ===========================================================================
-- NULL on every existing line (no month price existed): the readers take
-- price / amount_basic for them.
ALTER TABLE public.supplier_invoice_lines
  ADD COLUMN po_price numeric(12, 2),
  ADD COLUMN month_price numeric(12, 2),
  ADD COLUMN month_price_reason text,
  ADD COLUMN amount_basic_at_po_price numeric(14, 2),
  ADD CONSTRAINT supplier_invoice_lines_month_price_check CHECK (
    (month_price IS NULL AND month_price_reason IS NULL)
    OR (month_price > 0
        AND month_price_reason IN ('early_payment', 'other')
        AND po_price IS NOT NULL
        AND month_price < po_price
        AND month_price = price
        AND amount_basic_at_po_price IS NOT NULL)
  );

COMMENT ON COLUMN public.supplier_invoice_lines.po_price IS
  '0244: the PO line''s price at the moment the month was added (sales_card_months.supplier_po_price); NULL on lines added before 0244, whose price is the PO price.';
COMMENT ON COLUMN public.supplier_invoice_lines.month_price IS
  '0244: «سعر الشهر» applied to the month at the moment it was added (then equal to price, strictly below po_price); NULL = the PO price.';
COMMENT ON COLUMN public.supplier_invoice_lines.month_price_reason IS
  '0244: the reason of month_price (early_payment | other); NULL with it.';
COMMENT ON COLUMN public.supplier_invoice_lines.amount_basic_at_po_price IS
  '0244: the basic due at po_price at the moment the month was added (sales_card_months.supplier_due_basic_at_po_price; equal to amount_basic without a month price); NULL on lines added before 0244 (= amount_basic).';

-- ===========================================================================
-- D. The writer
-- ===========================================================================

-- The card's CURRENT supplier line (internal): the line of its latest
-- supplier PO, the order of sales_equipment_cards (0189: created_at DESC,
-- id DESC).
CREATE FUNCTION public.card_current_supplier_line(p_card_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT sl.id
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = p_card_id
  ORDER BY sp.created_at DESC, sp.id DESC
  LIMIT 1
$$;

COMMENT ON FUNCTION public.card_current_supplier_line(uuid) IS
  '0244: internal — the id of a card''s current supplier PO line (the line of its latest supplier PO, created_at DESC, id DESC: the line sales_equipment_cards prices the card with), else NULL. Used by set_card_month_supplier_price and the PO line guard. Not callable by clients.';

REVOKE ALL ON FUNCTION public.card_current_supplier_line(uuid) FROM PUBLIC, anon, authenticated;

-- set_card_month_supplier_price: «سعر الشهر», purchasing only. A price
-- strictly below the PO line's, in its unit, with a reason; NULL clears.
CREATE FUNCTION public.set_card_month_supplier_price(
  p_month_id uuid,
  p_price numeric,
  p_reason text,
  p_note text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_line_id uuid;
  v_month public.equipment_card_months%ROWTYPE;
  v_line record;
  v_owner text;
  v_old public.card_month_supplier_prices%ROWTYPE;
  v_has_old boolean;
  v_number text;
  v_clear boolean := p_price IS NULL;
  v_price numeric(12, 2);
  v_reason text := NULLIF(btrim(p_reason), '');
  v_note text := NULLIF(btrim(p_note), '');
BEGIN
  -- auth.uid() and purchasing.manage (purchasing_manage_required).
  PERFORM public.assert_purchasing_manage();

  SELECT m.equipment_card_id INTO v_card_id
  FROM public.equipment_card_months m
  WHERE m.id = p_month_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found'
      USING ERRCODE = 'P0002',
            DETAIL = COALESCE(p_month_id::text, '');
  END IF;

  -- The price: above 0 after rounding to halalas, at most the column's
  -- limit; and the reason from the list. Clearing needs neither.
  IF NOT v_clear THEN
    IF p_price = 'NaN'::numeric OR p_price <= 0 OR p_price > 9999999999.99 THEN
      RAISE EXCEPTION 'supplier_month_price_invalid'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month price is a number above 0, excluding VAT.';
    END IF;
    v_price := round(p_price, 2);
    IF v_price <= 0 THEN
      RAISE EXCEPTION 'supplier_month_price_invalid'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month price is a number above 0, excluding VAT.';
    END IF;
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'supplier_month_price_reason_required'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'Choose the reason: early_payment or other.';
    END IF;
    IF v_reason NOT IN ('early_payment', 'other') THEN
      RAISE EXCEPTION 'supplier_month_price_reason_invalid'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The reason is early_payment or other.';
    END IF;
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note'
      USING ERRCODE = '22023',
            DETAIL = p_month_id::text;
  END IF;

  -- Lock order: the card's current supplier line (FOR SHARE: a change of its
  -- price or unit waits, and its guard then sees this month price), then
  -- the card, then the month record (card before month, as 0239's writers),
  -- then the month price row. update_supplier_po_equipment locks its line
  -- before its triggers may touch the card, so the line comes first here
  -- too.
  v_line_id := public.card_current_supplier_line(v_card_id);
  IF v_line_id IS NOT NULL THEN
    PERFORM 1 FROM public.supplier_po_equipment sl WHERE sl.id = v_line_id FOR SHARE;
  END IF;
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = v_card_id FOR UPDATE;

  SELECT * INTO v_month
  FROM public.equipment_card_months m
  WHERE m.id = p_month_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found'
      USING ERRCODE = 'P0002',
            DETAIL = p_month_id::text;
  END IF;
  -- The record moved to another card, or the card got another supplier
  -- line, between the first read and the locks.
  IF v_month.equipment_card_id IS DISTINCT FROM v_card_id
     OR public.card_current_supplier_line(v_card_id) IS DISTINCT FROM v_line_id THEN
    RAISE EXCEPTION 'supplier_month_price_busy'
      USING ERRCODE = '40001',
            DETAIL = p_month_id::text,
            HINT = 'The unit''s purchase order changed meanwhile: try again.';
  END IF;

  SELECT * INTO v_old
  FROM public.card_month_supplier_prices p
  WHERE p.card_month_id = p_month_id
  FOR UPDATE;
  v_has_old := FOUND;

  -- Frozen once the month is on a supplier invoice, both ways.
  v_number := public.card_month_supplier_invoice_number(p_month_id);
  IF v_number IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_month_price_invoiced'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'The month is on the supplier invoice ' || v_number || ': take it off the invoice first.';
  END IF;

  -- The current supplier line, its PO and the unit's ownership.
  SELECT sl.price, sl.rate_unit, sl.supplier_po_id, sp.po_number, sp.is_internal, sp.owner_class
  INTO v_line
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  WHERE sl.id = v_line_id;

  IF v_clear THEN
    -- Back to the PO price. Nothing to clear: no change. A month price
    -- that no longer applies (a newer PO line, another unit) can always be
    -- cleared.
    IF NOT v_has_old THEN
      RETURN false;
    END IF;
    DELETE FROM public.card_month_supplier_prices p WHERE p.card_month_id = p_month_id;
    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_supplier_price_cleared',
      jsonb_build_object(
        'month', v_month.month,
        'month_id', v_month.id,
        'old_price', v_old.price,
        'old_rate_unit', v_old.rate_unit,
        'old_reason', v_old.reason,
        'old_note', v_old.note,
        'po_price', v_line.price,
        'rate_unit', v_line.rate_unit,
        'supplier_line_id', v_line_id,
        'note', v_note
      )
    );
    RETURN true;
  END IF;

  -- Only a supplier's unit, on a supplier PO line with a price.
  SELECT e.ownership_status INTO v_owner
  FROM public.equipment_cards c
  JOIN public.equipment e ON e.id = c.equipment_id
  WHERE c.id = v_card_id;
  IF v_owner = 'alazani' THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An owned unit has no supplier price.';
  END IF;
  IF v_line_id IS NULL THEN
    RAISE EXCEPTION 'card_month_no_supplier_po'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'The unit is on no supplier purchase order.';
  END IF;
  IF v_line.is_internal OR v_line.owner_class = 'alazani' THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An internal purchase order has no supplier price.';
  END IF;
  IF v_line.price IS NULL THEN
    RAISE EXCEPTION 'card_month_supplier_unpriced'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'The unit''s purchase order line has no price yet.';
  END IF;
  -- «فقط ينقص»: strictly below the PO line's price, in its unit.
  IF v_price >= v_line.price THEN
    RAISE EXCEPTION 'supplier_month_price_not_lower'
      USING ERRCODE = '22023',
            DETAIL = p_month_id::text,
            HINT = 'The month price must be below the purchase order price ' || v_line.price::text || '.';
  END IF;

  -- A repeat changes nothing (no event).
  IF v_has_old
     AND v_old.price = v_price
     AND v_old.rate_unit = v_line.rate_unit
     AND v_old.supplier_line_id IS NOT DISTINCT FROM v_line_id
     AND v_old.po_price = v_line.price
     AND v_old.reason = v_reason
     AND v_old.note IS NOT DISTINCT FROM v_note THEN
    RETURN false;
  END IF;

  INSERT INTO public.card_month_supplier_prices AS t (
    card_month_id, price, rate_unit, supplier_line_id, po_price, reason, note, created_by, updated_by
  )
  VALUES (
    p_month_id, v_price, v_line.rate_unit, v_line_id, v_line.price, v_reason, v_note, auth.uid(), auth.uid()
  )
  ON CONFLICT (card_month_id) DO UPDATE
    SET price = EXCLUDED.price,
        rate_unit = EXCLUDED.rate_unit,
        supplier_line_id = EXCLUDED.supplier_line_id,
        po_price = EXCLUDED.po_price,
        reason = EXCLUDED.reason,
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by;

  PERFORM public.record_equipment_card_event(
    v_month.equipment_card_id,
    CASE WHEN v_has_old THEN 'month_supplier_price_changed' ELSE 'month_supplier_price_set' END,
    jsonb_build_object(
      'month', v_month.month,
      'month_id', v_month.id,
      'price', v_price,
      'old_price', v_old.price,
      'po_price', v_line.price,
      'rate_unit', v_line.rate_unit,
      'reason', v_reason,
      'old_reason', v_old.reason,
      'note', v_note,
      'old_note', v_old.note,
      'supplier_line_id', v_line_id,
      'supplier_po_id', v_line.supplier_po_id,
      'supplier_po_number', v_line.po_number
    )
  );
  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) IS
  '0244: «سعر الشهر» — sets purchasing''s lower supplier price of one month record (owner 2026-12-13, «فقط ينقص»): p_price excluding VAT in the card''s current supplier PO line''s unit, above 0 after rounding to 2 decimals and at most 9999999999.99 (supplier_month_price_invalid), strictly below that line''s price (supplier_month_price_not_lower), with p_reason early_payment | other (supplier_month_price_reason_required, supplier_month_price_reason_invalid) and an optional p_note (over 500: invalid_note). p_price NULL clears it (back to the PO price; nothing to clear: no change). Refuses an unknown record (card_month_not_found), an owned unit or an internal / alazani PO (card_month_owned), a unit with no supplier line (card_month_no_supplier_po) or an unpriced line (card_month_supplier_unpriced) when setting, and a month on a supplier invoice both ways (supplier_month_price_invoiced). Locks the card''s current supplier line (FOR SHARE), the card, the month record, then the row (supplier_month_price_busy, 40001, if the line or the record''s card changed meanwhile). Every refusal carries DETAIL = the month record id. A repeat is no change. Records month_supplier_price_set / month_supplier_price_changed {month, month_id, price, old_price, po_price, rate_unit, reason, old_reason, note, old_note, supplier_line_id, supplier_po_id, supplier_po_number} or month_supplier_price_cleared {month, month_id, old_price, old_rate_unit, old_reason, old_note, po_price, rate_unit, supplier_line_id, note} on the card. The PO, the other months, the client side, the month''s status and «ساعات المورد» are not touched; the additional amount stays the PO line''s. Needs purchasing.manage. Returns whether anything changed.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) TO authenticated;

-- ===========================================================================
-- E. The PO line guard
-- ===========================================================================
-- A change of the price or the unit of a card's CURRENT supplier line that
-- would leave a month price (of a month not on a supplier invoice) no
-- longer strictly lower, or in another unit, is refused: purchasing clears
-- the month price first. A month price that did not apply before the change
-- (another unit already) does not block it.
CREATE FUNCTION public.guard_supplier_line_month_price()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month_id uuid;
BEGIN
  IF NEW.price IS NOT DISTINCT FROM OLD.price
     AND NEW.rate_unit IS NOT DISTINCT FROM OLD.rate_unit THEN
    RETURN NEW;
  END IF;
  IF NEW.equipment_card_id IS NULL
     OR public.card_current_supplier_line(NEW.equipment_card_id) IS DISTINCT FROM NEW.id THEN
    RETURN NEW;
  END IF;

  SELECT p.card_month_id INTO v_month_id
  FROM public.card_month_supplier_prices p
  JOIN public.equipment_card_months m ON m.id = p.card_month_id
  WHERE m.equipment_card_id = NEW.equipment_card_id
    AND NOT EXISTS (
      SELECT 1 FROM public.supplier_invoice_lines l WHERE l.card_month_id = p.card_month_id
    )
    -- It applied before the change ...
    AND OLD.price IS NOT NULL
    AND p.rate_unit = OLD.rate_unit
    AND p.price < OLD.price
    -- ... and would not after it.
    AND NOT (NEW.price IS NOT NULL AND p.rate_unit = NEW.rate_unit AND p.price < NEW.price)
  ORDER BY m.month, p.card_month_id
  LIMIT 1;

  IF v_month_id IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_month_price_conflict'
      USING ERRCODE = '55000',
            DETAIL = v_month_id::text,
            HINT = 'A month of this unit has a lower month price: clear it first, or keep the price above it in the same unit.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_line_month_price() IS
  '0244: BEFORE UPDATE OF price, rate_unit trigger of supplier_po_equipment — when the row is its card''s current supplier line (card_current_supplier_line), refuses a change of its price or unit that would leave a «سعر الشهر» (card_month_supplier_prices) of a month of the card not on a supplier invoice, which applied before the change (same unit, strictly lower), no longer strictly lower in the same unit: supplier_month_price_conflict (55000, DETAIL = the first such month record id). Raising the price, or a change that leaves every month price strictly lower, passes. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_supplier_line_month_price() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_po_equipment_month_price_guard
  BEFORE UPDATE OF price, rate_unit ON public.supplier_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_line_month_price();

-- ===========================================================================
-- F. The hours views read «سعر الشهر»
-- ===========================================================================

-- F1. sales_card_months: 0239 verbatim but for the supplier price (mp) and
-- nine trailing columns.
CREATE OR REPLACE VIEW public.sales_card_months
WITH (security_invoker = true)
AS
SELECT
  -- The record.
  m.id,
  m.month,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
  sc.supplier_rate_unit,
  -- The amounts.
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END.
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(m.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, m.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (m.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((m.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (m.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = m.equipment_card_id
 AND h.month = m.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = m.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(m.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < m.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_months IS
  '0172/0185/0189/0225/0227/0235/0237/0239/0244: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (since 0237 the line''s own, sales_equipment_cards.supplier_additional_shift_amount; 0235 read the PO''s), read in that line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line with no amount, not an owned unit). Since 0239 the SUPPLIER side reads «ساعات المورد»: supplier_due, supplier_due_basic, supplier_due_additional (and so margin and supplier_due_total) and supplier_additional_missing use the supplier figures — the month''s supplier invoice line''s once it is on one (and then its frozen amount_basic / amount_additional, supplier_additional_missing false), else purchasing''s card_month_supplier_figures or the client''s plus what other units moved to the month («تعويض معدة اخرى»: the deducted_ figures of the rows whose target_card_month_id is the month), column by column; the client columns are unchanged; eighteen trailing columns supplier_hours, supplier_days, supplier_additional_hours, supplier_additional_days (those figures), supplier_figures_set (purchasing typed its own), supplier_figures_differ (any of the four differs from the client''s), supplier_figures_note, supplier_figures_updated_by, supplier_figures_updated_at, supplier_invoiced (on a supplier invoice), supplier_figures_reason («سبب الخصم»: fine | other_unit), supplier_transfer_target_month_id and supplier_transfer_target_code (the unit the deduction went to), supplier_received_hours, supplier_received_days, supplier_received_additional_hours, supplier_received_additional_days (what other units moved to it, NULL when nothing) and supplier_received_from (their codes). Nothing is stored. security_invoker. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row).';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- F2. sales_card_month_slots: 0239 verbatim but for the same supplier price
-- and the same nine trailing columns.
CREATE OR REPLACE VIEW public.sales_card_month_slots
WITH (security_invoker = true)
AS
SELECT
  -- The slot (a stable id for a list row) and the record, when any.
  sc.card_id::text || ':' || to_char(g.month, 'YYYY-MM') AS slot_id,
  g.month,
  (m.id IS NOT NULL) AS recorded,
  m.id AS month_id,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
  sc.supplier_rate_unit,
  -- The amounts (NULL while not recorded).
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END (NULL figures while not
  -- recorded; display_status pending).
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    WHEN m.id IS NULL THEN 'pending'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(g.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).
  pn.note AS pending_note,
  -- 0232: the entry movement of the card, for the link on the unit code.
  sc.entry_log_id,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount
FROM public.sales_equipment_cards sc
CROSS JOIN LATERAL (
  SELECT s::date AS month
  FROM generate_series(
    -- 0189: the months of the card's VISIT — from the Saudi month of its
    -- entry (the month the card was created when the entry is not visible)
    -- to the smaller of the month of its exit and the current month.
    date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, g.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (g.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((g.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (g.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = sc.card_id
 AND h.month = g.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
-- 0232: a month without a record may carry a note of its own.
LEFT JOIN public.equipment_card_month_notes pn
  ON pn.equipment_card_id = sc.card_id
 AND pn.month = g.month
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = g.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(g.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN m.id IS NULL THEN NULL
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < g.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_month_slots IS
  '0172/0185/0189/0225/0227/0232/0235/0237/0239/0244: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id; since 0239 the supplier side reads «ساعات المورد» as in sales_card_months, with the same eighteen trailing columns supplier_hours … supplier_received_from after supplier_additional_missing (NULL figures and false marks while not recorded). Feeds the hours page''s project panel. security_invoker as sales_card_months. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row).';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- G. The readers
-- ===========================================================================

-- G1. supplier_invoice_attach_months: 0239 verbatim plus the four frozen
-- «سعر الشهر» columns of the line and month_price in the event.
CREATE OR REPLACE FUNCTION public.supplier_invoice_attach_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.supplier_invoices%ROWTYPE;
  v_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_po record;
  v_found integer;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_invoice FROM public.supplier_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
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
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_already_supplier_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'This month is already on a supplier invoice.';
    END IF;
    -- Approved hours: ready, or invoiced to the client (0236). The client
    -- status is read only, never changed here.
    IF v_month.status NOT IN ('ready', 'invoiced') THEN
      RAISE EXCEPTION 'card_month_not_approved'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Only a month whose hours are approved can be put on a supplier invoice.';
    END IF;

    -- The figures and the supplier amounts as the hours page shows them now.
    SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
    IF v_row.owned IS TRUE THEN
      RAISE EXCEPTION 'card_month_owned'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'An owned unit has no supplier invoice.';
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
              HINT = 'An internal purchase order has no supplier invoice.';
    END IF;
    IF v_po.lessor_id IS DISTINCT FROM v_invoice.lessor_id
       OR v_po.owner_class IS DISTINCT FROM v_invoice.owner_class THEN
      RAISE EXCEPTION 'supplier_invoice_party_mismatch'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Every unit of a supplier invoice is on a purchase order of the invoice''s party.';
    END IF;
    -- Owner 2026-12-12 «تنتظر الاعتماد»: a unit on a draft PO waits.
    IF v_po.approval_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'supplier_po_not_approved'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit''s purchase order is a draft: approve it first.';
    END IF;
    -- Owner 2026-12-12 «المانع الوحيد هو عدم وجود كرت التحضير»: of the client
    -- holds, only «لا يوجد كرت تحضير» blocks the supplier invoice too.
    IF v_row.hold_reason_code = 'no_timesheet' THEN
      RAISE EXCEPTION 'card_month_no_timesheet'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The month is held for a missing timesheet.';
    END IF;

    IF v_row.supplier_due_basic IS NULL THEN
      RAISE EXCEPTION 'card_month_supplier_unpriced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit has no usable supplier price for this month.';
    END IF;
    IF v_row.supplier_additional_missing IS TRUE OR v_row.supplier_due_additional IS NULL THEN
      RAISE EXCEPTION 'supplier_additional_amount_missing'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The additional work of this month has no supplier additional amount.';
    END IF;

    INSERT INTO public.supplier_invoice_lines (
      invoice_id, card_month_id, equipment_card_id, month,
      equipment_id, equipment_code, company_id, project_id,
      supplier_po_id, supplier_line_id, supplier_po_number,
      rate_unit, price, standard_hours,
      hours, days, additional_hours, additional_days, additional_amount,
      amount_basic, amount_additional, amount, created_by,
      po_price, month_price, month_price_reason, amount_basic_at_po_price
    )
    VALUES (
      p_invoice_id, v_month.id, v_month.equipment_card_id, v_month.month,
      v_row.equipment_id, v_row.equipment_code, v_row.company_id, v_row.project_id,
      v_row.supplier_po_id, v_row.supplier_line_id, v_row.supplier_po_number,
      v_row.supplier_rate_unit, v_row.supplier_price, v_row.effective_standard_hours,
      -- «ساعات المورد»: the supplier's figures (purchasing's or the client's
      -- plus what other units moved to the month).
      v_row.supplier_hours, v_row.supplier_days, v_row.supplier_additional_hours, v_row.supplier_additional_days,
      v_row.supplier_additional_amount,
      v_row.supplier_due_basic, v_row.supplier_due_additional,
      v_row.supplier_due_basic + v_row.supplier_due_additional,
      auth.uid(),
      -- 0244: «سعر الشهر» frozen — the PO line's price, the month price the
      -- due used (its reason) and the basic due at the PO price.
      v_row.supplier_po_price,
      CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_price END,
      CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_month_price_reason END,
      v_row.supplier_due_basic_at_po_price
    );

    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_supplier_invoiced',
      jsonb_build_object(
        'month', v_month.month,
        'month_id', v_month.id,
        'invoice_id', p_invoice_id,
        'invoice_number', v_invoice.invoice_number,
        'lessor_id', v_invoice.lessor_id,
        'owner_class', v_invoice.owner_class,
        'amount', v_row.supplier_due_basic + v_row.supplier_due_additional,
        'month_price', CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_price END
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) IS
  '0239 / 0244: internal — puts month records on a supplier invoice: a non-empty list of distinct ids (invalid_items), each existing (card_month_not_found), on no supplier invoice yet (card_month_already_supplier_invoiced), approved — ready, or invoiced to the client (card_month_not_approved) —, not an owned unit nor on an internal PO (card_month_owned), with a supplier line (card_month_no_supplier_po) of a PO of the invoice''s party (supplier_invoice_party_mismatch) that is APPROVED (supplier_po_not_approved), not held from client invoicing for a missing timesheet (hold reason no_timesheet: card_month_no_timesheet; the other hold reasons do not matter), with a computable supplier due (card_month_supplier_unpriced) and its additional part covered (supplier_additional_amount_missing); every per-month refusal carries DETAIL = the record id. Locks the cards then the months; writes the frozen line from sales_card_months (supplier_due_basic, supplier_due_additional, their total, the supplier price and unit, the effective standard hours, the additional amount, the SUPPLIER figures supplier_hours / supplier_days / supplier_additional_hours / supplier_additional_days — «ساعات المورد», else the client''s) and records month_supplier_invoiced; the month''s status is not touched. Returns the count. Not callable by clients. Since 0244 the line also freezes «سعر الشهر»: po_price (supplier_po_price), month_price and month_price_reason (when supplier_month_price_applied; price is then the month price) and amount_basic_at_po_price (supplier_due_basic_at_po_price); month_supplier_invoiced carries month_price.';

REVOKE ALL ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- G2. supplier_invoice_waiting_units: 0239 verbatim plus nine trailing
-- columns. Its RETURNS TABLE grows, which CREATE OR REPLACE cannot do: it is
-- dropped and created again in this transaction (no view or function body
-- depends on it), with the same arguments, defaults, grants and every
-- existing column in its name, type and place.
DROP FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid);

CREATE FUNCTION public.supplier_invoice_waiting_units(
  p_month date,
  p_lessor_id uuid DEFAULT NULL,
  p_owner_class text DEFAULT NULL,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL
)
RETURNS TABLE (
  card_month_id uuid,
  card_id uuid,
  month date,
  lessor_id uuid,
  owner_class text,
  party_name text,
  party_contact_person text,
  party_contact_number text,
  equipment_id uuid,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  equipment_chassis_number text,
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  contractor_equipment_code text,
  supplier_po_id uuid,
  supplier_po_number text,
  supplier_po_approval_status text,
  supplier_line_id uuid,
  status text,
  display_status text,
  hold_reason_code text,
  hold_reason_name_ar text,
  hold_reason_name_en text,
  hold_note text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  supplier_hours numeric,
  supplier_days numeric,
  supplier_additional_hours numeric,
  supplier_additional_days numeric,
  supplier_figures_set boolean,
  supplier_figures_differ boolean,
  supplier_figures_note text,
  supplier_figures_updated_at timestamptz,
  supplier_figures_updated_by_name text,
  supplier_figures_reason text,
  supplier_transfer_target_month_id uuid,
  supplier_transfer_target_code text,
  supplier_received_hours numeric,
  supplier_received_days numeric,
  supplier_received_additional_hours numeric,
  supplier_received_additional_days numeric,
  supplier_received_from text,
  supplier_price numeric,
  supplier_rate_unit text,
  standard_hours integer,
  supplier_additional_amount numeric,
  supplier_due_basic numeric,
  supplier_due_additional numeric,
  supplier_due_total numeric,
  blocked_reason text,
  supplier_invoice_id uuid,
  supplier_invoice_number text,
  invoiced_amount numeric,
  -- 0244: «سعر الشهر», at the END.
  supplier_po_price numeric,
  supplier_month_price numeric,
  supplier_month_price_reason text,
  supplier_month_price_note text,
  supplier_month_price_applied boolean,
  supplier_month_price_updated_at timestamptz,
  supplier_month_price_updated_by_name text,
  supplier_due_basic_at_po_price numeric,
  supplier_month_discount numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    s.id,
    s.card_id,
    s.month,
    sp.lessor_id,
    sp.owner_class,
    -- The lessor's name, else the owner class key (the screen names it).
    COALESCE(ls.name, sp.owner_class),
    ls.contact_person,
    ls.contact_number,
    s.equipment_id,
    s.equipment_code,
    s.equipment_type,
    s.equipment_plate_number,
    s.equipment_chassis_number,
    s.company_id,
    s.company_name_ar,
    s.company_name_en,
    s.project_id,
    s.project_name_ar,
    s.project_name_en,
    s.contractor_equipment_code,
    s.supplier_po_id,
    s.supplier_po_number,
    sp.approval_status,
    s.supplier_line_id,
    s.status,
    s.display_status,
    s.hold_reason_code,
    s.hold_reason_name_ar,
    s.hold_reason_name_en,
    s.hold_note,
    -- The client's figures, then the supplier's («ساعات المورد», with what
    -- other units moved to it) and purchasing's note, for the mark on a unit
    -- whose figures differ.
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
    sfn.full_name,
    -- «سبب الخصم», the unit this month's deduction went to, and what it
    -- received from other units («تعويض معدة اخرى»), for the hover text.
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
    -- A month already on a supplier invoice is done: no reason.
    CASE
      WHEN sil.id IS NULL THEN public.supplier_invoice_blocked_reason(
        s.status, sp.approval_status, s.hold_reason_code,
        s.supplier_due_basic, s.supplier_due_additional, s.supplier_additional_missing
      )
    END,
    si.id,
    si.invoice_number,
    sil.amount,
    -- 0244: the PO price, purchasing's month price (reason, note, when, by
    -- whom), whether the due uses it, the basic due at the PO price and the
    -- discount (the statement's negative row).
    s.supplier_po_price,
    s.supplier_month_price,
    s.supplier_month_price_reason,
    s.supplier_month_price_note,
    s.supplier_month_price_applied,
    s.supplier_month_price_updated_at,
    smn.full_name,
    s.supplier_due_basic_at_po_price,
    s.supplier_month_discount
  FROM public.sales_card_months s
  JOIN public.supplier_pos sp ON sp.id = s.supplier_po_id
  LEFT JOIN public.lessors ls ON ls.id = sp.lessor_id
  LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = s.id
  LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
  LEFT JOIN public.profile_names sfn ON sfn.id = s.supplier_figures_updated_by
  LEFT JOIN public.profile_names smn ON smn.id = s.supplier_month_price_updated_by
  WHERE s.month = date_trunc('month', p_month::timestamp)::date
    AND s.owned IS NOT TRUE
    AND s.supplier_line_id IS NOT NULL
    AND sp.owner_class IS DISTINCT FROM 'alazani'
    AND NOT sp.is_internal
    AND (p_lessor_id IS NULL OR sp.lessor_id = p_lessor_id)
    AND (p_owner_class IS NULL OR sp.owner_class = p_owner_class)
    AND (p_company_id IS NULL OR s.company_id = p_company_id)
    AND (p_project_id IS NULL OR s.project_id = p_project_id)
  ORDER BY s.equipment_code, s.id
$$;

COMMENT ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) IS
  '0239 / 0244: «بانتظار الفوترة» of the supplier invoices as ONE FLAT LIST (owner 2026-12-12, the second model): the unit-months of the Saudi work month of p_month whose card''s supplier PO belongs to a party — a lessor or an owner class (takween, third_party_f, third_party_partnership_b: «معدات تكوين و F و B تدخل»); owned units and internal / alazani POs left out —, optionally of one party (p_lessor_id or p_owner_class — also the rows of that party''s statement PDF and of the new-invoice page), one company and one project (NULL = all; PostgREST filters, order and range apply on top, e.g. the search by code or plate): the month record id, the card, the party (lessor_id, owner_class, party_name = the lessor''s name else the owner class key, the lessor''s contact person and number), the unit (code, type, plate, chassis), company, project, «ترقيم الشركة», the supplier PO (id, number, approval_status, line), the status and display_status with the client hold''s reason (code, names) and note when held, the CLIENT''s figures (hours, days, additional_hours, additional_days) and the SUPPLIER''s («ساعات المورد»: supplier_hours … supplier_additional_days — the supplier invoice line''s once on one, else purchasing''s or the client''s plus what other units moved to it) with supplier_figures_set, supplier_figures_differ (the mark), purchasing''s note, when and by whom, «سبب الخصم» (supplier_figures_reason: fine | other_unit), the unit the deduction went to (supplier_transfer_target_month_id, supplier_transfer_target_code) and what the month received from other units (supplier_received_hours … supplier_received_additional_days, supplier_received_from: their codes), the supplier price and unit, the effective standard hours, the supplier line''s additional amount, the supplier due (basic, additional, total), blocked_reason (NULL, not_approved, po_not_approved, no_timesheet, no_supplier_price or additional_missing — supplier_invoice_blocked_reason; NULL once on a supplier invoice) and the supplier invoice it is on (id, number, the frozen amount). Ordered by unit code. SECURITY INVOKER: the caller''s RLS (purchasing.view). Since 0244 «سعر الشهر»: supplier_price and the supplier dues follow the month''s effective price (sales_card_months), and nine trailing columns supplier_po_price, supplier_month_price, supplier_month_price_reason, supplier_month_price_note, supplier_month_price_applied, supplier_month_price_updated_at, supplier_month_price_updated_by_name, supplier_due_basic_at_po_price and supplier_month_discount (the statement shows the unit at the PO price and the discount as a negative row).';

REVOKE ALL ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
