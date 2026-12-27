-- ===========================================================================
-- 0302: «مديونيات العملاء» — one payment of the CLIENT over several projects
-- ===========================================================================
-- Owner 2026-12-27, «سوي السداد على مستوى العميل», after «مرات تجي حوالة
-- مقسمة على اكثر من فاتورة, والفواتير موزعة على اكثر من مشروع كيف بنسوي
-- السداد؟»:
--   - ONE payment = one amount the CLIENT sent. «تسجيل سداد» takes the amount
--     once and its invoices from ALL the client's lines (his projects and
--     «بدون مشروع»); «من الرصيد» stays a choice per line.
--   - «السدادات» shows the payment ONCE with its full amount and the lines
--     it covers; a project's page and its «كشف حساب» show that line's SHARE
--     only; the company's «كشف حساب» shows the payment once with its full
--     amount. Edit and void act on the whole payment (receivables.payments).
-- Until now (0276, 0290) every share of a payment had to sit on the
-- payment's own client + project (allocation_item_mismatch).
-- The same day, on the amount (owner «بالنسبة للسداد, مرات يكون مبلغ الحوالة
-- زايد ومايكون حق اي فاتورة, يعني نفس مشكلة الحسبة الي تزود هللات او ريالات
-- لكن حاليا البرنامج يرفض يكون زايد او ناقص», then «لا مو شرط يطلع المهم انها
-- تمشي, بس يوضح لي قبل ارفع انها زايدة او ناقصة»): the amount received may
-- differ from the sum of its shares by up to receivable_payment_tolerance()
-- (10.00 riyals, the lead's limit), over or under; beyond it
-- allocations_not_equal as before. This replaces his «يتوزع» rule of
-- 2026-12-22 (the shares equal the amount exactly) only inside the limit.
-- No column: the difference is the payment's amount minus its posted
-- shares. A client's balance follows the SHARES (the invoices closed),
-- never the difference: every reader below credits the client with the
-- shares; only «السدادات» (and the log) show the amount received, the
-- bank's figure.
--
-- What this changes
-- 0. receivable_payment_tolerance() (new, IMMUTABLE, 10.00): the limit,
--    defined once (src/lib/receivables.ts RECEIVABLE_PAYMENT_TOLERANCE
--    mirrors it). Internal: only the writers call it.
-- A. record_receivable_payment (0276, 0290; same arguments): the shares
--    may sit on any line of p_company_id. allocation_item_mismatch now
--    refuses only an item of ANOTHER client. p_project_id is the line the
--    dialog was opened from: checked to exist (invalid_project) and no
--    longer limiting the shares.
--    receivable_payments.project_id (decision between the two readings: it
--    keeps a real line, never a "several" marker, because NULL already
--    means «بدون مشروع»): the line of the payment's OLDEST share (issue
--    date, then id). For a payment on one line that is its line, exactly
--    what it was before. No reader groups by it any more (below); it stays
--    the line a payment row links to.
--    The log: one payment_recorded event per line the shares touch
--    («سجل الحساب» of every touched project shows it). A payment on ONE
--    line writes the one event it wrote before, payload unchanged; on
--    several lines each line's event carries the full amount, the line's
--    own items, and line_amount (that line's share) and lines (how many).
--    The amount and the sum of the shares may differ by up to the limit
--    (allocations_not_equal beyond it); each share still fits what
--    remains on its item (allocation_exceeds_remaining) and the amount
--    stays above zero.
-- B. update_receivable_payment (0284, 0290; same arguments): the same
--    rules for the new shares (the payment's client, the limit), project_id follows
--    the oldest new share, the events go per line of the old and new
--    shares together; one line before and after = the one event as before.
-- C. void_receivable_payment (0276; same arguments): one payment_voided
--    per line its shares touch; one line = the one event as before.
-- D. receivable_statement (0277, 0290; same columns): the payment rows are
--    read through the SHARE's item (r.company_id / r.project_id) instead
--    of the payment's company / project, so a project's statement shows
--    its share of a payment that also covers other lines. For every stored
--    payment the two are the same (every share sits on its payment's line,
--    0276's rule), so its rows do not change.
-- E. receivable_company_statement (0293): dropped and created again with
--    payment_lines appended: a payment is ONE row (credit = the sum of its
--    posted shares, NOT its amount when they differ), its reference the share's invoice number
--    (several: the numbers oldest first, joined), item_id / item_kind /
--    from_balance those of the share when there is one only (else NULL /
--    NULL / false), project_id the line when the shares sit on one line
--    (else NULL, with payment_lines > 1 saying so). Before, it showed one
--    row per share. The running balance after the row and the last balance
--    are what they were (the same credits on the same day, ord and
--    created_at), so issue_receivable_confirmation (0297), which sums
--    debit - credit, reads the same amount.
-- F. receivable_payment_list (0277; columns kept, four appended): each
--    share in `shares` also carries its project_id; appended: lines
--    [{project_id, project_name_ar, project_name_en, amount}] (the lines
--    its shares sit on, oldest first, with each line's share), line_count,
--    project_ids (uuid[], NULL kept for «بدون مشروع») for the project
--    filter, and lines_search (the lines' names, for the search box).
--
-- Readers checked and left (they already read a payment through its
-- shares' items, or never by project):
--   receivable_item_list (0290: paid / payments / last_paid_on per item),
--   receivable_project_list and receivable_client_list (0277; 0299, not
--   applied, replaces the client list only to append has_units_inside: not
--   touched here) — sums of the items, so a share counts on its own line
--   and «اخر سداد» per project is the last day of a share on that line;
--   receivable_allocation_list (0277: the lines under an invoice show the
--   share's amount; its project_id column stays the payment's stored line
--   and no screen reads it); receivables_board (0277: the last payment day
--   of all payments); receivable_company_balances (0282) and the 0295
--   check (per item); receivable_month_columns (0279: no payments);
--   receivable_items_guard (0290: per item); receivable_event_list (0277:
--   reads the events A-C write per line; the payload's amount is the
--   amount received); «المسدد هذا الشهر» on the screens (the payment list
--   per client: the amounts received, the bank's figure, unchanged).
--   With a difference: the item, project and client lists, the board's
--   figures, both statements, the opening balances' paid and «مصادقة حساب»
--   (0297 sums the statements) all count the SHARES; «السدادات», the log
--   and «المسدد هذا الشهر» show the amount received.
--
-- Stored rows: none is rewritten (no UPDATE of receivable_payments,
-- allocations or events), so no updated_at moves.
-- Locks as before: the payment row first (update, void), then the items in
-- id order.
--
-- The live screens after 0302 (applied before the new screens go up):
--   - «تسجيل سداد» lists one line's items and sends that line with shares
--     of that line only: the same row, shares and one event as before.
--   - «تعديل السداد» loads the payment's stored line (the line of all its
--     shares) and sends shares of it: the same as before.
--   - «الغاء السداد», the lists, the project page and its statement read
--     the same figures and rows (no stored payment crosses lines until the
--     new dialog records one).
--   - The company «كشف حساب» prints a payment over several invoices as ONE
--     row (amount = the payment, reference = the numbers) instead of one
--     row per invoice; the balances are the same.
--   - A payment over several lines (only the new dialog makes one) shows on
--     the live «السدادات» row under its oldest share's project, its full
--     amount, and on the live company statement with no project name.
--   - The live dialogs still require the shares to equal the amount in the
--     browser (their own check before the call), so the limit changes
--     nothing for them; only the new dialog sends a difference.
--
-- Rehearsal (the lead runs it, in one transaction that is rolled back, on
-- the linked database, off busy hours; nothing below runs from this file):
--   BEGIN;
--   -- 1. Before: every line's statement and figures, every payment.
--   CREATE TEMP TABLE b_stmt AS
--     SELECT l.company_id, l.project_id, s.*
--     FROM (SELECT DISTINCT company_id, project_id FROM public.receivable_items) l,
--          LATERAL public.receivable_statement(l.company_id, l.project_id) s;
--   CREATE TEMP TABLE b_comp AS
--     SELECT c.company_id, sum(s.debit - s.credit) AS due,
--            sum(s.credit) FILTER (WHERE s.row_kind = 'payment') AS paid
--     FROM (SELECT DISTINCT company_id FROM public.receivable_items) c,
--          LATERAL public.receivable_company_statement(c.company_id) s
--     GROUP BY c.company_id;
--   CREATE TEMP TABLE b_proj AS SELECT * FROM public.receivable_project_list;
--   CREATE TEMP TABLE b_client AS SELECT * FROM public.receivable_client_list;
--   CREATE TEMP TABLE b_pay AS
--     SELECT id, company_id, project_id, amount, status, shares, updated_at
--     FROM public.receivable_payment_list;
--   CREATE TEMP TABLE b_events AS SELECT count(*) AS n FROM public.receivable_events;
--   -- 2. Apply this file (\i or paste it).
--   -- 3. After = before (each must return 0 rows / true):
--   (SELECT * FROM b_stmt EXCEPT SELECT l.company_id, l.project_id, s.*
--      FROM (SELECT DISTINCT company_id, project_id FROM public.receivable_items) l,
--           LATERAL public.receivable_statement(l.company_id, l.project_id) s);
--   (SELECT * FROM b_proj EXCEPT SELECT * FROM public.receivable_project_list);
--   (SELECT * FROM b_client EXCEPT SELECT * FROM public.receivable_client_list);
--   SELECT b.* FROM b_comp b JOIN (
--       SELECT c.company_id, sum(s.debit - s.credit) AS due,
--              sum(s.credit) FILTER (WHERE s.row_kind = 'payment') AS paid
--       FROM (SELECT DISTINCT company_id FROM public.receivable_items) c,
--            LATERAL public.receivable_company_statement(c.company_id) s
--       GROUP BY c.company_id) a USING (company_id)
--     WHERE a.due IS DISTINCT FROM b.due OR a.paid IS DISTINCT FROM b.paid;
--   SELECT b.id FROM b_pay b JOIN public.receivable_payment_list p USING (id)
--     WHERE p.company_id <> b.company_id OR p.project_id IS DISTINCT FROM b.project_id
--        OR p.amount <> b.amount OR p.status <> b.status OR p.updated_at <> b.updated_at
--        OR (b.status = 'posted' AND (p.line_count <> 1
--            OR (p.lines -> 0 ->> 'amount')::numeric <> b.amount));
--   SELECT count(*) FROM public.receivable_payment_list
--     WHERE status = 'posted' AND line_count > 1;                             -- 0
--   -- 4. The test round (as an admin: SELECT set_config('request.jwt.claims',
--   --    json_build_object('sub', '<admin uuid>', 'role', 'authenticated')::text, true);
--   --    SET LOCAL ROLE authenticated;), on one client C with two lines A, B
--   --    that each have an open item (iA, iB) and an item iX of ANOTHER client:
--   --  a. SELECT public.record_receivable_payment(C, A, 30, current_date, 'transfer',
--   --       'R-1', NULL, '[{"item_id":"iA","amount":10},{"item_id":"iB","amount":20}]');
--   --     -> one payment, project_id = the line of the older of iA / iB,
--   --        two events (A: line_amount 10, B: line_amount 20, amount 30);
--   --     receivable_statement(C, A) shows a 10 credit, (C, B) a 20 credit;
--   --     receivable_company_statement(C) shows ONE 30 row, payment_lines 2;
--   --     receivable_payment_list: line_count 2, lines A 10 / B 20.
--   --  b. update_receivable_payment(<a>, 25, ..., '[{"item_id":"iA","amount":5},
--   --       {"item_id":"iB","amount":20}]') -> true, A shows 5, two
--   --       payment_updated events (A: line_amount 5, old_line_amount 10).
--   --  c. void_receivable_payment(<a>, 'تجربة') -> two payment_voided events;
--   --     both statements lose the credit; the item lists open again.
--   --  d. record_receivable_payment(C, A, 10, ..., '[{"item_id":"iX","amount":10}]')
--   --     -> allocation_item_mismatch (another client).
--   --  e. A live-style call: record_receivable_payment(C, A, 10, ..., shares of
--   --     A only) -> project_id A, ONE event on A whose payload has no
--   --     line_amount / lines (the keys of before), the same rows as before
--   --     in both statements (one row per share and per payment).
--   --  f. Over by 0.75: record_receivable_payment(C, A, 100.75, ..., one
--   --     share of 100.00 on an item with 100.00 left) -> passes; the item
--   --     is paid; receivable_statement(C, A) and the company statement
--   --     credit 100.00; receivable_project_list / client_list paid +100.00;
--   --     receivable_payment_list amount 100.75.
--   --  g. Under by 0.60, closed in full: record_receivable_payment(C, A, 99.40,
--   --     ..., one share of 100.00 on an item with 100.00 left) -> passes; the
--   --     item is paid; the statements credit 100.00; the list shows 99.40.
--   --  h. Beyond the limit: amount 100.00 with shares of 89.99 (or 110.01)
--   --     -> allocations_not_equal; update_receivable_payment likewise.
--   --  i. The balance follows the shares: for the client of f and g, the
--   --     last balance of receivable_company_statement equals
--   --     sum(receivable_item_list.remaining) of the client.
--   ROLLBACK;
-- ===========================================================================

-- ===========================================================================
-- 0. The limit of a difference between the amount and its shares
-- ===========================================================================
CREATE FUNCTION public.receivable_payment_tolerance()
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT 10.00::numeric(14, 2);
$$;

COMMENT ON FUNCTION public.receivable_payment_tolerance() IS
  '0302: the most a payment''s amount may differ from the sum of its shares, over or under (10.00 riyals; owner 2026-12-27 «المهم انها تمشي, بس يوضح لي قبل ارفع انها زايدة او ناقصة», the limit the lead''s). Mirrored by RECEIVABLE_PAYMENT_TOLERANCE in src/lib/receivables.ts. Internal: called by record_receivable_payment and update_receivable_payment.';

REVOKE ALL ON FUNCTION public.receivable_payment_tolerance() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- A. «تسجيل سداد» over the client's lines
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
  v_project uuid;
  v_lines integer;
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
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END;
    IF v_item_id IS NULL OR v_share IS NULL OR v_share <= 0 OR v_item_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_item_id;
    v_shares := v_shares || v_share;
  END LOOP;

  -- The items, locked in id order: they belong to this client (any of his
  -- lines, 0302) and each share fits what remains on it.
  FOR v_item IN
    SELECT * FROM public.receivable_items r
    WHERE r.id = ANY (v_ids)
    ORDER BY r.id
    FOR UPDATE
  LOOP
    IF v_item.company_id <> p_company_id THEN
      RAISE EXCEPTION 'allocation_item_mismatch'
        USING ERRCODE = '55000',
              DETAIL = 'item=' || v_item.id,
              HINT = 'Every invoice of a payment belongs to its client.';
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
  -- 0302: a difference up to the limit, over or under, passes.
  IF abs(v_amount - v_sum) > public.receivable_payment_tolerance() THEN
    RAISE EXCEPTION 'allocations_not_equal'
      USING ERRCODE = '22023',
            DETAIL = 'limit=' || public.receivable_payment_tolerance(),
            HINT = 'The shares must add up to the amount received, within the limit.';
  END IF;

  -- The payment's line: its oldest share's (one line: that line).
  SELECT r.project_id INTO v_project
  FROM public.receivable_items r
  WHERE r.id = ANY (v_ids)
  ORDER BY r.issue_date, r.id
  LIMIT 1;
  SELECT count(DISTINCT COALESCE(r.project_id::text, '')) INTO v_lines
  FROM public.receivable_items r
  WHERE r.id = ANY (v_ids);

  INSERT INTO public.receivable_payments (
    company_id, project_id, amount, paid_on, method, reference, note, created_by
  ) VALUES (
    p_company_id, v_project, v_amount, p_paid_on, p_method, v_reference, v_note, auth.uid()
  )
  RETURNING id INTO v_id;

  INSERT INTO public.receivable_payment_allocations (payment_id, item_id, amount)
  SELECT v_id, x.item_id, x.amount
  FROM unnest(v_ids, v_shares) AS x(item_id, amount)
  ORDER BY x.item_id;

  IF v_lines = 1 THEN
    -- One line: the one event of before.
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    VALUES (p_company_id, v_project, 'payment_recorded', v_id,
            jsonb_build_object('amount', v_amount, 'method', p_method, 'paid_on', p_paid_on,
                               'reference', v_reference, 'items', v_numbers),
            auth.uid());
  ELSE
    -- Several lines: one event per line, with the line's items and share.
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    SELECT p_company_id, l.project_id, 'payment_recorded', v_id,
           jsonb_build_object('amount', v_amount, 'method', p_method, 'paid_on', p_paid_on,
                              'reference', v_reference, 'items', l.items,
                              'line_amount', l.line_amount, 'lines', v_lines),
           auth.uid()
    FROM (
      SELECT r.project_id,
             sum(a.amount)::numeric(14, 2) AS line_amount,
             jsonb_agg(jsonb_build_object('item_id', r.id, 'kind', r.kind,
                                          'number', r.invoice_number, 'amount', a.amount)
                       ORDER BY r.id) AS items,
             min(r.issue_date) AS first_day
      FROM public.receivable_payment_allocations a
      JOIN public.receivable_items r ON r.id = a.item_id
      WHERE a.payment_id = v_id
      GROUP BY r.project_id
    ) l
    ORDER BY l.first_day, l.project_id NULLS LAST;
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) IS
  '0276, 0290, 0302: «تسجيل سداد» — one amount the CLIENT sent (invalid_amount) on a day up to the Saudi today (invalid_payment_date), method transfer / cheque / cash (invalid_method), reference ≤ 100 (invalid_reference), note (invalid_note), spread over one or more items p_allocations = [{item_id, amount}] (invalid_allocations: empty, repeated, unknown or a share ≤ 0) of ANY line of the client (his projects and «بدون مشروع»; an item of another client: allocation_item_mismatch with DETAIL item=<id>), each share at most the item''s remaining after its posted payments and credit notes (allocation_exceeds_remaining), the shares adding up to the amount within receivable_payment_tolerance(), over or under (allocations_not_equal beyond it, DETAIL limit=<limit>; 0302: no credit is kept, the client is credited with the shares). p_project_id is the line the dialog was opened from (invalid_project when unknown) and does not limit the shares; the stored project_id is the line of the oldest share (issue date, id). The items are locked in id order. Events payment_recorded: one on a payment of one line (as before 0302), else one per line with that line''s items, line_amount and lines. Needs receivables.payments. Returns the payment id.';

REVOKE ALL ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) TO authenticated;

-- ===========================================================================
-- B. «تعديل السداد» over the client's lines
-- ===========================================================================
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
  v_project uuid;
  v_old_shares jsonb;
  v_lines integer;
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

  -- Each new item: of the payment's client (any of his lines, 0302), the
  -- share at most what remains on it with this payment's own share given
  -- back.
  FOR v_item IN
    SELECT * FROM public.receivable_items r
    WHERE r.id = ANY (v_ids)
    ORDER BY r.id
  LOOP
    IF v_item.company_id <> v_old.company_id THEN
      RAISE EXCEPTION 'allocation_item_mismatch'
        USING ERRCODE = '55000',
              DETAIL = 'item=' || v_item.id,
              HINT = 'Every invoice of a payment belongs to its client.';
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
  -- 0302: a difference up to the limit, over or under, passes.
  IF abs(v_amount - v_sum) > public.receivable_payment_tolerance() THEN
    RAISE EXCEPTION 'allocations_not_equal'
      USING ERRCODE = '22023',
            DETAIL = 'limit=' || public.receivable_payment_tolerance(),
            HINT = 'The shares must add up to the amount received, within the limit.';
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

  -- The old shares with their lines, for the events per line.
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'item_id', r.id, 'kind', r.kind, 'number', r.invoice_number, 'amount', a.amount,
           'project_id', r.project_id, 'issue_date', r.issue_date)), '[]'::jsonb)
  INTO v_old_shares
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p_payment_id;

  -- The payment's line: its oldest new share's.
  SELECT r.project_id INTO v_project
  FROM public.receivable_items r
  WHERE r.id = ANY (v_ids)
  ORDER BY r.issue_date, r.id
  LIMIT 1;

  UPDATE public.receivable_payments
  SET amount = v_amount,
      paid_on = p_paid_on,
      method = p_method,
      reference = v_reference,
      note = v_note,
      project_id = v_project
  WHERE id = p_payment_id;

  DELETE FROM public.receivable_payment_allocations a WHERE a.payment_id = p_payment_id;
  INSERT INTO public.receivable_payment_allocations (payment_id, item_id, amount)
  SELECT p_payment_id, x.item_id, x.amount
  FROM unnest(v_ids, v_shares) AS x(item_id, amount)
  ORDER BY x.item_id;

  -- The lines of the old and the new shares together.
  WITH touched AS (
    SELECT (s ->> 'project_id')::uuid AS project_id
    FROM jsonb_array_elements(v_old_shares) s
    UNION
    SELECT r.project_id FROM public.receivable_items r WHERE r.id = ANY (v_ids)
  )
  SELECT count(*) INTO v_lines FROM touched;

  IF v_lines = 1 THEN
    -- One line before and after: the one event of before.
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    VALUES (v_old.company_id, v_project, 'payment_updated', p_payment_id,
            jsonb_build_object('amount', v_amount, 'old_amount', v_old.amount,
                               'paid_on', p_paid_on, 'old_paid_on', v_old.paid_on,
                               'method', p_method, 'old_method', v_old.method,
                               'reference', v_reference, 'old_reference', v_old.reference,
                               'items', v_items, 'old_items', v_old_items),
            auth.uid());
  ELSE
    -- One event per line, each with that line's new and old items.
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    SELECT v_old.company_id, l.project_id, 'payment_updated', p_payment_id,
           jsonb_build_object('amount', v_amount, 'old_amount', v_old.amount,
                              'paid_on', p_paid_on, 'old_paid_on', v_old.paid_on,
                              'method', p_method, 'old_method', v_old.method,
                              'reference', v_reference, 'old_reference', v_old.reference,
                              'items', COALESCE(n.items, '[]'::jsonb),
                              'old_items', COALESCE(o.items, '[]'::jsonb),
                              'line_amount', COALESCE(n.line_amount, 0),
                              'old_line_amount', COALESCE(o.line_amount, 0),
                              'lines', v_lines),
           auth.uid()
    FROM (
      SELECT DISTINCT x.project_id
      FROM (
        SELECT (s ->> 'project_id')::uuid AS project_id FROM jsonb_array_elements(v_old_shares) s
        UNION ALL
        SELECT r.project_id FROM public.receivable_items r WHERE r.id = ANY (v_ids)
      ) x
    ) l
    LEFT JOIN (
      SELECT r.project_id,
             sum(a.amount)::numeric(14, 2) AS line_amount,
             jsonb_agg(jsonb_build_object('item_id', r.id, 'kind', r.kind,
                                          'number', r.invoice_number, 'amount', a.amount)
                       ORDER BY r.id) AS items
      FROM public.receivable_payment_allocations a
      JOIN public.receivable_items r ON r.id = a.item_id
      WHERE a.payment_id = p_payment_id
      GROUP BY r.project_id
    ) n ON n.project_id IS NOT DISTINCT FROM l.project_id
    LEFT JOIN (
      SELECT (s ->> 'project_id')::uuid AS project_id,
             sum((s ->> 'amount')::numeric)::numeric(14, 2) AS line_amount,
             jsonb_agg(s - 'project_id' - 'issue_date'
                       ORDER BY (s ->> 'issue_date')::date, (s ->> 'item_id')::uuid) AS items
      FROM jsonb_array_elements(v_old_shares) s
      GROUP BY (s ->> 'project_id')::uuid
    ) o ON o.project_id IS NOT DISTINCT FROM l.project_id
    ORDER BY l.project_id NULLS LAST;
  END IF;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) IS
  '0284, 0290, 0302: «تعديل السداد» — a posted client payment (receivable_payment_not_found; payment_already_voided) gets a new amount, day, method, reference, note and spread over items of ANY line of its client (another client: allocation_item_mismatch with DETAIL item=<id>), with the tokens of record_receivable_payment (the shares within receivable_payment_tolerance() of the amount, allocations_not_equal beyond it); its own shares count back while a share is checked against its item''s remaining after its posted payments and credit notes (allocation_exceeds_remaining, DETAIL item=<id>). The stored project_id follows the oldest new share. The payment row is locked, then its old and new items in id order. A save that changes nothing writes nothing and returns false; otherwise events payment_updated {amount, old_amount, paid_on, old_paid_on, method, old_method, reference, old_reference, items, old_items}: one when the old and new shares sit on one line (as before 0302), else one per line of either with that line''s items, old_items, line_amount, old_line_amount and lines; and true. The file is left to set_receivable_payment_file. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb) TO authenticated;

