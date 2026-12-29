-- ===========================================================================
-- 0305: a second equipment card on the same site entry, with its own number
-- ===========================================================================
-- Owner 2026-12-29: a client may give ONE physical unit TWO company numbers
-- («ترقيم الشركة») and send a monthly timesheet per number, each on its own
-- invoice («كل كرت فاتورة»). There is no second movement: two open entries
-- would double the presence days, and one exit cannot close both. Instead
-- the unit gets a SECOND CARD on the same site entry, carrying the second
-- number, so each number has its own hours row, approval, invoice line and
-- invoice through the cards machinery as it is.
--
-- A. equipment_cards.contractor_equipment_code: the card's OWN company
--    number, NULL for every existing card (no row is rewritten, no
--    updated_at moves). NULL = the number of the card's entry, as before.
--    At most 50 characters, the limit of the entry's number (0195).
-- B. The readers of a card's number show "the card's own, else the
--    entry's". Re-created VERBATIM but that one expression:
--      sales_equipment_cards (latest 0252), sales_po_units (latest 0227),
--      foreman_hours_slots (latest 0263).
--    Same columns, order, types, security and grants. The month views, the
--    hours rows, the rental units counts and the foremen's readers take the
--    number from these and follow without being re-created. The purchasing
--    readers keep the entry's number: an Al-Azani unit has no supplier side.
-- C. The card events gain second_card_added (0296's list plus one).
-- D. add_second_equipment_card(card, number), sales.manage, Al-Azani only.
--    The new card holds NO equipment_card_visits row: that table is keyed by
--    the entry and the first card keeps it, so equipment_cards_first_visit
--    (ON CONFLICT DO NOTHING) leaves it there. A card without a visit row is
--    read as a card of one visit through its entry_log_id: its months run
--    from that entry to the exit that closes it. When the first card holds
--    several visits, the new card covers the FIRST one only.
--
-- Not here: a start month, editing or undoing the second card, screens.
-- Migrations 0298 and 0300 may be applied after this one: nothing they
-- re-create is re-created here.

-- ===========================================================================
-- A. The card's own company number
-- ===========================================================================
ALTER TABLE public.equipment_cards
  ADD COLUMN contractor_equipment_code text
    CONSTRAINT equipment_cards_contractor_equipment_code_check CHECK (
      contractor_equipment_code IS NULL
      OR (
        contractor_equipment_code = btrim(contractor_equipment_code)
        AND char_length(contractor_equipment_code) BETWEEN 1 AND 50
      )
    );

COMMENT ON COLUMN public.equipment_cards.contractor_equipment_code IS
  '0305: the card''s OWN «ترقيم الشركة», trimmed, 1 to 50 characters, never blank; NULL (every card but a second one) = the number of the card''s entry (entry_exit_logs.contractor_equipment_code). Set only by add_second_equipment_card for a unit the client numbered twice. The sales, hours and foreman readers show COALESCE(this, the entry''s).';

-- ===========================================================================
-- B. The readers: the card's number, else the entry's
-- ===========================================================================
-- B1. sales_equipment_cards: verbatim from 0252 but the number.
CREATE OR REPLACE VIEW public.sales_equipment_cards
WITH (security_invoker = true)
AS
SELECT
  -- The card.
  c.id AS card_id,
  c.equipment_id,
  c.company_id,
  c.project_id,
  c.rate_unit,
  c.standard_hours,
  c.note,
  c.entry_log_id,
  el.recorded_at AS entry_at,
  -- 0189: the exit that closes the card's entry (NULL while the unit is
  -- still inside, or for a reader who may not see the movement). 0252: for
  -- a card of several visits the exit of its LATEST visit (NULL while that
  -- one is open); entry_at stays the first visit's (entry_log_id).
  CASE
    WHEN vc.visits_count > 1 THEN vs.last_exit_at
    WHEN nx.movement_type = 'exit' THEN nx.recorded_at
  END AS exit_at,
  c.created_at,
  c.updated_at,
  -- The unit.
  e.code AS equipment_code,
  e.type AS equipment_type,
  e.type_search AS equipment_type_search,
  e.plate_number AS equipment_plate_number,
  e.plate_digits AS equipment_plate_digits,
  e.chassis_number AS equipment_chassis_number,
  e.ownership_status AS equipment_ownership_status,
  e.lessor_id AS equipment_lessor_id,
  ls.name AS equipment_lessor_name,
  -- The company (the client) and the project.
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  -- The client side.
  cl.client_line_id,
  cl.client_po_id,
  cl.client_po_number,
  cl.client_po_status,
  cl.client_price,
  cl.client_rate_unit,
  cl.client_standard_hours,
  cl.client_quantity,
  (cl.client_po_id IS NOT NULL AND cl.client_po_status = 'open') AS has_client_po,
  -- The supplier side.
  sp.supplier_line_id,
  sp.supplier_po_id,
  sp.supplier_po_number,
  sp.supplier_price,
  sp.supplier_rate_unit,
  (sp.supplier_po_id IS NOT NULL) AS has_supplier_po,
  -- 0174: the card's own client price («اسعار المعدات») and its approval.
  c.client_price AS card_client_price,
  c.pricing_status,
  c.pricing_approved_at,
  c.pricing_approved_by,
  pn.full_name AS pricing_approved_by_name,
  m.card_margin,
  CASE
    WHEN m.card_margin IS NULL OR c.client_price IS NULL OR c.client_price = 0 THEN NULL
    ELSE round(m.card_margin / c.client_price * 100, 2)
  END AS card_margin_pct,
  sp.supplier_po_approval_status,
  -- 0184: the two PO dates and the latest modification, at the END.
  cl.client_po_updated_at,
  sp.supplier_po_updated_at,
  GREATEST(c.updated_at, cl.client_po_updated_at, sp.supplier_po_updated_at) AS last_modified_at,
  -- 0185: the unit of the card's client price.
  c.client_price_unit AS card_client_price_unit,
  -- 0189: the supplier PO's start date — the date of the card's supplier
  -- side now that the card has no period.
  sp.supplier_po_start_date,
  -- 0222: the percentage «نسبة ايجار الدوام الاضافي» and the start date of
  -- the client line's PO, and the percentage of the card's latest supplier
  -- PO, at the END.
  cl.client_po_additional_shift_pct,
  cl.client_po_issue_date,
  sp.supplier_additional_shift_pct,
  -- 0222: «نوع المستند المرجعي» of the client line's document.
  cl.client_po_reference_type,
  -- 0223: THE unit of the card (equal to its latest supplier line's), the
  -- EFFECTIVE client price — the rental contract line's (the cl lateral)
  -- whenever the card has one, even unpriced, else the legacy card price —
  -- with its unit and source, and the margin over it (the 0185 rule: both
  -- prices set and the same unit), at the END.
  c.rate_unit AS card_rate_unit,
  ef.effective_client_price,
  ef.effective_client_price_unit,
  ef.client_price_source,
  em.effective_margin,
  CASE
    WHEN em.effective_margin IS NULL OR ef.effective_client_price IS NULL
         OR ef.effective_client_price = 0 THEN NULL
    ELSE round(em.effective_margin / ef.effective_client_price * 100, 2)
  END AS effective_margin_pct,
  -- 0227: the client line's contract internal number and «ترقيم الشركة» of
  -- the card's entry movement, at the END.
  cl.client_po_internal_number,
  -- 0305: the card's own number when it has one.
  COALESCE(c.contractor_equipment_code, el.contractor_equipment_code) AS contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the way of the client line's contract
  -- (pct | amount), that contract's fixed amount and (0237) the fixed amount
  -- of the supplier LINE of supplier_price, at the END (each read in the
  -- unit's own price unit).
  cl.client_po_additional_shift_mode,
  cl.client_additional_shift_amount,
  sp.supplier_additional_shift_amount,
  -- 0252: the number of site visits the card holds (equipment_card_visits;
  -- 1 for a supplier card), at the END.
  vc.visits_count
FROM public.equipment_cards c
LEFT JOIN public.equipment e ON e.id = c.equipment_id
LEFT JOIN public.lessors ls ON ls.id = e.lessor_id
LEFT JOIN public.companies co ON co.id = c.company_id
LEFT JOIN public.projects pr ON pr.id = c.project_id
LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
-- 0189: the unit's next movement in the entry's context, in the chain's own
-- (recorded_at, id) order (the index idx_entry_exit_logs_equipment_context_time
-- serves it): an exit closes the visit.
LEFT JOIN LATERAL (
  SELECT n.movement_type, n.recorded_at
  FROM public.entry_exit_logs n
  WHERE n.equipment_id = el.equipment_id
    AND n.movement_context = el.movement_context
    AND (n.recorded_at, n.id) > (el.recorded_at, el.id)
  ORDER BY n.recorded_at, n.id
  LIMIT 1
) nx ON true
-- 0252: the visits the card holds, and for a card of several visits the
-- exit of its latest one.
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
LEFT JOIN public.profile_names pn ON pn.id = c.pricing_approved_by
LEFT JOIN LATERAL (
  SELECT
    l.id AS client_line_id,
    p.id AS client_po_id,
    -- 0227: the number to show — the reference, else the internal number.
    COALESCE(p.po_number, p.contract_number) AS client_po_number,
    p.status AS client_po_status,
    l.price AS client_price,
    l.rate_unit AS client_rate_unit,
    l.standard_hours AS client_standard_hours,
    l.quantity AS client_quantity,
    p.updated_at AS client_po_updated_at,
    p.additional_shift_pct AS client_po_additional_shift_pct,
    p.issue_date AS client_po_issue_date,
    p.reference_type AS client_po_reference_type,
    p.contract_number AS client_po_internal_number,
    p.additional_shift_mode AS client_po_additional_shift_mode,
    p.additional_shift_amount AS client_additional_shift_amount
  FROM public.client_po_equipment l
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE l.equipment_card_id = c.id
  ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
  LIMIT 1
) cl ON true
LEFT JOIN LATERAL (
  SELECT
    sl.id AS supplier_line_id,
    sp2.id AS supplier_po_id,
    sp2.po_number AS supplier_po_number,
    sl.price AS supplier_price,
    sl.rate_unit AS supplier_rate_unit,
    sp2.approval_status AS supplier_po_approval_status,
    sp2.updated_at AS supplier_po_updated_at,
    sp2.start_date AS supplier_po_start_date,
    sp2.additional_shift_pct AS supplier_additional_shift_pct,
    -- 0237: the amount of the supplier LINE, no longer of its PO.
    sl.additional_shift_amount AS supplier_additional_shift_amount
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp2 ON sp2.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = c.id
  -- 0189: the card's LATEST supplier PO (no open / closed state).
  ORDER BY sp2.created_at DESC, sp2.id DESC
  LIMIT 1
) sp ON true
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN c.client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         -- 0185: the same unit on both sides (any of the four).
         AND sp.supplier_rate_unit = c.client_price_unit
      THEN round(c.client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS card_margin
) m
-- 0223: the effective client price.
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN cl.client_line_id IS NOT NULL THEN cl.client_price ELSE c.client_price END
      AS effective_client_price,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN cl.client_rate_unit
      WHEN c.client_price IS NOT NULL THEN c.client_price_unit
    END AS effective_client_price_unit,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN 'contract'
      WHEN c.client_price IS NOT NULL THEN 'card'
    END AS client_price_source
) ef
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN ef.effective_client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         AND sp.supplier_rate_unit = ef.effective_client_price_unit
      THEN round(ef.effective_client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS effective_margin
) em;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON VIEW public.sales_equipment_cards IS %L',
    obj_description('public.sales_equipment_cards'::regclass, 'pg_class')
      || ' 0305: contractor_equipment_code is the card''s own number when it has one (equipment_cards.contractor_equipment_code), else its entry movement''s.'
  );
