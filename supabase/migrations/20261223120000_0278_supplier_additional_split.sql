-- 0278: «ساعات المورد» opens the additional, and the basic can be split
-- over the basic and the additional (owner 2026-12-22: «طيب بالنسبة للموردين
-- / زي مافتحنا تعديل ساعات المورد للاساسي افتح تعديل الاضافي / بتصير تسوي
-- تحت حقلين اضافي العميل, اضافي المورد / ويقدر يقسم حق الاساسي على الاساسي
-- والاضافي»).
--
-- Until now (0239) every supplier figure was a DEDUCTION column by column:
-- each at most the client's, at least one lower, always with «سبب الخصم».
-- Example of what he asks: the client's month is 300 basic hours and 0
-- additional; the supplier is paid 260 basic and 40 additional (the month
-- price for 260, the PO line's additional amount for 40) — refused so far
-- because 40 is above the client's 0.
--
-- The rule from 0278, per kind of quantity (hours: hours + additional_hours;
-- days: days + additional_days; a NULL figure follows the client's):
--   * the supplier's BASIC is at most the client's basic (as before);
--   * the supplier's basic + additional is at most the client's basic +
--     additional: the total only goes down or stays («ينزل بس» on the sum);
--     so the additional may be above the client's when it comes out of the
--     basic (300 + 0 -> 260 + 40 is allowed; 300 + 0 -> 300 + 40 or 260 + 50
--     is not: supplier_figures_total_above_client; the owner's second word
--     the same day: «ومايكون تعديل بالزيادة»). The basic alone above the
--     client's keeps supplier_figures_above_client;
--   * at least one figure differs from the client's (supplier_figures_not_lower,
--     the token kept);
--   * «سبب الخصم» (fine / other_unit, one for both fields, as before) only
--     when the TOTAL goes down (supplier_figures_reason_required); a split
--     that keeps the total takes none (a reason sent anyway:
--     supplier_figures_reason_without_deduction) and moves nothing to
--     another unit;
--   * what «تعويض معدة اخرى» moves (deducted_*): client − supplier per
--     column; when the additional is raised, what it took is taken off the
--     basic's deduction, so no deducted column is negative (300 + 0 ->
--     250 + 40: 10 basic hours go to the other unit).
-- Everything else of 0239 is kept word for word: the locks, the refusals
-- (owned, no supplier line, on a supplier invoice, the receiving unit on an
-- invoice, the same company / project / month, the price kind), the events,
-- the clear, the note.
--
-- What changes:
--   A. card_month_supplier_figures (0239): `reason` may be NULL, and three
--      checks are replaced — the reason is NULL or one of the two; the target
--      exists exactly for other_unit; and a deduction (deducted_* sum > 0)
--      exactly when there is a reason (was: always a deduction). Every row
--      stored today has a reason and a deduction, so it passes.
--   B. set_card_month_supplier_figures: 0239's body (its only definition)
--      with the rule above; signature, SECURITY DEFINER, search_path, grants
--      unchanged; the comment says 0278.
-- Not changed: the hours views (sales_card_months 0261, sales_card_month_slots
-- 0273) already read every supplier column (supplier_hours …
-- supplier_additional_days, supplier_figures_set / _differ, the reason as
-- it is), and the supplier dues follow them: the basic due on the supplier's
-- basic at the (month) price, the additional due on the supplier's
-- additional at the line's (month) additional amount
-- (supplier_additional_missing when the line has none, as for any additional);
-- the supplier invoice freezes them as before.
--
-- Rollout: this migration BEFORE the UI. The new dialog sends a NULL reason
-- for a split and an additional above the client's, which 0239 refuses
-- (supplier_figures_reason_required / supplier_figures_above_client); the
-- old dialog keeps working on 0278 (every save it can make is still allowed).
--
-- Rehearsal (rolled back, the lead's), as the signed-in admin on a supplier
-- unit-month of the current month that is on no supplier invoice, with
-- client figures c_basic / c_add:
--   1. before: count and sum of card_month_supplier_figures (rows, deducted
--      sums, reasons) and the supplier columns of sales_card_months for the
--      month; after the migration alone: identical;
--   2. split: set_card_month_supplier_figures(m, c_basic - 40, NULL,
--      c_add + 40, NULL, NULL, NULL, NULL) -> true; the row has reason NULL
--      and every deducted_* 0; sales_card_months shows supplier_hours =
--      c_basic - 40, supplier_additional_hours = c_add + 40, supplier_figures_set,
--      supplier_figures_differ; supplier_due_basic lower and
--      supplier_due_additional = 40 at the line's additional amount (or NULL
--      with supplier_additional_missing when the line has none);
--   3. the same with p_reason 'fine' -> supplier_figures_reason_without_deduction;
--   4. above: (c_basic - 40, c_add + 41) -> supplier_figures_total_above_client;
--      (c_basic + 1, NULL) -> supplier_figures_above_client;
--   5. split + deduction: (c_basic - 50, c_add + 40, 'other_unit', <a unit of
--      the same company, project and month>) -> the row's deducted_hours =
--      10, deducted_additional_hours = 0, and the other unit's
--      supplier_received_hours = 10; without a reason ->
--      supplier_figures_reason_required;
--   6. the same figures as the client's (c_basic, c_add) ->
--      supplier_figures_not_lower; all NULL clears (true), and again (false);
--   7. an old-style deduction (c_basic - 20, NULL, 'fine') -> as before
--      (deducted_hours 20).

