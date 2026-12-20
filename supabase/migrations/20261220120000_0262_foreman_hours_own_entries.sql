-- ===========================================================================
-- 0262: «ساعات التشغيل» of the foremen — his own entries only, and the sort
-- of the units list
-- ===========================================================================
-- Owner 2026-12-20, on the foremen's hours page (/hours, 0251):
--   1. «هل نقدر نخلي المعدات حق ساعات التشغيل تصير تظهر معداته فقط؟ بغض
--      النظر عن الاسناد؟», then, once explained: «ايوه اعتمدها، اللي سجل
--      دخولها بس». A foreman sees and writes ONLY the units whose project
--      ENTRY he recorded himself, whatever his company / project links
--      (profile_companies / profile_projects, foreman_card_allowed of 0251).
--      A unit entered by anyone else (the office, the admin, the Excel
--      import) shows to no foreman; sales covers it on its own hours page
--      (unchanged).
--   2. «رقم التعريف الي يجي في كروت الساعات حق الشركات يكون غالبا بترقيم
--      الشركة … فنبغى فرز للاعمدة»: the units list sorts on the server by
--      «ترقيم الشركة», the unit code, the plate and the state, each up or
--      down; by default «ترقيم الشركة» ascending.
--
-- The own-entry rule (one definition, written in both places below):
--   a card is the caller's when ANY of its visits (equipment_card_visits,
--   0252: a card may hold several visits after the Al-Azani rule or a merge)
--   has a site ENTRY whose recorder (entry_exit_logs.supervisor_id) is
--   auth.uid(). No signed-in user = nothing (fail closed). The indexes that
--   exist serve it: equipment_card_visits_card_idx (equipment_card_id, 0252),
--   the primary key of entry_exit_logs (id) and idx_logs_supervisor_id
--   (0001), so no index is added.
--
-- A. foreman_hours_slots (latest 0252, H4) re-created verbatim but the card
--    rule: the join on foreman_card_allowed and the profile_companies filter
--    become the own-entry rule. foreman_hours_counts and
--    foreman_hours_options (0251) read the slots, so they follow without
--    being re-created (their comments are updated).
-- B. foreman_hours_units (latest 0251) gains p_sort (company_number | code |
--    plate | state, DEFAULT 'company_number') and p_direction (asc | desc,
--    DEFAULT 'asc'); anything else (or NULL) is refused with the new token
--    invalid_sort (22023). The live page calls the old seven names, which
--    keep working with the defaults. The signature changes, so the 0251
--    function is DROPPED and created again with its grants (no overload is
--    left behind).
--      company_number «ترقيم الشركة» (the card's contractor_equipment_code)
--      code           the unit code
--      plate          the plate, else the chassis (as the page shows it)
--      state          the foreman's order: راجعة للتعديل, غير مقيدة,
--                     تحت المراجعة, معتمدة (status_rank of the slots)
--    The three texts sort NATURALLY (EX-2 before EX-10): the text before the
--    first digit (case ignored), then the first run of digits as a number,
--    then the whole text; a blank or missing value is last in both
--    directions. Then a stable tie-break: the unit code, then the card id.
-- C. foreman_record_card_months (latest 0251) re-created verbatim but its
--    card check: the own-entry rule instead of foreman_card_allowed. The
--    refusal keeps its token card_not_assigned (42501, DETAIL = the code), so
--    the page's message mapping is unchanged.
-- D. foreman_card_allowed (0251) is called by nothing once A and C are in:
--    it is dropped (re-create it from 0251 should the links come back).
--
-- Every re-created function keeps SECURITY DEFINER, SET search_path =
-- public, pg_temp, the hours.foreman_entry gate (assert_foreman_hours) and
-- its grants (REVOKE ALL FROM PUBLIC, anon; GRANT EXECUTE TO authenticated;
-- the slots stay internal).
--
-- Stable tokens: invalid_sort (22023) is new; every other token of 0251 is
-- unchanged.
--
-- Rollout: apply before the page that sends p_sort / p_direction; the live
-- page keeps working before and after (it then reads the units in the
-- default order, «ترقيم الشركة» ascending, and only the units of the entries
-- the foreman recorded).

-- ===========================================================================
-- A. foreman_hours_slots: latest 0252 (H4), the card rule replaced
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.foreman_hours_slots(p_month date)
RETURNS TABLE (
  card_id uuid,
  month date,
  month_id uuid,
  updated_at timestamptz,
  foreman_status text,
  status text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  note text,
  foreman_hours numeric,
  foreman_days numeric,
  foreman_additional_hours numeric,
  foreman_additional_days numeric,
  foreman_entered_at timestamptz,
  return_reason text,
  returned_at timestamptz,
  card_rate_unit text,
  equipment_id uuid,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  equipment_chassis_number text,
  contractor_equipment_code text,
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  entry_at timestamptz,
  exit_at timestamptz,
  status_rank integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH params AS (
    SELECT
      date_trunc('month', p_month::timestamp)::date AS month,
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date AS current_month,
      auth.uid() AS uid
  ),
  cards AS (
    SELECT
      c.id AS card_id,
      c.equipment_id,
      c.company_id,
      c.project_id,
      c.rate_unit,
      c.created_at,
      el.recorded_at AS entry_at,
      el.contractor_equipment_code,
      -- 0252: for a card of several visits the exit of its latest visit.
      CASE
        WHEN vc.visits_count > 1 THEN vs.last_exit_at
        WHEN nx.movement_type = 'exit' THEN nx.recorded_at
      END AS exit_at,
      vc.visits_count
    FROM params pr
    JOIN public.equipment_cards c
      -- 0262: the cards of a visit whose site ENTRY the caller recorded.
      ON EXISTS (
        SELECT 1
        FROM public.equipment_card_visits ov
        JOIN public.entry_exit_logs oe ON oe.id = ov.entry_log_id
        WHERE ov.equipment_card_id = c.id
          AND oe.supervisor_id = pr.uid
          AND oe.movement_type = 'entry'
          AND oe.movement_context = 'site'
      )
    LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
    LEFT JOIN LATERAL (
      SELECT n.movement_type, n.recorded_at
      FROM public.entry_exit_logs n
      WHERE el.id IS NOT NULL
        AND n.equipment_id = el.equipment_id
        AND n.movement_context = el.movement_context
        AND (n.recorded_at, n.id) > (el.recorded_at, el.id)
      ORDER BY n.recorded_at, n.id
      LIMIT 1
    ) nx ON true
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS visits_count
      FROM public.equipment_card_visits cv
      WHERE cv.equipment_card_id = c.id
    ) vc
    LEFT JOIN LATERAL (
      SELECT CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END AS last_exit_at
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
      WHERE vc.visits_count > 1
        AND cv.equipment_card_id = c.id
      ORDER BY lv.recorded_at DESC, lv.id DESC
      LIMIT 1
    ) vs ON true
  )
  SELECT
    k.card_id,
    pr.month,
    m.id AS month_id,
    m.updated_at,
    fs.foreman_status,
    m.status,
    m.hours,
    m.days,
    m.additional_hours,
    m.additional_days,
    COALESCE(m.note, pn.note) AS note,
    m.foreman_hours,
    m.foreman_days,
    m.foreman_additional_hours,
    m.foreman_additional_days,
    m.foreman_entered_at,
    m.return_reason,
    m.returned_at,
    k.rate_unit AS card_rate_unit,
    k.equipment_id,
    e.code AS equipment_code,
    e.type AS equipment_type,
    e.plate_number AS equipment_plate_number,
    e.chassis_number AS equipment_chassis_number,
    k.contractor_equipment_code,
    k.company_id,
    co.name_ar AS company_name_ar,
    co.name_en AS company_name_en,
    k.project_id,
    pj.name_ar AS project_name_ar,
    pj.name_en AS project_name_en,
    k.entry_at,
    k.exit_at,
    CASE fs.foreman_status
      WHEN 'returned' THEN 1
      WHEN 'pending' THEN 2
      WHEN 'review' THEN 3
      ELSE 4
    END AS status_rank
  FROM params pr
  JOIN cards k ON true
  JOIN public.equipment e ON e.id = k.equipment_id
  JOIN public.companies co ON co.id = k.company_id
  JOIN public.projects pj ON pj.id = k.project_id
  LEFT JOIN public.equipment_card_months m
    ON m.equipment_card_id = k.card_id
   AND m.month = pr.month
  LEFT JOIN public.equipment_card_month_notes pn
    ON pn.equipment_card_id = k.card_id
   AND pn.month = pr.month
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN m.id IS NULL THEN 'pending'
      WHEN m.status = 'draft' AND m.return_reason IS NOT NULL THEN 'returned'
      WHEN m.status = 'draft' THEN 'pending'
      WHEN m.status = 'under_review' THEN 'review'
      ELSE 'approved'
    END AS foreman_status
  ) fs
  WHERE pr.month <= pr.current_month
    AND pr.month >= date_trunc('month', COALESCE(k.entry_at, k.created_at) AT TIME ZONE 'Asia/Riyadh')::date
    AND pr.month <= date_trunc('month', COALESCE(k.exit_at, now()) AT TIME ZONE 'Asia/Riyadh')::date
    -- 0252: a month between two visits of a card is not one of its months.
    AND (k.visits_count <= 1 OR public.card_month_in_visits(k.card_id, pr.month))
