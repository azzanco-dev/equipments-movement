-- ===========================================================================
-- 0229: hours typed by sales are ready for invoicing at once
-- ===========================================================================
-- Owner 2026-12-08: «من صلاحية المبيعات لما يحط الساعات, يكون جاهز للفوترة
-- مباشرة» and «ارسال للمراجعة واعتماد بيكون بعدين لما الفورمين يحط الساعات,
-- بتجي للمبيعات, بيسوي اعتماد ثم بتصير جاهزة للفوترة».
--
-- Today the only writer of equipment_card_months is sales (sales.manage,
-- assert_sales_manage). 0225 made its entry a draft that then needed
-- «ارسال للمراجعة» and «اعتماد». From 0229:
--   1. record_equipment_card_month writes a NEW record as 'ready' with
--      reviewed_at / reviewed_by = the writer, and a save over an existing
--      draft / under_review / ready record leaves it 'ready' (the stamp is
--      renewed when a figure changed or the record was not ready; a change
--      of the note alone keeps it). A changed figure no longer returns a
--      ready month to review. p_submit stays in the signature for the
--      callers and no longer changes anything. An invoiced month stays
--      locked. Events: month_recorded carries {status: ready, via:
--      sales_entry}; a record that becomes ready through a save gets
--      month_approved {via: sales_entry} with its figures.
--   2. set_project_month_standard_hours re-stamps the month's records and
--      keeps their status (0225 sent a ready month-priced record back to
--      review).
-- Unchanged: the statuses and their check, submit_card_months,
-- approve_card_months, return_card_months, the holds, every view and the
-- batch record_equipment_card_months (it calls the function above). They
-- are the review path the foremen's entry will use later; «رجوع للمراجعة»
-- and «اعتماد» keep working on the records that are in those states.
-- No data is changed: on 2026-12-08 production held 3 month records (2
-- ready, 1 under_review); the under_review one is approved by hand.
--
-- Rollout: safe before or after the screens of the same day (the screen
-- only stops offering «ارسال للمراجعة» for an entry that sales types).
-- ===========================================================================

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
  v_pct record;
  v_std integer;
  v_status text;
  v_figures_changed boolean;
  v_restamp boolean;
  v_id uuid;
BEGIN
  PERFORM public.assert_sales_manage();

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

  -- A NEW or CHANGED additional figure needs the rental contract's
  -- percentage (decision 4: a unit with no contract takes its basic figure
  -- only).
  IF (COALESCE(v_add_hours, 0) > 0
      AND (NOT v_found OR v_add_hours IS DISTINCT FROM v_old.additional_hours))
     OR (COALESCE(v_add_days, 0) > 0
      AND (NOT v_found OR v_add_days IS DISTINCT FROM v_old.additional_days)) THEN
    SELECT * INTO v_pct FROM public.card_month_effective_pct(p_card_id);
    IF v_pct.additional_pct IS NULL THEN
      RAISE EXCEPTION 'additional_shift_pct_missing'
        USING ERRCODE = '55000',
              DETAIL = CASE WHEN v_pct.has_client_line THEN 'no_pct' ELSE 'no_contract' END,
              HINT = 'Additional work needs a rental contract with «نسبة ايجار الدوام الاضافي %».';
    END IF;
  END IF;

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

COMMENT ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean) IS
  '0172/0185/0189/0225/0229: records ONE card''s Saudi month (p_month normalised to the first day; within the card''s visit: month_outside_card; not after the current month: month_in_future): hours (0 to 9999: invalid_hours), days (NULL or 0 to 31: invalid_days), note (invalid_note) and the additional figures p_additional_hours (0 to 9999: invalid_additional_hours) / p_additional_days (0 to 31: invalid_additional_days) — NULL = unchanged, none on a new record; a new or changed figure above 0 needs the rental contract''s percentage (additional_shift_pct_missing 55000, DETAIL no_contract | no_pct). The record''s standard_hours is stamped from project_month_standard_hours, else month_days_standard_hours. Since 0229 the entry of sales is READY for invoicing at once: a new record is ready with reviewed_at / reviewed_by = the writer (event month_recorded {via: sales_entry}); a save over a draft / under_review / ready record leaves it ready (the stamp renewed when a figure changed or it was not ready; event month_approved {via: sales_entry} when it was not ready); p_submit is kept for the callers and changes nothing; an invoiced record is locked (card_month_invoiced_locked). Event month_updated with the old values. Locks the card row first. Needs sales.manage. Returns the record id.';

