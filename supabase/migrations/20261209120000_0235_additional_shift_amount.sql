-- ===========================================================================
-- 0235: «ايجار الدوام الاضافي» becomes a FIXED AMOUNT per unit on the supplier
-- side, and a percentage OR a fixed amount per unit on the rental contract
-- ===========================================================================
-- Owner decision 2026-12-09 (the rent of the additional shift):
--   - SUPPLIER: a fixed amount per unit — per supplier PO line, in the same
--     price unit as the line's rent, optional. The percentage
--     supplier_pos.additional_shift_pct (70 on every PO, shown on no
--     screen) is RETIRED: the column stays, nothing reads it for a due.
--   - CLIENT (the rental contract = client_pos): two ways per contract — a
--     PERCENTAGE for the whole contract (client_pos.additional_shift_pct, as
--     today) or a FIXED AMOUNT typed per unit (per client_po_equipment line,
--     in the line's price unit).
--   - The additional amount may be typed and changed AFTER approval: on an
--     APPROVED supplier PO (otherwise locked) and on a client line whose
--     card pricing is approved. The additional rent is not part of the price
--     / margin approval. Every change is recorded in the PO's events.
--
-- A. Columns and checks:
--    supplier_po_equipment.additional_shift_amount numeric(12, 2) NULL and
--    client_po_equipment.additional_shift_amount numeric(12, 2) NULL (NULL or
--    0 to 9999999999.99); client_pos.additional_shift_mode text NOT NULL
--    DEFAULT 'pct' (pct | amount) with client_pos_additional_shift_mode_pct_check
--    (a contract in mode amount has no percentage). The BEFORE INSERT /
--    UPDATE trigger client_po_equipment_additional_amount
--    (guard_client_line_additional_amount) refuses a line amount on a
--    contract in mode pct. Every ADD COLUMN has a NULL or constant default:
--    no row is rewritten, no row trigger fires, no updated_at moves; every
--    existing contract reads 'pct'. Nothing is backfilled.
-- B. card_month_additional_amount_due(amount, unit, additional hours,
--    standard hours, additional days) — the additional due of a fixed
--    amount, the card_month_additional_due rules without the percentage;
--    card_month_effective_additional(card) — internal, the
--    card_month_effective_pct line rule with the contract's way and the
--    line's amount. card_month_additional_due and card_month_effective_pct
--    stay as they are.
-- C. record_equipment_card_month (same signature): additional work needs
--    the contract's figure of its way (pct: the percentage, amount: the
--    line's amount); the token stays additional_shift_pct_missing, DETAIL
--    no_contract | no_pct | no_amount.
-- D. The readers (CREATE OR REPLACE VIEW, every column in place, the new
--    ones at the END): sales_equipment_cards (+ client_po_additional_shift_mode,
--    client_additional_shift_amount, supplier_additional_shift_amount);
--    sales_card_months and sales_card_month_slots (client_due_additional
--    by the way, supplier_due_additional from the supplier line's amount
--    only, additional_pct_missing by the way; + client_additional_mode,
--    client_additional_amount, supplier_additional_amount,
--    supplier_additional_missing); sales_hours_rows(date) (DROPPED and
--    created again: its result gains client_additional_mode and
--    client_additional_amount; the due and the flag by the way).
--    sales_hours_hub and sales_hours_attention read sales_hours_rows by
--    column name (SQL functions with a string body, no recorded dependency):
--    unchanged. No other view or function selects from the three views.
-- E. Purchasing: add_supplier_po_equipment (+ p_additional_shift_amount),
--    create_supplier_po (same signature; each item may carry
--    additional_shift_amount; p_additional_shift_pct is a dead parameter,
--    validated and stored as before), update_supplier_po_equipment (DRAFT
--    only, as today: + p_additional_shift_amount, p_clear_additional_shift_
--    amount; a unit change without a new amount clears it) and the NEW
--    set_supplier_po_line_additional_amount(line, amount) — the only writer
--    that works on an APPROVED PO, and for the amount only (the approval
--    lock of every other purchasing writer is unchanged).
-- F. Sales: create_client_po (+ p_additional_shift_mode DEFAULT 'pct'),
--    update_client_po (+ p_additional_shift_mode DEFAULT NULL; amount → pct
--    clears the lines' amounts first and lists them in the event),
--    link_cards_to_client_po (same signature; items may carry
--    additional_shift_amount), update_client_po_equipment
--    (+ p_additional_shift_amount, p_clear_additional_shift_amount; not a
--    price: free while the card pricing is approved, never returns it), the
--    trigger function follow_card_rate_unit_from_supplier_line (a supplier
--    unit flip clears the client line's amount with its price).
-- G. The closing guard.
--
-- Every function whose argument list changes is DROPPED first and created
-- again (no overload remains: PostgREST would find a named call ambiguous);
-- the live screens' named calls resolve to the new ones through the
-- trailing defaults. Every callable function: SECURITY DEFINER, SET
-- search_path = public, pg_temp, REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE
-- TO authenticated, a COMMENT; the internal helper and the trigger function
-- are executable by nobody.
--
-- Not changed: record_equipment_card_months (it calls the function above),
-- sales_hours_hub, sales_hours_attention, update_supplier_po (the dead
-- percentage stays editable on a draft), add_client_po_equipment (its lines
-- carry no amount), the card pricing approve / return functions,
-- set_equipment_card_client_price, card_month_additional_due,
-- card_month_effective_pct. No new event type: supplier_po_events reuse
-- equipment_added, price_changed and line_updated; client_po_events reuse
-- equipment_added, price_changed, line_updated and updated.
--
-- New stable tokens: invalid_additional_shift_amount,
-- invalid_additional_shift_mode (22023); additional_shift_amount_not_allowed,
-- additional_shift_pct_not_allowed (55000). Kept:
-- additional_shift_pct_missing (55000, the live screens map it).
--
-- Dues are computed on read; nothing stores them. CONSEQUENCE: from 0235 on,
-- supplier_due_additional of the existing month records reads NULL (with
-- supplier_additional_missing true) until the supplier line's amount is
-- typed — the 70% of the PO is no longer read. The client figures do not
-- change: every contract is in mode pct and keeps its percentage.
--
-- Rollout: apply 0235 FIRST, then the screens that type the amounts and the
-- contract's way. The live screens keep working: every named call they make
-- resolves to exactly one function, every view keeps its columns.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT additional_shift_mode, count(*),
--          count(additional_shift_pct) AS with_pct
--   FROM public.client_pos GROUP BY 1;                       -- all 'pct'
--   SELECT count(*) FILTER (WHERE additional_shift_amount IS NOT NULL)
--   FROM public.supplier_po_equipment;                       -- 0
--   SELECT count(*) FILTER (WHERE additional_shift_amount IS NOT NULL)
--   FROM public.client_po_equipment;                         -- 0
--   SELECT month, count(*) AS with_additional,
--          count(*) FILTER (WHERE supplier_additional_missing) AS supplier_missing,
--          sum(client_due_additional) AS client_additional
--   FROM public.sales_card_months
--   WHERE COALESCE(additional_hours, 0) > 0 OR COALESCE(additional_days, 0) > 0
--   GROUP BY month;                       -- client_additional as before 0235
--   SELECT max(updated_at) FROM public.client_pos;           -- unchanged
--   SELECT max(updated_at) FROM public.supplier_po_equipment; -- unchanged

-- ===========================================================================
-- A. The columns, the checks and the guard of a client line amount
-- ===========================================================================

-- A1. The supplier line's amount (nullable, no default: no row rewritten).
ALTER TABLE public.supplier_po_equipment
  ADD COLUMN additional_shift_amount numeric(12, 2)
    CONSTRAINT supplier_po_equipment_additional_shift_amount_check
      CHECK (additional_shift_amount IS NULL
             OR (additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999.99));

COMMENT ON COLUMN public.supplier_po_equipment.additional_shift_amount IS
  '0235: «ايجار الدوام الاضافي» of the unit on this supplier PO line — a FIXED amount (excluding VAT) in the line''s price unit (rate_unit), paid for the additional (second) shift; NULL = not typed. Written by add_supplier_po_equipment / create_supplier_po / update_supplier_po_equipment (draft) and set_supplier_po_line_additional_amount (draft or approved). Read by the month views'' supplier_due_additional through card_month_additional_amount_due.';

-- A2. The client line's amount (nullable, no default).
ALTER TABLE public.client_po_equipment
  ADD COLUMN additional_shift_amount numeric(12, 2)
    CONSTRAINT client_po_equipment_additional_shift_amount_check
      CHECK (additional_shift_amount IS NULL
             OR (additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999.99));

COMMENT ON COLUMN public.client_po_equipment.additional_shift_amount IS
  '0235: «ايجار الدوام الاضافي» of the unit on this rental-contract line — a FIXED amount (excluding VAT) in the line''s price unit (rate_unit); only on a contract in mode amount (client_po_equipment_additional_amount); NULL = not typed. Written by link_cards_to_client_po / create_client_po and update_client_po_equipment; cleared by update_client_po (amount → pct) and by a supplier unit flip (follow_card_rate_unit_from_supplier_line). Not part of the card pricing approval.';

-- A3. The contract's way: every existing contract reads 'pct' through the
-- constant default (no UPDATE, no trigger, updated_at does not move).
ALTER TABLE public.client_pos
  ADD COLUMN additional_shift_mode text NOT NULL DEFAULT 'pct'
    CONSTRAINT client_pos_additional_shift_mode_check
      CHECK (additional_shift_mode IN ('pct', 'amount'));

ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_additional_shift_mode_pct_check
    CHECK (additional_shift_mode = 'pct' OR additional_shift_pct IS NULL);

COMMENT ON COLUMN public.client_pos.additional_shift_mode IS
  '0235: the rental contract''s way of «ايجار الدوام الاضافي»: pct = the percentage additional_shift_pct of the unit''s rent, for the whole contract (every contract before 0235); amount = a fixed amount typed per unit line (client_po_equipment.additional_shift_amount), and then the contract has no percentage (client_pos_additional_shift_mode_pct_check). Written by create_client_po / update_client_po.';

COMMENT ON COLUMN public.supplier_pos.additional_shift_pct IS
  '0222: «نسبة ايجار الدوام الاضافي %» of the supplier PO, 70 by default. RETIRED since 0235 (owner 2026-12-09): the supplier''s additional-shift rent is a fixed amount per unit (supplier_po_equipment.additional_shift_amount); this column is kept and still written by create_supplier_po / update_supplier_po, but no due reads it.';

-- A4. A line amount only on a contract in mode amount.
CREATE FUNCTION public.guard_client_line_additional_amount()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text;
BEGIN
  IF NEW.additional_shift_amount IS NULL THEN
    RETURN NEW;
  END IF;

  -- FOR SHARE on the contract row: a concurrent change of its way
  -- (update_client_po takes the row FOR UPDATE) waits for this transaction,
  -- and this read waits for that one and then sees the committed way. So a
  -- switch amount → pct either sees this line's amount (and clears it) or
  -- makes this write fail; never a line amount on a contract in mode pct.
  -- The writers that set an amount (link_cards_to_client_po,
  -- update_client_po_equipment) already hold the row FOR UPDATE.
  SELECT p.additional_shift_mode INTO v_mode
  FROM public.client_pos p
  WHERE p.id = NEW.client_po_id
  FOR SHARE;

  IF v_mode IS DISTINCT FROM 'amount' THEN
    RAISE EXCEPTION 'additional_shift_amount_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'The contract''s additional shift is a percentage, not an amount per unit.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_client_line_additional_amount() IS
  '0235: BEFORE INSERT / UPDATE OF additional_shift_amount, client_po_id trigger of client_po_equipment — a non-NULL additional_shift_amount needs the line''s contract in mode amount, else additional_shift_amount_not_allowed (55000). Reads the contract row FOR SHARE, so a concurrent change of its way is serialised against it. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_client_line_additional_amount()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER client_po_equipment_additional_amount
  BEFORE INSERT OR UPDATE OF additional_shift_amount, client_po_id ON public.client_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_client_line_additional_amount();

-- ===========================================================================
-- B. The money functions
-- ===========================================================================

-- B1. The additional part of a month's due when it is a fixed amount: the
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
  '0235: the additional («الاضافي») part of a month''s due when «ايجار الدوام الاضافي» is a FIXED amount per unit = card_month_due(amount, unit, additional hours, standard hours, additional days) — the additional DAYS for a day / week unit, the additional HOURS otherwise; 0 when there is no additional figure (the card_month_additional_due rule); NULL when there is one but no amount («الاضافي ينتظر المبلغ») or no usable unit.';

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
           p.additional_shift_pct AS pct, l.additional_shift_amount AS amount
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = p_card_id
    ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
    LIMIT 1
  ) cl ON true
$$;

COMMENT ON FUNCTION public.card_month_effective_additional(uuid) IS
  '0235: whether a card has a rental-contract (client PO) line and that contract''s «ايجار الدوام الاضافي»: its way (pct | amount), its percentage and the line''s fixed amount (the line on the OPEN contract first, else the latest — the client line of sales_equipment_cards and of card_month_effective_pct). Internal; not callable by clients.';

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
  -- the unit line's fixed amount in mode amount; the token stays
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
              HINT = 'Additional work needs a rental contract with «نسبة ايجار الدوام الاضافي %» or the unit''s additional amount.';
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
  '0172/0185/0189/0225/0229/0235: records ONE card''s Saudi month (p_month normalised to the first day; within the card''s visit: month_outside_card; not after the current month: month_in_future): hours (0 to 9999: invalid_hours), days (NULL or 0 to 31: invalid_days), note (invalid_note) and the additional figures p_additional_hours (0 to 9999: invalid_additional_hours) / p_additional_days (0 to 31: invalid_additional_days) — NULL = unchanged, none on a new record; a new or changed figure above 0 needs the rental contract''s additional rent (additional_shift_pct_missing 55000, DETAIL no_contract | no_pct | no_amount): since 0235 the contract''s percentage in mode pct, the unit line''s additional_shift_amount in mode amount (card_month_effective_additional). The record''s standard_hours is stamped from project_month_standard_hours, else month_days_standard_hours. Since 0229 the entry of sales is READY for invoicing at once: a new record is ready with reviewed_at / reviewed_by = the writer (event month_recorded {via: sales_entry}); a save over a draft / under_review / ready record leaves it ready (the stamp renewed when a figure changed or it was not ready; event month_approved {via: sales_entry} when it was not ready); p_submit is kept for the callers and changes nothing; an invoiced record is locked (card_month_invoiced_locked). Event month_updated with the old values. Locks the card row first. Needs sales.manage. Returns the record id.';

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
  -- (pct | amount), that line's fixed amount and the supplier line's fixed
  -- amount (the line of supplier_price), at the END.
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
    l.additional_shift_amount AS client_additional_shift_amount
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

COMMENT ON VIEW public.sales_equipment_cards IS
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223 / 0227 / 0235: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. Since 0227 client_po_number is the number to SHOW — the client line''s contract reference (po_number), else its internal number — so it is never NULL for a linked contract, and two trailing columns: client_po_internal_number (that contract''s contract_number, RC + YY + sequence) and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). Since 0235 three more trailing columns for «ايجار الدوام الاضافي»: client_po_additional_shift_mode (the client line''s contract: pct = its percentage client_po_additional_shift_pct, amount = a fixed amount per unit line), client_additional_shift_amount (that line''s fixed amount, in its price unit) and supplier_additional_shift_amount (the supplier line''s fixed amount, the line of supplier_price); supplier_additional_shift_pct is retired (kept, read by no due). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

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
  -- the unit line's amount in mode amount.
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
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and the client line's
  -- amount, the supplier line's amount, and a supplier amount still to
  -- type (additional work recorded, a supplier line without an amount; not
  -- for an owned unit, which has no supplier due), at the END.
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
    -- or the unit line's fixed amount (mode amount), with the same unit,
    -- additional figures and standard hours.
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
    -- 0235: the supplier line's fixed amount only (the PO percentage is
    -- retired); NULL while the line has no amount and there is a figure.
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
  '0172/0185/0189/0225/0227/0235: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the unit line''s fixed amount (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line without an amount, not an owned unit). Nothing is stored. security_invoker.';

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
  -- the unit line's amount in mode amount.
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
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and the client line's
  -- amount, the supplier line's amount, and a supplier amount still to
  -- type (additional work recorded, a supplier line without an amount; not
  -- for an owned unit, which has no supplier due), at the END.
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
    -- or the unit line's fixed amount (mode amount), with the same unit,
    -- additional figures and standard hours.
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
    -- 0235: the supplier line's fixed amount only (the PO percentage is
    -- retired); NULL while the line has no amount and there is a figure.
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
  '0172/0185/0189/0225/0227/0232/0235: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount, as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id. Feeds the hours page''s project panel. security_invoker as sales_card_months.';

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
    -- the unit line's amount in mode amount.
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
    -- 0235: the rental contract's way and the unit line's fixed amount of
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
      -- or the unit line's fixed amount (mode amount), with the same unit,
      -- additional figures and standard hours.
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
  '0225/0227/0235: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual, owned and, since 0227, contractor_equipment_code («ترقيم الشركة» of the card''s entry); since 0235 the additional due and additional_pct_missing by the rental contract''s way (the percentage in mode pct, the unit line''s fixed amount in mode amount) and two trailing columns client_additional_mode and client_additional_amount. The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention.';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- ===========================================================================
