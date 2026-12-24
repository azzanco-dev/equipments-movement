-- ===========================================================================
-- 0292: «رجوع للتعديل» of a supplier PO puts the pricing of its cards back
-- to draft too
-- ===========================================================================
-- Owner 2026-12-24: he returned an approved supplier PO to edit and the
-- rental contract («عقد التاجير») of its units still read «الاسعار معتمدة».
-- Asked whether a PO return should put its contracts' prices back to draft,
-- he answered: «المفروض العقد يرجع مسودة».
--
-- The rule before (0189): return_supplier_po_approval put the PO back to
-- draft and did NOT touch the pricing of its cards, while the card-side
-- return (return_equipment_card_pricing, 0174 / 0189 / 0223 / 0252) returns
-- the card AND its approved PO. So after a PO return the supplier price was
-- editable while the contract still said its prices were approved on the old
-- supplier price and margin, and the PO was never approved again by the card
-- linkage (it fires when a card's pricing is approved, and they still were).
--
-- The rule now: the PO return also returns, exactly as the card-side return
-- does for one card (pricing_status draft, pricing_approved_at / by cleared,
-- the card event pricing_returned), every card of the PO's lines that
--   1. has APPROVED pricing (a draft card has nothing to return),
--   2. is NOT the card of an Al-Azani unit (0252: its pricing is the client
--      price alone, its approval never approved a supplier PO and its return
--      never returns one; the card holds the unit's visits in the company +
--      project, not this PO's price), and
--   3. has THIS PO as its LATEST supplier PO (created_at DESC, id DESC — the
--      supplier side of a card in sales_equipment_cards, in the approval and
--      in the card-side return). A card whose latest PO is another PO was
--      approved on that other PO's price: returning it here would leave that
--      other PO approved beside a draft card, which the card-side return
--      never does. It stays approved, and it does not hold this PO's
--      re-approval (the linkage only waits for cards in draft).
-- Months that are already ready for invoicing or invoiced do NOT stop the
-- return, as they do not stop the card-side return: no hours writer, month
-- status or invoice reads pricing_status, and an invoice line freezes its
-- amounts when it is added (0236 sales, 0239 / 0244 supplier), so an issued
-- invoice never moves; a month not yet invoiced is computed on read, as
-- after any card-side return.
--
-- The card event pricing_returned carries the card-side payload (note,
-- client_price, client_price_source, supplier_po_id, supplier_po_returned:
-- true) plus via = 'supplier_po_return'; the PO event approval_returned keeps
-- via = 'manual' and gains cards_returned (the count) and card_ids.
--
-- Getting it approved again: unchanged. approve_equipment_card_pricing
-- approves the draft PO once every line's card is approved and no line is
-- unpriced (0174 / 0193), and a PO returned to draft KEEPS its official
-- number (0190): the re-approval issues none. The manual approve_supplier_po
-- stays (by someone other than the creator); it approves the PO alone.
--
-- Permission: purchasing.approve, as before. The cards are returned on that
-- key without sales.approve, as the card-side return returns the PO on
-- sales.approve without purchasing.approve: each return carries its linked
-- side with it.
--
-- Lock order: the card-side return and approve_equipment_card_pricing lock
-- the CARD, then the PO. This function now does the same: a first look at
-- the PO without a lock (invalid_po, po_not_approved before anything is
-- locked), then every card of its lines FOR UPDATE in card id order, then
-- the PO FOR UPDATE, and the approval checked again under it. No path holds
-- a PO lock while waiting for a card lock of the pricing side, so this can
-- not deadlock with a card-side return or approval (each of those holds at
-- most one card, and no PO, while it waits). Two PO returns sharing a card
-- take the cards in the same id order. An approved PO's lines cannot change
-- (0160's po_approved_locked, every line writer takes the PO lock), and a
-- line of a card is added or removed only under that card's lock (0193), so
-- the cards locked first are the cards returned; the line set is read again
-- under the PO lock and any card not yet locked is locked then (only if the
-- PO was returned, edited and approved again between the first look and the
-- PO lock).
--
-- Nothing else changes: the function is replaced WHOLE from its newest
-- definition (0189); same signature, same return (void), same grants. The
-- card-side return is not touched.

CREATE OR REPLACE FUNCTION public.return_supplier_po_approval(
  p_po_id uuid,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_note text;
  v_card record;
  v_eff record;
  v_card_ids uuid[] := '{}'::uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('purchasing.approve') THEN
    RAISE EXCEPTION 'purchasing_approve_required'
      USING ERRCODE = '42501',
            HINT = 'Returning a supplier purchase order to draft needs the purchasing.approve permission.';
  END IF;

  -- 0292: a first look without a lock, so a refusal locks nothing.
  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'po_not_approved'
      USING ERRCODE = '55000',
            HINT = 'Only an approved PO is returned to draft.';
  END IF;

  -- The note: trimmed, blank = none, at most 500 characters.
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  -- 0292: the cards of its lines first, in card id order — the card-side
  -- order (card, then PO) of return_equipment_card_pricing and
  -- approve_equipment_card_pricing.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT l.equipment_card_id
    FROM public.supplier_po_equipment l
    WHERE l.supplier_po_id = p_po_id
  )
  ORDER BY c.id
  FOR UPDATE OF c;

  -- The PO row lock: every write to the PO and its lines takes it too.
  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'po_not_approved'
      USING ERRCODE = '55000',
            HINT = 'Only an approved PO is returned to draft.';
  END IF;

  -- 0292: the line set again under the PO lock (it is fixed now); a card
  -- already locked above is taken again at once, any other is locked here.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT l.equipment_card_id
    FROM public.supplier_po_equipment l
    WHERE l.supplier_po_id = p_po_id
  )
  ORDER BY c.id
  FOR UPDATE OF c;

  -- 0292 (owner 2026-12-24, «المفروض العقد يرجع مسودة»): the pricing of its
  -- cards back to draft, as return_equipment_card_pricing does for one card
  -- — an approved card, not of an Al-Azani unit, whose LATEST supplier PO
  -- is this one.
  FOR v_card IN
    SELECT c.id
    FROM public.equipment_cards c
    WHERE c.id IN (
      SELECT l.equipment_card_id
      FROM public.supplier_po_equipment l
      WHERE l.supplier_po_id = p_po_id
    )
      AND c.pricing_status = 'approved'
      AND NOT public.equipment_card_is_alazani(c.id)
      AND (
        SELECT sl.supplier_po_id
        FROM public.supplier_po_equipment sl
        JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
        WHERE sl.equipment_card_id = c.id
        ORDER BY sp.created_at DESC, sp.id DESC
        LIMIT 1
      ) = p_po_id
    ORDER BY c.id
  LOOP
    -- 0223: the effective client price, for the event.
    SELECT * INTO v_eff
    FROM public.equipment_card_effective_client_price(v_card.id);

    UPDATE public.equipment_cards
    SET pricing_status = 'draft',
        pricing_approved_at = NULL,
        pricing_approved_by = NULL
    WHERE id = v_card.id;

    PERFORM public.record_equipment_card_event(
      v_card.id,
      'pricing_returned',
      jsonb_build_object(
        'note', v_note,
        'client_price', v_eff.eff_price,
        'client_price_source', v_eff.eff_source,
        'supplier_po_id', p_po_id,
        'supplier_po_returned', true,
        'via', 'supplier_po_return'
      )
    );

    v_card_ids := v_card_ids || v_card.id;
  END LOOP;

  UPDATE public.supplier_pos
  SET approval_status = 'draft',
      approved_at = NULL,
      approved_by = NULL
  WHERE id = p_po_id;

  -- The 0174 event, with via = manual (the card-pricing return writes
  -- via = card_pricing and its card_id). 0292: the cards returned with it.
  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    p_po_id, 'approval_returned',
    jsonb_build_object(
      'via', 'manual',
      'note', v_note,
      'approved_at', v_po.approved_at,
      'approved_by', v_po.approved_by,
      'cards_returned', cardinality(v_card_ids),
      'card_ids', to_jsonb(v_card_ids)
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.return_supplier_po_approval(uuid, text) IS
  '0189 «رجوع للتعديل»: puts an APPROVED supplier PO back into draft (po_not_approved otherwise; invalid_po), clearing approved_at / approved_by and recording the event approval_returned {via: manual, note, approved_at, approved_by} with the optional note (trimmed, at most 500 characters: invalid_note), so the PO and its lines are editable again — the way to change an approved PO now that a PO is never closed. Needs purchasing.approve (purchasing_approve_required). 0292 (owner 2026-12-24, «المفروض العقد يرجع مسودة»): the pricing of its cards goes back to draft too — every card of its lines with approved pricing, not of an Al-Azani unit, whose LATEST supplier PO is this one — as return_equipment_card_pricing does for one card (event pricing_returned {note, client_price, client_price_source, supplier_po_id, supplier_po_returned: true, via: supplier_po_return}); the PO event gains cards_returned and card_ids. Locks the cards (id order), then the PO: the card-side order. The PO keeps its official number (0190); approving its cards'' prices again approves it again.';

REVOKE ALL ON FUNCTION public.return_supplier_po_approval(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_supplier_po_approval(uuid, text)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
