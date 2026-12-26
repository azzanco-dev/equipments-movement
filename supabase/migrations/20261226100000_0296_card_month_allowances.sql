-- ===========================================================================
-- 0296: «اضافة بدل» — a named allowance on a unit's month
-- ===========================================================================
-- Owner 2026-12-26: some client companies pay a monthly allowance, for
-- example 500 riyal «بدل سكن»: the full amount when the unit worked the whole
-- month, never more, less when it worked less (they count by days). He
-- refused a days formula and a figure on the rental contract, then: «ليش
-- مايكون ضمن خيارات الساعة, اضافة بدل, الاسم والقيمة» and «ابنه على
-- اللوكل». So the row menu of a unit on «ساعات التشغيل» gets «اضافة بدل»: a
-- NAME and a VALUE typed as it is, per unit per month. No days, no formula,
-- no cap, nothing on the rental contract.
--
-- The lead's assumptions, stated to him and not objected to: the CLIENT side
-- only; more than one allowance per unit and month (سكن، نقل); added to the
-- client's due of the month as its own figure, never mixed into the basic or
-- the additional due; on the sales invoice as its own named line, inside the
-- VAT like the rest; only who sees client prices sees it and only who types
-- the hours changes it; once the month is on a sales invoice it changes only
-- after the invoice (or the month on it) is deleted; months recorded before
-- stay as they are.
--
-- A. equipment_card_month_allowances: one row per allowance, keyed by the
--    card and the Saudi month like the holds (0225) and the notes without
--    hours (0232), NOT by the month record: an allowance may be typed before
--    the month's hours (the record exists only once hours are saved), and
--    deleting the hours of a month does not delete its allowances. Name
--    trimmed, 1 to 60 characters; amount numeric(12, 2) > 0; created_by /
--    updated_by, created_at / updated_at (update_updated_at). RLS on, read by
--    sales.view or purchasing.view (the read of every month table), no
--    direct write. guard_card_month_in_visits (0252) applies to it as to the
--    holds and notes. A deleted card takes its allowances with it.
-- B. The writers, SECURITY DEFINER, key hours.manage (assert_hours_manage,
--    0254: the key that types the client's hours on the page; reading the
--    client prices there is sales.view, which the page itself needs):
--      add_card_month_allowance(card, month, name, amount) RETURNS uuid
--      update_card_month_allowance(allowance, name, amount)
--      delete_card_month_allowance(allowance)
--    Each locks the card row first (the lock order of every month writer
--    and of the invoice's attach, so an allowance and an invoice of one
--    month never cross). Tokens: hours_manage_required (42501),
--    invalid_month, invalid_card, month_outside_card, month_in_future (add
--    only, the rules of set_card_month_note), allowance_no_client_line (add
--    only: the card has no rental contract line), card_month_invoiced_locked
--    (the month record is invoiced or a sales invoice line holds the card's
--    month: the hours' own token), invalid_allowance_name (blank or over 60),
--    invalid_allowance_amount (NULL, NaN, <= 0, more than two decimals, or
--    10^10 and above), allowance_not_found (P0002). Card events
--    month_allowance_added {month, allowance_id, name, amount},
--    month_allowance_changed {.., old_name, old_amount},
--    month_allowance_removed {month, allowance_id, name, amount}.
--    No status change: an allowance on a ready month leaves it ready (hours
--    typed by sales are ready at once since 0229).
--    card_month_allowance_names(search) (SECURITY INVOKER, the table's RLS):
--    the names used before, most used first, at most 20 — the dialog's
--    suggestions.
-- C. The readers: sales_card_months (latest 0261), sales_card_month_slots
--    (latest 0273) re-created VERBATIM with two trailing columns,
--    client_due_allowance (the sum, NULL when none) and client_allowances
--    (jsonb [{id, name, amount}] in the order added, NULL when none);
--    sales_hours_rows (latest 0252, still SECURITY INVOKER with no SET, so
--    still inlinable, 0247) dropped and created with one trailing column
--    client_due_allowance. In all three client_due_total («the client's due
--    of the month») now includes the allowances: basic + additional +
--    allowance, still NULL while the month has no basic due. So
--    sales_hours_hub's «قيمة» figures, sales_hours_attention, the panel's
--    total and «فاتورة جديدة»'s estimate follow without a change. Every other
--    column, the legacy client_due / margin, card_month_due, the supplier
--    side and the additional-shift rules are untouched.
-- D. Sales invoices: sales_invoice_lines gains amount_allowance
--    numeric(14, 2) NOT NULL DEFAULT 0 (>= 0) and its check becomes amount =
--    amount_basic + amount_additional + amount_allowance (every existing row
--    has 0: no line changes). New table sales_invoice_line_allowances: the
--    FROZEN allowances of a line (name, amount, sort, the source id without
--    a key), created only, deleted with the line or the invoice.
--    sales_invoice_attach_months (0236) freezes them: amount_allowance = the
--    sum read under the card lock, amount includes it, one row per
--    allowance; the event month_invoiced carries the amount with the
--    allowance and 'allowance'. The subtotal is still the sum of the lines
--    (sales_invoice_refresh_totals, 0294, unchanged), VAT once on it, a typed
--    total (0294) still wins and the calculated figures of sales_invoice_list
--    (the sum of the lines) include the allowances; the receivable items
--    (receivable_sync_sales_invoice, 0294) split the subtotal by the lines'
--    amounts as before.
-- E. split_equipment_card (latest 0252): a month that moves to the new card
--    takes its allowances with it, like its hold and note.
-- F. The card events' type check gains the three allowance events.
--
-- No backfill: no allowance exists, every invoice line keeps its figures,
-- no updated_at moves.
--
-- Rollout: apply, then push the screens. The screens live before the apply
-- read the allowances through their own query and the old columns only, so
-- the hours page, the card page and the invoices load as today; the menu
-- item's save fails with a clear message until this is applied.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*), sum(amount) FROM public.sales_invoice_lines;          -- same after
--   SELECT count(*), sum(total), max(updated_at) FROM public.sales_invoices; -- same after
--   SELECT sum(client_due_total) FROM public.sales_card_months;            -- same after (no allowance yet)
-- ===========================================================================

-- ===========================================================================
-- A. The table
-- ===========================================================================
CREATE TABLE public.equipment_card_month_allowances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE CASCADE,
  month date NOT NULL
    CONSTRAINT equipment_card_month_allowances_month_check
      CHECK (month = date_trunc('month', month::timestamp)::date),
  name text NOT NULL
    CONSTRAINT equipment_card_month_allowances_name_check
      CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
  amount numeric(12, 2) NOT NULL
    CONSTRAINT equipment_card_month_allowances_amount_check CHECK (amount > 0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX equipment_card_month_allowances_card_month_idx
  ON public.equipment_card_month_allowances (equipment_card_id, month);
CREATE INDEX equipment_card_month_allowances_month_idx
  ON public.equipment_card_month_allowances (month, equipment_card_id);

COMMENT ON TABLE public.equipment_card_month_allowances IS
  '0296 «اضافة بدل» (owner 2026-12-26): a named allowance the client pays on one card''s Saudi month (for example «بدل سكن» 500), typed as it is — no days, no formula, no cap. Several per card and month. Keyed by card + month like the holds and the notes without hours (it may exist before the month''s hours). Added to the client''s due of the month as client_due_allowance (and inside client_due_total) by sales_card_months, sales_card_month_slots and sales_hours_rows; frozen on a sales invoice line (amount_allowance, sales_invoice_line_allowances). Written only by add_ / update_ / delete_card_month_allowance (hours.manage), refused once the month is on a sales invoice. Read by sales.view or purchasing.view. A deleted card takes its allowances with it.';

ALTER TABLE public.equipment_card_month_allowances ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_equipment_card_month_allowances ON public.equipment_card_month_allowances
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.equipment_card_month_allowances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.equipment_card_month_allowances TO authenticated;

CREATE TRIGGER equipment_card_month_allowances_updated_at
  BEFORE UPDATE ON public.equipment_card_month_allowances
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- A month between two visits of a card of several visits is not one of its
-- months (0252), for an allowance as for a hold or a note.
CREATE TRIGGER equipment_card_month_allowances_in_visits
  BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public.equipment_card_month_allowances
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_in_visits();

-- ===========================================================================
-- F. The card events gain the allowances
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
      'month_allowance_added', 'month_allowance_changed', 'month_allowance_removed'
    )
  );

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON TABLE public.equipment_card_events IS %L',
    obj_description('public.equipment_card_events'::regclass, 'pg_class')
      || ' Since 0296 «البدل» of a month: month_allowance_added {month, allowance_id, name, amount}, month_allowance_changed {month, allowance_id, name, amount, old_name, old_amount}, month_allowance_removed {month, allowance_id, name, amount}.'
  );