-- E1. add_supplier_po_equipment: 0194 verbatim plus the unit's additional amount
-- ===========================================================================

-- The six-argument function is dropped first: kept beside the new one, a
-- call with the old named arguments would be ambiguous.
DROP FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid);

CREATE FUNCTION public.add_supplier_po_equipment(
  p_po_id uuid,
  p_equipment_id uuid,
  p_price numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_rate_unit text DEFAULT 'month',
  p_entry_log_id uuid DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_unit public.equipment%ROWTYPE;
  v_card_id uuid;
  v_card_created boolean := false;
  v_line_id uuid;
  v_last public.entry_exit_logs%ROWTYPE;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_rate_unit text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;
  -- 0160: an approved PO is locked (owner 2026-10-28). 0189: it is returned
  -- to draft to change it (there is no closing any more).
  IF v_po.approval_status = 'approved' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  IF p_equipment_id IS NOT NULL THEN
    SELECT * INTO v_unit FROM public.equipment e WHERE e.id = p_equipment_id;
  END IF;
  IF p_equipment_id IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0138: the price is optional («تحتاج سعر» while NULL); when given it is
  -- numeric(12, 2) >= 0. No owner-based rule (owner 2026-10-20).
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  -- 0235: «ايجار الدوام الاضافي» of the unit: optional (NULL = none), a
  -- fixed amount in the line's price unit, 0 to 9999999999.99.
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  -- 0157: the price is per month or per day; nothing given = month.
  -- 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), 'month');
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0138: the unit belongs to the PO's party: the PO's lessor, or the PO's
  -- owner class.
  IF NOT (
    (v_po.lessor_id IS NOT NULL AND v_unit.lessor_id = v_po.lessor_id)
    OR (v_po.owner_class IS NOT NULL AND v_unit.ownership_status = v_po.owner_class)
  ) THEN
    RAISE EXCEPTION 'equipment_not_of_po_supplier'
      USING ERRCODE = '55000',
            HINT = 'The equipment does not belong to the PO''s supplier or owner class.';
  END IF;

  -- The unit's advisory key (the one every movement function takes), so two
  -- concurrent calls never create two cards for one unit.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0));

  -- 0194 (owner 2026-11-14, «خلي تاريخ البداية قابل للتعديل»): the unit
  -- joins through a SITE VISIT of the PO's company and project, open or
  -- closed (0188), found WITHOUT the PO start date (0148 matched the entry
  -- day to it). The visit is the given entry (p_entry_log_id), else the
  -- entry on the entry day of one of the PO's current lines, then the open
  -- visit (the entry that is the unit's latest movement, in the chain's own
  -- order), then the latest closed one. The key above is the sequence
  -- trigger's, so a movement being recorded at the same moment is
  -- serialised against these reads.
  SELECT l.* INTO v_last
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = p_equipment_id
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1;

  IF p_entry_log_id IS NOT NULL THEN
    SELECT l.* INTO v_entry
    FROM public.entry_exit_logs l
    WHERE l.id = p_entry_log_id
      AND l.equipment_id = p_equipment_id
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id = v_po.company_id
      AND l.project_id = v_po.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'equipment_not_at_po_project'
        USING ERRCODE = '55000',
              HINT = 'The given entry is not a site entry of the equipment in the PO''s company and project.';
    END IF;
  ELSE
    SELECT l.* INTO v_entry
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = p_equipment_id
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id = v_po.company_id
      AND l.project_id = v_po.project_id
    ORDER BY EXISTS (
               SELECT 1
               FROM public.supplier_po_equipment pl
               JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
               JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
               WHERE pl.supplier_po_id = v_po.id
                 AND (pe.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
                   = (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
             ) DESC,
             -- A caller that names no entry (the screens deployed before
             -- 0194, whose start date IS the ticked visit's entry day) still
             -- lands on that visit, not on a later one of the same unit.
             ((l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_po.start_date) DESC,
             (l.id IS NOT DISTINCT FROM v_last.id) DESC, l.recorded_at DESC, l.id DESC
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'equipment_not_at_po_project'
        USING ERRCODE = '55000',
              HINT = 'The equipment has no visit in the PO''s company and project.';
    END IF;
  END IF;

  -- 0148 kept, detached from the start date (0194): every unit of one PO
  -- entered on the same Saudi day — the new unit's entry day must be the
  -- entry day of ONE of the PO's current lines (their cards' entries). A PO
  -- without such lines accepts any day.
  IF EXISTS (
    SELECT 1
    FROM public.supplier_po_equipment pl
    JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
    JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
    WHERE pl.supplier_po_id = v_po.id
  ) AND NOT EXISTS (
    SELECT 1
    FROM public.supplier_po_equipment pl
    JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
    JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
    WHERE pl.supplier_po_id = v_po.id
      AND (pe.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
        = (v_entry.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
  ) THEN
    RAISE EXCEPTION 'entry_date_mismatch'
      USING ERRCODE = '55000',
            HINT = 'The equipment entered the project on a day other than the PO''s units.';
  END IF;

  -- 0189 (owner 2026-11-11): the card is the unit's VISIT in the PO's
  -- company and project — the card created from this very entry, else a new
  -- card linked to it. A card has no period any more, so there is no
  -- overlap rule and the unit's other cards and POs do not matter.
  SELECT c.id INTO v_card_id
  FROM public.equipment_cards c
  WHERE c.equipment_id = p_equipment_id
    AND c.company_id = v_po.company_id
    AND c.project_id = v_po.project_id
    AND c.entry_log_id = v_entry.id
  ORDER BY c.created_at, c.id
  LIMIT 1;

  IF v_card_id IS NULL THEN
    INSERT INTO public.equipment_cards (
      equipment_id, company_id, project_id, created_by, entry_log_id
    ) VALUES (
      p_equipment_id, v_po.company_id, v_po.project_id, auth.uid(), v_entry.id
    )
    RETURNING id INTO v_card_id;
    v_card_created := true;
  END IF;

  BEGIN
    INSERT INTO public.supplier_po_equipment (
      supplier_po_id, equipment_card_id, price, note, rate_unit,
      additional_shift_amount
    ) VALUES (
      v_po.id, v_card_id, p_price, NULLIF(btrim(p_note), ''), v_rate_unit,
      round(p_additional_shift_amount, 2)
    )
    RETURNING id INTO v_line_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- The one rule left (0189): a card is on a PO once. The 0136 «one open
      -- PO per card» trigger is gone, so the unit may sit on other POs.
      RAISE EXCEPTION 'equipment_already_on_po'
        USING ERRCODE = '23505',
              HINT = 'This equipment is already on this PO.';
  END;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_po.id, 'equipment_added',
    jsonb_build_object(
      'line_id', v_line_id,
      'equipment_id', p_equipment_id,
      'equipment_card_id', v_card_id,
      'card_created', v_card_created,
      'price', p_price,
      'rate_unit', v_rate_unit,
      'entry_log_id', v_entry.id,
      'additional_shift_amount', round(p_additional_shift_amount, 2)
    ),
    auth.uid()
  );

  RETURN v_line_id;
END;
$$;

COMMENT ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric) IS
  '0136/0137/0138/0148/0157/0160/0185/0188/0189/0194/0235: adds a unit of the PO''s party to a DRAFT supplier PO (an approved PO is locked: po_approved_locked), with or without a price (excluding VAT) per month, week, day or hour (p_rate_unit, default month; invalid_rate_unit), through a site visit of the unit in the PO''s company and project, open or closed (0188). 0194: the visit no longer follows the PO start date (which is free) — it is p_entry_log_id when given (a site entry of the unit in the PO''s company and project, else equipment_not_at_po_project), else the unit''s entry there on the entry day of one of the PO''s lines, then the open visit, then the latest closed one (none: equipment_not_at_po_project); the new unit''s entry day must be the entry day of one of the PO''s current lines (entry_date_mismatch; a PO without lines accepts any day). 0189: the card is that visit''s (the card linked to the entry, else a new one linked to it) and the unit may already sit on other POs — only the same card twice on this PO is refused (equipment_already_on_po). 0235: p_additional_shift_amount, the unit''s «ايجار الدوام الاضافي» (a fixed amount in the line''s price unit; NULL = none; 0 to 9999999999.99: invalid_additional_shift_amount), stored on the line and carried by the equipment_added event. Serialises on the unit''s advisory key. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  TO authenticated;

-- ===========================================================================
-- E2. create_supplier_po: 0224 verbatim (same signature) plus each unit's amount
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.create_supplier_po(
  p_lessor_id uuid,
  p_owner_class text,
  p_company_id uuid,
  p_project_id uuid,
  p_start_date date,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL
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
  -- 0235: each unit's «ايجار الدوام الاضافي» (an optional fixed amount in
  -- the line's price unit): a JSON number 0 to 9999999999.99, or null /
  -- missing; checked before the draft reference is consumed
  -- (add_supplier_po_equipment checks it again).
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_equipment)
  LOOP
    IF jsonb_typeof(v_item) = 'object'
       AND (COALESCE(jsonb_typeof(v_item -> 'additional_shift_amount'), 'null') NOT IN ('number', 'null')
            OR (jsonb_typeof(v_item -> 'additional_shift_amount') = 'number'
                AND ((v_item ->> 'additional_shift_amount')::numeric < 0
                     OR (v_item ->> 'additional_shift_amount')::numeric > 9999999999.99))) THEN
      RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 0190: a new PO is a draft and carries a draft reference; the official
  -- number is issued at its first approval.
  v_number := public.next_supplier_po_draft_ref();

  INSERT INTO public.supplier_pos (
    po_number, lessor_id, owner_class, is_internal, company_id, project_id,
    start_date, notes, created_by
  ) VALUES (
    v_number, p_lessor_id, p_owner_class, COALESCE(p_owner_class = 'alazani', false),
    p_company_id, p_project_id, p_start_date,
    NULLIF(btrim(p_notes), ''), auth.uid()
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
      'additional_shift_pct', v_pct
    ),
    auth.uid()
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_supplier_po_equipment or the whole call (and the reference) is
  -- rolled back. Each item: {"equipment_id": uuid, "price": number|null,
  -- "note": text|null, "rate_unit": "month"|"day"|null} (0157: the unit;
  -- null or missing = month). 0194: and "entry_log_id": uuid|null, the
  -- unit's visit (null or missing = found by add_supplier_po_equipment).
  -- 0235: and "additional_shift_amount": number|null, the unit's fixed
  -- additional-shift rent (null or missing = none).
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_supplier_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      v_item->>'note',
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'entry_log_id', '')::uuid,
      NULLIF(v_item->>'additional_shift_amount', '')::numeric
    );
  END LOOP;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric) IS
  '0136/0138/0139/0148/0157/0189/0190/0193/0194/0224/0235: creates a supplier PO (a draft; no open / closed state since 0189) for a party (a lessor OR an owner class) under a DRAFT REFERENCE (DRAFT-####, 0190: the official PO number is issued at its first approval) and, in the same transaction, its equipment lines (p_equipment: [{equipment_id, price|null, note, rate_unit month|week|day|hour, entry_log_id|null (0194: the unit''s visit)}], at least one since 0193 — po_has_no_lines otherwise, before the reference is taken) through add_supplier_po_equipment, so every unit must have entered on the same Saudi day (entry_date_mismatch rolls the whole call back); a unit may already sit on other POs. Since 0194 the start date is free (any date; only required: invalid_start_date). 0224: «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = the default 70, else 0 to 100: invalid_additional_shift_pct), carried by the created event. 0235 (owner 2026-12-09): the supplier''s «ايجار الدوام الاضافي» is a FIXED AMOUNT per unit — each p_equipment item may carry additional_shift_amount (number|null; 0 to 9999999999.99: invalid_additional_shift_amount, checked before the reference is taken), stored on its line through add_supplier_po_equipment and carried by its equipment_added event. p_additional_shift_pct is a DEAD parameter since 0235: still validated and stored exactly as before, so old calls behave the same, but no due reads supplier_pos.additional_shift_pct any more. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  TO authenticated;

