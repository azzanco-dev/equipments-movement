-- 0254: «التشغيل» on the roles page — the hours keys apart from the sales keys
-- (owner 2026-12-17: «نقدر نخلي التشغيل والعمليات لها صلاحية مستقلة؟ وتحتها
-- ادخال الساعات اعتماد الساعات», then «نبغى شي ابسط», «نعم الابسط»).
--
-- A. Two new keys in a new group `operations` («التشغيل»), with the foremen's
--    key moved into it:
--      hours.manage         «التشغيل: ادخال الساعات»   (was sales.manage)
--      hours.approve        «التشغيل: اعتماد الساعات»  (was sales.approve)
--      hours.foreman_entry  «التشغيل: ادخال ساعات الفورمان» (0251, unchanged
--                           in what it gates; group, name and sort only)
--    Both new keys require sales.view: the operations pages keep reading
--    through the sales readers and RLS (no read is widened by this file).
-- B. Day one changes nobody: hours.manage goes to every role holding
--    sales.manage, hours.approve to every role holding sales.approve. The
--    owner then moves them on the roles page. Also by his word the same day
--    («خلي الاسنادات لي بس»): users.assignments is taken off the role
--    «المبيعات» (`sales`); the admin role keeps it.
-- C. assert_hours_manage / assert_hours_approve (internal), tokens
--    hours_manage_required / hours_approve_required (42501).
-- D. The eleven hours writers, re-created from their latest bodies with ONLY
--    the assert call changed (nothing else in a body differs):
--      hours.manage:  record_equipment_card_month (0235),
--                     record_equipment_card_months (0232),
--                     delete_equipment_card_month (0225),
--                     set_project_month_standard_hours (0229),
--                     set_card_month_note (0232), submit_card_months (0225)
--      hours.approve: approve_card_months, return_card_months,
--                     hold_card_month, release_card_month_hold (0225),
--                     return_card_months_to_foreman (0251)
--    CREATE OR REPLACE keeps each function's owner, grants and comment; the
--    comment gets a 0254 line appended (E).
--    Consequences, by design: a sales invoice that holds a left-out unit or
--    takes a held month (create_sales_invoice / sales_invoice_attach_months
--    call hold_card_month / release_card_month_hold) now needs hours.approve
--    beside sales.manage, as it needed sales.approve before.
--    sales.manage keeps client POs, prices, sales invoices and the card
--    split; sales.approve keeps the card pricing approval.
--    Untouched: the foremen's readers and writer (0251 / parked 0253).
-- F. A check that refuses the migration if a writer still calls the old
--    assert or misses the new one.

-- ===========================================================================
-- A. The keys
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES
(
  'hours.manage', 'operations',
  'التشغيل: ادخال الساعات', 'Operations: hours entry',
  'يكتب ساعات كل المعدات في صفحة ساعات التشغيل ويعدلها ويحفظها، ويحدد الساعات الاساسية للمشروع والملاحظة. حفظه جاهز للفوترة مباشرة.',
  'Type, change and save the hours of every unit on the operating hours page, set the project''s standard hours and the note. A save is ready for invoicing at once.',
  false, NULL, ARRAY['sales.view'], false, 'database', 1150
),
(
  'hours.approve', 'operations',
  'التشغيل: اعتماد الساعات', 'Operations: hours approval',
  'يعتمد الساعات او يرجعها للتعديل او للفورمان، ويوقف شهر المعدة عن الفوترة او يفك ايقافه.',
  'Approve the hours or return them for changes or to the foreman, and hold a unit''s month from invoicing or release it.',
  false, NULL, ARRAY['sales.view'], false, 'database', 1160
)
ON CONFLICT (key) DO NOTHING;

UPDATE public.permissions
SET group_key = 'operations',
    name_ar = 'التشغيل: ادخال ساعات الفورمان',
    name_en = 'Operations: foreman hours entry',
    sort = 1170
WHERE key = 'hours.foreman_entry';