END;
$$;

-- ===========================================================================
-- B. The writers
-- ===========================================================================

-- B0. The checks the three writers share (internal).
CREATE FUNCTION public.card_month_allowance_clean(
  p_name text,
  p_amount numeric,
  OUT clean_name text,
  OUT clean_amount numeric
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  clean_name := btrim(p_name);
  IF clean_name IS NULL OR clean_name = '' OR char_length(clean_name) > 60 THEN
    RAISE EXCEPTION 'invalid_allowance_name'
      USING ERRCODE = '22023',
            HINT = 'The allowance name is 1 to 60 characters.';
  END IF;
  IF p_amount IS NULL
     OR p_amount = 'NaN'::numeric
     OR p_amount <= 0
     OR p_amount >= 10000000000
     OR round(p_amount, 2) <> p_amount THEN
    RAISE EXCEPTION 'invalid_allowance_amount'
      USING ERRCODE = '22023',
            HINT = 'The allowance amount is above 0 with two decimals at most.';
  END IF;
  clean_amount := p_amount;
END;
$$;

COMMENT ON FUNCTION public.card_month_allowance_clean(text, numeric) IS
  '0296: internal — the trimmed allowance name (1 to 60: invalid_allowance_name) and the amount (> 0, two decimals at most, below 10^10: invalid_allowance_amount). Not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_allowance_clean(text, numeric) FROM PUBLIC, anon, authenticated;

-- B0b. The month is on a sales invoice (internal; the caller holds the card lock).
CREATE FUNCTION public.card_month_allowance_assert_open(p_card_id uuid, p_month date)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
       SELECT 1 FROM public.equipment_card_months m
       WHERE m.equipment_card_id = p_card_id
         AND m.month = p_month
         AND m.status = 'invoiced'
     )
     OR EXISTS (
       SELECT 1 FROM public.sales_invoice_lines l
       WHERE l.equipment_card_id = p_card_id
         AND l.month = p_month
     ) THEN
    RAISE EXCEPTION 'card_month_invoiced_locked'
      USING ERRCODE = '55000',
            HINT = 'An invoiced month cannot be changed.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.card_month_allowance_assert_open(uuid, date) IS
  '0296: internal — raises card_month_invoiced_locked (55000, the hours'' own token) when the card''s month record is invoiced or a sales invoice line holds the card''s month. Not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_allowance_assert_open(uuid, date) FROM PUBLIC, anon, authenticated;

