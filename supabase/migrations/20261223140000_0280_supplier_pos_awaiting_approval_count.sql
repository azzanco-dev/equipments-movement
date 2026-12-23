-- 0280: supplier_pos_awaiting_approval_count — the admin home's «يحتاج
-- انتباهك» › «اوامر شراء موردين بانتظار الاعتماد» in ONE pass (speed only).
--
-- Owner 2026-12-23, «ابدأ بالرئيسية»: the admin home's heavy reads first
-- (side note db-speed-plan-2026-12-23.md, item 4). The block counted the
-- drafts whose lines are all priced with a PostgREST head count filtered by
-- the computed column unpriced_count(supplier_pos) = 0 (0138). That function
-- cannot be inlined (it reads supplier_po_equipment, and it has a SET
-- clause), so it ran once per draft PO as a separate small query, and each
-- run evaluated the lines' select policy again: about 0.9 ms a PO. Measured
-- read-only as the admin on 2026-12-23 (100 drafts of 546 POs): 90 ms for
-- the count, against 2 ms for the same count as one anti-join; in
-- pg_stat_statements the home count was the second largest total of the
-- database (2,722 calls, mean 1.2 s since 2026-11-11, before the 319 old
-- Al-Azani POs were deleted on 2026-12-22).
--
-- The function returns the SAME number: a PO counts when approval_status is
-- 'draft' and none of its lines has a NULL price — what unpriced_count = 0
-- says (a count of the lines with no price, equal to zero), as one NOT
-- EXISTS. It runs as the caller (SECURITY INVOKER, a plain sql function, no
-- SET clause): RLS on supplier_pos and supplier_po_equipment decides exactly
-- as for the head count of before, so a caller without purchasing.view gets
-- 0 as before. The screen calls it only for a holder of purchasing.view, as
-- it did the head count. No home.admin gate: the count it replaces had none.
--
-- The PO list's «تحتاج اسعار» filter (listConfigs.ts, the same computed
-- column) is NOT changed here: it is a list filter of PostgREST, not this
-- count; the report to the lead says what it costs and how it could follow.
--
-- Rollout: the function is new and nothing is dropped or changed, so the
-- home deployed before this migration keeps working. The screen that calls
-- it falls back to the old head count while the function is missing
-- (PGRST202), so the owner's local site works before the apply too; apply
-- this migration before deploying it all the same.
--
-- To prove in the rolled-back rehearsal (the lead):
--   1. as the admin: the function's number equals the old count,
--      SELECT count(*) FROM public.supplier_pos
--      WHERE approval_status = 'draft' AND public.unpriced_count(supplier_pos) = 0
--      (97 = 97 read-only on 2026-12-23, and the two id sets equal), and
--      after pricing or clearing one line inside the rolled-back block;
--   2. as a user without purchasing.view: 0, like the head count;
--   3. anon: permission denied;
--   4. timing: EXPLAIN (ANALYZE) of both as the admin.

CREATE FUNCTION public.supplier_pos_awaiting_approval_count()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT count(*)::integer
  FROM public.supplier_pos p
  WHERE p.approval_status = 'draft'
    AND NOT EXISTS (
      SELECT 1
      FROM public.supplier_po_equipment l
      WHERE l.supplier_po_id = p.id
        AND l.price IS NULL
    )
$$;

COMMENT ON FUNCTION public.supplier_pos_awaiting_approval_count() IS
  '0280: the admin home''s «اوامر شراء موردين بانتظار الاعتماد» — the draft supplier POs with every line priced (unpriced_count = 0), in one pass. Runs as the caller: RLS of the POs and their lines applies, as for the head count it replaces.';

REVOKE ALL ON FUNCTION public.supplier_pos_awaiting_approval_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_pos_awaiting_approval_count() TO authenticated;

NOTIFY pgrst, 'reload schema';