END;
$$;

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- B2. sales_po_units: verbatim from 0227 but the number.
CREATE OR REPLACE VIEW public.sales_po_units
WITH (security_invoker = true)
AS
SELECT
  -- The line.
  l.id AS line_id,
  l.price,
  l.rate_unit,
  l.standard_hours,
  l.quantity,
  l.note AS line_note,
  l.created_at AS line_created_at,
  l.updated_at,
  (l.price IS NOT NULL) AS is_priced,
  -- The PO.
  p.id AS client_po_id,
  -- 0227: the number to show — the reference, else the internal number.
  COALESCE(p.po_number, p.contract_number) AS po_number,
  p.status AS po_status,
  p.issue_date,
  p.expiry_date,
  p.standard_hours AS po_standard_hours,
  -- The PO's company (the client) and project.
  p.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  p.project_id,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  -- The unit and its card.
  c.id AS equipment_card_id,
  c.equipment_id,
  e.code AS equipment_code,
  e.type AS equipment_type,
  e.type_search AS equipment_type_search,
  e.plate_number AS equipment_plate_number,
  e.plate_digits AS equipment_plate_digits,
  e.chassis_number AS equipment_chassis_number,
  e.ownership_status AS equipment_ownership_status,
  e.lessor_id AS equipment_lessor_id,
  ls.name AS equipment_lessor_name,
  -- The supplier side of the same card, when present.
  sp.supplier_po_id,
  sp.supplier_po_number,
  sp.supplier_price,
  sp.supplier_rate_unit,
  -- 0227: the contract's internal number and «ترقيم الشركة» of the card's
  -- entry movement, at the END.
  p.contract_number,
  -- 0305: the card's own number when it has one.
  COALESCE(c.contractor_equipment_code, el.contractor_equipment_code) AS contractor_equipment_code