-- ===========================================================================
-- A. The table: a reason only with a deduction
-- ===========================================================================
ALTER TABLE public.card_month_supplier_figures
  ALTER COLUMN reason DROP NOT NULL,
  DROP CONSTRAINT card_month_supplier_figures_reason_check,
  DROP CONSTRAINT card_month_supplier_figures_target_check,
  DROP CONSTRAINT card_month_supplier_figures_deducted_check,
  ADD CONSTRAINT card_month_supplier_figures_reason_check
    CHECK (reason IS NULL OR reason IN ('fine', 'other_unit')),
  ADD CONSTRAINT card_month_supplier_figures_target_check
    CHECK ((reason IS NOT DISTINCT FROM 'other_unit') = (target_card_month_id IS NOT NULL)
           AND target_card_month_id IS DISTINCT FROM card_month_id),
  -- A deduction exactly when there is «سبب الخصم»; a split (0278) has
  -- neither.
  ADD CONSTRAINT card_month_supplier_figures_deducted_check
    CHECK ((deducted_hours + deducted_days + deducted_additional_hours + deducted_additional_days > 0)
           = (reason IS NOT NULL));

COMMENT ON COLUMN public.card_month_supplier_figures.reason IS
  '0239, 0278: «سبب الخصم» — fine «تعويض مخالفة» or other_unit «تعويض معدة اخرى»; NULL (0278) for a split of the basic over the basic and the additional that keeps the client''s total, which deducts nothing.';

