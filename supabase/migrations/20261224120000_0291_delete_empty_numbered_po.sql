-- ===========================================================================
-- 0291: an EMPTY supplier PO is deleted even after its official number was
-- issued
-- ===========================================================================
-- Owner 2026-12-24: he returned an approved PO to edit, took its units off,
-- and the page offered no «حذف الامر»: «طالما الPO مافيه معدات خلاص عطني خيار
-- الحذف».
--
-- The rule before (0193, kept by 0252 and 0267): delete_supplier_po deletes a
-- DRAFT only while it still carries its draft reference (DRAFT-####); a PO
-- that was approved once and returned keeps its official number and was
-- refused with po_number_issued, so that the official numbers stay
-- contiguous (the lead's decision of 2026-11-12, told to the owner).
--
-- The rule now: that refusal holds only while the numbered PO still holds a
-- unit, or a supplier invoice line still names it (supplier_invoice_lines.
-- supplier_po_id is ON DELETE SET NULL: the invoice would silently lose its
-- link). An EMPTY returned PO is deleted. Its official number is NOT reused:
-- supplier_po_sequence only counts up, so the number stays a gap, as the
-- owner already accepted for PO 0043 and for the old Al-Azani POs; the PO,
-- its number and its events are kept in supplier_po_deletions like every
-- deleted PO. An approved PO is still locked (po_approved_locked): it is
-- returned first.
--
-- Nothing else changes: the function is replaced WHOLE from its newest
-- definition (0267), with that one condition and the comment; same
-- signature, same return, same grants. The page offers «حذف الامر» for a
-- draft with a draft reference (as before) or with no unit.

CREATE OR REPLACE FUNCTION public.delete_supplier_po(
  p_po_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_line public.supplier_po_equipment%ROWTYPE;
  v_card public.equipment_cards%ROWTYPE;
  v_unit record;
  v_code text;
  v_card_deleted boolean;
  v_lines jsonb := '[]'::jsonb;
  v_events jsonb;
  v_line_count integer := 0;
  v_cards_deleted integer := 0;
  v_actor_name text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  IF p_po_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.supplier_pos p WHERE p.id = p_po_id) THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;

  -- The lines first, then the PO: the order of update_supplier_po_equipment
  -- and remove_supplier_po_equipment (line, then PO).
  PERFORM 1
  FROM public.supplier_po_equipment l
  WHERE l.supplier_po_id = p_po_id
  ORDER BY l.id
  FOR UPDATE;

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.approval_status <> 'draft' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;
  -- 0190 / 0291: an official number stays issued while the PO still holds a
  -- unit or a supplier invoice line names it. An EMPTY returned PO is deleted
  -- (owner 2026-12-24) and its number stays a gap: the official counter
  -- (supplier_po_sequence) never goes back, and the PO is kept in
  -- supplier_po_deletions like every deleted PO.
  IF v_po.po_number !~ '^DRAFT-[0-9]{4,}$'
     AND (
       EXISTS (
         SELECT 1 FROM public.supplier_po_equipment l
         WHERE l.supplier_po_id = p_po_id
       )
       OR EXISTS (
         SELECT 1 FROM public.supplier_invoice_lines il
         WHERE il.supplier_po_id = p_po_id
       )
     ) THEN
    RAISE EXCEPTION 'po_number_issued'
      USING ERRCODE = '55000',
            HINT = 'A PO whose official number was issued is deleted only when it holds no unit and no supplier invoice line names it.';
  END IF;

  -- The history, before the cascade removes it.
  SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.created_at, e.seq), '[]'::jsonb)
  INTO v_events
  FROM public.supplier_po_events e
  WHERE e.supplier_po_id = p_po_id;

  -- Unit by unit in equipment-id order (two deletes never wait on each other
  -- in opposite orders): the unit's advisory key, the card row, then the
  -- line — the card rule of remove_supplier_po_equipment (0189).
  FOR v_unit IN
    SELECT DISTINCT c.equipment_id
    FROM public.supplier_po_equipment l
    JOIN public.equipment_cards c ON c.id = l.equipment_card_id
    WHERE l.supplier_po_id = p_po_id
    ORDER BY c.equipment_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_unit.equipment_id::text, 0));

    SELECT e.code INTO v_code
    FROM public.equipment e
    WHERE e.id = v_unit.equipment_id;

    FOR v_line IN
      SELECT l.*
      FROM public.supplier_po_equipment l
      JOIN public.equipment_cards c ON c.id = l.equipment_card_id
      WHERE l.supplier_po_id = p_po_id
        AND c.equipment_id = v_unit.equipment_id
      ORDER BY l.created_at, l.id
    LOOP
      SELECT * INTO v_card
      FROM public.equipment_cards c
      WHERE c.id = v_line.equipment_card_id
      FOR UPDATE;

      DELETE FROM public.supplier_po_equipment WHERE id = v_line.id;
      v_line_count := v_line_count + 1;
      v_card_deleted := false;

      IF v_card.pricing_status = 'draft'
         AND v_card.client_price IS NULL
         -- 0252: an Al-Azani card is its visits' own: never deleted here.
         AND NOT public.equipment_card_is_alazani(v_card.id)
         -- 0267: nor a card that holds a visit: the card is the visit's, not
         -- the PO's (it opens at the entry), so the visit keeps it.
         AND NOT EXISTS (
           SELECT 1 FROM public.equipment_card_visits cv
           WHERE cv.equipment_card_id = v_card.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.supplier_po_equipment l
           WHERE l.equipment_card_id = v_card.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.client_po_equipment l
           WHERE l.equipment_card_id = v_card.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.equipment_card_months m
           WHERE m.equipment_card_id = v_card.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.equipment_card_events ev
           WHERE ev.equipment_card_id = v_card.id
         ) THEN
        DELETE FROM public.equipment_cards WHERE id = v_card.id;
        v_card_deleted := true;
        v_cards_deleted := v_cards_deleted + 1;
      END IF;

      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'line_id', v_line.id,
        'equipment_id', v_card.equipment_id,
        'equipment_code', v_code,
        'card_id', v_card.id,
        'card_deleted', v_card_deleted,
        'price', v_line.price,
        'rate_unit', v_line.rate_unit,
        'note', v_line.note
      ));
    END LOOP;
  END LOOP;

  SELECT full_name INTO v_actor_name
  FROM public.profile_names
  WHERE id = auth.uid();

  INSERT INTO public.supplier_po_deletions (
    po_id, po_number, lessor_id, owner_class, company_id, project_id,
    start_date, notes, po_created_at, po_created_by, lines, events,
    deleted_by, deleted_by_name
  ) VALUES (
    v_po.id, v_po.po_number, v_po.lessor_id, v_po.owner_class, v_po.company_id,
    v_po.project_id, v_po.start_date, v_po.notes, v_po.created_at,
    v_po.created_by, v_lines, v_events, auth.uid(), v_actor_name
  );

  -- The events cascade (0136 ON DELETE CASCADE); no line is left.
  DELETE FROM public.supplier_pos WHERE id = v_po.id;

  RETURN jsonb_build_object(
    'po_id', v_po.id,
    'po_number', v_po.po_number,
    'line_count', v_line_count,
    'cards_deleted', v_cards_deleted
  );