REVOKE ALL ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.set_project_month_standard_hours(
  p_company_id uuid,
  p_project_id uuid,
  p_month date,
  p_standard_hours integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_rec record;
  v_new_status text;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;
  IF v_month > date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'month_in_future'
      USING ERRCODE = '55000',
            HINT = 'Hours are recorded up to the current month only.';
  END IF;
  IF p_standard_hours IS NULL OR p_standard_hours < 1 OR p_standard_hours > 744 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;

  -- The project's cards first, in id order (the month writers' lock order).
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.company_id = p_company_id
    AND c.project_id = p_project_id
  ORDER BY c.id
  FOR UPDATE;

  INSERT INTO public.project_month_standard_hours AS t (company_id, project_id, month, standard_hours, created_by)
  VALUES (p_company_id, p_project_id, v_month, p_standard_hours, auth.uid())
  ON CONFLICT (company_id, project_id, month) DO UPDATE
    SET standard_hours = EXCLUDED.standard_hours
    WHERE t.standard_hours IS DISTINCT FROM EXCLUDED.standard_hours;

  -- Re-stamp the month's records of the project that are not invoiced.
  -- 0229: every record keeps its status (0225 sent a ready record of a
  -- month-priced card back to review; the number is typed by sales, whose
  -- entry is ready for invoicing).
  FOR v_rec IN
    SELECT m.id, m.equipment_card_id, m.standard_hours, m.status, c.rate_unit
    FROM public.equipment_card_months m
    JOIN public.equipment_cards c ON c.id = m.equipment_card_id
    WHERE c.company_id = p_company_id
      AND c.project_id = p_project_id
      AND m.month = v_month
      AND m.status <> 'invoiced'
      AND m.standard_hours IS DISTINCT FROM p_standard_hours
    ORDER BY m.id
    FOR UPDATE OF m
  LOOP
    v_new_status := v_rec.status;

    UPDATE public.equipment_card_months
    SET standard_hours = p_standard_hours,
        status = v_new_status,
        reviewed_at = CASE WHEN v_new_status IN ('ready', 'invoiced') THEN reviewed_at END,
        reviewed_by = CASE WHEN v_new_status IN ('ready', 'invoiced') THEN reviewed_by END
    WHERE id = v_rec.id;

    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'standard_hours_changed',
      jsonb_build_object(
        'month', v_month,
        'month_id', v_rec.id,
        'old_standard_hours', v_rec.standard_hours,
        'new_standard_hours', p_standard_hours,
        'old_status', v_rec.status,
        'status', v_new_status
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) IS
  '0225/0229: stores «القياسية لشهر …» for one company + project + Saudi month (1 to 744: invalid_standard_hours; invalid_company, invalid_project, invalid_month, month_in_future) and re-stamps the standard_hours of that month''s records of the project''s cards that are not invoiced (event standard_hours_changed). Since 0229 every record keeps its status (0225 sent a ready record of a month-priced card back to under_review). Locks the project''s cards first. Returns the number of records re-stamped. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) TO authenticated;

COMMENT ON COLUMN public.equipment_card_months.status IS
  '0225/0229: draft → under_review («تحت المراجعة») → ready («جاهز للفوترة», reviewed_at / reviewed_by) → invoiced (set only by the invoices stage; locks the record). Since 0229 an entry typed by sales (record_equipment_card_month) is ready at once; draft and under_review are the review path of the foremen''s entry, built later, and are still moved by submit_card_months / approve_card_months / return_card_months.';

-- ===========================================================================
-- Self-check
-- ===========================================================================
DO $$
DECLARE
  v_rec text;
  v_std text;
BEGIN
  SELECT pg_get_functiondef('public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)'::regprocedure) INTO v_rec;
  SELECT pg_get_functiondef('public.set_project_month_standard_hours(uuid, uuid, date, integer)'::regprocedure) INTO v_std;

  -- strpos, not LIKE: in a LIKE pattern the underscore of under_review is a
  -- wildcard and matched the words «under review» of a comment (found by the
  -- rolled-back rehearsal of 2026-12-08).
  IF strpos(v_rec, 'v_status := ''ready'';') = 0
     OR strpos(v_rec, 'under_review') > 0
     OR strpos(v_rec, 'reviewed_at, reviewed_by') = 0
     OR strpos(v_rec, 'card_month_invoiced_locked') = 0
     OR strpos(v_rec, 'additional_shift_pct_missing') = 0
     OR strpos(v_rec, 'assert_sales_manage') = 0 THEN
    RAISE EXCEPTION '0229: record_equipment_card_month is not the ready-on-entry version';
  END IF;
  IF strpos(v_std, 'under_review') > 0 OR strpos(v_std, 'assert_sales_manage') = 0 THEN
    RAISE EXCEPTION '0229: set_project_month_standard_hours still returns a record to review';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'record_equipment_card_month') <> 1 THEN
    RAISE EXCEPTION '0229: record_equipment_card_month has more than one signature';
  END IF;
  IF has_function_privilege('anon', 'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.set_project_month_standard_hours(uuid, uuid, date, integer)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.set_project_month_standard_hours(uuid, uuid, date, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '0229: the grants of the two writers are wrong';
  END IF;
END;
$$;
