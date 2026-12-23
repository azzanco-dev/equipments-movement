-- 0281: equipment_state_row(equipment) — the equipment list filters and
-- sorts by the state through the view equipment_state_rows (speed only).
--
-- Owner 2026-12-23, «ابدأ بالرئيسية»: the admin home's heavy reads first
-- (side note db-speed-plan-2026-12-23.md, item 3). The home's state links
-- (for example «يحتاج انتباهك» › «معدات متاحة (العزاني)») open the equipment
-- list filtered by state, and the list sent that filter, and its sort by
-- state, on the computed field equipment_state(equipment) (0195). That
-- function cannot be inlined (it reads entry_exit_logs), so PostgreSQL ran
-- it once per unit for the page AND again for the exact count: measured
-- read-only as the admin on 2026-12-23, 695 ms for one page of the
-- available units, against 18 ms for the same page through the view
-- equipment_state_rows (0248), which computes every unit's state in one
-- plan with the same rule.
--
-- This is a PostgREST computed relationship (to-one: SETOF with ROWS 1, one
-- argument of the table's row type): the list embeds it
-- (`equipment_state_row!inner(equipment_state)`), filters
-- `equipment_state_row.equipment_state` and orders by
-- `equipment_state_row(equipment_state)`. It is a plain sql function —
-- STABLE, SECURITY INVOKER, not STRICT, no SET clause — so PostgreSQL inlines
-- it into the list's plan: the view's two LATERAL lookups per unit run inside
-- one plan instead of one query per unit.
--
-- The SAME rows in the SAME order: the view is security_invoker and its
-- equipment_state is the computed field's rule word for word (0248), so the
-- caller's RLS on equipment and entry_exit_logs decides both alike. Read-only
-- as the admin on 2026-12-23: the view's state equals equipment_state(e) for
-- all 869 units; the list's ids, in its order (updated_at, id), equal for
-- each of the five state choices (612 / 20 / 29 / 3 / 109 active units); the
-- order by state equals both ways. Every unit has exactly one row in the
-- view (869 = 869), so the inner embed drops no unit.
--
-- Nothing else changes: the computed field equipment_state stays the
-- definition and is still selected for the page's 20 rows.
--
-- Rollout: the function is new and nothing is dropped or changed, so the
-- list deployed before this migration keeps working. The new list falls
-- back to the computed field while the relationship is missing (PGRST200 /
-- PGRST100: the owner's local site before the apply); apply this migration
-- before deploying it all the same.
--
-- To prove in the rolled-back rehearsal (the lead):
--   1. as the admin, for each state choice (and eq / neq / not_in), the ids
--      of the old filter equal the ids of the inlined form, in the list's
--      order:
--        SELECT e.id FROM public.equipment e
--        WHERE e.status = 'active' AND public.equipment_state(e) = ANY ($1)
--        ORDER BY e.updated_at DESC, e.id DESC
--      against
--        SELECT e.id FROM public.equipment e
--        JOIN LATERAL public.equipment_state_row(e) s ON true
--        WHERE e.status = 'active' AND s.equipment_state = ANY ($1)
--        ORDER BY e.updated_at DESC, e.id DESC
--      and the same for ORDER BY the state ASC / DESC, id;
--   2. EXPLAIN of the second: no function scan of equipment_state_row (it is
--      inlined), and its time against the first;
--   3. anon: permission denied.

CREATE FUNCTION public.equipment_state_row(p_equipment public.equipment)
RETURNS SETOF public.equipment_state_rows
ROWS 1
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT r.*
  FROM public.equipment_state_rows r
  WHERE r.id = p_equipment.id
$$;

COMMENT ON FUNCTION public.equipment_state_row(public.equipment) IS
  '0281: PostgREST computed relationship (to-one) from equipment to its row of equipment_state_rows, so the equipment list filters and sorts by the state in one plan instead of the computed field equipment_state once per unit. Inlined (plain sql, no SET clause); runs as the caller.';

REVOKE ALL ON FUNCTION public.equipment_state_row(public.equipment) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_state_row(public.equipment) TO authenticated;

NOTIFY pgrst, 'reload schema';
