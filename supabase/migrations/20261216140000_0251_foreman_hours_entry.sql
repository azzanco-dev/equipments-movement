-- 0251: «ساعات التشغيل» typed by the FOREMEN («ساعات التشغيل للفورمين»).
--
-- Owner 2026-12-16, in the side session «ساعات التشغيل للفورمين»:
--   «رقم واحد بالشهر, هي تقريبا بتكون نفس الصفحة الاساسية لكن نبغاها باكثر
--   شكل بسيط»; «يظهر له الاساسي والاضافي لانه ممكن الPO ماوصل لسى, بس فيه
--   كرت ساعات»; on a clash between sales and a foreman on one unit:
--   «الاولى» (sales' word is final); «وفي نفس الوقت الشركات والمشاريع تظهر
--   فقط المسندة له»; the Figma drawing (section 538:77080 of «المبيعات
--   والمشتريات») approved: «معتمد»; then «اكتب وجرب وطبق وارفع».
-- His word of 2026-12-08 (recorded with 0229) already set the path:
--   «ارسال للمراجعة واعتماد بيكون بعدين لما الفورمين يحط الساعات, بتجي
--   للمبيعات, بيسوي اعتماد ثم بتصير جاهزة للفوترة».
--
-- What this adds (sales' own path is NOT changed: record_equipment_card_month
-- of 0235 still saves a month as ready at once):
--   A. the permission key hours.foreman_entry («ساعات التشغيل: ادخال
--      الفورمان»), granted to the roles supervisor and foreman_lead when they
--      exist (the owner's yes to «الصلاحية تنعطى للفورمان ورئيس الفورمين»);
--      NOT to admin: the admin has the sales hours page;
--   B. equipment_card_months gains the foreman's stamp (foreman_entered_by /
--      _at) and the figures he sent (foreman_hours … foreman_additional_days,
--      so «عدلتها المبيعات من 240» can be shown), and the return to him
--      (return_reason / returned_at / returned_by). Nullable, no default: no
--      row is rewritten and updated_at does not move. A trigger clears the
--      return as soon as the month leaves draft;
--   C. foreman_card_allowed(profile, company, project): the 0176 rule — a
--      linked company with no project rows = every project of it, project
--      rows narrow it; no link = nothing (fail closed). THIS IS A WRITE AND
--      READ RULE FOR THIS KEY ONLY, on the owner's word above; it does not
--      touch 0145 (the links still restrict no movement read or write);
--   D. the foreman's readers, SECURITY DEFINER (he holds no sales.view) and
--      WITHOUT ANY PRICE OR DUE: foreman_hours_options(month),
--      foreman_hours_units(month, company, project, search, status, limit,
--      offset) and foreman_hours_counts(month, company, project, search);
--   E. the foreman's writer foreman_record_card_months(month, items): his
--      units only, a ready / invoiced month refused, the additional figure
--      taken WITHOUT the rental contract's rate (0235's refusal is sales'
--      only), every save «تحت المراجعة», and a save over a month changed
--      since his page read it refused (expected_updated_at);
--   F. return_card_months_to_foreman(month_ids, reason) for sales.approve:
--      a reason is required; the month goes back to draft with the reason.
--
-- Statuses as the foreman reads them (foreman_status):
--   pending  «غير مقيّدة»   no record, or a draft that was never returned
--   returned «راجعة للتعديل» draft with a return reason
--   review   «تحت المراجعة»  under_review
--   approved «معتمدة»       ready or invoiced (closed to him)
-- Lock order (every writer): the card row FOR UPDATE first, then the month
-- record (several: cards in id order, then records in id order), as 0225.
-- Events reuse the existing types (no change of the type check):
-- month_recorded / month_updated {via: foreman}, month_submitted
-- {via: foreman} when a returned month is sent again, month_returned
-- {via: to_foreman, note}.
--
-- Stable tokens (the client maps them, never shows raw errors):
--   foreman_hours_required, card_not_assigned          42501
--   invalid_month, invalid_items, invalid_card, invalid_hours, invalid_days,
--   invalid_additional_hours, invalid_additional_days, invalid_note,
--   invalid_status, return_reason_required              22023
--   month_outside_card, month_in_future,
--   card_month_changed (DETAIL = the unit code),
--   card_month_approved_locked (DETAIL = the unit code),
--   card_month_invoiced_locked, card_month_not_under_review,
--   card_month_not_from_foreman                          55000
--   card_month_not_found                                 P0002
--
-- Rollout: apply before the screens that call these functions; the sales
-- hours page keeps working before and after (it reads two new columns only
-- once its new code is deployed).