$$;

COMMENT ON FUNCTION public.foreman_hours_slots(date) IS
  '0251/0252/0262: the unit-months of one Saudi month of the CALLER''s own entries (0262: a card any of whose visits, equipment_card_visits, has a site entry recorded by the caller, entry_exit_logs.supervisor_id = auth.uid(); 0251 read the assignments through foreman_card_allowed), by the visit rule of sales_card_month_slots, with the record''s figures, note (the pending note of 0232 when the month has no record), the foreman''s stamp and figures, the return and foreman_status (pending | returned | review | approved), and the unit''s facts. No price, no due. Internal: the three foreman readers call it after the key''s gate. 0252: a card of several visits (an Al-Azani card) has the months of its visits only (exit_at = its latest visit''s exit); a card of one visit as before.';

REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. foreman_hours_units: latest 0251, the sort added (new signature)
-- ===========================================================================
DROP FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer);

CREATE FUNCTION public.foreman_hours_units(
  p_month date,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_sort text DEFAULT 'company_number',
  p_direction text DEFAULT 'asc'
)
RETURNS TABLE (
  card_id uuid,
  month date,
  month_id uuid,
  updated_at timestamptz,
  foreman_status text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  note text,
  foreman_hours numeric,
  foreman_days numeric,
  foreman_additional_hours numeric,
  foreman_additional_days numeric,
  return_reason text,
  card_rate_unit text,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  equipment_chassis_number text,
  contractor_equipment_code text,
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  entry_at timestamptz,
  exit_at timestamptz,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_search text := NULLIF(btrim(p_search), '');
  v_desc boolean := p_direction = 'desc';
BEGIN
  PERFORM public.assert_foreman_hours();
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  -- 0262: the sort of the list.
  IF p_sort IS NULL OR p_sort NOT IN ('company_number', 'code', 'plate', 'state')
     OR p_direction IS NULL OR p_direction NOT IN ('asc', 'desc') THEN
    RAISE EXCEPTION 'invalid_sort' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('pending', 'returned', 'review', 'approved') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 OR p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    s.card_id, s.month, s.month_id, s.updated_at, s.foreman_status,
    s.hours, s.days, s.additional_hours, s.additional_days, s.note,
    s.foreman_hours, s.foreman_days, s.foreman_additional_hours, s.foreman_additional_days,
    CASE WHEN s.foreman_status = 'returned' THEN s.return_reason END,
    s.card_rate_unit,
    s.equipment_code, s.equipment_type, s.equipment_plate_number, s.equipment_chassis_number,
    s.contractor_equipment_code,
    s.company_id, s.company_name_ar, s.company_name_en,
    s.project_id, s.project_name_ar, s.project_name_en,
    s.entry_at, s.exit_at,
    count(*) OVER () AS total_count
  FROM public.foreman_hours_slots(p_month) s
  -- 0262: the sorted text (NULL for the state sort, and when blank) …
  CROSS JOIN LATERAL (
    SELECT CASE p_sort
      WHEN 'company_number' THEN NULLIF(btrim(s.contractor_equipment_code), '')
      WHEN 'code' THEN NULLIF(btrim(s.equipment_code), '')
      WHEN 'plate' THEN COALESCE(
        NULLIF(btrim(s.equipment_plate_number), ''),
        NULLIF(btrim(s.equipment_chassis_number), '')
      )
    END AS txt
  ) sk
  -- … and its natural keys: the text before the first digit (case ignored),
  -- then the first run of digits as a number.
  CROSS JOIN LATERAL (
    SELECT
      lower(substring(sk.txt FROM '^[^0-9]*')) AS prefix,
      substring(sk.txt FROM '[0-9]+')::numeric AS num
  ) nk
  WHERE (p_company_id IS NULL OR s.company_id = p_company_id)
    AND (p_project_id IS NULL OR s.project_id = p_project_id)
    AND (p_status IS NULL OR s.foreman_status = p_status)
    AND (
      v_search IS NULL
      OR strpos(lower(s.equipment_code), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.equipment_plate_number, '')), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.equipment_chassis_number, '')), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.contractor_equipment_code, '')), lower(v_search)) > 0
    )
  ORDER BY
    -- a blank or missing text last in both directions
    sk.txt IS NULL AND p_sort <> 'state',
    CASE WHEN p_sort = 'state' AND NOT v_desc THEN s.status_rank END ASC,
    CASE WHEN p_sort = 'state' AND v_desc THEN s.status_rank END DESC,
    CASE WHEN NOT v_desc THEN nk.prefix END ASC,
    CASE WHEN v_desc THEN nk.prefix END DESC,
    CASE WHEN NOT v_desc THEN nk.num END ASC NULLS FIRST,
    CASE WHEN v_desc THEN nk.num END DESC NULLS LAST,
    CASE WHEN NOT v_desc THEN sk.txt END ASC,
    CASE WHEN v_desc THEN sk.txt END DESC,
    -- the stable tie-break
    s.equipment_code, s.card_id
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

