-- ===========================================================================
-- 0279: «مديونيات العملاء» › «نظرة عامة» — the month columns of the chart
-- ===========================================================================
-- Owner 2026-12-23 («نظرة عامة بدال لوحة» … «والرسم البياني كيف بتكون
-- فكرته؟», built on the local site on his order «ابنها على اللوكل»): the
-- first tab shows a column per month of the invoice date. One new reader,
-- SECURITY INVOKER like the 0277 readers (the 0276 RLS on receivables.view
-- decides the rows); the cards of the oldest accounts and the clients with
-- their projects are served by the 0277 views as they are.
--
--   - receivable_month_columns(): 13 rows ordered by seq. seq 0 = «اقدم»
--     (month NULL): every item issued before the twelve months, and the
--     unlisted part of every opening balance (kind balance; the invoices
--     listed under a balance keep their own issue dates). seq 1..12 = the
--     twelve months up to the Saudi current month, each with its items by
--     issue date (a later day counts in the current month), a month with
--     none at zero. For each: total, paid,
--     remaining, overdue (the remaining of «متاخرة» items, 0277's status)
--     and the item count. The not-late part is remaining - overdue.
--
-- Apply after 0277. No data statement.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT * FROM public.receivable_month_columns();
--   -- The columns add up to the board:
--   SELECT sum(total), sum(paid), sum(remaining), sum(overdue)
--   FROM public.receivable_month_columns();
--   SELECT public.receivables_board() -> 'total', public.receivables_board() -> 'overdue';
-- ===========================================================================

CREATE FUNCTION public.receivable_month_columns()
RETURNS TABLE (
  seq integer,
  month date,
  total numeric,
  paid numeric,
  remaining numeric,
  overdue numeric,
  items integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH bounds AS (
    SELECT (date_trunc('month', public.saudi_today()) - interval '11 months')::date AS first_month
  ),
  columns AS (
    SELECT 0 AS seq, NULL::date AS month
    UNION ALL
    SELECT g.n, (b.first_month + make_interval(months => g.n - 1))::date
    FROM bounds b
    CROSS JOIN generate_series(1, 12) AS g(n)
  ),
  tagged AS (
    SELECT
      i.total,
      i.paid,
      i.remaining,
      i.status,
      CASE
        WHEN i.kind = 'balance' OR i.issue_date < b.first_month THEN 0
        -- A day after the current month (a sales invoice dated ahead)
        -- counts in the current month.
        ELSE LEAST(
          (
            (extract(year FROM i.issue_date) - extract(year FROM b.first_month)) * 12
            + extract(month FROM i.issue_date) - extract(month FROM b.first_month)
          )::integer + 1,
          12
        )
      END AS seq
    FROM public.receivable_item_list i
    CROSS JOIN bounds b
  )
  SELECT
    c.seq,
    c.month,
    COALESCE(sum(t.total), 0)::numeric(14, 2) AS total,
    COALESCE(sum(t.paid), 0)::numeric(14, 2) AS paid,
    COALESCE(sum(t.remaining), 0)::numeric(14, 2) AS remaining,
    COALESCE(sum(t.remaining) FILTER (WHERE t.status = 'late'), 0)::numeric(14, 2) AS overdue,
    count(t.seq)::integer AS items
  FROM columns c
  LEFT JOIN tagged t ON t.seq = c.seq
  GROUP BY c.seq, c.month
  ORDER BY c.seq;
$$;

COMMENT ON FUNCTION public.receivable_month_columns() IS
  '0279: the columns of the «نظرة عامة» chart, ordered by seq: seq 0 «اقدم» (month NULL) = the items issued before the twelve months plus every opening balance''s unlisted part; seq 1..12 = the twelve months up to the Saudi current month (month = its first day) with the items by issue date. Each: total, paid, remaining, overdue (the remaining of late items) and the item count. SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_month_columns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_month_columns() TO authenticated;

NOTIFY pgrst, 'reload schema';
