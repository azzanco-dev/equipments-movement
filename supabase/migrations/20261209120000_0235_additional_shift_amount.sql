-- ===========================================================================
-- 0235: «ايجار الدوام الاضافي» becomes ONE FIXED AMOUNT on the supplier PO,
-- and a percentage OR ONE fixed amount on the rental contract
-- ===========================================================================
-- Owner decision 2026-12-09 (the rent of the additional shift; «خليه على امر
-- الشراء», and for the client «على العقد»):
--   - SUPPLIER: ONE fixed amount on the supplier PO
--     (supplier_pos.additional_shift_amount), optional, applied to every
--     unit of that PO and read in each unit's OWN price unit (the line's
--     rate_unit). The percentage supplier_pos.additional_shift_pct (70 on
--     every PO, shown on no screen) is RETIRED: the column stays, nothing
--     reads it for a due.
--   - CLIENT (the rental contract = client_pos): two ways per contract — a
--     PERCENTAGE for the whole contract (client_pos.additional_shift_pct, as
--     today) or ONE FIXED AMOUNT for every unit of the contract
--     (client_pos.additional_shift_amount, read in each unit's price unit).
--   - The supplier amount may be typed and changed AFTER the approval, like
--     the notes (update_supplier_po); the start date keeps its lock.
--   Read-only count on production that day: 807 supplier POs with lines (797
--   with one unit, 10 with two), none mixes price units; 22 contracts, none
--   mixes units.
--
-- A. Columns and checks: supplier_pos.additional_shift_amount and
--    client_pos.additional_shift_amount numeric(12, 2) NULL (NULL or 0 to
--    9999999999.99); client_pos.additional_shift_mode text NOT NULL DEFAULT
--    'pct' (pct | amount) with client_pos_additional_shift_way_check (the
--    figure of the other way is NULL). No amount on the line tables. Every
--    ADD COLUMN has a NULL or constant default: no row is rewritten, no row
--    trigger fires, no updated_at moves; every existing contract reads 'pct'
--    (the new check holds: no contract has an amount). Nothing is backfilled.
-- B. card_month_additional_amount_due(amount, unit, additional hours,
--    standard hours, additional days) — the additional due of a fixed
--    amount, the card_month_additional_due rules without the percentage;
--    card_month_effective_additional(card) — internal, the
--    card_month_effective_pct line rule with the contract's way, percentage
--    and amount. card_month_additional_due and card_month_effective_pct stay
--    as they are.
-- C. record_equipment_card_month (same signature): additional work needs
--    the contract's figure of its way (pct: the percentage, amount: the
--    contract's amount); the token stays additional_shift_pct_missing,
--    DETAIL no_contract | no_pct | no_amount.
-- D. The readers (CREATE OR REPLACE VIEW, every column in place, the new
--    ones at the END): sales_equipment_cards (+ client_po_additional_shift_mode,
--    client_additional_shift_amount = the contract's amount,
--    supplier_additional_shift_amount = the amount of the supplier PO of the
--    line of supplier_price); sales_card_months and sales_card_month_slots
--    (client_due_additional by the way, supplier_due_additional from the
--    supplier PO's amount only, additional_pct_missing by the way;
--    + client_additional_mode, client_additional_amount,
--    supplier_additional_amount, supplier_additional_missing);
--    sales_hours_rows(date) (DROPPED and created again: its result gains
--    client_additional_mode and client_additional_amount; the due and the
--    flag by the way). sales_hours_hub and sales_hours_attention read
--    sales_hours_rows by column name (SQL functions with a string body, no
--    recorded dependency): unchanged. No other view or function selects from
--    the three views.
-- E. Purchasing: create_supplier_po (+ p_additional_shift_amount, a HEADER
--    argument; p_additional_shift_pct is a dead parameter, validated and
--    stored as before) and update_supplier_po (+ p_additional_shift_amount,
--    p_clear_additional_shift_amount; the amount changes like the notes, on
--    a draft and on an approved PO).
-- F. Sales: create_client_po (+ p_additional_shift_mode DEFAULT 'pct',
--    p_additional_shift_amount) and update_client_po
--    (+ p_additional_shift_mode DEFAULT NULL, p_additional_shift_amount).
-- G. The closing guard.
--
-- Every function whose argument list changes is DROPPED first and created
-- again (no overload remains: PostgREST would find a named call ambiguous);
-- the live screens' named calls resolve to the new ones through the
-- trailing defaults. Every callable function: SECURITY DEFINER, SET
-- search_path = public, pg_temp, REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE
-- TO authenticated, a COMMENT; the internal helper is executable by nobody.
--
-- Not changed: record_equipment_card_months (it calls the function above),
-- sales_hours_hub, sales_hours_attention, add_supplier_po_equipment,
-- update_supplier_po_equipment, update_supplier_po_equipment_price,
-- follow_card_rate_unit_from_supplier_line, add_client_po_equipment,
-- link_cards_to_client_po, update_client_po_equipment, the card pricing
-- approve / return functions, set_equipment_card_client_price,
-- card_month_additional_due, card_month_effective_pct. No new event type:
-- supplier_po_events and client_po_events reuse created and updated.
--
-- New stable tokens: invalid_additional_shift_amount,
-- invalid_additional_shift_mode (22023); additional_shift_amount_not_allowed,
-- additional_shift_pct_not_allowed (55000). Kept:
-- additional_shift_pct_missing (55000, the live screens map it).
--
-- Dues are computed on read; nothing stores them. CONSEQUENCE: from 0235 on,
-- supplier_due_additional of the existing month records reads NULL (with
-- supplier_additional_missing true) until the supplier PO's amount is typed
-- — the 70% of the PO is no longer read. The client figures do not change:
-- every contract is in mode pct and keeps its percentage.
--
-- Rollout: apply 0235 FIRST, then the screens that type the amounts and the
-- contract's way. The live screens keep working: every named call they make
-- resolves to exactly one function, every view keeps its columns.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT additional_shift_mode, count(*),
--          count(additional_shift_pct) AS with_pct,
--          count(additional_shift_amount) AS with_amount
--   FROM public.client_pos GROUP BY 1;                       -- all 'pct', 0
--   SELECT count(additional_shift_amount) FROM public.supplier_pos; -- 0
--   SELECT month, count(*) AS with_additional,
--          count(*) FILTER (WHERE supplier_additional_missing) AS supplier_missing,
--          sum(client_due_additional) AS client_additional
--   FROM public.sales_card_months
--   WHERE COALESCE(additional_hours, 0) > 0 OR COALESCE(additional_days, 0) > 0
--   GROUP BY month;                       -- client_additional as before 0235
--   SELECT max(updated_at) FROM public.client_pos;           -- unchanged
--   SELECT max(updated_at) FROM public.supplier_pos;         -- unchanged

-- ===========================================================================
-- A. The columns and the checks
-- ===========================================================================

-- A1. The supplier PO's amount (nullable, no default: no row rewritten).
ALTER TABLE public.supplier_pos
  ADD COLUMN additional_shift_amount numeric(12, 2)
    CONSTRAINT supplier_pos_additional_shift_amount_check
      CHECK (additional_shift_amount IS NULL
             OR (additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999.99));

COMMENT ON COLUMN public.supplier_pos.additional_shift_amount IS
  '0235: «ايجار الدوام الاضافي» of the supplier PO — ONE fixed amount (excluding VAT) for every unit of the PO, read in each unit''s own price unit (supplier_po_equipment.rate_unit), paid for the additional (second) shift; NULL = not typed. Written by create_supplier_po and update_supplier_po (on a draft and on an approved PO, like the notes). Read by the month views'' supplier_due_additional through card_month_additional_amount_due.';

-- A2. The contract's way and its amount: every existing contract reads
-- 'pct' through the constant default and has no amount (no UPDATE, no
-- trigger, updated_at does not move).
ALTER TABLE public.client_pos
  ADD COLUMN additional_shift_mode text NOT NULL DEFAULT 'pct'
    CONSTRAINT client_pos_additional_shift_mode_check
      CHECK (additional_shift_mode IN ('pct', 'amount'));

ALTER TABLE public.client_pos
  ADD COLUMN additional_shift_amount numeric(12, 2)
    CONSTRAINT client_pos_additional_shift_amount_check
      CHECK (additional_shift_amount IS NULL
             OR (additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999.99));

-- A3. The figure of the other way is NULL.
ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_additional_shift_way_check
    CHECK ((additional_shift_mode = 'pct' AND additional_shift_amount IS NULL)
           OR (additional_shift_mode = 'amount' AND additional_shift_pct IS NULL));

COMMENT ON COLUMN public.client_pos.additional_shift_mode IS
  '0235: the rental contract''s way of «ايجار الدوام الاضافي»: pct = the percentage additional_shift_pct of each unit''s rent (every contract before 0235); amount = ONE fixed amount additional_shift_amount for every unit of the contract, read in each unit''s price unit. The figure of the other way is NULL (client_pos_additional_shift_way_check). Written by create_client_po / update_client_po.';

COMMENT ON COLUMN public.client_pos.additional_shift_amount IS
  '0235: «ايجار الدوام الاضافي» of the rental contract in mode amount — ONE fixed amount (excluding VAT) for every unit of the contract, read in each unit''s own price unit (the line''s rate_unit); NULL in mode pct (client_pos_additional_shift_way_check) or not typed. Written by create_client_po / update_client_po. Not part of the card pricing approval.';

COMMENT ON COLUMN public.supplier_pos.additional_shift_pct IS
  '0222: «نسبة ايجار الدوام الاضافي %» of the supplier PO, 70 by default. RETIRED since 0235 (owner 2026-12-09): the supplier''s additional-shift rent is ONE fixed amount on the PO (supplier_pos.additional_shift_amount); this column is kept and still written by create_supplier_po / update_supplier_po, but no due reads it.';

-- ===========================================================================
-- B. The money functions
-- ===========================================================================

-- B1. The additional part of a month's due when it is a fixed amount (read
-- in the unit's own price unit): the
-- card_month_additional_due rules (the additional DAYS for a day / week
-- unit, the additional HOURS otherwise; 0 without a figure) without the
-- percentage.
CREATE FUNCTION public.card_month_additional_amount_due(
  p_amount numeric,
  p_rate_unit text,
  p_additional_hours numeric,
  p_standard_hours integer,
  p_additional_days numeric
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
    WHEN p_amount IS NULL THEN NULL
    ELSE round(
      public.card_month_due(
        p_amount, p_rate_unit, COALESCE(p_additional_hours, 0), p_standard_hours,
        COALESCE(p_additional_days, 0)
      ),
      2
    )
  END
$$;

COMMENT ON FUNCTION public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric) IS
  '0235: the additional («الاضافي») part of a month''s due when «ايجار الدوام الاضافي» is a FIXED amount (one figure of the supplier PO or of the rental contract, read in the unit''s own price unit) = card_month_due(amount, unit, additional hours, standard hours, additional days) — the additional DAYS for a day / week unit, the additional HOURS otherwise; 0 when there is no additional figure (the card_month_additional_due rule); NULL when there is one but no amount («الاضافي ينتظر المبلغ») or no usable unit.';

REVOKE ALL ON FUNCTION public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric) TO authenticated;