-- ===========================================================================
-- E3. update_supplier_po_equipment: 0189 verbatim plus the unit's amount (draft only)
-- ===========================================================================

-- The four-argument function is dropped first (no overload may remain).
DROP FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text);

CREATE FUNCTION public.update_supplier_po_equipment(
  p_line_id uuid,
  p_price numeric,
  p_note text DEFAULT NULL,
  p_rate_unit text DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL,
  p_clear_additional_shift_amount boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.supplier_po_equipment%ROWTYPE;
  v_equipment_id uuid;
  v_note text;
  v_price_changed boolean;
  v_rate_unit text;
  v_approval text;
  v_amount numeric(12, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_line
  FROM public.supplier_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.approval_status INTO v_approval
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;
  -- 0160: an approved PO is locked (owner 2026-10-28).
  IF v_approval = 'approved' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  -- NULL = «تحتاج تسعير» (0138: prices are optional).
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  -- 0157: the unit, month or day; nothing given keeps the line's own.
  -- 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), v_line.rate_unit);
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0235: «ايجار الدوام الاضافي» of the unit, a fixed amount in the line's
  -- price unit: NULL = unchanged, the clear flag = back to NULL (both at
  -- once is refused), else 0 to 9999999999.99. Written in the price unit,
  -- it is cleared when the unit changes and no new amount is given. On an
  -- approved PO it changes through set_supplier_po_line_additional_amount.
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
    WHEN v_rate_unit <> v_line.rate_unit THEN NULL
    ELSE v_line.additional_shift_amount
  END;

  v_price_changed := p_price IS DISTINCT FROM v_line.price;
  IF NOT v_price_changed
     AND v_note IS NOT DISTINCT FROM v_line.note
     AND v_rate_unit = v_line.rate_unit
     AND v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN
    RETURN;
  END IF;

  SELECT c.equipment_id INTO v_equipment_id
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.supplier_po_equipment
  SET price = p_price,
      note = v_note,
      rate_unit = v_rate_unit,
      additional_shift_amount = v_amount
  WHERE id = v_line.id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_line.supplier_po_id,
    CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END,
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'old_price', v_line.price,
      'new_price', p_price,
      'old_note', v_line.note,
      'new_note', v_note,
      'old_rate_unit', v_line.rate_unit,
      'new_rate_unit', v_rate_unit,
      'old_additional_shift_amount', v_line.additional_shift_amount,
      'new_additional_shift_amount', v_amount
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean) IS
  '0142/0157/0160/0185/0189/0235: sets the price (NULL = unpriced), the note and the price unit (p_rate_unit month|week|day|hour, NULL = unchanged; invalid_rate_unit) of a line of a DRAFT supplier PO in one call (an approved PO is locked: po_approved_locked); a price change is the event price_changed, a note- or unit-only change is line_updated. 0235: also the unit''s «ايجار الدوام الاضافي», a fixed amount in the line''s price unit (p_additional_shift_amount: NULL = unchanged, else 0 to 9999999999.99; p_clear_additional_shift_amount = back to NULL; both at once or out of range: invalid_additional_shift_amount); a unit change without a new amount clears it; an amount-only change is line_updated; both events carry old_additional_shift_amount / new_additional_shift_amount. On an APPROVED PO the amount changes through set_supplier_po_line_additional_amount only. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)
  TO authenticated;

