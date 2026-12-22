-- ===========================================================================
-- 0277: «مديونيات العملاء» — the readers (lists, board, statement)
-- ===========================================================================
-- Over the 0276 tables, every reader SECURITY INVOKER: the tables' RLS
-- (receivables.view) decides the rows.
--
--   - receivable_late_days(): 30, ONE setting for all (a proposal built as
--     drawn: «المهلة 30 يوم بداية، ونقدر نغيرها بعدين»). An item is
--     «متاخرة» when something remains on it and its age (Saudi today minus
--     the issue date) is above it; «متاخرة» wins over «مسددة جزئيا».
--   - receivable_item_list: one row per item with its paid, remaining, age
--     and status (unpaid / partial / late / paid), the client and project
--     names, for the «الفواتير» tab, the client + project page and the
--     payment picker.
--   - receivable_project_list / receivable_client_list: the «العملاء» tab
--     (each client, then his projects and his «بدون مشروع» line).
--   - receivable_allocation_list: each share of a payment, for the payment
--     lines under an invoice; receivable_payment_list: each payment with its
--     shares; receivable_event_list: «سجل الحساب» with the actor's name.
--   - receivables_board(): the «لوحة» figures in one call.
--   - receivable_statement(company, project, from, to): «كشف حساب» — the
--     opening line «رصيد اول الفترة», the invoices (debit) and the payment
--     shares (credit) by date, with the running balance.
--
-- Apply 0276 first. No data statement.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*), sum(remaining) FROM public.receivable_item_list;
--   SELECT public.receivables_board();
--   SELECT * FROM public.receivable_client_list ORDER BY remaining DESC LIMIT 5;
-- ===========================================================================

CREATE FUNCTION public.receivable_late_days()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT 30;
$$;

COMMENT ON FUNCTION public.receivable_late_days() IS
  '0277: the days after its issue date past which an item with a remaining amount is «متاخرة» (30, one setting for all). src/lib/receivables.ts mirrors it.';

REVOKE ALL ON FUNCTION public.receivable_late_days() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_late_days() TO authenticated;

-- ===========================================================================
-- 1. The items
-- ===========================================================================
CREATE VIEW public.receivable_item_list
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
  (r.total - pa.paid)::numeric(14, 2) AS remaining,
  (public.saudi_today() - r.issue_date) AS age_days,
  CASE
    WHEN r.total - pa.paid <= 0 THEN 'paid'
    WHEN public.saudi_today() - r.issue_date > public.receivable_late_days() THEN 'late'
    WHEN pa.paid > 0 THEN 'partial'
    ELSE 'unpaid'
  END AS status,
  (r.total - pa.paid > 0) AS is_open,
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
  concat_ws(' ', r.invoice_number, co.name_ar, co.name_en, pr.name_ar, pr.name_en) AS search_text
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
LEFT JOIN public.profile_names pn ON pn.id = r.created_by
-- An opening balance listed in full has no part left of its own.
WHERE NOT (r.kind = 'balance' AND r.total = 0);

COMMENT ON VIEW public.receivable_item_list IS
  '0277: one row per receivable item (sales / old / balance; a balance listed in full is left out): the client and project names, number, issue date, «شهر الاعمال», amounts, paid (posted shares), remaining, age_days (Saudi today minus the issue date), status (paid when nothing remains; late when the age is above receivable_late_days(); partial; unpaid), is_open, the count and last day of its posted payments, the note, file, creator and search_text. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_item_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_item_list TO authenticated;

-- ===========================================================================
-- 2. The projects and the clients
-- ===========================================================================
CREATE VIEW public.receivable_project_list
WITH (security_invoker = true)
AS
SELECT
  i.company_id,
  min(i.company_name_ar) AS company_name_ar,
  min(i.company_name_en) AS company_name_en,
  i.project_id,
  min(i.project_name_ar) AS project_name_ar,
  min(i.project_name_en) AS project_name_en,
  count(*) FILTER (WHERE i.kind <> 'balance')::integer AS invoices,
  count(*) FILTER (WHERE i.kind = 'old')::integer AS old_invoices,
  bool_or(i.kind = 'balance') AS has_balance,
  sum(i.total)::numeric(14, 2) AS total,
  sum(i.paid)::numeric(14, 2) AS paid,
  sum(i.remaining)::numeric(14, 2) AS remaining,
  COALESCE(sum(i.remaining) FILTER (WHERE i.status = 'late'), 0)::numeric(14, 2) AS overdue,
  count(*) FILTER (WHERE i.status = 'late')::integer AS late_items,
  count(*) FILTER (WHERE i.is_open)::integer AS open_items,
  count(*) FILTER (WHERE i.status = 'paid' AND i.kind <> 'balance')::integer AS paid_invoices,
  max(i.age_days) FILTER (WHERE i.is_open) AS oldest_open_age,
  (array_agg(i.invoice_number ORDER BY i.issue_date, i.id) FILTER (WHERE i.is_open))[1] AS oldest_open_number,
  max(i.last_paid_on) AS last_paid_on,
  concat_ws(' ', min(i.company_name_ar), min(i.company_name_en), min(i.project_name_ar), min(i.project_name_en)) AS search_text