END;
$$;

COMMENT ON FUNCTION public.delete_supplier_po(uuid) IS
  '0193 (owner 2026-11-12, «حذف الامر الدرافت مو موجود؟ سويه»): deletes a DRAFT supplier PO that still carries its draft reference (DRAFT-####) — po_approved_locked for an approved PO, po_number_issued for a draft that holds an official number (returned after an approval) while it still holds a unit or a supplier invoice line names it, invalid_po. Every line goes with the card rule of remove_supplier_po_equipment (the card too when nothing else uses it: draft pricing, no client price, no other supplier or client line, no month, no card event). The PO, its lines and its events are recorded in supplier_po_deletions first. An empty draft is deletable. Returns {po_id, po_number, line_count, cards_deleted}. Needs purchasing.manage. 0252: the card of an Al-Azani unit is never deleted (it holds its visits). 0267 (owner 2026-12-21, the card opens at the entry): nor is a card that holds a visit (an equipment_card_visits row): the visit keeps its card without a PO. 0291 (owner 2026-12-24, «طالما الPO مافيه معدات خلاص عطني خيار الحذف»): a returned PO with an official number is deleted too once it is EMPTY (no line, and no supplier invoice line names it); its number stays a gap.';

REVOKE ALL ON FUNCTION public.delete_supplier_po(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_supplier_po(uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
