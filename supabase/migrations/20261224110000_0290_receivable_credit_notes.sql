-- ===========================================================================
-- 0290: «مديونيات العملاء» — «اشعار دائن» (the credit note)
-- ===========================================================================
-- Back in scope on 2026-12-24 (owner «رجع اشعار دائن»; deferred on
-- 2026-12-22, «الغ اشعار دائن مبدئيا»), built from the drawing that was
-- kept: Figma «مديونيات العملاء / نموذج اشعار دائن» `574:35468`, notes
-- `574:35476`:
--   - A credit note is recorded ON ONE INVOICE and lowers what remains on it.
--   - Its fields: the invoice, the note number, the date, the amount, the
--     reason (all required) and the note's file (optional).
--   - The amount never exceeds what remains on the invoice.
--   - It shows under the invoice's card and in «كشف حساب» as a «دائن» line.
--   - Never deleted: cancelled with a reason, like a payment.
--
-- What the drawing left open, decided the conservative way (listed to the
-- owner):
--   - The number is TYPED (the accounting program issues it, as the old
--     invoices' numbers), 1..50 characters, unique per client among the
--     posted notes (upper(btrim)); a cancelled note frees its number.
--   - The key is receivables.payments (the key that records and voids
--     payments): no new key.
--   - One amount, VAT inside, as the one-amount invoice of 0286: no
--     breakdown is stored.
--   - Not on an opening balance's unlisted part (kind balance): only on an
--     invoice (sales or typed, the typed ones listed under a balance
--     included). Its date: from the invoice's issue date up to the Saudi
--     today.
--   - A credit note is not money received: «paid» stays the posted payments
--     only, so «المسدد هذا الشهر» and every paid figure leave it out; the
--     remaining goes down by it, and so «اجمالي الفواتير المتبقية», the
--     client's and the project's remaining, the overdue and the ages.
--   - An invoice whose remaining reaches 0 through notes keeps the status
--     paid (nothing left to collect); a note alone does not make an invoice
--     «مسددة جزئيا» (that stays money). Its name on the screens is the
--     owner's to choose (the statuses proposal of 2026-12-24).
--
-- A. receivable_credit_notes: the table (updated_at + trigger), RLS
--    receivables.view, written only by the functions below.
-- B. receivable_item_credited(item): the posted notes on an item (internal).
-- C. receivable_items_guard (0276) replaced whole: an item's total never
--    below its posted payments PLUS its posted notes; an item with a posted
--    note is never deleted nor moved (receivable_item_has_credit_notes).
-- D. record_receivable_payment (0276) and update_receivable_payment (0284)
--    replaced whole: a share fits what remains after the notes.
-- E. record_receivable_credit_note, void_receivable_credit_note,
--    set_receivable_credit_note_file; the log's types gain
--    credit_note_recorded / credit_note_voided.
-- F. The files: credit/<note>/<file> in the bucket receivables (the four
--    storage rules of 0276 replaced whole), written with receivables.payments.
-- G. The readers: receivable_item_list (0277) replaced with the column
--    credited appended and remaining / status / is_open after the notes
--    (the project and client lists, the board and the month columns read it,
--    unchanged); the new receivable_credit_note_list; receivable_statement
--    (0277) dropped and created again with the notes as «دائن» lines and two
--    columns appended (credit_note_id, credit_note_number).
--
-- Stable tokens: receivables_payments_required (42501), invalid_item,
-- credit_note_invalid_item, invalid_credit_note_number,
-- credit_note_number_taken, invalid_credit_note_date, invalid_amount,
-- credit_note_exceeds_remaining, reason_required,
-- receivable_credit_note_not_found, credit_note_already_voided,
-- receivable_item_has_credit_notes, receivable_below_paid, invalid_file.
--
-- Locks: a new note locks its item (FOR UPDATE, as the payment recorder);
-- the void and the file writer lock the note row only (a void only gives
-- room back).
--
-- Apply after 0289. No data statement: no existing row changes.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*), sum(remaining) FROM public.receivable_item_list;  -- the same before and after
--   SELECT count(*) FROM public.receivable_item_list WHERE credited <> 0;  -- 0
--   SELECT public.receivables_board();  -- the same before and after
-- ===========================================================================