-- ===========================================================================
-- B. The grants
-- ===========================================================================
INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT rp.role_key, 'hours.manage', NULL
FROM public.role_permissions rp
WHERE rp.permission_key = 'sales.manage'
ON CONFLICT (role_key, permission_key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT rp.role_key, 'hours.approve', NULL
FROM public.role_permissions rp
WHERE rp.permission_key = 'sales.approve'
ON CONFLICT (role_key, permission_key) DO NOTHING;

DELETE FROM public.role_permissions
WHERE role_key = 'sales'
  AND permission_key = 'users.assignments';

-- ===========================================================================
-- C. The asserts
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.assert_hours_manage()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('hours.manage') THEN
    RAISE EXCEPTION 'hours_manage_required'
      USING ERRCODE = '42501',
            HINT = 'Typing the hours on the operating hours page needs the hours.manage permission.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_hours_manage() IS
  '0254: raises hours_manage_required (42501) unless the caller is signed in and holds hours.manage. Internal.';

REVOKE ALL ON FUNCTION public.assert_hours_manage() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assert_hours_approve()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('hours.approve') THEN
    RAISE EXCEPTION 'hours_approve_required'
      USING ERRCODE = '42501',
            HINT = 'Approving, returning or holding the hours needs the hours.approve permission.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_hours_approve() IS
  '0254: raises hours_approve_required (42501) unless the caller is signed in and holds hours.approve. Internal.';

REVOKE ALL ON FUNCTION public.assert_hours_approve() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- D. The eleven writers (latest bodies, only the assert call changed)
-- ===========================================================================
-- record_equipment_card_month: body of 20261209120000_0235_additional_shift_amount.sql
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

  -- A NEW or CHANGED additional figure needs the rental contract's
  -- additional rent (decision 4: a unit with no contract takes its basic
  -- figure only). 0235: by the contract's way — its percentage in mode pct,
  -- its fixed amount in mode amount; the token stays
  -- additional_shift_pct_missing (DETAIL no_contract | no_pct | no_amount).
  IF (COALESCE(v_add_hours, 0) > 0
      AND (NOT v_found OR v_add_hours IS DISTINCT FROM v_old.additional_hours))
     OR (COALESCE(v_add_days, 0) > 0
      AND (NOT v_found OR v_add_days IS DISTINCT FROM v_old.additional_days)) THEN
    SELECT * INTO v_pct FROM public.card_month_effective_additional(p_card_id);
    IF NOT COALESCE(v_pct.has_client_line, false)
       OR (v_pct.mode = 'amount' AND v_pct.amount IS NULL)
       OR (v_pct.mode IS DISTINCT FROM 'amount' AND v_pct.pct IS NULL) THEN
      RAISE EXCEPTION 'additional_shift_pct_missing'
        USING ERRCODE = '55000',
              DETAIL = CASE
                WHEN NOT COALESCE(v_pct.has_client_line, false) THEN 'no_contract'
                WHEN v_pct.mode = 'amount' THEN 'no_amount'
                ELSE 'no_pct'
              END,
              HINT = 'Additional work needs a rental contract with «نسبة ايجار الدوام الاضافي %» or its additional amount.';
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

-- record_equipment_card_months: body of 20261208160000_0232_card_month_note_without_hours.sql
CREATE OR REPLACE FUNCTION public.record_equipment_card_months(
  p_month date,
  p_items jsonb,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_standard_hours integer DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_card_id uuid;
  v_note_only boolean;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_hours_manage();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  -- An array of {"card_id": uuid, "hours": number, "note": text|null,
  -- "days": number|null, "additional_hours": number|null,
  -- "additional_days": number|null, "submit": boolean|null}.
  -- 0232: "hours": null (the key present) is a NOTE ALONE: no figure and no
  -- submit beside it, and "note" null removes the month's pending note.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  -- 0225: the project's standard hours of the month, stored first so the
  -- items below are stamped with it.
  IF p_standard_hours IS NOT NULL THEN
    IF p_company_id IS NULL OR p_project_id IS NULL THEN
      RAISE EXCEPTION 'invalid_project_month' USING ERRCODE = '22023';
    END IF;
    PERFORM public.set_project_month_standard_hours(p_company_id, p_project_id, p_month, p_standard_hours);
  END IF;

  -- In the array's order; one transaction, so a refused item (its own token)
  -- refuses the whole batch. An empty array records nothing and returns 0.
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'card_id') IS DISTINCT FROM 'string'
       OR NOT (v_item ? 'hours')
       OR jsonb_typeof(v_item -> 'hours') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_hours'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'submit'), 'null') NOT IN ('boolean', 'null') THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    v_note_only := jsonb_typeof(v_item -> 'hours') = 'null';
    IF v_note_only
       AND (COALESCE(jsonb_typeof(v_item -> 'days'), 'null') <> 'null'
         OR COALESCE(jsonb_typeof(v_item -> 'additional_hours'), 'null') <> 'null'
         OR COALESCE(jsonb_typeof(v_item -> 'additional_days'), 'null') <> 'null'
         OR COALESCE((v_item ->> 'submit')::boolean, false)) THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_item ->> 'card_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;

    IF v_note_only THEN
      PERFORM public.set_card_month_note(v_card_id, p_month, v_item ->> 'note');
    ELSE
      PERFORM public.record_equipment_card_month(
        v_card_id,
        p_month,
        (v_item ->> 'hours')::numeric,
        v_item ->> 'note',
        (v_item ->> 'days')::numeric,
        (v_item ->> 'additional_hours')::numeric,
        (v_item ->> 'additional_days')::numeric,
        COALESCE((v_item ->> 'submit')::boolean, false)
      );
    END IF;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- delete_equipment_card_month: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.delete_equipment_card_month(
  p_card_id uuid,
  p_month date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_old public.equipment_card_months%ROWTYPE;
BEGIN
  PERFORM public.assert_hours_manage();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  -- The card row first (the same lock order as the recorder).
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  SELECT m.* INTO v_old
  FROM public.equipment_card_months m
  WHERE m.equipment_card_id = p_card_id
    AND m.month = v_month
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found'
      USING ERRCODE = 'P0002',
            HINT = 'No hours are recorded for this card and month.';
  END IF;
  -- 0225: an invoiced month stays.
  IF v_old.status = 'invoiced' THEN
    RAISE EXCEPTION 'card_month_invoiced_locked'
      USING ERRCODE = '55000',
            HINT = 'An invoiced month cannot be changed.';
  END IF;

  DELETE FROM public.equipment_card_months WHERE id = v_old.id;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'month_deleted',
    jsonb_build_object(
      'month', v_month,
      'old_hours', v_old.hours,
      'note', v_old.note,
      'old_days', v_old.days,
      'old_additional_hours', v_old.additional_hours,
      'old_additional_days', v_old.additional_days,
      'old_status', v_old.status
    )
  );
END;
$$;

-- set_project_month_standard_hours: body of 20261208100000_0229_hours_ready_on_sales_entry.sql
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
  PERFORM public.assert_hours_manage();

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

-- set_card_month_note: body of 20261208160000_0232_card_month_note_without_hours.sql
CREATE OR REPLACE FUNCTION public.set_card_month_note(
  p_card_id uuid,
  p_month date,
  p_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_month_from date;
  v_month_to date;
  v_current_month date;
  v_note text;
BEGIN
  PERFORM public.assert_hours_manage();

  -- Any day of the month names the month; stored as its first day.
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  -- The card, locked first (the same lock order as the hours recorder, so a
  -- note and an hours entry of one month never cross).
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- The month lies within the card's visit, never after the current Saudi
  -- month (the rules of record_equipment_card_month).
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
            HINT = 'A note is written up to the current month only.';
  END IF;

  -- The note: trimmed, blank = none, at most 500 characters.
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  -- A month with hours keeps its note in the record.
  IF EXISTS (
    SELECT 1
    FROM public.equipment_card_months m
    WHERE m.equipment_card_id = p_card_id
      AND m.month = v_month
  ) THEN
    RAISE EXCEPTION 'card_month_recorded'
      USING ERRCODE = '55000',
            HINT = 'The month has recorded hours: its note is the record''s note.';
  END IF;

  IF v_note IS NULL THEN
    DELETE FROM public.equipment_card_month_notes n
    WHERE n.equipment_card_id = p_card_id
      AND n.month = v_month;
    RETURN;
  END IF;

  INSERT INTO public.equipment_card_month_notes AS n (
    equipment_card_id, month, note, created_by, updated_by
  ) VALUES (
    p_card_id, v_month, v_note, auth.uid(), auth.uid()
  )
  ON CONFLICT (equipment_card_id, month) DO UPDATE
    SET note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by
    WHERE n.note IS DISTINCT FROM EXCLUDED.note;
END;
$$;

-- submit_card_months: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.submit_card_months(p_month_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec public.equipment_card_months%ROWTYPE;
  v_expected integer;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_hours_manage();

  IF p_month_ids IS NULL OR cardinality(p_month_ids) = 0 OR array_position(p_month_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_month_ids) AS x;

  -- The cards first, in id order, then the records in id order.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids))
  ORDER BY c.id
  FOR UPDATE;

  FOR v_rec IN
    SELECT m.* FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.id
    FOR UPDATE
  LOOP
    IF v_rec.status <> 'draft' THEN
      RAISE EXCEPTION 'card_month_not_draft'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    UPDATE public.equipment_card_months SET status = 'under_review' WHERE id = v_rec.id;
    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'month_submitted',
      jsonb_build_object('month', v_rec.month, 'month_id', v_rec.id)
    );
    v_count := v_count + 1;
  END LOOP;

  IF v_count <> v_expected THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_count;