-- B2. The additional rent of the card's rental contract (the client line of
-- sales_equipment_cards: the open contract's line first, else the latest —
-- the card_month_effective_pct rule).
CREATE FUNCTION public.card_month_effective_additional(
  p_card_id uuid,
  OUT has_client_line boolean,
  OUT mode text,
  OUT pct numeric,
  OUT amount numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (cl.line_id IS NOT NULL), cl.mode, cl.pct, cl.amount
  FROM (SELECT 1) one
  LEFT JOIN LATERAL (
    SELECT l.id AS line_id, p.additional_shift_mode AS mode,
           p.additional_shift_pct AS pct, p.additional_shift_amount AS amount
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = p_card_id
    ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
    LIMIT 1
  ) cl ON true
$$;

COMMENT ON FUNCTION public.card_month_effective_additional(uuid) IS
  '0235: whether a card has a rental-contract (client PO) line and that contract''s «ايجار الدوام الاضافي»: its way (pct | amount), its percentage and its fixed amount (the line on the OPEN contract first, else the latest — the client line of sales_equipment_cards and of card_month_effective_pct). Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_effective_additional(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C1. record_equipment_card_month: 0229 verbatim, the guard by the contract's way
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

COMMENT ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean) IS
  '0172/0185/0189/0225/0229/0235: records ONE card''s Saudi month (p_month normalised to the first day; within the card''s visit: month_outside_card; not after the current month: month_in_future): hours (0 to 9999: invalid_hours), days (NULL or 0 to 31: invalid_days), note (invalid_note) and the additional figures p_additional_hours (0 to 9999: invalid_additional_hours) / p_additional_days (0 to 31: invalid_additional_days) — NULL = unchanged, none on a new record; a new or changed figure above 0 needs the rental contract''s additional rent (additional_shift_pct_missing 55000, DETAIL no_contract | no_pct | no_amount): since 0235 the contract''s percentage in mode pct, the contract''s additional_shift_amount in mode amount (card_month_effective_additional). The record''s standard_hours is stamped from project_month_standard_hours, else month_days_standard_hours. Since 0229 the entry of sales is READY for invoicing at once: a new record is ready with reviewed_at / reviewed_by = the writer (event month_recorded {via: sales_entry}); a save over a draft / under_review / ready record leaves it ready (the stamp renewed when a figure changed or it was not ready; event month_approved {via: sales_entry} when it was not ready); p_submit is kept for the callers and changes nothing; an invoiced record is locked (card_month_invoiced_locked). Event month_updated with the old values. Locks the card row first. Needs sales.manage. Returns the record id.';

