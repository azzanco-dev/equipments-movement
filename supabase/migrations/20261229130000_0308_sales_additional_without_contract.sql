-- ===========================================================================
-- 0308: the additional hours of a unit whose contract has no additional rent
-- ===========================================================================
-- Owner 2026-12-29: «طالما هي تقدر تدخل ساعات الاساسي بدون PO خليها تدخل
-- الاضافي بدون PO بس مع ظهور التنبيه تحت». Sales could record the basic
-- figure of a unit with no rental contract, but not its additional one: the
-- writer refused a new or changed additional figure with
-- additional_shift_pct_missing. A foreman may type that figure since 0251
-- (the timesheet can arrive before the contract), so sales could not correct
-- what he had typed.
--
-- record_equipment_card_month: verbatim from 0254 but that refusal, which is
-- removed with its variable v_pct. Nothing else differs: the key, the locks,
-- the invoiced lock, the statuses, the events and the standard hours stamp.
-- record_equipment_card_months (0254) calls it and needs no change.
--
-- Not touched:
--   * the views: an additional figure without its rent keeps
--     client_due_additional NULL and additional_pct_missing true, and the
--     total is the basic due with the allowances;
--   * sales_invoice_attach_months (0296): such a month still cannot be
--     invoiced (additional_shift_pct_missing);
--   * approve_card_months (0254): it never checked the additional rent.
-- Same signature, security, search_path and grants (CREATE OR REPLACE keeps
-- them). No stored row changes.