COMMENT ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer, text, text) IS
  '0251/0262: «ساعات التشغيل» of the foreman — the unit-months of p_month of the caller''s OWN entries (foreman_hours_slots, 0262: a card with a site entry he recorded, whatever his assignments), filtered by company, project, a search (code, plate, chassis, «ترقيم الشركة»; a substring, case ignored) and foreman_status (pending | returned | review | approved: invalid_status), paged by p_limit (1–500) / p_offset (invalid_items); total_count is the count of the filter. The return reason only while returned. No price and no due. Needs hours.foreman_entry (foreman_hours_required). 0262: sorted by p_sort — company_number («ترقيم الشركة», the default), code, plate (the plate, else the chassis) or state (returned, pending, review, approved) — in p_direction asc (default) | desc (invalid_sort otherwise); the texts sort naturally (the text before the first digit case ignored, then the first digits as a number, then the whole text), a blank one last in both directions; then the unit code, then the card id. 0251 ordered by state then code.';

REVOKE ALL ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer, text, text) TO authenticated;

-- The two other readers call foreman_hours_slots: they follow A unchanged.
COMMENT ON FUNCTION public.foreman_hours_counts(date, uuid, uuid, text) IS
  '0251/0262: the counts of the foreman''s chips for p_month and the same company / project / search filter as foreman_hours_units (without the status): total, pending («غير مقيّدة»), returned («راجعة للتعديل»), review («تحت المراجعة»), approved («معتمدة»). 0262: the caller''s own entries only (foreman_hours_slots). Needs hours.foreman_entry.';