REVOKE ALL ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)
  TO authenticated;

-- ===========================================================================
-- D1. sales_equipment_cards: 0227 verbatim plus three trailing columns
-- ===========================================================================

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
  -- still inside, or for a reader who may not see the movement).
  CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at,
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
  el.contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the way of the client line's contract
  -- (pct | amount), that contract's fixed amount and the fixed amount of
  -- the supplier PO of the line of supplier_price, at the END (each read in
  -- the unit's own price unit).
  cl.client_po_additional_shift_mode,
  cl.client_additional_shift_amount,
  sp.supplier_additional_shift_amount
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
    sp2.additional_shift_amount AS supplier_additional_shift_amount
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

COMMENT ON VIEW public.sales_equipment_cards IS
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223 / 0227 / 0235: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. Since 0227 client_po_number is the number to SHOW — the client line''s contract reference (po_number), else its internal number — so it is never NULL for a linked contract, and two trailing columns: client_po_internal_number (that contract''s contract_number, RC + YY + sequence) and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). Since 0235 three more trailing columns for «ايجار الدوام الاضافي»: client_po_additional_shift_mode (the client line''s contract: pct = its percentage client_po_additional_shift_pct, amount = one fixed amount for every unit of the contract), client_additional_shift_amount (that contract''s fixed amount, read in the unit''s price unit) and supplier_additional_shift_amount (the fixed amount of the supplier PO of the line of supplier_price, read in the line''s price unit); supplier_additional_shift_pct is retired (kept, read by no due). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- ===========================================================================
-- D2. sales_card_months: 0227 verbatim, the additional dues by the way, four trailing columns
-- ===========================================================================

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
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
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
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing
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
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days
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
  '0172/0185/0189/0225/0227/0235: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier PO''s fixed amount only, read in the supplier line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line whose PO has no amount, not an owned unit). Nothing is stored. security_invoker.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- ===========================================================================
-- D3. sales_card_month_slots: 0232 verbatim, the additional dues by the way, four trailing columns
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
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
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
  sc.entry_log_id,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing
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
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN m.id IS NULL THEN NULL
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days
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
  '0172/0185/0189/0225/0227/0232/0235: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier PO''s fixed amount, as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id. Feeds the hours page''s project panel. security_invoker as sales_card_months.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- D4. sales_hours_rows: 0227 verbatim, the additional due by the way, two trailing columns
-- ===========================================================================

DROP FUNCTION public.sales_hours_rows(date);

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
  owned boolean,
  contractor_equipment_code text,
  client_additional_mode text,
  client_additional_amount numeric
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
    -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
    -- the contract's amount in mode amount.
    (COALESCE(f.add_qty, 0) > 0
     AND CASE
           WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
           ELSE sc.client_po_additional_shift_pct IS NULL
         END),
    h.reason_id,
    hr.code,
    hr.name_ar,
    hr.name_en,
    u.usual_quantity,
    (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5),
    (sc.equipment_ownership_status = 'alazani'),
    -- 0227: «ترقيم الشركة» of the card's entry movement, at the END.
    sc.contractor_equipment_code,
    -- 0235: the rental contract's way and fixed amount of
    -- «ايجار الدوام الاضافي», at the END.
    sc.client_po_additional_shift_mode,
    sc.client_additional_shift_amount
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
      -- 0235: by the contract's way — the percentage of the price (mode pct)
      -- or the contract's fixed amount read in the unit's price unit (mode
      -- amount), with the same unit, additional figures and standard hours.
      CASE
        WHEN m.id IS NULL THEN NULL
        WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
          sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
          m.additional_days
        )
        ELSE public.card_month_additional_due(
          sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
          m.additional_days, sc.client_po_additional_shift_pct
        )
      END AS client_due_additional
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
  '0225/0227/0235: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual, owned and, since 0227, contractor_equipment_code («ترقيم الشركة» of the card''s entry); since 0235 the additional due and additional_pct_missing by the rental contract''s way (the percentage in mode pct, the contract''s fixed amount in mode amount) and two trailing columns client_additional_mode and client_additional_amount. The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention.';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- ===========================================================================
-- E1. create_supplier_po: 0224 verbatim plus the PO's amount
-- ===========================================================================

-- The eight-argument function is dropped first (no overload may remain).
DROP FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric);