-- record_equipment_card_month: body of 20261217100000_0254_operations_hours_permissions.sql
CREATE OR REPLACE FUNCTION public.record_equipment_card_month(
  p_card_id uuid,
  p_month date,
  p_hours numeric,
  p_note text DEFAULT NULL,
  p_days numeric DEFAULT NULL,
  p_additional_hours numeric DEFAULT NULL,
  p_additional_days numeric DEFAULT NULL,
  p_submit boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_card public.equipment_cards%ROWTYPE;
  v_month_from date;
  v_month_to date;
  v_current_month date;
  v_hours numeric(8, 2);
  v_days numeric(5, 2);
  v_add_hours numeric(8, 2);
  v_add_days numeric(5, 2);
  v_note text;
  v_old public.equipment_card_months%ROWTYPE;
  v_found boolean;
  v_std integer;
  v_status text;
  v_figures_changed boolean;
  v_restamp boolean;
  v_id uuid;
BEGIN
  PERFORM public.assert_hours_manage();

  -- Any day of the month names the month; stored as its first day.
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  -- The card, locked first (every month writer takes it before the record).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- 0189: the month lies within the card's visit, never after the current
  -- Saudi month.
  SELECT v.month_from, v.month_to INTO v_month_from, v_month_to
  FROM public.card_visit_months(p_card_id) v;
  IF v_month < v_month_from OR (v_month_to IS NOT NULL AND v_month > v_month_to) THEN
    RAISE EXCEPTION 'month_outside_card'
      USING ERRCODE = '55000',
            HINT = 'The month lies outside the card''s visit.';
  END IF;
  v_current_month := date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date;
  IF v_month > v_current_month THEN
    RAISE EXCEPTION 'month_in_future'
      USING ERRCODE = '55000',
            HINT = 'Hours are recorded up to the current month only.';
  END IF;

  -- The hours: 0 to 9999, two decimals (NaN is numeric too).
  IF p_hours IS NULL OR p_hours = 'NaN'::numeric OR p_hours < 0 OR p_hours > 9999 THEN
    RAISE EXCEPTION 'invalid_hours' USING ERRCODE = '22023';
  END IF;
  v_hours := round(p_hours, 2);

  -- 0185: the days: NULL = none, else 0 to 31.
  IF p_days IS NOT NULL
     AND (p_days = 'NaN'::numeric OR p_days < 0 OR p_days > 31) THEN
    RAISE EXCEPTION 'invalid_days' USING ERRCODE = '22023';
  END IF;
  v_days := round(p_days, 2);

  -- 0225: the additional figures: NULL = unchanged (none on a new record),
  -- else 0 to 9999 hours / 0 to 31 days.
  IF p_additional_hours IS NOT NULL
     AND (p_additional_hours = 'NaN'::numeric OR p_additional_hours < 0 OR p_additional_hours > 9999) THEN
    RAISE EXCEPTION 'invalid_additional_hours' USING ERRCODE = '22023';
  END IF;
  IF p_additional_days IS NOT NULL
     AND (p_additional_days = 'NaN'::numeric OR p_additional_days < 0 OR p_additional_days > 31) THEN
    RAISE EXCEPTION 'invalid_additional_days' USING ERRCODE = '22023';
  END IF;

  -- The note: trimmed, blank = none, at most 500 characters.
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old
  FROM public.equipment_card_months m
  WHERE m.equipment_card_id = p_card_id
    AND m.month = v_month
  FOR UPDATE;
  v_found := FOUND;

  IF v_found AND v_old.status = 'invoiced' THEN
    RAISE EXCEPTION 'card_month_invoiced_locked'
      USING ERRCODE = '55000',
            HINT = 'An invoiced month cannot be changed.';
  END IF;

  v_add_hours := CASE
    WHEN p_additional_hours IS NOT NULL THEN round(p_additional_hours, 2)
    WHEN v_found THEN v_old.additional_hours
  END;
  v_add_days := CASE
    WHEN p_additional_days IS NOT NULL THEN round(p_additional_days, 2)
    WHEN v_found THEN v_old.additional_days
  END;

  -- The standard hours of the month: the record's own once stamped (kept in
  -- step by set_project_month_standard_hours), else the project-month's
  -- number, else the suggestion.
  IF v_found AND v_old.standard_hours IS NOT NULL THEN
    v_std := v_old.standard_hours;
  ELSE
    SELECT pm.standard_hours INTO v_std
    FROM public.project_month_standard_hours pm
    WHERE pm.company_id = v_card.company_id
      AND pm.project_id = v_card.project_id
      AND pm.month = v_month;
    v_std := COALESCE(v_std, public.month_days_standard_hours(v_month));
  END IF;

  IF NOT v_found THEN
    -- 0229: hours typed by sales are ready for invoicing at once.
    v_status := 'ready';
    INSERT INTO public.equipment_card_months (
      equipment_card_id, month, hours, days, note, created_by,
      additional_hours, additional_days, standard_hours, status,
      reviewed_at, reviewed_by
    ) VALUES (
      p_card_id, v_month, v_hours, v_days, v_note, auth.uid(),
      v_add_hours, v_add_days, v_std, v_status,
      now(), auth.uid()
    )
    RETURNING id INTO v_id;

    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_recorded',
      jsonb_build_object(
        'month', v_month, 'hours', v_hours, 'days', v_days, 'note', v_note,
        'additional_hours', v_add_hours, 'additional_days', v_add_days,
        'standard_hours', v_std, 'status', v_status, 'via', 'sales_entry'
      )
    );
    RETURN v_id;
  END IF;

  v_id := v_old.id;
  v_figures_changed := v_old.hours IS DISTINCT FROM v_hours
    OR v_old.days IS DISTINCT FROM v_days
    OR v_old.additional_hours IS DISTINCT FROM v_add_hours
    OR v_old.additional_days IS DISTINCT FROM v_add_days
    OR v_old.standard_hours IS DISTINCT FROM v_std;

  -- 0229: a save by sales leaves the month ready for invoicing, whatever it
  -- was (draft, under review or ready); p_submit no longer changes anything.
  -- The approval is stamped again when a figure changed or the month was
  -- not ready yet; a change of the note alone keeps the stamp.
  v_status := 'ready';
  v_restamp := v_figures_changed OR v_old.status <> 'ready';

  IF NOT v_figures_changed
     AND v_old.note IS NOT DISTINCT FROM v_note
     AND v_status = v_old.status THEN
    RETURN v_id;
  END IF;

  UPDATE public.equipment_card_months
  SET hours = v_hours,
      days = v_days,
      note = v_note,
      additional_hours = v_add_hours,
      additional_days = v_add_days,
      standard_hours = v_std,
      status = v_status,
      reviewed_at = CASE WHEN v_restamp THEN now() ELSE reviewed_at END,
      reviewed_by = CASE WHEN v_restamp THEN auth.uid() ELSE reviewed_by END
  WHERE id = v_id;

  IF v_figures_changed OR v_old.note IS DISTINCT FROM v_note THEN
    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_updated',
      jsonb_build_object(
        'month', v_month,
        'hours', v_hours,
        'old_hours', v_old.hours,
        'days', v_days,
        'old_days', v_old.days,
        'note', v_note,
        'old_note', v_old.note,
        'additional_hours', v_add_hours,
        'old_additional_hours', v_old.additional_hours,
        'additional_days', v_add_days,
        'old_additional_days', v_old.additional_days,
        'standard_hours', v_std,
        'old_standard_hours', v_old.standard_hours,
        'status', v_status,
        'old_status', v_old.status
      )
    );
  END IF;
  IF v_old.status <> 'ready' THEN
    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_approved',
      jsonb_build_object(
        'month', v_month,
        'month_id', v_id,
        'hours', v_hours,
        'days', v_days,
        'additional_hours', v_add_hours,
        'additional_days', v_add_days,
        'standard_hours', v_std,
        'via', 'sales_entry'
      )
    );
  END IF;
  RETURN v_id;
END;
$$;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean) IS %L',
    obj_description('public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)'::regprocedure, 'pg_proc')
      || ' 0308: an additional figure is recorded WITHOUT the contract''s additional rent too (additional_shift_pct_missing is no longer raised here); its due stays NULL and the month cannot be invoiced until the contract carries the rent.'
  );
END;
$$;

-- ===========================================================================
-- Refuse the migration if a rule is not as described
-- ===========================================================================
DO $$
BEGIN
  IF position('additional_shift_pct_missing' IN pg_get_functiondef(
       'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '0308: record_equipment_card_month still refuses the additional figure';
  END IF;
  IF position('additional_shift_pct_missing' IN pg_get_functiondef(
       'public.sales_invoice_attach_months(uuid, uuid[])'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0308: sales_invoice_attach_months must keep refusing a month without its additional rent';
  END IF;
  IF has_function_privilege('anon', 'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION '0308: the grants of record_equipment_card_month are wrong';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
