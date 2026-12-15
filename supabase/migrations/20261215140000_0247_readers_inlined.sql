-- 0247: the readers of the supplier page and of the hours pages are folded
-- into the query that calls them (speed only, no change of any result).
--
-- Owner 2026-12-15: «فيه حاجة تحميل صفحات الكروت والعقود بطيئة», then on the
-- new supplier page «ايوه، اشتغل». Measured that day as the signed-in admin
-- (November, the database's own EXPLAIN ANALYZE):
--   * every call of supplier_dues_units / _counts / _stats ran the whole
--     unit-months view again, about 230 to 300 ms each, and the page sends
--     four of them (the rows, the rows' exact count, the chips, the cards);
--   * the reason: a LANGUAGE sql function that carries a SET clause is never
--     inlined by the planner. It runs as a black box («Function Scan»): the
--     view is planned on every call, every column of it is computed even when
--     the caller reads four of them, and no filter of the caller reaches it;
--   * the small arithmetic helpers of the dues (card_month_due and its two
--     sisters, supplier_invoice_blocked_reason) carry the same clause, so
--     each row paid a function call with a search_path switch instead of a
--     plain CASE expression.
-- Rehearsed rolled back on production (plan + execution, ms):
--   the supplier page's four reads 1054 -> 642 (execution alone 1054 -> 441),
--   sales_hours_rows 177 -> 29, sales_hours_hub 193 -> 35,
--   sales_hours_attention 1198 -> 23.
--
-- What this migration does: RESET search_path on ten functions. Nothing
-- else changes: not a body, not a signature, not a privilege, not a result.
--
-- Why it is safe to drop the clause here:
--   * all ten are SECURITY INVOKER (the fixed search_path rule of this
--     project is for SECURITY DEFINER functions, which this file does not
--     touch);
--   * every table, view and function their bodies name is written with its
--     schema (public.…); what is left unqualified is built in (pg_catalog is
--     searched first whatever the path) or a CTE of the body itself. Checked
--     on the stored bodies on 2026-12-15;
--   * the gate of the readers is inside the views they read
--     (has_permission, security_invoker) and RLS, both unchanged.
-- The rehearsal compared the rows of every reader before and after for
-- several months, filters and a search: identical.
--
-- To undo: ALTER FUNCTION … SET search_path = public, pg_temp on the same
-- ten. The two CASE helpers of the equipment state (0195) carry the same
-- clause and are left as they are on purpose: the movement area is not
-- touched for speed.

-- The supplier page (0245, 0246).
ALTER FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) RESET search_path;
ALTER FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) RESET search_path;
ALTER FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) RESET search_path;

-- The hours pages (operations).
ALTER FUNCTION public.sales_hours_rows(date) RESET search_path;
ALTER FUNCTION public.sales_hours_hub(date) RESET search_path;
ALTER FUNCTION public.sales_hours_attention(date) RESET search_path;

-- The arithmetic of a month's dues: plain CASE expressions.
ALTER FUNCTION public.card_month_due(numeric, text, numeric, integer, numeric) RESET search_path;
ALTER FUNCTION public.card_month_additional_due(numeric, text, numeric, integer, numeric, numeric) RESET search_path;
ALTER FUNCTION public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric) RESET search_path;
ALTER FUNCTION public.supplier_invoice_blocked_reason(text, text, text, numeric, numeric, boolean) RESET search_path;

NOTIFY pgrst, 'reload schema';