-- B1. add_card_month_allowance
CREATE FUNCTION public.add_card_month_allowance(
  p_card_id uuid,
  p_month date,
  p_name text,
  p_amount numeric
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
  v_current_month date;
  v_clean record;
  v_id uuid;
BEGIN
  PERFORM public.assert_hours_manage();

  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;

  -- The card, locked first (every month writer takes it before the month).
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- The month lies within the card's visit, never after the current Saudi
  -- month (the rules of set_card_month_note; a month between two visits of
  -- a card of several visits is refused by guard_card_month_in_visits).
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
            HINT = 'An allowance is added up to the current month only.';
  END IF;

  -- The client side only: the card needs a rental contract line.
  IF NOT COALESCE((public.card_month_effective_additional(p_card_id)).has_client_line, false) THEN
    RAISE EXCEPTION 'allowance_no_client_line'
      USING ERRCODE = '55000',
            HINT = 'An allowance needs the unit''s rental contract.';
  END IF;

  PERFORM public.card_month_allowance_assert_open(p_card_id, v_month);

  SELECT * INTO v_clean FROM public.card_month_allowance_clean(p_name, p_amount);

  INSERT INTO public.equipment_card_month_allowances (
    equipment_card_id, month, name, amount, created_by, updated_by
  ) VALUES (
    p_card_id, v_month, v_clean.clean_name, v_clean.clean_amount,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid())
  )
  RETURNING id INTO v_id;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'month_allowance_added',
    jsonb_build_object(
      'month', v_month,
      'allowance_id', v_id,
      'name', v_clean.clean_name,
      'amount', v_clean.clean_amount
    )
  );

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.add_card_month_allowance(uuid, date, text, numeric) IS
  '0296 «اضافة بدل»: adds a named allowance to a card''s Saudi month (any day names the month): hours.manage (hours_manage_required); invalid_month, invalid_card; the month within the card''s visit and not after the current month (month_outside_card, month_in_future); a rental contract line on the card (allowance_no_client_line); the month not on a sales invoice (card_month_invoiced_locked); the name 1 to 60 trimmed (invalid_allowance_name) and the amount > 0 with two decimals (invalid_allowance_amount). Locks the card first. Event month_allowance_added. Returns the allowance id.';