-- ===========================================================================
-- E4. set_supplier_po_line_additional_amount: the amount on a draft or an approved PO
-- ===========================================================================

CREATE FUNCTION public.set_supplier_po_line_additional_amount(
  p_line_id uuid,
  p_amount numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.supplier_po_equipment%ROWTYPE;
  v_approval text;
  v_amount numeric(12, 2);
  v_equipment_id uuid;
  v_code text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- The locking order of update_supplier_po_equipment: the line, then its PO.
  SELECT * INTO v_line
  FROM public.supplier_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.approval_status INTO v_approval
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;
  -- Owner 2026-12-09: the additional amount may be typed and changed AFTER
  -- the approval, so this function works on a draft AND on an approved PO.
  -- It writes the amount only; every other line or PO change stays behind
  -- the approval lock of the other writers.

  -- NULL clears; else 0 to 9999999999.99.
  IF p_amount IS NOT NULL
     AND (p_amount = 'NaN'::numeric OR p_amount < 0 OR p_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);

  IF v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN
    RETURN;
  END IF;

  SELECT c.equipment_id, e.code INTO v_equipment_id, v_code
  FROM public.equipment_cards c
  LEFT JOIN public.equipment e ON e.id = c.equipment_id
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.supplier_po_equipment
  SET additional_shift_amount = v_amount
  WHERE id = v_line.id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_line.supplier_po_id,
    'line_updated',
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'equipment_code', v_code,
      'old_additional_shift_amount', v_line.additional_shift_amount,
      'new_additional_shift_amount', v_amount,
      'po_approval_status', v_approval
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric) IS
  '0235: sets the unit''s «ايجار الدوام الاضافي» on one supplier PO line — a fixed amount in the line''s price unit (p_amount NULL = cleared; 0 to 9999999999.99: invalid_additional_shift_amount; invalid_line) — on a DRAFT or an APPROVED PO (owner 2026-12-09: typed and changed after the approval; it changes nothing else, and every other writer keeps the approval lock). No change, no event; else the event line_updated {line_id, equipment_id, equipment_code, old_additional_shift_amount, new_additional_shift_amount, po_approval_status}. Locks the line, then its PO (the update_supplier_po_equipment order). Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric)
  TO authenticated;

