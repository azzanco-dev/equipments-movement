-- 0284: a client payment can be EDITED and DELETED (2026-12-23, owner «حذف
-- سداد وتعديل سداد», after he was told a payment was only voided with a
-- reason). This reverses 0276's «never deleted» for payments.
--
-- * update_receivable_payment(id, amount, paid_on, method, reference, note,
--   allocations): a POSTED payment only (receivable_payment_not_found;
--   payment_already_voided). Everything «تسجيل سداد» sets may change — the
--   day, the amount, the method, the reference, the note and the spread
--   over the items, the unlisted-balance part («من الرصيد») included; the
--   client and the project stay the payment's own (allocation_item_mismatch
--   for an item of another line). The same checks and tokens as
--   record_receivable_payment; the payment's OWN shares count back as
--   available while a share is checked against its item's remaining
--   (allocation_exceeds_remaining, DETAIL 'item=<id>' names the item at
--   fault). All or nothing. A save that changes nothing (the same amount,
--   day, method, reference, note and the same shares item by item) writes
--   nothing and returns false; otherwise the payment is updated, its shares
--   replaced, ONE event payment_updated keeps the values before and after,
--   and it returns true. The transfer file stays as it is: the screen
--   replaces or clears it after, through 0276's set_receivable_payment_file,
--   as «تسجيل سداد» attaches it.
-- * delete_receivable_payment(id): removes a payment, posted or voided, and
--   its shares for good; the items it covered get their remaining back.
--   ONE event payment_deleted stays in the append-only log (no foreign key
--   on receivable_events.payment_id) with the actor, the client + project
--   and what the payment was. Returns the transfer file's path (or NULL),
--   which no row stores any more, so the screen removes the object
--   (can_delete_receivable_object allows it to receivables.payments).
-- * receivable_events_type_check gains payment_updated and payment_deleted.
--
-- Key: receivables.payments, the key that records and voids. Locks: the
-- payment row first (as the void and the file writer), then its old and new
-- items in id order (as the recorder), so every path takes them in one order.
--
-- The readers need no change: receivable_payment_list, receivable_
-- allocation_list, receivable_item_paid, receivable_item_list, the board,
-- the statement and the month columns all read the payments through their
-- rows and shares, so a deleted payment simply leaves them; receivable_
-- event_list does not join the payments.

-- ===========================================================================
-- 1. The log's event types
-- ===========================================================================
ALTER TABLE public.receivable_events
  DROP CONSTRAINT receivable_events_type_check;
ALTER TABLE public.receivable_events
  ADD CONSTRAINT receivable_events_type_check CHECK (
    event_type IN (
      'invoice_added', 'invoice_updated', 'invoice_deleted',
      'balance_added', 'balance_updated', 'balance_deleted',
      'payment_recorded', 'payment_voided',
      'payment_updated', 'payment_deleted'
    )
  );

