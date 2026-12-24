-- 0293: «كشف حساب» of a whole company (owner 2026-12-24, «كشف الحساب خليه
-- متاح للشركة والمشروع»).
--
-- `receivable_statement` (0277, 0290) reads ONE client + project: a NULL
-- project there means the client's «بدون مشروع» line, so it cannot give a
-- company's whole account. This adds a sibling for every line of the
-- company (its projects and «بدون مشروع») in one ledger: the same rows, the
-- same order and the same running balance, plus the project of each row.
-- `receivable_statement` is left as it is (the live screens call it).
--
-- SECURITY INVOKER like its sibling: the rows come through the receivables
-- tables' own RLS (receivables.view). Read only; nothing is written.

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
  project_id uuid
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
           r.project_id
    FROM public.receivable_items r
    WHERE r.company_id = p_company_id
      AND NOT (r.kind = 'balance' AND r.total = 0)
    UNION ALL
    SELECT 'payment', p.paid_on, 1, p.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           p.id, r.invoice_number,
           NULL::date, NULL::date, p.method,
           0::numeric, a.amount, a.id,
           NULL::uuid, NULL::text,
           r.project_id
    FROM public.receivable_payment_allocations a
    JOIN public.receivable_payments p ON p.id = a.payment_id
    JOIN public.receivable_items r ON r.id = a.item_id
    WHERE p.company_id = p_company_id
      AND p.status = 'posted'
    UNION ALL
    SELECT 'credit_note', n.issued_on, 1, n.created_at,
           r.id, r.kind, (r.opening_balance_id IS NOT NULL),
           NULL::uuid, r.invoice_number,
           NULL::date, NULL::date, NULL::text,
           0::numeric, n.amount, n.id,
           n.id, n.note_number,
           r.project_id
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
         x.credit_note_id, x.credit_note_number, x.project_id
  FROM (
    SELECT 0 AS seq, 'opening'::text AS row_kind, p_from AS row_date, NULL::uuid AS item_id,
           NULL::text AS item_kind, false AS from_balance, NULL::uuid AS payment_id, NULL::text AS reference,
           NULL::date AS work_month_from, NULL::date AS work_month_to, NULL::text AS method,
           0::numeric AS debit, 0::numeric AS credit, o.amount AS balance,
           NULL::uuid AS credit_note_id, NULL::text AS credit_note_number, NULL::uuid AS project_id
    FROM opening o
    UNION ALL
    SELECT (row_number() OVER w)::integer, i.row_kind, i.row_date, i.item_id, i.item_kind, i.from_balance,
           i.payment_id, i.reference, i.work_month_from, i.work_month_to, i.method, i.debit, i.credit,
           (SELECT o.amount FROM opening o)
             + sum(i.debit - i.credit) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
           i.credit_note_id, i.credit_note_number, i.project_id
    FROM inside i
    WINDOW w AS (ORDER BY i.row_date, i.ord, i.created_at, i.tie)
  ) x
  ORDER BY x.seq;
$$;

COMMENT ON FUNCTION public.receivable_company_statement(uuid, date, date) IS
  '0293: «كشف حساب» of a whole company: every line of it (its projects and «بدون مشروع») in one ledger, with the rows, order and running balance of receivable_statement (0277, 0290) plus project_id of each row (NULL = «بدون مشروع»; NULL on the opening row). Ordered by seq: «رصيد اول الفترة» (row_kind opening: what was owed before p_from, 0 without p_from), then by date the items (invoice: debit = total), the posted payments'' shares (payment: credit) and the posted credit notes (credit_note: credit), invoices before payments and notes on the same day. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_company_statement(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_company_statement(uuid, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