-- ===========================================================================
-- A. The table
-- ===========================================================================
CREATE TABLE public.receivable_credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- A posted note keeps its item (receivable_items_guard); a cancelled one
  -- goes with it, as a voided payment's shares do.
  item_id uuid NOT NULL REFERENCES public.receivable_items(id) ON DELETE CASCADE,
  -- The item's client and project, copied when recorded (an item with a
  -- posted note never moves).
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  note_number text NOT NULL
    CONSTRAINT receivable_credit_notes_number_check CHECK (char_length(note_number) BETWEEN 1 AND 50),
  issued_on date NOT NULL,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT receivable_credit_notes_amount_check CHECK (amount > 0),
  reason text NOT NULL
    CONSTRAINT receivable_credit_notes_reason_check CHECK (char_length(reason) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'posted'
    CONSTRAINT receivable_credit_notes_status_check CHECK (status IN ('posted', 'voided')),
  void_reason text
    CONSTRAINT receivable_credit_notes_void_reason_check CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 1 AND 500),
  voided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  voided_at timestamptz,
  file_path text
    CONSTRAINT receivable_credit_notes_file_path_key UNIQUE,
  file_name text
    CONSTRAINT receivable_credit_notes_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT receivable_credit_notes_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 20971520),
  file_type text
    CONSTRAINT receivable_credit_notes_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT receivable_credit_notes_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  CONSTRAINT receivable_credit_notes_void_check
    CHECK ((status = 'voided') = (void_reason IS NOT NULL) AND (status = 'voided') = (voided_at IS NOT NULL)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX receivable_credit_notes_item_idx
  ON public.receivable_credit_notes (item_id);
CREATE INDEX receivable_credit_notes_company_project_idx
  ON public.receivable_credit_notes (company_id, project_id, issued_on DESC);
-- One posted note per number and client; a cancelled one frees it.
CREATE UNIQUE INDEX receivable_credit_notes_number_unique
  ON public.receivable_credit_notes (company_id, upper(btrim(note_number)))
  WHERE status = 'posted';

CREATE TRIGGER receivable_credit_notes_updated_at
  BEFORE UPDATE ON public.receivable_credit_notes
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.receivable_credit_notes IS
  '0290: «اشعار دائن» — a credit note on ONE receivable item (an invoice, sales or typed; never an opening balance''s unlisted part): its typed number (unique per client among the posted notes), day, amount (VAT inside, never above the item''s remaining when recorded), reason and optional file; the item''s client and project copied. Lowers the item''s remaining while posted; not money received (paid leaves it out). Never deleted: voided with a reason, which gives the room back. Read by receivables.view; written only by record_receivable_credit_note / void_receivable_credit_note / set_receivable_credit_note_file (receivables.payments).';

ALTER TABLE public.receivable_credit_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_receivable_credit_notes ON public.receivable_credit_notes
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));

REVOKE ALL ON public.receivable_credit_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.receivable_credit_notes TO authenticated;

-- The log's event types.
ALTER TABLE public.receivable_events
  DROP CONSTRAINT receivable_events_type_check;
ALTER TABLE public.receivable_events
  ADD CONSTRAINT receivable_events_type_check CHECK (
    event_type IN (
      'invoice_added', 'invoice_updated', 'invoice_deleted',
      'balance_added', 'balance_updated', 'balance_deleted',
      'payment_recorded', 'payment_voided',
      'payment_updated',
      'credit_note_recorded', 'credit_note_voided'
    )
  );

