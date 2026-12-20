-- ===========================================================================
-- 0261: «ايجار الشهر للاضافي» — a lower supplier additional rent for one
-- unit in one month, beside 0244's «ايجار الشهر»
-- ===========================================================================
-- Owner 2026-12-20, on «فواتير الموردين» › «خيارات» › «تعديل»: «واضف حقل
-- ايجار الاضافي, بيصير حقلين, ايجار الشهر وايجار الشهر للاضافي وينعكس على
-- الشهر نفسه لا على الPO». His answers:
--   1. The month's additional rent can only go DOWN: strictly lower than the
--      PO line's «ايجار الدوام الاضافي» (supplier_po_equipment.
--      additional_shift_amount, 0237) and above 0; refused when the line has
--      no additional amount.
--   2. ONE reason and ONE note shared by both fields.
-- Either price may be set alone; both NULL clears the month's row.
--
-- A. card_month_supplier_prices: price and po_price become nullable; new
--    additional_price (> 0, strictly below po_additional_amount) and
--    po_additional_amount (the line's amount when saved); a CHECK that at
--    least one of price / additional_price is set; the 0244 lower check is
--    widened to «price IS NULL OR price < po_price». reason / note stay
--    shared and required (NOT NULL) as before. No existing row changes (no
--    updated_at moves): ALTER only.
-- B. The writer set_card_month_supplier_price(month, price, additional_price,
--    reason, note) (purchasing.manage; 0244's locks and refusals) plus:
--    supplier_month_additional_invalid (NaN, 0 or below after rounding,
--    above 9999999999.99), supplier_month_additional_no_amount (the line has
--    no additional amount), supplier_month_additional_not_lower. Both NULL
--    clears. The events stay 0244's month_supplier_price_set / _changed /
--    _cleared, their payload gaining additional_price, old_additional_price,
--    po_additional_amount (old_additional_price on _cleared). 0244's
--    4-argument signature keeps working for the live screen until the new
--    one deploys: it keeps the stored additional price (and, when it clears
--    the price while an additional price stays, the stored reason and note).
-- C. supplier_invoice_lines gains po_additional_amount,
--    month_additional_price and amount_additional_at_po_price (NULL on every
--    existing line); 0244's line check is widened to them;
--    supplier_invoice_attach_months freezes them.
-- D. The 0244 PO line guard also watches additional_shift_amount: lowering
--    it to or below a month additional price of a month not on a supplier
--    invoice (or changing the unit) is refused with 0244's
--    supplier_month_price_conflict (the PO screen already maps it).
-- E. The hours views sales_card_months and sales_card_month_slots (0252
--    verbatim but for the additional): the month's EFFECTIVE supplier
--    additional amount ma.amount is the frozen month additional price of its
--    supplier invoice line once on one, else purchasing's month additional
--    price while in the current line's unit and strictly below its current
--    additional amount (and the unit is not owned), else the line's amount.
--    supplier_due_additional (so supplier_due_total, the margin, the waiting
--    list, the statement and the frozen line) and supplier_additional_amount
--    read it, as 0244 made supplier_price the effective price. Five trailing
--    columns: supplier_po_additional_amount, supplier_month_additional_price,
--    supplier_month_additional_applied, supplier_due_additional_at_po_price,
--    supplier_month_additional_discount.
-- F. supplier_dues_unit_months (0256 verbatim) passes the five through at
--    its END; supplier_invoice_waiting_units (0244) is DROPPED and re-created
--    with the five at the END, grants restated.
--
-- Stable tokens (none a substring of another): supplier_month_additional_invalid,
-- supplier_month_additional_no_amount, supplier_month_additional_not_lower;
-- 0244's tokens unchanged. Every refusal of a month carries DETAIL = the
-- month record id.
--
-- Rollout: apply before the screen that sends p_additional_price. Nothing
-- the live screens select disappears or changes type; the live dialog's
-- 4-argument call keeps working.
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*) FROM public.card_month_supplier_prices
--   WHERE additional_price IS NOT NULL;                        -- 0
--   SELECT count(*) FROM public.sales_card_months
--   WHERE supplier_month_additional_applied
--      OR supplier_month_additional_discount <> 0;             -- 0
-- ===========================================================================

-- ===========================================================================
-- A. The table
-- ===========================================================================
ALTER TABLE public.card_month_supplier_prices
  ALTER COLUMN price DROP NOT NULL,
  ALTER COLUMN po_price DROP NOT NULL,
  DROP CONSTRAINT card_month_supplier_prices_lower_check;

ALTER TABLE public.card_month_supplier_prices
  ADD COLUMN additional_price numeric(12, 2)
    CONSTRAINT card_month_supplier_prices_additional_price_check
      CHECK (additional_price IS NULL OR (additional_price > 0 AND additional_price <= 9999999999.99)),
  ADD COLUMN po_additional_amount numeric(12, 2),
  ADD CONSTRAINT card_month_supplier_prices_lower_check
    CHECK (price IS NULL OR (po_price IS NOT NULL AND price < po_price)),
  ADD CONSTRAINT card_month_supplier_prices_additional_lower_check
    CHECK (additional_price IS NULL OR (po_additional_amount IS NOT NULL AND additional_price < po_additional_amount)),
  ADD CONSTRAINT card_month_supplier_prices_some_price_check
    CHECK (price IS NOT NULL OR additional_price IS NOT NULL);

COMMENT ON COLUMN public.card_month_supplier_prices.price IS
  '0244 / 0261: «ايجار الشهر», excluding VAT, in rate_unit; above 0 and strictly below the PO line''s price; NULL since 0261 when only the additional is lowered.';
COMMENT ON COLUMN public.card_month_supplier_prices.po_price IS
  '0244 / 0261: the PO line''s price when saved (strictly above price when price is set). For the audit; the views compare with the line''s current price.';
COMMENT ON COLUMN public.card_month_supplier_prices.additional_price IS
  '0261: «ايجار الشهر للاضافي», excluding VAT, in rate_unit; above 0 and strictly below the PO line''s additional amount (additional_shift_amount); NULL = the line''s amount. Shares reason and note with price.';
COMMENT ON COLUMN public.card_month_supplier_prices.po_additional_amount IS
  '0261: the PO line''s additional amount when saved (strictly above additional_price). For the audit; the views compare with the line''s current amount.';

-- ===========================================================================
-- C. The supplier invoice line freezes «ايجار الشهر للاضافي»
-- ===========================================================================
-- NULL on every existing line (no month additional price existed): the
-- readers take amount_additional for them.
ALTER TABLE public.supplier_invoice_lines
  ADD COLUMN po_additional_amount numeric(12, 2),
  ADD COLUMN month_additional_price numeric(12, 2),
  ADD COLUMN amount_additional_at_po_price numeric(14, 2),
  DROP CONSTRAINT supplier_invoice_lines_month_price_check;

-- 0244's check, widened: the shared reason goes with either month price.
ALTER TABLE public.supplier_invoice_lines
  ADD CONSTRAINT supplier_invoice_lines_month_price_check CHECK (
    (month_price IS NULL AND month_additional_price IS NULL AND month_price_reason IS NULL)
    OR (month_price_reason IN ('early_payment', 'other')
        AND (month_price IS NOT NULL OR month_additional_price IS NOT NULL)
        AND (month_price IS NULL
             OR (month_price > 0
                 AND po_price IS NOT NULL
                 AND month_price < po_price
                 AND month_price = price
                 AND amount_basic_at_po_price IS NOT NULL))
        AND (month_additional_price IS NULL
             OR (month_additional_price > 0
                 AND po_additional_amount IS NOT NULL
                 AND month_additional_price < po_additional_amount
                 AND amount_additional_at_po_price IS NOT NULL)))
  );

COMMENT ON COLUMN public.supplier_invoice_lines.po_additional_amount IS
  '0261: the PO line''s additional amount at the moment the month was added (sales_card_months.supplier_po_additional_amount); NULL on lines added before 0261.';
COMMENT ON COLUMN public.supplier_invoice_lines.month_additional_price IS
  '0261: «ايجار الشهر للاضافي» applied to the month at the moment it was added (strictly below po_additional_amount); NULL = the PO line''s amount. Its reason is month_price_reason.';
COMMENT ON COLUMN public.supplier_invoice_lines.amount_additional_at_po_price IS
  '0261: the additional due at po_additional_amount at the moment the month was added (sales_card_months.supplier_due_additional_at_po_price; equal to amount_additional without a month additional price); NULL on lines added before 0261 (= amount_additional).';
COMMENT ON COLUMN public.supplier_invoice_lines.month_price_reason IS
  '0244 / 0261: the reason of month_price and / or month_additional_price (early_payment | other); NULL with both.';

-- ===========================================================================
-- B. The writer
-- ===========================================================================
-- set_card_month_supplier_price (5 arguments): «ايجار الشهر» and «ايجار
-- الشهر للاضافي», purchasing only. Each strictly below the PO line's own
-- figure, in its unit; one shared reason; both NULL clears.
CREATE FUNCTION public.set_card_month_supplier_price(
  p_month_id uuid,
  p_price numeric,
  p_additional_price numeric,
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
  v_clear boolean := p_price IS NULL AND p_additional_price IS NULL;
  v_price numeric(12, 2);
  v_additional numeric(12, 2);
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

  -- The prices: above 0 after rounding to halalas, at most the column's
  -- limit; and the reason from the list when either is set.
  IF p_price IS NOT NULL THEN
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
  END IF;
  IF p_additional_price IS NOT NULL THEN
    IF p_additional_price = 'NaN'::numeric OR p_additional_price <= 0
       OR p_additional_price > 9999999999.99 THEN
      RAISE EXCEPTION 'supplier_month_additional_invalid'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month additional price is a number above 0, excluding VAT.';
    END IF;
    v_additional := round(p_additional_price, 2);
    IF v_additional <= 0 THEN
      RAISE EXCEPTION 'supplier_month_additional_invalid'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month additional price is a number above 0, excluding VAT.';
    END IF;
  END IF;
  IF NOT v_clear THEN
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

  -- Lock order as 0244: the card's current supplier line (FOR SHARE), the
  -- card, the month record, then the month price row.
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
  SELECT sl.price, sl.rate_unit, sl.additional_shift_amount, sl.supplier_po_id,
         sp.po_number, sp.is_internal, sp.owner_class
  INTO v_line
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  WHERE sl.id = v_line_id;

  IF v_clear THEN
    -- Back to the PO line's figures. Nothing to clear: no change.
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
        'old_additional_price', v_old.additional_price,
        'old_rate_unit', v_old.rate_unit,
        'old_reason', v_old.reason,
        'old_note', v_old.note,
        'po_price', v_line.price,
        'po_additional_amount', v_line.additional_shift_amount,
        'rate_unit', v_line.rate_unit,
        'supplier_line_id', v_line_id,
        'note', v_note
      )
    );
    RETURN true;
  END IF;

  -- Only a supplier's unit, on a supplier PO line.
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
  -- «فقط ينقص»: each strictly below the line's own figure, in its unit.
  IF v_price IS NOT NULL THEN
    IF v_line.price IS NULL THEN
      RAISE EXCEPTION 'card_month_supplier_unpriced'
        USING ERRCODE = '55000',
              DETAIL = p_month_id::text,
              HINT = 'The unit''s purchase order line has no price yet.';
    END IF;
    IF v_price >= v_line.price THEN
      RAISE EXCEPTION 'supplier_month_price_not_lower'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month price must be below the purchase order price ' || v_line.price::text || '.';
    END IF;
  END IF;
  IF v_additional IS NOT NULL THEN
    IF v_line.additional_shift_amount IS NULL THEN
      RAISE EXCEPTION 'supplier_month_additional_no_amount'
        USING ERRCODE = '55000',
              DETAIL = p_month_id::text,
              HINT = 'The unit''s purchase order line has no additional shift amount.';
    END IF;
    IF v_additional >= v_line.additional_shift_amount THEN
      RAISE EXCEPTION 'supplier_month_additional_not_lower'
        USING ERRCODE = '22023',
              DETAIL = p_month_id::text,
              HINT = 'The month additional price must be below the purchase order additional amount '
                     || v_line.additional_shift_amount::text || '.';
    END IF;
  END IF;

  -- A repeat changes nothing (no event).
  IF v_has_old
     AND v_old.price IS NOT DISTINCT FROM v_price
     AND v_old.additional_price IS NOT DISTINCT FROM v_additional
     AND v_old.rate_unit = v_line.rate_unit
     AND v_old.supplier_line_id IS NOT DISTINCT FROM v_line_id
     AND v_old.po_price IS NOT DISTINCT FROM v_line.price
     AND v_old.po_additional_amount IS NOT DISTINCT FROM v_line.additional_shift_amount
     AND v_old.reason = v_reason
     AND v_old.note IS NOT DISTINCT FROM v_note THEN
    RETURN false;
  END IF;

  INSERT INTO public.card_month_supplier_prices AS t (
    card_month_id, price, additional_price, rate_unit, supplier_line_id, po_price,
    po_additional_amount, reason, note, created_by, updated_by
  )
  VALUES (
    p_month_id, v_price, v_additional, v_line.rate_unit, v_line_id, v_line.price,
    v_line.additional_shift_amount, v_reason, v_note, auth.uid(), auth.uid()
  )
  ON CONFLICT (card_month_id) DO UPDATE
    SET price = EXCLUDED.price,
        additional_price = EXCLUDED.additional_price,
        rate_unit = EXCLUDED.rate_unit,
        supplier_line_id = EXCLUDED.supplier_line_id,
        po_price = EXCLUDED.po_price,
        po_additional_amount = EXCLUDED.po_additional_amount,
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
      'additional_price', v_additional,
      'old_additional_price', v_old.additional_price,
      'po_price', v_line.price,
      'po_additional_amount', v_line.additional_shift_amount,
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

