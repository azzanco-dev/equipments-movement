-- ===========================================================================
-- 0258: a return visit after a short exit joins the card of the visit before
-- it (group «ا» of the split visits, 2026-12-19)
-- ===========================================================================
-- Owner 2026-12-19: «الحين تظهر للموظف زيارتين في الساعات مثلا دخلت 1-9
-- وخرجت 10-10 ثم دخلت نفس المكان 15-10 ومستمرة … فبيصير الموظف يقسم ساعات
-- شهر 10»; «نقدر نسوي حل اننا ندمج الزيارات في الكروت تبعها؟»; «جهز دمج
-- مجموعة ا». The hours pages show ONE row per card per month, so a unit that
-- left a project for a few days (often the workshop) and came back to the
-- SAME company + project shows two rows in the month. 0252 already keeps an
-- Al-Azani return on its card for new entries; this is the one-time fix of
-- the older visits of group «ا»: a gap of at most 8 days, the exit on or
-- after 2026-09-01, nothing recorded on the return visit (no month, no
-- contract line, no invoice line), and — where the return visit has a card
-- of its own on a DRAFT PO — the same price on both cards.
--
-- Expected on production (12 visits of 11 units, read on 2026-12-19):
--   no card on the return visit (10): F077 2026-09-05, TK-TH-04 2026-09-09,
--     TK-TH-10 2026-09-13, F140 2026-10-03, TK-DT-41 2026-10-12,
--     TK-BT-15 2026-10-13, F129 2026-10-29 and 2026-11-10 (both onto the
--     card of its 2026-09-09 visit), F104 2026-11-10, F127 2026-11-16;
--   a card of its own on a DRAFT PO of one line (2): A059 2026-10-14
--     (DRAFT-0004, the same client price 18,000 a month on both cards),
--     TK-TH-05 2026-10-18 (DRAFT-0025, the same supplier price 10,000 a
--     month; the return card has no client price).
-- Left out on purpose (their decision is the owner's): U254 (PO-2026120661),
-- F101 (PO-2026120616) and A103 (PO-2026110006) — their return card sits on
-- a PO with an ISSUED number, which 0190 / 0193 never delete; A290
-- (PO-2026110008, client price 18,000 against 15,500) and U180 (DRAFT-0754,
-- 13,500 a month against 600 a day) — the price changed on return.
--
-- What happens, visit by visit in (recorded_at, id) order, under the unit's
-- advisory key hashtextextended(equipment_id::text, 0), the cards locked
-- (kept card, then the return card):
--   1. The return visit's link (equipment_card_visits) moves to the kept card
--      — the card that holds the visit just before it (inserted when the
--      visit had no card). The kept card's entry_log_id stays its first
--      visit; its months become the union of its visits' months (0252 H).
--   2. When the return visit had its own card: its events move to the kept
--      card (the history is kept, as 0252 D2), its supplier PO line is
--      deleted, the card is deleted, and the PO — then empty — is recorded
--      in supplier_po_deletions (lines, events; deleted_by NULL,
--      deleted_by_name «دمج الزيارات 0258») and deleted, as
--      delete_supplier_po (0252) records a deletion.
--   3. A card event visit_joined {entry_log_id, via: merge_0258, from_card_id
--      when the visit had its own card} on the kept card.
-- «اخر تعديل» does not move: equipment_cards_updated_at is disabled around
-- the block (the 0223 / 0252 way).
--
-- Guards: each visit is checked again inside the block (same unit, company
-- and project as the visit before it, a site exit between them, the gap,
-- nothing recorded on the return card, a DRAFT PO of one line, the same
-- price); a database where none of the expected units exist (a fresh one)
-- skips with a NOTICE; any other count than 12 raises and rolls back.
--
-- Note: split_equipment_card (0252) splits an Al-Azani card only, so the
-- supplier, Takween and F cards merged here cannot be split from the screen.
-- ===========================================================================

ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;

DO $$
DECLARE
  v_codes constant text[] := ARRAY[
    'F077', 'TK-TH-04', 'TK-TH-10', 'F140', 'TK-DT-41', 'TK-BT-15',
    'F129', 'F104', 'F127', 'A059', 'TK-TH-05'
  ];
  v_drafts constant text[] := ARRAY['DRAFT-0004', 'DRAFT-0025'];
  r record;
  v_prev_entry uuid;
  v_target uuid;
  v_own uuid;
  v_target_row public.equipment_cards%ROWTYPE;
  v_own_row public.equipment_cards%ROWTYPE;
  v_line public.supplier_po_equipment%ROWTYPE;
  v_target_line public.supplier_po_equipment%ROWTYPE;
  v_po public.supplier_pos%ROWTYPE;
  v_events jsonb;
  v_done text[] := ARRAY[]::text[];
  v_pos text[] := ARRAY[]::text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.equipment e WHERE e.code = ANY (v_codes)) THEN
    RAISE NOTICE '0258: none of the expected units exist here, nothing merged';
    RETURN;
  END IF;

  FOR r IN
    WITH site AS (
      SELECT l.id, l.equipment_id, l.company_id, l.project_id, l.movement_type,
             l.recorded_at,
             lag(l.id) OVER w AS prev_id,
             lag(l.movement_type) OVER w AS prev_type,
             lag(l.recorded_at) OVER w AS prev_at
      FROM public.entry_exit_logs l
      WHERE l.movement_context = 'site'
      WINDOW w AS (PARTITION BY l.equipment_id ORDER BY l.recorded_at, l.id)
    )
    SELECT s.id AS entry_id, s.equipment_id, s.company_id, s.project_id,
           s.recorded_at AS entry_at, s.prev_id AS exit_id, s.prev_at AS exit_at,
           e.code
    FROM site s
    JOIN public.equipment e ON e.id = s.equipment_id
    WHERE e.code = ANY (v_codes)
      AND s.movement_type = 'entry'
      AND s.prev_type = 'exit'
      AND s.prev_at >= timestamptz '2026-09-01'
      AND s.recorded_at - s.prev_at <= interval '8 days'
    ORDER BY s.recorded_at, s.id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(r.equipment_id::text, 0));

    -- The visit before it: the site entry that the exit closes.
    SELECT l.id INTO v_prev_entry
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = r.equipment_id
      AND l.movement_context = 'site'
      AND l.movement_type = 'entry'
      AND (l.recorded_at, l.id) < (r.exit_at, r.exit_id)
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1;

    -- Same company and project only (TK-TH-04's 2026-10-21 visit is elsewhere).
    IF v_prev_entry IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.entry_exit_logs l
      WHERE l.id = v_prev_entry
        AND l.company_id = r.company_id
        AND l.project_id = r.project_id
    ) THEN
      CONTINUE;
    END IF;

    SELECT v.equipment_card_id INTO v_target
    FROM public.equipment_card_visits v
    WHERE v.entry_log_id = v_prev_entry;
    IF v_target IS NULL THEN
      RAISE EXCEPTION '0258: % — the visit before %, has no card', r.code, r.entry_id;
    END IF;

    SELECT v.equipment_card_id INTO v_own
    FROM public.equipment_card_visits v
    WHERE v.entry_log_id = r.entry_id;

    IF v_own = v_target THEN
      CONTINUE; -- already on the card
    END IF;

    SELECT * INTO v_target_row
    FROM public.equipment_cards c
    WHERE c.id = v_target
    FOR UPDATE;
    IF v_target_row.equipment_id <> r.equipment_id
       OR v_target_row.company_id <> r.company_id
       OR v_target_row.project_id <> r.project_id THEN
      RAISE EXCEPTION '0258: % — the kept card % is of another unit or place', r.code, v_target;
    END IF;

    IF v_own IS NOT NULL THEN
      SELECT * INTO v_own_row
      FROM public.equipment_cards c
      WHERE c.id = v_own
      FOR UPDATE;

      -- Nothing recorded on the return card.
      IF EXISTS (SELECT 1 FROM public.equipment_card_visits x WHERE x.equipment_card_id = v_own AND x.entry_log_id <> r.entry_id)
         OR EXISTS (SELECT 1 FROM public.client_po_equipment x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.equipment_card_months x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.equipment_card_month_holds x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.equipment_card_month_notes x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.sales_invoice_lines x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.supplier_invoice_lines x WHERE x.equipment_card_id = v_own) THEN
        RAISE EXCEPTION '0258: % — the return card % holds records', r.code, v_own;
      END IF;

      -- Its one supplier line, on a DRAFT PO of that line only.
      IF (SELECT count(*) FROM public.supplier_po_equipment x WHERE x.equipment_card_id = v_own) <> 1 THEN
        RAISE EXCEPTION '0258: % — the return card % is not on exactly one PO line', r.code, v_own;
      END IF;
      SELECT * INTO v_line
      FROM public.supplier_po_equipment x
      WHERE x.equipment_card_id = v_own
      FOR UPDATE;
      SELECT * INTO v_po
      FROM public.supplier_pos p
      WHERE p.id = v_line.supplier_po_id
      FOR UPDATE;
      IF NOT (v_po.po_number = ANY (v_drafts))
         OR v_po.approval_status <> 'draft'
         OR (SELECT count(*) FROM public.supplier_po_equipment x WHERE x.supplier_po_id = v_po.id) <> 1 THEN
        RAISE EXCEPTION '0258: % — the return card''s PO % is not an expected draft of one line', r.code, v_po.po_number;
      END IF;

      -- The same price: the client price when the return card has one, and
      -- the supplier price of the kept card's line.
      IF v_own_row.client_price IS NOT NULL
         AND (v_own_row.client_price IS DISTINCT FROM v_target_row.client_price
              OR v_own_row.client_price_unit IS DISTINCT FROM v_target_row.client_price_unit) THEN
        RAISE EXCEPTION '0258: % — the client price differs (% against %)', r.code,
          v_own_row.client_price, v_target_row.client_price;
      END IF;
      SELECT * INTO v_target_line
      FROM public.supplier_po_equipment x
      WHERE x.equipment_card_id = v_target
      ORDER BY x.created_at, x.id
      LIMIT 1;
      IF v_target_line.id IS NULL
         OR v_target_line.price IS DISTINCT FROM v_line.price
         OR v_target_line.rate_unit IS DISTINCT FROM v_line.rate_unit THEN
        RAISE EXCEPTION '0258: % — the supplier price differs or the kept card has no PO line', r.code;
      END IF;

      -- The history stays on the kept card.
      UPDATE public.equipment_card_events ev
      SET equipment_card_id = v_target
      WHERE ev.equipment_card_id = v_own;

      UPDATE public.equipment_card_visits v
      SET equipment_card_id = v_target
      WHERE v.entry_log_id = r.entry_id;

      -- The PO's history before the cascade removes it.
      SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.created_at, e.seq), '[]'::jsonb)
      INTO v_events
      FROM public.supplier_po_events e
      WHERE e.supplier_po_id = v_po.id;

      DELETE FROM public.supplier_po_equipment WHERE id = v_line.id;
      DELETE FROM public.equipment_cards WHERE id = v_own;

      INSERT INTO public.supplier_po_deletions (
        po_id, po_number, lessor_id, owner_class, company_id, project_id,
        start_date, notes, po_created_at, po_created_by, lines, events,
        deleted_by, deleted_by_name
      ) VALUES (
        v_po.id, v_po.po_number, v_po.lessor_id, v_po.owner_class, v_po.company_id,
        v_po.project_id, v_po.start_date, v_po.notes, v_po.created_at,
        v_po.created_by,
        jsonb_build_array(jsonb_build_object(
          'line_id', v_line.id,
          'equipment_id', r.equipment_id,
          'equipment_code', r.code,
          'card_id', v_own,
          'card_deleted', true,
          'merged_into_card_id', v_target,
          'price', v_line.price,
          'rate_unit', v_line.rate_unit,
          'note', v_line.note
        )),
        v_events, NULL, 'دمج الزيارات 0258'
      );
      DELETE FROM public.supplier_pos WHERE id = v_po.id;
      v_pos := v_pos || v_po.po_number;
    ELSE
      INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_by)
      VALUES (r.entry_id, v_target, NULL);
    END IF;

    PERFORM public.record_equipment_card_event(
      v_target,
      'visit_joined',
      CASE WHEN v_own IS NULL
        THEN jsonb_build_object('entry_log_id', r.entry_id, 'via', 'merge_0258')
        ELSE jsonb_build_object('entry_log_id', r.entry_id, 'via', 'merge_0258', 'from_card_id', v_own)
      END
    );

    v_done := v_done || (r.code || ' ' || to_char(r.entry_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD'));
    v_own := NULL;
  END LOOP;

  IF cardinality(v_done) <> 12 OR cardinality(v_pos) <> 2 THEN
    RAISE EXCEPTION '0258: expected 12 visits and 2 draft POs, found % visits (%) and % POs (%)',
      cardinality(v_done), array_to_string(v_done, ', '),
      cardinality(v_pos), array_to_string(v_pos, ', ');
  END IF;

  RAISE NOTICE '0258: visits joined to the card before them (%): %',
    cardinality(v_done), array_to_string(v_done, ', ');
  RAISE NOTICE '0258: empty draft POs deleted and recorded (%): %',
    cardinality(v_pos), array_to_string(v_pos, ', ');
END;
$$;

ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;