-- ===========================================================================
-- F1. create_client_po: 0227 verbatim plus the contract's way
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
  p_additional_shift_mode text DEFAULT 'pct'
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
  -- above; the default, NULL or blank too) or amount (a fixed amount typed
  -- per unit line); in mode amount the contract takes no percentage.
  v_mode := COALESCE(NULLIF(btrim(p_additional_shift_mode), ''), 'pct');
  IF v_mode NOT IN ('pct', 'amount') THEN
    RAISE EXCEPTION 'invalid_additional_shift_mode' USING ERRCODE = '22023';
  END IF;
  IF v_mode = 'amount' AND v_pct IS NOT NULL THEN
    RAISE EXCEPTION 'additional_shift_pct_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'A contract whose additional shift is a fixed amount per unit has no percentage.';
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
      notes, created_by, additional_shift_pct, reference_type, additional_shift_mode
    ) VALUES (
      p_company_id, p_project_id, v_number, p_issue_date, p_expiry_date, v_standard_hours,
      v_notes, auth.uid(), v_pct, v_reference_type, v_mode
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
      'additional_shift_mode', v_mode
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
  -- 0235: an item may carry additional_shift_amount (mode amount only; the
  -- card link refuses it in mode pct: additional_shift_amount_not_allowed).
  IF p_cards IS NOT NULL AND jsonb_array_length(p_cards) > 0 THEN
    PERFORM public.link_cards_to_client_po(v_id, p_cards);
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text) IS
  '0169/0190/0223/0227/0235: creates an open client PO («عقد التاجير») for one company and project with its internal number contract_number (RC + YY + sequence, set by the trigger client_pos_contract_number; the created event carries it) and the client''s OPTIONAL number (trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number; since 0227 NULL or blank is stored as NULL — no CPO-#### reference any more), with its issue date, optional expiry date (invalid_expiry_date when before the issue date), default standard hours (260), notes and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct, 0 to 100 or NULL: invalid_additional_shift_pct) and «نوع المستند المرجعي» (p_reference_type: NULL or blank = not set, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the number is NULL), and, in the same transaction, its lines: p_equipment ([{equipment_id, price|null, rate_unit, standard_hours|null, quantity|null, note}]) through add_client_po_equipment, then p_cards ([{card_id, price|null, quantity|null, note|null}], 0223: each line takes the given price and the card''s unit) through link_cards_to_client_po; a refused line rolls the whole call back. A PO with neither stays allowed. 0235: p_additional_shift_mode, the contract''s way of «ايجار الدوام الاضافي»: pct (default; NULL or blank too) = the percentage p_additional_shift_pct, amount = a fixed amount per unit line (each p_cards item may carry additional_shift_amount); another value: invalid_additional_shift_mode; a percentage in mode amount: additional_shift_pct_not_allowed (55000); an item amount in mode pct: additional_shift_amount_not_allowed (55000); the created event carries the mode. Returns the new contract''s id. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text)
  TO authenticated;

-- ===========================================================================
-- F2. update_client_po: 0227 verbatim plus the contract's way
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
  p_additional_shift_mode text DEFAULT NULL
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
  v_line record;
  v_cleared jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.assert_sales_manage();

  -- 0235: a change of the contract's way may clear its lines' amounts, so
  -- the cards of its lines are locked FIRST, in card id order (every sales
  -- writer locks the card before the client PO and its line), then the PO.
  IF p_additional_shift_mode IS NOT NULL THEN
    PERFORM 1
    FROM public.equipment_cards c
    WHERE c.id IN (
      SELECT l.equipment_card_id
      FROM public.client_po_equipment l
      WHERE l.client_po_id = p_client_po_id
    )
    ORDER BY c.id
    FOR UPDATE;
  END IF;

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
  -- (invalid_additional_shift_mode). In mode amount the contract has no
  -- percentage: a switch to it clears the percentage, and a percentage given
  -- while the resulting way is amount is refused.
  IF p_additional_shift_mode IS NULL THEN
    v_mode := v_po.additional_shift_mode;
  ELSE
    v_mode := NULLIF(btrim(p_additional_shift_mode), '');
    IF v_mode IS NULL OR v_mode NOT IN ('pct', 'amount') THEN
      RAISE EXCEPTION 'invalid_additional_shift_mode' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_mode = 'amount' THEN
    IF p_additional_shift_pct IS NOT NULL THEN
      RAISE EXCEPTION 'additional_shift_pct_not_allowed'
        USING ERRCODE = '55000',
              HINT = 'A contract whose additional shift is a fixed amount per unit has no percentage.';
    END IF;
    v_pct := NULL;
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
     AND v_mode = v_po.additional_shift_mode THEN
    RETURN;
  END IF;

  -- 0235: amount → pct: the lines' amounts are cleared FIRST (an amount is
  -- not allowed on a line of a contract in mode pct); the updated event
  -- lists them with their old amount.
  IF v_po.additional_shift_mode = 'amount' AND v_mode = 'pct' THEN
    FOR v_line IN
      SELECT l.id, l.equipment_card_id, l.additional_shift_amount
      FROM public.client_po_equipment l
      WHERE l.client_po_id = p_client_po_id
        AND l.additional_shift_amount IS NOT NULL
      ORDER BY l.id
      FOR UPDATE
    LOOP
      UPDATE public.client_po_equipment
      SET additional_shift_amount = NULL
      WHERE id = v_line.id;
      v_cleared := v_cleared || jsonb_build_array(jsonb_build_object(
        'line_id', v_line.id,
        'equipment_card_id', v_line.equipment_card_id,
        'old_additional_shift_amount', v_line.additional_shift_amount
      ));
    END LOOP;
  END IF;

  BEGIN
    UPDATE public.client_pos
    SET issue_date = p_issue_date,
        expiry_date = p_expiry_date,
        notes = v_notes,
        additional_shift_pct = v_pct,
        po_number = v_number,
        reference_type = v_reference_type,
        additional_shift_mode = v_mode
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
      'cleared_additional_shift_amounts', v_cleared
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text) IS
  '0169/0223/0227/0235: changes the issue date, the expiry date (NULL = none) and the notes of an OPEN client PO and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, 0 to 100; p_clear_additional_shift = back to NULL; both at once or out of range: invalid_additional_shift_pct) and the client''s number (p_po_number: NULL = unchanged, since 0227 blank = cleared to NULL; trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number) and «نوع المستند المرجعي» (p_reference_type: NULL = unchanged, blank = cleared, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the resulting number is NULL), recording old and new (event updated). 0235: p_additional_shift_mode, the contract''s way of «ايجار الدوام الاضافي» (NULL = unchanged; pct | amount, else invalid_additional_shift_mode): pct → amount sets the percentage to NULL; amount → pct first clears every line''s additional_shift_amount (the event lists them in cleared_additional_shift_amounts: line_id, equipment_card_id, old_additional_shift_amount); a percentage while the resulting way is amount: additional_shift_pct_not_allowed (55000); the event carries old / new mode; with a mode given the cards of the contract''s lines are locked first. The company, the project and the internal contract_number never change. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text) TO authenticated;