-- ===========================================================================
-- 2. update_receivable_payment
-- ===========================================================================
CREATE FUNCTION public.update_receivable_payment(
  p_payment_id uuid,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_reference text,
  p_note text,
  p_allocations jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_payments%ROWTYPE;
  v_amount numeric(14, 2);
  v_reference text;
  v_note text;
  v_ids uuid[] := '{}';
  v_shares numeric[] := '{}';
  v_item_id uuid;
  v_item public.receivable_items%ROWTYPE;
  v_share numeric(14, 2);
  v_own numeric(14, 2);
  v_sum numeric := 0;
  v_found integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_old_items jsonb;
  v_same_shares boolean;
  v_alloc record;
BEGIN
  PERFORM public.assert_receivables_payments();

  -- The payment first, as the void and the file writer lock it.
  SELECT * INTO v_old FROM public.receivable_payments p WHERE p.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_payment_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'payment_already_voided' USING ERRCODE = '55000';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);
  IF p_paid_on IS NULL OR p_paid_on > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_payment_date' USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('transfer', 'cheque', 'cash') THEN
    RAISE EXCEPTION 'invalid_method' USING ERRCODE = '22023';
  END IF;
  v_reference := NULLIF(btrim(p_reference), '');
  IF v_reference IS NOT NULL AND char_length(v_reference) > 100 THEN
    RAISE EXCEPTION 'invalid_reference' USING ERRCODE = '22023';
  END IF;
  v_note := public.receivable_clean_note(p_note);

  IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array'
     OR jsonb_array_length(p_allocations) = 0 OR jsonb_array_length(p_allocations) > 500 THEN
    RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
  END IF;

  -- The shares, parsed once.
  FOR v_alloc IN SELECT a.value FROM jsonb_array_elements(p_allocations) a LOOP
    IF jsonb_typeof(v_alloc.value) <> 'object' THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_item_id := (v_alloc.value ->> 'item_id')::uuid;
      v_share := round((v_alloc.value ->> 'amount')::numeric, 2);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END;
    IF v_item_id IS NULL OR v_share IS NULL OR v_share <= 0 OR v_item_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_item_id;
    v_shares := v_shares || v_share;
  END LOOP;

  -- The old and the new items, locked in id order (as the recorder).
  PERFORM 1
  FROM public.receivable_items r
  WHERE r.id = ANY (v_ids)
     OR r.id IN (SELECT a.item_id FROM public.receivable_payment_allocations a
                 WHERE a.payment_id = p_payment_id)
  ORDER BY r.id
  FOR UPDATE;

  -- Each new item: of the payment's client + project, the share at most
  -- what remains on it with this payment's own share given back.
  FOR v_item IN
    SELECT * FROM public.receivable_items r
    WHERE r.id = ANY (v_ids)
    ORDER BY r.id
  LOOP
    IF v_item.company_id <> v_old.company_id OR v_item.project_id IS DISTINCT FROM v_old.project_id THEN
      RAISE EXCEPTION 'allocation_item_mismatch'
        USING ERRCODE = '55000',
              DETAIL = 'item=' || v_item.id,
              HINT = 'Every invoice of a payment belongs to its client and project.';
    END IF;
    v_share := v_shares[array_position(v_ids, v_item.id)];
    SELECT COALESCE(sum(a.amount), 0) INTO v_own
    FROM public.receivable_payment_allocations a
    WHERE a.payment_id = p_payment_id AND a.item_id = v_item.id;
    IF v_share > v_item.total - public.receivable_item_paid(v_item.id) + v_own THEN
      RAISE EXCEPTION 'allocation_exceeds_remaining'
        USING ERRCODE = '22023',
              DETAIL = 'item=' || v_item.id,
              HINT = 'A share is above what remains on its invoice.';
    END IF;
    v_sum := v_sum + v_share;
    v_found := v_found + 1;
    v_items := v_items || jsonb_build_object(
      'item_id', v_item.id, 'kind', v_item.kind, 'number', v_item.invoice_number, 'amount', v_share);
  END LOOP;
  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
  END IF;
  IF v_sum <> v_amount THEN
    RAISE EXCEPTION 'allocations_not_equal'
      USING ERRCODE = '22023',
            HINT = 'The shares must add up to the amount received.';
  END IF;

  -- The same shares, item by item?
  SELECT
    (SELECT count(*) FROM public.receivable_payment_allocations a WHERE a.payment_id = p_payment_id)
      = cardinality(v_ids)
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(v_ids, v_shares) AS x(item_id, amount)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.receivable_payment_allocations a
        WHERE a.payment_id = p_payment_id AND a.item_id = x.item_id AND a.amount = x.amount
      )
    )
  INTO v_same_shares;

  IF v_same_shares
     AND v_amount = v_old.amount
     AND p_paid_on = v_old.paid_on
     AND p_method = v_old.method
     AND v_reference IS NOT DISTINCT FROM v_old.reference
     AND v_note IS NOT DISTINCT FROM v_old.note THEN
    RETURN false;
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'item_id', r.id, 'kind', r.kind, 'number', r.invoice_number, 'amount', a.amount)
           ORDER BY r.issue_date, r.id), '[]'::jsonb)
  INTO v_old_items
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p_payment_id;

  UPDATE public.receivable_payments
  SET amount = v_amount,
      paid_on = p_paid_on,
      method = p_method,
      reference = v_reference,
      note = v_note
  WHERE id = p_payment_id;

  DELETE FROM public.receivable_payment_allocations a WHERE a.payment_id = p_payment_id;
  INSERT INTO public.receivable_payment_allocations (payment_id, item_id, amount)
  SELECT p_payment_id, x.item_id, x.amount
  FROM unnest(v_ids, v_shares) AS x(item_id, amount)
  ORDER BY x.item_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'payment_updated', p_payment_id,
          jsonb_build_object('amount', v_amount, 'old_amount', v_old.amount,
                             'paid_on', p_paid_on, 'old_paid_on', v_old.paid_on,
                             'method', p_method, 'old_method', v_old.method,
                             'reference', v_reference, 'old_reference', v_old.reference,
                             'items', v_items, 'old_items', v_old_items),
          auth.uid());

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) IS
  '0284: «تعديل السداد» — a posted client payment (receivable_payment_not_found; payment_already_voided) gets a new amount, day, method, reference, note and spread over items of its own client + project, with the tokens of record_receivable_payment; its own shares count back while a share is checked against its item (allocation_exceeds_remaining / allocation_item_mismatch with DETAIL item=<id>). The payment row is locked, then its old and new items in id order. A save that changes nothing writes nothing and returns false; otherwise one event payment_updated {amount, old_amount, paid_on, old_paid_on, method, old_method, reference, old_reference, items, old_items} and true. The file is left to set_receivable_payment_file. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) TO authenticated;