COMMENT ON FUNCTION public.foreman_hours_options(date) IS
  '0251/0262: the company + project pairs that have units of the caller''s OWN entries in p_month (0262, foreman_hours_slots; 0251 read his assignments), with the unit count — the company and project filters of the foreman''s hours page. Needs hours.foreman_entry.';

-- ===========================================================================
-- C. foreman_record_card_months: latest 0251, the card check replaced
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.foreman_record_card_months(
  p_month date,
  p_items jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_month date;
  v_current_month date;
  v_item jsonb;
  v_card_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_code text;
  v_month_from date;
  v_month_to date;
  v_hours numeric(8, 2);
  v_days numeric(5, 2);
  v_add_hours numeric(8, 2);
  v_add_days numeric(5, 2);
  v_note text;
  v_expected timestamptz;
  v_has_expected boolean;
  v_old public.equipment_card_months%ROWTYPE;
  v_found boolean;
  v_std integer;
  v_figures_changed boolean;
  v_id uuid;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_foreman_hours();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;
  v_current_month := date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date;
  IF v_month > v_current_month THEN
    RAISE EXCEPTION 'month_in_future'
      USING ERRCODE = '55000',
            HINT = 'Hours are recorded up to the current month only.';
  END IF;

  -- An array of {"card_id": uuid, "hours": number, "days": number|null,
  -- "additional_hours": number|null, "additional_days": number|null,
  -- "note": text|null, "expected_updated_at": text|null} — the last one is
  -- the record's updated_at the page read (null = the page read no record).
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  -- The cards first, in id order (every month writer locks the card before
  -- its months); a malformed card id refuses the batch.
  BEGIN
    PERFORM 1
    FROM public.equipment_cards c
    WHERE c.id IN (
      SELECT (x.value ->> 'card_id')::uuid
      FROM jsonb_array_elements(p_items) AS x(value)
      WHERE jsonb_typeof(x.value) = 'object'
    )
    ORDER BY c.id
    FOR UPDATE;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'card_id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_item -> 'hours') IS DISTINCT FROM 'number'
       OR COALESCE(jsonb_typeof(v_item -> 'days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_hours'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'additional_days'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'expected_updated_at'), 'null') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_item ->> 'card_id')::uuid;
      v_has_expected := jsonb_typeof(v_item -> 'expected_updated_at') = 'string';
      v_expected := CASE WHEN v_has_expected THEN (v_item ->> 'expected_updated_at')::timestamptz END;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;

    SELECT * INTO v_card FROM public.equipment_cards c WHERE c.id = v_card_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
    END IF;
    SELECT e.code INTO v_code FROM public.equipment e WHERE e.id = v_card.equipment_id;

    -- 0262: his own entries only (the owner: «اللي سجل دخولها بس») — a
    -- visit of the card whose site ENTRY he recorded.
    IF NOT EXISTS (
      SELECT 1
      FROM public.equipment_card_visits ov
      JOIN public.entry_exit_logs oe ON oe.id = ov.entry_log_id
      WHERE ov.equipment_card_id = v_card_id
        AND oe.supervisor_id = v_uid
        AND oe.movement_type = 'entry'
        AND oe.movement_context = 'site'
    ) THEN
      RAISE EXCEPTION 'card_not_assigned'
        USING ERRCODE = '42501',
              DETAIL = COALESCE(v_code, v_card_id::text);
    END IF;

    SELECT v.month_from, v.month_to INTO v_month_from, v_month_to
    FROM public.card_visit_months(v_card_id) v;
    IF v_month < v_month_from OR (v_month_to IS NOT NULL AND v_month > v_month_to) THEN
      RAISE EXCEPTION 'month_outside_card'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(v_code, v_card_id::text);
    END IF;

    -- The figures: the 0172 / 0185 / 0225 ranges.
    IF (v_item ->> 'hours')::numeric = 'NaN'::numeric
       OR (v_item ->> 'hours')::numeric < 0 OR (v_item ->> 'hours')::numeric > 9999 THEN
      RAISE EXCEPTION 'invalid_hours' USING ERRCODE = '22023';
    END IF;
    v_hours := round((v_item ->> 'hours')::numeric, 2);
    v_days := round((v_item ->> 'days')::numeric, 2);
    IF v_days IS NOT NULL AND (v_days = 'NaN'::numeric OR v_days < 0 OR v_days > 31) THEN
      RAISE EXCEPTION 'invalid_days' USING ERRCODE = '22023';
    END IF;
    v_add_hours := round((v_item ->> 'additional_hours')::numeric, 2);
    IF v_add_hours IS NOT NULL AND (v_add_hours = 'NaN'::numeric OR v_add_hours < 0 OR v_add_hours > 9999) THEN
      RAISE EXCEPTION 'invalid_additional_hours' USING ERRCODE = '22023';
    END IF;
    v_add_days := round((v_item ->> 'additional_days')::numeric, 2);
    IF v_add_days IS NOT NULL AND (v_add_days = 'NaN'::numeric OR v_add_days < 0 OR v_add_days > 31) THEN
      RAISE EXCEPTION 'invalid_additional_days' USING ERRCODE = '22023';
    END IF;
    v_note := NULLIF(btrim(v_item ->> 'note'), '');
    IF char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_old
    FROM public.equipment_card_months m
    WHERE m.equipment_card_id = v_card_id
      AND m.month = v_month
    FOR UPDATE;
    v_found := FOUND;

    -- Changed since his page read it (another foreman, or sales).
    IF (v_found AND (NOT v_has_expected OR v_old.updated_at IS DISTINCT FROM v_expected))
       OR (NOT v_found AND v_has_expected) THEN
      RAISE EXCEPTION 'card_month_changed'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(v_code, v_card_id::text);
    END IF;

    -- Sales' word is final: an approved or invoiced month is closed to him.
    IF v_found AND v_old.status IN ('ready', 'invoiced') THEN
      RAISE EXCEPTION 'card_month_approved_locked'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(v_code, v_card_id::text);
    END IF;

    -- The standard hours of the month (the 0225 stamp).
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
      INSERT INTO public.equipment_card_months (
        equipment_card_id, month, hours, days, note, created_by,
        additional_hours, additional_days, standard_hours, status,
        foreman_entered_by, foreman_entered_at,
        foreman_hours, foreman_days, foreman_additional_hours, foreman_additional_days
      ) VALUES (
        v_card_id, v_month, v_hours, v_days, v_note, v_uid,
        v_add_hours, v_add_days, v_std, 'under_review',
        v_uid, now(),
        v_hours, v_days, v_add_hours, v_add_days
      )
      RETURNING id INTO v_id;

      PERFORM public.record_equipment_card_event(
        v_card_id,
        'month_recorded',
        jsonb_build_object(
          'month', v_month, 'hours', v_hours, 'days', v_days, 'note', v_note,
          'additional_hours', v_add_hours, 'additional_days', v_add_days,
          'standard_hours', v_std, 'status', 'under_review', 'via', 'foreman'
        )
      );
    ELSE
      v_id := v_old.id;
      v_figures_changed := v_old.hours IS DISTINCT FROM v_hours
        OR v_old.days IS DISTINCT FROM v_days
        OR v_old.additional_hours IS DISTINCT FROM v_add_hours
        OR v_old.additional_days IS DISTINCT FROM v_add_days;

      UPDATE public.equipment_card_months
      SET hours = v_hours,
          days = v_days,
          note = v_note,
          additional_hours = v_add_hours,
          additional_days = v_add_days,
          standard_hours = v_std,
          status = 'under_review',
          reviewed_at = NULL,
          reviewed_by = NULL,
          foreman_entered_by = v_uid,
          foreman_entered_at = now(),
          foreman_hours = v_hours,
          foreman_days = v_days,
          foreman_additional_hours = v_add_hours,
          foreman_additional_days = v_add_days
      WHERE id = v_id;

      IF v_figures_changed OR v_old.note IS DISTINCT FROM v_note THEN
        PERFORM public.record_equipment_card_event(
          v_card_id,
          'month_updated',
          jsonb_build_object(
            'month', v_month,
            'hours', v_hours, 'old_hours', v_old.hours,
            'days', v_days, 'old_days', v_old.days,
            'note', v_note, 'old_note', v_old.note,
            'additional_hours', v_add_hours, 'old_additional_hours', v_old.additional_hours,
            'additional_days', v_add_days, 'old_additional_days', v_old.additional_days,
            'standard_hours', v_std, 'old_standard_hours', v_old.standard_hours,
            'status', 'under_review', 'old_status', v_old.status,
            'via', 'foreman'
          )
        );
      END IF;
      IF v_old.status = 'draft' THEN
        PERFORM public.record_equipment_card_event(
          v_card_id,
          'month_submitted',
          jsonb_build_object('month', v_month, 'month_id', v_id, 'via', 'foreman')
        );
      END IF;
    END IF;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.foreman_record_card_months(date, jsonb) IS
  '0251/0262: «ارسال للمراجعة» of the foreman — p_items, a non-empty array of {card_id, hours, days|null, additional_hours|null, additional_days|null, note|null, expected_updated_at|null} (invalid_items), saved in ONE transaction (a refused item refuses the batch). Each card must be one of the caller''s OWN entries — since 0262 a card any of whose visits (equipment_card_visits) has a site entry he recorded (entry_exit_logs.supervisor_id), whatever his assignments (card_not_assigned, DETAIL = the code), the month inside its visit and not after the current month (month_outside_card, month_in_future); the figures in the 0225 ranges; the additional figure is taken WITHOUT a rental-contract rate (0235''s refusal is sales'' path only). A record changed since the page read it is refused (card_month_changed, DETAIL = the code: expected_updated_at differs, or a record appeared), a ready or invoiced month too (card_month_approved_locked). Every saved month is under_review with reviewed_* cleared, the foreman''s stamp and the figures he sent; a returned (draft) month loses its return (trigger) and gets month_submitted {via: foreman}. Events month_recorded / month_updated {via: foreman}. Locks the cards in id order, then each record. Needs hours.foreman_entry.';

REVOKE ALL ON FUNCTION public.foreman_record_card_months(date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_record_card_months(date, jsonb) TO authenticated;

-- ===========================================================================
-- D. foreman_card_allowed: called by nothing any more
-- ===========================================================================
DROP FUNCTION public.foreman_card_allowed(uuid, uuid, uuid);

NOTIFY pgrst, 'reload schema';