CREATE FUNCTION public.create_supplier_po(
  p_lessor_id uuid,
  p_owner_class text,
  p_company_id uuid,
  p_project_id uuid,
  p_start_date date,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_number text;
  v_item jsonb;
  v_pct numeric(5, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- Exactly one party: a lessor row, or an owner class.
  IF p_lessor_id IS NULL AND p_owner_class IS NULL THEN
    RAISE EXCEPTION 'party_required' USING ERRCODE = '22023';
  END IF;
  IF p_lessor_id IS NOT NULL AND p_owner_class IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_party' USING ERRCODE = '22023';
  END IF;
  IF p_owner_class IS NOT NULL
     AND p_owner_class NOT IN ('alazani', 'takween', 'third_party_f', 'third_party_partnership_b') THEN
    RAISE EXCEPTION 'invalid_owner_class' USING ERRCODE = '22023';
  END IF;
  IF p_lessor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.lessors l WHERE l.id = p_lessor_id) THEN
    RAISE EXCEPTION 'invalid_lessor' USING ERRCODE = '22023';
  END IF;
  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'invalid_start_date' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND jsonb_typeof(p_equipment) <> 'array' THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0193 (owner 2026-11-12, «حلو يصير لازم يكون فيه معدة»): a PO is created
  -- with at least one unit; checked before the draft reference is consumed.
  IF p_equipment IS NULL OR jsonb_array_length(p_equipment) = 0 THEN
    RAISE EXCEPTION 'po_has_no_lines'
      USING ERRCODE = '55000',
            HINT = 'A purchase order needs at least one unit.';
  END IF;
  -- 0224: «نسبة ايجار الدوام الاضافي %»: NULL = the column default (70),
  -- else 0 to 100; checked before the draft reference is consumed.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  -- 0235: «ايجار الدوام الاضافي» of the PO, ONE fixed amount for every unit,
  -- read in each unit's price unit: NULL = none, else 0 to 9999999999.99;
  -- checked before the draft reference is consumed.
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;

  -- 0190: a new PO is a draft and carries a draft reference; the official
  -- number is issued at its first approval.
  v_number := public.next_supplier_po_draft_ref();

  INSERT INTO public.supplier_pos (
    po_number, lessor_id, owner_class, is_internal, company_id, project_id,
    start_date, notes, created_by, additional_shift_amount
  ) VALUES (
    v_number, p_lessor_id, p_owner_class, COALESCE(p_owner_class = 'alazani', false),
    p_company_id, p_project_id, p_start_date,
    NULLIF(btrim(p_notes), ''), auth.uid(), round(p_additional_shift_amount, 2)
  )
  RETURNING id, additional_shift_pct INTO v_id, v_pct;

  -- 0224: a given percentage replaces the default, in the same transaction.
  IF p_additional_shift_pct IS NOT NULL THEN
    v_pct := round(p_additional_shift_pct, 2);
    UPDATE public.supplier_pos
    SET additional_shift_pct = v_pct
    WHERE id = v_id;
  END IF;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_id, 'created',
    jsonb_build_object(
      'po_number', v_number,
      'lessor_id', p_lessor_id,
      'owner_class', p_owner_class,
      'company_id', p_company_id,
      'project_id', p_project_id,
      'start_date', p_start_date,
      'additional_shift_pct', v_pct,
      'additional_shift_amount', round(p_additional_shift_amount, 2)
    ),
    auth.uid()
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_supplier_po_equipment or the whole call (and the reference) is
  -- rolled back. Each item: {"equipment_id": uuid, "price": number|null,
  -- "note": text|null, "rate_unit": "month"|"day"|null} (0157: the unit;
  -- null or missing = month). 0194: and "entry_log_id": uuid|null, the
  -- unit's visit (null or missing = found by add_supplier_po_equipment).
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_supplier_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      v_item->>'note',
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'entry_log_id', '')::uuid
    );
  END LOOP;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric) IS
  '0136/0138/0139/0148/0157/0189/0190/0193/0194/0224/0235: creates a supplier PO (a draft; no open / closed state since 0189) for a party (a lessor OR an owner class) under a DRAFT REFERENCE (DRAFT-####, 0190: the official PO number is issued at its first approval) and, in the same transaction, its equipment lines (p_equipment: [{equipment_id, price|null, note, rate_unit month|week|day|hour, entry_log_id|null (0194: the unit''s visit)}], at least one since 0193 — po_has_no_lines otherwise, before the reference is taken) through add_supplier_po_equipment, so every unit must have entered on the same Saudi day (entry_date_mismatch rolls the whole call back); a unit may already sit on other POs. Since 0194 the start date is free (any date; only required: invalid_start_date). 0224: «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = the default 70, else 0 to 100: invalid_additional_shift_pct), carried by the created event. 0235 (owner 2026-12-09): p_additional_shift_amount, the PO''s «ايجار الدوام الاضافي» — ONE fixed amount for every unit of the PO, read in each unit''s price unit (NULL = none; 0 to 9999999999.99: invalid_additional_shift_amount, checked before the reference is taken), stored on supplier_pos and carried by the created event; the p_equipment items carry no amount. p_additional_shift_pct is a DEAD parameter since 0235: still validated and stored exactly as before, so old calls behave the same, but no due reads supplier_pos.additional_shift_pct any more. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)
  TO authenticated;

-- ===========================================================================
-- E2. update_supplier_po: 0224 verbatim plus the PO's amount (like the notes)
-- ===========================================================================

-- The four-argument function is dropped first (no overload may remain).
DROP FUNCTION public.update_supplier_po(uuid, date, text, numeric);

