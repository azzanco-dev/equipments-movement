-- 0225: the rental cycle, stage 3 «ساعات التشغيل» — the review of a unit's
-- month (draft → under review → ready to invoice), the holds «موقوف عن
-- الفوترة» with their reasons, the month's standard hours per company and
-- project, the additional shift («الاضافي») in hours or days, and the reads
-- of the hub page. Apply after 0224, BEFORE the hours screens of stage 3.
--
-- Owner 2026-12-06: «نبغى نقفل … الساعات بنفس اللي في فيقما» — the approved
-- Figma frame 379:10934 «ساعات التشغيل / الصفحة» (phone 384:9798) is the
-- reference; where the build plan (.claude/plans/rental-cycle-build-plan.md,
-- the planned 0225–0227, merged into this one file) and the frame disagree,
-- the FRAME wins:
--   - the frame has a fourth state before review: a unit whose hours are
--     saved but not sent shows «بانتظار الساعات» with «ارسال للمراجعة», so
--     a record starts as 'draft' (the plan started it at 'under_review');
--   - the standard hours are ONE number per company + project + month
--     («القياسية لشهر سبتمبر [260] ساعة · لكل معدات المشروع هذا الشهر»), so the
--     record functions take no per-unit standard hours (the plan's
--     p_standard_hours per record is dropped); the number is stamped on the
--     record when it is saved and re-stamped when the project's number
--     changes;
--   - the month tabs «سبتمبر (9)» carry the month NUMBER, not a count.
--   The frame shows an additional figure typed on a unit with «لا توجد نسبة»
--   («الاضافي ينتظر النسبة»); the owner's note of 2026-12-05 («additional hours
--   on a card with no rental contract are refused until one exists») and the
--   lead's decision 4 win for SAVING: a new or changed additional figure
--   without a contract percentage is refused (additional_shift_pct_missing);
--   a stored additional figure whose percentage disappears LATER reads as
--   «الاضافي ينتظر النسبة» (client_due_additional NULL).
--
-- The LEAD's decisions, to be confirmed by the owner:
--   1. typing / saving / sending hours needs sales.manage; «اعتماد», «رجوع
--      للمراجعة», «ايقاف عن الفوترة» and its release need sales.approve; NO
--      new permission key (the plan's sales.hours.enter / .approve are not
--      created);
--   2. the month's standard hours of a project: a SUGGESTION (days of the
--      month without Fridays × 10, month_days_standard_hours) that the user
--      may change, stored per company + project + month;
--   3. a unit priced per day or week takes extra DAYS the way an hourly or
--      monthly one takes extra hours; the extra is paid at price × the
--      contract's «نسبة ايجار الدوام الاضافي %»;
--   4. a unit with no rental contract is listed and takes its basic figure;
--      its EXTRA figure is refused until it is on a contract with a
--      percentage;
--   5. price locks stay as they are («خليها نفس ماهي»): dues are computed on
--      read from the CURRENT prices; 'invoiced' exists as a status but
--      nothing sets it until the invoices stage (the invoiced figures read 0);
--   6. «ارفاق كرت التحضير» (a file per project-month) is NOT built: the build
--      plan designs no table or bucket for it (only the hold reason «لا يوجد
--      كرت تحضير»).
--
-- A. equipment_card_months gains additional_hours, additional_days,
--    standard_hours (the divisor stamped with the month), status ('draft',
--    'under_review', 'ready', 'invoiced'), reviewed_at, reviewed_by; the
--    existing rows read 'under_review' (ADD COLUMN with a constant default,
--    no row rewritten by an UPDATE), then the default becomes 'draft'.
--    Backfill (equipment_card_months_updated_at DISABLED around it):
--    standard_hours := the divisor the row was computed with until now
--    (the client line's standard hours — open line first, else the latest —
--    else the card's). Hours, days, notes and every price are untouched.
-- B. billing_hold_reasons («اسباب عدم الفوترة», seeded), the holds
--    equipment_card_month_holds and project_month_standard_hours.
-- C. equipment_card_events_type_check: 0185's list plus month_submitted,
--    month_approved, month_returned, month_held, month_released,
--    standard_hours_changed.
-- D. Helpers: month_days_standard_hours(date), card_month_additional_due(…),
--    card_visit_months(uuid) (internal), card_month_effective_pct(uuid)
--    (internal).
-- E. Writers: record_equipment_card_month (5-arg DROPPED, 8-arg created;
--    the old call still resolves), record_equipment_card_months (2-arg
--    DROPPED, 5-arg created; the old call still resolves),
--    set_project_month_standard_hours, submit_card_months,
--    approve_card_months, return_card_months, hold_card_month,
--    release_card_month_hold, delete_equipment_card_month (same signature,
--    refuses an invoiced month).
-- F. Views: sales_card_months and sales_card_month_slots — the 0189
--    definitions VERBATIM (every old column keeps its name, order and
--    meaning, so the first OperationsHoursScreen keeps working) plus
--    trailing columns (status, display_status, the additional figures, the
--    standard hours, the effective client price, the percentages, the dues
--    basic / additional / total on both sides, the hold, the usual figure).
-- G. Readers of the hub (SECURITY INVOKER, so RLS applies):
--    sales_hours_rows(date), sales_hours_hub(date),
--    sales_hours_attention(date).
-- H. The closing guard.
--
-- Lock order (every writer): the card row(s) FOR UPDATE first (several in
-- card id order), then the month record(s) (in id order), then the hold or
-- the project-month row. No movement row or advisory key is taken.
--
-- New stable tokens: invalid_additional_hours, invalid_additional_days,
-- invalid_project_month, invalid_hold_reason, hold_note_required (22023);
-- additional_shift_pct_missing, card_month_invoiced_locked,
-- card_month_not_draft, card_month_not_under_review, card_month_not_ready
-- (55000); card_month_hold_not_found (P0002). Reused: invalid_month,
-- invalid_card, month_outside_card, month_in_future, invalid_hours,
-- invalid_days, invalid_note, invalid_items, invalid_company,
-- invalid_project, invalid_standard_hours, card_month_not_found,
-- sales_manage_required, sales_approve_required.
--
-- KNOWN GAPS (accepted): the dues of un-invoiced months follow later price
-- and percentage edits (decision 5); the additional figures do not yet
-- reduce the contract quantity (owner «نعم تنقص من الكمية», a read-side
-- change of the contract page); hold reasons have no settings page yet.
--
-- Rollout: 0222, 0223, 0224 (applied), then 0225, then the stage 3 screens.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal (counts only)
-- ===========================================================================
--   SELECT count(*) AS months,
--          count(*) FILTER (WHERE l.id IS NOT NULL) AS on_client_line
--   FROM public.equipment_card_months m
--   LEFT JOIN public.client_po_equipment l ON l.equipment_card_id = m.equipment_card_id;
--
--   SELECT date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh')::date AS first_month,
--          count(*) FROM public.sales_equipment_cards sc GROUP BY 1 ORDER BY 1;

-- ===========================================================================
-- A. equipment_card_months: the review columns
-- ===========================================================================
ALTER TABLE public.equipment_card_months
  ADD COLUMN additional_hours numeric(8, 2)
    CONSTRAINT equipment_card_months_additional_hours_check
      CHECK (additional_hours IS NULL OR (additional_hours >= 0 AND additional_hours <= 9999)),
  ADD COLUMN additional_days numeric(5, 2)
    CONSTRAINT equipment_card_months_additional_days_check
      CHECK (additional_days IS NULL OR (additional_days >= 0 AND additional_days <= 31)),
  ADD COLUMN standard_hours integer
    CONSTRAINT equipment_card_months_standard_hours_check
      CHECK (standard_hours IS NULL OR (standard_hours >= 1 AND standard_hours <= 744)),
  ADD COLUMN status text NOT NULL DEFAULT 'under_review'
    CONSTRAINT equipment_card_months_status_check
      CHECK (status IN ('draft', 'under_review', 'ready', 'invoiced')),
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- The rows recorded so far were typed and never approved: under review.
-- From now on a record starts as a draft (the functions set it explicitly).
ALTER TABLE public.equipment_card_months
  ALTER COLUMN status SET DEFAULT 'draft';

ALTER TABLE public.equipment_card_months
  ADD CONSTRAINT equipment_card_months_reviewed_check
    CHECK ((status IN ('ready', 'invoiced')) = (reviewed_at IS NOT NULL));

CREATE INDEX equipment_card_months_month_status_idx
  ON public.equipment_card_months (month, status);

-- Backfill: the divisor each existing row was computed with (the 0189 views:
-- the client line's standard hours, else the card's). Not an edit by a user:
-- updated_at does not move.
ALTER TABLE public.equipment_card_months DISABLE TRIGGER equipment_card_months_updated_at;

UPDATE public.equipment_card_months m
SET standard_hours = COALESCE(
  (
    SELECT l.standard_hours
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = m.equipment_card_id
    ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
    LIMIT 1
  ),
  c.standard_hours
)
FROM public.equipment_cards c
WHERE c.id = m.equipment_card_id
  AND m.standard_hours IS NULL;

ALTER TABLE public.equipment_card_months ENABLE TRIGGER equipment_card_months_updated_at;

COMMENT ON COLUMN public.equipment_card_months.additional_hours IS
  '0225: «الاضافي» in hours of an hourly or monthly unit (0 to 9999; NULL = none), paid at price × the rental contract''s «نسبة ايجار الدوام الاضافي %» (card_month_additional_due). Refused without a contract percentage (additional_shift_pct_missing).';
COMMENT ON COLUMN public.equipment_card_months.additional_days IS
  '0225: «الاضافي» in days of a daily or weekly unit (0 to 31; NULL = none), paid like additional_hours.';
COMMENT ON COLUMN public.equipment_card_months.standard_hours IS
  '0225: the divisor of a monthly price for this month, stamped on save from project_month_standard_hours (else month_days_standard_hours) and re-stamped by set_project_month_standard_hours. Rows before 0225 carry the divisor they were computed with (the client line''s, else the card''s standard hours).';
COMMENT ON COLUMN public.equipment_card_months.status IS
  '0225: draft (saved, «بانتظار الساعات» + «ارسال للمراجعة») → under_review («تحت المراجعة») → ready («جاهز للفوترة», approved by sales.approve) → invoiced (set only by the invoices stage; locks the record). A change of a figure returns a ready record to under_review. Rows before 0225 read under_review.';
COMMENT ON COLUMN public.equipment_card_months.reviewed_at IS
  '0225: when the month was approved (set exactly while status is ready or invoiced).';

-- ===========================================================================
-- B. The hold reasons, the holds, the month's standard hours
-- ===========================================================================
CREATE TABLE public.billing_hold_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE,
  name_ar text NOT NULL
    CONSTRAINT billing_hold_reasons_name_ar_check CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 100),
  name_en text NOT NULL
    CONSTRAINT billing_hold_reasons_name_en_check CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 100),
  requires_note boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.billing_hold_reasons IS
  '0225 «اسباب عدم الفوترة»: why a unit-month is held from invoicing («موقوف عن الفوترة»). Seeded with no_timesheet «لا يوجد كرت تحضير», no_po «لا يوجد امر شراء» and other «اخرى» (requires a note). Read by sales.view or purchasing.view; no write path yet (a settings page comes later).';