FROM public.client_po_equipment l
JOIN public.client_pos p ON p.id = l.client_po_id
JOIN public.equipment_cards c ON c.id = l.equipment_card_id
LEFT JOIN public.equipment e ON e.id = c.equipment_id
LEFT JOIN public.lessors ls ON ls.id = e.lessor_id
LEFT JOIN public.companies co ON co.id = p.company_id
LEFT JOIN public.projects pr ON pr.id = p.project_id
LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
LEFT JOIN LATERAL (
  SELECT
    sp2.id AS supplier_po_id,
    sp2.po_number AS supplier_po_number,
    sl.price AS supplier_price,
    sl.rate_unit AS supplier_rate_unit
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp2 ON sp2.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = c.id
  -- 0189: the card's LATEST supplier PO (no open / closed state).
  ORDER BY sp2.created_at DESC, sp2.id DESC
  LIMIT 1
) sp ON true;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON VIEW public.sales_po_units IS %L',
    obj_description('public.sales_po_units'::regclass, 'pg_class')
      || ' 0305: contractor_equipment_code is the card''s own number when it has one (equipment_cards.contractor_equipment_code), else its entry movement''s.'
  );
END;
$$;

REVOKE ALL ON public.sales_po_units FROM PUBLIC, anon;
GRANT SELECT ON public.sales_po_units TO authenticated;