CREATE FUNCTION public.update_supplier_po(
  p_po_id uuid,
  p_start_date date,
  p_notes text DEFAULT NULL,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL,
  p_clear_additional_shift_amount boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_notes text;
  v_pct numeric(5, 2);
  v_amount numeric(12, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;

  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'invalid_start_date' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;
  -- 0224: «نسبة ايجار الدوام الاضافي %»: NULL = unchanged, else 0 to 100.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := COALESCE(round(p_additional_shift_pct, 2), v_po.additional_shift_pct);
  -- 0235: «ايجار الدوام الاضافي» of the PO, ONE fixed amount for every unit
  -- (read in each unit's price unit): NULL = unchanged, the clear flag =
  -- back to NULL (both at once is refused), else 0 to 9999999999.99.
  IF COALESCE(p_clear_additional_shift_amount, false) AND p_additional_shift_amount IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := CASE
    WHEN COALESCE(p_clear_additional_shift_amount, false) THEN NULL
    WHEN p_additional_shift_amount IS NOT NULL THEN round(p_additional_shift_amount, 2)
    ELSE v_po.additional_shift_amount
  END;

  -- 0160: an approved PO is locked (owner 2026-10-28) — its notes stay
  -- editable, its start date does not. 0224: nor its percentage. 0235
  -- (owner 2026-12-09): the amount changes like the notes, after the
  -- approval too.
  IF v_po.approval_status = 'approved'
     AND (p_start_date <> v_po.start_date
          OR v_pct <> v_po.additional_shift_pct) THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  -- 0194 (owner 2026-11-14, «اي تاريخ»): the 0148 lock is gone — on a
  -- draft the start date may be any date, with or without lines.

  IF p_start_date = v_po.start_date
     AND v_notes IS NOT DISTINCT FROM v_po.notes
     AND v_pct = v_po.additional_shift_pct
     AND v_amount IS NOT DISTINCT FROM v_po.additional_shift_amount THEN
    RETURN;
  END IF;

  UPDATE public.supplier_pos
  SET start_date = p_start_date,
      notes = v_notes,
      additional_shift_pct = v_pct,
      additional_shift_amount = v_amount
  WHERE id = p_po_id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    p_po_id, 'updated',
    jsonb_build_object(
      'old_start_date', v_po.start_date,
      'new_start_date', p_start_date,
      'old_notes', v_po.notes,
      'new_notes', v_notes,
      'old_additional_shift_pct', v_po.additional_shift_pct,
      'new_additional_shift_pct', v_pct,
      'old_additional_shift_amount', v_po.additional_shift_amount,
      'new_additional_shift_amount', v_amount
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.update_supplier_po(uuid, date, text, numeric, numeric, boolean) IS
  '0142/0148/0160/0189/0194/0224/0235: changes the start date, the notes and, since 0224, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, else 0 to 100: invalid_additional_shift_pct) of a supplier PO and records old and new (event updated). The start date of a DRAFT may be any date, with or without lines; on an APPROVED PO only the notes and, since 0235, the amount change (a new start date or percentage: po_approved_locked). 0235 (owner 2026-12-09): the PO''s «ايجار الدوام الاضافي», ONE fixed amount for every unit read in each unit''s price unit (p_additional_shift_amount: NULL = unchanged, else 0 to 9999999999.99; p_clear_additional_shift_amount = back to NULL; both at once or out of range: invalid_additional_shift_amount), on a draft and on an approved PO; the updated event carries old_additional_shift_amount / new_additional_shift_amount; a call that changes nothing records nothing. The percentage is retired (kept, read by no due). The party, company and project never change. A PO has no open / closed state (0189). Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)
  TO authenticated;

-- ===========================================================================
-- F1. create_client_po: 0227 verbatim plus the contract's way and amount
-- ===========================================================================

-- The eleven-argument function is dropped first (no overload may remain).
DROP FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text);

CREATE FUNCTION public.create_client_po(
  p_company_id uuid,
  p_project_id uuid,
  p_po_number text,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_standard_hours integer DEFAULT 260,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_cards jsonb DEFAULT '[]'::jsonb,
  p_reference_type text DEFAULT NULL,
  p_additional_shift_mode text DEFAULT 'pct',
  p_additional_shift_amount numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_number text;
  v_standard_hours integer;
  v_notes text;
  v_item jsonb;
  v_pct numeric(5, 2);
  v_reference_type text;
  v_contract_number text;
  v_mode text;
  v_amount numeric(12, 2);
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
  -- The client's own number: trimmed, at most 60 characters. 0227: it is
  -- optional; NULL or blank is stored as NULL (no CPO-#### reference any
  -- more: every contract takes its internal contract_number on insert).
  v_number := NULLIF(btrim(p_po_number), '');
  IF v_number IS NOT NULL AND char_length(v_number) > 60 THEN
    RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
  END IF;
  IF v_number IS NOT NULL THEN
    -- Unique per client company, compared as upper(btrim()).
    IF EXISTS (
      SELECT 1 FROM public.client_pos p
      WHERE p.company_id = p_company_id
        AND upper(btrim(p.po_number)) = upper(v_number)
    ) THEN
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
    END IF;
  END IF;
  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_standard_hours := COALESCE(p_standard_hours, 260);
  IF v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND jsonb_typeof(p_equipment) <> 'array' THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نسبة ايجار الدوام الاضافي %», optional, 0 to 100.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := round(p_additional_shift_pct, 2);
  -- 0235: the contract's way of «ايجار الدوام الاضافي»: pct (the percentage
  -- above; the default, NULL or blank too) or amount (ONE fixed amount for
  -- every unit, read in each unit's price unit: 0 to 9999999999.99). The
  -- figure of the other way is refused.
  v_mode := COALESCE(NULLIF(btrim(p_additional_shift_mode), ''), 'pct');
  IF v_mode NOT IN ('pct', 'amount') THEN
    RAISE EXCEPTION 'invalid_additional_shift_mode' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_additional_shift_amount, 2);
  IF v_mode = 'amount' AND v_pct IS NOT NULL THEN
    RAISE EXCEPTION 'additional_shift_pct_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'A contract whose additional shift is a fixed amount has no percentage.';
  END IF;
  IF v_mode = 'pct' AND v_amount IS NOT NULL THEN
    RAISE EXCEPTION 'additional_shift_amount_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'A contract whose additional shift is a percentage has no fixed amount.';
  END IF;
  -- 0223: the cards to link (an array; empty = none).
  IF p_cards IS NOT NULL AND jsonb_typeof(p_cards) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نوع المستند المرجعي»: NULL or blank = not set, else one of the
  -- three. 0227: NULL below when there is no number.
  v_reference_type := NULLIF(btrim(p_reference_type), '');
  IF v_reference_type IS NOT NULL
     AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
    RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
  END IF;
  -- 0227: a reference type needs a reference number; without one it is
  -- stored as NULL (client_pos_reference_type_needs_number).
  IF v_number IS NULL THEN
    v_reference_type := NULL;
  END IF;

  BEGIN
    INSERT INTO public.client_pos (
      company_id, project_id, po_number, issue_date, expiry_date, standard_hours,
      notes, created_by, additional_shift_pct, reference_type, additional_shift_mode,
      additional_shift_amount
    ) VALUES (
      p_company_id, p_project_id, v_number, p_issue_date, p_expiry_date, v_standard_hours,
      v_notes, auth.uid(), v_pct, v_reference_type, v_mode,
      v_amount
    )
    -- 0227: contract_number is set by the trigger client_pos_contract_number.
    RETURNING id, contract_number INTO v_id, v_contract_number;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent creation with the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    v_id, 'created',
    jsonb_build_object(
      'po_number', v_number,
      'company_id', p_company_id,
      'project_id', p_project_id,
      'issue_date', p_issue_date,
      'expiry_date', p_expiry_date,
      'standard_hours', v_standard_hours,
      'additional_shift_pct', v_pct,
      'reference_type', v_reference_type,
      'contract_number', v_contract_number,
      'additional_shift_mode', v_mode,
      'additional_shift_amount', v_amount
    )
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_client_po_equipment or the whole call is rolled back. Each item:
  -- {"equipment_id": uuid, "price": number|null, "rate_unit":
  -- "month"|"day"|"hour"|null, "standard_hours": integer|null, "quantity":
  -- number|null, "note": text|null}.
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_client_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'standard_hours', '')::integer,
      NULLIF(v_item->>'quantity', '')::numeric,
      v_item->>'note'
    );
  END LOOP;

  -- 0223: the cards, in the same transaction, through the card link.
  IF p_cards IS NOT NULL AND jsonb_array_length(p_cards) > 0 THEN
    PERFORM public.link_cards_to_client_po(v_id, p_cards);
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric) IS
  '0169/0190/0223/0227/0235: creates an open client PO («عقد التاجير») for one company and project with its internal number contract_number (RC + YY + sequence, set by the trigger client_pos_contract_number; the created event carries it) and the client''s OPTIONAL number (trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number; since 0227 NULL or blank is stored as NULL — no CPO-#### reference any more), with its issue date, optional expiry date (invalid_expiry_date when before the issue date), default standard hours (260), notes and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct, 0 to 100 or NULL: invalid_additional_shift_pct) and «نوع المستند المرجعي» (p_reference_type: NULL or blank = not set, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the number is NULL), and, in the same transaction, its lines: p_equipment ([{equipment_id, price|null, rate_unit, standard_hours|null, quantity|null, note}]) through add_client_po_equipment, then p_cards ([{card_id, price|null, quantity|null, note|null}], 0223: each line takes the given price and the card''s unit) through link_cards_to_client_po; a refused line rolls the whole call back. A PO with neither stays allowed. 0235 (owner 2026-12-09): p_additional_shift_mode, the contract''s way of «ايجار الدوام الاضافي»: pct (default; NULL or blank too) = the percentage p_additional_shift_pct, amount = p_additional_shift_amount, ONE fixed amount for every unit of the contract read in each unit''s price unit (0 to 9999999999.99: invalid_additional_shift_amount); another way: invalid_additional_shift_mode; a percentage in mode amount: additional_shift_pct_not_allowed (55000); an amount in mode pct: additional_shift_amount_not_allowed (55000); the items carry no amount; the created event carries the way and the amount. Returns the new contract''s id. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric)
  TO authenticated;