COMMENT ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, numeric, text, text) IS
  '0261: «ايجار الشهر» and «ايجار الشهر للاضافي» of one month record (owner 2026-12-20, «بيصير حقلين … وينعكس على الشهر نفسه لا على الPO»), purchasing only. p_price as 0244 (strictly below the card''s current supplier line''s price: supplier_month_price_not_lower; unpriced line: card_month_supplier_unpriced; invalid: supplier_month_price_invalid); p_additional_price excluding VAT in the same line''s unit, above 0 after rounding (supplier_month_additional_invalid) and strictly below the line''s additional_shift_amount (supplier_month_additional_not_lower; a line with none: supplier_month_additional_no_amount). Either may be set alone; ONE reason early_payment | other required when either is set (supplier_month_price_reason_required / _invalid) and one optional note (invalid_note over 500). Both NULL clears the row (nothing to clear: no change). 0244''s other refusals, locks (supplier_month_price_busy), the invoiced freeze (supplier_month_price_invoiced) and DETAIL = the month record id. Events month_supplier_price_set / _changed {…0244''s, additional_price, old_additional_price, po_additional_amount} and month_supplier_price_cleared {…0244''s, old_additional_price, po_additional_amount}. The PO and the other months are not touched. Needs purchasing.manage. Returns whether anything changed.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, numeric, text, text) TO authenticated;