-- ===========================================================================
-- A. The permission key
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES (
  'hours.foreman_entry', 'sales',
  'ساعات التشغيل: ادخال الفورمان', 'Operating hours: foreman entry',
  'يكتب ساعات معدات المشاريع المسندة له كل شهر ويرسلها للمبيعات تعتمدها، بدون اي سعر.',
  'Type the monthly hours of the units in the projects assigned to the user and send them to sales for approval, without any price.',
  false, NULL, '{}', false, 'database', 1115
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT r.key, 'hours.foreman_entry', NULL
FROM public.roles r
WHERE r.key IN ('supervisor', 'foreman_lead')
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ===========================================================================
-- B. The foreman's stamp and the return on the month record
-- ===========================================================================
ALTER TABLE public.equipment_card_months
  ADD COLUMN foreman_entered_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN foreman_entered_at timestamptz,
  ADD COLUMN foreman_hours numeric(8, 2),
  ADD COLUMN foreman_days numeric(5, 2),
  ADD COLUMN foreman_additional_hours numeric(8, 2),
  ADD COLUMN foreman_additional_days numeric(5, 2),
  ADD COLUMN return_reason text
    CONSTRAINT equipment_card_months_return_reason_check
      CHECK (return_reason IS NULL OR char_length(return_reason) BETWEEN 1 AND 500),
  ADD COLUMN returned_at timestamptz,
  ADD COLUMN returned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.equipment_card_months.foreman_entered_by IS
  '0251: the foreman who last sent the month (foreman_record_card_months); NULL when only sales typed it.';
COMMENT ON COLUMN public.equipment_card_months.foreman_entered_at IS
  '0251: when the foreman last sent the month.';
COMMENT ON COLUMN public.equipment_card_months.foreman_hours IS
  '0251: the figures the foreman last sent (hours, days, additional hours, additional days). The record''s own figures are what counts; these show «عدلتها المبيعات من …» when sales changed them.';
COMMENT ON COLUMN public.equipment_card_months.return_reason IS
  '0251: why sales returned the month to the foreman (return_card_months_to_foreman); set only while the month is draft, cleared by the trigger equipment_card_months_clear_return as soon as it leaves draft.';

CREATE FUNCTION public.clear_card_month_return()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'draft' THEN
    NEW.return_reason := NULL;
    NEW.returned_at := NULL;
    NEW.returned_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.clear_card_month_return() IS
  '0251: BEFORE UPDATE on equipment_card_months — a month that is not draft carries no return (sales saving it, sending it or the foreman sending it again clears the reason; the history stays in the card events).';

REVOKE ALL ON FUNCTION public.clear_card_month_return() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_card_months_clear_return
  BEFORE UPDATE ON public.equipment_card_months
  FOR EACH ROW EXECUTE FUNCTION public.clear_card_month_return();

-- ===========================================================================
-- C. The assignment rule and the key's gate
-- ===========================================================================
CREATE FUNCTION public.foreman_card_allowed(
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
    AND EXISTS (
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
$$;

COMMENT ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) IS
  '0251: whether a company + project is inside a user''s assignments by the 0176 rule (a linked company with no project rows = all its projects; project rows narrow it; no link = false). Used ONLY by the foreman hours functions of 0251 (hours.foreman_entry); it scopes no movement (0145 stands). Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.assert_foreman_hours()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('hours.foreman_entry') THEN
    RAISE EXCEPTION 'foreman_hours_required'
      USING ERRCODE = '42501',
            HINT = 'Typing the hours as a foreman needs the hours.foreman_entry permission.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_foreman_hours() IS
  '0251: raises foreman_hours_required (42501) unless the caller is signed in and holds hours.foreman_entry. Internal.';

REVOKE ALL ON FUNCTION public.assert_foreman_hours() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- D. The foreman's readers (no price, no due)
-- ===========================================================================
-- D1. The slots of one Saudi month inside the caller's assignments: the
-- months of each card's VISIT, as sales_card_month_slots (0189): from the
-- month of its entry (of its creation when the entry is gone) to the smaller
-- of the month of the exit that closes it and the current month.
CREATE FUNCTION public.foreman_hours_slots(p_month date)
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
      CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at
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
    WHERE c.company_id IN (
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
$$;

COMMENT ON FUNCTION public.foreman_hours_slots(date) IS
  '0251: the unit-months of one Saudi month inside the CALLER''s assignments (foreman_card_allowed), by the visit rule of sales_card_month_slots, with the record''s figures, note (the pending note of 0232 when the month has no record), the foreman''s stamp and figures, the return and foreman_status (pending | returned | review | approved), and the unit''s facts. No price, no due. Internal: the three foreman readers call it after the key''s gate.';

REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;

-- D2. The page's rows: filtered, ordered (returned, pending, review,
-- approved; then the code), paged; total_count = the rows of the filter.
CREATE FUNCTION public.foreman_hours_units(
  p_month date,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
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
BEGIN
  PERFORM public.assert_foreman_hours();
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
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
  ORDER BY s.status_rank, s.equipment_code, s.card_id
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

COMMENT ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer) IS
  '0251: «ساعات التشغيل» of the foreman — the unit-months of p_month inside the caller''s assignments (foreman_card_allowed), filtered by company, project, a search (code, plate, chassis, «ترقيم الشركة»; a substring, case ignored) and foreman_status (pending | returned | review | approved: invalid_status), ordered returned, pending, review, approved then by code, paged by p_limit (1–500) / p_offset (invalid_items); total_count is the count of the filter. The return reason only while returned. No price and no due. Needs hours.foreman_entry (foreman_hours_required).';

REVOKE ALL ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_hours_units(date, uuid, uuid, text, text, integer, integer) TO authenticated;

-- D3. The chips' counts for the same filter (without the status).
CREATE FUNCTION public.foreman_hours_counts(
  p_month date,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  total bigint,
  pending bigint,
  returned bigint,
  review bigint,
  approved bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_search text := NULLIF(btrim(p_search), '');
BEGIN
  PERFORM public.assert_foreman_hours();
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    count(*),
    count(*) FILTER (WHERE s.foreman_status = 'pending'),
    count(*) FILTER (WHERE s.foreman_status = 'returned'),
    count(*) FILTER (WHERE s.foreman_status = 'review'),
    count(*) FILTER (WHERE s.foreman_status = 'approved')
  FROM public.foreman_hours_slots(p_month) s
  WHERE (p_company_id IS NULL OR s.company_id = p_company_id)
    AND (p_project_id IS NULL OR s.project_id = p_project_id)
    AND (
      v_search IS NULL
      OR strpos(lower(s.equipment_code), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.equipment_plate_number, '')), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.equipment_chassis_number, '')), lower(v_search)) > 0
      OR strpos(lower(COALESCE(s.contractor_equipment_code, '')), lower(v_search)) > 0
    );