REVOKE ALL ON FUNCTION public.add_card_month_allowance(uuid, date, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_card_month_allowance(uuid, date, text, numeric) TO authenticated;

-- B2. update_card_month_allowance
CREATE FUNCTION public.update_card_month_allowance(
  p_allowance_id uuid,
  p_name text,
  p_amount numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_old public.equipment_card_month_allowances%ROWTYPE;
  v_clean record;
BEGIN
  PERFORM public.assert_hours_manage();

  SELECT a.equipment_card_id INTO v_card_id
  FROM public.equipment_card_month_allowances a
  WHERE a.id = p_allowance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allowance_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The card first, then the allowance (it may be gone or moved meanwhile).
  PERFORM 1 FROM public.equipment_cards c WHERE c.id = v_card_id FOR UPDATE;
  SELECT * INTO v_old
  FROM public.equipment_card_month_allowances a
  WHERE a.id = p_allowance_id
    AND a.equipment_card_id = v_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allowance_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.card_month_allowance_assert_open(v_old.equipment_card_id, v_old.month);

  SELECT * INTO v_clean FROM public.card_month_allowance_clean(p_name, p_amount);

  IF v_clean.clean_name = v_old.name AND v_clean.clean_amount = v_old.amount THEN
    RETURN;
  END IF;

  UPDATE public.equipment_card_month_allowances a
  SET name = v_clean.clean_name,
      amount = v_clean.clean_amount,
      updated_by = (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid())
  WHERE a.id = p_allowance_id;

  PERFORM public.record_equipment_card_event(
    v_old.equipment_card_id,
    'month_allowance_changed',
    jsonb_build_object(
      'month', v_old.month,
      'allowance_id', p_allowance_id,
      'name', v_clean.clean_name,
      'amount', v_clean.clean_amount,
      'old_name', v_old.name,
      'old_amount', v_old.amount
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_card_month_allowance(uuid, text, numeric) IS
  '0296: changes an allowance''s name and amount: hours.manage; allowance_not_found (P0002); the month not on a sales invoice (card_month_invoiced_locked); invalid_allowance_name / invalid_allowance_amount. Locks the card, then the allowance. Nothing happens when both are unchanged; else event month_allowance_changed (with old_name / old_amount).';

REVOKE ALL ON FUNCTION public.update_card_month_allowance(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_card_month_allowance(uuid, text, numeric) TO authenticated;

-- B3. delete_card_month_allowance
CREATE FUNCTION public.delete_card_month_allowance(p_allowance_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_old public.equipment_card_month_allowances%ROWTYPE;
BEGIN
  PERFORM public.assert_hours_manage();

  SELECT a.equipment_card_id INTO v_card_id
  FROM public.equipment_card_month_allowances a
  WHERE a.id = p_allowance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allowance_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.equipment_cards c WHERE c.id = v_card_id FOR UPDATE;
  SELECT * INTO v_old
  FROM public.equipment_card_month_allowances a
  WHERE a.id = p_allowance_id
    AND a.equipment_card_id = v_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'allowance_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.card_month_allowance_assert_open(v_old.equipment_card_id, v_old.month);

  DELETE FROM public.equipment_card_month_allowances a WHERE a.id = p_allowance_id;

  PERFORM public.record_equipment_card_event(
    v_old.equipment_card_id,
    'month_allowance_removed',
    jsonb_build_object(
      'month', v_old.month,
      'allowance_id', p_allowance_id,
      'name', v_old.name,
      'amount', v_old.amount
    )
  );
END;
$$;

COMMENT ON FUNCTION public.delete_card_month_allowance(uuid) IS
  '0296: deletes an allowance: hours.manage; allowance_not_found (P0002); the month not on a sales invoice (card_month_invoiced_locked). Locks the card, then the allowance. Event month_allowance_removed.';

REVOKE ALL ON FUNCTION public.delete_card_month_allowance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_card_month_allowance(uuid) TO authenticated;

-- B4. The names used before (the dialog's suggestions).
CREATE FUNCTION public.card_month_allowance_names(p_search text DEFAULT NULL)
RETURNS TABLE (name text, uses integer)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT a.name, count(*)::integer AS uses
  FROM public.equipment_card_month_allowances a
  WHERE NULLIF(btrim(p_search), '') IS NULL
     OR a.name ILIKE '%' || replace(replace(replace(btrim(p_search), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  GROUP BY a.name
  ORDER BY count(*) DESC, a.name
  LIMIT 20
$$;

COMMENT ON FUNCTION public.card_month_allowance_names(text) IS
  '0296: the allowance names typed before, optionally containing the search (case ignored, LIKE wildcards escaped), most used first, at most 20 — the suggestions of «اسم البدل». SECURITY INVOKER: the table''s RLS (sales.view or purchasing.view) applies.';

REVOKE ALL ON FUNCTION public.card_month_allowance_names(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.card_month_allowance_names(text) TO authenticated;

-- ===========================================================================
-- D. Sales invoices freeze the allowances
-- ===========================================================================
ALTER TABLE public.sales_invoice_lines
  ADD COLUMN amount_allowance numeric(14, 2) NOT NULL DEFAULT 0
    CONSTRAINT sales_invoice_lines_amount_allowance_check CHECK (amount_allowance >= 0);

ALTER TABLE public.sales_invoice_lines
  DROP CONSTRAINT sales_invoice_lines_amount_check;
ALTER TABLE public.sales_invoice_lines
  ADD CONSTRAINT sales_invoice_lines_amount_check
    CHECK (amount = amount_basic + amount_additional + amount_allowance);

COMMENT ON COLUMN public.sales_invoice_lines.amount_allowance IS
  '0296: the sum of the month''s allowances frozen with the line (its rows are sales_invoice_line_allowances); 0 for every line added before 0296 or without one. amount = amount_basic + amount_additional + amount_allowance.';

CREATE TABLE public.sales_invoice_line_allowances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_line_id uuid NOT NULL REFERENCES public.sales_invoice_lines(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  -- The allowance it was frozen from (no key: the allowance may change once
  -- the month leaves the invoice).
  allowance_id uuid,
  name text NOT NULL
    CONSTRAINT sales_invoice_line_allowances_name_check
      CHECK (char_length(name) BETWEEN 1 AND 60),
  amount numeric(12, 2) NOT NULL
    CONSTRAINT sales_invoice_line_allowances_amount_check CHECK (amount > 0),
  sort integer NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX sales_invoice_line_allowances_line_idx
  ON public.sales_invoice_line_allowances (invoice_line_id, sort);
CREATE INDEX sales_invoice_line_allowances_invoice_idx
  ON public.sales_invoice_line_allowances (invoice_id);

COMMENT ON TABLE public.sales_invoice_line_allowances IS
  '0296: the allowances («البدل») of a sales invoice line, FROZEN when the month was put on the invoice (sales_invoice_attach_months): name, amount, their order and the source allowance id. Their sum is the line''s amount_allowance. Created only; deleted with the line (a month taken off the invoice) or the invoice. Read by sales.view or purchasing.view.';

ALTER TABLE public.sales_invoice_line_allowances ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_sales_invoice_line_allowances ON public.sales_invoice_line_allowances
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.sales_invoice_line_allowances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sales_invoice_line_allowances TO authenticated;

-- D1. sales_invoice_attach_months: 0236 verbatim but for the allowances.
CREATE OR REPLACE FUNCTION public.sales_invoice_attach_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.sales_invoices%ROWTYPE;
  v_month public.equipment_card_months%ROWTYPE;
  v_card public.equipment_cards%ROWTYPE;
  v_row record;
  v_found integer;
  v_line_id uuid;
  v_allowance numeric(14, 2);
  v_count integer := 0;
BEGIN
  SELECT * INTO v_invoice FROM public.sales_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of distinct month record ids is required.';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The cards first (in id order, as the hours writers lock a card before
  -- its month), then the month records.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  FOR v_month IN
    SELECT m.*
    FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.equipment_card_id, m.month
    FOR UPDATE
  LOOP
    SELECT * INTO v_card FROM public.equipment_cards c WHERE c.id = v_month.equipment_card_id;
    IF v_card.company_id IS DISTINCT FROM v_invoice.company_id THEN
      RAISE EXCEPTION 'sales_invoice_company_mismatch'
        USING ERRCODE = '55000',
              HINT = 'Every unit of an invoice belongs to the invoice''s company.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.sales_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_already_invoiced'
        USING ERRCODE = '55000',
              HINT = 'This month is already on an invoice.';
    END IF;
    IF v_month.status <> 'ready' THEN
      RAISE EXCEPTION 'card_month_not_ready'
        USING ERRCODE = '55000',
              HINT = 'Only a month ready for invoicing can be invoiced.';
    END IF;

    -- A held ready month put on an invoice loses its hold (sales.approve).
    IF EXISTS (
      SELECT 1 FROM public.equipment_card_month_holds h
      WHERE h.equipment_card_id = v_month.equipment_card_id AND h.month = v_month.month
    ) THEN
      PERFORM public.release_card_month_hold(v_month.equipment_card_id, v_month.month);
    END IF;

    -- The figures and the amounts as the hours page shows them now.
    SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
    IF v_row.client_due_basic IS NULL THEN
      RAISE EXCEPTION 'card_month_unpriced'
        USING ERRCODE = '55000',
              HINT = 'The unit has no client rent for this month.';
    END IF;
    IF v_row.additional_pct_missing THEN
      RAISE EXCEPTION 'additional_shift_pct_missing'
        USING ERRCODE = '55000',
              HINT = 'The additional work of this month has no rent of the additional shift.';
    END IF;

    -- 0296: the month's allowances, read under the card's lock (their
    -- writers lock the card first), frozen with the line.
    SELECT COALESCE(sum(a.amount), 0) INTO v_allowance
    FROM public.equipment_card_month_allowances a
    WHERE a.equipment_card_id = v_month.equipment_card_id
      AND a.month = v_month.month;

    INSERT INTO public.sales_invoice_lines (
      invoice_id, card_month_id, equipment_card_id, month,
      equipment_id, equipment_code, company_id, project_id, client_po_id,
      rate_unit, price, price_source, standard_hours,
      hours, days, additional_hours, additional_days,
      additional_mode, additional_pct, additional_amount,
      amount_basic, amount_additional, amount_allowance, amount, created_by
    )
    VALUES (
      p_invoice_id, v_month.id, v_month.equipment_card_id, v_month.month,
      v_row.equipment_id, v_row.equipment_code, v_row.company_id, v_row.project_id, v_row.client_po_id,
      v_row.effective_client_price_unit, v_row.effective_client_price, v_row.client_price_source,
      v_row.effective_standard_hours,
      v_month.hours, v_month.days, v_month.additional_hours, v_month.additional_days,
      v_row.client_additional_mode, v_row.client_additional_pct, v_row.client_additional_amount,
      v_row.client_due_basic, COALESCE(v_row.client_due_additional, 0), v_allowance,
      v_row.client_due_basic + COALESCE(v_row.client_due_additional, 0) + v_allowance,
      auth.uid()
    )
    RETURNING id INTO v_line_id;

    -- 0296: each allowance becomes its own frozen line, with its name.
    INSERT INTO public.sales_invoice_line_allowances (
      invoice_line_id, invoice_id, allowance_id, name, amount, sort, created_by
    )
    SELECT
      v_line_id, p_invoice_id, a.id, a.name, a.amount,
      row_number() OVER (ORDER BY a.created_at, a.id)::integer,
      auth.uid()
    FROM public.equipment_card_month_allowances a
    WHERE a.equipment_card_id = v_month.equipment_card_id
      AND a.month = v_month.month;

    UPDATE public.equipment_card_months m
    SET status = 'invoiced'
    WHERE m.id = v_month.id;

    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_invoiced',
      jsonb_build_object(
        'month', v_month.month,
        'invoice_id', p_invoice_id,
        'invoice_number', v_invoice.invoice_number,
        'amount', v_row.client_due_basic + COALESCE(v_row.client_due_additional, 0) + v_allowance,
        'allowance', v_allowance
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON FUNCTION public.sales_invoice_attach_months(uuid, uuid[]) IS %L',
    obj_description('public.sales_invoice_attach_months(uuid, uuid[])'::regprocedure, 'pg_proc')
      || ' 0296: the month''s allowances (equipment_card_month_allowances), read under the card lock, are frozen with the line: amount_allowance = their sum, amount includes it, one sales_invoice_line_allowances row each (name, amount, order); month_invoiced carries the amount with the allowance and ''allowance''.'
  );
END;
$$;

-- ===========================================================================
-- C. The readers
-- ===========================================================================

-- C1. sales_card_months: 0261 verbatim but for client_due_total and two
-- trailing columns.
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
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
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
  -- 0296: the total includes «البدل» (the month's allowances).
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0) + COALESCE(al.total, 0)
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
  ma.amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount,
  -- 0261: «ايجار الشهر للاضافي» at the END — the PO line's additional
  -- amount (the supplier invoice line's frozen one once on one), the stored
  -- month additional price (NULL when none), whether the dues use it, the
  -- additional due at the PO line's amount and the discount (that due minus
  -- supplier_due_additional: 0 without a month additional price).
  CASE
    WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_additional_amount, sc.supplier_additional_shift_amount)
    ELSE sc.supplier_additional_shift_amount
  END AS supplier_po_additional_amount,
  cmp.additional_price AS supplier_month_additional_price,
  ma.applied AS supplier_month_additional_applied,
  nd.supplier_due_additional_at_po_price,
  CASE
    WHEN nd.supplier_due_additional IS NULL OR nd.supplier_due_additional_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_additional_at_po_price - nd.supplier_due_additional
  END AS supplier_month_additional_discount,
  -- 0296: «البدل» at the END — the sum of the month's allowances (NULL when
  -- none) and the list [{id, name, amount}] in the order they were added.
  al.total AS client_due_allowance,
  al.items AS client_allowances
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
-- 0261: «ايجار الشهر للاضافي» — the supplier additional amount the month
-- uses (ma.amount): the frozen month additional price of its supplier
-- invoice line once on one; else purchasing's month additional price while
-- it is in the current PO line's unit and strictly below that line's current
-- additional amount (and the unit is not owned); else the line's amount.
-- ma.applied says whether a month additional price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE
      WHEN a.applied THEN COALESCE(sil.month_additional_price, cmp.additional_price)
      ELSE sc.supplier_additional_shift_amount
    END AS amount
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_additional_price IS NOT NULL
        ELSE cmp.additional_price IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.additional_price < sc.supplier_additional_shift_amount
      END,
      false
    ) AS applied
  ) a
) ma
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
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
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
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
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        ma.amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price,
    -- 0261: the additional due at the PO line's amount whatever the month
    -- additional price (the line's frozen one once on a supplier invoice;
    -- amount_additional for a line added before 0261).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_additional_at_po_price, sil.amount_additional)
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional_at_po_price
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
) u ON true
-- 0296: the month's allowances («اضافة بدل»).
CROSS JOIN LATERAL (
  SELECT
    sum(a.amount) AS total,
    jsonb_agg(
      jsonb_build_object('id', a.id, 'name', a.name, 'amount', a.amount)
      ORDER BY a.created_at, a.id
    ) AS items
  FROM public.equipment_card_month_allowances a
  WHERE a.equipment_card_id = m.equipment_card_id
    AND a.month = m.month
) al;

-- C2. sales_card_month_slots: 0273 verbatim but for client_due_total and two
-- trailing columns.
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
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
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
  -- 0296: the total includes «البدل» (the month's allowances).
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0) + COALESCE(al.total, 0)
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
  ma.amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount,
  -- 0261: «ايجار الشهر للاضافي» at the END — the PO line's additional
  -- amount (the supplier invoice line's frozen one once on one), the stored
  -- month additional price (NULL when none), whether the dues use it, the
  -- additional due at the PO line's amount and the discount (that due minus
  -- supplier_due_additional: 0 without a month additional price).
  CASE
    WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_additional_amount, sc.supplier_additional_shift_amount)
    ELSE sc.supplier_additional_shift_amount
  END AS supplier_po_additional_amount,
  cmp.additional_price AS supplier_month_additional_price,
  ma.applied AS supplier_month_additional_applied,
  nd.supplier_due_additional_at_po_price,
  CASE
    WHEN nd.supplier_due_additional IS NULL OR nd.supplier_due_additional_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_additional_at_po_price - nd.supplier_due_additional
  END AS supplier_month_additional_discount,
  -- 0273: the sort of the hours page («فرز» of the units, owner 2026-12-22).
  -- «الانشاء»: when the card (the unit's row on the page) was created.
  sc.created_at AS card_created_at,
  -- «اخر تعديل»: the last change of the month's hours record, else of the
  -- month's note without hours, else of the card itself.
  COALESCE(m.updated_at, pn.updated_at, sc.updated_at) AS hours_updated_at,
  -- The natural keys of the two codes (EX-2 before EX-10, as the foremen's
  -- page sorts them in 0262): the text before the first digit (case
  -- ignored), then the first run of digits as a number; NULL when blank.
  lower(substring(NULLIF(btrim(sc.equipment_code), '') FROM '^[^0-9]*')) AS equipment_code_sort_prefix,
  substring(NULLIF(btrim(sc.equipment_code), '') FROM '[0-9]+')::numeric AS equipment_code_sort_number,
  lower(substring(NULLIF(btrim(sc.contractor_equipment_code), '') FROM '^[^0-9]*')) AS contractor_code_sort_prefix,
  substring(NULLIF(btrim(sc.contractor_equipment_code), '') FROM '[0-9]+')::numeric AS contractor_code_sort_number,
  -- 0296: «البدل» at the END — the sum of the month's allowances (NULL when
  -- none) and the list [{id, name, amount}] in the order they were added.
  al.total AS client_due_allowance,
  al.items AS client_allowances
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
  WHERE sc.visits_count <= 1
  UNION
  -- 0252: a card of SEVERAL visits — the distinct union of each visit's
  -- months, from the month of its entry to the smaller of the month of its
  -- exit and the current month (a month between two visits is not one).
  SELECT s2::date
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
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s2
  WHERE sc.visits_count > 1
    AND cv.equipment_card_id = sc.card_id
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
-- 0261: «ايجار الشهر للاضافي» — the supplier additional amount the month
-- uses (ma.amount): the frozen month additional price of its supplier
-- invoice line once on one; else purchasing's month additional price while
-- it is in the current PO line's unit and strictly below that line's current
-- additional amount (and the unit is not owned); else the line's amount.
-- ma.applied says whether a month additional price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE
      WHEN a.applied THEN COALESCE(sil.month_additional_price, cmp.additional_price)
      ELSE sc.supplier_additional_shift_amount
    END AS amount
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_additional_price IS NOT NULL
        ELSE cmp.additional_price IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.additional_price < sc.supplier_additional_shift_amount
      END,
      false
    ) AS applied
  ) a
) ma
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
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
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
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
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        ma.amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price,
    -- 0261: the additional due at the PO line's amount whatever the month
    -- additional price (the line's frozen one once on a supplier invoice;
    -- amount_additional for a line added before 0261).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_additional_at_po_price, sil.amount_additional)
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional_at_po_price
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
) u ON true
-- 0296: the month's allowances («اضافة بدل»).
CROSS JOIN LATERAL (
  SELECT
    sum(a.amount) AS total,
    jsonb_agg(
      jsonb_build_object('id', a.id, 'name', a.name, 'amount', a.amount)
      ORDER BY a.created_at, a.id
    ) AS items
  FROM public.equipment_card_month_allowances a
  WHERE a.equipment_card_id = sc.card_id
    AND a.month = g.month
) al;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON VIEW public.sales_card_months IS %L',
    obj_description('public.sales_card_months'::regclass, 'pg_class')
      || ' Since 0296 «البدل» (equipment_card_month_allowances): client_due_total = client_due_basic + client_due_additional + the month''s allowances (still NULL without a basic due), and two trailing columns client_due_allowance (their sum, NULL when none) and client_allowances (jsonb [{id, name, amount}] in the order added, NULL when none).'
  );
  EXECUTE format(
    'COMMENT ON VIEW public.sales_card_month_slots IS %L',
    obj_description('public.sales_card_month_slots'::regclass, 'pg_class')
      || ' Since 0296 «البدل»: client_due_total includes the month''s allowances (still NULL without a basic due), and two trailing columns client_due_allowance and client_allowances, as in sales_card_months; a month without hours shows its allowances too.'
  );