FROM public.receivable_item_list i
GROUP BY i.company_id, i.project_id;

COMMENT ON VIEW public.receivable_project_list IS
  '0277: one row per client + project (project NULL = the client''s «بدون مشروع» line): invoice counts (all, typed, paid), whether an opening balance part shows, total, paid, remaining, overdue (the remaining of late items) with its count, open items, the oldest open item''s age and number, the last payment day. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_project_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_project_list TO authenticated;

CREATE VIEW public.receivable_client_list
WITH (security_invoker = true)
AS
SELECT
  p.company_id,
  min(p.company_name_ar) AS company_name_ar,
  min(p.company_name_en) AS company_name_en,
  count(*) FILTER (WHERE p.project_id IS NOT NULL)::integer AS projects,
  bool_or(p.project_id IS NULL) AS has_no_project,
  sum(p.invoices)::integer AS invoices,
  sum(p.total)::numeric(14, 2) AS total,
  sum(p.paid)::numeric(14, 2) AS paid,
  sum(p.remaining)::numeric(14, 2) AS remaining,
  sum(p.overdue)::numeric(14, 2) AS overdue,
  sum(p.late_items)::integer AS late_items,
  sum(p.open_items)::integer AS open_items,
  max(p.oldest_open_age) AS oldest_open_age,
  max(p.last_paid_on) AS last_paid_on,
  concat_ws(' ', min(p.company_name_ar), min(p.company_name_en),
            string_agg(concat_ws(' ', p.project_name_ar, p.project_name_en), ' ')) AS search_text
FROM public.receivable_project_list p
GROUP BY p.company_id;

COMMENT ON VIEW public.receivable_client_list IS
  '0277: one row per client: his projects (and whether a «بدون مشروع» line shows), invoices, total, paid, remaining, overdue, late and open items, the oldest open age, the last payment day; search_text covers his projects. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_client_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_client_list TO authenticated;

-- ===========================================================================
-- 3. Payments, their shares and the account log
-- ===========================================================================
CREATE VIEW public.receivable_allocation_list
WITH (security_invoker = true)
AS
SELECT
  a.id,
  a.item_id,
  a.payment_id,
  a.amount,
  p.company_id,
  p.project_id,
  p.amount AS payment_amount,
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
  p.created_at
FROM public.receivable_payment_allocations a
JOIN public.receivable_payments p ON p.id = a.payment_id;

COMMENT ON VIEW public.receivable_allocation_list IS
  '0277: each share of a client payment with its payment''s day, method, reference, note, status (posted / voided with its reason) and transfer file, for the payment lines under an invoice. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_allocation_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_allocation_list TO authenticated;

CREATE VIEW public.receivable_payment_list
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
  COALESCE(s.shares, '[]'::jsonb) AS shares
FROM public.receivable_payments p
JOIN public.companies co ON co.id = p.company_id
LEFT JOIN public.projects pr ON pr.id = p.project_id
LEFT JOIN public.profile_names pn ON pn.id = p.created_by
LEFT JOIN LATERAL (
  SELECT jsonb_agg(
           jsonb_build_object('item_id', a.item_id, 'kind', r.kind, 'number', r.invoice_number,
                              'issue_date', r.issue_date, 'amount', a.amount)
           ORDER BY r.issue_date, r.id
         ) AS shares
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_items r ON r.id = a.item_id
  WHERE a.payment_id = p.id
) s ON true;

COMMENT ON VIEW public.receivable_payment_list IS
  '0277: each client payment with the client and project names, its fields, status, file, creator and its shares [{item_id, kind, number, issue_date, amount}] oldest first. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_payment_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_payment_list TO authenticated;

CREATE VIEW public.receivable_event_list
WITH (security_invoker = true)
AS
SELECT
  e.id,
  e.company_id,
  e.project_id,
  e.event_type,
  e.item_id,
  e.opening_balance_id,
  e.payment_id,
  e.payload,
  e.actor_id,
  pn.full_name AS actor_name,
  e.created_at
FROM public.receivable_events e
LEFT JOIN public.profile_names pn ON pn.id = e.actor_id;

COMMENT ON VIEW public.receivable_event_list IS
  '0277: «سجل الحساب» — the receivables log with the actor''s name. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_event_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_event_list TO authenticated;