END;
$$;

-- approve_card_months: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.approve_card_months(p_month_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec public.equipment_card_months%ROWTYPE;
  v_expected integer;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_hours_approve();

  IF p_month_ids IS NULL OR cardinality(p_month_ids) = 0 OR array_position(p_month_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_month_ids) AS x;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids))
  ORDER BY c.id
  FOR UPDATE;

  FOR v_rec IN
    SELECT m.* FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.id
    FOR UPDATE
  LOOP
    IF v_rec.status <> 'under_review' THEN
      RAISE EXCEPTION 'card_month_not_under_review'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    UPDATE public.equipment_card_months
    SET status = 'ready',
        reviewed_at = now(),
        reviewed_by = auth.uid()
    WHERE id = v_rec.id;
    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'month_approved',
      jsonb_build_object(
        'month', v_rec.month,
        'month_id', v_rec.id,
        'hours', v_rec.hours,
        'days', v_rec.days,
        'additional_hours', v_rec.additional_hours,
        'additional_days', v_rec.additional_days,
        'standard_hours', v_rec.standard_hours
      )
    );
    v_count := v_count + 1;
  END LOOP;

  IF v_count <> v_expected THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_count;
END;
$$;

-- return_card_months: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.return_card_months(p_month_ids uuid[], p_note text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec public.equipment_card_months%ROWTYPE;
  v_note text;
  v_expected integer;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_hours_approve();

  IF p_month_ids IS NULL OR cardinality(p_month_ids) = 0 OR array_position(p_month_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_month_ids) AS x;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids))
  ORDER BY c.id
  FOR UPDATE;

  FOR v_rec IN
    SELECT m.* FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.id
    FOR UPDATE
  LOOP
    IF v_rec.status <> 'ready' THEN
      RAISE EXCEPTION 'card_month_not_ready'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    UPDATE public.equipment_card_months
    SET status = 'under_review',
        reviewed_at = NULL,
        reviewed_by = NULL
    WHERE id = v_rec.id;
    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'month_returned',
      jsonb_build_object('month', v_rec.month, 'month_id', v_rec.id, 'via', 'approver', 'note', v_note)
    );
    v_count := v_count + 1;
  END LOOP;

  IF v_count <> v_expected THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_count;