END;
$$;

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;
REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- C3. sales_hours_rows: 0252 verbatim but for client_due_total and one
-- trailing column (a new return column: dropped and created; its two callers
-- read it by column name).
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
  client_additional_amount numeric,
  client_due_allowance numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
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
    -- 0296: the total includes «البدل».
    CASE
      WHEN nd.client_due_basic IS NULL THEN NULL
      ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0) + COALESCE(al.total, 0)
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
    sc.client_additional_shift_amount,
    -- 0296: «البدل» at the END (NULL when none).
    al.total
  FROM mo
  JOIN public.sales_equipment_cards sc
    ON date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
   AND LEAST(
         date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
         date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
       )::date >= mo.month
   -- 0252: a card of several visits touches the month only through one of
   -- its visits (a month between two visits is not one of its months).
   AND (
     sc.visits_count <= 1
     OR EXISTS (
       SELECT 1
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
       WHERE cv.equipment_card_id = sc.card_id
         AND date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
         AND LEAST(
               date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
               date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
             )::date >= mo.month
     )
   )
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
  -- 0296: the month's allowances («اضافة بدل»).
  CROSS JOIN LATERAL (
    SELECT
      sum(a.amount) AS total,
      jsonb_agg(
        jsonb_build_object('id', a.id, 'name', a.name, 'amount', a.amount)
        ORDER BY a.created_at, a.id
      ) AS items
    FROM public.equipment_card_month_allowances a
    WHERE a.equipment_card_id = sc.card_id
      AND a.month = mo.month
  ) al
  WHERE mo.month IS NOT NULL