-- 0244's 4-argument signature, kept for the live screen until the new one
-- deploys: it sets or clears the basic month price and KEEPS the stored
-- additional price; when it clears the price while an additional price
-- stays, the stored reason and note stay too.
CREATE OR REPLACE FUNCTION public.set_card_month_supplier_price(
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
  v_old public.card_month_supplier_prices%ROWTYPE;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old
  FROM public.card_month_supplier_prices p
  WHERE p.card_month_id = p_month_id;

  IF v_old.additional_price IS NULL THEN
    RETURN public.set_card_month_supplier_price(p_month_id, p_price, NULL::numeric, p_reason, p_note);
  END IF;
  IF p_price IS NULL THEN
    RETURN public.set_card_month_supplier_price(
      p_month_id, NULL::numeric, v_old.additional_price, v_old.reason, v_old.note
    );
  END IF;
  RETURN public.set_card_month_supplier_price(
    p_month_id, p_price, v_old.additional_price,
    COALESCE(NULLIF(btrim(p_reason), ''), v_old.reason), p_note
  );
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) IS
  '0244 / 0261: «ايجار الشهر» only — the 0244 signature kept for screens that do not send the additional: calls set_card_month_supplier_price(month, price, additional_price, reason, note) with the month''s stored additional price (none: NULL). Clearing the price while an additional price is stored keeps that additional price with its stored reason and note. Same permission (purchasing.manage), refusals, locks and events as the 5-argument writer. Returns whether anything changed.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_price(uuid, numeric, text, text) TO authenticated;