END;
$$;

-- hold_card_month: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.hold_card_month(
  p_card_id uuid,
  p_month date,
  p_reason_id uuid,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_month_from date;
  v_month_to date;
  v_reason public.billing_hold_reasons%ROWTYPE;
  v_note text;
  v_status text;
  v_old public.equipment_card_month_holds%ROWTYPE;
  v_id uuid;
BEGIN
  PERFORM public.assert_hours_approve();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  PERFORM 1 FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  SELECT v.month_from, v.month_to INTO v_month_from, v_month_to
  FROM public.card_visit_months(p_card_id) v;
  IF v_month < v_month_from OR (v_month_to IS NOT NULL AND v_month > v_month_to) THEN
    RAISE EXCEPTION 'month_outside_card'
      USING ERRCODE = '55000',
            HINT = 'The month lies outside the card''s visit.';
  END IF;
  IF v_month > date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'month_in_future'
      USING ERRCODE = '55000',
            HINT = 'Hours are recorded up to the current month only.';
  END IF;

  SELECT * INTO v_reason FROM public.billing_hold_reasons r WHERE r.id = p_reason_id;
  IF NOT FOUND OR NOT v_reason.is_active THEN
    RAISE EXCEPTION 'invalid_hold_reason' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  IF v_reason.requires_note AND v_note IS NULL THEN
    RAISE EXCEPTION 'hold_note_required' USING ERRCODE = '22023';
  END IF;

  -- An invoiced month cannot be held.
  SELECT m.status INTO v_status
  FROM public.equipment_card_months m
  WHERE m.equipment_card_id = p_card_id AND m.month = v_month
  FOR UPDATE;
  IF v_status = 'invoiced' THEN
    RAISE EXCEPTION 'card_month_invoiced_locked'
      USING ERRCODE = '55000',
            HINT = 'An invoiced month cannot be changed.';
  END IF;

  SELECT * INTO v_old
  FROM public.equipment_card_month_holds h
  WHERE h.equipment_card_id = p_card_id AND h.month = v_month
  FOR UPDATE;
  IF FOUND THEN
    IF v_old.reason_id = v_reason.id AND v_old.note IS NOT DISTINCT FROM v_note THEN
      RETURN v_old.id;
    END IF;
    UPDATE public.equipment_card_month_holds
    SET reason_id = v_reason.id, note = v_note
    WHERE id = v_old.id;
    v_id := v_old.id;
  ELSE
    INSERT INTO public.equipment_card_month_holds (equipment_card_id, month, reason_id, note, created_by)
    VALUES (p_card_id, v_month, v_reason.id, v_note, auth.uid())
    RETURNING id INTO v_id;
  END IF;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'month_held',
    jsonb_build_object(
      'month', v_month,
      'hold_id', v_id,
      'reason_id', v_reason.id,
      'reason_code', v_reason.code,
      'note', v_note,
      'old_reason_id', v_old.reason_id,
      'old_note', v_old.note,
      'status', v_status
    )
  );
  RETURN v_id;
