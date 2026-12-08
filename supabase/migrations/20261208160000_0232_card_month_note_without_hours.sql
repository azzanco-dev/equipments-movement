-- ===========================================================================
-- 0232: «ملاحظة بدون ساعات» — a month's note that needs no hours record
-- ===========================================================================
-- Owner, 2026-12-08: «فيه معدة حطيناها صفر عشان نحط الملاحظة, ابغى اشيل
-- الصفر, عشان تظهر في الي مانكتبت ساعاتها», then «الطريقة الاولى».
--
-- Until now a note lived inside the month's hours record
-- (equipment_card_months.note) and a record needs hours (NOT NULL), so a
-- note that says WHY there are no hours could only be saved with 0 hours.
-- Since 0229 that record is `ready` at once: the month read as written and
-- ready for invoicing, and the unit left the list of the months still to
-- write.
--
-- Now:
--   A. equipment_card_month_notes: one note per card and Saudi month, for a
--      month with NO hours record. Nothing reads it as recorded.
--   B. set_card_month_note(card, month, note): writes, changes or (blank)
--      removes that note (sales.manage); refused once the month has hours
--      (card_month_recorded: the note then belongs to the record).
--   C. Recording hours for the month removes its pending note (trigger on
--      equipment_card_months): the record carries the note the entry sends.
--   D. record_equipment_card_months: an item with "hours": null is a note
--      alone and goes through B, in the same transaction as the others.
--   E. sales_card_month_slots: two trailing columns, pending_note and
--      entry_log_id (the card's entry movement: the unit code on the hours
--      page links to it, owner the same day: «خلي كود المعدة لما تضغط عليه
--      يوديك الدخولية»).
--   F. The one record this was written for, U097 / 2026-11 (0 hours, note
--      «لا يوجد كرت»), becomes a note without hours.
--
-- Rollout: apply BEFORE the screens of the same day (they send
-- "hours": null and read pending_note and entry_log_id). The screens live before it keep
-- working: every old call still means what it meant.
-- ===========================================================================

-- ===========================================================================
-- A. The table
-- ===========================================================================
CREATE TABLE public.equipment_card_month_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE CASCADE,
  month date NOT NULL
    CONSTRAINT equipment_card_month_notes_month_check
      CHECK (month = date_trunc('month', month::timestamp)::date),
  note text NOT NULL
    CONSTRAINT equipment_card_month_notes_note_check
      CHECK (char_length(note) BETWEEN 1 AND 500),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT equipment_card_month_notes_unique UNIQUE (equipment_card_id, month)
);

CREATE INDEX equipment_card_month_notes_month_idx
  ON public.equipment_card_month_notes (month, equipment_card_id);

COMMENT ON TABLE public.equipment_card_month_notes IS
  '0232 «ملاحظة بدون ساعات»: the note of one card and Saudi month that has NO hours record (why there are no hours yet). It never makes the month recorded: the slot stays pending. Written only by set_card_month_note (sales.manage), directly or through record_equipment_card_months; removed when hours are recorded for the month (trigger equipment_card_months_clear_pending_note). Read by sales.view or purchasing.view. A deleted card takes its notes with it.';

ALTER TABLE public.equipment_card_month_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_equipment_card_month_notes ON public.equipment_card_month_notes
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.equipment_card_month_notes FROM PUBLIC, anon;
GRANT SELECT ON public.equipment_card_month_notes TO authenticated;

CREATE TRIGGER equipment_card_month_notes_updated_at
  BEFORE UPDATE ON public.equipment_card_month_notes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- ===========================================================================