-- ===========================================================================
-- F2. update_client_po: 0227 verbatim plus the contract's way and amount
-- ===========================================================================

-- The eight-argument function is dropped first (no overload may remain).
DROP FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text);

CREATE FUNCTION public.update_client_po(
  p_client_po_id uuid,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_clear_additional_shift boolean DEFAULT false,
  p_po_number text DEFAULT NULL,
  p_reference_type text DEFAULT NULL,
  p_additional_shift_mode text DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_notes text;
  v_pct numeric(5, 2);
  v_number text;
  v_reference_type text;
  v_mode text;
  v_amount numeric(12, 2);
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;

  -- 0223: «نسبة ايجار الدوام الاضافي %»: NULL = unchanged, the clear flag =
  -- back to NULL (both at once is ambiguous and refused), else 0 to 100.
  IF COALESCE(p_clear_additional_shift, false) AND p_additional_shift_pct IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := CASE
    WHEN COALESCE(p_clear_additional_shift, false) THEN NULL
    WHEN p_additional_shift_pct IS NOT NULL THEN round(p_additional_shift_pct, 2)
    ELSE v_po.additional_shift_pct
  END;

  -- 0235: the contract's way: NULL = unchanged, else pct or amount
  -- (invalid_additional_shift_mode).
  IF p_additional_shift_mode IS NULL THEN
    v_mode := v_po.additional_shift_mode;
  ELSE
    v_mode := NULLIF(btrim(p_additional_shift_mode), '');
    IF v_mode IS NULL OR v_mode NOT IN ('pct', 'amount') THEN
      RAISE EXCEPTION 'invalid_additional_shift_mode' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- 0235: the contract's fixed amount (mode amount; ONE figure for every
  -- unit, read in each unit's price unit): NULL = unchanged, the clear flag
  -- = back to NULL (both at once is refused), else 0 to 9999999999.99.
  IF COALESCE(p_clear_additional_shift, false) AND p_additional_shift_amount IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  -- The figure of the other way is refused ...
  IF v_mode = 'amount' AND p_additional_shift_pct IS NOT NULL THEN
    RAISE EXCEPTION 'additional_shift_pct_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'A contract whose additional shift is a fixed amount has no percentage.';
  END IF;
  IF v_mode = 'pct' AND p_additional_shift_amount IS NOT NULL THEN
    RAISE EXCEPTION 'additional_shift_amount_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'A contract whose additional shift is a percentage has no fixed amount.';
  END IF;
  v_amount := CASE
    WHEN COALESCE(p_clear_additional_shift, false) THEN NULL
    WHEN p_additional_shift_amount IS NOT NULL THEN round(p_additional_shift_amount, 2)
    ELSE v_po.additional_shift_amount
  END;
  -- ... and a switch of the way clears it (client_pos_additional_shift_way_check):
  -- pct → amount sets the percentage to NULL, amount → pct the amount.
  IF v_mode = 'amount' THEN
    v_pct := NULL;
  ELSE
    v_amount := NULL;
  END IF;

  -- 0223: the client's number typed later. 0227: NULL = unchanged, blank =
  -- cleared (stored as NULL), else trimmed, at most 60 characters, unique per
  -- company.
  IF p_po_number IS NULL THEN
    v_number := v_po.po_number;
  ELSE
    v_number := NULLIF(btrim(p_po_number), '');
    IF v_number IS NOT NULL THEN
      IF char_length(v_number) > 60 THEN
        RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.client_pos p
        WHERE p.company_id = v_po.company_id
          AND p.id <> v_po.id
          AND upper(btrim(p.po_number)) = upper(v_number)
      ) THEN
        RAISE EXCEPTION 'duplicate_po_number'
          USING ERRCODE = '23505',
                HINT = 'This client already has a PO with this number.';
      END IF;
    END IF;
  END IF;

  -- 0223: «نوع المستند المرجعي»: NULL = unchanged, blank = cleared to NULL,
  -- else one of the three. 0227: NULL below when there is no number.
  IF p_reference_type IS NULL THEN
    v_reference_type := v_po.reference_type;
  ELSE
    v_reference_type := NULLIF(btrim(p_reference_type), '');
    IF v_reference_type IS NOT NULL
       AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
      RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- 0227: a reference type needs a reference number; without one it is
  -- stored as NULL (client_pos_reference_type_needs_number).
  IF v_number IS NULL THEN
    v_reference_type := NULL;
  END IF;

  IF p_issue_date = v_po.issue_date
     AND p_expiry_date IS NOT DISTINCT FROM v_po.expiry_date
     AND v_notes IS NOT DISTINCT FROM v_po.notes
     AND v_pct IS NOT DISTINCT FROM v_po.additional_shift_pct
     AND v_number IS NOT DISTINCT FROM v_po.po_number
     AND v_reference_type IS NOT DISTINCT FROM v_po.reference_type
     AND v_mode = v_po.additional_shift_mode
     AND v_amount IS NOT DISTINCT FROM v_po.additional_shift_amount THEN
    RETURN;
  END IF;

  BEGIN
    UPDATE public.client_pos
    SET issue_date = p_issue_date,
        expiry_date = p_expiry_date,
        notes = v_notes,
        additional_shift_pct = v_pct,
        po_number = v_number,
        reference_type = v_reference_type,
        additional_shift_mode = v_mode,
        additional_shift_amount = v_amount
    WHERE id = p_client_po_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent change to the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    p_client_po_id, 'updated',
    jsonb_build_object(
      'old_issue_date', v_po.issue_date,
      'new_issue_date', p_issue_date,
      'old_expiry_date', v_po.expiry_date,
      'new_expiry_date', p_expiry_date,
      'old_notes', v_po.notes,
      'new_notes', v_notes,
      'old_additional_shift_pct', v_po.additional_shift_pct,
      'new_additional_shift_pct', v_pct,
      'old_po_number', v_po.po_number,
      'new_po_number', v_number,
      'old_reference_type', v_po.reference_type,
      'new_reference_type', v_reference_type,
      'old_additional_shift_mode', v_po.additional_shift_mode,
      'new_additional_shift_mode', v_mode,
      'old_additional_shift_amount', v_po.additional_shift_amount,
      'new_additional_shift_amount', v_amount
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric) IS
  '0169/0223/0227/0235: changes the issue date, the expiry date (NULL = none) and the notes of an OPEN client PO and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, 0 to 100; p_clear_additional_shift = back to NULL; both at once or out of range: invalid_additional_shift_pct) and the client''s number (p_po_number: NULL = unchanged, since 0227 blank = cleared to NULL; trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number) and «نوع المستند المرجعي» (p_reference_type: NULL = unchanged, blank = cleared, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the resulting number is NULL), recording old and new (event updated). 0235 (owner 2026-12-09): p_additional_shift_mode, the contract''s way of «ايجار الدوام الاضافي» (NULL = unchanged; pct | amount, else invalid_additional_shift_mode), and p_additional_shift_amount, ONE fixed amount for every unit of the contract read in each unit''s price unit (NULL = unchanged, else 0 to 9999999999.99; with p_clear_additional_shift at once or out of range: invalid_additional_shift_amount): pct → amount sets the percentage to NULL, amount → pct sets the amount to NULL; p_clear_additional_shift clears the figure of the way in force; a percentage while the resulting way is amount: additional_shift_pct_not_allowed (55000); an amount while it is pct: additional_shift_amount_not_allowed (55000); the event carries the old / new way and amount. The company, the project and the internal contract_number never change. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric) TO authenticated;