$$;

COMMENT ON FUNCTION public.sales_hours_rows(date) IS
  '0225/0227/0235/0252/0296: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual, owned and, since 0227, contractor_equipment_code («ترقيم الشركة» of the card''s entry); since 0235 the additional due and additional_pct_missing by the rental contract''s way (the percentage in mode pct, the contract''s fixed amount in mode amount) and two trailing columns client_additional_mode and client_additional_amount. The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention. 0247: no SET search_path (inlinable). 0252: a card of several visits (an Al-Azani card) touches a month only when one of its visits does; a card of one visit as before. 0296: client_due_total includes the month''s allowances («البدل», still NULL without a basic due) and one trailing column client_due_allowance (their sum, NULL when none).';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- ===========================================================================
-- E. «فصل في كرت جديد» moves the allowances of a month that moves
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.split_equipment_card(
  p_card_id uuid,
  p_entry_log_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_first_id uuid;
  v_moved uuid[];
  v_kept uuid[];
  v_months date[];
  v_invoiced text;
  v_new_id uuid;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_card_id IS NULL OR p_entry_log_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- The card row first, then the unit's key.
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;
  IF NOT public.equipment_card_is_alazani(p_card_id) THEN
    RAISE EXCEPTION 'card_split_not_alazani'
      USING ERRCODE = '55000',
            HINT = 'Only the card of an Al-Azani unit holds several visits.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_card.equipment_id::text, 0));

  SELECT l.* INTO v_entry
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id
    AND v.entry_log_id = p_entry_log_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_split_visit_not_on_card'
      USING ERRCODE = '55000',
            HINT = 'The visit is not on this card.';
  END IF;

  SELECT l.id INTO v_first_id
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id
  ORDER BY l.recorded_at, l.id
  LIMIT 1;
  IF v_first_id = p_entry_log_id OR v_card.entry_log_id = p_entry_log_id THEN
    RAISE EXCEPTION 'card_split_first_visit'
      USING ERRCODE = '55000',
            HINT = 'The first visit of a card stays on it.';
  END IF;

  -- This visit and every later one move; the earlier ones stay.
  SELECT
    COALESCE(array_agg(l.id ORDER BY l.recorded_at, l.id)
      FILTER (WHERE (l.recorded_at, l.id) >= (v_entry.recorded_at, v_entry.id)), ARRAY[]::uuid[]),
    COALESCE(array_agg(l.id ORDER BY l.recorded_at, l.id)
      FILTER (WHERE (l.recorded_at, l.id) < (v_entry.recorded_at, v_entry.id)), ARRAY[]::uuid[])
  INTO v_moved, v_kept
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id;

  -- A month moves when it is a month of a moved visit and of no visit that
  -- stays («الشهر المشترك يبقى على الكرت القديم»).
  SELECT COALESCE(array_agg(x.month ORDER BY x.month), ARRAY[]::date[])
  INTO v_months
  FROM (
    SELECT s.month FROM public.site_visits_months(v_moved) AS s(month)
    EXCEPT
    SELECT k.month FROM public.site_visits_months(v_kept) AS k(month)
  ) x;

  -- The month records that move, locked (the card first, then its months).
  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.equipment_card_id = p_card_id
    AND m.month = ANY (v_months)
  ORDER BY m.id
  FOR UPDATE;

  -- An invoiced month does not move (sales or supplier invoice).
  SELECT string_agg(DISTINCT to_char(x.month, 'YYYY-MM'), ', ' ORDER BY to_char(x.month, 'YYYY-MM'))
  INTO v_invoiced
  FROM (
    SELECT m.month
    FROM public.equipment_card_months m
    WHERE m.equipment_card_id = p_card_id
      AND m.month = ANY (v_months)
      AND (
        m.status = 'invoiced'
        OR EXISTS (SELECT 1 FROM public.sales_invoice_lines il WHERE il.card_month_id = m.id)
        OR EXISTS (SELECT 1 FROM public.supplier_invoice_lines sl WHERE sl.card_month_id = m.id)
      )
    UNION
    SELECT il.month
    FROM public.sales_invoice_lines il
    WHERE il.equipment_card_id = p_card_id
      AND il.month = ANY (v_months)
    UNION
    SELECT sl.month
    FROM public.supplier_invoice_lines sl
    WHERE sl.equipment_card_id = p_card_id
      AND sl.month = ANY (v_months)
  ) x;
  IF v_invoiced IS NOT NULL THEN
    RAISE EXCEPTION 'card_split_month_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_invoiced,
            HINT = 'A month of the visits to split is invoiced; it cannot move to a new card.';
  END IF;

  -- The new card: same unit, company and project, the moved first visit,
  -- the table's defaults (draft pricing, rate_unit month, 260 hours).
  INSERT INTO public.equipment_cards (
    equipment_id, company_id, project_id, created_by, entry_log_id
  ) VALUES (
    v_card.equipment_id, v_card.company_id, v_card.project_id,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()), p_entry_log_id
  )
  RETURNING id INTO v_new_id;

  -- The visits first (the month trigger reads them), then the months.
  UPDATE public.equipment_card_visits v
  SET equipment_card_id = v_new_id
  WHERE v.equipment_card_id = p_card_id
    AND v.entry_log_id = ANY (v_moved);

  UPDATE public.equipment_card_months m
  SET equipment_card_id = v_new_id
  WHERE m.equipment_card_id = p_card_id
    AND m.month = ANY (v_months);

  UPDATE public.equipment_card_month_holds h
  SET equipment_card_id = v_new_id
  WHERE h.equipment_card_id = p_card_id
    AND h.month = ANY (v_months);

  UPDATE public.equipment_card_month_notes n
  SET equipment_card_id = v_new_id
  WHERE n.equipment_card_id = p_card_id
    AND n.month = ANY (v_months);

  -- 0296: the month's allowances move with it.
  UPDATE public.equipment_card_month_allowances a
  SET equipment_card_id = v_new_id
  WHERE a.equipment_card_id = p_card_id
    AND a.month = ANY (v_months);

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'card_split',
    jsonb_build_object('new_card_id', v_new_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb(v_months))
  );
  PERFORM public.record_equipment_card_event(
    v_new_id,
    'card_split',
    jsonb_build_object('from_card_id', p_card_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb(v_months))
  );

  RETURN v_new_id;
