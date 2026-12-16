-- 0253: «ساعات التشغيل» of the foremen — a foreman WITHOUT any company link
-- sees every company and project (written, not applied: the lead rehearses
-- and applies it).
--
-- Owner 2026-12-16, after his test unit did not show for a foreman account
-- with no links: «مو اتفقنا انه اذا كان بدون اسناد معناها تظهر له كل
-- الشركات». The standing rule (AGENTS.md «Company assignment», 2026-10-22;
-- 0176): the links only NARROW; a user without links gets every company and
-- project. 0251 made the foremen's hours fail closed for a foreman with no
-- link (foreman_card_allowed false, and foreman_hours_slots pre-filtered the
-- cards by his profile_companies), so such a foreman saw nothing.
--
-- What changes (nothing else):
--   1. foreman_card_allowed(profile, company, project): a profile with NO
--      row in profile_companies is allowed every company and project; a
--      profile with at least one company link keeps the 0251 rule exactly
--      (his linked companies; project rows of a company narrow it; a company
--      he is not linked to is false); a NULL profile stays false. Same
--      signature, SECURITY DEFINER, fixed search_path, no grant to clients.
--   2. foreman_hours_slots(p_month): the 0252 body verbatim but for the card
--      pre-filter, which lets a profile with no company link read every card.
--      Same columns, order and types, the 0252 visits logic, SECURITY
--      DEFINER, fixed search_path, no grant.
-- The three readers (foreman_hours_units / _counts / _options) read
-- foreman_hours_slots and the writer foreman_record_card_months checks every
-- card through foreman_card_allowed: none of them is recreated. The key
-- hours.foreman_entry still gates everything, sales' word stays final (an
-- approved or invoiced month stays closed to the foreman), no price is
-- exposed.
--
-- Rollout: the live screens call nothing new; apply at any time.

-- ===========================================================================
-- 1. foreman_card_allowed: no company link = every company and project
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.foreman_card_allowed(
  p_profile_id uuid,
  p_company_id uuid,
  p_project_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_profile_id IS NOT NULL
    AND (
      -- 0253: no company link at all = every company and project.
      NOT EXISTS (
        SELECT 1
        FROM public.profile_companies pc0
        WHERE pc0.profile_id = p_profile_id
      )
      -- The 0251 rule for a linked profile, unchanged.
      OR EXISTS (
        SELECT 1
        FROM public.profile_companies pc
        WHERE pc.profile_id = p_profile_id
          AND pc.company_id = p_company_id
          AND (
            -- no project row of this company: every project of it
            NOT EXISTS (
              SELECT 1
              FROM public.profile_projects pp
              JOIN public.company_projects cp
                ON cp.project_id = pp.project_id
               AND cp.company_id = pc.company_id
              WHERE pp.profile_id = pc.profile_id
            )
            OR EXISTS (
              SELECT 1
              FROM public.profile_projects pp
              JOIN public.company_projects cp
                ON cp.project_id = pp.project_id
               AND cp.company_id = pc.company_id
              WHERE pp.profile_id = pc.profile_id
                AND pp.project_id = p_project_id
            )
          )
      )
    )
$$;

COMMENT ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) IS
  '0251/0253: whether a company + project is inside a user''s assignments by the 0176 rule (a linked company with no project rows = all its projects; project rows narrow it; a company he is not linked to = false). Since 0253 a user with NO company link at all is allowed every company and project (the movement form''s rule, owner 2026-12-16); a NULL profile is false. Used ONLY by the foreman hours functions (hours.foreman_entry); it scopes no movement (0145 stands). Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 2. foreman_hours_slots: the 0252 body, the card pre-filter widened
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
      ON public.foreman_card_allowed(pr.uid, c.company_id, c.project_id)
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
    -- 0253: a profile with NO company link reads every card (the movement
    -- form's rule); a linked one only his companies, narrowed to his
    -- projects by foreman_card_allowed in the join above.
    WHERE NOT EXISTS (
        SELECT 1 FROM public.profile_companies pc0 WHERE pc0.profile_id = pr.uid
      )
      OR c.company_id IN (
        SELECT pc.company_id FROM public.profile_companies pc WHERE pc.profile_id = pr.uid
      )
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
  '0251: the unit-months of one Saudi month inside the CALLER''s assignments (foreman_card_allowed), by the visit rule of sales_card_month_slots, with the record''s figures, note (the pending note of 0232 when the month has no record), the foreman''s stamp and figures, the return and foreman_status (pending | returned | review | approved), and the unit''s facts. No price, no due. Internal: the three foreman readers call it after the key''s gate. 0252: a card of several visits (an Al-Azani card) has the months of its visits only (exit_at = its latest visit''s exit); a card of one visit as before. 0253: a caller with NO company link (profile_companies) reads every card, as the movement form gives such a user every company and project; a linked caller exactly as before.';

REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;
