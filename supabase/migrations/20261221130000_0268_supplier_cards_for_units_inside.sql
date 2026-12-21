-- ===========================================================================
-- 0268: cards for the supplier units ALREADY inside a project without one
-- ===========================================================================
-- WAITS FOR THE OWNER'S WORD. Apply ONLY if he says so: asked on 2026-12-21
-- whether to open cards for the units already inside projects, he answered
-- «2. خلني بتاكد من هذي النقطة». 0267 does not depend on this file; leaving
-- it out (or deleting it before it is applied) changes nothing else.
--
-- Needs 0267 (supplier_card_for_entry).
--
-- What it does: every OPEN site visit (movement_visits, context site, no exit
-- yet) of a unit that is NOT Al-Azani, with a company and a project, whose
-- entry has no card (none created from it, none holding it) gets the card of
-- the 0267 rule — supplier_card_for_entry, in (recorded_at, id) order: a NEW
-- card per visit (unit, company, project, entry_log_id = the entry,
-- created_by = the entry's supervisor since auth.uid() is NULL here, the
-- table's defaults) with its equipment_card_visits row. CLOSED visits without
-- a card (B112, B107, TK-CS-12, August 2026) are left as they are.
--
-- Expected on production (read on 2026-12-21): 11 cards — U028 (entered
-- 2025-05-22), U061, U086, U142, U225 (these five «مالك اخر» have no supplier
-- set, so no PO can take them until it is), TK-WT-01, U332, TK-EX-01, F145,
-- TK-BL-21 (2026-12-20), U334 (2026-12-21); more if units entered between
-- that read and 0267's apply (they would then have their card from 0267
-- already, so this number can only be the same or smaller). The NOTICE lists
-- the codes.
--
-- updated_at: no existing row is updated (only new cards and new link rows),
-- so no «اخر تعديل» moves. A guard aborts the migration if it would make more
-- than 30 cards (a sign the visits are not what was counted).
--
-- After it, these units show in «عقود التاجير» › «حسب المعدات» (in «ناقص سعر
-- المورد») and on the hours pages from their entry month; «المعدات في
-- المشاريع» still shows them «بدون PO»; a later PO links to the card.

DO $$
DECLARE
  v_entry record;
  v_count integer := 0;
  v_codes text[] := '{}';
  v_card uuid;
BEGIN
  IF (
    SELECT count(*)
    FROM public.movement_visits v
    JOIN public.equipment e ON e.id = v.equipment_id
    WHERE v.movement_context = 'site'
      AND v.exit_id IS NULL
      AND v.company_id IS NOT NULL
      AND v.project_id IS NOT NULL
      AND e.ownership_status IS DISTINCT FROM 'alazani'
      AND NOT EXISTS (SELECT 1 FROM public.equipment_cards c WHERE c.entry_log_id = v.entry_id)
      AND NOT EXISTS (SELECT 1 FROM public.equipment_card_visits cv WHERE cv.entry_log_id = v.entry_id)
  ) > 30 THEN
    RAISE EXCEPTION '0268: more than 30 open supplier visits without a card; expected about 11. Nothing done.';
  END IF;

  FOR v_entry IN
    SELECT l.id, l.recorded_at, e.code
    FROM public.movement_visits v
    JOIN public.entry_exit_logs l ON l.id = v.entry_id
    JOIN public.equipment e ON e.id = v.equipment_id
    WHERE v.movement_context = 'site'
      AND v.exit_id IS NULL
      AND v.company_id IS NOT NULL
      AND v.project_id IS NOT NULL
      AND e.ownership_status IS DISTINCT FROM 'alazani'
      AND NOT EXISTS (SELECT 1 FROM public.equipment_cards c WHERE c.entry_log_id = v.entry_id)
      AND NOT EXISTS (SELECT 1 FROM public.equipment_card_visits cv WHERE cv.entry_log_id = v.entry_id)
    ORDER BY l.recorded_at, l.id
  LOOP
    v_card := public.supplier_card_for_entry(v_entry.id);
    IF v_card IS NOT NULL THEN
      v_count := v_count + 1;
      v_codes := v_codes || v_entry.code;
    END IF;
  END LOOP;

  RAISE NOTICE '0268: % card(s) opened for units inside a project: %',
    v_count, array_to_string(v_codes, ', ');
END;
$$;