END;
$$;

COMMENT ON FUNCTION public.foreman_hours_counts(date, uuid, uuid, text) IS
  '0251: the counts of the foreman''s chips for p_month and the same company / project / search filter as foreman_hours_units (without the status): total, pending («غير مقيّدة»), returned («راجعة للتعديل»), review («تحت المراجعة»), approved («معتمدة»). Needs hours.foreman_entry.';

REVOKE ALL ON FUNCTION public.foreman_hours_counts(date, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_hours_counts(date, uuid, uuid, text) TO authenticated;

-- D4. The company and project filters: only the caller's assigned ones that
-- have units in the month (the owner: «الشركات والمشاريع تظهر فقط المسندة له»).
CREATE FUNCTION public.foreman_hours_options(p_month date)
RETURNS TABLE (
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  units bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.assert_foreman_hours();
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    s.company_id, s.company_name_ar, s.company_name_en,
    s.project_id, s.project_name_ar, s.project_name_en,
    count(*)
  FROM public.foreman_hours_slots(p_month) s
  GROUP BY s.company_id, s.company_name_ar, s.company_name_en,
           s.project_id, s.project_name_ar, s.project_name_en
  ORDER BY s.company_name_ar, s.company_id, s.project_name_ar, s.project_id;
END;
$$;

COMMENT ON FUNCTION public.foreman_hours_options(date) IS
  '0251: the company + project pairs of the caller''s assignments that have units in p_month, with the unit count — the company and project filters of the foreman''s hours page. Needs hours.foreman_entry.';

REVOKE ALL ON FUNCTION public.foreman_hours_options(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_hours_options(date) TO authenticated;

-- ===========================================================================
-- E. The foreman's writer
-- ===========================================================================
CREATE FUNCTION public.foreman_record_card_months(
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

    -- His units only (the owner: «الشركات والمشاريع تظهر فقط المسندة له»).
    IF NOT public.foreman_card_allowed(v_uid, v_card.company_id, v_card.project_id) THEN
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
  '0251: «ارسال للمراجعة» of the foreman — p_items, a non-empty array of {card_id, hours, days|null, additional_hours|null, additional_days|null, note|null, expected_updated_at|null} (invalid_items), saved in ONE transaction (a refused item refuses the batch). Each card must be inside the caller''s assignments (card_not_assigned, DETAIL = the code), the month inside its visit and not after the current month (month_outside_card, month_in_future); the figures in the 0225 ranges; the additional figure is taken WITHOUT a rental-contract rate (0235''s refusal is sales'' path only). A record changed since the page read it is refused (card_month_changed, DETAIL = the code: expected_updated_at differs, or a record appeared), a ready or invoiced month too (card_month_approved_locked). Every saved month is under_review with reviewed_* cleared, the foreman''s stamp and the figures he sent; a returned (draft) month loses its return (trigger) and gets month_submitted {via: foreman}. Events month_recorded / month_updated {via: foreman}. Locks the cards in id order, then each record. Needs hours.foreman_entry.';

REVOKE ALL ON FUNCTION public.foreman_record_card_months(date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.foreman_record_card_months(date, jsonb) TO authenticated;

-- ===========================================================================
-- F. «ارجاع للفورمان» (sales.approve)
-- ===========================================================================
CREATE FUNCTION public.return_card_months_to_foreman(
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
  PERFORM public.assert_sales_approve();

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

COMMENT ON FUNCTION public.return_card_months_to_foreman(uuid[], text) IS
  '0251: «ارجاع للفورمان» — moves each given month record a foreman sent (foreman_entered_by set: else card_month_not_from_foreman) from under_review or ready (else card_month_not_under_review; invoiced: card_month_invoiced_locked; DETAIL = the record id) back to draft with the reason (1–500 characters: return_reason_required), returned_at / returned_by, reviewed_* cleared; event month_returned {via: to_foreman, note}. The foreman then reads it as «راجعة للتعديل». All or nothing (unknown id: card_month_not_found; empty or NULL: invalid_items). Needs sales.approve.';

REVOKE ALL ON FUNCTION public.return_card_months_to_foreman(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_card_months_to_foreman(uuid[], text) TO authenticated;