END;
$$;

-- release_card_month_hold: body of 20261206100000_0225_card_month_review.sql
CREATE OR REPLACE FUNCTION public.release_card_month_hold(p_card_id uuid, p_month date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_old public.equipment_card_month_holds%ROWTYPE;
  v_code text;
BEGIN
  PERFORM public.assert_hours_approve();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  PERFORM 1 FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.equipment_card_month_holds h
  WHERE h.equipment_card_id = p_card_id AND h.month = v_month
  RETURNING h.* INTO v_old;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_hold_not_found'
      USING ERRCODE = 'P0002',
            HINT = 'This card and month are not held.';
  END IF;

  SELECT r.code INTO v_code FROM public.billing_hold_reasons r WHERE r.id = v_old.reason_id;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'month_released',
    jsonb_build_object(
      'month', v_month,
      'reason_id', v_old.reason_id,
      'reason_code', v_code,
      'note', v_old.note,
      'held_at', v_old.created_at
    )
  );
END;
$$;

-- return_card_months_to_foreman: body of 20261216140000_0251_foreman_hours_entry.sql
CREATE OR REPLACE FUNCTION public.return_card_months_to_foreman(
  p_month_ids uuid[],
  p_reason text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_rec public.equipment_card_months%ROWTYPE;
  v_reason text;
  v_expected integer;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_hours_approve();

  IF p_month_ids IS NULL OR cardinality(p_month_ids) = 0 OR array_position(p_month_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  v_reason := NULLIF(btrim(p_reason), '');
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'return_reason_required' USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_month_ids) AS x;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids))
  ORDER BY c.id
  FOR UPDATE;

  FOR v_rec IN
    SELECT m.* FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.id
    FOR UPDATE
  LOOP
    IF v_rec.status = 'invoiced' THEN
      RAISE EXCEPTION 'card_month_invoiced_locked'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    IF v_rec.status NOT IN ('under_review', 'ready') THEN
      RAISE EXCEPTION 'card_month_not_under_review'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    IF v_rec.foreman_entered_by IS NULL THEN
      RAISE EXCEPTION 'card_month_not_from_foreman'
        USING ERRCODE = '55000',
              DETAIL = v_rec.id::text;
    END IF;
    UPDATE public.equipment_card_months
    SET status = 'draft',
        reviewed_at = NULL,
        reviewed_by = NULL,
        return_reason = v_reason,
        returned_at = now(),
        returned_by = auth.uid()
    WHERE id = v_rec.id;
    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'month_returned',
      jsonb_build_object('month', v_rec.month, 'month_id', v_rec.id, 'via', 'to_foreman', 'note', v_reason, 'old_status', v_rec.status)
    );
    v_count := v_count + 1;
  END LOOP;

  IF v_count <> v_expected THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_count;