ALTER TABLE public.billing_hold_reasons ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_billing_hold_reasons ON public.billing_hold_reasons
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

GRANT SELECT ON public.billing_hold_reasons TO authenticated;

CREATE TRIGGER billing_hold_reasons_updated_at
  BEFORE UPDATE ON public.billing_hold_reasons
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.billing_hold_reasons (code, name_ar, name_en, requires_note, sort) VALUES
  ('no_timesheet', 'لا يوجد كرت تحضير', 'No timesheet', false, 10),
  ('no_po', 'لا يوجد امر شراء', 'No purchase order', false, 20),
  ('other', 'اخرى', 'Other', true, 90);

CREATE TABLE public.equipment_card_month_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE CASCADE,
  month date NOT NULL
    CONSTRAINT equipment_card_month_holds_month_check
      CHECK (month = date_trunc('month', month::timestamp)::date),
  reason_id uuid NOT NULL REFERENCES public.billing_hold_reasons(id) ON DELETE RESTRICT,
  note text
    CONSTRAINT equipment_card_month_holds_note_check
      CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT equipment_card_month_holds_unique UNIQUE (equipment_card_id, month)
);

CREATE INDEX equipment_card_month_holds_month_idx
  ON public.equipment_card_month_holds (month, equipment_card_id);