-- ===========================================================================
-- B. The writer (0239 + the split rule)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.set_card_month_supplier_figures(
  p_month_id uuid,
  p_hours numeric,
  p_days numeric,
  p_additional_hours numeric,
  p_additional_days numeric,
  p_reason text,
  p_target_month_id uuid,
  p_note text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_month public.equipment_card_months%ROWTYPE;
  v_target_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_target_row record;
  v_po record;
  v_source_card record;
  v_target_card record;
  v_number text;
  v_old public.card_month_supplier_figures%ROWTYPE;
  v_has_old boolean;
  v_old_target uuid;
  v_clear boolean;
  v_reason text := NULLIF(btrim(p_reason), '');
  v_target uuid;
  v_note text := NULLIF(btrim(p_note), '');
  v_hours numeric(8, 2);
  v_days numeric(5, 2);
  v_additional_hours numeric(8, 2);
  v_additional_days numeric(5, 2);
  v_d_hours numeric(8, 2) := 0;
  v_d_days numeric(5, 2) := 0;
  v_d_additional_hours numeric(8, 2) := 0;
  v_d_additional_days numeric(5, 2) := 0;
  v_old_moved boolean;
  v_moves_changed boolean;
  v_source_code text;
  -- 0278: the client's figures (0 when none), for the split rule.
  v_c_hours numeric(8, 2);
  v_c_days numeric(5, 2);
  v_c_additional_hours numeric(8, 2);
  v_c_additional_days numeric(5, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT m.equipment_card_id INTO v_card_id
  FROM public.equipment_card_months m
  WHERE m.id = p_month_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_clear := p_hours IS NULL AND p_days IS NULL AND p_additional_hours IS NULL AND p_additional_days IS NULL;

  -- «سبب الخصم» (owner 2026-12-13, a dropdown of two), and for «تعويض معدة
  -- اخرى» the unit that receives the deduction. Clearing needs neither.
  -- 0278: a reason is required only when the total goes down; that is
  -- checked below, once the client's figures are read under the locks.
  IF NOT v_clear THEN
    IF v_reason IS NOT NULL AND v_reason NOT IN ('fine', 'other_unit') THEN
      RAISE EXCEPTION 'invalid_supplier_figures_reason'
        USING ERRCODE = '22023',
              HINT = 'The reason is fine or other_unit.';
    END IF;
    IF v_reason = 'other_unit' THEN
      IF p_target_month_id IS NULL THEN
        RAISE EXCEPTION 'transfer_target_required'
          USING ERRCODE = '22023',
                HINT = 'Choose the unit that receives the deducted figures.';
      END IF;
      v_target := p_target_month_id;
    ELSIF p_target_month_id IS NOT NULL THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A fine moves nothing to another unit.';
    END IF;
    IF v_target = p_month_id THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A month cannot receive its own deduction.';
    END IF;
    IF v_target IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.equipment_card_months m WHERE m.id = v_target) THEN
      RAISE EXCEPTION 'transfer_target_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  -- The unit the deduction went to so far (read again under the locks).
  SELECT f.target_card_month_id INTO v_old_target
  FROM public.card_month_supplier_figures f
  WHERE f.card_month_id = p_month_id;

  -- Lock order: the cards of this month, of the unit that receives and of
  -- the one that received so far, by id; then those month records, by id
  -- (card before month, as the hours writers and the supplier invoice), so
  -- two crossing moves cannot deadlock; then purchasing's row.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id
    FROM public.equipment_card_months m
    WHERE m.id IN (p_month_id, v_target, v_old_target)
  )
  ORDER BY c.id
  FOR UPDATE;
  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.id IN (p_month_id, v_target, v_old_target)
  ORDER BY m.id
  FOR UPDATE;

  SELECT * INTO v_month FROM public.equipment_card_months m WHERE m.id = p_month_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_target IS NOT NULL THEN
    SELECT * INTO v_target_month FROM public.equipment_card_months m WHERE m.id = v_target;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'transfer_target_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT * INTO v_old
  FROM public.card_month_supplier_figures f
  WHERE f.card_month_id = p_month_id
  FOR UPDATE;
  v_has_old := FOUND;
  IF (CASE WHEN v_has_old THEN v_old.target_card_month_id END) IS DISTINCT FROM v_old_target THEN
    RAISE EXCEPTION 'supplier_figures_busy'
      USING ERRCODE = '40001',
            HINT = 'The supplier figures changed meanwhile: try again.';
  END IF;
  v_old_moved := v_has_old AND v_old.target_card_month_id IS NOT NULL;

  -- Only a supplier's unit has supplier figures.
  SELECT s.owned, s.supplier_po_id, s.supplier_line_id, s.supplier_rate_unit INTO v_row
  FROM public.sales_card_months s
  WHERE s.id = p_month_id;
  IF v_row.owned IS TRUE THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An owned unit has no supplier figures.';
  END IF;
  IF v_row.supplier_line_id IS NULL OR v_row.supplier_po_id IS NULL THEN
    RAISE EXCEPTION 'card_month_no_supplier_po'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'The unit is on no supplier purchase order.';
  END IF;
  SELECT sp.is_internal, sp.owner_class INTO v_po
  FROM public.supplier_pos sp
  WHERE sp.id = v_row.supplier_po_id;
  IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An internal purchase order has no supplier figures.';
  END IF;

  -- Frozen once the month is on a supplier invoice.
  v_number := public.card_month_supplier_invoice_number(p_month_id);
  IF v_number IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_figures_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_number,
            HINT = 'This month is on a supplier invoice: take it off the invoice first.';
  END IF;

  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  v_source_code := public.card_month_equipment_code(p_month_id);

  IF v_clear THEN
    -- Back to the client's figures; the other unit gives back what it
    -- received, refused while that unit is on a supplier invoice.
    IF NOT v_has_old THEN
      RETURN false;
    END IF;
    IF v_old_moved THEN
      v_number := public.card_month_supplier_invoice_number(v_old.target_card_month_id);
      IF v_number IS NOT NULL THEN
        RAISE EXCEPTION 'transfer_target_invoiced'
          USING ERRCODE = '55000',
                DETAIL = v_number,
                HINT = 'The unit that received these figures is on a supplier invoice: take it off the invoice first.';
      END IF;
    END IF;
    DELETE FROM public.card_month_supplier_figures f WHERE f.card_month_id = p_month_id;
    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_supplier_figures_cleared',
      jsonb_build_object(
        'month', v_month.month,
        'month_id', v_month.id,
        'old_hours', v_old.hours,
        'old_days', v_old.days,
        'old_additional_hours', v_old.additional_hours,
        'old_additional_days', v_old.additional_days,
        'old_reason', v_old.reason,
        'old_target_month_id', v_old.target_card_month_id,
        'old_target_equipment_code', public.card_month_equipment_code(v_old.target_card_month_id),
        'old_note', v_old.note,
        'client_hours', v_month.hours,
        'client_days', v_month.days,
        'client_additional_hours', v_month.additional_hours,
        'client_additional_days', v_month.additional_days,
        'note', v_note
      )
    );
    IF v_old_moved THEN
      PERFORM public.record_equipment_card_event(
        (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = v_old.target_card_month_id),
        'month_supplier_hours_withdrawn',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_old.target_card_month_id,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_old.deducted_hours,
          'days', v_old.deducted_days,
          'additional_hours', v_old.deducted_additional_hours,
          'additional_days', v_old.deducted_additional_days,
          'via', 'cleared'
        )
      );
    END IF;
    RETURN true;
  END IF;

  -- The figures: NULL follows the client's, else 0 to 9999 hours / 0 to 31
  -- days (the limits of equipment_card_months), rounded to 2 decimals.
  IF (p_hours IS NOT NULL AND (p_hours = 'NaN'::numeric OR p_hours < 0 OR p_hours > 9999))
     OR (p_days IS NOT NULL AND (p_days = 'NaN'::numeric OR p_days < 0 OR p_days > 31))
     OR (p_additional_hours IS NOT NULL
         AND (p_additional_hours = 'NaN'::numeric OR p_additional_hours < 0 OR p_additional_hours > 9999))
     OR (p_additional_days IS NOT NULL
         AND (p_additional_days = 'NaN'::numeric OR p_additional_days < 0 OR p_additional_days > 31)) THEN
    RAISE EXCEPTION 'invalid_supplier_figures'
      USING ERRCODE = '22023',
            HINT = 'Hours are 0 to 9999 and days 0 to 31; an empty figure follows the client''s.';
  END IF;
  v_hours := round(p_hours, 2);
  v_days := round(p_days, 2);
  v_additional_hours := round(p_additional_hours, 2);
  v_additional_days := round(p_additional_days, 2);

  -- 0278 (owner 2026-12-22, «زي مافتحنا تعديل ساعات المورد للاساسي افتح
  -- تعديل الاضافي … ويقدر يقسم حق الاساسي على الاساسي والاضافي»): the
  -- basic is at most the client's basic (as 0239); the additional may be
  -- above the client's additional when it comes out of the basic: per kind
  -- of quantity, the supplier's basic + additional is at most the client's
  -- basic + additional (the total only goes down or stays). A NULL figure
  -- follows the client's.
  v_c_hours := COALESCE(v_month.hours, 0);
  v_c_days := COALESCE(v_month.days, 0);
  v_c_additional_hours := COALESCE(v_month.additional_hours, 0);
  v_c_additional_days := COALESCE(v_month.additional_days, 0);
  IF v_hours > v_c_hours OR v_days > v_c_days THEN
    RAISE EXCEPTION 'supplier_figures_above_client'
      USING ERRCODE = '22023',
            HINT = 'The supplier''s basic is at most the client''s basic; more comes only from another unit.';
  END IF;
  -- «ومايكون تعديل بالزيادة» (owner 2026-12-22): the edit never raises the
  -- total; the additional goes above the client's only by what the basic
  -- gives up.
  IF COALESCE(v_hours, v_c_hours) + COALESCE(v_additional_hours, v_c_additional_hours)
        > v_c_hours + v_c_additional_hours
     OR COALESCE(v_days, v_c_days) + COALESCE(v_additional_days, v_c_additional_days)
        > v_c_days + v_c_additional_days THEN
    RAISE EXCEPTION 'supplier_figures_total_above_client'
      USING ERRCODE = '22023',
            HINT = 'The supplier''s basic + additional is at most the client''s basic + additional: the edit never raises the total.';
  END IF;
  -- Something must differ from the client's (a deduction, or a split).
  IF COALESCE(v_hours, v_c_hours) = v_c_hours
     AND COALESCE(v_days, v_c_days) = v_c_days
     AND COALESCE(v_additional_hours, v_c_additional_hours) = v_c_additional_hours
     AND COALESCE(v_additional_days, v_c_additional_days) = v_c_additional_days THEN
    RAISE EXCEPTION 'supplier_figures_not_lower'
      USING ERRCODE = '22023',
            HINT = 'Change at least one figure from the client''s, or leave them all empty.';
  END IF;
  -- The deducted figures (what «تعويض معدة اخرى» moves), per column, never
  -- negative: client − supplier; when the additional is raised, what it took
  -- is taken off the basic's deduction (a split moves nothing).
  v_d_hours := v_c_hours - COALESCE(v_hours, v_c_hours);
  v_d_days := v_c_days - COALESCE(v_days, v_c_days);
  v_d_additional_hours := v_c_additional_hours - COALESCE(v_additional_hours, v_c_additional_hours);
  v_d_additional_days := v_c_additional_days - COALESCE(v_additional_days, v_c_additional_days);
  IF v_d_additional_hours < 0 THEN
    v_d_hours := v_d_hours + v_d_additional_hours;
    v_d_additional_hours := 0;
  END IF;
  IF v_d_additional_days < 0 THEN
    v_d_days := v_d_days + v_d_additional_days;
    v_d_additional_days := 0;
  END IF;
  -- «سبب الخصم» goes with a deduction: required when the total goes down,
  -- none for a split that deducts nothing.
  IF v_d_hours + v_d_days + v_d_additional_hours + v_d_additional_days > 0 THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'supplier_figures_reason_required'
        USING ERRCODE = '22023',
              HINT = 'Choose «سبب الخصم»: fine or other_unit.';
    END IF;
  ELSIF v_reason IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_figures_reason_without_deduction'
      USING ERRCODE = '22023',
            HINT = 'The total is the client''s: a split takes no «سبب الخصم».';
  END IF;

  -- «تعويض معدة اخرى»: another unit of the same company and project, the same
  -- work month, priced in the same kind of quantity (hours for an hour or
  -- month price, days for a day or week price) unless it is owned.
  IF v_target IS NOT NULL THEN
    SELECT c.equipment_id, c.company_id, c.project_id INTO v_source_card
    FROM public.equipment_cards c
    WHERE c.id = v_month.equipment_card_id;
    SELECT c.equipment_id, c.company_id, c.project_id INTO v_target_card
    FROM public.equipment_cards c
    WHERE c.id = v_target_month.equipment_card_id;
    IF v_target_card.equipment_id = v_source_card.equipment_id THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A unit cannot receive its own deduction.';
    END IF;
    IF v_target_month.month <> v_month.month
       OR v_target_card.company_id IS DISTINCT FROM v_source_card.company_id
       OR v_target_card.project_id IS DISTINCT FROM v_source_card.project_id THEN
      RAISE EXCEPTION 'transfer_target_mismatch'
        USING ERRCODE = '55000',
              DETAIL = v_target::text,
              HINT = 'The other unit must be of the same company, project and work month.';
    END IF;
    SELECT s.owned, s.supplier_rate_unit INTO v_target_row
    FROM public.sales_card_months s
    WHERE s.id = v_target;
    IF v_target_row.owned IS NOT TRUE
       AND v_row.supplier_rate_unit IS NOT NULL
       AND v_target_row.supplier_rate_unit IS NOT NULL
       AND (v_row.supplier_rate_unit IN ('day', 'week')) <> (v_target_row.supplier_rate_unit IN ('day', 'week')) THEN
      RAISE EXCEPTION 'transfer_target_price_kind'
        USING ERRCODE = '55000',
              DETAIL = v_target::text,
              HINT = 'One unit is priced by hours and the other by days.';
    END IF;
  END IF;

  -- What the other units receive changes: refused while the unit that
  -- received so far, or the one that receives now, is on a supplier invoice.
  v_moves_changed := CASE
    WHEN NOT v_old_moved THEN v_target IS NOT NULL
    ELSE v_old.target_card_month_id IS DISTINCT FROM v_target
      OR v_old.deducted_hours <> v_d_hours
      OR v_old.deducted_days <> v_d_days
      OR v_old.deducted_additional_hours <> v_d_additional_hours
      OR v_old.deducted_additional_days <> v_d_additional_days
  END;
  IF v_old_moved AND v_moves_changed THEN
    v_number := public.card_month_supplier_invoice_number(v_old.target_card_month_id);
    IF v_number IS NOT NULL THEN
      RAISE EXCEPTION 'transfer_target_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_number,
              HINT = 'The unit that received these figures is on a supplier invoice: take it off the invoice first.';
    END IF;
  END IF;
  IF v_target IS NOT NULL AND v_moves_changed THEN
    v_number := public.card_month_supplier_invoice_number(v_target);
    IF v_number IS NOT NULL THEN
      RAISE EXCEPTION 'transfer_target_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_number,
              HINT = 'The unit that would receive these figures is on a supplier invoice: take it off the invoice first.';
    END IF;
  END IF;

  IF v_has_old
     AND v_old.hours IS NOT DISTINCT FROM v_hours
     AND v_old.days IS NOT DISTINCT FROM v_days
     AND v_old.additional_hours IS NOT DISTINCT FROM v_additional_hours
     AND v_old.additional_days IS NOT DISTINCT FROM v_additional_days
     AND v_old.reason IS NOT DISTINCT FROM v_reason
     AND v_old.target_card_month_id IS NOT DISTINCT FROM v_target
     AND v_old.deducted_hours = v_d_hours
     AND v_old.deducted_days = v_d_days
     AND v_old.deducted_additional_hours = v_d_additional_hours
     AND v_old.deducted_additional_days = v_d_additional_days
     AND v_old.note IS NOT DISTINCT FROM v_note THEN
    RETURN false;
  END IF;

  INSERT INTO public.card_month_supplier_figures AS t (
    card_month_id, hours, days, additional_hours, additional_days, reason, target_card_month_id,
    deducted_hours, deducted_days, deducted_additional_hours, deducted_additional_days,
    note, created_by, updated_by
  )
  VALUES (
    p_month_id, v_hours, v_days, v_additional_hours, v_additional_days, v_reason, v_target,
    v_d_hours, v_d_days, v_d_additional_hours, v_d_additional_days,
    v_note, auth.uid(), auth.uid()
  )
  ON CONFLICT (card_month_id) DO UPDATE
    SET hours = EXCLUDED.hours,
        days = EXCLUDED.days,
        additional_hours = EXCLUDED.additional_hours,
        additional_days = EXCLUDED.additional_days,
        reason = EXCLUDED.reason,
        target_card_month_id = EXCLUDED.target_card_month_id,
        deducted_hours = EXCLUDED.deducted_hours,
        deducted_days = EXCLUDED.deducted_days,
        deducted_additional_hours = EXCLUDED.deducted_additional_hours,
        deducted_additional_days = EXCLUDED.deducted_additional_days,
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by;

  PERFORM public.record_equipment_card_event(
    v_month.equipment_card_id,
    'month_supplier_figures_set',
    jsonb_build_object(
      'month', v_month.month,
      'month_id', v_month.id,
      'hours', v_hours,
      'days', v_days,
      'additional_hours', v_additional_hours,
      'additional_days', v_additional_days,
      'reason', v_reason,
      'target_month_id', v_target,
      'target_equipment_code', public.card_month_equipment_code(v_target),
      'deducted_hours', v_d_hours,
      'deducted_days', v_d_days,
      'deducted_additional_hours', v_d_additional_hours,
      'deducted_additional_days', v_d_additional_days,
      'old_hours', v_old.hours,
      'old_days', v_old.days,
      'old_additional_hours', v_old.additional_hours,
      'old_additional_days', v_old.additional_days,
      'old_reason', v_old.reason,
      'old_target_month_id', v_old.target_card_month_id,
      'old_note', v_old.note,
      'client_hours', v_month.hours,
      'client_days', v_month.days,
      'client_additional_hours', v_month.additional_hours,
      'client_additional_days', v_month.additional_days,
      'note', v_note
    )
  );

  -- The other units: the one that received so far gives it back, the one
  -- chosen receives (one event with the old amounts when it is the same).
  IF v_moves_changed THEN
    IF v_old_moved AND v_old.target_card_month_id IS DISTINCT FROM v_target THEN
      PERFORM public.record_equipment_card_event(
        (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = v_old.target_card_month_id),
        'month_supplier_hours_withdrawn',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_old.target_card_month_id,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_old.deducted_hours,
          'days', v_old.deducted_days,
          'additional_hours', v_old.deducted_additional_hours,
          'additional_days', v_old.deducted_additional_days,
          'via', 'changed'
        )
      );
    END IF;
    IF v_target IS NOT NULL THEN
      PERFORM public.record_equipment_card_event(
        v_target_month.equipment_card_id,
        'month_supplier_hours_received',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_target,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_d_hours,
          'days', v_d_days,
          'additional_hours', v_d_additional_hours,
          'additional_days', v_d_additional_days,
          'old_hours', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_hours END,
          'old_days', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_days END,
          'old_additional_hours', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_additional_hours END,
          'old_additional_days', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_additional_days END,
          'note', v_note
        )
      );
    END IF;
  END IF;
  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) IS
  '0239, 0278: «ساعات المورد» — sets purchasing''s own figures of a month record (owner 2026-12-13: through a dialog, purchasing only): hours, days, additional hours, additional days, each NULL = follows the client''s; since 0278 the basic at most the client''s basic and, per kind of quantity, the basic + additional at most the client''s basic + additional, so the additional may be above the client''s when it comes out of the basic (the basic above the client''s: supplier_figures_above_client; the total above, «ومايكون تعديل بالزيادة»: supplier_figures_total_above_client; out of 0 to 9999 hours / 0 to 31 days: invalid_supplier_figures), at least one figure different from the client''s (supplier_figures_not_lower), and «سبب الخصم» p_reason when the total goes down (supplier_figures_reason_required, invalid_supplier_figures_reason; a reason on a split that deducts nothing: supplier_figures_reason_without_deduction): fine «تعويض مخالفة» (no p_target_month_id: invalid_transfer_target) or other_unit «تعويض معدة اخرى» with p_target_month_id (transfer_target_required; unknown: transfer_target_not_found; itself or the same unit: invalid_transfer_target), the month record of another unit of the same company, project and work month (transfer_target_mismatch) priced in the same kind of quantity unless owned (transfer_target_price_kind), which RECEIVES the deducted figures (client''s minus purchasing''s per column, stored when saved; since 0278 what a raised additional took is taken off the basic''s deduction, so none is negative and a split moves nothing); an optional note (over 500: invalid_note). Every figure NULL clears them (nothing to clear: no change) and the other unit gives back what it received. Refuses an unknown record (card_month_not_found), an owned unit or an internal PO (card_month_owned), a unit with no supplier line (card_month_no_supplier_po), a month on a supplier invoice (supplier_figures_invoiced) and a change of what another unit receives while that unit (the one so far or the one chosen) is on a supplier invoice (transfer_target_invoiced, 55000, DETAIL = the invoice number). Locks the cards of the month and of both other units by id, then those month records by id, then the row (supplier_figures_busy, 40001, if it changed meanwhile). Records month_supplier_figures_set {month, month_id, the four figures, reason, target_month_id, target_equipment_code, the four deducted_, their old values, old_reason, old_target_month_id, old_note, the client''s four figures, note} or month_supplier_figures_cleared {month, month_id, the old figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client''s, note} on the unit''s card, and month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, the four received, their old values when the same unit received before, note} / month_supplier_hours_withdrawn {…, via: changed | cleared} on the other unit''s card. The client''s figures, status and updated_at are not touched. Needs purchasing.manage. Returns whether anything changed.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