-- ===========================================================================
-- D. The PO line guard also watches the additional amount
-- ===========================================================================
-- 0244's body, plus: a change of the additional amount or the unit of a
-- card's CURRENT supplier line that would leave a month additional price
-- (of a month not on a supplier invoice) no longer strictly lower, or in
-- another unit, is refused with the same token.
CREATE OR REPLACE FUNCTION public.guard_supplier_line_month_price()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month_id uuid;
BEGIN
  IF NEW.price IS NOT DISTINCT FROM OLD.price
     AND NEW.rate_unit IS NOT DISTINCT FROM OLD.rate_unit
     AND NEW.additional_shift_amount IS NOT DISTINCT FROM OLD.additional_shift_amount THEN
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
    AND (
      -- The basic month price applied before the change and would not after.
      (p.price IS NOT NULL
       AND OLD.price IS NOT NULL
       AND p.rate_unit = OLD.rate_unit
       AND p.price < OLD.price
       AND NOT (NEW.price IS NOT NULL AND p.rate_unit = NEW.rate_unit AND p.price < NEW.price))
      OR
      -- The month additional price likewise (0261).
      (p.additional_price IS NOT NULL
       AND OLD.additional_shift_amount IS NOT NULL
       AND p.rate_unit = OLD.rate_unit
       AND p.additional_price < OLD.additional_shift_amount
       AND NOT (NEW.additional_shift_amount IS NOT NULL
                AND p.rate_unit = NEW.rate_unit
                AND p.additional_price < NEW.additional_shift_amount))
    )
  ORDER BY m.month, p.card_month_id
  LIMIT 1;

  IF v_month_id IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_month_price_conflict'
      USING ERRCODE = '55000',
            DETAIL = v_month_id::text,
            HINT = 'A month of this unit has a lower month price or month additional price: clear it first, or keep the line above it in the same unit.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_line_month_price() IS
  '0244 / 0261: BEFORE UPDATE OF price, rate_unit, additional_shift_amount trigger of supplier_po_equipment — when the row is its card''s current supplier line (card_current_supplier_line), refuses a change that would leave a «ايجار الشهر» or (0261) «ايجار الشهر للاضافي» (card_month_supplier_prices) of a month of the card not on a supplier invoice, which applied before the change (same unit, strictly lower than the line''s price / additional amount), no longer strictly lower in the same unit: supplier_month_price_conflict (55000, DETAIL = the first such month record id). Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_supplier_line_month_price() FROM PUBLIC, anon, authenticated;