-- ===========================================================================
-- B. What the posted notes take off an item (internal)
-- ===========================================================================
CREATE FUNCTION public.receivable_item_credited(p_item_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(sum(n.amount), 0)::numeric(14, 2)
  FROM public.receivable_credit_notes n
  WHERE n.item_id = p_item_id
    AND n.status = 'posted';
$$;

COMMENT ON FUNCTION public.receivable_item_credited(uuid) IS
  '0290: internal — the sum of the posted credit notes on a receivable item. Not callable by clients.';

REVOKE ALL ON FUNCTION public.receivable_item_credited(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. The guard of every item (0276, replaced whole)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.receivable_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_paid numeric(14, 2);
  v_credited numeric(14, 2);
BEGIN
  v_paid := public.receivable_item_paid(OLD.id);
  v_credited := public.receivable_item_credited(OLD.id);
  IF TG_OP = 'DELETE' THEN
    IF v_paid > 0 THEN
      RAISE EXCEPTION 'receivable_item_has_payments'
        USING ERRCODE = '55000',
              HINT = 'A payment is recorded on this invoice: void the payment first.';
    END IF;
    IF v_credited > 0 THEN
      RAISE EXCEPTION 'receivable_item_has_credit_notes'
        USING ERRCODE = '55000',
              HINT = 'A credit note is recorded on this invoice: cancel the note first.';
    END IF;
    RETURN OLD;
  END IF;

  IF v_paid > 0 AND (NEW.company_id IS DISTINCT FROM OLD.company_id
                     OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    RAISE EXCEPTION 'receivable_item_has_payments'
      USING ERRCODE = '55000',
            HINT = 'A payment is recorded on this invoice: its client and project stay.';
  END IF;
  IF v_credited > 0 AND (NEW.company_id IS DISTINCT FROM OLD.company_id
                         OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    RAISE EXCEPTION 'receivable_item_has_credit_notes'
      USING ERRCODE = '55000',
            HINT = 'A credit note is recorded on this invoice: its client and project stay.';
  END IF;
  IF NEW.total < v_paid + v_credited THEN
    RAISE EXCEPTION 'receivable_below_paid'
      USING ERRCODE = '55000',
            HINT = 'The amount cannot go below what is already paid or credited on it.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.receivable_items_guard() IS
  '0276, 0290: BEFORE UPDATE OF total, company_id, project_id OR DELETE on receivable_items: refuses a total below the posted shares plus the posted credit notes (receivable_below_paid), and a move to another client / project or a delete while a posted payment (receivable_item_has_payments) or a posted credit note (receivable_item_has_credit_notes) covers the item. Fires on cascaded deletes too (a sales invoice, an opening balance).';

REVOKE ALL ON FUNCTION public.receivable_items_guard() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- D. The payments fit what remains after the notes (0276, 0284, replaced whole)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.record_receivable_payment(
  p_company_id uuid,
  p_project_id uuid,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_reference text,
  p_note text,
  p_allocations jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_amount numeric(14, 2);
  v_reference text;
  v_note text;
  v_ids uuid[] := '{}';
  v_shares numeric[] := '{}';
  v_item_id uuid;
  v_item public.receivable_items%ROWTYPE;
  v_share numeric(14, 2);
  v_sum numeric(14, 2) := 0;
  v_found integer := 0;
  v_id uuid;
  v_numbers jsonb := '[]'::jsonb;
  v_alloc record;
BEGIN
  PERFORM public.assert_receivables_payments();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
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
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END;
    IF v_item_id IS NULL OR v_share IS NULL OR v_share <= 0 OR v_item_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_item_id;
    v_shares := v_shares || v_share;
  END LOOP;

  -- The items, locked in id order: they belong to this client + project and
  -- each share fits what remains on it.
  FOR v_item IN
    SELECT * FROM public.receivable_items r
    WHERE r.id = ANY (v_ids)
    ORDER BY r.id
    FOR UPDATE
  LOOP
    IF v_item.company_id <> p_company_id OR v_item.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'allocation_item_mismatch'
        USING ERRCODE = '55000',
              HINT = 'Every invoice of a payment belongs to its client and project.';
    END IF;
    v_share := v_shares[array_position(v_ids, v_item.id)];
    IF v_share > v_item.total - public.receivable_item_paid(v_item.id)
                 - public.receivable_item_credited(v_item.id) THEN
      RAISE EXCEPTION 'allocation_exceeds_remaining'
        USING ERRCODE = '22023',
              HINT = 'A share is above what remains on its invoice.';
    END IF;
    v_sum := v_sum + v_share;
    v_found := v_found + 1;
    v_numbers := v_numbers || jsonb_build_object(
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

  INSERT INTO public.receivable_payments (
    company_id, project_id, amount, paid_on, method, reference, note, created_by
  ) VALUES (
    p_company_id, p_project_id, v_amount, p_paid_on, p_method, v_reference, v_note, auth.uid()
  )
  RETURNING id INTO v_id;

  INSERT INTO public.receivable_payment_allocations (payment_id, item_id, amount)
  SELECT v_id, x.item_id, x.amount
  FROM unnest(v_ids, v_shares) AS x(item_id, amount)
  ORDER BY x.item_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
  VALUES (p_company_id, p_project_id, 'payment_recorded', v_id,
          jsonb_build_object('amount', v_amount, 'method', p_method, 'paid_on', p_paid_on,
                             'reference', v_reference, 'items', v_numbers),
          auth.uid());

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) IS
  '0276, 0290: «تسجيل سداد» — one received amount (invalid_amount) on a day up to the Saudi today (invalid_payment_date), method transfer / cheque / cash (invalid_method), reference ≤ 100 (invalid_reference), note (invalid_note), spread over one or more items p_allocations = [{item_id, amount}] (invalid_allocations: empty, repeated, unknown or a share ≤ 0) of ONE client + project (p_project_id NULL = the client''s «بدون مشروع»; allocation_item_mismatch), each share at most the item''s remaining after its posted payments and credit notes (allocation_exceeds_remaining), the shares adding up to the amount exactly (allocations_not_equal: no credit is kept). The items are locked in id order. Event payment_recorded. Needs receivables.payments. Returns the payment id.';

REVOKE ALL ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_receivable_payment(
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
    IF v_share > v_item.total - public.receivable_item_paid(v_item.id)
                 - public.receivable_item_credited(v_item.id) + v_own THEN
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
  '0284, 0290: «تعديل السداد» — a posted client payment (receivable_payment_not_found; payment_already_voided) gets a new amount, day, method, reference, note and spread over items of its own client + project, with the tokens of record_receivable_payment; its own shares count back while a share is checked against its item''s remaining after its posted payments and credit notes (allocation_exceeds_remaining / allocation_item_mismatch with DETAIL item=<id>). The payment row is locked, then its old and new items in id order. A save that changes nothing writes nothing and returns false; otherwise one event payment_updated {amount, old_amount, paid_on, old_paid_on, method, old_method, reference, old_reference, items, old_items} and true. The file is left to set_receivable_payment_file. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) TO authenticated;

-- ===========================================================================
-- E. The writers
-- ===========================================================================

-- E1. record_receivable_credit_note: «حفظ الاشعار».
CREATE FUNCTION public.record_receivable_credit_note(
  p_item_id uuid,
  p_note_number text,
  p_issued_on date,
  p_amount numeric,
  p_reason text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item public.receivable_items%ROWTYPE;
  v_number text := NULLIF(btrim(p_note_number), '');
  v_reason text := NULLIF(btrim(p_reason), '');
  v_amount numeric(14, 2);
  v_remaining numeric(14, 2);
  v_id uuid;
BEGIN
  PERFORM public.assert_receivables_payments();

  IF p_item_id IS NULL THEN
    RAISE EXCEPTION 'invalid_item' USING ERRCODE = '22023';
  END IF;
  -- The item, locked as the payment recorder locks it.
  SELECT * INTO v_item FROM public.receivable_items r WHERE r.id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_item' USING ERRCODE = '22023';
  END IF;
  IF v_item.kind = 'balance' THEN
    RAISE EXCEPTION 'credit_note_invalid_item'
      USING ERRCODE = '22023',
            HINT = 'A credit note is recorded on an invoice, not on an opening balance.';
  END IF;

  IF v_number IS NULL OR char_length(v_number) > 50 THEN
    RAISE EXCEPTION 'invalid_credit_note_number' USING ERRCODE = '22023';
  END IF;
  IF p_issued_on IS NULL OR p_issued_on > public.saudi_today() OR p_issued_on < v_item.issue_date THEN
    RAISE EXCEPTION 'invalid_credit_note_date'
      USING ERRCODE = '22023',
            HINT = 'From the invoice''s issue date up to today.';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;

  v_remaining := v_item.total - public.receivable_item_paid(v_item.id) - public.receivable_item_credited(v_item.id);
  IF v_amount > v_remaining THEN
    RAISE EXCEPTION 'credit_note_exceeds_remaining'
      USING ERRCODE = '22023',
            HINT = 'The amount is above what remains on the invoice.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.receivable_credit_notes n
    WHERE n.company_id = v_item.company_id
      AND n.status = 'posted'
      AND upper(btrim(n.note_number)) = upper(v_number)
  ) THEN
    RAISE EXCEPTION 'credit_note_number_taken' USING ERRCODE = '23505';
  END IF;

  BEGIN
    INSERT INTO public.receivable_credit_notes (
      item_id, company_id, project_id, note_number, issued_on, amount, reason, created_by
    ) VALUES (
      v_item.id, v_item.company_id, v_item.project_id, v_number, p_issued_on, v_amount, v_reason, auth.uid()
    )
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    -- Another note of the same number and client at the same moment.
    RAISE EXCEPTION 'credit_note_number_taken' USING ERRCODE = '23505';
  END;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
  VALUES (v_item.company_id, v_item.project_id, 'credit_note_recorded', v_item.id,
          jsonb_build_object('credit_note_id', v_id, 'number', v_number, 'invoice_number', v_item.invoice_number,
                             'amount', v_amount, 'issued_on', p_issued_on, 'reason', v_reason,
                             'remaining_after', v_remaining - v_amount),
          auth.uid());

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.record_receivable_credit_note(uuid, text, date, numeric, text) IS
  '0290: «اشعار دائن» — a credit note on ONE item (invalid_item; credit_note_invalid_item for an opening balance''s unlisted part): the typed number 1..50 (invalid_credit_note_number), unique per client among the posted notes (credit_note_number_taken), a day from the invoice''s issue date up to the Saudi today (invalid_credit_note_date), one amount with its VAT (invalid_amount) at most what remains on the item after its payments and notes (credit_note_exceeds_remaining), a reason ≤ 500 (reason_required). The item is locked. Event credit_note_recorded {credit_note_id, number, invoice_number, amount, issued_on, reason, remaining_after} on the item. Needs receivables.payments. Returns the note id; its file follows through set_receivable_credit_note_file.';

REVOKE ALL ON FUNCTION public.record_receivable_credit_note(uuid, text, date, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_receivable_credit_note(uuid, text, date, numeric, text) TO authenticated;

-- E2. void_receivable_credit_note: never deleted; it takes nothing off any more.
CREATE FUNCTION public.void_receivable_credit_note(p_credit_note_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_credit_notes%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  PERFORM public.assert_receivables_payments();

  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.receivable_credit_notes n WHERE n.id = p_credit_note_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_credit_note_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'credit_note_already_voided' USING ERRCODE = '55000';
  END IF;

  UPDATE public.receivable_credit_notes
  SET status = 'voided',
      void_reason = v_reason,
      voided_by = auth.uid(),
      voided_at = now()
  WHERE id = p_credit_note_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'credit_note_voided', v_old.item_id,
          jsonb_build_object('credit_note_id', p_credit_note_id, 'number', v_old.note_number,
                             'invoice_number', (SELECT r.invoice_number FROM public.receivable_items r WHERE r.id = v_old.item_id),
                             'amount', v_old.amount, 'reason', v_reason),
          auth.uid());
END;
$$;

COMMENT ON FUNCTION public.void_receivable_credit_note(uuid, text) IS
  '0290: cancels a posted credit note with a reason (reason_required; credit_note_already_voided; receivable_credit_note_not_found); it no longer takes anything off its item, so the item''s remaining comes back. The row and its file stay. Event credit_note_voided {credit_note_id, number, invoice_number, amount, reason}. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.void_receivable_credit_note(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_receivable_credit_note(uuid, text) TO authenticated;

-- E3. «ملف الاشعار»: after the upload, or NULL to clear. Returns the path it
-- replaced, for the screen to remove the object.
CREATE FUNCTION public.set_receivable_credit_note_file(
  p_id uuid,
  p_path text,
  p_name text DEFAULT NULL,
  p_size integer DEFAULT NULL,
  p_type text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_credit_notes%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_payments();

  SELECT * INTO v_old FROM public.receivable_credit_notes n WHERE n.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_credit_note_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'credit_note_already_voided' USING ERRCODE = '55000';
  END IF;
  PERFORM public.receivable_check_file('credit', p_id, p_path, p_name, p_size, p_type);

  UPDATE public.receivable_credit_notes
  SET file_path = p_path,
      file_name = CASE WHEN p_path IS NULL THEN NULL ELSE btrim(p_name) END,
      file_size = CASE WHEN p_path IS NULL THEN NULL ELSE p_size END,
      file_type = CASE WHEN p_path IS NULL THEN NULL ELSE p_type END
  WHERE id = p_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_receivable_credit_note_file(uuid, text, text, integer, text) IS
  '0290: sets (after the upload to credit/<note id>/<file>) or clears «ملف الاشعار» of a posted credit note (receivable_credit_note_not_found; credit_note_already_voided: a cancelled note keeps its file, view only; invalid_file). Returns the replaced path. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.set_receivable_credit_note_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_receivable_credit_note_file(uuid, text, text, integer, text) TO authenticated;

-- ===========================================================================
-- F. The files: credit/<note>/<file> (the four rules of 0276, replaced whole)
-- ===========================================================================
-- The key that writes a path's prefix: invoice / balance = manage,
-- payment / credit = payments.
CREATE OR REPLACE FUNCTION public.receivable_object_writer(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 3 OR v_parts[3] = '' THEN
    RETURN false;
  END IF;
  IF v_parts[1] IN ('invoice', 'balance') THEN
    RETURN public.has_permission('receivables.manage');
  ELSIF v_parts[1] IN ('payment', 'credit') THEN
    RETURN public.has_permission('receivables.payments');
  END IF;
  RETURN false;
END;
$$;

COMMENT ON FUNCTION public.receivable_object_writer(text) IS
  '0276, 0290: internal — true when the path is <invoice | balance | payment | credit>/<id>/<file> and the caller holds the key that writes that kind (receivables.manage for invoice and balance, receivables.payments for payment and credit).';

REVOKE ALL ON FUNCTION public.receivable_object_writer(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.can_upload_receivable_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
  v_id uuid;
BEGIN
  IF NOT public.receivable_object_writer(p_name) THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[2]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  IF v_parts[1] = 'invoice' THEN
    RETURN EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.id = v_id AND r.kind = 'old');
  ELSIF v_parts[1] = 'balance' THEN
    RETURN EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.id = v_id);
  ELSIF v_parts[1] = 'credit' THEN
    RETURN EXISTS (SELECT 1 FROM public.receivable_credit_notes n WHERE n.id = v_id AND n.status = 'posted');
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.id = v_id AND p.status = 'posted');
END;
$$;

COMMENT ON FUNCTION public.can_upload_receivable_object(text) IS
  '0276, 0290: the storage INSERT rule of bucket receivables: invoice/<typed invoice>/<file> or balance/<opening balance>/<file> with receivables.manage, payment/<posted payment>/<file> or credit/<posted credit note>/<file> with receivables.payments.';

REVOKE ALL ON FUNCTION public.can_upload_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_receivable_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_read_receivable_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('receivables.view') AND (
      EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.file_path = p_name)
      OR EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.file_path = p_name)
      OR EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.file_path = p_name)
      OR EXISTS (SELECT 1 FROM public.receivable_credit_notes n WHERE n.file_path = p_name)))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after a row stores the path.
    OR public.receivable_object_writer(p_name)
  );
$$;

COMMENT ON FUNCTION public.can_read_receivable_object(text) IS
  '0276, 0290: the storage SELECT rule of bucket receivables: a row (item, opening balance, payment, credit note) stores this path and the caller holds receivables.view, or the caller holds the key that writes the path''s kind (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_receivable_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_delete_receivable_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.receivable_object_writer(p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.file_path = p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.file_path = p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.file_path = p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_credit_notes n WHERE n.file_path = p_name);
$$;

COMMENT ON FUNCTION public.can_delete_receivable_object(text) IS
  '0276, 0290: the storage DELETE rule of bucket receivables: the caller holds the key that writes the path''s kind and no row stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_receivable_object(text) TO authenticated;

-- ===========================================================================
-- G. The readers
-- ===========================================================================
-- G1. The items (0277, replaced): credited appended; remaining, status and
-- is_open after the notes. The project and client lists, the board and the
-- month columns read this view and need no change.
CREATE OR REPLACE VIEW public.receivable_item_list
WITH (security_invoker = true)
AS
SELECT
  r.id,
  r.kind,
  r.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  r.project_id,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  r.sales_invoice_id,
  r.opening_balance_id,
  r.invoice_number,
  r.issue_date,
  r.work_month_from,
  r.work_month_to,
  r.amount_before_vat,
  r.vat_amount,
  r.total,
  pa.paid,
  (r.total - pa.paid - cn.credited)::numeric(14, 2) AS remaining,
  (public.saudi_today() - r.issue_date) AS age_days,
  CASE
    WHEN r.total - pa.paid - cn.credited <= 0 THEN 'paid'
    WHEN public.saudi_today() - r.issue_date > public.receivable_late_days() THEN 'late'
    WHEN pa.paid > 0 THEN 'partial'
    ELSE 'unpaid'
  END AS status,
  (r.total - pa.paid - cn.credited > 0) AS is_open,
  pa.payments,
  pa.last_paid_on,
  r.note,
  r.file_path,
  r.file_name,
  r.file_size,
  r.file_type,
  r.created_by,
  pn.full_name AS created_by_name,
  r.created_at,
  r.updated_at,
  -- For the list's search box.
  concat_ws(' ', r.invoice_number, co.name_ar, co.name_en, pr.name_ar, pr.name_en) AS search_text,
  -- 0290: the posted credit notes (appended: a view keeps its columns' order).
  cn.credited
FROM public.receivable_items r
JOIN public.companies co ON co.id = r.company_id
LEFT JOIN public.projects pr ON pr.id = r.project_id
LEFT JOIN LATERAL (
  SELECT
    COALESCE(sum(a.amount), 0)::numeric(14, 2) AS paid,
    count(*)::integer AS payments,
    max(p.paid_on) AS last_paid_on
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_payments p ON p.id = a.payment_id
  WHERE a.item_id = r.id
    AND p.status = 'posted'
) pa ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(n.amount), 0)::numeric(14, 2) AS credited
  FROM public.receivable_credit_notes n
  WHERE n.item_id = r.id
    AND n.status = 'posted'
) cn ON true
LEFT JOIN public.profile_names pn ON pn.id = r.created_by
-- An opening balance listed in full has no part left of its own.
WHERE NOT (r.kind = 'balance' AND r.total = 0);

COMMENT ON VIEW public.receivable_item_list IS
  '0277, 0290: one row per receivable item (sales / old / balance; a balance listed in full is left out): the client and project names, number, issue date, «شهر الاعمال», amounts, paid (posted shares: money only), remaining (total minus paid minus the posted credit notes), age_days (Saudi today minus the issue date), status (paid when nothing remains, notes included; late when the age is above receivable_late_days(); partial; unpaid), is_open, the count and last day of its posted payments, the note, file, creator, search_text and, appended by 0290, credited (the posted credit notes). security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_item_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_item_list TO authenticated;

-- G2. The credit notes, for the lines under an invoice.
CREATE VIEW public.receivable_credit_note_list
WITH (security_invoker = true)
AS
SELECT
  n.id,
  n.item_id,
  n.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  n.project_id,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  r.kind AS item_kind,
  r.invoice_number,
  n.note_number,
  n.issued_on,
  n.amount,
  n.reason,
  n.status,
  n.void_reason,
  n.voided_at,
  vn.full_name AS voided_by_name,
  n.file_path,
  n.file_name,
  n.file_size,
  n.file_type,
  n.created_by,
  cn.full_name AS created_by_name,
  n.created_at,
  n.updated_at
FROM public.receivable_credit_notes n
JOIN public.receivable_items r ON r.id = n.item_id
JOIN public.companies co ON co.id = n.company_id
LEFT JOIN public.projects pr ON pr.id = n.project_id
LEFT JOIN public.profile_names cn ON cn.id = n.created_by
LEFT JOIN public.profile_names vn ON vn.id = n.voided_by;

COMMENT ON VIEW public.receivable_credit_note_list IS
  '0290: each credit note with its invoice (kind, number), the client and project names, its number, day, amount, reason, status (posted / voided with its reason, day and who), file and creator, for the lines under an invoice. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_credit_note_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_credit_note_list TO authenticated;

-- G3. «كشف حساب» (0277), dropped and created again: the posted notes are
-- «دائن» lines; two columns appended.
DROP FUNCTION public.receivable_statement(uuid, uuid, date, date);

CREATE FUNCTION public.receivable_statement(
  p_company_id uuid,
  p_project_id uuid,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL
)
RETURNS TABLE (
  seq integer,
  row_kind text,
  row_date date,
  item_id uuid,
  item_kind text,
  from_balance boolean,
  payment_id uuid,
  reference text,
  work_month_from date,
  work_month_to date,
  method text,
  debit numeric,
  credit numeric,
  balance numeric,
  credit_note_id uuid,
  credit_note_number text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH moves AS (
    SELECT 'invoice'::text AS row_kind, r.issue_date AS row_date, 0 AS ord, r.created_at,
           r.id AS item_id, r.kind AS item_kind, (r.opening_balance_id IS NOT NULL) AS from_balance,
           NULL::uuid AS payment_id, r.invoice_number AS reference,
           r.work_month_from, r.work_month_to, NULL::text AS method,
           r.total AS debit, 0::numeric AS credit, r.id AS tie,
           NULL::uuid AS credit_note_id, NULL::text AS credit_note_number
    FROM public.receivable_items r
    WHERE r.company_id = p_company_id
      AND r.project_id IS NOT DISTINCT FROM p_project_id
      AND NOT (r.kind = 'balance' AND r.total = 0)
    UNION ALL
    SELECT 'payment', p.paid_on, 1, p.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           p.id, r.invoice_number,
           NULL::date, NULL::date, p.method,
           0::numeric, a.amount, a.id,
           NULL::uuid, NULL::text
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE p.company_id = p_company_id
      AND p.project_id IS NOT DISTINCT FROM p_project_id
      AND p.status = 'posted'
    UNION ALL
    SELECT 'credit_note', n.issued_on, 1, n.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           NULL::uuid, r.invoice_number,
           NULL::date, NULL::date, NULL::text,
           0::numeric, n.amount, n.id,
           n.id, n.note_number
    FROM public.receivable_credit_notes n
    JOIN public.receivable_items r ON r.id = n.item_id
    WHERE n.company_id = p_company_id
      AND n.project_id IS NOT DISTINCT FROM p_project_id
      AND n.status = 'posted'
  ),
  opening AS (
    SELECT COALESCE(sum(m.debit - m.credit), 0)::numeric AS amount
    FROM moves m
    WHERE p_from IS NOT NULL AND m.row_date < p_from
  ),
  inside AS (
    SELECT m.*
    FROM moves m
    WHERE (p_from IS NULL OR m.row_date >= p_from)
      AND (p_to IS NULL OR m.row_date <= p_to)
  )
  SELECT x.seq, x.row_kind, x.row_date, x.item_id, x.item_kind, x.from_balance, x.payment_id, x.reference,
         x.work_month_from, x.work_month_to, x.method, x.debit, x.credit, x.balance,
         x.credit_note_id, x.credit_note_number
  FROM (
    SELECT 0 AS seq, 'opening'::text AS row_kind, p_from AS row_date, NULL::uuid AS item_id,
           NULL::text AS item_kind, false AS from_balance, NULL::uuid AS payment_id, NULL::text AS reference,
           NULL::date AS work_month_from, NULL::date AS work_month_to, NULL::text AS method,
           0::numeric AS debit, 0::numeric AS credit, o.amount AS balance,
           NULL::uuid AS credit_note_id, NULL::text AS credit_note_number
    FROM opening o
    UNION ALL
    SELECT (row_number() OVER w)::integer, i.row_kind, i.row_date, i.item_id, i.item_kind, i.from_balance,
           i.payment_id, i.reference, i.work_month_from, i.work_month_to, i.method, i.debit, i.credit,
           (SELECT o.amount FROM opening o)
             + sum(i.debit - i.credit) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
           i.credit_note_id, i.credit_note_number
    FROM inside i
    WINDOW w AS (ORDER BY i.row_date, i.ord, i.created_at, i.tie)
  ) x
  ORDER BY x.seq;
$$;

COMMENT ON FUNCTION public.receivable_statement(uuid, uuid, date, date) IS
  '0277, 0290: «كشف حساب» of a client + project (p_project_id NULL = the client''s «بدون مشروع»), ordered by seq: first the line «رصيد اول الفترة» (row_kind opening: what was owed before p_from, 0 without p_from), then by date the items (row_kind invoice: debit = total; a balance part has no reference; from_balance marks the invoices listed under an opening balance), the posted payments'' shares (row_kind payment: credit, the invoice it covered, the method) and the posted credit notes (row_kind credit_note: credit, the invoice it is on as reference, credit_note_id and credit_note_number), invoices before payments and notes on the same day, each with the running balance. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_statement(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_statement(uuid, uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