COMMENT ON TABLE public.equipment_card_month_holds IS
  '0225 «موقوف عن الفوترة»: one hold per card and Saudi month, with its reason and note; it may exist with or without recorded hours. Written only by hold_card_month / release_card_month_hold (sales.approve); read by sales.view or purchasing.view. A deleted card takes its holds with it.';

ALTER TABLE public.equipment_card_month_holds ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_equipment_card_month_holds ON public.equipment_card_month_holds
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

GRANT SELECT ON public.equipment_card_month_holds TO authenticated;

CREATE TRIGGER equipment_card_month_holds_updated_at
  BEFORE UPDATE ON public.equipment_card_month_holds
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE TABLE public.project_month_standard_hours (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  month date NOT NULL
    CONSTRAINT project_month_standard_hours_month_check
      CHECK (month = date_trunc('month', month::timestamp)::date),
  standard_hours integer NOT NULL
    CONSTRAINT project_month_standard_hours_value_check
      CHECK (standard_hours >= 1 AND standard_hours <= 744),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, project_id, month)
);

COMMENT ON TABLE public.project_month_standard_hours IS
  '0225 «القياسية لشهر …»: the standard hours of one company + project in one Saudi month, for every unit of the project that month (the divisor of a monthly price). Absent = the suggestion month_days_standard_hours(month). Written only by set_project_month_standard_hours (sales.manage), which re-stamps the month''s records; read by sales.view or purchasing.view.';

ALTER TABLE public.project_month_standard_hours ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_project_month_standard_hours ON public.project_month_standard_hours
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

GRANT SELECT ON public.project_month_standard_hours TO authenticated;

CREATE TRIGGER project_month_standard_hours_updated_at
  BEFORE UPDATE ON public.project_month_standard_hours
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ===========================================================================
-- C. The card events gain the review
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
      'month_held', 'month_released', 'standard_hours_changed'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened) and, since 0225, the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

-- ===========================================================================
-- D. Helpers
-- ===========================================================================
-- D1. The suggestion of a month's standard hours.
CREATE FUNCTION public.month_days_standard_hours(p_month date)
RETURNS integer
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = public, pg_temp
AS $$
  SELECT (count(*) * 10)::integer
  FROM generate_series(
    date_trunc('month', p_month::timestamp),
    date_trunc('month', p_month::timestamp) + interval '1 month' - interval '1 day',
    interval '1 day'
  ) AS d(day)
  WHERE extract(isodow FROM d.day) <> 5
$$;

COMMENT ON FUNCTION public.month_days_standard_hours(date) IS
  '0225: the SUGGESTED standard hours of a month = the days of the month that are not Fridays × 10 (September 2026: 26 × 10 = 260). The hub offers it; the user may store another number per company + project + month (project_month_standard_hours).';

REVOKE ALL ON FUNCTION public.month_days_standard_hours(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.month_days_standard_hours(date) TO authenticated;

-- D2. The additional part of a month's due.
CREATE FUNCTION public.card_month_additional_due(
  p_price numeric,
  p_rate_unit text,
  p_additional_hours numeric,
  p_standard_hours integer,
  p_additional_days numeric,
  p_pct numeric
)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN COALESCE(
           CASE WHEN p_rate_unit IN ('day', 'week') THEN p_additional_days ELSE p_additional_hours END,
           0
         ) = 0 THEN 0
    WHEN p_pct IS NULL THEN NULL
    ELSE round(
      public.card_month_due(
        p_price, p_rate_unit, COALESCE(p_additional_hours, 0), p_standard_hours,
        COALESCE(p_additional_days, 0)
      ) * p_pct / 100,
      2
    )
  END
$$;

COMMENT ON FUNCTION public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric) IS
  '0225: the additional («الاضافي») part of a month''s due = card_month_due(price, unit, additional hours, standard hours, additional days) × pct ÷ 100 — the additional DAYS for a day / week price, the additional HOURS otherwise; 0 when there is no additional figure; NULL when there is one but no percentage («الاضافي ينتظر النسبة») or no price.';

REVOKE ALL ON FUNCTION public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric) TO authenticated;