DROP TRIGGER supplier_po_equipment_month_price_guard ON public.supplier_po_equipment;

CREATE TRIGGER supplier_po_equipment_month_price_guard
  BEFORE UPDATE OF price, rate_unit, additional_shift_amount ON public.supplier_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_line_month_price();

-- ===========================================================================
-- E. The hours views read «ايجار الشهر للاضافي»
-- ===========================================================================

-- E1. sales_card_months: 0252 verbatim but for the additional (ma) and five
-- trailing columns.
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
  ma.amount AS supplier_additional_amount,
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
  END AS supplier_month_discount,
  -- 0261: «ايجار الشهر للاضافي» at the END — the PO line's additional
  -- amount (the supplier invoice line's frozen one once on one), the stored
  -- month additional price (NULL when none), whether the dues use it, the
  -- additional due at the PO line's amount and the discount (that due minus
  -- supplier_due_additional: 0 without a month additional price).
  CASE
    WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_additional_amount, sc.supplier_additional_shift_amount)
    ELSE sc.supplier_additional_shift_amount
  END AS supplier_po_additional_amount,
  cmp.additional_price AS supplier_month_additional_price,
  ma.applied AS supplier_month_additional_applied,
  nd.supplier_due_additional_at_po_price,
  CASE
    WHEN nd.supplier_due_additional IS NULL OR nd.supplier_due_additional_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_additional_at_po_price - nd.supplier_due_additional
  END AS supplier_month_additional_discount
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
-- 0261: «ايجار الشهر للاضافي» — the supplier additional amount the month
-- uses (ma.amount): the frozen month additional price of its supplier
-- invoice line once on one; else purchasing's month additional price while
-- it is in the current PO line's unit and strictly below that line's current
-- additional amount (and the unit is not owned); else the line's amount.
-- ma.applied says whether a month additional price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE
      WHEN a.applied THEN COALESCE(sil.month_additional_price, cmp.additional_price)
      ELSE sc.supplier_additional_shift_amount
    END AS amount
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_additional_price IS NOT NULL
        ELSE cmp.additional_price IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.additional_price < sc.supplier_additional_shift_amount
      END,
      false
    ) AS applied
  ) a
) ma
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
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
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
        ma.amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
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
    END AS supplier_due_basic_at_po_price,
    -- 0261: the additional due at the PO line's amount whatever the month
    -- additional price (the line's frozen one once on a supplier invoice;
    -- amount_additional for a line added before 0261).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_additional_at_po_price, sil.amount_additional)
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional_at_po_price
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
  '0172/0185/0189/0225/0227/0235/0237/0239/0244/0261: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (since 0237 the line''s own, sales_equipment_cards.supplier_additional_shift_amount; 0235 read the PO''s), read in that line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line with no amount, not an owned unit). Since 0239 the SUPPLIER side reads «ساعات المورد»: supplier_due, supplier_due_basic, supplier_due_additional (and so margin and supplier_due_total) and supplier_additional_missing use the supplier figures — the month''s supplier invoice line''s once it is on one (and then its frozen amount_basic / amount_additional, supplier_additional_missing false), else purchasing''s card_month_supplier_figures or the client''s plus what other units moved to the month («تعويض معدة اخرى»: the deducted_ figures of the rows whose target_card_month_id is the month), column by column; the client columns are unchanged; eighteen trailing columns supplier_hours, supplier_days, supplier_additional_hours, supplier_additional_days (those figures), supplier_figures_set (purchasing typed its own), supplier_figures_differ (any of the four differs from the client''s), supplier_figures_note, supplier_figures_updated_by, supplier_figures_updated_at, supplier_invoiced (on a supplier invoice), supplier_figures_reason («سبب الخصم»: fine | other_unit), supplier_transfer_target_month_id and supplier_transfer_target_code (the unit the deduction went to), supplier_received_hours, supplier_received_days, supplier_received_additional_hours, supplier_received_additional_days (what other units moved to it, NULL when nothing) and supplier_received_from (their codes). Nothing is stored. security_invoker. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row). 0252: presence_days of an Al-Azani card counts only the site visits the card holds (equipment_card_visits), not every visit of the unit in the company and project; every other card unchanged. Since 0261 «ايجار الشهر للاضافي» (card_month_supplier_prices.additional_price): supplier_additional_amount is the month''s EFFECTIVE supplier additional amount — the frozen month additional price of its supplier invoice line once on one, else purchasing''s month additional price while in the current supplier line''s unit and strictly below that line''s current additional amount (not for an owned unit), else the line''s amount — and supplier_due_additional (so margin and supplier_due_total) is computed on it; supplier_additional_missing still reads the line''s amount. Five trailing columns: supplier_po_additional_amount, supplier_month_additional_price, supplier_month_additional_applied, supplier_due_additional_at_po_price (frozen once invoiced) and supplier_month_additional_discount.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- E2. sales_card_month_slots: 0252 verbatim but for the additional (ma) and
