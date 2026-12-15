-- ===========================================================================
-- 0246: «السداد» — the payment state of a supplier invoice (stage 4 of the
-- reworked supplier page, the database part)
-- ===========================================================================
-- Owner, the drawings `499:55979` / `499:56504` / `499:57024` (the invoice
-- page «بانتظار السداد» / «مسدد» / «موقوف عن السداد»), `499:57230` (the
-- payment dialogs) and `498:54956` («المفوتر»), with their notes:
--   - «المفوتر بيكون له حالاتين, مسدد او موقوف عن السداد لسبب», and the
--     waiting state «بانتظار السداد»: «اضفها».
--   - The payment is the WHOLE invoice on one date, no part payment
--     («ايوه»); its amount is the invoice total with VAT.
--   - Every unit of one invoice has the invoice's state («نعم»): the state
--     is recorded on the invoice, not on a unit.
--   - 2026-12-15: «مبدئيا خليه موقوف عن السداد مع ملاحظة» — a hold carries
--     a NOTE, required, and no list of reasons.
--   - The invoice page: «تسجيل السداد» and «ايقاف السداد» while waiting;
--     the date, the amount, who recorded it and «التراجع عن السداد» once
--     paid; the note, who held it, «الغاء الايقاف» and «تعديل الملاحظة»
--     while held. The undo and the release ask a confirmation and the note
--     stays in the invoice's log.
--   - The figures over the page: «بانتظار السداد», «مسدد», «موقوف عن
--     السداد» (amounts before VAT, units and invoices), and the chips of
--     «المفوتر»: الكل، بانتظار السداد، مسدد، موقوف عن السداد.
--
-- WHERE THE PAYMENT LIVES: columns of supplier_invoices, not a table of its
-- own. The state is one value per invoice («نعم»: the units follow the
-- invoice) and only its current value is needed to read a row; the history
-- is the new log below. On the invoice row:
--   - the invoice's own row lock (FOR UPDATE) already serialises every writer
--     of the invoice (0239's add / remove months, delete, update, file), so a
--     payment and a change of the months wait for each other with no new
--     lock order;
--   - CHECK constraints keep the state and its fields consistent;
--   - the readers get it with no extra join, and updated_at with 0239's
--     update_updated_at() trigger already exists: a payment change is a
--     change of the invoice and moves it.
-- A separate table would need its own updated_at, an outer join in every
-- reader and a second lock to stay in step with the invoice.
--
-- A. supplier_invoices gains payment_status ('unpaid' «بانتظار السداد», the
--    default of every row; 'paid' «مسدد»; 'held' «موقوف عن السداد»),
--    paid_on (the payment date typed), paid_at / paid_by (when and who
--    recorded it), hold_note (1 to 500 characters, trimmed), held_at /
--    held_by (when and who held it). Three CHECKs: the status list, the
--    note's shape, and the fields of each state present exactly in that
--    state (paid_by / held_by may be NULL after the profile is deleted).
--    ADD COLUMN with a constant default: no row is rewritten or updated,
--    updated_at stays.
-- B. supplier_invoice_events: the invoice's append-only log (created_at
--    only, as every log): payment_paid, payment_undone, payment_held,
--    hold_note_changed, hold_released, with the actor and the actor's name
--    at the time (as equipment_card_events). Read by purchasing.view,
--    written only by the payment functions. An invoice deleted takes its
--    log (a paid invoice cannot be deleted; the months' own trail stays in
--    equipment_card_events).
-- C. The writers, SECURITY DEFINER with a fixed search_path,
--    purchasing.manage inside (assert_purchasing_manage,
--    purchasing_manage_required) — the drawing says nothing of who may act,
--    and purchasing.manage records the invoice itself:
--      set_supplier_invoice_paid(invoice, date)    «تسجيل السداد»
--      undo_supplier_invoice_paid(invoice)         «التراجع عن السداد»
--      set_supplier_invoice_hold(invoice, note)    «ايقاف السداد», and
--                                                  «تعديل الملاحظة» while held
--      release_supplier_invoice_hold(invoice)      «الغاء الايقاف»
--    Each locks the invoice row FOR UPDATE before any check. Paying needs
--    a waiting invoice (a held one is released first: the held page offers
--    no «تسجيل السداد»); holding needs a waiting or held invoice. Every
--    undo goes back to «بانتظار السداد».
-- D. A paid invoice is frozen: its lines cannot be added, changed or
--    removed and it cannot be deleted (supplier_invoice_paid), since the
--    payment is the whole total. A line update that changes only
--    created_by, supplier_line_id or supplier_po_id passes: those three are
--    ON DELETE SET NULL, so deleting a profile, a supplier PO line or a
--    supplier PO that a paid line points to is not refused by this guard
--    (their own guards still apply). A line moved between invoices checks
--    both. The header (number, date, the supplier's typed amount) and
--    the file stay editable. A held invoice stays fully editable (a hold is
--    usually what is missing on it). Enforced by triggers, so 0239's writers
--    keep their bodies; no live row is paid until set_supplier_invoice_paid
--    is called, so the live page is unaffected.
-- E. The readers:
--    - supplier_invoice_list (CREATE OR REPLACE VIEW): the 0243 columns
--      unchanged and in order, then payment_status, paid_on, paid_at,
--      paid_by, paid_by_name, hold_note, held_at, held_by, held_by_name.
--    - supplier_dues_unit_months (CREATE OR REPLACE VIEW): the 0245
--      columns unchanged and in order, then supplier_invoice_payment_status,
--      supplier_invoice_paid_on, supplier_invoice_hold_note (NULL on a row
--      not on a supplier invoice). supplier_dues_units returns SETOF the view
--      and its body selects v.*, so it returns the new columns as they are
--      (not recreated); PostgREST filters supplier_invoice_payment_status on
--      it for the chips of «المفوتر».
--    - supplier_dues_counts and supplier_dues_stats are DROPPED AND
--      RECREATED with the same arguments, the same body and the same
--      columns first, plus the payment columns at the END: a RETURNS TABLE
--      function cannot gain a column by CREATE OR REPLACE, and one call per
--      page keeps the chips and the cards under one filter definition.
--      Neither function is read by the live site (0245 and its page are not
--      deployed); a page built on 0245 keeps working, the old columns are
--      untouched. The grants and comments are given again.
--        counts: invoiced_unpaid, invoiced_paid, invoiced_held (they add up
--        to invoiced).
--        stats: unpaid_units / unpaid_amount / unpaid_invoices, paid_units /
--        paid_amount / paid_invoices, held_units / held_amount /
--        held_invoices — the month's units on supplier invoices in each
--        state, the sum of their frozen line amounts (before VAT, as
--        invoiced_amount) and the distinct invoices; the three add up to
--        invoiced_units / invoiced_amount / invoiced_invoices. An invoice
--        that spans months counts in each month for its units of that month.
--
-- Stable tokens (all refusals refuse the whole call):
--   purchasing_manage_required   42501  no purchasing.manage (every writer)
--   supplier_invoice_not_found   P0002  no such invoice (every writer)
--   invalid_payment_date         22023  NULL, or after the Saudi today
--   supplier_invoice_already_paid 55000 pay or hold a paid invoice
--   supplier_invoice_on_hold     55000  pay a held invoice (release first)
--   supplier_invoice_not_paid    55000  undo the payment of an invoice
--                                       that is not paid
--   hold_note_required           22023  a NULL or blank note
--   invalid_hold_note            22023  a note over 500 characters
--   supplier_invoice_not_held    55000  release an invoice that is not held
--   supplier_invoice_paid        55000  add, change or remove a month of a
--                                       paid invoice, or delete it
--                                       (triggers; DETAIL = the invoice
--                                       number; not for a SET NULL of the
--                                       three line pointers)
--
-- Unchanged: every column, type and grant the live site reads;
-- supplier_invoice_waiting_units; 0239's writers. No data statement.
--
-- Rollout: after 0244 and 0245. Apply, then deploy the page that writes the
-- payment and reads these columns.
-- ===========================================================================

-- ===========================================================================
-- A. The payment on the invoice
-- ===========================================================================
ALTER TABLE public.supplier_invoices
  ADD COLUMN payment_status text NOT NULL DEFAULT 'unpaid'
    CONSTRAINT supplier_invoices_payment_status_check
      CHECK (payment_status IN ('unpaid', 'paid', 'held')),
  ADD COLUMN paid_on date,
  ADD COLUMN paid_at timestamptz,
  ADD COLUMN paid_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN hold_note text
    CONSTRAINT supplier_invoices_hold_note_check
      CHECK (hold_note IS NULL OR (hold_note = btrim(hold_note) AND char_length(hold_note) BETWEEN 1 AND 500)),
  ADD COLUMN held_at timestamptz,
  ADD COLUMN held_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD CONSTRAINT supplier_invoices_payment_check CHECK (
    (payment_status = 'paid') = (paid_on IS NOT NULL)
    AND (paid_on IS NULL) = (paid_at IS NULL)
    AND (paid_by IS NULL OR paid_on IS NOT NULL)
    AND (payment_status = 'held') = (hold_note IS NOT NULL)
    AND (hold_note IS NULL) = (held_at IS NULL)
    AND (held_by IS NULL OR hold_note IS NOT NULL)
  );

COMMENT ON COLUMN public.supplier_invoices.payment_status IS
  '0246: the payment state of the whole invoice (every unit on it follows, owner «نعم»): unpaid «بانتظار السداد» (the default), paid «مسدد», held «موقوف عن السداد». Written only by set_supplier_invoice_paid, undo_supplier_invoice_paid, set_supplier_invoice_hold and release_supplier_invoice_hold (purchasing.manage); every change is in supplier_invoice_events.';
COMMENT ON COLUMN public.supplier_invoices.paid_on IS
  '0246: the payment date typed in «تسجيل السداد» (not after the Saudi today); set exactly while paid. The payment is the whole total with VAT («ايوه», no part payment).';
COMMENT ON COLUMN public.supplier_invoices.paid_at IS
  '0246: when the payment was recorded; set exactly while paid.';
COMMENT ON COLUMN public.supplier_invoices.paid_by IS
  '0246: who recorded the payment (the name is read from profile_names); NULL when not paid or after the profile is deleted.';
COMMENT ON COLUMN public.supplier_invoices.hold_note IS
  '0246: the note of «موقوف عن السداد» (owner 2026-12-15, «مبدئيا خليه موقوف عن السداد مع ملاحظة»; no list of reasons): trimmed, 1 to 500 characters, set exactly while held. A change while held is «تعديل الملاحظة».';
COMMENT ON COLUMN public.supplier_invoices.held_at IS
  '0246: when the invoice was held; set exactly while held (a change of the note keeps it).';
COMMENT ON COLUMN public.supplier_invoices.held_by IS
  '0246: who held the invoice (the name is read from profile_names); NULL when not held or after the profile is deleted. A change of the note keeps it.';
COMMENT ON CONSTRAINT supplier_invoices_payment_check ON public.supplier_invoices IS
  '0246: paid_on and paid_at are set exactly while paid, hold_note and held_at exactly while held; paid_by / held_by only then.';

-- ===========================================================================
-- B. The invoice's log
-- ===========================================================================
CREATE TABLE public.supplier_invoice_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.supplier_invoices(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CONSTRAINT supplier_invoice_events_type_check
      CHECK (event_type IN ('payment_paid', 'payment_undone', 'payment_held', 'hold_note_changed', 'hold_released')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX supplier_invoice_events_invoice_idx
  ON public.supplier_invoice_events (invoice_id, created_at DESC, id DESC);

COMMENT ON TABLE public.supplier_invoice_events IS
  '0246: «سجل الفاتورة» — append-only log of a supplier invoice''s payment: payment_paid {paid_on, total}, payment_undone {paid_on, paid_at, paid_by, total}, payment_held {note}, hold_note_changed {note, old_note}, hold_released {note, held_at, held_by} (the note stays here after the release), with the actor and the actor''s name at the time. Written only by the payment functions; no update or delete path. Read by purchasing.view. An invoice deleted takes its log (a paid invoice cannot be deleted).';
COMMENT ON COLUMN public.supplier_invoice_events.payload IS
  '0246: the event''s facts (see the table comment); total is the invoice total with VAT at the time.';
COMMENT ON COLUMN public.supplier_invoice_events.actor_name IS
  '0246: the actor''s name from profile_names at the time of the event.';

ALTER TABLE public.supplier_invoice_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_supplier_invoice_events ON public.supplier_invoice_events
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.supplier_invoice_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.supplier_invoice_events TO authenticated;

-- B2. The internal writer of the log (as record_equipment_card_event).
CREATE FUNCTION public.record_supplier_invoice_event(
  p_invoice_id uuid,
  p_event_type text,
  p_payload jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_name text;
BEGIN
  SELECT full_name INTO v_actor_name
  FROM public.profile_names
  WHERE id = auth.uid();

  INSERT INTO public.supplier_invoice_events (invoice_id, event_type, payload, actor_id, actor_name)
  VALUES (p_invoice_id, p_event_type, COALESCE(p_payload, '{}'::jsonb), auth.uid(), v_actor_name);
END;
$$;

COMMENT ON FUNCTION public.record_supplier_invoice_event(uuid, text, jsonb) IS
  '0246: appends one supplier_invoice_events row for the signed-in actor with the actor''s name from profile_names. Called only by the payment functions; not callable by clients.';

REVOKE ALL ON FUNCTION public.record_supplier_invoice_event(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. The writers
-- ===========================================================================

-- C1. «تسجيل السداد»: a waiting invoice becomes paid on a date.
CREATE FUNCTION public.set_supplier_invoice_paid(
  p_invoice_id uuid,
  p_paid_on date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.payment_status = 'paid' THEN
    RAISE EXCEPTION 'supplier_invoice_already_paid'
      USING ERRCODE = '55000',
            HINT = 'The invoice is paid: undo the payment first.';
  END IF;
  IF v_old.payment_status = 'held' THEN
    RAISE EXCEPTION 'supplier_invoice_on_hold'
      USING ERRCODE = '55000',
            HINT = 'The invoice is on hold: release it before recording the payment.';
  END IF;

  IF p_paid_on IS NULL OR p_paid_on > (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'invalid_payment_date'
      USING ERRCODE = '22023',
            HINT = 'The payment date is required and cannot be after today.';
  END IF;

  UPDATE public.supplier_invoices
  SET payment_status = 'paid', paid_on = p_paid_on, paid_at = now(), paid_by = auth.uid()
  WHERE id = p_invoice_id;

  PERFORM public.record_supplier_invoice_event(
    p_invoice_id,
    'payment_paid',
    jsonb_build_object('paid_on', p_paid_on, 'total', v_old.total)
  );
END;
$$;

COMMENT ON FUNCTION public.set_supplier_invoice_paid(uuid, date) IS
  '0246: «تسجيل السداد» — the whole invoice is paid on p_paid_on (no part payment; the amount is the total with VAT). purchasing.manage (purchasing_manage_required); locks the invoice row first; supplier_invoice_not_found; supplier_invoice_already_paid; supplier_invoice_on_hold (release it first); invalid_payment_date (NULL or after the Saudi today). Sets paid_on, paid_at, paid_by and records payment_paid {paid_on, total}. Once paid the months cannot be added or removed and the invoice cannot be deleted (supplier_invoice_paid).';

REVOKE ALL ON FUNCTION public.set_supplier_invoice_paid(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_invoice_paid(uuid, date) TO authenticated;

-- C2. «التراجع عن السداد»: a paid invoice waits again.
CREATE FUNCTION public.undo_supplier_invoice_paid(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.payment_status <> 'paid' THEN
    RAISE EXCEPTION 'supplier_invoice_not_paid'
      USING ERRCODE = '55000',
            HINT = 'Only a paid invoice has a payment to undo.';
  END IF;

  UPDATE public.supplier_invoices
  SET payment_status = 'unpaid', paid_on = NULL, paid_at = NULL, paid_by = NULL
  WHERE id = p_invoice_id;

  PERFORM public.record_supplier_invoice_event(
    p_invoice_id,
    'payment_undone',
    jsonb_build_object(
      'paid_on', v_old.paid_on,
      'paid_at', v_old.paid_at,
      'paid_by', v_old.paid_by,
      'total', v_old.total
    )
  );
END;
$$;

COMMENT ON FUNCTION public.undo_supplier_invoice_paid(uuid) IS
  '0246: «التراجع عن السداد» — a paid invoice goes back to «بانتظار السداد» and its payment date is cleared (the log keeps it). purchasing.manage; locks the invoice row first; supplier_invoice_not_found; supplier_invoice_not_paid. Records payment_undone {paid_on, paid_at, paid_by, total}.';

REVOKE ALL ON FUNCTION public.undo_supplier_invoice_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.undo_supplier_invoice_paid(uuid) TO authenticated;

-- C3. «ايقاف السداد» with its note, and «تعديل الملاحظة» while held.
CREATE FUNCTION public.set_supplier_invoice_hold(
  p_invoice_id uuid,
  p_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
  v_note text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.payment_status = 'paid' THEN
    RAISE EXCEPTION 'supplier_invoice_already_paid'
      USING ERRCODE = '55000',
            HINT = 'The invoice is paid: undo the payment first.';
  END IF;

  v_note := NULLIF(btrim(p_note), '');
  IF v_note IS NULL THEN
    RAISE EXCEPTION 'hold_note_required'
      USING ERRCODE = '22023',
            HINT = 'A hold needs a note.';
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_hold_note'
      USING ERRCODE = '22023',
            HINT = 'The note is at most 500 characters.';
  END IF;

  IF v_old.payment_status = 'held' THEN
    -- «تعديل الملاحظة»: the same note changes nothing (no event).
    IF v_note = v_old.hold_note THEN
      RETURN;
    END IF;

    UPDATE public.supplier_invoices
    SET hold_note = v_note
    WHERE id = p_invoice_id;

    PERFORM public.record_supplier_invoice_event(
      p_invoice_id,
      'hold_note_changed',
      jsonb_build_object('note', v_note, 'old_note', v_old.hold_note)
    );
    RETURN;
  END IF;

  UPDATE public.supplier_invoices
  SET payment_status = 'held', hold_note = v_note, held_at = now(), held_by = auth.uid()
  WHERE id = p_invoice_id;

  PERFORM public.record_supplier_invoice_event(
    p_invoice_id,
    'payment_held',
    jsonb_build_object('note', v_note)
  );
END;
$$;

COMMENT ON FUNCTION public.set_supplier_invoice_hold(uuid, text) IS
  '0246: «ايقاف السداد» (owner 2026-12-15, «مبدئيا خليه موقوف عن السداد مع ملاحظة») — a waiting invoice is held with a note; on a held invoice it is «تعديل الملاحظة» (held_at / held_by kept; the same note changes nothing and records nothing). purchasing.manage; locks the invoice row first; supplier_invoice_not_found; supplier_invoice_already_paid; hold_note_required (NULL or blank after trimming); invalid_hold_note (over 500 characters). Records payment_held {note} or hold_note_changed {note, old_note}. A held invoice stays editable.';

REVOKE ALL ON FUNCTION public.set_supplier_invoice_hold(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_invoice_hold(uuid, text) TO authenticated;

-- C4. «الغاء الايقاف»: a held invoice waits again.
CREATE FUNCTION public.release_supplier_invoice_hold(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.payment_status <> 'held' THEN
    RAISE EXCEPTION 'supplier_invoice_not_held'
      USING ERRCODE = '55000',
            HINT = 'Only a held invoice can be released.';
  END IF;

  UPDATE public.supplier_invoices
  SET payment_status = 'unpaid', hold_note = NULL, held_at = NULL, held_by = NULL
  WHERE id = p_invoice_id;

  PERFORM public.record_supplier_invoice_event(
    p_invoice_id,
    'hold_released',
    jsonb_build_object(
      'note', v_old.hold_note,
      'held_at', v_old.held_at,
      'held_by', v_old.held_by
    )
  );
END;
$$;

COMMENT ON FUNCTION public.release_supplier_invoice_hold(uuid) IS
  '0246: «الغاء الايقاف» — a held invoice goes back to «بانتظار السداد»; the note leaves the invoice and stays in its log. purchasing.manage; locks the invoice row first; supplier_invoice_not_found; supplier_invoice_not_held. Records hold_released {note, held_at, held_by}.';

REVOKE ALL ON FUNCTION public.release_supplier_invoice_hold(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_supplier_invoice_hold(uuid) TO authenticated;

-- ===========================================================================
-- D. A paid invoice is frozen
-- ===========================================================================
CREATE FUNCTION public.guard_supplier_invoice_paid()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  -- The three line pointers whose ON DELETE SET NULL (a deleted profile,
  -- supplier PO line or supplier PO) is an UPDATE of the line: the payment
  -- freezes the months and the amounts, not these pointers.
  c_pointers CONSTANT text[] := ARRAY['created_by', 'supplier_line_id', 'supplier_po_id'];
  v_invoice_ids uuid[];
  v_status text;
  v_number text;
BEGIN
  IF TG_TABLE_NAME = 'supplier_invoices' THEN
    v_status := OLD.payment_status;
    v_number := OLD.invoice_number;
  ELSE
    -- An UPDATE that changes nothing but the three pointers passes.
    IF TG_OP = 'UPDATE'
       AND (to_jsonb(NEW) - c_pointers) = (to_jsonb(OLD) - c_pointers) THEN
      RETURN NEW;
    END IF;
    -- The invoice the line leaves and the one it joins (an UPDATE that
    -- moves a line checks both).
    IF TG_OP = 'DELETE' THEN
      v_invoice_ids := ARRAY[OLD.invoice_id];
    ELSIF TG_OP = 'INSERT' THEN
      v_invoice_ids := ARRAY[NEW.invoice_id];
    ELSE
      v_invoice_ids := ARRAY[OLD.invoice_id, NEW.invoice_id];
    END IF;
    -- Waits for a payment writer that holds an invoice row (FOR UPDATE);
    -- every invoice of the line is locked, a paid one is reported. The
    -- invoice row already deleted in this statement (a cascade) reads
    -- nothing: its own delete was checked first.
    SELECT l.payment_status, l.invoice_number INTO v_status, v_number
    FROM (
      SELECT i.id, i.payment_status, i.invoice_number
      FROM public.supplier_invoices i
      WHERE i.id = ANY (v_invoice_ids)
      FOR SHARE
    ) l
    ORDER BY (l.payment_status = 'paid') DESC, l.id
    LIMIT 1;
  END IF;

  IF v_status = 'paid' THEN
    RAISE EXCEPTION 'supplier_invoice_paid'
      USING ERRCODE = '55000',
            DETAIL = v_number,
            HINT = 'The invoice is paid: undo the payment before changing its months or deleting it.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_invoice_paid() IS
  '0246: BEFORE DELETE trigger function of supplier_invoices and BEFORE INSERT OR UPDATE OR DELETE of supplier_invoice_lines: while the invoice is paid it refuses a line added, changed or removed and the invoice''s deletion — supplier_invoice_paid (55000, DETAIL = the invoice number) — since the payment is the whole total. An UPDATE of a line that changes nothing but created_by, supplier_line_id or supplier_po_id passes: those are the ON DELETE SET NULL pointers, so deleting a profile, a supplier PO line or a supplier PO referenced by a line of a paid invoice is not refused here. An UPDATE that moves a line checks both invoices. The header and the file stay free; a held invoice is not frozen. Covers 0239''s add_supplier_invoice_months, remove_supplier_invoice_months and delete_supplier_invoice without changing them. SECURITY DEFINER so the invoice is read whatever the caller''s RLS. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_supplier_invoice_paid() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_invoices_paid_guard
  BEFORE DELETE ON public.supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_invoice_paid();

CREATE TRIGGER supplier_invoice_lines_paid_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.supplier_invoice_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_invoice_paid();

-- ===========================================================================
-- E. The readers
-- ===========================================================================

-- E1. The invoice list and page: 0243's columns, then the payment.
CREATE OR REPLACE VIEW public.supplier_invoice_list
WITH (security_invoker = true)
AS
SELECT
  i.id,
  i.lessor_id,
  i.owner_class,
  ls.name AS lessor_name,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, i.owner_class) AS party_name,
  i.invoice_number,
  i.invoice_date,
  i.supplier_amount,
  i.vat_rate,
  i.subtotal,
  i.vat_amount,
  i.total,
  -- The supplier's amount minus the computed total (both with VAT, 0243),
  -- NULL while the supplier's amount is not typed.
  CASE WHEN i.supplier_amount IS NULL THEN NULL ELSE i.supplier_amount - i.total END AS amount_difference,
  (i.file_path IS NOT NULL) AS has_file,
  i.file_path,
  i.file_name,
  i.file_size,
  i.file_type,
  COALESCE(s.units, 0) AS units,
  COALESCE(s.projects, 0) AS projects,
  s.month_from,
  s.month_to,
  COALESCE(s.months, 0) AS months,
  -- For the list's project and month filters (contains).
  COALESCE(s.project_ids, '{}'::uuid[]) AS project_ids,
  COALESCE(s.month_list, '{}'::date[]) AS month_list,
  i.created_by,
  pn.full_name AS created_by_name,
  i.created_at,
  i.updated_at,
  -- 0246: the payment.
  i.payment_status,
  i.paid_on,
  i.paid_at,
  i.paid_by,
  ppn.full_name AS paid_by_name,
  i.hold_note,
  i.held_at,
  i.held_by,
  hpn.full_name AS held_by_name
FROM public.supplier_invoices i
LEFT JOIN public.lessors ls ON ls.id = i.lessor_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS units,
    count(DISTINCT l.project_id)::integer AS projects,
    min(l.month) AS month_from,
    max(l.month) AS month_to,
    count(DISTINCT l.month)::integer AS months,
    array_agg(DISTINCT l.project_id) AS project_ids,
    array_agg(DISTINCT l.month) AS month_list
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = i.id
) s ON true
LEFT JOIN public.profile_names pn ON pn.id = i.created_by
LEFT JOIN public.profile_names ppn ON ppn.id = i.paid_by
LEFT JOIN public.profile_names hpn ON hpn.id = i.held_by;

COMMENT ON VIEW public.supplier_invoice_list IS
  '0239, 0243, 0246: one row per supplier invoice for the list «فواتير الموردين» and the invoice page: the header, the party (lessor_id / owner_class, lessor_name, party_name = the lessor''s name else the owner class key), the supplier''s amount (the total with VAT, 0243), the frozen totals, amount_difference (the supplier''s amount minus total, NULL while not typed; minus subtotal before 0243), has_file and the file, the number of units, projects and months (first and last, month_list and project_ids for the filters), the creator''s name, created_at / updated_at and, since 0246, the payment (payment_status unpaid | paid | held, paid_on, paid_at, paid_by and paid_by_name, hold_note, held_at, held_by and held_by_name). security_invoker: the tables'' RLS applies (purchasing.view).';

-- E2. The supplier page's unit-months: 0245's columns, then the payment of
-- the row's supplier invoice.
CREATE OR REPLACE VIEW public.supplier_dues_unit_months
WITH (security_invoker = true)
AS
WITH base AS (
  -- The recorded months: sales_card_months, the rows of the old reader.
  SELECT
    s.id::text AS row_id,
    s.id AS card_month_id,
    true AS recorded,
    s.card_id,
    s.month,
    s.equipment_id,
    s.equipment_code,
    s.equipment_type,
    s.equipment_plate_number,
    s.equipment_plate_digits,
    s.equipment_chassis_number,
    s.equipment_ownership_status,
    s.equipment_lessor_id,
    s.company_id,
    s.company_name_ar,
    s.company_name_en,
    s.project_id,
    s.project_name_ar,
    s.project_name_en,
    s.contractor_equipment_code,
    s.supplier_po_id,
    s.supplier_po_number,
    s.supplier_line_id,
    s.status,
    s.display_status,
    s.hold_reason_code,
    s.hold_reason_name_ar,
    s.hold_reason_name_en,
    s.hold_note,
    s.hours,
    s.days,
    s.additional_hours,
    s.additional_days,
    s.supplier_hours,
    s.supplier_days,
    s.supplier_additional_hours,
    s.supplier_additional_days,
    s.supplier_figures_set,
    s.supplier_figures_differ,
    s.supplier_figures_note,
    s.supplier_figures_updated_at,
    s.supplier_figures_updated_by,
    s.supplier_figures_reason,
    s.supplier_transfer_target_month_id,
    s.supplier_transfer_target_code,
    s.supplier_received_hours,
    s.supplier_received_days,
    s.supplier_received_additional_hours,
    s.supplier_received_additional_days,
    s.supplier_received_from,
    s.supplier_price,
    s.supplier_rate_unit,
    s.effective_standard_hours,
    s.supplier_additional_amount,
    s.supplier_due_basic,
    s.supplier_due_additional,
    s.supplier_due_total,
    s.supplier_additional_missing,
    s.supplier_po_price,
    s.supplier_month_price,
    s.supplier_month_price_reason,
    s.supplier_month_price_note,
    s.supplier_month_price_applied,
    s.supplier_month_price_updated_at,
    s.supplier_month_price_updated_by,
    s.supplier_due_basic_at_po_price,
    s.supplier_month_discount,
    -- The note operations typed with the month's hours (the hours page).
    s.note AS operations_note
  FROM public.sales_card_months s
  WHERE s.owned IS NOT TRUE
  UNION ALL
  -- The months of the card's visit with no hours record yet («بدون ساعات»).
  SELECT
    sl.slot_id,
    NULL::uuid,
    false,
    sl.card_id,
    sl.month,
    sl.equipment_id,
    sl.equipment_code,
    sl.equipment_type,
    sl.equipment_plate_number,
    sl.equipment_plate_digits,
    sl.equipment_chassis_number,
    sl.equipment_ownership_status,
    sl.equipment_lessor_id,
    sl.company_id,
    sl.company_name_ar,
    sl.company_name_en,
    sl.project_id,
    sl.project_name_ar,
    sl.project_name_en,
    sl.contractor_equipment_code,
    sl.supplier_po_id,
    sl.supplier_po_number,
    sl.supplier_line_id,
    sl.status,
    sl.display_status,
    sl.hold_reason_code,
    sl.hold_reason_name_ar,
    sl.hold_reason_name_en,
    sl.hold_note,
    sl.hours,
    sl.days,
    sl.additional_hours,
    sl.additional_days,
    sl.supplier_hours,
    sl.supplier_days,
    sl.supplier_additional_hours,
    sl.supplier_additional_days,
    sl.supplier_figures_set,
    sl.supplier_figures_differ,
    sl.supplier_figures_note,
    sl.supplier_figures_updated_at,
    sl.supplier_figures_updated_by,
    sl.supplier_figures_reason,
    sl.supplier_transfer_target_month_id,
    sl.supplier_transfer_target_code,
    sl.supplier_received_hours,
    sl.supplier_received_days,
    sl.supplier_received_additional_hours,
    sl.supplier_received_additional_days,
    sl.supplier_received_from,
    sl.supplier_price,
    sl.supplier_rate_unit,
    sl.effective_standard_hours,
    sl.supplier_additional_amount,
    sl.supplier_due_basic,
    sl.supplier_due_additional,
    sl.supplier_due_total,
    sl.supplier_additional_missing,
    sl.supplier_po_price,
    sl.supplier_month_price,
    sl.supplier_month_price_reason,
    sl.supplier_month_price_note,
    sl.supplier_month_price_applied,
    sl.supplier_month_price_updated_at,
    sl.supplier_month_price_updated_by,
    sl.supplier_due_basic_at_po_price,
    sl.supplier_month_discount,
    -- «ملاحظة بدون ساعات» (0232), the note of a month with no record.
    sl.pending_note
  FROM public.sales_card_month_slots sl
  WHERE NOT sl.recorded
    AND sl.owned IS NOT TRUE
)
SELECT
  -- 1. Every column of supplier_invoice_waiting_units, in its order.
  b.card_month_id,
  b.card_id,
  b.month,
  pt.lessor_id,
  pt.owner_class,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, pt.owner_class) AS party_name,
  ls.contact_person AS party_contact_person,
  ls.contact_number AS party_contact_number,
  b.equipment_id,
  b.equipment_code,
  b.equipment_type,
  b.equipment_plate_number,
  b.equipment_chassis_number,
  b.company_id,
  b.company_name_ar,
  b.company_name_en,
  b.project_id,
  b.project_name_ar,
  b.project_name_en,
  b.contractor_equipment_code,
  b.supplier_po_id,
  b.supplier_po_number,
  sp.approval_status AS supplier_po_approval_status,
  b.supplier_line_id,
  b.status,
  b.display_status,
  b.hold_reason_code,
  b.hold_reason_name_ar,
  b.hold_reason_name_en,
  b.hold_note,
  b.hours,
  b.days,
  b.additional_hours,
  b.additional_days,
  b.supplier_hours,
  b.supplier_days,
  b.supplier_additional_hours,
  b.supplier_additional_days,
  b.supplier_figures_set,
  b.supplier_figures_differ,
  b.supplier_figures_note,
  b.supplier_figures_updated_at,
  sfn.full_name AS supplier_figures_updated_by_name,
  b.supplier_figures_reason,
  b.supplier_transfer_target_month_id,
  b.supplier_transfer_target_code,
  b.supplier_received_hours,
  b.supplier_received_days,
  b.supplier_received_additional_hours,
  b.supplier_received_additional_days,
  b.supplier_received_from,
  b.supplier_price,
  b.supplier_rate_unit,
  b.effective_standard_hours AS standard_hours,
  b.supplier_additional_amount,
  b.supplier_due_basic,
  b.supplier_due_additional,
  b.supplier_due_total,
  r.blocked_reason,
  si.id AS supplier_invoice_id,
  si.invoice_number AS supplier_invoice_number,
  sil.amount AS invoiced_amount,
  b.supplier_po_price,
  b.supplier_month_price,
  b.supplier_month_price_reason,
  b.supplier_month_price_note,
  b.supplier_month_price_applied,
  b.supplier_month_price_updated_at,
  smn.full_name AS supplier_month_price_updated_by_name,
  b.supplier_due_basic_at_po_price,
  b.supplier_month_discount,
  -- 2. 0245: the row, the state, the marks, the invoices and the note.
  b.row_id,
  b.recorded,
  (b.supplier_line_id IS NOT NULL) AS has_supplier_po,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  st.due_state,
  st.due_state_order,
  -- The amount the list shows, before VAT: the frozen line amount once
  -- invoiced, the basic alone while the additional amount is missing, else
  -- the total (shownDue of the page); NULL without a record.
  CASE
    WHEN NOT b.recorded THEN NULL
    WHEN sil.id IS NOT NULL THEN sil.amount
    WHEN r.blocked_reason = 'additional_missing' THEN b.supplier_due_basic
    ELSE COALESCE(b.supplier_due_total, b.supplier_due_basic)
  END AS due_amount,
  (sil.id IS NULL AND r.blocked_reason = 'additional_missing' AND b.supplier_due_basic IS NOT NULL)
    AS due_without_additional,
  sel.can_select,
  (b.recorded AND sil.id IS NULL AND r.blocked_reason IS NULL) AS can_invoice,
  sel.can_select AS can_deliver,
  (sel.can_select AND dl.card_month_id IS NULL) AS not_delivered,
  dl.created_at AS delivered_at,
  dl.created_by AS delivered_by,
  dln.full_name AS delivered_by_name,
  sai.id AS sales_invoice_id,
  sai.invoice_number AS sales_invoice_number,
  sai.file_path AS sales_invoice_file_path,
  b.operations_note,
  b.equipment_plate_digits,
  si.invoice_date AS supplier_invoice_date,
  si.subtotal AS supplier_invoice_subtotal,
  si.vat_amount AS supplier_invoice_vat_amount,
  si.total AS supplier_invoice_total,
  si.supplier_amount AS supplier_invoice_supplier_amount,
  si.file_path AS supplier_invoice_file_path,
  -- 0246: the payment of the row's supplier invoice (NULL off an invoice).
  si.payment_status AS supplier_invoice_payment_status,
  si.paid_on AS supplier_invoice_paid_on,
  si.hold_note AS supplier_invoice_hold_note
FROM base b
LEFT JOIN public.supplier_pos sp ON sp.id = b.supplier_po_id
-- The party: the supplier PO's; without a supplier line, the unit's own (its
-- lessor for «مالك اخر», else its owner class).
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sp.id IS NOT NULL THEN sp.lessor_id
      WHEN b.equipment_ownership_status = 'external_supplier' THEN b.equipment_lessor_id
    END AS lessor_id,
    CASE
      WHEN sp.id IS NOT NULL THEN sp.owner_class
      WHEN b.equipment_ownership_status IN ('takween', 'third_party_f', 'third_party_partnership_b')
        THEN b.equipment_ownership_status
    END AS owner_class
) pt
LEFT JOIN public.lessors ls ON ls.id = pt.lessor_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = b.card_month_id
LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
LEFT JOIN public.profile_names sfn ON sfn.id = b.supplier_figures_updated_by
LEFT JOIN public.profile_names smn ON smn.id = b.supplier_month_price_updated_by
-- 0242: «تسليم الكرت» (one mark per month record at most).
LEFT JOIN public.card_month_supplier_deliveries dl ON dl.card_month_id = b.card_month_id
LEFT JOIN public.profile_names dln ON dln.id = dl.created_by
-- 0236: the sales invoice of the month (one at most), under its own RLS.
LEFT JOIN public.sales_invoice_lines sal ON sal.card_month_id = b.card_month_id
LEFT JOIN public.sales_invoices sai ON sai.id = sal.invoice_id
-- Why the month cannot go on a supplier invoice: 0239's rule on every row the
-- old reader returns, no_hours without a record, no_supplier_po for approved
-- hours without a supplier line.
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN sil.id IS NOT NULL THEN NULL
    WHEN NOT b.recorded THEN 'no_hours'
    WHEN b.supplier_line_id IS NULL THEN
      CASE
        WHEN b.status IS NULL OR b.status NOT IN ('ready', 'invoiced') THEN 'not_approved'
        ELSE 'no_supplier_po'
      END
    ELSE public.supplier_invoice_blocked_reason(
      b.status, sp.approval_status, b.hold_reason_code,
      b.supplier_due_basic, b.supplier_due_additional, b.supplier_additional_missing
    )
  END AS blocked_reason
) r
-- The chip of the row, in the unit's order.
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN 'invoiced'
      WHEN r.blocked_reason = 'no_hours' THEN 'no_hours'
      WHEN r.blocked_reason = 'not_approved' THEN 'awaiting_approval'
      WHEN r.blocked_reason IS NULL THEN 'ready'
      ELSE 'held'
    END AS due_state,
    CASE
      WHEN sil.id IS NOT NULL THEN 5
      WHEN r.blocked_reason = 'no_hours' THEN 1
      WHEN r.blocked_reason = 'not_approved' THEN 2
      WHEN r.blocked_reason IS NULL THEN 3
      ELSE 4
    END AS due_state_order
) st
-- The ticking rule of the page (canSelect) and of 0242's «تسليم الكرت».
CROSS JOIN LATERAL (
  SELECT (
    b.recorded
    AND sil.id IS NULL
    AND (r.blocked_reason IS NULL OR r.blocked_reason = 'additional_missing')
  ) AS can_select
) sel
WHERE (SELECT public.has_permission('purchasing.view'))
  -- As the old reader: no supplier line of an internal / alazani PO.
  AND (sp.id IS NULL OR (sp.owner_class IS DISTINCT FROM 'alazani' AND NOT sp.is_internal))
  -- A supplier line the caller cannot see is not a «بدون امر شراء».
  AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);

COMMENT ON VIEW public.supplier_dues_unit_months IS
  '0245, 0246: «استحقاقات وفواتير الموردين» (owner 2026-12-14, «مورد عنده 10 معدات, بتظهر فقط الي انكتبت ساعاتها … كيف يعرف الباقي؟»): EVERY supplier unit-month — the recorded months of sales_card_months (recorded true; the rows and values of supplier_invoice_waiting_units) and the months of a card''s visit with no hours record from sales_card_month_slots (recorded false, «بدون ساعات»); owned «العزاني» units and supplier lines of internal / alazani POs left out; a unit with no supplier line kept («بدون امر شراء», has_supplier_po false) with the unit''s own party (its lessor for external_supplier, else its owner class). One row per card-month. Always filter by month (supplier_dues_units does). The columns of supplier_invoice_waiting_units first, in name, type and order (blocked_reason gains no_hours and no_supplier_po), then row_id (the month record id, else the slot id «<card id>:YYYY-MM»), recorded, has_supplier_po, supplier_invoiced, due_state (no_hours | awaiting_approval | ready | held | invoiced) and due_state_order (1 … 5), due_amount (before VAT: the frozen line amount, else the basic while the additional amount is missing, else the total; NULL without a record) and due_without_additional, can_select (the «مستخلص» and «تسليم الكرت»), can_invoice, can_deliver, not_delivered («لم يُسلّم الكرت»), the delivery mark (delivered_at, delivered_by, delivered_by_name), the sales invoice (id, number, file path; under the sales invoices'' own RLS), operations_note (the hours record''s note, else «ملاحظة بدون ساعات» of 0232), equipment_plate_digits, the supplier invoice header (date, subtotal, VAT, total, the supplier''s typed total, file path) and, since 0246, its payment (supplier_invoice_payment_status, supplier_invoice_paid_on, supplier_invoice_hold_note; NULL off a supplier invoice). Rows only for purchasing.view. security_invoker.';
COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_invoice_payment_status IS
  '0246: the payment state of the row''s supplier invoice — unpaid «بانتظار السداد», paid «مسدد», held «موقوف عن السداد»; NULL when the row is on no supplier invoice. The chips of «المفوتر» filter on it.';
COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_invoice_paid_on IS
  '0246: the payment date of the row''s supplier invoice while it is paid, else NULL.';
COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_invoice_hold_note IS
  '0246: the note of the row''s supplier invoice while it is held («موقوف عن السداد مع ملاحظة»), else NULL.';

-- E3. The chip counts: 0245's columns, then the chips of «المفوتر».
DROP FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text);

CREATE FUNCTION public.supplier_dues_counts(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  all_count integer,
  no_hours integer,
  awaiting_approval integer,
  ready integer,
  held integer,
  not_delivered integer,
  invoiced integer,
  invoiced_unpaid integer,
  invoiced_paid integer,
  invoiced_held integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    (count(*) FILTER (WHERE NOT u.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE u.due_state = 'no_hours'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'awaiting_approval'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'ready'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'held'))::integer,
    (count(*) FILTER (WHERE u.not_delivered))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'held'))::integer
  FROM public.supplier_dues_units(
    p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, p_search
  ) u
$$;

COMMENT ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) IS
  '0245, 0246: ONE row with the chip counts under the same month, filters and search as supplier_dues_units. «بانتظار الفوترة» (owner 2026-12-14, the chips «بدون ساعات / الساعات تنتظر الاعتماد / جاهز للفوترة / موقوفة» then «لم يُسلّم الكرت»): all_count (the rows not on a supplier invoice, «الكل»), no_hours, awaiting_approval, ready, held (the four add up to all_count), not_delivered. «المفوتر»: invoiced («الكل») and, since 0246, invoiced_unpaid «بانتظار السداد», invoiced_paid «مسدد», invoiced_held «موقوف عن السداد» (the three add up to invoiced). SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

-- E4. The figures over the page: 0245's columns, then the three payment
-- cards.
DROP FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]);

CREATE FUNCTION public.supplier_dues_stats(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  units_total integer,
  units_with_hours integer,
  waiting_units integer,
  waiting_amount numeric,
  invoiced_units integer,
  invoiced_amount numeric,
  invoiced_invoices integer,
  unpaid_units integer,
  unpaid_amount numeric,
  unpaid_invoices integer,
  paid_units integer,
  paid_amount numeric,
  paid_invoices integer,
  held_units integer,
  held_amount numeric,
  held_invoices integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    count(*)::integer,
    (count(*) FILTER (WHERE u.recorded))::integer,
    (count(*) FILTER (WHERE u.recorded AND NOT u.supplier_invoiced))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.recorded AND NOT u.supplier_invoiced), 0),
    (count(*) FILTER (WHERE u.supplier_invoiced))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.supplier_invoiced), 0),
    (count(DISTINCT u.supplier_invoice_id) FILTER (WHERE u.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'unpaid'))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'unpaid'), 0),
    (count(DISTINCT u.supplier_invoice_id) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'unpaid'))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'paid'))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'paid'), 0),
    (count(DISTINCT u.supplier_invoice_id) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'paid'))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'held'))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'held'), 0),
    (count(DISTINCT u.supplier_invoice_id) FILTER (WHERE u.supplier_invoiced AND u.supplier_invoice_payment_status = 'held'))::integer
  FROM public.supplier_dues_units(
    p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, NULL
  ) u
$$;

COMMENT ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) IS
  '0245, 0246: ONE row with the figures over «استحقاقات وفواتير الموردين» for the month under the multi-select filters (not the search, not a chip; owner 2026-12-14 «لو اخترت اكثر من مورد او شركة او مشروع تصير الارقام مجموع المختار كله»): units_total («معدات الموردين في الشهر») and units_with_hours («انكتبت ساعاتها N من M»); waiting_units and waiting_amount («بانتظار الفوترة»: the recorded rows not on a supplier invoice and the sum of their due_amount, before VAT); invoiced_units, invoiced_amount (the frozen line amounts, before VAT) and invoiced_invoices (distinct supplier invoices) of «المفوتر»; since 0246 the three payment cards — unpaid_ «بانتظار السداد», paid_ «مسدد», held_ «موقوف عن السداد» — each with its units, amount (the frozen line amounts, before VAT) and distinct invoices; the three add up to the invoiced_ figures. An invoice that spans months counts in each month for its units of that month. SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
