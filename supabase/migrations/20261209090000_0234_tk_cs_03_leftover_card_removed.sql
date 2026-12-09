-- 0234: the leftover second card of TK-CS-03 is removed.
--
-- The file sorts BEFORE 0233 (20261209100000, the undo of the Takween scope,
-- written the same morning by another conversation and not applied yet) on
-- purpose: this one was applied first, by itself, on the owner's word, so
-- the remote history keeps its order and 0233 can still be pushed plainly.
--
-- Owner, 2026-12-09: «احذف كرت TK-CS-03 الزايد الي هو R0169I» (the card was
-- found on 2026-12-08 while verifying 0230 and explained to him that day).
--
-- What was there (read on 2026-12-09): the site entry
-- e5912f3a-8a0d-4179-99e4-ad70010b9d83 of TK-CS-03 (2026-09-14, «شركة
-- المباني مقاولون عامون», «مشروع الامام عبدالله - اليرموك», company number
-- R0169i, still open) is the only entry with TWO cards:
--   * dc044e1c-be12-43e2-bd78-23346fc34f38: project «مشروع الامام عبدالله -
--     اليرموك» like its entry, on PO-2026120300, client price approved. It
--     stays.
--   * 675a2f3d-f9a1-44c2-8b1e-8ea1a9001123: project «الثمامة». Made on
--     2026-10-21 for a draft supplier PO while the entry still read
--     «الثمامة»; the entry's project was changed on 2026-11-09, before the
--     movement lock (0193, 2026-11-12), so the card stayed behind; the unit
--     left that draft PO on 2026-11-16 and the card was kept because a
--     client price (10000 per month, draft) had been typed on it that day.
--     It sits on no supplier PO and no rental contract and has no month
--     record, note or hold; its one event is that price change.
--   Its effect: TK-CS-03 showed a second time on the hours page, under
--   «الثمامة» with the company number R0169I, asking for hours every month.
--
-- What this does: deletes that one card (its event goes with it, ON DELETE
-- CASCADE). The cause cannot repeat: since 0193 a movement whose card is on
-- a PO is locked, and a card on no PO follows its movement.
--
-- Already gone: a no-op. Any other state than the one read refuses.

DO $fix$
DECLARE
  c_card constant uuid := '675a2f3d-f9a1-44c2-8b1e-8ea1a9001123';
  c_entry constant uuid := 'e5912f3a-8a0d-4179-99e4-ad70010b9d83';
  c_kept constant uuid := 'dc044e1c-be12-43e2-bd78-23346fc34f38';
  v_card public.equipment_cards;
  v_entry public.entry_exit_logs;
  v_n integer;
BEGIN
  SELECT c.* INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = c_card
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE NOTICE 'fix_0234: the card is already gone, nothing to do';
    RETURN;
  END IF;

  IF v_card.entry_log_id IS DISTINCT FROM c_entry THEN
    RAISE EXCEPTION 'fix_0234: the card is not on the entry that was read';
  END IF;

  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.id = c_entry;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fix_0234: the entry is not found';
  END IF;

  -- It is the leftover: its project is not its entry's.
  IF v_card.company_id = v_entry.company_id
     AND v_card.project_id = v_entry.project_id THEN
    RAISE EXCEPTION 'fix_0234: the card matches its entry, it is not a leftover';
  END IF;

  -- The entry keeps its real card.
  SELECT count(*) INTO v_n
  FROM public.equipment_cards k
  WHERE k.id = c_kept
    AND k.entry_log_id = c_entry
    AND k.equipment_id = v_card.equipment_id
    AND k.company_id = v_entry.company_id
    AND k.project_id = v_entry.project_id;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'fix_0234: the card that stays is not as read';
  END IF;

  -- Nothing hangs on it.
  IF EXISTS (SELECT 1 FROM public.supplier_po_equipment s WHERE s.equipment_card_id = c_card) THEN
    RAISE EXCEPTION 'fix_0234: the card is on a supplier PO';
  END IF;
  IF EXISTS (SELECT 1 FROM public.client_po_equipment s WHERE s.equipment_card_id = c_card) THEN
    RAISE EXCEPTION 'fix_0234: the card is on a rental contract';
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipment_card_months m WHERE m.equipment_card_id = c_card)
     OR EXISTS (SELECT 1 FROM public.equipment_card_month_notes m WHERE m.equipment_card_id = c_card)
     OR EXISTS (SELECT 1 FROM public.equipment_card_month_holds m WHERE m.equipment_card_id = c_card) THEN
    RAISE EXCEPTION 'fix_0234: the card has hours, a note or a hold';
  END IF;
  IF v_card.pricing_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'fix_0234: the card price is no longer a draft';
  END IF;

  DELETE FROM public.equipment_cards c WHERE c.id = c_card;

  -- Self-check: the entry has one card, the one that matches it.
  SELECT count(*) INTO v_n
  FROM public.equipment_cards k
  WHERE k.entry_log_id = c_entry;
  IF v_n <> 1
     OR EXISTS (SELECT 1 FROM public.equipment_cards k WHERE k.id = c_card)
     OR EXISTS (SELECT 1 FROM public.equipment_card_events e WHERE e.equipment_card_id = c_card) THEN
    RAISE EXCEPTION 'fix_0234: self-check failed';
  END IF;

  RAISE NOTICE 'fix_0234: the leftover card of TK-CS-03 is removed, its entry keeps one card';
END;
$fix$;