-- five trailing columns.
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
  ma.amount AS supplier_additional_amount,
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
  END AS supplier_month_discount,
  -- 0261: «ايجار الشهر للاضافي» at the END — the PO line's additional
  -- amount (the supplier invoice line's frozen one once on one), the stored
  -- month additional price (NULL when none), whether the dues use it, the
  -- additional due at the PO line's amount and the discount (that due minus
  -- supplier_due_additional: 0 without a month additional price).
  CASE
    WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_additional_amount, sc.supplier_additional_shift_amount)
    ELSE sc.supplier_additional_shift_amount
  END AS supplier_po_additional_amount,
  cmp.additional_price AS supplier_month_additional_price,
  ma.applied AS supplier_month_additional_applied,
  nd.supplier_due_additional_at_po_price,
  CASE
    WHEN nd.supplier_due_additional IS NULL OR nd.supplier_due_additional_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_additional_at_po_price - nd.supplier_due_additional
  END AS supplier_month_additional_discount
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
  WHERE sc.visits_count <= 1
  UNION
  -- 0252: a card of SEVERAL visits — the distinct union of each visit's
  -- months, from the month of its entry to the smaller of the month of its
  -- exit and the current month (a month between two visits is not one).
  SELECT s2::date
  FROM public.equipment_card_visits cv
  JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
  LEFT JOIN LATERAL (
    SELECT n.movement_type, n.recorded_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = lv.equipment_id
      AND n.movement_context = lv.movement_context
      AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) lx ON true
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s2
  WHERE sc.visits_count > 1
    AND cv.equipment_card_id = sc.card_id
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
-- 0261: «ايجار الشهر للاضافي» — the supplier additional amount the month
-- uses (ma.amount): the frozen month additional price of its supplier
-- invoice line once on one; else purchasing's month additional price while
-- it is in the current PO line's unit and strictly below that line's current
-- additional amount (and the unit is not owned); else the line's amount.
-- ma.applied says whether a month additional price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE
      WHEN a.applied THEN COALESCE(sil.month_additional_price, cmp.additional_price)
      ELSE sc.supplier_additional_shift_amount
    END AS amount
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_additional_price IS NOT NULL
        ELSE cmp.additional_price IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.additional_price < sc.supplier_additional_shift_amount
      END,
      false
    ) AS applied
  ) a
) ma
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
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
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
        ma.amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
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
    END AS supplier_due_basic_at_po_price,
    -- 0261: the additional due at the PO line's amount whatever the month
    -- additional price (the line's frozen one once on a supplier invoice;
    -- amount_additional for a line added before 0261).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_additional_at_po_price, sil.amount_additional)
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional_at_po_price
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
  '0172/0185/0189/0225/0227/0232/0235/0237/0239/0244/0261: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id; since 0239 the supplier side reads «ساعات المورد» as in sales_card_months, with the same eighteen trailing columns supplier_hours … supplier_received_from after supplier_additional_missing (NULL figures and false marks while not recorded). Feeds the hours page''s project panel. security_invoker as sales_card_months. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row). 0252: the months of a card of SEVERAL visits (an Al-Azani card, equipment_card_visits) are the distinct union of each visit''s months (from the month of its entry to the smaller of the month of its exit and the current month); presence_days of an Al-Azani card counts only the visits it holds. A card of one visit (every supplier card) reads as before. Since 0261 «ايجار الشهر للاضافي» (card_month_supplier_prices.additional_price): supplier_additional_amount is the month''s EFFECTIVE supplier additional amount — the frozen month additional price of its supplier invoice line once on one, else purchasing''s month additional price while in the current supplier line''s unit and strictly below that line''s current additional amount (not for an owned unit), else the line''s amount — and supplier_due_additional (so margin and supplier_due_total) is computed on it; supplier_additional_missing still reads the line''s amount. Five trailing columns: supplier_po_additional_amount, supplier_month_additional_price, supplier_month_additional_applied, supplier_due_additional_at_po_price (frozen once invoiced) and supplier_month_additional_discount.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- F. The supplier readers