END;
$$;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON FUNCTION public.split_equipment_card(uuid, uuid) IS %L',
    obj_description('public.split_equipment_card(uuid, uuid)'::regprocedure, 'pg_proc')
      || ' 0296: a month that moves takes its allowances (equipment_card_month_allowances) with it.'
  );
END;
$$;

-- ===========================================================================
-- G. Self-checks
-- ===========================================================================
DO $$
DECLARE
  v_cols text[];
  v_name text;
  v_def text;
BEGIN
  -- G1. The tables: RLS on, read only for clients, no row yet.
  FOREACH v_name IN ARRAY ARRAY['equipment_card_month_allowances', 'sales_invoice_line_allowances'] LOOP
    IF NOT (SELECT k.relrowsecurity FROM pg_class k WHERE k.oid = ('public.' || v_name)::regclass) THEN
      RAISE EXCEPTION '0296: % has no RLS', v_name;
    END IF;
    IF has_table_privilege('authenticated', 'public.' || v_name, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || v_name, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || v_name, 'DELETE')
       OR has_table_privilege('anon', 'public.' || v_name, 'SELECT') THEN
      RAISE EXCEPTION '0296: % is writable by a client or readable by anon', v_name;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.equipment_card_month_allowances)
     OR EXISTS (SELECT 1 FROM public.sales_invoice_line_allowances)
     OR EXISTS (SELECT 1 FROM public.sales_invoice_lines l WHERE l.amount_allowance <> 0) THEN
    RAISE EXCEPTION '0296: an allowance exists already';
  END IF;

  -- G2. The writers: definer, a fixed search_path, no anon, the key.
  FOREACH v_name IN ARRAY ARRAY[
    'public.add_card_month_allowance(uuid, date, text, numeric)',
    'public.update_card_month_allowance(uuid, text, numeric)',
    'public.delete_card_month_allowance(uuid)'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = v_name::regprocedure
        AND p.prosecdef
        AND p.proconfig IS NOT NULL
        AND 'search_path=public, pg_temp' = ANY (p.proconfig)
    ) THEN
      RAISE EXCEPTION '0296: % is not SECURITY DEFINER with its search_path', v_name;
    END IF;
    IF has_function_privilege('anon', v_name, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION '0296: the grants of % are wrong', v_name;
    END IF;
    v_def := pg_get_functiondef(v_name::regprocedure);
    IF strpos(v_def, 'assert_hours_manage') = 0
       OR strpos(v_def, 'card_month_allowance_assert_open') = 0 THEN
      RAISE EXCEPTION '0296: % lost a rule', v_name;
    END IF;
  END LOOP;
  IF has_function_privilege('authenticated', 'public.card_month_allowance_clean(text, numeric)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.card_month_allowance_assert_open(uuid, date)', 'EXECUTE') THEN
    RAISE EXCEPTION '0296: an internal function is callable by clients';
  END IF;

  -- G3. The readers end with the new columns and stay security_invoker.
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC) INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_months';
  IF v_cols[1:3] IS DISTINCT FROM ARRAY[
    'client_allowances', 'client_due_allowance', 'supplier_month_additional_discount'
  ] THEN
    RAISE EXCEPTION '0296: sales_card_months does not end with the new columns (%)', v_cols[1:3];
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC) INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_month_slots';
  IF v_cols[1:3] IS DISTINCT FROM ARRAY[
    'client_allowances', 'client_due_allowance', 'contractor_code_sort_number'
  ] THEN
    RAISE EXCEPTION '0296: sales_card_month_slots does not end with the new columns (%)', v_cols[1:3];
  END IF;
  FOREACH v_name IN ARRAY ARRAY['sales_card_months', 'sales_card_month_slots'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class k
      WHERE k.oid = ('public.' || v_name)::regclass
        AND 'security_invoker=true' = ANY (k.reloptions)
    ) THEN
      RAISE EXCEPTION '0296: % is not security_invoker', v_name;
    END IF;
  END LOOP;
  SELECT p.proargnames INTO v_cols
  FROM pg_proc p
  WHERE p.oid = 'public.sales_hours_rows(date)'::regprocedure;
  IF v_cols[array_length(v_cols, 1) - 1:array_length(v_cols, 1)] IS DISTINCT FROM ARRAY[
    'client_additional_amount', 'client_due_allowance'
  ] THEN
    RAISE EXCEPTION '0296: sales_hours_rows does not end with client_due_allowance';
  END IF;
  -- sales_hours_rows stays inlinable (0247): invoker and no SET.
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = 'public.sales_hours_rows(date)'::regprocedure
      AND (p.prosecdef OR p.proconfig IS NOT NULL)
  ) THEN
    RAISE EXCEPTION '0296: sales_hours_rows must stay SECURITY INVOKER without SET';
  END IF;
  IF has_function_privilege('anon', 'public.sales_hours_rows(date)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.sales_hours_rows(date)', 'EXECUTE') THEN
    RAISE EXCEPTION '0296: the grants of sales_hours_rows are wrong';
  END IF;
  -- Its two callers still run on it.
  PERFORM 1 FROM public.sales_hours_hub('2026-11-01'::date) LIMIT 0;
  PERFORM 1 FROM public.sales_hours_attention('2026-11-01'::date) LIMIT 0;

  -- G4. The invoice and the split know the allowances.
  v_def := pg_get_functiondef('public.sales_invoice_attach_months(uuid, uuid[])'::regprocedure);
  IF strpos(v_def, 'amount_allowance') = 0
     OR strpos(v_def, 'sales_invoice_line_allowances') = 0
     OR strpos(v_def, 'card_month_not_ready') = 0
     OR strpos(v_def, 'card_month_unpriced') = 0 THEN
    RAISE EXCEPTION '0296: sales_invoice_attach_months lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.split_equipment_card(uuid, uuid)'::regprocedure);
  IF strpos(v_def, 'equipment_card_month_allowances') = 0
     OR strpos(v_def, 'card_split_month_invoiced') = 0 THEN
    RAISE EXCEPTION '0296: split_equipment_card lost a rule';
  END IF;
  -- The totals are 0294's (a typed total still wins).
  v_def := pg_get_functiondef('public.sales_invoice_refresh_totals(uuid)'::regprocedure);
  IF strpos(v_def, 'typed_total') = 0 THEN
    RAISE EXCEPTION '0296: sales_invoice_refresh_totals is not 0294''s';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