-- D3. The months of a card's visit (the 0189 rule of record_equipment_card_month).
CREATE FUNCTION public.card_visit_months(
  p_card_id uuid,
  OUT month_from date,
  OUT month_to date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry_log_id uuid;
  v_card_created_at timestamptz;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_next_type text;
  v_next_at timestamptz;
BEGIN
  SELECT c.entry_log_id, c.created_at INTO v_entry_log_id, v_card_created_at
  FROM public.equipment_cards c
  WHERE c.id = p_card_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.id = v_entry_log_id;
  IF FOUND THEN
    month_from := date_trunc('month', v_entry.recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    SELECT n.movement_type, n.recorded_at INTO v_next_type, v_next_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = v_entry.equipment_id
      AND n.movement_context = v_entry.movement_context
      AND (n.recorded_at, n.id) > (v_entry.recorded_at, v_entry.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1;
    IF FOUND AND v_next_type = 'exit' THEN
      month_to := date_trunc('month', v_next_at AT TIME ZONE 'Asia/Riyadh')::date;
    END IF;
  ELSE
    month_from := date_trunc('month', v_card_created_at AT TIME ZONE 'Asia/Riyadh')::date;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.card_visit_months(uuid) IS
  '0225: the Saudi months of a card''s VISIT (the 0189 rule): month_from = the month of its entry (the month the card was created when the entry row is gone), month_to = the month of the exit that closes the entry (the unit''s next movement in the entry''s context by (recorded_at, id)), NULL while inside. Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.card_visit_months(uuid) FROM PUBLIC, anon, authenticated;

-- D4. The percentage of the card's rental contract (the client line of
-- sales_equipment_cards: the open contract's line first, else the latest).
CREATE FUNCTION public.card_month_effective_pct(
  p_card_id uuid,
  OUT has_client_line boolean,
  OUT additional_pct numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (cl.line_id IS NOT NULL), cl.pct
  FROM (SELECT 1) one
  LEFT JOIN LATERAL (
    SELECT l.id AS line_id, p.additional_shift_pct AS pct
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = p_card_id
    ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
    LIMIT 1
  ) cl ON true
$$;

COMMENT ON FUNCTION public.card_month_effective_pct(uuid) IS
  '0225: whether a card has a rental-contract (client PO) line and that contract''s «نسبة ايجار الدوام الاضافي %» (the line on the OPEN contract first, else the latest — the client line of sales_equipment_cards). Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_effective_pct(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- E. The writers
-- ===========================================================================
-- E1. record_equipment_card_month: the 0189 rules plus the additional
-- figures, the stamped standard hours and the status. The five-argument
-- function is dropped first: kept beside the new one, a named call of the
-- live screen could not tell the two apart.
DROP FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric);

CREATE FUNCTION public.record_equipment_card_month(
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
    v_status := CASE WHEN COALESCE(p_submit, false) THEN 'under_review' ELSE 'draft' END;
    INSERT INTO public.equipment_card_months (
      equipment_card_id, month, hours, days, note, created_by,
      additional_hours, additional_days, standard_hours, status
    ) VALUES (
      p_card_id, v_month, v_hours, v_days, v_note, auth.uid(),
      v_add_hours, v_add_days, v_std, v_status
    )
    RETURNING id INTO v_id;

    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_recorded',
      jsonb_build_object(
        'month', v_month, 'hours', v_hours, 'days', v_days, 'note', v_note,
        'additional_hours', v_add_hours, 'additional_days', v_add_days,
        'standard_hours', v_std, 'status', v_status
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

  -- A changed figure returns an approved month to review; «ارسال للمراجعة»
  -- moves a draft on.
  v_status := v_old.status;
  IF v_figures_changed AND v_status = 'ready' THEN
    v_status := 'under_review';
  END IF;
  IF COALESCE(p_submit, false) AND v_status = 'draft' THEN
    v_status := 'under_review';
  END IF;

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
      reviewed_at = CASE WHEN v_status IN ('ready', 'invoiced') THEN reviewed_at END,
      reviewed_by = CASE WHEN v_status IN ('ready', 'invoiced') THEN reviewed_by END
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
  IF v_old.status = 'ready' AND v_status = 'under_review' THEN
    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_returned',
      jsonb_build_object('month', v_month, 'via', 'figures_changed', 'note', NULL::text)
    );
  END IF;
  IF v_old.status = 'draft' AND v_status = 'under_review' THEN
    PERFORM public.record_equipment_card_event(
      p_card_id,
      'month_submitted',
      jsonb_build_object('month', v_month, 'month_id', v_id)
    );
  END IF;
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean) IS
  '0172/0185/0189/0225: records ONE card''s Saudi month (p_month normalised to the first day; within the card''s visit: month_outside_card; not after the current month: month_in_future): hours (0 to 9999: invalid_hours), days (NULL or 0 to 31: invalid_days), note (invalid_note) and, since 0225, the additional figures p_additional_hours (0 to 9999: invalid_additional_hours) / p_additional_days (0 to 31: invalid_additional_days) — NULL = unchanged, none on a new record; a new or changed figure above 0 needs the rental contract''s percentage (additional_shift_pct_missing 55000, DETAIL no_contract | no_pct). The record''s standard_hours is stamped from project_month_standard_hours, else month_days_standard_hours. A new record is draft (under_review with p_submit); a changed figure returns a ready record to under_review (event month_returned {via: figures_changed}); p_submit moves a draft to under_review (event month_submitted); an invoiced record is locked (card_month_invoiced_locked). Events month_recorded / month_updated with the old values. Locks the card row first. Needs sales.manage. Returns the record id.';

REVOKE ALL ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  TO authenticated;

-- E2. set_project_month_standard_hours (before the batch, which calls it).
CREATE FUNCTION public.set_project_month_standard_hours(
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

  -- Re-stamp the month's records of the project that are not invoiced. A
  -- ready record of a MONTH-priced card (the only unit the divisor moves)
  -- goes back to review.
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
    v_new_status := CASE
      WHEN v_rec.status = 'ready' AND v_rec.rate_unit = 'month' THEN 'under_review'
      ELSE v_rec.status
    END;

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
    IF v_new_status <> v_rec.status THEN
      PERFORM public.record_equipment_card_event(
        v_rec.equipment_card_id,
        'month_returned',
        jsonb_build_object('month', v_month, 'via', 'standard_hours_changed', 'note', NULL::text)
      );
    END IF;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) IS
  '0225: stores «القياسية لشهر …» for one company + project + Saudi month (1 to 744: invalid_standard_hours; invalid_company, invalid_project, invalid_month, month_in_future) and re-stamps the standard_hours of that month''s records of the project''s cards that are not invoiced (event standard_hours_changed; a ready record of a month-priced card goes back to under_review with month_returned {via: standard_hours_changed}). Locks the project''s cards first. Returns the number of records re-stamped. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) TO authenticated;

-- E3. record_equipment_card_months: the batch «حفظ N».
DROP FUNCTION public.record_equipment_card_months(date, jsonb);

CREATE FUNCTION public.record_equipment_card_months(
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
  v_count integer := 0;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  -- An array of {"card_id": uuid, "hours": number, "note": text|null,
  -- "days": number|null, "additional_hours": number|null,
  -- "additional_days": number|null, "submit": boolean|null}.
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
       OR jsonb_typeof(v_item -> 'hours') IS DISTINCT FROM 'number'
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_hours'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'submit'), 'null') NOT IN ('boolean', 'null') THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_item ->> 'card_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;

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
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) IS
  '0172/0185/0225: the batch entry of one month («حفظ N»): when p_standard_hours is given it is first stored for p_company_id + p_project_id through set_project_month_standard_hours (both required: invalid_project_month); then p_items, an array of {card_id, hours, note|null, days|null, additional_hours|null, additional_days|null, submit|null} (shape → invalid_items), each recorded through record_equipment_card_month in order inside ONE transaction, so a refused item refuses the whole batch with its own token. The 0172 call (p_month, p_items) still works. Returns the number of items recorded. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) TO authenticated;

-- E4. submit / approve / return: one status move for many records.
CREATE FUNCTION public.submit_card_months(p_month_ids uuid[])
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
  PERFORM public.assert_sales_manage();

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

COMMENT ON FUNCTION public.submit_card_months(uuid[]) IS
  '0225: «ارسال للمراجعة» — moves each given month record from draft to under_review (card_month_not_draft 55000, DETAIL = the record id; an unknown id: card_month_not_found P0002; an empty or NULL array or a NULL id: invalid_items), event month_submitted. All or nothing. Needs sales.manage. Returns the count.';

REVOKE ALL ON FUNCTION public.submit_card_months(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_card_months(uuid[]) TO authenticated;

CREATE FUNCTION public.approve_card_months(p_month_ids uuid[])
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
  PERFORM public.assert_sales_approve();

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

COMMENT ON FUNCTION public.approve_card_months(uuid[]) IS
  '0225: «اعتماد» — moves each given month record from under_review to ready with reviewed_at / reviewed_by (card_month_not_under_review 55000, DETAIL = the record id; card_month_not_found P0002; invalid_items), event month_approved with the figures. A hold is independent (a held month stays held). All or nothing. Needs sales.approve. Returns the count.';

REVOKE ALL ON FUNCTION public.approve_card_months(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_card_months(uuid[]) TO authenticated;

CREATE FUNCTION public.return_card_months(p_month_ids uuid[], p_note text DEFAULT NULL)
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
  PERFORM public.assert_sales_approve();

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

COMMENT ON FUNCTION public.return_card_months(uuid[], text) IS
  '0225: «رجوع للمراجعة» — moves each given month record from ready back to under_review, clearing reviewed_at / reviewed_by (card_month_not_ready 55000, DETAIL = the record id; card_month_not_found P0002; invalid_items; the note at most 500 characters: invalid_note), event month_returned {via: approver, note}. All or nothing. Needs sales.approve. Returns the count.';

REVOKE ALL ON FUNCTION public.return_card_months(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_card_months(uuid[], text) TO authenticated;

-- E5. hold_card_month / release_card_month_hold.
CREATE FUNCTION public.hold_card_month(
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
  PERFORM public.assert_sales_approve();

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

COMMENT ON FUNCTION public.hold_card_month(uuid, date, uuid, text) IS
  '0225: «ايقاف عن الفوترة» — holds one card''s Saudi month (with or without recorded hours, in any status but invoiced: card_month_invoiced_locked) with an ACTIVE reason of billing_hold_reasons (invalid_hold_reason) and a note (at most 500: invalid_note; required by a reason with requires_note: hold_note_required); the month must lie in the card''s visit (month_outside_card) and not after the current month (month_in_future). An existing hold is updated (upsert). Event month_held {reason_id, reason_code, note, old_reason_id, old_note}. Locks the card first. Needs sales.approve. Returns the hold id.';

REVOKE ALL ON FUNCTION public.hold_card_month(uuid, date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hold_card_month(uuid, date, uuid, text) TO authenticated;

CREATE FUNCTION public.release_card_month_hold(p_card_id uuid, p_month date)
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
  PERFORM public.assert_sales_approve();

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

COMMENT ON FUNCTION public.release_card_month_hold(uuid, date) IS
  '0225: releases the hold of one card''s Saudi month (card_month_hold_not_found P0002 when none; invalid_card; invalid_month); the record keeps its status. Event month_released with the old reason and note. Needs sales.approve.';

REVOKE ALL ON FUNCTION public.release_card_month_hold(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_card_month_hold(uuid, date) TO authenticated;

-- E6. delete_equipment_card_month: 0172 plus the invoiced lock.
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
  PERFORM public.assert_sales_manage();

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

COMMENT ON FUNCTION public.delete_equipment_card_month(uuid, date) IS
  '0172/0225: deletes the hours of one card for one Saudi month (card_month_not_found when none; since 0225 an invoiced month is refused: card_month_invoiced_locked) and records the event month_deleted with the old figures and status. A hold of the month is independent and stays. Needs sales.manage.';

-- ===========================================================================
-- F. The month views: 0189 verbatim plus trailing columns
-- ===========================================================================
-- F1. sales_card_months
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
  sc.supplier_price,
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
  (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,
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
  sc.has_client_po
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, m.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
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
    public.card_month_additional_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
      m.additional_days, sc.client_po_additional_shift_pct
    ) AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_additional_due(
        sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days, sc.supplier_additional_shift_pct
      )
    END AS supplier_due_additional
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
  '0172/0185/0189/0225: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po. Nothing is stored. security_invoker.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- F2. sales_card_month_slots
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
  sc.supplier_price,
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
  (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,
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
  sc.has_client_po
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
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, m.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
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
    CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
      m.additional_days, sc.client_po_additional_shift_pct
    ) END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      ELSE public.card_month_additional_due(
        sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days, sc.supplier_additional_shift_pct
      )
    END AS supplier_due_additional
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
  '0172/0185/0189/0225: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours). Feeds the hours page''s project panel. security_invoker as sales_card_months.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- G. The hub readers (SECURITY INVOKER: RLS of the caller applies)
-- ===========================================================================
-- G1. The unit rows of one month, built straight on the cards (no
-- presence_days, the month pushed down; the slots view cannot).
CREATE FUNCTION public.sales_hours_rows(p_month date)
RETURNS TABLE (
  card_id uuid,
  equipment_id uuid,
  equipment_code text,
  company_id uuid,
  project_id uuid,
  company_name_ar text,
  company_name_en text,
  project_name_ar text,
  project_name_en text,
  month date,
  month_id uuid,
  status text,
  display_status text,
  rate_unit text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  basic_quantity numeric,
  additional_quantity numeric,
  effective_standard_hours integer,
  month_standard_hours integer,
  proposed_standard_hours integer,
  client_additional_pct numeric,
  client_due_basic numeric,
  client_due_additional numeric,
  client_due_total numeric,
  additional_pct_missing boolean,
  hold_reason_id uuid,
  hold_reason_code text,
  hold_reason_name_ar text,
  hold_reason_name_en text,
  usual_quantity numeric,
  quantity_unusual boolean,
  owned boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH mo AS (
    SELECT date_trunc('month', p_month::timestamp)::date AS month
  )
  SELECT
    sc.card_id,
    sc.equipment_id,
    sc.equipment_code,
    sc.company_id,
    sc.project_id,
    sc.company_name_ar,
    sc.company_name_en,
    sc.project_name_ar,
    sc.project_name_en,
    mo.month,
    m.id,
    m.status,
    CASE
      WHEN m.status = 'invoiced' THEN 'invoiced'
      WHEN h.id IS NOT NULL THEN 'held'
      WHEN m.id IS NULL THEN 'pending'
      ELSE m.status
    END,
    sc.rate_unit,
    m.hours,
    m.days,
    m.additional_hours,
    m.additional_days,
    f.basic_qty,
    f.add_qty,
    f.std,
    pm.standard_hours,
    public.month_days_standard_hours(mo.month),
    sc.client_po_additional_shift_pct,
    nd.client_due_basic,
    nd.client_due_additional,
    CASE
      WHEN nd.client_due_basic IS NULL THEN NULL
      ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
    END,
    (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL),
    h.reason_id,
    hr.code,
    hr.name_ar,
    hr.name_en,
    u.usual_quantity,
    (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5),
    (sc.equipment_ownership_status = 'alazani')
  FROM mo
  JOIN public.sales_equipment_cards sc
    ON date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
   AND LEAST(
         date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
         date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
       )::date >= mo.month
  LEFT JOIN public.equipment_card_months m
    ON m.equipment_card_id = sc.card_id
   AND m.month = mo.month
  LEFT JOIN public.equipment_card_month_holds h
    ON h.equipment_card_id = sc.card_id
   AND h.month = mo.month
  LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
  LEFT JOIN public.project_month_standard_hours pm
    ON pm.company_id = sc.company_id
   AND pm.project_id = sc.project_id
   AND pm.month = mo.month
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(mo.month)) AS std,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
  ) f
  CROSS JOIN LATERAL (
    SELECT
      public.card_month_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
      ) AS client_due_basic,
      CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      ) END AS client_due_additional
  ) nd
  LEFT JOIN LATERAL (
    SELECT round(avg(q.qty), 2) AS usual_quantity
    FROM (
      SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
      FROM public.equipment_card_months m2
      JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
      WHERE c2.equipment_id = sc.equipment_id
        AND m2.month < mo.month
      ORDER BY m2.month DESC
      LIMIT 3
    ) q
  ) u ON true
  WHERE mo.month IS NOT NULL
$$;

COMMENT ON FUNCTION public.sales_hours_rows(date) IS
  '0225: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual. The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention.';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- G2. The hub: one row per company + project of the month.
CREATE FUNCTION public.sales_hours_hub(p_month date)
RETURNS TABLE (
  company_id uuid,
  project_id uuid,
  company_name_ar text,
  company_name_en text,
  project_name_ar text,
  project_name_en text,
  units integer,
  pending integer,
  draft integer,
  under_review integer,
  ready integer,
  invoiced integer,
  held integer,
  written integer,
  approved integer,
  unpriced integer,
  unusual integer,
  client_due_not_invoiced numeric,
  client_due_invoiced numeric,
  month_standard_hours integer,
  proposed_standard_hours integer,
  stage text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    a.company_id, a.project_id,
    a.company_name_ar, a.company_name_en, a.project_name_ar, a.project_name_en,
    a.units, a.pending, a.draft, a.under_review, a.ready, a.invoiced, a.held,
    a.written, a.approved, a.unpriced, a.unusual,
    a.client_due_not_invoiced, a.client_due_invoiced,
    a.month_standard_hours, a.proposed_standard_hours,
    CASE
      WHEN a.pending + a.draft > 0 THEN 'entry'
      WHEN a.under_review > 0 THEN 'review'
      WHEN a.ready > 0 THEN 'billing'
      ELSE 'done'
    END
  FROM (
    SELECT
      r.company_id,
      r.project_id,
      max(r.company_name_ar) AS company_name_ar,
      max(r.company_name_en) AS company_name_en,
      max(r.project_name_ar) AS project_name_ar,
      max(r.project_name_en) AS project_name_en,
      count(*)::integer AS units,
      count(*) FILTER (WHERE r.display_status = 'pending')::integer AS pending,
      count(*) FILTER (WHERE r.display_status = 'draft')::integer AS draft,
      count(*) FILTER (WHERE r.display_status = 'under_review')::integer AS under_review,
      count(*) FILTER (WHERE r.display_status = 'ready')::integer AS ready,
      count(*) FILTER (WHERE r.display_status = 'invoiced')::integer AS invoiced,
      count(*) FILTER (WHERE r.display_status = 'held')::integer AS held,
      count(r.month_id)::integer AS written,
      count(*) FILTER (WHERE r.status IN ('ready', 'invoiced'))::integer AS approved,
      count(*) FILTER (WHERE r.month_id IS NOT NULL AND r.client_due_basic IS NULL)::integer AS unpriced,
      count(*) FILTER (WHERE r.quantity_unusual)::integer AS unusual,
      COALESCE(sum(r.client_due_total) FILTER (WHERE r.month_id IS NOT NULL AND r.status <> 'invoiced'), 0)
        AS client_due_not_invoiced,
      COALESCE(sum(r.client_due_total) FILTER (WHERE r.status = 'invoiced'), 0) AS client_due_invoiced,
      max(r.month_standard_hours) AS month_standard_hours,
      max(r.proposed_standard_hours) AS proposed_standard_hours
    FROM public.sales_hours_rows(p_month) r
    GROUP BY r.company_id, r.project_id
  ) a
  ORDER BY a.company_name_ar, a.project_name_ar, a.company_id, a.project_id
$$;

COMMENT ON FUNCTION public.sales_hours_hub(date) IS
  '0225: the hours hub of one Saudi month — one row per company + project with a card in the month (sales_hours_rows): units, the counts by display_status (pending, draft, under_review, ready, invoiced, held), written (records), approved (ready + invoiced), unpriced (written with no basic due), unusual, client_due_not_invoiced / client_due_invoiced (sums of client_due_total; invoiced reads 0 until the invoices stage), the stored and the suggested standard hours, and stage: entry («تحتاج ادخال», pending + draft > 0), review («تحتاج مراجعة»), billing («جاهزة للفوترة»), done. SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.sales_hours_hub(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_hub(date) TO authenticated;

-- G3. «يحتاج انتباهك»: one row for the month.
CREATE FUNCTION public.sales_hours_attention(p_month date)
RETURNS TABLE (
  held_units integer,
  held_by_reason jsonb,
  unpriced_units integer,
  unusual_units integer,
  hours_total numeric,
  client_due_total numeric,
  prev_month date,
  prev_hours_total numeric,
  prev_client_due_total numeric,
  late_months jsonb
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH mo AS (
    SELECT date_trunc('month', p_month::timestamp)::date AS month
  ),
  cur AS (
    SELECT r.* FROM mo CROSS JOIN LATERAL public.sales_hours_rows(mo.month) r
  ),
  prev AS (
    SELECT r.* FROM mo CROSS JOIN LATERAL public.sales_hours_rows((mo.month - interval '1 month')::date) r
  ),
  late AS (
    SELECT
      g.month::date AS month,
      count(*) FILTER (WHERE r.display_status = 'pending')::integer AS pending,
      count(*) FILTER (WHERE r.month_id IS NOT NULL AND r.status <> 'invoiced')::integer AS not_invoiced
    FROM mo
    CROSS JOIN LATERAL generate_series(
      mo.month - interval '6 months', mo.month - interval '1 month', interval '1 month'
    ) AS g(month)
    CROSS JOIN LATERAL public.sales_hours_rows(g.month::date) r
    GROUP BY g.month
  ),
  reasons AS (
    SELECT cur.hold_reason_id, cur.hold_reason_code, cur.hold_reason_name_ar, cur.hold_reason_name_en,
           count(*)::integer AS units
    FROM cur
    WHERE cur.display_status = 'held'
    GROUP BY 1, 2, 3, 4
  )
  SELECT
    (SELECT count(*) FROM cur WHERE cur.display_status = 'held')::integer,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'reason_id', reasons.hold_reason_id, 'code', reasons.hold_reason_code,
          'name_ar', reasons.hold_reason_name_ar, 'name_en', reasons.hold_reason_name_en,
          'units', reasons.units
        ) ORDER BY reasons.units DESC, reasons.hold_reason_code
      ) FROM reasons
    ), '[]'::jsonb),
    (SELECT count(*) FROM cur WHERE cur.month_id IS NOT NULL AND cur.client_due_basic IS NULL)::integer,
    (SELECT count(*) FROM cur WHERE cur.quantity_unusual)::integer,
    (SELECT COALESCE(sum(cur.hours + COALESCE(cur.additional_hours, 0)), 0) FROM cur WHERE cur.month_id IS NOT NULL),
    (SELECT COALESCE(sum(cur.client_due_total), 0) FROM cur),
    (SELECT (mo.month - interval '1 month')::date FROM mo),
    (SELECT COALESCE(sum(prev.hours + COALESCE(prev.additional_hours, 0)), 0) FROM prev WHERE prev.month_id IS NOT NULL),
    (SELECT COALESCE(sum(prev.client_due_total), 0) FROM prev),
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('month', late.month, 'pending', late.pending, 'not_invoiced', late.not_invoiced)
        ORDER BY late.month DESC
      )
      FROM late
      WHERE late.pending > 0 OR late.not_invoiced > 0
    ), '[]'::jsonb)
$$;

COMMENT ON FUNCTION public.sales_hours_attention(date) IS
  '0225: «يحتاج انتباهك» for one Saudi month (over sales_hours_rows): held_units and held_by_reason [{reason_id, code, name_ar, name_en, units}], unpriced_units (written with no basic due: «قيمة غير محسوبة»), unusual_units («ساعات غريبة»), hours_total and client_due_total of the month and of the previous month (prev_month, prev_hours_total, prev_client_due_total: «مقارنة مع …»), and late_months [{month, pending, not_invoiced}] — the six months before with any unit without hours or written and not invoiced, newest first. SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.sales_hours_attention(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_attention(date) TO authenticated;

-- ===========================================================================
-- H. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_last_columns text[];
BEGIN
  -- The columns of the month record.
  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'equipment_card_months'
      AND column_name IN ('additional_hours', 'additional_days', 'standard_hours',
                          'status', 'reviewed_at', 'reviewed_by')
  ) <> 6 THEN
    RAISE EXCEPTION '0225: a review column of equipment_card_months is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'equipment_card_months'
      AND column_name = 'status' AND is_nullable = 'NO' AND column_default LIKE '''draft''%'
  ) THEN
    RAISE EXCEPTION '0225: equipment_card_months.status NOT NULL DEFAULT draft is missing';
  END IF;
  IF EXISTS (
    -- Every row is one recorded before 0225 (nothing else writes here
    -- inside this migration).
    SELECT 1 FROM public.equipment_card_months
    WHERE standard_hours IS NULL OR status <> 'under_review' OR reviewed_at IS NOT NULL
       OR additional_hours IS NOT NULL OR additional_days IS NOT NULL
  ) THEN
    RAISE EXCEPTION '0225: an existing month record was not backfilled as under_review with its standard hours';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.equipment_card_months'::regclass
      AND conname = 'equipment_card_months_reviewed_check'
  ) THEN
    RAISE EXCEPTION '0225: equipment_card_months_reviewed_check is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.equipment_card_months'::regclass
      AND t.tgname = 'equipment_card_months_updated_at'
      AND t.tgenabled = 'O'
  ) THEN
    RAISE EXCEPTION '0225: equipment_card_months_updated_at is not enabled again';
  END IF;

  -- The new tables, their RLS and the seeded reasons.
  IF to_regclass('public.billing_hold_reasons') IS NULL
     OR to_regclass('public.equipment_card_month_holds') IS NULL
     OR to_regclass('public.project_month_standard_hours') IS NULL THEN
    RAISE EXCEPTION '0225: a new table is missing';
  END IF;
  IF (
    SELECT count(*) FROM pg_class
    WHERE oid IN ('public.billing_hold_reasons'::regclass,
                  'public.equipment_card_month_holds'::regclass,
                  'public.project_month_standard_hours'::regclass)
      AND relrowsecurity
  ) <> 3 THEN
    RAISE EXCEPTION '0225: a new table has no row level security';
  END IF;
  IF (
    SELECT count(*) FROM public.billing_hold_reasons
    WHERE (code = 'no_timesheet' AND NOT requires_note)
       OR (code = 'no_po' AND NOT requires_note)
       OR (code = 'other' AND requires_note)
  ) <> 3 THEN
    RAISE EXCEPTION '0225: the three hold reasons are not seeded';
  END IF;

  -- The events.
  IF position('standard_hours_changed' IN pg_get_constraintdef(
       (SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.equipment_card_events'::regclass
          AND conname = 'equipment_card_events_type_check'))) = 0
     OR position('month_held' IN pg_get_constraintdef(
       (SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.equipment_card_events'::regclass
          AND conname = 'equipment_card_events_type_check'))) = 0 THEN
    RAISE EXCEPTION '0225: equipment_card_events_type_check lacks the review events';
  END IF;

  -- The functions: the old signatures are gone, the new ones exist.
  IF to_regprocedure('public.record_equipment_card_month(uuid, date, numeric, text, numeric)') IS NOT NULL
     OR to_regprocedure('public.record_equipment_card_months(date, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '0225: an old record signature is still there';
  END IF;
  IF to_regprocedure('public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)') IS NULL
     OR to_regprocedure('public.record_equipment_card_months(date, jsonb, uuid, uuid, integer)') IS NULL
     OR to_regprocedure('public.set_project_month_standard_hours(uuid, uuid, date, integer)') IS NULL
     OR to_regprocedure('public.submit_card_months(uuid[])') IS NULL
     OR to_regprocedure('public.approve_card_months(uuid[])') IS NULL
     OR to_regprocedure('public.return_card_months(uuid[], text)') IS NULL
     OR to_regprocedure('public.hold_card_month(uuid, date, uuid, text)') IS NULL
     OR to_regprocedure('public.release_card_month_hold(uuid, date)') IS NULL
     OR to_regprocedure('public.delete_equipment_card_month(uuid, date)') IS NULL
     OR to_regprocedure('public.month_days_standard_hours(date)') IS NULL
     OR to_regprocedure('public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric)') IS NULL
     OR to_regprocedure('public.card_visit_months(uuid)') IS NULL
     OR to_regprocedure('public.card_month_effective_pct(uuid)') IS NULL
     OR to_regprocedure('public.sales_hours_rows(date)') IS NULL
     OR to_regprocedure('public.sales_hours_hub(date)') IS NULL
     OR to_regprocedure('public.sales_hours_attention(date)') IS NULL THEN
    RAISE EXCEPTION '0225: a new function is missing';
  END IF;
  IF position('card_month_invoiced_locked' IN pg_get_functiondef(
       'public.delete_equipment_card_month(uuid, date)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0225: delete_equipment_card_month does not lock an invoiced month';
  END IF;
  IF position('additional_shift_pct_missing' IN pg_get_functiondef(
       'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0225: record_equipment_card_month does not refuse an additional figure without a percentage';
  END IF;
  -- The two internal helpers are not callable by clients.
  IF has_function_privilege('authenticated', 'public.card_visit_months(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.card_month_effective_pct(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0225: an internal helper is executable by authenticated';
  END IF;
  -- Suggestion check: September 2026 has 26 days that are not Fridays.
  IF public.month_days_standard_hours(DATE '2026-09-01') <> 260 THEN
    RAISE EXCEPTION '0225: month_days_standard_hours(2026-09) is not 260';
  END IF;

  -- No new permission key (the lead's decision 1).
  IF EXISTS (SELECT 1 FROM public.permissions WHERE key LIKE 'sales.hours.%') THEN
    RAISE EXCEPTION '0225: a sales.hours.* permission key exists';
  END IF;

  -- The month views keep every old column and end with the new ones.
  SELECT array_agg(a.attname::text ORDER BY a.attnum DESC)
  INTO v_last_columns
  FROM (
    SELECT attname, attnum
    FROM pg_attribute
    WHERE attrelid = 'public.sales_card_month_slots'::regclass
      AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum DESC
    LIMIT 3
  ) a;
  IF v_last_columns IS DISTINCT FROM ARRAY['has_client_po', 'quantity_unusual', 'usual_quantity'] THEN
    RAISE EXCEPTION '0225: sales_card_month_slots does not end with the new columns (%)', v_last_columns;
  END IF;
  -- The 0189 columns end with presence_days, right before the new status.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_attribute p
    JOIN pg_attribute s ON s.attrelid = p.attrelid AND s.attnum = p.attnum + 1
    WHERE p.attrelid = 'public.sales_card_month_slots'::regclass
      AND p.attname = 'presence_days' AND s.attname = 'status'
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_attribute p
    JOIN pg_attribute s ON s.attrelid = p.attrelid AND s.attnum = p.attnum + 1
    WHERE p.attrelid = 'public.sales_card_months'::regclass
      AND p.attname = 'presence_days' AND s.attname = 'status'
  ) THEN
    RAISE EXCEPTION '0225: the 0189 columns of the month views moved';
  END IF;
  SELECT array_agg(a.attname::text ORDER BY a.attnum DESC)
  INTO v_last_columns
  FROM (
    SELECT attname, attnum
    FROM pg_attribute
    WHERE attrelid = 'public.sales_card_months'::regclass
      AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum DESC
    LIMIT 3
  ) a;
  IF v_last_columns IS DISTINCT FROM ARRAY['has_client_po', 'quantity_unusual', 'usual_quantity'] THEN
    RAISE EXCEPTION '0225: sales_card_months does not end with the new columns (%)', v_last_columns;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