-- B3. foreman_hours_slots: verbatim from 0263 but the number.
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
      -- 0305: the card's own number when it has one.
      COALESCE(c.contractor_equipment_code, el.contractor_equipment_code) AS contractor_equipment_code,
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
    -- 0252: a month between two visits of a card is not one of its months.
    AND (k.visits_count <= 1 OR public.card_month_in_visits(k.card_id, pr.month))
$$;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON FUNCTION public.foreman_hours_slots(date) IS %L',
    obj_description('public.foreman_hours_slots(date)'::regprocedure, 'pg_proc')
      || ' 0305: contractor_equipment_code is the card''s own number when it has one, else its entry''s.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. The card events gain the second card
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
      'month_held', 'month_released', 'standard_hours_changed',
      'month_invoiced', 'month_uninvoiced',
      'month_supplier_invoiced', 'month_supplier_uninvoiced',
      'month_supplier_figures_set', 'month_supplier_figures_cleared',
      'month_supplier_hours_received', 'month_supplier_hours_withdrawn',
      'month_supplier_delivered', 'month_supplier_undelivered',
      'month_supplier_price_set', 'month_supplier_price_changed', 'month_supplier_price_cleared',
      'visit_joined', 'card_split',
      'month_allowance_added', 'month_allowance_changed', 'month_allowance_removed',
      'second_card_added'
    )
  );

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON TABLE public.equipment_card_events IS %L',
    obj_description('public.equipment_card_events'::regclass, 'pg_class')
      || ' Since 0305 second_card_added, on both cards: {new_card_id, entry_log_id, company_number} on the source card, {from_card_id, entry_log_id, company_number} on the new one.'
  );
END;
$$;