-- ===========================================================================
-- 3. delete_receivable_payment
-- ===========================================================================
CREATE FUNCTION public.delete_receivable_payment(p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_payments%ROWTYPE;
  v_items jsonb;
BEGIN
  PERFORM public.assert_receivables_payments();

  SELECT * INTO v_old FROM public.receivable_payments p WHERE p.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_payment_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Its items, in id order (as the recorder): their remaining comes back.
  PERFORM 1
  FROM public.receivable_items r
  WHERE r.id IN (SELECT a.item_id FROM public.receivable_payment_allocations a
                 WHERE a.payment_id = p_payment_id)
  ORDER BY r.id
  FOR UPDATE;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'item_id', r.id, 'kind', r.kind, 'number', r.invoice_number, 'amount', a.amount)
           ORDER BY r.issue_date, r.id), '[]'::jsonb)
  INTO v_items
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p_payment_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'payment_deleted', p_payment_id,
          jsonb_build_object('amount', v_old.amount, 'paid_on', v_old.paid_on,
                             'method', v_old.method, 'reference', v_old.reference,
                             'status', v_old.status, 'void_reason', v_old.void_reason,
                             'items', v_items),
          auth.uid());

  DELETE FROM public.receivable_payment_allocations a WHERE a.payment_id = p_payment_id;
  DELETE FROM public.receivable_payments p WHERE p.id = p_payment_id;

  RETURN v_old.file_path;
END;
$$;

COMMENT ON FUNCTION public.delete_receivable_payment(uuid) IS
  '0284: «حذف السداد» — removes a client payment, posted or voided, and its shares for good (receivable_payment_not_found); the items it covered get their remaining back. The payment row is locked, then its items in id order. One event payment_deleted {amount, paid_on, method, reference, status, void_reason, items} stays in the log. Returns the transfer file''s path (or NULL) for the screen to remove. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.delete_receivable_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_receivable_payment(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