-- ===========================================================================

-- F1. supplier_dues_unit_months: 0256 verbatim but for the five 0261 columns
-- (in both branches of base and at the END). supplier_dues_units returns
-- SETOF this view and follows it.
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
    -- 0261: «ايجار الشهر للاضافي».
    s.supplier_po_additional_amount,
    s.supplier_month_additional_price,
    s.supplier_month_additional_applied,
    s.supplier_due_additional_at_po_price,
    s.supplier_month_additional_discount,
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
    -- 0261: «ايجار الشهر للاضافي».
    sl.supplier_po_additional_amount,
    sl.supplier_month_additional_price,
    sl.supplier_month_additional_applied,
    sl.supplier_due_additional_at_po_price,
    sl.supplier_month_additional_discount,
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
  si.kind AS supplier_invoice_kind,
  -- 0261: «ايجار الشهر للاضافي», at the END.
  b.supplier_po_additional_amount,
  b.supplier_month_additional_price,
  b.supplier_month_additional_applied,
  b.supplier_due_additional_at_po_price,
  b.supplier_month_additional_discount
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

COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_month_additional_discount IS
  '0261: the additional due at the PO line''s amount minus supplier_due_additional (0 without a month additional price); the statement''s negative row for the additional.';

-- F2. supplier_invoice_attach_months: 0244 verbatim plus the three frozen
-- «ايجار الشهر للاضافي» columns, the shared reason and the event field.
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
      po_price, month_price, month_price_reason, amount_basic_at_po_price,
      po_additional_amount, month_additional_price, amount_additional_at_po_price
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
      -- 0261: the shared reason goes with either month price.
      CASE
        WHEN v_row.supplier_month_price_applied
          OR (v_row.supplier_month_additional_applied AND v_row.supplier_due_additional_at_po_price IS NOT NULL)
          THEN v_row.supplier_month_price_reason
      END,
      v_row.supplier_due_basic_at_po_price,
      -- 0261: «ايجار الشهر للاضافي» frozen — the PO line's additional amount,
      -- the month additional price the due used and the additional due at
      -- the PO line's amount.
      v_row.supplier_po_additional_amount,
      CASE
        WHEN v_row.supplier_month_additional_applied AND v_row.supplier_due_additional_at_po_price IS NOT NULL
          THEN v_row.supplier_additional_amount
      END,
      v_row.supplier_due_additional_at_po_price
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
        'month_price', CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_price END,
        'month_additional_price', CASE WHEN v_row.supplier_month_additional_applied THEN v_row.supplier_additional_amount END
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) IS
  '0239 / 0244 / 0261: internal — puts month records on a supplier invoice: a non-empty list of distinct ids (invalid_items), each existing (card_month_not_found), on no supplier invoice yet (card_month_already_supplier_invoiced), approved — ready, or invoiced to the client (card_month_not_approved) —, not an owned unit nor on an internal PO (card_month_owned), with a supplier line (card_month_no_supplier_po) of a PO of the invoice''s party (supplier_invoice_party_mismatch) that is APPROVED (supplier_po_not_approved), not held from client invoicing for a missing timesheet (hold reason no_timesheet: card_month_no_timesheet; the other hold reasons do not matter), with a computable supplier due (card_month_supplier_unpriced) and its additional part covered (supplier_additional_amount_missing); every per-month refusal carries DETAIL = the record id. Locks the cards then the months; writes the frozen line from sales_card_months (supplier_due_basic, supplier_due_additional, their total, the supplier price and unit, the effective standard hours, the additional amount, the SUPPLIER figures supplier_hours / supplier_days / supplier_additional_hours / supplier_additional_days — «ساعات المورد», else the client''s) and records month_supplier_invoiced; the month''s status is not touched. Returns the count. Not callable by clients. Since 0244 the line also freezes «سعر الشهر»: po_price (supplier_po_price), month_price and month_price_reason (when supplier_month_price_applied; price is then the month price) and amount_basic_at_po_price (supplier_due_basic_at_po_price); month_supplier_invoiced carries month_price. Since 0261 it also freezes «ايجار الشهر للاضافي»: po_additional_amount (supplier_po_additional_amount), month_additional_price (when supplier_month_additional_applied; additional_amount is then the month additional price), amount_additional_at_po_price (supplier_due_additional_at_po_price), and month_price_reason when either month price applies; month_supplier_invoiced carries month_additional_price.';