-- ===========================================================================
-- C. «الغاء السداد»: the log of every line it touched
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.void_receivable_payment(p_payment_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_payments%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
  v_lines integer;
BEGIN
  PERFORM public.assert_receivables_payments();

  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.receivable_payments p WHERE p.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_payment_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'payment_already_voided' USING ERRCODE = '55000';
  END IF;

  UPDATE public.receivable_payments
  SET status = 'voided',
      void_reason = v_reason,
      voided_by = auth.uid(),
      voided_at = now()
  WHERE id = p_payment_id;

  SELECT count(DISTINCT COALESCE(r.project_id::text, '')) INTO v_lines
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p_payment_id;

  IF v_lines <= 1 THEN
    -- One line: the one event of before.
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    VALUES (v_old.company_id, v_old.project_id, 'payment_voided', p_payment_id,
            jsonb_build_object('amount', v_old.amount, 'reason', v_reason, 'paid_on', v_old.paid_on),
            auth.uid());
  ELSE
    INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
    SELECT v_old.company_id, l.project_id, 'payment_voided', p_payment_id,
           jsonb_build_object('amount', v_old.amount, 'reason', v_reason, 'paid_on', v_old.paid_on,
                              'line_amount', l.line_amount, 'lines', v_lines),
           auth.uid()
    FROM (
      SELECT r.project_id, sum(a.amount)::numeric(14, 2) AS line_amount, min(r.issue_date) AS first_day
      FROM public.receivable_payment_allocations a
      JOIN public.receivable_items r ON r.id = a.item_id
      WHERE a.payment_id = p_payment_id
      GROUP BY r.project_id
    ) l
    ORDER BY l.first_day, l.project_id NULLS LAST;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.void_receivable_payment(uuid, text) IS
  '0276, 0302: voids a posted client payment with a reason (reason_required; payment_already_voided; receivable_payment_not_found); its shares no longer count, so the invoices it covered open again. The row and its file stay. Events payment_voided {amount, reason, paid_on}: one on a payment of one line (as before 0302), else one per line its shares touch with line_amount and lines. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.void_receivable_payment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_receivable_payment(uuid, text) TO authenticated;

-- ===========================================================================
-- D. A project's «كشف حساب»: a payment's share on this line
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.receivable_statement(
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
    -- 0302: the share's item decides the line, not the payment's.
    SELECT 'payment', p.paid_on, 1, p.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           p.id, r.invoice_number,
           NULL::date, NULL::date, p.method,
           0::numeric, a.amount, a.id,
           NULL::uuid, NULL::text
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE r.company_id = p_company_id
      AND r.project_id IS NOT DISTINCT FROM p_project_id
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
  '0277, 0290, 0302: «كشف حساب» of a client + project (p_project_id NULL = the client''s «بدون مشروع»), ordered by seq: first the line «رصيد اول الفترة» (row_kind opening: what was owed before p_from, 0 without p_from), then by date the items (row_kind invoice: debit = total; a balance part has no reference; from_balance marks the invoices listed under an opening balance), the posted payments'' shares on this line''s items (row_kind payment: credit = the share, the invoice it covered, the method; 0302: a payment over several lines shows here its share on this line only), and the posted credit notes (row_kind credit_note: credit, the invoice it is on as reference, credit_note_id and credit_note_number), invoices before payments and notes on the same day, each with the running balance. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_statement(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_statement(uuid, uuid, date, date) TO authenticated;

-- ===========================================================================
-- E. The company's «كشف حساب»: a payment once, with its full amount
-- ===========================================================================
DROP FUNCTION public.receivable_company_statement(uuid, date, date);

CREATE FUNCTION public.receivable_company_statement(
  p_company_id uuid,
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
  credit_note_number text,
  project_id uuid,
  payment_lines integer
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
           NULL::uuid AS credit_note_id, NULL::text AS credit_note_number,
           r.project_id, NULL::integer AS payment_lines
    FROM public.receivable_items r
    WHERE r.company_id = p_company_id
      AND NOT (r.kind = 'balance' AND r.total = 0)
    UNION ALL
    -- 0302: one row per payment, its posted shares summed.
    SELECT 'payment', p.paid_on, 1, p.created_at,
           CASE WHEN count(*) = 1 THEN (array_agg(r.id))[1] END,
           CASE WHEN count(*) = 1 THEN (array_agg(r.kind))[1] END,
           CASE WHEN count(*) = 1 THEN (array_agg(r.opening_balance_id IS NOT NULL))[1] ELSE false END,
           p.id,
           CASE WHEN count(*) = 1 THEN (array_agg(r.invoice_number))[1]
                ELSE string_agg(r.invoice_number, '، ' ORDER BY r.issue_date, r.id) END,
           NULL::date, NULL::date, p.method,
           0::numeric, sum(a.amount), (array_agg(a.id ORDER BY a.id))[1],
           NULL::uuid, NULL::text,
           CASE WHEN count(DISTINCT COALESCE(r.project_id::text, '')) = 1
                THEN (array_agg(r.project_id))[1] END,
           count(DISTINCT COALESCE(r.project_id::text, ''))::integer
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE r.company_id = p_company_id
      AND p.status = 'posted'
    GROUP BY p.id
    UNION ALL
    SELECT 'credit_note', n.issued_on, 1, n.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           NULL::uuid, r.invoice_number,
           NULL::date, NULL::date, NULL::text,
           0::numeric, n.amount, n.id,
           n.id, n.note_number,
           r.project_id, NULL::integer
    FROM public.receivable_credit_notes n
    JOIN public.receivable_items r ON r.id = n.item_id
    WHERE n.company_id = p_company_id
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
         x.credit_note_id, x.credit_note_number, x.project_id, x.payment_lines
  FROM (
    SELECT 0 AS seq, 'opening'::text AS row_kind, p_from AS row_date, NULL::uuid AS item_id,
           NULL::text AS item_kind, false AS from_balance, NULL::uuid AS payment_id, NULL::text AS reference,
           NULL::date AS work_month_from, NULL::date AS work_month_to, NULL::text AS method,
           0::numeric AS debit, 0::numeric AS credit, o.amount AS balance,
           NULL::uuid AS credit_note_id, NULL::text AS credit_note_number, NULL::uuid AS project_id,
           NULL::integer AS payment_lines
    FROM opening o
    UNION ALL
    SELECT (row_number() OVER w)::integer, i.row_kind, i.row_date, i.item_id, i.item_kind, i.from_balance,
           i.payment_id, i.reference, i.work_month_from, i.work_month_to, i.method, i.debit, i.credit,
           (SELECT o.amount FROM opening o)
             + sum(i.debit - i.credit) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
           i.credit_note_id, i.credit_note_number, i.project_id, i.payment_lines
    FROM inside i
    WINDOW w AS (ORDER BY i.row_date, i.ord, i.created_at, i.tie)
  ) x
  ORDER BY x.seq;
$$;

COMMENT ON FUNCTION public.receivable_company_statement(uuid, date, date) IS
  '0293, 0302: «كشف حساب» of a whole company: every line of it (its projects and «بدون مشروع») in one ledger, with the order and running balance of receivable_statement plus project_id of each row (NULL = «بدون مشروع»; NULL on the opening row). Ordered by seq: «رصيد اول الفترة» (row_kind opening: what was owed before p_from, 0 without p_from), then by date the items (invoice: debit = total), the posted payments (payment: ONE row per payment since 0302, credit = the sum of its posted shares, which is what the client is credited with even when the amount received differs from it within receivable_payment_tolerance(); reference = its invoice''s number, or the numbers oldest first joined with «، »; item_id / item_kind / from_balance of its share when it has one, else NULL / NULL / false; project_id its line when its shares sit on one line, else NULL; payment_lines = how many lines its shares sit on, NULL on other rows) and the posted credit notes (credit_note: credit), invoices before payments and notes on the same day. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_company_statement(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_company_statement(uuid, date, date) TO authenticated;

-- ===========================================================================
-- F. «السدادات»: a payment once, with the lines it covers
-- ===========================================================================
CREATE OR REPLACE VIEW public.receivable_payment_list
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  p.project_id,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  p.amount,
  p.paid_on,
  p.method,
  p.reference,
  p.note,
  p.status,
  p.void_reason,
  p.voided_at,
  p.file_path,
  p.file_name,
  p.file_size,
  p.file_type,
  p.created_by,
  pn.full_name AS created_by_name,
  p.created_at,
  COALESCE(s.shares, '[]'::jsonb) AS shares,
  -- 0302 (appended: a view keeps its columns' order).
  COALESCE(ln.lines, '[]'::jsonb) AS lines,
  COALESCE(ln.line_count, 0) AS line_count,
  COALESCE(ln.project_ids, '{}'::uuid[]) AS project_ids,
  ln.lines_search
FROM public.receivable_payments p
JOIN public.companies co ON co.id = p.company_id
LEFT JOIN public.projects pr ON pr.id = p.project_id
LEFT JOIN public.profile_names pn ON pn.id = p.created_by
LEFT JOIN LATERAL (
  SELECT jsonb_agg(
           jsonb_build_object('item_id', a.item_id, 'kind', r.kind, 'number', r.invoice_number,
                              'issue_date', r.issue_date, 'amount', a.amount,
                              'project_id', r.project_id)
           ORDER BY r.issue_date, r.id
         ) AS shares
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p.id
) s ON true
LEFT JOIN LATERAL (
  SELECT jsonb_agg(
           jsonb_build_object('project_id', l.project_id, 'project_name_ar', l.name_ar,
                              'project_name_en', l.name_en, 'amount', l.amount)
           ORDER BY l.first_day, l.project_id NULLS LAST
         ) AS lines,
         count(*)::integer AS line_count,
         array_agg(l.project_id ORDER BY l.first_day, l.project_id NULLS LAST) AS project_ids,
         string_agg(concat_ws(' ', l.name_ar, l.name_en), ' ') AS lines_search
  FROM (
    SELECT r.project_id, min(lp.name_ar) AS name_ar, min(lp.name_en) AS name_en,
           sum(a.amount)::numeric(14, 2) AS amount, min(r.issue_date) AS first_day
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_items r ON r.id = a.item_id
    LEFT JOIN public.projects lp ON lp.id = r.project_id
    WHERE a.payment_id = p.id
    GROUP BY r.project_id
  ) l
) ln ON true;

COMMENT ON VIEW public.receivable_payment_list IS
  '0277, 0302: each client payment with the client, the stored line (project_id and its names: the line of its oldest share, 0302), its fields, status, file, creator and its shares [{item_id, kind, number, issue_date, amount, project_id}] oldest first; appended by 0302: lines [{project_id, project_name_ar, project_name_en, amount}] (the lines its shares sit on, oldest first, each with its share; project_id NULL = «بدون مشروع»), line_count, project_ids (for the project filter) and lines_search (the lines'' names). security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_payment_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_payment_list TO authenticated;

-- ===========================================================================
-- G. Self-checks
-- ===========================================================================
DO $$
BEGIN
  IF public.receivable_payment_tolerance() <> 10.00
     OR has_function_privilege('authenticated', 'public.receivable_payment_tolerance()', 'EXECUTE') THEN
    RAISE EXCEPTION '0302: the payment limit is wrong';
  END IF;
  IF to_regprocedure('public.receivable_company_statement(uuid, date, date)') IS NULL
     OR to_regprocedure('public.receivable_statement(uuid, uuid, date, date)') IS NULL THEN
    RAISE EXCEPTION '0302: a statement function is missing';
  END IF;
  IF has_function_privilege('anon', 'public.receivable_company_statement(uuid, date, date)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.receivable_company_statement(uuid, date, date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.update_receivable_payment(uuid, numeric, date, text, text, text, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.void_receivable_payment(uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '0302: the grants are wrong';
  END IF;
  -- Every stored posted payment sits on one line, its stored one (0276's
  -- rule; receivable_items_guard keeps a covered item on its line): the
  -- readers above give it the rows and figures it had. (A voided one's
  -- item may have moved since; no reader counts a voided payment.)
  IF EXISTS (
    SELECT 1
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE p.status = 'posted'
      AND (r.company_id <> p.company_id
           OR r.project_id IS DISTINCT FROM p.project_id)
  ) THEN
    RAISE EXCEPTION '0302: a stored share sits off its payment''s line';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.receivable_payment_list l
    WHERE l.status = 'posted'
      AND (l.line_count > 1
           OR (l.line_count = 1 AND (l.project_ids)[1] IS DISTINCT FROM l.project_id))
  ) THEN
    RAISE EXCEPTION '0302: receivable_payment_list reads a stored payment off its line';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