-- ===========================================================================
-- D. The second card
-- ===========================================================================
CREATE FUNCTION public.add_second_equipment_card(
  p_card_id uuid,
  p_company_number text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_number text;
  v_new_id uuid;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_card_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- A dash or «لا يوجد» is no number (card_company_number, 0252).
  v_number := NULLIF(btrim(p_company_number), '');
  IF public.card_company_number(v_number) IS NULL THEN
    RAISE EXCEPTION 'second_card_number_required'
      USING ERRCODE = '22023',
            HINT = 'The second card needs its own company number.';
  END IF;
  IF char_length(v_number) > 50 THEN
    RAISE EXCEPTION 'second_card_number_too_long'
      USING ERRCODE = '22023',
            HINT = 'The company number is limited to 50 characters.';
  END IF;

  -- The card row first, then the unit's key (as split_equipment_card).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;
  IF NOT public.equipment_card_is_alazani(p_card_id) THEN
    RAISE EXCEPTION 'second_card_not_alazani'
      USING ERRCODE = '55000',
            HINT = 'Only an Al-Azani unit gets a second card on the same entry.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_card.equipment_id::text, 0));

  -- A card already holds the entry as its visit: else the trigger
  -- equipment_cards_first_visit would give the visit to the new card.
  IF NOT EXISTS (
    SELECT 1
    FROM public.equipment_card_visits v
    WHERE v.entry_log_id = v_card.entry_log_id
  ) THEN
    RAISE EXCEPTION 'second_card_no_visit'
      USING ERRCODE = '55000',
            HINT = 'The card has no site entry held as a visit; a second card has nothing to follow.';
  END IF;

  -- The number is of no card on this entry (the source card included), each
  -- by the number it shows: its own, else the entry's.
  IF EXISTS (
    SELECT 1
    FROM public.equipment_cards c
    JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
    WHERE c.entry_log_id = v_card.entry_log_id
      AND upper(btrim(COALESCE(c.contractor_equipment_code, el.contractor_equipment_code)))
        = upper(v_number)
  ) THEN
    RAISE EXCEPTION 'second_card_number_taken'
      USING ERRCODE = '55000',
            DETAIL = v_number,
            HINT = 'A card of the same entry already has this company number.';
  END IF;

  -- The same unit, company, project and entry, the source card's own price
  -- and units; the pricing starts as a draft (the table's default) and no
  -- contract or supplier line comes along.
  INSERT INTO public.equipment_cards (
    equipment_id, company_id, project_id, created_by, entry_log_id,
    contractor_equipment_code,
    client_price, client_price_unit, rate_unit, standard_hours
  ) VALUES (
    v_card.equipment_id, v_card.company_id, v_card.project_id,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()), v_card.entry_log_id,
    v_number,
    v_card.client_price, v_card.client_price_unit, v_card.rate_unit, v_card.standard_hours
  )
  RETURNING id INTO v_new_id;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'second_card_added',
    jsonb_build_object('new_card_id', v_new_id, 'entry_log_id', v_card.entry_log_id, 'company_number', v_number)
  );
  PERFORM public.record_equipment_card_event(
    v_new_id,
    'second_card_added',
    jsonb_build_object('from_card_id', p_card_id, 'entry_log_id', v_card.entry_log_id, 'company_number', v_number)
  );

  RETURN v_new_id;
END;
$$;

COMMENT ON FUNCTION public.add_second_equipment_card(uuid, text) IS
  '0305 (owner 2026-12-29): a second card on the SAME site entry for an Al-Azani unit the client numbered twice; returns its id. Needs sales.manage (sales_manage_required). The number is trimmed, required (second_card_number_required; a dash or «لا يوجد» is none), at most 50 characters (second_card_number_too_long) and, case ignored, not the shown number of any card on the entry (second_card_number_taken). Other tokens: invalid_card, second_card_not_alazani, second_card_no_visit (no card holds the entry in equipment_card_visits). The new card copies the unit, company, project, entry_log_id and the card''s OWN client price, price unit, rate unit and standard hours (a price that lives on a rental contract line is not copied); its pricing is a draft, it has no contract line, no supplier line, no month and no equipment_card_visits row (the first card keeps the visit). Event second_card_added on both cards.';

REVOKE ALL ON FUNCTION public.add_second_equipment_card(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_second_equipment_card(uuid, text) TO authenticated;

-- ===========================================================================
-- E. Shape guard
-- ===========================================================================
DO $$
DECLARE
  v_name text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.equipment_cards c WHERE c.contractor_equipment_code IS NOT NULL
  ) THEN
    RAISE EXCEPTION '0305: an existing card got a number of its own';
  END IF;
  FOREACH v_name IN ARRAY ARRAY['sales_equipment_cards', 'sales_po_units'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class k
      WHERE k.oid = ('public.' || v_name)::regclass
        AND 'security_invoker=true' = ANY (k.reloptions)
    ) THEN
      RAISE EXCEPTION '0305: % is not security_invoker', v_name;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.foreman_hours_slots(date)', 'EXECUTE') THEN
    RAISE EXCEPTION '0305: foreman_hours_slots must stay internal';
  END IF;
  IF has_function_privilege('anon', 'public.add_second_equipment_card(uuid, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.add_second_equipment_card(uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0305: the grants of add_second_equipment_card are wrong';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