-- ===========================================================================
-- 4. The board
-- ===========================================================================
CREATE FUNCTION public.receivables_board()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH items AS (
    SELECT * FROM public.receivable_item_list
  ),
  bands AS (
    SELECT b.band, b.low,
           COALESCE(sum(i.remaining), 0)::numeric(14, 2) AS amount,
           count(i.id)::integer AS items,
           count(i.id) FILTER (WHERE i.kind <> 'balance')::integer AS invoices
    FROM (VALUES ('0_30', NULL::integer, 30), ('31_60', 31, 60), ('61_90', 61, 90), ('90_plus', 91, NULL::integer))
         AS b(band, low, high)
    LEFT JOIN items i
      ON i.is_open
     AND (b.low IS NULL OR i.age_days >= b.low)
     AND (b.high IS NULL OR i.age_days <= b.high)
    GROUP BY b.band, b.low
  ),
  top_clients AS (
    SELECT c.company_id, c.company_name_ar, c.company_name_en, c.projects, c.has_no_project,
           c.invoices, c.remaining, c.overdue
    FROM public.receivable_client_list c
    WHERE c.remaining > 0
    ORDER BY c.remaining DESC, c.company_id
    LIMIT 5
  )
  SELECT jsonb_build_object(
    'total', COALESCE((SELECT sum(total) FROM items), 0),
    'paid', COALESCE((SELECT sum(paid) FROM items), 0),
    'remaining', COALESCE((SELECT sum(remaining) FROM items), 0),
    'overdue', COALESCE((SELECT sum(remaining) FROM items WHERE status = 'late'), 0),
    'late_invoices', (SELECT count(*) FROM items WHERE status = 'late' AND kind <> 'balance'),
    'late_items', (SELECT count(*) FROM items WHERE status = 'late'),
    'oldest_late_age', (SELECT max(age_days) FROM items WHERE status = 'late'),
    'open_invoices', (SELECT count(*) FROM items WHERE is_open AND kind <> 'balance'),
    'remaining_recent', COALESCE((SELECT sum(remaining) FROM items
                                  WHERE is_open AND age_days <= public.receivable_late_days()), 0),
    'last_paid_on', (SELECT max(p.paid_on) FROM public.receivable_payments p WHERE p.status = 'posted'),
    'late_days', public.receivable_late_days(),
    'bands', COALESCE((SELECT jsonb_agg(jsonb_build_object(
               'band', b.band, 'amount', b.amount, 'items', b.items, 'invoices', b.invoices)
               ORDER BY b.low NULLS FIRST) FROM bands b), '[]'::jsonb),
    'top_clients', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.remaining DESC, t.company_id) FROM top_clients t), '[]'::jsonb)
  );
$$;

COMMENT ON FUNCTION public.receivables_board() IS
  '0277: the «لوحة» figures in one call: total, paid, remaining, overdue (the remaining of late items) with the late invoice / item counts and the oldest late age, the open invoices, the remaining aged up to the late days, the last payment day, the late days, the age bands 0-30 / 31-60 / 61-90 / 90+ of the open items (remaining, items, invoices), and the top five clients by remaining (names, projects, «بدون مشروع», invoices, remaining, overdue). SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivables_board() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivables_board() TO authenticated;

-- ===========================================================================
-- 5. The statement
-- ===========================================================================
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
  balance numeric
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
           r.total AS debit, 0::numeric AS credit, r.id AS tie
    FROM public.receivable_items r
    WHERE r.company_id = p_company_id
      AND r.project_id IS NOT DISTINCT FROM p_project_id
      AND NOT (r.kind = 'balance' AND r.total = 0)
    UNION ALL
    SELECT 'payment', p.paid_on, 1, p.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           p.id, r.invoice_number,
           NULL::date, NULL::date, p.method,
           0::numeric, a.amount, a.id
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE p.company_id = p_company_id
      AND p.project_id IS NOT DISTINCT FROM p_project_id
      AND p.status = 'posted'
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
         x.work_month_from, x.work_month_to, x.method, x.debit, x.credit, x.balance
  FROM (
    SELECT 0 AS seq, 'opening'::text AS row_kind, p_from AS row_date, NULL::uuid AS item_id,
           NULL::text AS item_kind, false AS from_balance, NULL::uuid AS payment_id, NULL::text AS reference,
           NULL::date AS work_month_from, NULL::date AS work_month_to, NULL::text AS method,
           0::numeric AS debit, 0::numeric AS credit, o.amount AS balance
    FROM opening o
    UNION ALL
    SELECT (row_number() OVER w)::integer, i.row_kind, i.row_date, i.item_id, i.item_kind, i.from_balance,
           i.payment_id, i.reference, i.work_month_from, i.work_month_to, i.method, i.debit, i.credit,
           (SELECT o.amount FROM opening o)
             + sum(i.debit - i.credit) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    FROM inside i
    WINDOW w AS (ORDER BY i.row_date, i.ord, i.created_at, i.tie)
  ) x
  ORDER BY x.seq;
$$;

COMMENT ON FUNCTION public.receivable_statement(uuid, uuid, date, date) IS
  '0277: «كشف حساب» of a client + project (p_project_id NULL = the client''s «بدون مشروع»), ordered by seq: first the line «رصيد اول الفترة» (row_kind opening: what was owed before p_from, 0 without p_from), then by date the items (row_kind invoice: debit = total; a balance part has no reference; from_balance marks the invoices listed under an opening balance) and the posted payments'' shares (row_kind payment: credit, the invoice it covered, the method), invoices before payments on the same day, each with the running balance. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_statement(uuid, uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_statement(uuid, uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