-- B. set_card_month_note
-- ===========================================================================
CREATE FUNCTION public.set_card_month_note(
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
  PERFORM public.assert_sales_manage();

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

COMMENT ON FUNCTION public.set_card_month_note(uuid, date, text) IS
  '0232 «ملاحظة بدون ساعات»: writes, changes or (blank / NULL) removes the note of one card and Saudi month that has no hours record. The note is trimmed, at most 500 characters (invalid_note). The month follows the rules of the hours recorder (invalid_month, invalid_card, month_outside_card, month_in_future). A month with recorded hours refuses (card_month_recorded): its note is the record''s. Locks the card row first. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.set_card_month_note(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_note(uuid, date, text) TO authenticated;

-- ===========================================================================
-- C. Recording hours ends the month's pending note
-- ===========================================================================
CREATE FUNCTION public.clear_card_month_pending_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.equipment_card_month_notes n
  WHERE n.equipment_card_id = NEW.equipment_card_id
    AND n.month = NEW.month;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_card_month_pending_note() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.clear_card_month_pending_note() IS
  '0232: after an hours record is inserted for a card and month, removes the month''s note without hours. The record carries the note its entry sent (the hours page fills its note field from the pending note, so the text goes with the hours unless the user clears it).';

CREATE TRIGGER equipment_card_months_clear_pending_note
  AFTER INSERT ON public.equipment_card_months
  FOR EACH ROW EXECUTE FUNCTION public.clear_card_month_pending_note();

-- ===========================================================================
-- D. record_equipment_card_months: 0225 verbatim plus the note alone
-- ===========================================================================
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
  PERFORM public.assert_sales_manage();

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

COMMENT ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) IS
  '0172/0185/0225/0232: the batch entry of one month («حفظ N»): when p_standard_hours is given it is first stored for p_company_id + p_project_id through set_project_month_standard_hours (both required: invalid_project_month); then p_items, an array of {card_id, hours, note|null, days|null, additional_hours|null, additional_days|null, submit|null} (shape → invalid_items), each recorded through record_equipment_card_month in order inside ONE transaction, so a refused item refuses the whole batch with its own token. Since 0232 an item with "hours": null is a note alone («ملاحظة بدون ساعات»): no figure and no submit beside it (invalid_items), written through set_card_month_note (note null removes it; card_month_recorded when the month has hours). The 0172 call (p_month, p_items) still works. Returns the number of items handled. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_equipment_card_months(date, jsonb, uuid, uuid, integer) TO authenticated;

-- ===========================================================================
-- E. sales_card_month_slots: 0227 verbatim plus two trailing columns
-- ===========================================================================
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
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).
  pn.note AS pending_note,
  -- 0232: the entry movement of the card, for the link on the unit code.
  sc.entry_log_id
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
  '0172/0185/0189/0225/0227/0232: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it). Feeds the hours page''s project panel. security_invoker as sales_card_months.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- F. U097, 2026-11: the 0 hours typed to carry a note become a note alone
-- ===========================================================================
-- Read on 2026-12-08: record 9286d823-23b2-41da-a6d0-4945890f105c of the
-- card c35c9ee6-5a22-41aa-ad3a-1dbfad24150b (U097, «مركز التنس القدية»),
-- month 2026-11: 0 hours, no days, no additional work, status ready, note
-- «لا يوجد كرت», typed by sales on 2026-12-08. The note keeps its writer and
-- its time; the record goes, with a month_deleted event on the card (no
-- actor). If the record was changed or deleted in the meantime it is left
-- as it is.
DO $u097$
DECLARE
  c_card constant uuid := 'c35c9ee6-5a22-41aa-ad3a-1dbfad24150b';
  c_record constant uuid := '9286d823-23b2-41da-a6d0-4945890f105c';
  c_month constant date := DATE '2026-11-01';
  v_rec public.equipment_card_months%ROWTYPE;
BEGIN
  -- The card first, then the record (the lock order of the month writers).
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = c_card FOR UPDATE;

  SELECT m.* INTO v_rec
  FROM public.equipment_card_months m
  WHERE m.id = c_record
    AND m.equipment_card_id = c_card
    AND m.month = c_month
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE NOTICE 'note_0232: the record of U097 2026-11 is gone, nothing to do';
    RETURN;
  END IF;

  IF v_rec.hours <> 0
     OR v_rec.days IS NOT NULL
     OR COALESCE(v_rec.additional_hours, 0) <> 0
     OR COALESCE(v_rec.additional_days, 0) <> 0
     OR v_rec.status <> 'ready'
     OR v_rec.note IS NULL THEN
    RAISE NOTICE 'note_0232: the record of U097 2026-11 is no longer 0 hours with a note, left as it is';
    RETURN;
  END IF;

  INSERT INTO public.equipment_card_month_notes (
    equipment_card_id, month, note, created_by, updated_by, created_at, updated_at
  ) VALUES (
    c_card, c_month, v_rec.note, v_rec.created_by, v_rec.created_by,
    v_rec.created_at, v_rec.updated_at
  );

  DELETE FROM public.equipment_card_months m WHERE m.id = c_record;

  INSERT INTO public.equipment_card_events (
    equipment_card_id, event_type, payload, actor_id, actor_name
  ) VALUES (
    c_card,
    'month_deleted',
    jsonb_build_object(
      'month', c_month,
      'old_hours', v_rec.hours,
      'note', v_rec.note,
      'old_days', v_rec.days,
      'old_additional_hours', v_rec.additional_hours,
      'old_additional_days', v_rec.additional_days,
      'old_status', v_rec.status,
      'via', 'note_without_hours_0232'
    ),
    NULL,
    NULL
  );

  RAISE NOTICE 'note_0232: U097 2026-11 is now a note without hours';
END;
$u097$;