REVOKE ALL ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- F3. supplier_invoice_waiting_units: 0244 verbatim plus five trailing
-- columns. Its RETURNS TABLE grows, which CREATE OR REPLACE cannot do: it is
-- dropped and created again in this transaction (no view or function body
-- depends on it), with the same arguments, defaults and grants.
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
  supplier_month_discount numeric,
  -- 0261: «ايجار الشهر للاضافي», at the END.
  supplier_po_additional_amount numeric,
  supplier_month_additional_price numeric,
  supplier_month_additional_applied boolean,
  supplier_due_additional_at_po_price numeric,
  supplier_month_additional_discount numeric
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
    s.supplier_month_discount,
    s.supplier_po_additional_amount,
    s.supplier_month_additional_price,
    s.supplier_month_additional_applied,
    s.supplier_due_additional_at_po_price,
    s.supplier_month_additional_discount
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
  '0239 / 0244 / 0261: «بانتظار الفوترة» of the supplier invoices as ONE FLAT LIST (owner 2026-12-12, the second model): the unit-months of the Saudi work month of p_month whose card''s supplier PO belongs to a party — a lessor or an owner class (takween, third_party_f, third_party_partnership_b: «معدات تكوين و F و B تدخل»); owned units and internal / alazani POs left out —, optionally of one party (p_lessor_id or p_owner_class — also the rows of that party''s statement PDF and of the new-invoice page), one company and one project (NULL = all; PostgREST filters, order and range apply on top, e.g. the search by code or plate): the month record id, the card, the party (lessor_id, owner_class, party_name = the lessor''s name else the owner class key, the lessor''s contact person and number), the unit (code, type, plate, chassis), company, project, «ترقيم الشركة», the supplier PO (id, number, approval_status, line), the status and display_status with the client hold''s reason (code, names) and note when held, the CLIENT''s figures (hours, days, additional_hours, additional_days) and the SUPPLIER''s («ساعات المورد»: supplier_hours … supplier_additional_days — the supplier invoice line''s once on one, else purchasing''s or the client''s plus what other units moved to it) with supplier_figures_set, supplier_figures_differ (the mark), purchasing''s note, when and by whom, «سبب الخصم» (supplier_figures_reason: fine | other_unit), the unit the deduction went to (supplier_transfer_target_month_id, supplier_transfer_target_code) and what the month received from other units (supplier_received_hours … supplier_received_additional_days, supplier_received_from: their codes), the supplier price and unit, the effective standard hours, the supplier line''s additional amount, the supplier due (basic, additional, total), blocked_reason (NULL, not_approved, po_not_approved, no_timesheet, no_supplier_price or additional_missing — supplier_invoice_blocked_reason; NULL once on a supplier invoice) and the supplier invoice it is on (id, number, the frozen amount). Ordered by unit code. SECURITY INVOKER: the caller''s RLS (purchasing.view). Since 0244 «سعر الشهر»: supplier_price and the supplier dues follow the month''s effective price (sales_card_months), and nine trailing columns supplier_po_price, supplier_month_price, supplier_month_price_reason, supplier_month_price_note, supplier_month_price_applied, supplier_month_price_updated_at, supplier_month_price_updated_by_name, supplier_due_basic_at_po_price and supplier_month_discount (the statement shows the unit at the PO price and the discount as a negative row). Since 0261 five trailing columns of «ايجار الشهر للاضافي» from sales_card_months: supplier_po_additional_amount, supplier_month_additional_price, supplier_month_additional_applied, supplier_due_additional_at_po_price and supplier_month_additional_discount; supplier_additional_amount and supplier_due_additional are the month''s effective ones.';

REVOKE ALL ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