END;
$$;

-- ===========================================================================
-- E. The comments say which key now gates each writer
-- ===========================================================================
DO $$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.oid::regprocedure AS sig, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'record_equipment_card_month', 'record_equipment_card_months',
        'delete_equipment_card_month', 'set_project_month_standard_hours',
        'set_card_month_note', 'submit_card_months',
        'approve_card_months', 'return_card_months', 'hold_card_month',
        'release_card_month_hold', 'return_card_months_to_foreman'
      )
  LOOP
    EXECUTE format(
      'COMMENT ON FUNCTION %s IS %L',
      v_fn.sig,
      coalesce(obj_description(v_fn.oid, 'pg_proc') || ' ', '')
        || CASE
             WHEN v_fn.proname IN (
               'approve_card_months', 'return_card_months', 'hold_card_month',
               'release_card_month_hold', 'return_card_months_to_foreman'
             )
             THEN '0254: needs hours.approve (hours_approve_required) instead of sales.approve.'
             ELSE '0254: needs hours.manage (hours_manage_required) instead of sales.manage.'
           END
    );
  END LOOP;
END;
$$;

-- ===========================================================================
-- F. Refuse the migration if a writer is not switched
-- ===========================================================================
DO $$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ')
  INTO v_bad
  FROM pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND (
      (p.proname IN (
         'record_equipment_card_month', 'record_equipment_card_months',
         'delete_equipment_card_month', 'set_project_month_standard_hours',
         'set_card_month_note', 'submit_card_months'
       )
       AND (p.prosrc LIKE '%assert_sales_manage()%'
            OR p.prosrc NOT LIKE '%assert_hours_manage()%'))
      OR
      (p.proname IN (
         'approve_card_months', 'return_card_months', 'hold_card_month',
         'release_card_month_hold', 'return_card_months_to_foreman'
       )
       AND (p.prosrc LIKE '%assert_sales_approve()%'
            OR p.prosrc NOT LIKE '%assert_hours_approve()%'))
    );

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '0254: writers not switched: %', v_bad;
  END IF;

  IF (SELECT count(*) FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname IN (
          'record_equipment_card_month', 'record_equipment_card_months',
          'delete_equipment_card_month', 'set_project_month_standard_hours',
          'set_card_month_note', 'submit_card_months',
          'approve_card_months', 'return_card_months', 'hold_card_month',
          'release_card_month_hold', 'return_card_months_to_foreman'
        )) <> 11 THEN
    RAISE EXCEPTION '0254: expected exactly eleven hours writers (one signature each)';
  END IF;
END;
$$;