-- ===========================================================================
-- F3. link_cards_to_client_po: 0223 verbatim (same signature) plus each card's amount
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.link_cards_to_client_po(
  p_client_po_id uuid,
  p_items jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_item jsonb;
  v_card_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_code text;
  v_price numeric(12, 2);
  v_quantity numeric;
  v_note text;
  v_amount numeric(12, 2);
  v_line_id uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_count integer := 0;
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  -- A non-empty array of {"card_id": uuid, "price": number|null (optional),
  -- "quantity": number|null (optional), "note": text|null (optional)}.
  -- 0235: and "additional_shift_amount": number|null (optional; a contract in
  -- mode amount only).
  IF p_items IS NULL
     OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'card_id') IS DISTINCT FROM 'string'
       OR COALESCE(jsonb_typeof(v_item -> 'quantity'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    -- The price: a JSON number 0 to 9999999999.99, or null / missing.
    IF COALESCE(jsonb_typeof(v_item -> 'price'), 'null') NOT IN ('number', 'null') THEN
      RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
    END IF;
    -- 0235: the unit's additional amount: a JSON number, or null / missing.
    IF COALESCE(jsonb_typeof(v_item -> 'additional_shift_amount'), 'null') NOT IN ('number', 'null') THEN
      RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_item ->> 'card_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;
    v_ids := v_ids || v_card_id;
  END LOOP;

  -- The cards first, locked in card_id order (every sales writer locks the
  -- card before the client PO), then the PO row.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id = ANY (v_ids)
  ORDER BY c.id
  FOR UPDATE;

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

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    v_card_id := (v_item ->> 'card_id')::uuid;

    SELECT * INTO v_card
    FROM public.equipment_cards c
    WHERE c.id = v_card_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
    END IF;
    -- The card belongs to the PO's company and project. No movement or
    -- visit check: the card IS the visit, inside the project or not.
    IF v_card.company_id IS DISTINCT FROM v_po.company_id
       OR v_card.project_id IS DISTINCT FROM v_po.project_id THEN
      SELECT e.code INTO v_code
      FROM public.equipment e
      WHERE e.id = v_card.equipment_id;
      RAISE EXCEPTION 'card_not_at_po_project'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(v_code, ''),
              HINT = 'The card belongs to another company or project than the client PO.';
    END IF;
    -- The price of the contract line («تحتاج سعر» while NULL).
    v_price := NULL;
    IF jsonb_typeof(v_item -> 'price') = 'number' THEN
      IF (v_item ->> 'price')::numeric < 0 OR (v_item ->> 'price')::numeric > 9999999999.99 THEN
        RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
      END IF;
      v_price := round((v_item ->> 'price')::numeric, 2);
    END IF;
    -- The contract quantity: optional, positive, in the line's unit (the
    -- add_client_po_equipment rule).
    v_quantity := (v_item ->> 'quantity')::numeric;
    IF v_quantity IS NOT NULL AND (v_quantity <= 0 OR v_quantity > 9999999999.99) THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
    END IF;
    v_note := NULLIF(btrim(v_item ->> 'note'), '');
    IF char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
    END IF;
    -- 0235: «ايجار الدوام الاضافي» of the unit, a fixed amount in the card's
    -- unit: 0 to 9999999999.99, and only on a contract in mode amount (the
    -- PO row is locked above, so its way cannot change under the link).
    v_amount := NULL;
    IF jsonb_typeof(v_item -> 'additional_shift_amount') = 'number' THEN
      IF (v_item ->> 'additional_shift_amount')::numeric < 0
         OR (v_item ->> 'additional_shift_amount')::numeric > 9999999999.99 THEN
        RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
      END IF;
      IF v_po.additional_shift_mode <> 'amount' THEN
        RAISE EXCEPTION 'additional_shift_amount_not_allowed'
          USING ERRCODE = '55000',
                HINT = 'The contract''s additional shift is a percentage, not an amount per unit.';
      END IF;
      v_amount := round((v_item ->> 'additional_shift_amount')::numeric, 2);
    END IF;

    -- The card's effective price BEFORE the link (the legacy card price, or
    -- an earlier contract line's): what an approval was given on.
    SELECT * INTO v_eff
    FROM public.equipment_card_effective_client_price(v_card.id);

    -- The line: the GIVEN price, the CARD's unit (E), the PO's standard
    -- hours (the legacy NOT NULL column). The 0169 trigger refuses a card
    -- already on an open client PO with its own token.
    INSERT INTO public.client_po_equipment (
      client_po_id, equipment_card_id, price, rate_unit, standard_hours, quantity, note, created_by,
      additional_shift_amount
    ) VALUES (
      v_po.id, v_card.id, v_price, v_card.rate_unit, v_po.standard_hours,
      v_quantity, v_note, auth.uid(),
      v_amount
    )
    RETURNING id INTO v_line_id;

    PERFORM public.record_client_po_event(
      v_po.id, 'equipment_added',
      jsonb_build_object(
        'via', 'card_link',
        'line_id', v_line_id,
        'equipment_card_id', v_card.id,
        'equipment_id', v_card.equipment_id,
        'price', v_price,
        'rate_unit', v_card.rate_unit,
        'legacy_price', v_card.client_price,
        'legacy_price_unit', v_card.client_price_unit,
        'quantity', v_quantity,
        'entry_log_id', v_card.entry_log_id,
        'additional_shift_amount', v_amount
      )
    );

    -- An approved pricing stays only when the contract keeps the price (and
    -- the unit) it was approved with; else it is checked again.
    IF v_card.pricing_status = 'approved'
       AND (v_price IS DISTINCT FROM v_eff.eff_price
            OR v_card.rate_unit IS DISTINCT FROM v_eff.eff_unit) THEN
      UPDATE public.equipment_cards
      SET pricing_status = 'draft',
          pricing_approved_at = NULL,
          pricing_approved_by = NULL
      WHERE id = v_card.id;

      PERFORM public.record_equipment_card_event(
        v_card.id,
        'pricing_returned',
        jsonb_build_object(
          'via', 'contract_price',
          'note', NULL::text,
          'client_price', v_eff.eff_price,
          'old_price', v_eff.eff_price,
          'new_price', v_price,
          'old_unit', v_eff.eff_unit,
          'new_unit', v_card.rate_unit,
          'client_po_id', v_po.id,
          'client_line_id', v_line_id,
          'supplier_po_returned', false
        )
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) IS
  '0223/0235: links equipment CARDS to an OPEN client PO (rental contract; client_po_closed; invalid_client_po): p_items is a non-empty array of {card_id, price|null, quantity|null, note|null} (invalid_items; a price that is not a JSON number 0 to 9999999999.99 or null: invalid_price); the cards are locked in card_id order, then the PO; each card must exist (invalid_card) and belong to the PO''s company and project (card_not_at_po_project, DETAIL = the unit code) — no movement or visit check —, the quantity positive (invalid_quantity), the note at most 500 characters (invalid_note). Each line takes the GIVEN price, the card''s rate_unit and the PO''s standard hours; a card already on an open client PO is refused by the 0169 trigger (equipment_already_on_open_client_po). Event equipment_added {via: card_link, price, rate_unit, legacy_price, …} per line. An APPROVED card whose given price or unit differs from its effective price before the link goes back to draft (card event pricing_returned {via: contract_price, old_price, new_price}); the same price keeps the approval. 0235: an item may carry additional_shift_amount, the unit''s fixed «ايجار الدوام الاضافي» in the card''s unit (a JSON number 0 to 9999999999.99 or null: invalid_additional_shift_amount; on a contract in mode pct: additional_shift_amount_not_allowed), stored on the line and carried by equipment_added; it is not a price and returns no approval. Returns the number of lines added. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) TO authenticated;

-- ===========================================================================
-- F4. update_client_po_equipment: 0223 verbatim plus the unit's amount
-- ===========================================================================

-- The six-argument function is dropped first (no overload may remain).
DROP FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text);

