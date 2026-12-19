-- ===========================================================================
-- 0260: the split visits the owner chose to merge after group «ا» (2026-12-19)
-- ===========================================================================
-- Owner 2026-12-19: after 0258 he was sent the 20 split visits left
-- (split-visits-remaining.xlsx) and wrote his decision per unit in the column
-- «قرارك». Merged here, seven units:
--   «ادمج» — TK-EX-11: the return visit of 2026-11-08 has no card; it joins
--     the card of its 2026-05-20 visit (PO-2026120306). It was out 16 days
--     (the workshop), longer than group «ا»'s 8.
--   «ادمج ويتحذف الـ PO» — A103 (PO-2026110006), F090 (PO-2026120613), F101
--     (PO-2026120616), U254 (PO-2026120661), and «ادمج, انا حدثت السعر» —
--     A290 (PO-2026110008; he made both client prices 15,500 a month): the
--     return visit has a card of its own on a PO of one line with an ISSUED
--     number (approved). That card goes, its visit joins the card before it,
--     and its PO is recorded in supplier_po_deletions and deleted. The PO
--     numbers stay a gap (as PO 0043, 2026-11-22): 0190 / 0193 never delete
--     an issued number from the screens; this is the owner's own decision for
--     these five. A103's return card also sits on the rental contract
--     PO20251103011, which already holds its kept card at the same price and
--     unit; that second contract line is deleted with it (recorded in the
--     visit_joined event).
--   «ادمج الي لها نفس ترقيم الشركة» — A301: of its three Boulevard visits,
--     2026-10-13 and 2026-10-14 carry the same company number R3037 (the
--     2026-02-24 visit has R2866 and stays alone). The 2026-10-14 card holds
--     everything (the contract PO20240101476, November's hours, a sales
--     invoice line, DRAFT-0018); the 2026-10-13 card holds nothing but an
--     unpriced DRAFT-0606. So the 2026-10-13 visit joins the 2026-10-14 card
--     (the LATER one), which then takes it as its first visit (entry_log_id,
--     as 0252's entry_exit_logs_alazani_card_moved keeps it), and DRAFT-0606
--     goes the same way as above.
-- Left as they are on his word («اتركها»): F071, U207, U180 and the units
-- whose return card already has hours, a contract or invoices.
--
-- Under each unit's advisory key hashtextextended(equipment_id::text, 0), the
-- kept card then the donor card locked:
--   1. Both visits are found by unit code and Saudi entry day (exactly one
--      site entry each), in the same company and project, and the kept card
--      is of that unit and place.
--   2. The donor card (the visit's own card, when it has one) holds nothing
--      but that visit: no other visit, month, hold, note or invoice line; a
--      contract line only on a contract where the kept card has a line at
--      the same price and unit; exactly one supplier line, on the expected
--      PO, which holds that line only. Its prices are NULL or equal to the
--      kept card's (client price and unit, supplier price and unit).
--   3. Its events move to the kept card, its visit link moves to the kept
--      card, the PO's events are archived, the contract line (A103), the PO
--      line, the card and the PO are deleted, and the PO is recorded in
--      supplier_po_deletions (deleted_by NULL, deleted_by_name «دمج الزيارات
--      0260», merged_into_card_id in the line).
--   4. A visit with no card gets its link inserted.
--   5. The kept card's first visit is its earliest (A301 only changes).
--   6. A card event visit_joined {entry_log_id, via: merge_0260,
--      from_card_id?, contract_line_removed?} on the kept card.
-- «اخر تعديل» does not move: equipment_cards_updated_at is disabled around
-- the block. Exactly 7 visits, 6 POs and 1 contract line, else it raises and
-- rolls back; a database without these units skips with a NOTICE.
-- ===========================================================================

ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;

DO $$
DECLARE
  -- code, the joining visit's Saudi entry day, the kept card's visit day, the
  -- donor card's PO (NULL = the joining visit has no card).
  v_plan constant text[][] := ARRAY[
    ARRAY['TK-EX-11', '2026-11-08', '2026-05-20', NULL],
    ARRAY['A103',     '2026-11-08', '2026-01-07', 'PO-2026110006'],
    ARRAY['A290',     '2026-11-07', '2026-01-09', 'PO-2026110008'],
    ARRAY['F090',     '2026-10-31', '2026-01-19', 'PO-2026120613'],
    ARRAY['F101',     '2026-10-15', '2026-06-10', 'PO-2026120616'],
    ARRAY['U254',     '2026-10-15', '2026-08-13', 'PO-2026120661'],
    ARRAY['A301',     '2026-10-13', '2026-10-14', 'DRAFT-0606']
  ];
  i integer;
  v_code text;
  v_po_number text;
  v_equipment_id uuid;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_kept_entry public.entry_exit_logs%ROWTYPE;
  v_n integer;
  v_target uuid;
  v_own uuid;
  v_target_row public.equipment_cards%ROWTYPE;
  v_own_row public.equipment_cards%ROWTYPE;
  v_line public.supplier_po_equipment%ROWTYPE;
  v_target_line public.supplier_po_equipment%ROWTYPE;
  v_po public.supplier_pos%ROWTYPE;
  v_client_line public.client_po_equipment%ROWTYPE;
  v_client_po_number text;
  v_contract_removed jsonb;
  v_events jsonb;
  v_first uuid;
  v_done text[] := ARRAY[]::text[];
  v_pos text[] := ARRAY[]::text[];
  v_contract_lines integer := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.code IN ('TK-EX-11', 'A103', 'A290', 'F090', 'F101', 'U254', 'A301')
  ) THEN
    RAISE NOTICE '0260: none of the expected units exist here, nothing merged';
    RETURN;
  END IF;

  FOR i IN 1 .. array_length(v_plan, 1) LOOP
    v_code := v_plan[i][1];
    v_po_number := v_plan[i][4];
    v_own := NULL;
    v_contract_removed := NULL;

    SELECT e.id INTO v_equipment_id FROM public.equipment e WHERE e.code = v_code;
    IF v_equipment_id IS NULL THEN
      RAISE EXCEPTION '0260: unit % not found', v_code;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_equipment_id::text, 0));

    -- 1. The two visits, by Saudi entry day.
    SELECT count(*) INTO v_n FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_equipment_id AND l.movement_context = 'site'
      AND l.movement_type = 'entry'
      AND (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_plan[i][2]::date;
    IF v_n <> 1 THEN
      RAISE EXCEPTION '0260: % — % site entries on %', v_code, v_n, v_plan[i][2];
    END IF;
    SELECT * INTO v_entry FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_equipment_id AND l.movement_context = 'site'
      AND l.movement_type = 'entry'
      AND (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_plan[i][2]::date;

    SELECT count(*) INTO v_n FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_equipment_id AND l.movement_context = 'site'
      AND l.movement_type = 'entry'
      AND (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_plan[i][3]::date;
    IF v_n <> 1 THEN
      RAISE EXCEPTION '0260: % — % site entries on %', v_code, v_n, v_plan[i][3];
    END IF;
    SELECT * INTO v_kept_entry FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_equipment_id AND l.movement_context = 'site'
      AND l.movement_type = 'entry'
      AND (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_plan[i][3]::date;

    IF v_entry.company_id IS DISTINCT FROM v_kept_entry.company_id
       OR v_entry.project_id IS DISTINCT FROM v_kept_entry.project_id THEN
      RAISE EXCEPTION '0260: % — the two visits are not in the same company and project', v_code;
    END IF;

    SELECT v.equipment_card_id INTO v_target
    FROM public.equipment_card_visits v WHERE v.entry_log_id = v_kept_entry.id;
    IF v_target IS NULL THEN
      RAISE EXCEPTION '0260: % — the visit of % has no card', v_code, v_plan[i][3];
    END IF;
    SELECT v.equipment_card_id INTO v_own
    FROM public.equipment_card_visits v WHERE v.entry_log_id = v_entry.id;
    IF v_own = v_target THEN
      RAISE EXCEPTION '0260: % — already on the card', v_code;
    END IF;

    SELECT * INTO v_target_row FROM public.equipment_cards c WHERE c.id = v_target FOR UPDATE;
    IF v_target_row.equipment_id <> v_equipment_id
       OR v_target_row.company_id IS DISTINCT FROM v_entry.company_id
       OR v_target_row.project_id IS DISTINCT FROM v_entry.project_id THEN
      RAISE EXCEPTION '0260: % — the kept card % is of another unit or place', v_code, v_target;
    END IF;

    IF (v_own IS NULL) <> (v_po_number IS NULL) THEN
      RAISE EXCEPTION '0260: % — expected % card on the joining visit', v_code,
        CASE WHEN v_po_number IS NULL THEN 'no' ELSE 'a' END;
    END IF;

    IF v_own IS NOT NULL THEN
      SELECT * INTO v_own_row FROM public.equipment_cards c WHERE c.id = v_own FOR UPDATE;

      -- 2. Nothing on the donor card but that visit.
      IF EXISTS (SELECT 1 FROM public.equipment_card_visits x WHERE x.equipment_card_id = v_own AND x.entry_log_id <> v_entry.id)
         OR EXISTS (SELECT 1 FROM public.equipment_card_months x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.equipment_card_month_holds x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.equipment_card_month_notes x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.sales_invoice_lines x WHERE x.equipment_card_id = v_own)
         OR EXISTS (SELECT 1 FROM public.supplier_invoice_lines x WHERE x.equipment_card_id = v_own) THEN
        RAISE EXCEPTION '0260: % — the donor card % holds records', v_code, v_own;
      END IF;

      -- A contract line only where the kept card has one on the same
      -- contract, at the same price and unit (A103).
      IF (SELECT count(*) FROM public.client_po_equipment x WHERE x.equipment_card_id = v_own) > 1 THEN
        RAISE EXCEPTION '0260: % — the donor card % is on several contract lines', v_code, v_own;
      END IF;
      SELECT * INTO v_client_line FROM public.client_po_equipment x
      WHERE x.equipment_card_id = v_own FOR UPDATE;
      IF v_client_line.id IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.client_po_equipment k
          WHERE k.equipment_card_id = v_target
            AND k.client_po_id = v_client_line.client_po_id
            AND k.price IS NOT DISTINCT FROM v_client_line.price
            AND k.rate_unit IS NOT DISTINCT FROM v_client_line.rate_unit
        ) THEN
          RAISE EXCEPTION '0260: % — the donor card''s contract line has no twin on the kept card', v_code;
        END IF;
        SELECT cp.po_number INTO v_client_po_number
        FROM public.client_pos cp WHERE cp.id = v_client_line.client_po_id;
        v_contract_removed := jsonb_build_object(
          'client_po_id', v_client_line.client_po_id,
          'client_po_number', v_client_po_number,
          'line_id', v_client_line.id,
          'price', v_client_line.price,
          'rate_unit', v_client_line.rate_unit
        );
      END IF;

      -- Its one supplier line, on the expected PO of that line only.
      IF (SELECT count(*) FROM public.supplier_po_equipment x WHERE x.equipment_card_id = v_own) <> 1 THEN
        RAISE EXCEPTION '0260: % — the donor card % is not on exactly one PO line', v_code, v_own;
      END IF;
      SELECT * INTO v_line FROM public.supplier_po_equipment x
      WHERE x.equipment_card_id = v_own FOR UPDATE;
      SELECT * INTO v_po FROM public.supplier_pos p WHERE p.id = v_line.supplier_po_id FOR UPDATE;
      IF v_po.po_number <> v_po_number
         OR (SELECT count(*) FROM public.supplier_po_equipment x WHERE x.supplier_po_id = v_po.id) <> 1 THEN
        RAISE EXCEPTION '0260: % — the donor card''s PO % is not % of one line', v_code, v_po.po_number, v_po_number;
      END IF;

      -- The same prices, where the donor card has one.
      IF v_own_row.client_price IS NOT NULL
         AND (v_own_row.client_price IS DISTINCT FROM v_target_row.client_price
              OR v_own_row.client_price_unit IS DISTINCT FROM v_target_row.client_price_unit) THEN
        RAISE EXCEPTION '0260: % — the client price differs (% against %)', v_code,
          v_own_row.client_price, v_target_row.client_price;
      END IF;
      SELECT * INTO v_target_line FROM public.supplier_po_equipment x
      WHERE x.equipment_card_id = v_target ORDER BY x.created_at, x.id LIMIT 1;
      IF v_target_line.id IS NULL THEN
        RAISE EXCEPTION '0260: % — the kept card has no PO line', v_code;
      END IF;
      IF v_line.price IS NOT NULL
         AND (v_target_line.price IS DISTINCT FROM v_line.price
              OR v_target_line.rate_unit IS DISTINCT FROM v_line.rate_unit) THEN
        RAISE EXCEPTION '0260: % — the supplier price differs (% against %)', v_code,
          v_line.price, v_target_line.price;
      END IF;

      -- 3. History and visit move; the donor card and its PO go.
      UPDATE public.equipment_card_events ev SET equipment_card_id = v_target
      WHERE ev.equipment_card_id = v_own;
      UPDATE public.equipment_card_visits v SET equipment_card_id = v_target
      WHERE v.entry_log_id = v_entry.id;

      SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.created_at, e.seq), '[]'::jsonb)
      INTO v_events FROM public.supplier_po_events e WHERE e.supplier_po_id = v_po.id;

      IF v_client_line.id IS NOT NULL THEN
        DELETE FROM public.client_po_equipment WHERE id = v_client_line.id;
        v_contract_lines := v_contract_lines + 1;
      END IF;
      DELETE FROM public.supplier_po_equipment WHERE id = v_line.id;
      DELETE FROM public.equipment_cards WHERE id = v_own;

      INSERT INTO public.supplier_po_deletions (
        po_id, po_number, lessor_id, owner_class, company_id, project_id,
        start_date, notes, po_created_at, po_created_by, lines, events,
        deleted_by, deleted_by_name
      ) VALUES (
        v_po.id, v_po.po_number, v_po.lessor_id, v_po.owner_class, v_po.company_id,
        v_po.project_id, v_po.start_date, v_po.notes, v_po.created_at, v_po.created_by,
        jsonb_build_array(jsonb_build_object(
          'line_id', v_line.id,
          'equipment_id', v_equipment_id,
          'equipment_code', v_code,
          'card_id', v_own,
          'card_deleted', true,
          'merged_into_card_id', v_target,
          'approval_status', v_po.approval_status,
          'price', v_line.price,
          'rate_unit', v_line.rate_unit,
          'note', v_line.note
        )),
        v_events, NULL, 'دمج الزيارات 0260'
      );
      DELETE FROM public.supplier_pos WHERE id = v_po.id;
      v_pos := v_pos || v_po.po_number;
    ELSE
      -- 4. A visit with no card.
      INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_by)
      VALUES (v_entry.id, v_target, NULL);
    END IF;

    -- 5. The kept card's first visit is its earliest.
    SELECT l.id INTO v_first
    FROM public.equipment_card_visits v
    JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
    WHERE v.equipment_card_id = v_target
    ORDER BY l.recorded_at, l.id
    LIMIT 1;
    UPDATE public.equipment_cards c SET entry_log_id = v_first
    WHERE c.id = v_target AND c.entry_log_id IS DISTINCT FROM v_first;

    -- 6. The event.
    PERFORM public.record_equipment_card_event(
      v_target,
      'visit_joined',
      jsonb_strip_nulls(jsonb_build_object(
        'entry_log_id', v_entry.id,
        'via', 'merge_0260',
        'from_card_id', v_own,
        'contract_line_removed', v_contract_removed
      ))
    );

    v_done := v_done || (v_code || ' ' || v_plan[i][2]);
  END LOOP;

  IF cardinality(v_done) <> 7 OR cardinality(v_pos) <> 6 OR v_contract_lines <> 1 THEN
    RAISE EXCEPTION '0260: expected 7 visits, 6 POs and 1 contract line, found % (%), % (%) and %',
      cardinality(v_done), array_to_string(v_done, ', '),
      cardinality(v_pos), array_to_string(v_pos, ', '), v_contract_lines;
  END IF;

  RAISE NOTICE '0260: visits joined (%): %', cardinality(v_done), array_to_string(v_done, ', ');
  RAISE NOTICE '0260: POs deleted and recorded (%): %', cardinality(v_pos), array_to_string(v_pos, ', ');
END;
$$;

ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;