-- ===========================================================================
-- G. The closing guard
-- ===========================================================================

DO $$
DECLARE
  v_name text;
  v_sig text;
  v_def text;
  v_cols text[];
BEGIN
  -- A. The header columns and their checks; no amount on the lines.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) THEN
    RAISE EXCEPTION '0235: a header additional_shift_amount numeric(12, 2) NULL is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('supplier_po_equipment', 'client_po_equipment')
      AND column_name = 'additional_shift_amount'
  ) THEN
    RAISE EXCEPTION '0235: a line table carries an additional_shift_amount';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'additional_shift_mode' AND is_nullable = 'NO'
      AND data_type = 'text' AND strpos(column_default, '''pct''') = 1
  ) THEN
    RAISE EXCEPTION '0235: client_pos.additional_shift_mode text NOT NULL DEFAULT pct is missing';
  END IF;
  IF (
    SELECT count(*) FROM pg_constraint
    WHERE (conrelid = 'public.supplier_pos'::regclass
           AND conname = 'supplier_pos_additional_shift_amount_check')
       OR (conrelid = 'public.client_pos'::regclass
           AND conname IN ('client_pos_additional_shift_mode_check',
                           'client_pos_additional_shift_amount_check',
                           'client_pos_additional_shift_way_check'))
  ) <> 4 THEN
    RAISE EXCEPTION '0235: a CHECK of the new columns is missing';
  END IF;
  -- The retired percentage stays.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_pct'
  ) THEN
    RAISE EXCEPTION '0235: supplier_pos.additional_shift_pct must stay';
  END IF;

  -- Nothing was backfilled: every contract is in mode pct, no header has an
  -- amount.
  IF EXISTS (SELECT 1 FROM public.client_pos WHERE additional_shift_mode <> 'pct') THEN
    RAISE EXCEPTION '0235: an existing contract is not in mode pct';
  END IF;
  IF EXISTS (SELECT 1 FROM public.client_pos WHERE additional_shift_amount IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.supplier_pos WHERE additional_shift_amount IS NOT NULL) THEN
    RAISE EXCEPTION '0235: an amount was written by the migration';
  END IF;

  -- B. The money functions.
  IF public.card_month_additional_amount_due(100, 'hour', 10, 260, NULL) <> 1000
     OR public.card_month_additional_amount_due(2600, 'month', 26, 260, NULL) <> 260
     OR public.card_month_additional_amount_due(300, 'day', NULL, 260, 2) <> 600
     OR public.card_month_additional_amount_due(NULL, 'hour', 0, 260, NULL) <> 0
     OR public.card_month_additional_amount_due(100, 'day', 5, 260, NULL) <> 0
     OR public.card_month_additional_amount_due(NULL, 'hour', 3, 260, NULL) IS NOT NULL THEN
    RAISE EXCEPTION '0235: card_month_additional_amount_due does not compute as designed';
  END IF;
  IF has_function_privilege('anon', 'public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.card_month_effective_additional(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.card_month_effective_pct(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0235: the grants of the money functions are wrong';
  END IF;
  -- Kept as they are.
  IF to_regprocedure('public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric)') IS NULL
     OR to_regprocedure('public.card_month_effective_pct(uuid)') IS NULL THEN
    RAISE EXCEPTION '0235: card_month_additional_due or card_month_effective_pct is gone';
  END IF;

  -- The old signatures are gone.
  IF to_regprocedure('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)') IS NOT NULL
     OR to_regprocedure('public.update_supplier_po(uuid, date, text, numeric)') IS NOT NULL
     OR to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)') IS NOT NULL
     OR to_regprocedure('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text)') IS NOT NULL THEN
    RAISE EXCEPTION '0235: an old signature is still there';
  END IF;

  -- Every recreated callable function, and the writers left alone: one
  -- signature, the grants.
  FOREACH v_sig IN ARRAY ARRAY[
    'public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)',
    'public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)',
    'public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric)',
    'public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric)',
    'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)',
    'public.sales_hours_rows(date)',
    'public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid)',
    'public.update_supplier_po_equipment(uuid, numeric, text, text)',
    'public.link_cards_to_client_po(uuid, jsonb)',
    'public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text)'
  ] LOOP
    IF to_regprocedure(v_sig) IS NULL THEN
      RAISE EXCEPTION '0235: % is missing', v_sig;
    END IF;
    v_name := split_part(split_part(v_sig, '(', 1), '.', 2);
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = v_name) <> 1 THEN
      RAISE EXCEPTION '0235: % has more than one signature', v_name;
    END IF;
    IF has_function_privilege('anon', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION '0235: the grants of % are wrong', v_sig;
    END IF;
  END LOOP;
  -- The per-line amount design is not there.
  IF to_regprocedure('public.set_supplier_po_line_additional_amount(uuid, numeric)') IS NOT NULL
     OR to_regprocedure('public.guard_client_line_additional_amount()') IS NOT NULL THEN
    RAISE EXCEPTION '0235: a per-line amount function exists';
  END IF;

  -- The recreated functions keep their earlier rules.
  v_def := pg_get_functiondef('public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)'::regprocedure);
  IF strpos(v_def, 'v_status := ''ready'';') = 0
     OR strpos(v_def, 'under_review') > 0
     OR strpos(v_def, 'reviewed_at, reviewed_by') = 0
     OR strpos(v_def, 'card_month_invoiced_locked') = 0
     OR strpos(v_def, 'additional_shift_pct_missing') = 0
     OR strpos(v_def, 'card_month_effective_additional') = 0
     OR strpos(v_def, 'no_amount') = 0
     OR strpos(v_def, 'month_outside_card') = 0
     OR strpos(v_def, 'assert_sales_manage') = 0 THEN
    RAISE EXCEPTION '0235: record_equipment_card_month lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)'::regprocedure);
  IF strpos(v_def, 'po_has_no_lines') = 0
     OR strpos(v_def, 'entry_log_id') = 0
     OR strpos(v_def, 'invalid_additional_shift_pct') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0
     OR strpos(v_def, 'next_supplier_po_draft_ref') = 0
     OR strpos(v_def, 'add_supplier_po_equipment') = 0 THEN
    RAISE EXCEPTION '0235: create_supplier_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'invalid_start_date') = 0
     OR strpos(v_def, 'invalid_additional_shift_pct') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0
     OR strpos(v_def, 'assert_purchasing_manage') = 0 THEN
    RAISE EXCEPTION '0235: update_supplier_po lost a rule';
  END IF;
  -- The other purchasing writers keep the approval lock.
  IF strpos(pg_get_functiondef('public.update_supplier_po_equipment(uuid, numeric, text, text)'::regprocedure), 'po_approved_locked') = 0
     OR strpos(pg_get_functiondef('public.update_supplier_po_equipment_price(uuid, numeric)'::regprocedure), 'po_approved_locked') = 0
     OR strpos(pg_get_functiondef('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid)'::regprocedure), 'po_approved_locked') = 0 THEN
    RAISE EXCEPTION '0235: a purchasing writer lost the approval lock';
  END IF;
  v_def := pg_get_functiondef('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric)'::regprocedure);
  IF strpos(v_def, 'link_cards_to_client_po') = 0
     OR strpos(v_def, 'invalid_reference_type') = 0
     OR strpos(v_def, 'duplicate_po_number') = 0
     OR strpos(v_def, 'contract_number') = 0
     OR strpos(v_def, 'invalid_additional_shift_mode') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0
     OR strpos(v_def, 'additional_shift_pct_not_allowed') = 0
     OR strpos(v_def, 'additional_shift_amount_not_allowed') = 0 THEN
    RAISE EXCEPTION '0235: create_client_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric)'::regprocedure);
  IF strpos(v_def, 'invalid_reference_type') = 0
     OR strpos(v_def, 'client_po_closed') = 0
     OR strpos(v_def, 'duplicate_po_number') = 0
     OR strpos(v_def, 'invalid_additional_shift_mode') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0
     OR strpos(v_def, 'additional_shift_pct_not_allowed') = 0
     OR strpos(v_def, 'additional_shift_amount_not_allowed') = 0 THEN
    RAISE EXCEPTION '0235: update_client_po lost a rule';
  END IF;

  -- D. The readers end with the new columns, in this order, and stay
  -- security_invoker.
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards';
  IF v_cols[1:5] IS DISTINCT FROM ARRAY[
    'supplier_additional_shift_amount', 'client_additional_shift_amount',
    'client_po_additional_shift_mode', 'contractor_equipment_code', 'client_po_internal_number'
  ] THEN
    RAISE EXCEPTION '0235: sales_equipment_cards does not end with the new columns (%)', v_cols[1:5];
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_months';
  IF v_cols[1:5] IS DISTINCT FROM ARRAY[
    'supplier_additional_missing', 'supplier_additional_amount',
    'client_additional_amount', 'client_additional_mode', 'contractor_equipment_code'
  ] THEN
    RAISE EXCEPTION '0235: sales_card_months does not end with the new columns (%)', v_cols[1:5];
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_month_slots';
  IF v_cols[1:6] IS DISTINCT FROM ARRAY[
    'supplier_additional_missing', 'supplier_additional_amount',
    'client_additional_amount', 'client_additional_mode', 'entry_log_id', 'pending_note'
  ] THEN
    RAISE EXCEPTION '0235: sales_card_month_slots does not end with the new columns (%)', v_cols[1:6];
  END IF;
  FOREACH v_name IN ARRAY ARRAY['sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class k
      WHERE k.oid = ('public.' || v_name)::regclass
        AND 'security_invoker=true' = ANY (k.reloptions)
    ) THEN
      RAISE EXCEPTION '0235: % is not security_invoker', v_name;
    END IF;
  END LOOP;
  SELECT p.proargnames INTO v_cols
  FROM pg_proc p
  WHERE p.oid = 'public.sales_hours_rows(date)'::regprocedure;
  IF v_cols[array_length(v_cols, 1) - 2:array_length(v_cols, 1)] IS DISTINCT FROM ARRAY[
    'contractor_equipment_code', 'client_additional_mode', 'client_additional_amount'
  ] THEN
    RAISE EXCEPTION '0235: sales_hours_rows does not end with the new columns';
  END IF;
  -- Its two callers are still there (they read it by column name).
  IF to_regprocedure('public.sales_hours_hub(date)') IS NULL
     OR to_regprocedure('public.sales_hours_attention(date)') IS NULL THEN
    RAISE EXCEPTION '0235: a caller of sales_hours_rows is gone';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