CREATE FUNCTION public.update_client_po_equipment(
  p_line_id uuid,
  p_price numeric,
  p_rate_unit text DEFAULT NULL,
  p_standard_hours integer DEFAULT NULL,
  p_quantity numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL,
  p_clear_additional_shift_amount boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.client_po_equipment%ROWTYPE;
  v_status text;
  v_equipment_id uuid;
  v_note text;
  v_price_changed boolean;
  v_rate_unit text;
  v_standard_hours integer;
  v_card_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_mode text;
  v_amount numeric(12, 2);
BEGIN
  PERFORM public.assert_sales_manage();

  -- 0223: the card row first (every sales writer locks the card before the
  -- client PO and its line). A line never changes its card.
  SELECT l.equipment_card_id INTO v_card_id
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_card_id
  FOR UPDATE;

  SELECT * INTO v_line
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.status, p.additional_shift_mode INTO v_status, v_mode
  FROM public.client_pos p
  WHERE p.id = v_line.client_po_id
  FOR UPDATE;
  IF v_status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  -- NULL = «تحتاج سعر»: the price is a value, not "unchanged".
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  -- The unit and the standard hours are NOT NULL on the line: nothing given
  -- keeps the line's own. 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), v_line.rate_unit);
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0223: the unit is the card's (purchasing's); another one is refused
  -- (the trigger client_po_equipment_card_rate_unit says the same).
  IF v_rate_unit IS DISTINCT FROM v_card.rate_unit THEN
    RAISE EXCEPTION 'card_price_unit_from_supplier'
      USING ERRCODE = '55000',
            DETAIL = v_card.rate_unit,
            HINT = 'The unit of a client line is the card''s unit, set by purchasing.';
  END IF;
  v_standard_hours := COALESCE(p_standard_hours, v_line.standard_hours);
  IF v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  -- The quantity and the note are values: NULL clears the ceiling / note.
  IF p_quantity IS NOT NULL AND (p_quantity <= 0 OR p_quantity > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  -- 0235: «ايجار الدوام الاضافي» of the unit, a fixed amount in the line's
  -- price unit: NULL = unchanged, the clear flag = back to NULL (both at
  -- once is refused), else 0 to 9999999999.99; only on a contract in mode
  -- amount. Written in the price unit, it is cleared when the unit changes
  -- and no new amount is given (as update_supplier_po_equipment does). It
  -- is NOT a price: it is free while the card's pricing is approved and
  -- never returns it.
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
    WHEN v_rate_unit <> v_line.rate_unit THEN NULL
    ELSE v_line.additional_shift_amount
  END;
  IF v_amount IS NOT NULL AND v_mode IS DISTINCT FROM 'amount' THEN
    RAISE EXCEPTION 'additional_shift_amount_not_allowed'
      USING ERRCODE = '55000',
            HINT = 'The contract''s additional shift is a percentage, not an amount per unit.';
  END IF;

  v_price_changed := p_price IS DISTINCT FROM v_line.price;
  -- 0223: the line's price is the card's client price: an approved pricing
  -- is locked (return it for editing first).
  IF v_price_changed AND v_card.pricing_status = 'approved' THEN
    RAISE EXCEPTION 'card_pricing_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is approved; return it for editing first.';
  END IF;
  IF NOT v_price_changed
     AND v_rate_unit = v_line.rate_unit
     AND v_standard_hours = v_line.standard_hours
     AND p_quantity IS NOT DISTINCT FROM v_line.quantity
     AND v_note IS NOT DISTINCT FROM v_line.note
     AND v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN
    RETURN;
  END IF;

  SELECT c.equipment_id INTO v_equipment_id
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.client_po_equipment
  SET price = p_price,
      rate_unit = v_rate_unit,
      standard_hours = v_standard_hours,
      quantity = p_quantity,
      note = v_note,
      additional_shift_amount = v_amount
  WHERE id = v_line.id;

  PERFORM public.record_client_po_event(
    v_line.client_po_id,
    CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END,
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'old_price', v_line.price,
      'new_price', p_price,
      'old_rate_unit', v_line.rate_unit,
      'new_rate_unit', v_rate_unit,
      'old_standard_hours', v_line.standard_hours,
      'new_standard_hours', v_standard_hours,
      'old_quantity', v_line.quantity,
      'new_quantity', p_quantity,
      'old_note', v_line.note,
      'new_note', v_note,
      'old_additional_shift_amount', v_line.additional_shift_amount,
      'new_additional_shift_amount', v_amount
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean) IS
  '0169/0185/0223/0235: changes one line of an OPEN client PO (client_po_closed; invalid_line) — its price (NULL = «تحتاج سعر»; 0 to 9999999999.99: invalid_price), unit (NULL = unchanged; since 0223 only the card''s rate_unit is accepted: card_price_unit_from_supplier), standard hours, contract quantity and note — and records price_changed or line_updated with old and new. 0223: the line''s price is the card''s effective client price, so a price change on a card whose pricing is approved is refused (card_pricing_approved_locked); the card row is locked before the line and the PO. 0235: also the unit''s «ايجار الدوام الاضافي», a fixed amount in the line''s price unit (p_additional_shift_amount: NULL = unchanged, else 0 to 9999999999.99; p_clear_additional_shift_amount = back to NULL; both at once or out of range: invalid_additional_shift_amount; on a contract in mode pct: additional_shift_amount_not_allowed). An amount change is NOT a price change: it is allowed while the card''s pricing is approved (no card_pricing_approved_locked) and never returns the pricing; an amount-only change is line_updated; the events carry old_additional_shift_amount / new_additional_shift_amount. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean) TO authenticated;

-- ===========================================================================
-- F5. follow_card_rate_unit_from_supplier_line: 0223 verbatim, the amount cleared with the price
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.follow_card_rate_unit_from_supplier_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_latest_line_id uuid;
  v_latest record;
  v_card_id uuid;
  v_new_unit text;
  v_supplier_line_id uuid;
  v_supplier_po_id uuid;
  v_via text;
  v_removed_line_id uuid;
  v_removed_po_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_returned boolean := false;
  v_line record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- A deleted line: the card follows its NEW latest supplier line (the
    -- 0189 order). remove_supplier_po_equipment and delete_supplier_po
    -- delete the line in its own statement, so the card still exists here
    -- (supplier_po_equipment.equipment_card_id is ON DELETE RESTRICT); a
    -- card with no supplier line left keeps its unit (the caller may delete
    -- the card right after).
    SELECT sl.id, sl.supplier_po_id, sl.rate_unit INTO v_latest
    FROM public.supplier_po_equipment sl
    JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
    WHERE sl.equipment_card_id = OLD.equipment_card_id
    ORDER BY sp.created_at DESC, sp.id DESC
    LIMIT 1;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    v_card_id := OLD.equipment_card_id;
    v_new_unit := v_latest.rate_unit;
    v_supplier_line_id := v_latest.id;
    v_supplier_po_id := v_latest.supplier_po_id;
    v_via := 'supplier_line_removed';
    v_removed_line_id := OLD.id;
    v_removed_po_id := OLD.supplier_po_id;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.rate_unit IS NOT DISTINCT FROM OLD.rate_unit THEN
      RETURN NULL;
    END IF;

    -- Only the card's LATEST supplier line (the 0189 order) sets its unit.
    SELECT sl.id INTO v_latest_line_id
    FROM public.supplier_po_equipment sl
    JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
    WHERE sl.equipment_card_id = NEW.equipment_card_id
    ORDER BY sp.created_at DESC, sp.id DESC
    LIMIT 1;
    IF v_latest_line_id IS DISTINCT FROM NEW.id THEN
      RETURN NULL;
    END IF;
    v_card_id := NEW.equipment_card_id;
    v_new_unit := NEW.rate_unit;
    v_supplier_line_id := NEW.id;
    v_supplier_po_id := NEW.supplier_po_id;
    v_via := 'supplier_unit_changed';
  END IF;

  -- The card row lock (the sales writers and the approval take it first;
  -- on a DELETE through the purchasing functions it is already held).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_card_id
  FOR UPDATE;
  IF NOT FOUND OR v_card.rate_unit = v_new_unit THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_eff
  FROM public.equipment_card_effective_client_price(v_card.id);

  -- An approved price in another unit is checked again: back to draft.
  v_returned := v_card.pricing_status = 'approved';

  -- The card first: the guard (E) of the lines below reads its new unit.
  UPDATE public.equipment_cards
  SET rate_unit = v_new_unit,
      pricing_status = CASE WHEN v_returned THEN 'draft' ELSE pricing_status END,
      pricing_approved_at = CASE WHEN v_returned THEN NULL ELSE pricing_approved_at END,
      pricing_approved_by = CASE WHEN v_returned THEN NULL ELSE pricing_approved_by END
  WHERE id = v_card.id;

  -- The card's lines on OPEN client POs follow the card (closed POs are
  -- history). «تتفرغ القيمة» (owner 2026-12-06): a price typed in the old
  -- unit means nothing in the new one, so the line's price is CLEARED
  -- (NULL = «تحتاج سعر») and sales types it again; the old price stays in
  -- the event. The contract quantity is kept (see KNOWN GAPS). 0235: the
  -- line's fixed additional amount is written in the same unit, so it is
  -- cleared with the price (its old value stays in the event).
  FOR v_line IN
    SELECT l.id, l.client_po_id, l.rate_unit, l.price, l.additional_shift_amount
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = v_card.id
      AND p.status = 'open'
      AND l.rate_unit IS DISTINCT FROM v_new_unit
    ORDER BY l.id
    FOR UPDATE OF l
  LOOP
    UPDATE public.client_po_equipment
    SET rate_unit = v_new_unit,
        price = NULL,
        additional_shift_amount = NULL
    WHERE id = v_line.id;

    PERFORM public.record_client_po_event(
      v_line.client_po_id,
      CASE WHEN v_line.price IS NOT NULL THEN 'price_changed' ELSE 'line_updated' END,
      jsonb_build_object(
        'via', v_via,
        'line_id', v_line.id,
        'equipment_card_id', v_card.id,
        'equipment_id', v_card.equipment_id,
        'old_price', v_line.price,
        'new_price', NULL::numeric,
        'old_rate_unit', v_line.rate_unit,
        'new_rate_unit', v_new_unit,
        'supplier_line_id', v_supplier_line_id,
        'supplier_po_id', v_supplier_po_id,
        'removed_supplier_line_id', v_removed_line_id,
        'removed_supplier_po_id', v_removed_po_id,
        'old_additional_shift_amount', v_line.additional_shift_amount,
        'new_additional_shift_amount', NULL::numeric
      )
    );
  END LOOP;

  IF v_returned THEN
    PERFORM public.record_equipment_card_event(
      v_card.id,
      'pricing_returned',
      jsonb_build_object(
        'via', v_via,
        'note', NULL::text,
        'client_price', v_eff.eff_price,
        'client_price_source', v_eff.eff_source,
        'old_unit', v_card.rate_unit,
        'new_unit', v_new_unit,
        'supplier_line_id', v_supplier_line_id,
        'supplier_po_id', v_supplier_po_id,
        'removed_supplier_line_id', v_removed_line_id,
        'removed_supplier_po_id', v_removed_po_id,
        'supplier_po_returned', false
      )
    );
  END IF;

  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.follow_card_rate_unit_from_supplier_line() IS
  '0223/0235: AFTER INSERT / UPDATE OF rate_unit / DELETE trigger of supplier_po_equipment — when the row is its card''s LATEST supplier line (supplier PO created_at DESC, id DESC), or, on a DELETE, when the card still has a supplier line, and that latest line''s unit differs from the card''s rate_unit, the card takes the unit, the card''s lines on OPEN client POs take it with their price CLEARED (NULL = «تحتاج سعر», owner 2026-12-06 «تتفرغ القيمة»; client PO event price_changed, or line_updated for a line that had no price, {via, old_price, new_price null, old_rate_unit, new_rate_unit}; the contract quantity is kept; since 0235 the line''s additional_shift_amount is cleared too, the payload carrying old_additional_shift_amount / new_additional_shift_amount), and an APPROVED card pricing goes back to draft (card event pricing_returned {via, old_unit, new_unit}). via = supplier_unit_changed (insert / edit) or supplier_line_removed (delete). A card with no supplier line left keeps its unit. Never touches the supplier PO''s approval nor the legacy client_price / client_price_unit. Not callable by clients.';

REVOKE ALL ON FUNCTION public.follow_card_rate_unit_from_supplier_line()
  FROM PUBLIC, anon, authenticated;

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
  -- A. The columns and their checks.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_po_equipment'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_po_equipment'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) THEN
    RAISE EXCEPTION '0235: a line additional_shift_amount numeric(12, 2) NULL is missing';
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
    WHERE (conrelid = 'public.supplier_po_equipment'::regclass
           AND conname = 'supplier_po_equipment_additional_shift_amount_check')
       OR (conrelid = 'public.client_po_equipment'::regclass
           AND conname = 'client_po_equipment_additional_shift_amount_check')
       OR (conrelid = 'public.client_pos'::regclass
           AND conname IN ('client_pos_additional_shift_mode_check',
                           'client_pos_additional_shift_mode_pct_check'))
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
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.client_po_equipment'::regclass
      AND t.tgname = 'client_po_equipment_additional_amount'
      AND t.tgenabled = 'O' AND NOT t.tgisinternal
      AND t.tgfoid = 'public.guard_client_line_additional_amount()'::regprocedure
  ) THEN
    RAISE EXCEPTION '0235: the trigger client_po_equipment_additional_amount is missing';
  END IF;
  IF position('FOR SHARE' IN pg_get_functiondef(
       'public.guard_client_line_additional_amount()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0235: the line amount guard does not lock the contract row';
  END IF;

  -- Nothing was backfilled: every contract is in mode pct, no line has an
  -- amount.
  IF EXISTS (SELECT 1 FROM public.client_pos WHERE additional_shift_mode <> 'pct') THEN
    RAISE EXCEPTION '0235: an existing contract is not in mode pct';
  END IF;
  IF EXISTS (SELECT 1 FROM public.client_po_equipment WHERE additional_shift_amount IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.supplier_po_equipment WHERE additional_shift_amount IS NOT NULL) THEN
    RAISE EXCEPTION '0235: a line amount was written by the migration';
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
     OR has_function_privilege('authenticated', 'public.guard_client_line_additional_amount()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.card_month_effective_pct(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0235: the grants of the money functions are wrong';
  END IF;
  -- Kept as they are.
  IF to_regprocedure('public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric)') IS NULL
     OR to_regprocedure('public.card_month_effective_pct(uuid)') IS NULL THEN
    RAISE EXCEPTION '0235: card_month_additional_due or card_month_effective_pct is gone';
  END IF;

  -- The old signatures are gone.
  IF to_regprocedure('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid)') IS NOT NULL
     OR to_regprocedure('public.update_supplier_po_equipment(uuid, numeric, text, text)') IS NOT NULL
     OR to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)') IS NOT NULL
     OR to_regprocedure('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text)') IS NOT NULL
     OR to_regprocedure('public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text)') IS NOT NULL THEN
    RAISE EXCEPTION '0235: an old signature is still there';
  END IF;

  -- Every recreated or new callable function: one signature, the grants.
  FOREACH v_sig IN ARRAY ARRAY[
    'public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)',
    'public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)',
    'public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)',
    'public.set_supplier_po_line_additional_amount(uuid, numeric)',
    'public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text)',
    'public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text)',
    'public.link_cards_to_client_po(uuid, jsonb)',
    'public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean)',
    'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)',
    'public.sales_hours_rows(date)'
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
  v_def := pg_get_functiondef('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'entry_date_mismatch') = 0
     OR strpos(v_def, 'equipment_not_at_po_project') = 0
     OR strpos(v_def, 'equipment_already_on_po') = 0
     OR strpos(v_def, 'pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0))') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0235: add_supplier_po_equipment lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)'::regprocedure);
  IF strpos(v_def, 'po_has_no_lines') = 0
     OR strpos(v_def, 'entry_log_id') = 0
     OR strpos(v_def, 'invalid_additional_shift_pct') = 0
     OR strpos(v_def, 'next_supplier_po_draft_ref') = 0
     OR strpos(v_def, 'additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0235: create_supplier_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'invalid_rate_unit') = 0
     OR strpos(v_def, 'price_changed') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0235: update_supplier_po_equipment lost a rule';
  END IF;
  -- The only writer that works after the approval writes the amount alone.
  v_def := pg_get_functiondef('public.set_supplier_po_line_additional_amount(uuid, numeric)'::regprocedure);
  IF strpos(v_def, 'assert_purchasing_manage') = 0
     OR strpos(v_def, 'po_approved_locked') > 0
     OR strpos(v_def, 'SET additional_shift_amount = v_amount') = 0
     OR v_def ~ '\m(v_po|sp|sp2|p)\.status\M|\mv_status\M' THEN
    RAISE EXCEPTION '0235: set_supplier_po_line_additional_amount is not the amount-only writer';
  END IF;
  -- The other purchasing writers keep the approval lock.
  IF strpos(pg_get_functiondef('public.update_supplier_po(uuid, date, text, numeric)'::regprocedure), 'po_approved_locked') = 0
     OR strpos(pg_get_functiondef('public.update_supplier_po_equipment_price(uuid, numeric)'::regprocedure), 'po_approved_locked') = 0 THEN
    RAISE EXCEPTION '0235: a purchasing writer lost the approval lock';
  END IF;
  v_def := pg_get_functiondef('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text)'::regprocedure);
  IF strpos(v_def, 'link_cards_to_client_po') = 0
     OR strpos(v_def, 'invalid_reference_type') = 0
     OR strpos(v_def, 'duplicate_po_number') = 0
     OR strpos(v_def, 'contract_number') = 0
     OR strpos(v_def, 'invalid_additional_shift_mode') = 0
     OR strpos(v_def, 'additional_shift_pct_not_allowed') = 0 THEN
    RAISE EXCEPTION '0235: create_client_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text)'::regprocedure);
  IF strpos(v_def, 'invalid_reference_type') = 0
     OR strpos(v_def, 'client_po_closed') = 0
     OR strpos(v_def, 'duplicate_po_number') = 0
     OR strpos(v_def, 'invalid_additional_shift_mode') = 0
     OR strpos(v_def, 'additional_shift_pct_not_allowed') = 0
     OR strpos(v_def, 'cleared_additional_shift_amounts') = 0 THEN
    RAISE EXCEPTION '0235: update_client_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.link_cards_to_client_po(uuid, jsonb)'::regprocedure);
  IF strpos(v_def, 'card_not_at_po_project') = 0
     OR strpos(v_def, 'pricing_returned') = 0
     OR strpos(v_def, 'client_po_closed') = 0
     OR strpos(v_def, 'additional_shift_amount_not_allowed') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0235: link_cards_to_client_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean)'::regprocedure);
  IF strpos(v_def, 'card_pricing_approved_locked') = 0
     OR strpos(v_def, 'card_price_unit_from_supplier') = 0
     OR strpos(v_def, 'client_po_closed') = 0
     OR strpos(v_def, 'additional_shift_amount_not_allowed') = 0 THEN
    RAISE EXCEPTION '0235: update_client_po_equipment lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.follow_card_rate_unit_from_supplier_line()'::regprocedure);
  IF strpos(v_def, 'price = NULL') = 0
     OR strpos(v_def, 'additional_shift_amount = NULL') = 0
     OR strpos(v_def, 'pricing_returned') = 0 THEN
    RAISE EXCEPTION '0235: a supplier unit flip does not clear the contract line''s price and amount';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.supplier_po_equipment'::regclass
      AND t.tgname = 'supplier_po_equipment_card_rate_unit'
      AND NOT t.tgisinternal
      AND (t.tgtype::integer & 8) <> 0
  ) THEN
    RAISE EXCEPTION '0235: supplier_po_equipment_card_rate_unit is missing or does not fire on DELETE';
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
