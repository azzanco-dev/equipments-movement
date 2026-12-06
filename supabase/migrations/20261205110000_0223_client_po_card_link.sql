-- 0223: the rental cycle, stage 1 — the sales writers. The client price
-- lives on the RENTAL CONTRACT's unit line, the price unit lives ONCE on the
-- equipment card, and the card is the link between the documents. Apply
-- BEFORE the stage 1 screens, after 0222 (it reads client_pos.reference_type
-- and re-creates the 0222 view).
--
-- Owner decisions 2026-12-05 (evening), which reverse the first draft of
-- this file (never applied):
--   «لا يكون في العقد» — the client price is stored on the rental contract's
--     unit line (client_po_equipment.price), NOT on the card;
--   «الفكرة من الكرت انه يربط المستندات ببعض: الحركة, بPO المورد, بعقد
--     العميل, بالساعات التشغيلية الشهرية» — the card is a LINK;
--   «ممكن نحط في الكرت الاشياء المشتركة بين عقد العميل وPo المورد», then
--     «تمام امشي عليه» — the PRICE UNIT is stored once on the card
--     (equipment_cards.rate_unit) and both prices read it; purchasing sets
--     it (the unit of the card's LATEST supplier line, created_at DESC,
--     id DESC of the PO, the 0189 rule), sales never chooses a unit;
--   the prices already typed on cards (equipment_cards.client_price with its
--     client_price_unit, the «اسعار المعدات» value) STAY IN FORCE, untouched,
--     until the unit is linked to a rental contract; the link call carries
--     the price (the screen pre-fills it from the old one). No contract is
--     ever created automatically; a company / project may have several.
--   Unchanged: «عقد التاجير» = client_pos (database names stay), the
--   reference type + number (optional here, a later migration enforces
--   them), no end date, no standard hours, «نسبة ايجار الدوام الاضافي» on the
--   contract; the approval «اعتماد الاسعار والهامش» stays on the card.
--
-- THE EFFECTIVE CLIENT PRICE of a card = the price of its client line (the
-- line on the OPEN client PO first, else the latest line — the lateral of
-- sales_equipment_cards) whenever the card has ANY client line, even a NULL
-- price («تحتاج سعر»); only a card with NO client line falls back to the
-- legacy equipment_cards.client_price (unit = the legacy client_price_unit).
--
-- A. client_po_events_type_check: 0169's list plus equipment_removed.
-- B. The objects of the never-applied first draft are dropped if a rehearsal
--    left them: the trigger / function sync_client_lines_from_card_price and
--    the trigger supplier_po_equipment_card_price_unit with its function
--    follow_card_price_unit_from_supplier_line().
-- C. Backfill (equipment_cards_updated_at, client_po_equipment_updated_at
--    and client_po_equipment_touch_po DISABLED around it, so no updated_at
--    moves): every card's rate_unit := the unit of its latest supplier line
--    where it differs — EXCEPT the cards of unit B113, left as they are on
--    the owner's word (2026-12-06; the closing guard skips them too); then
--    the rate_unit of every line on an OPEN client PO
--    := its card's where it differs (client PO event line_updated {via:
--    '0223'}, no actor). The legacy client_price / client_price_unit are not
--    touched, nor any pricing state.
-- D. equipment_card_effective_client_price(p_card_id uuid) — NEW helper
--    (SQL, STABLE, SECURITY DEFINER, executable by nobody): eff_price,
--    eff_unit, eff_source ('contract' | 'card' | NULL), eff_client_po_id,
--    eff_client_line_id. Used by the writers below.
-- E. Trigger client_po_equipment_card_rate_unit (BEFORE INSERT OR UPDATE OF
--    rate_unit, equipment_card_id ON client_po_equipment; function
--    guard_client_line_rate_unit()): a client line's rate_unit must equal
--    its card's rate_unit, else card_price_unit_from_supplier (55000,
--    DETAIL = the card's unit).
-- F. Trigger supplier_po_equipment_card_rate_unit (AFTER INSERT OR UPDATE OF
--    rate_unit OR DELETE ON supplier_po_equipment; function
--    follow_card_rate_unit_from_supplier_line()): when the row is its card's
--    LATEST supplier line — on a DELETE: the card's new latest line, if the
--    card has one left — and that line's unit differs from card.rate_unit,
--    the card takes it (the card first, so E accepts the lines), the card's
--    lines on OPEN client POs take it WITH THEIR PRICE CLEARED (owner
--    2026-12-06, «تتفرغ القيمة»: NULL = «تحتاج سعر», sales types the rental
--    value again in the new unit; client PO event price_changed — or
--    line_updated for a line that had no price, the 0169 / 0185 rule —
--    {via, old_price, new_price: null, old_rate_unit, new_rate_unit, …}),
--    and an APPROVED card pricing goes back to draft (card event
--    pricing_returned {via, old_unit, new_unit, …}); a draft card needs
--    nothing more. via = 'supplier_unit_changed' (insert / edit) or
--    'supplier_line_removed' (delete; the payloads add
--    removed_supplier_line_id / removed_supplier_po_id). A card with no
--    supplier line left keeps its unit. The supplier PO's own approval, the
--    contract quantity and the legacy client_price / client_price_unit are
--    not touched.
-- G. link_cards_to_client_po(p_client_po_id uuid, p_items jsonb) RETURNS
--    integer — NEW, sales.manage. Items [{card_id, price|null,
--    quantity|null, note|null}]: the line takes the GIVEN price and the
--    card's rate_unit; an approved card whose given price (or unit) differs
--    from its effective price before the link goes back to draft (card event
--    pricing_returned {via: 'contract_price', old_price, new_price, …}); the
--    same price keeps the approval.
-- H. create_client_po — the 0190 body VERBATIM plus p_additional_shift_pct,
--    p_cards (through G) and p_reference_type; the eight-argument function
--    is DROPPED first.
-- I. update_client_po — the 0169 body VERBATIM plus the percentage, the
--    number typed later and the reference type; the four-argument function
--    is DROPPED first.
-- J. update_client_po_equipment — the 0185 body VERBATIM (same signature)
--    plus: the card row locked FIRST; a price change on a card whose pricing
--    is approved → card_pricing_approved_locked; a unit other than the
--    card's → card_price_unit_from_supplier (E raises it too).
-- K. remove_client_po_equipment(p_line_id uuid) RETURNS void — NEW,
--    sales.manage; refused with card_pricing_approved_locked when the
--    card's pricing is approved (removing the line changes its effective
--    price: return the approval first).
-- L. set_equipment_card_client_price (same signature; the 0185 batch
--    set_equipment_card_client_prices passes through it, unchanged): for a
--    card with a line on an OPEN client PO the price is written THROUGH to
--    that line (client PO event price_changed {via: 'card_prices'}; a unit
--    other than the card's → card_price_unit_from_supplier; the card's
--    legacy columns untouched); for any other card the 0185 behaviour
--    verbatim (legacy columns, the unit as sent).
-- M. approve_equipment_card_pricing — the 0193 body VERBATIM except the
--    client side reads the EFFECTIVE price and unit (contract line first,
--    legacy otherwise); the pricing_approved payload gains
--    client_price_source and, from a contract, client_po_id /
--    client_line_id. Supplier side, PO linkage, number at approval (0190)
--    and the unpriced-line rule (0193) exactly as they are.
-- N. return_equipment_card_pricing — the 0189 body VERBATIM except the
--    payload's client_price is the effective one, with client_price_source.
-- O. sales_equipment_cards — the 0222 definition VERBATIM plus six trailing
--    columns: card_rate_unit, effective_client_price,
--    effective_client_price_unit, client_price_source, effective_margin,
--    effective_margin_pct (the 0185 margin rule — both prices set and the
--    same unit — over the effective price). The old columns keep their
--    meaning, so the live screens are unchanged.
-- P. The closing guard.
--
-- Lock order: a card row is locked BEFORE a client PO or a client line by
-- every writer here (link: the cards in card_id order, then the PO);
-- approval keeps card, then supplier PO. The supplier unit trigger (F) runs
-- inside a purchasing write that already holds the supplier PO, then takes
-- the card: a concurrent approval of the same card may deadlock, which
-- PostgreSQL detects (one call fails and is retried). On a DELETE it locks
-- the card row (already held by remove_supplier_po_equipment /
-- delete_supplier_po, which take the line(s), the PO, the unit's advisory
-- key and the card first) and then the card's lines on open client POs
-- (FOR UPDATE, by id) — the same rows, in the same order, as on an update.
--
-- New stable tokens: invalid_additional_shift_pct (22023),
-- invalid_reference_type (22023), card_not_at_po_project (55000),
-- card_price_unit_from_supplier (55000). Reused: invalid_price,
-- card_pricing_approved_locked. No new permission key, no new event type
-- besides equipment_removed (a payload's via needs no CHECK). Every
-- callable function: SECURITY DEFINER, SET search_path = public, pg_temp,
-- REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE TO authenticated, a COMMENT;
-- the helper and the trigger functions are executable by nobody.
--
-- KNOWN GAPS (accepted):
--   - When the unit flips (F), the open contract line's price is cleared but
--     its contract QUANTITY (counted in the price unit) is kept under the new
--     unit (3 months would read 3 days): not part of the owner's decision of
--     2026-12-06 — to be asked.
--   - The latest supplier line is followed on INSERT, UPDATE OF rate_unit
--     and DELETE only: a raw UPDATE of a line's equipment_card_id /
--     supplier_po_id, or of a supplier PO's created_at, changes which line
--     is latest without the trigger (no application function does any of
--     them).
--   - add_client_po_equipment (0188, the hidden «PO العملاء» dialogs) is not
--     re-created: a unit other than an existing card's is refused by E, and
--     a price it gives to an approved card does not return the approval.
--   - A closed client PO's lines keep the unit they had when the card's unit
--     later moves (history).
--   - The live «اسعار المعدات» page reads the LEGACY columns
--     (card_client_price, card_margin): for a card on an open contract its
--     typed price goes to the contract line and the page keeps showing the
--     legacy value until the new screens ship.
--
-- Rollout: 0222, then 0223, then 0224; then the stage 1 screens.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal (counts only)
-- ===========================================================================
-- 1. Cards whose rate_unit differs from the unit of their LATEST supplier
--    line (what C changes), by pricing status:
--
--   SELECT c.pricing_status, c.rate_unit AS card_unit, s.rate_unit AS supplier_unit,
--          count(*) AS cards
--   FROM public.equipment_cards c
--   CROSS JOIN LATERAL (
--     SELECT sl.rate_unit
--     FROM public.supplier_po_equipment sl
--     JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
--     WHERE sl.equipment_card_id = c.id
--     ORDER BY sp.created_at DESC, sp.id DESC
--     LIMIT 1
--   ) s
--   WHERE c.rate_unit <> s.rate_unit
--   GROUP BY 1, 2, 3
--   ORDER BY 1, 2, 3;
--
-- 2. Client lines whose unit differs from their card's, by PO status (C
--    aligns the open ones; the guard refuses any left):
--
--   SELECT p.status, count(*) AS lines,
--          count(*) FILTER (WHERE l.rate_unit <> c.rate_unit) AS unit_differs
--   FROM public.client_po_equipment l
--   JOIN public.client_pos p ON p.id = l.client_po_id
--   JOIN public.equipment_cards c ON c.id = l.equipment_card_id
--   GROUP BY 1;
--
-- 3. Priced cards whose LEGACY unit differs from their supplier line's (left
--    exactly as they are; on production B113, U180, U068):
--
--   SELECT e.code, c.client_price, c.client_price_unit, s.rate_unit AS supplier_unit,
--          c.pricing_status
--   FROM public.equipment_cards c
--   JOIN public.equipment e ON e.id = c.equipment_id
--   CROSS JOIN LATERAL (
--     SELECT sl.rate_unit
--     FROM public.supplier_po_equipment sl
--     JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
--     WHERE sl.equipment_card_id = c.id
--     ORDER BY sp.created_at DESC, sp.id DESC
--     LIMIT 1
--   ) s
--   WHERE c.client_price IS NOT NULL
--     AND c.client_price_unit <> s.rate_unit
--   ORDER BY e.code;
--
-- 4. Cards by the source of their effective client price (after C):
--
--   SELECT client_price_source, pricing_status, count(*) AS cards
--   FROM public.sales_equipment_cards
--   GROUP BY 1, 2
--   ORDER BY 1, 2;

-- ===========================================================================
-- A. The client PO events gain equipment_removed
-- ===========================================================================
ALTER TABLE public.client_po_events
  DROP CONSTRAINT client_po_events_type_check;
ALTER TABLE public.client_po_events
  ADD CONSTRAINT client_po_events_type_check CHECK (
    event_type IN (
      'created', 'updated', 'equipment_added', 'line_updated', 'price_changed', 'closed',
      'equipment_removed'
    )
  );

COMMENT ON TABLE public.client_po_events IS
  '0169 / 0223: append-only audit of a client PO (created, updated, equipment_added, line_updated, price_changed, closed and, since 0223, equipment_removed) with the actor and the actor''s name at the time. Read by sales.view; written only by the sales functions and, since 0223, by the card unit trigger (price_changed / line_updated, via supplier_unit_changed or supplier_line_removed); no update or delete path. The PO page orders by (created_at, seq).';

-- ===========================================================================
-- B. The never-applied first draft's objects, if a rehearsal left them
-- ===========================================================================
DROP TRIGGER IF EXISTS sync_client_lines_from_card_price ON public.equipment_cards;
DROP FUNCTION IF EXISTS public.sync_client_lines_from_card_price();
DROP TRIGGER IF EXISTS supplier_po_equipment_card_price_unit ON public.supplier_po_equipment;
DROP FUNCTION IF EXISTS public.follow_card_price_unit_from_supplier_line();

-- ===========================================================================
-- C. Backfill: the card's unit is its latest supplier line's; the open
--    client lines follow the card
-- ===========================================================================
-- Not an edit by a user: no updated_at moves (cards, client lines, and the
-- client PO the line trigger would touch).
ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;
ALTER TABLE public.client_po_equipment DISABLE TRIGGER client_po_equipment_updated_at;
ALTER TABLE public.client_po_equipment DISABLE TRIGGER client_po_equipment_touch_po;

UPDATE public.equipment_cards c
SET rate_unit = s.rate_unit
FROM (
  SELECT DISTINCT ON (sl.equipment_card_id)
    sl.equipment_card_id AS card_id,
    sl.rate_unit
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  ORDER BY sl.equipment_card_id, sp.created_at DESC, sp.id DESC
) s
WHERE c.id = s.card_id
  -- Owner 2026-12-06 («طبق بس لا تسوي شي ل B113»): the cards of unit B113
  -- are left exactly as they are (its approved client price is per month
  -- against a supplier line per day; the team decides it later).
  AND NOT EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.id = c.equipment_id AND upper(btrim(e.code)) = 'B113'
  )
  AND c.rate_unit <> s.rate_unit;

WITH changed AS (
  UPDATE public.client_po_equipment l
  SET rate_unit = c.rate_unit
  FROM public.equipment_cards c, public.client_pos p, public.client_po_equipment prev
  WHERE c.id = l.equipment_card_id
    AND p.id = l.client_po_id
    AND p.status = 'open'
    AND prev.id = l.id
    AND l.rate_unit <> c.rate_unit
  RETURNING l.id, l.client_po_id, l.equipment_card_id, prev.rate_unit AS old_rate_unit,
            l.rate_unit AS new_rate_unit, l.price
)
INSERT INTO public.client_po_events (client_po_id, event_type, payload, actor_id, actor_name)
SELECT
  ch.client_po_id,
  'line_updated',
  jsonb_build_object(
    'via', '0223',
    'line_id', ch.id,
    'equipment_card_id', ch.equipment_card_id,
    'old_rate_unit', ch.old_rate_unit,
    'new_rate_unit', ch.new_rate_unit,
    'price', ch.price
  ),
  NULL,
  NULL
FROM changed ch;

ALTER TABLE public.client_po_equipment ENABLE TRIGGER client_po_equipment_touch_po;
ALTER TABLE public.client_po_equipment ENABLE TRIGGER client_po_equipment_updated_at;
ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;

COMMENT ON COLUMN public.equipment_cards.rate_unit IS
  '0136 / 0185 / 0223: THE price unit of the card (month, week, day or hour), shared by both sides: it equals the rate_unit of the card''s LATEST supplier line (supplier PO created_at DESC, id DESC) — set by purchasing through the trigger supplier_po_equipment_card_rate_unit (0223) — and every client line of the card must carry it (trigger client_po_equipment_card_rate_unit). A card on no supplier line keeps the unit it was created with. The legacy client_price_unit is NOT this column.';

-- ===========================================================================
-- D. The effective client price of a card (internal helper)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.equipment_card_effective_client_price(p_card_id uuid)
RETURNS TABLE (
  eff_price numeric,
  eff_unit text,
  eff_source text,
  eff_client_po_id uuid,
  eff_client_line_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    CASE WHEN cl.line_id IS NOT NULL THEN cl.price ELSE c.client_price END,
    CASE
      WHEN cl.line_id IS NOT NULL THEN cl.rate_unit
      WHEN c.client_price IS NOT NULL THEN c.client_price_unit
    END,
    CASE
      WHEN cl.line_id IS NOT NULL THEN 'contract'
      WHEN c.client_price IS NOT NULL THEN 'card'
    END,
    cl.po_id,
    cl.line_id
  FROM public.equipment_cards c
  LEFT JOIN LATERAL (
    SELECT l.id AS line_id, p.id AS po_id, l.price, l.rate_unit
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = c.id
    ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
    LIMIT 1
  ) cl ON true
  WHERE c.id = p_card_id;
$$;

COMMENT ON FUNCTION public.equipment_card_effective_client_price(uuid) IS
  '0223: the EFFECTIVE client price of one card — the price and unit of its client line (the line on the OPEN client PO first, else the latest; source contract, even when the price is NULL) whenever the card has any client line, else the legacy equipment_cards.client_price with client_price_unit (source card; NULL source when the card has neither). Internal: called by the sales writers; not callable by clients.';

REVOKE ALL ON FUNCTION public.equipment_card_effective_client_price(uuid)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- E. A client line carries its card's unit
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.guard_client_line_rate_unit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_unit text;
BEGIN
  SELECT c.rate_unit INTO v_card_unit
  FROM public.equipment_cards c
  WHERE c.id = NEW.equipment_card_id;

  IF v_card_unit IS NOT NULL AND NEW.rate_unit IS DISTINCT FROM v_card_unit THEN
    RAISE EXCEPTION 'card_price_unit_from_supplier'
      USING ERRCODE = '55000',
            DETAIL = v_card_unit,
            HINT = 'The unit of a client line is the card''s unit, set by purchasing.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_client_line_rate_unit() IS
  '0223: BEFORE INSERT / UPDATE OF rate_unit, equipment_card_id trigger of client_po_equipment — the line''s rate_unit must equal its card''s rate_unit (the unit purchasing set), else card_price_unit_from_supplier (55000, DETAIL = the card''s unit). Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_client_line_rate_unit()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER client_po_equipment_card_rate_unit
  BEFORE INSERT OR UPDATE OF rate_unit, equipment_card_id ON public.client_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_client_line_rate_unit();

-- ===========================================================================
-- F. The card's unit follows its latest supplier line
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.follow_card_rate_unit_from_supplier_line()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_latest_line_id uuid;
  v_latest record;
  v_card_id uuid;
  v_new_unit text;
  v_supplier_line_id uuid;
  v_supplier_po_id uuid;
  v_via text;
  v_removed_line_id uuid;
  v_removed_po_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_returned boolean := false;
  v_line record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- A deleted line: the card follows its NEW latest supplier line (the
    -- 0189 order). remove_supplier_po_equipment and delete_supplier_po
    -- delete the line in its own statement, so the card still exists here
    -- (supplier_po_equipment.equipment_card_id is ON DELETE RESTRICT); a
    -- card with no supplier line left keeps its unit (the caller may delete
    -- the card right after).
    SELECT sl.id, sl.supplier_po_id, sl.rate_unit INTO v_latest
    FROM public.supplier_po_equipment sl
    JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
    WHERE sl.equipment_card_id = OLD.equipment_card_id
    ORDER BY sp.created_at DESC, sp.id DESC
    LIMIT 1;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    v_card_id := OLD.equipment_card_id;
    v_new_unit := v_latest.rate_unit;
    v_supplier_line_id := v_latest.id;
    v_supplier_po_id := v_latest.supplier_po_id;
    v_via := 'supplier_line_removed';
    v_removed_line_id := OLD.id;
    v_removed_po_id := OLD.supplier_po_id;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.rate_unit IS NOT DISTINCT FROM OLD.rate_unit THEN
      RETURN NULL;
    END IF;

    -- Only the card's LATEST supplier line (the 0189 order) sets its unit.
    SELECT sl.id INTO v_latest_line_id
    FROM public.supplier_po_equipment sl
    JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
    WHERE sl.equipment_card_id = NEW.equipment_card_id
    ORDER BY sp.created_at DESC, sp.id DESC
    LIMIT 1;
    IF v_latest_line_id IS DISTINCT FROM NEW.id THEN
      RETURN NULL;
    END IF;
    v_card_id := NEW.equipment_card_id;
    v_new_unit := NEW.rate_unit;
    v_supplier_line_id := NEW.id;
    v_supplier_po_id := NEW.supplier_po_id;
    v_via := 'supplier_unit_changed';
  END IF;

  -- The card row lock (the sales writers and the approval take it first;
  -- on a DELETE through the purchasing functions it is already held).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_card_id
  FOR UPDATE;
  IF NOT FOUND OR v_card.rate_unit = v_new_unit THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_eff
  FROM public.equipment_card_effective_client_price(v_card.id);

  -- An approved price in another unit is checked again: back to draft.
  v_returned := v_card.pricing_status = 'approved';

  -- The card first: the guard (E) of the lines below reads its new unit.
  UPDATE public.equipment_cards
  SET rate_unit = v_new_unit,
      pricing_status = CASE WHEN v_returned THEN 'draft' ELSE pricing_status END,
      pricing_approved_at = CASE WHEN v_returned THEN NULL ELSE pricing_approved_at END,
      pricing_approved_by = CASE WHEN v_returned THEN NULL ELSE pricing_approved_by END
  WHERE id = v_card.id;

  -- The card's lines on OPEN client POs follow the card (closed POs are
  -- history). «تتفرغ القيمة» (owner 2026-12-06): a price typed in the old
  -- unit means nothing in the new one, so the line's price is CLEARED
  -- (NULL = «تحتاج سعر») and sales types it again; the old price stays in
  -- the event. The contract quantity is kept (see KNOWN GAPS).
  FOR v_line IN
    SELECT l.id, l.client_po_id, l.rate_unit, l.price
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = v_card.id
      AND p.status = 'open'
      AND l.rate_unit IS DISTINCT FROM v_new_unit
    ORDER BY l.id
    FOR UPDATE OF l
  LOOP
    UPDATE public.client_po_equipment
    SET rate_unit = v_new_unit,
        price = NULL
    WHERE id = v_line.id;

    PERFORM public.record_client_po_event(
      v_line.client_po_id,
      CASE WHEN v_line.price IS NOT NULL THEN 'price_changed' ELSE 'line_updated' END,
      jsonb_build_object(
        'via', v_via,
        'line_id', v_line.id,
        'equipment_card_id', v_card.id,
        'equipment_id', v_card.equipment_id,
        'old_price', v_line.price,
        'new_price', NULL::numeric,
        'old_rate_unit', v_line.rate_unit,
        'new_rate_unit', v_new_unit,
        'supplier_line_id', v_supplier_line_id,
        'supplier_po_id', v_supplier_po_id,
        'removed_supplier_line_id', v_removed_line_id,
        'removed_supplier_po_id', v_removed_po_id
      )
    );
  END LOOP;

  IF v_returned THEN
    PERFORM public.record_equipment_card_event(
      v_card.id,
      'pricing_returned',
      jsonb_build_object(
        'via', v_via,
        'note', NULL::text,
        'client_price', v_eff.eff_price,
        'client_price_source', v_eff.eff_source,
        'old_unit', v_card.rate_unit,
        'new_unit', v_new_unit,
        'supplier_line_id', v_supplier_line_id,
        'supplier_po_id', v_supplier_po_id,
        'removed_supplier_line_id', v_removed_line_id,
        'removed_supplier_po_id', v_removed_po_id,
        'supplier_po_returned', false
      )
    );
  END IF;

  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.follow_card_rate_unit_from_supplier_line() IS
  '0223: AFTER INSERT / UPDATE OF rate_unit / DELETE trigger of supplier_po_equipment — when the row is its card''s LATEST supplier line (supplier PO created_at DESC, id DESC), or, on a DELETE, when the card still has a supplier line, and that latest line''s unit differs from the card''s rate_unit, the card takes the unit, the card''s lines on OPEN client POs take it with their price CLEARED (NULL = «تحتاج سعر», owner 2026-12-06 «تتفرغ القيمة»; client PO event price_changed, or line_updated for a line that had no price, {via, old_price, new_price null, old_rate_unit, new_rate_unit}; the contract quantity is kept), and an APPROVED card pricing goes back to draft (card event pricing_returned {via, old_unit, new_unit}). via = supplier_unit_changed (insert / edit) or supplier_line_removed (delete). A card with no supplier line left keeps its unit. Never touches the supplier PO''s approval nor the legacy client_price / client_price_unit. Not callable by clients.';

REVOKE ALL ON FUNCTION public.follow_card_rate_unit_from_supplier_line()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_po_equipment_card_rate_unit
  AFTER INSERT OR UPDATE OF rate_unit OR DELETE ON public.supplier_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.follow_card_rate_unit_from_supplier_line();

-- ===========================================================================
-- G. link_cards_to_client_po
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.link_cards_to_client_po(
  p_client_po_id uuid,
  p_items jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_item jsonb;
  v_card_id uuid;
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_code text;
  v_price numeric(12, 2);
  v_quantity numeric;
  v_note text;
  v_line_id uuid;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_count integer := 0;
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  -- A non-empty array of {"card_id": uuid, "price": number|null (optional),
  -- "quantity": number|null (optional), "note": text|null (optional)}.
  IF p_items IS NULL
     OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'card_id') IS DISTINCT FROM 'string'
       OR COALESCE(jsonb_typeof(v_item -> 'quantity'), 'null') NOT IN ('number', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    -- The price: a JSON number 0 to 9999999999.99, or null / missing.
    IF COALESCE(jsonb_typeof(v_item -> 'price'), 'null') NOT IN ('number', 'null') THEN
      RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_card_id := (v_item ->> 'card_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;
    v_ids := v_ids || v_card_id;
  END LOOP;

  -- The cards first, locked in card_id order (every sales writer locks the
  -- card before the client PO), then the PO row.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id = ANY (v_ids)
  ORDER BY c.id
  FOR UPDATE;

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    v_card_id := (v_item ->> 'card_id')::uuid;

    SELECT * INTO v_card
    FROM public.equipment_cards c
    WHERE c.id = v_card_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
    END IF;
    -- The card belongs to the PO's company and project. No movement or
    -- visit check: the card IS the visit, inside the project or not.
    IF v_card.company_id IS DISTINCT FROM v_po.company_id
       OR v_card.project_id IS DISTINCT FROM v_po.project_id THEN
      SELECT e.code INTO v_code
      FROM public.equipment e
      WHERE e.id = v_card.equipment_id;
      RAISE EXCEPTION 'card_not_at_po_project'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(v_code, ''),
              HINT = 'The card belongs to another company or project than the client PO.';
    END IF;
    -- The price of the contract line («تحتاج سعر» while NULL).
    v_price := NULL;
    IF jsonb_typeof(v_item -> 'price') = 'number' THEN
      IF (v_item ->> 'price')::numeric < 0 OR (v_item ->> 'price')::numeric > 9999999999.99 THEN
        RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
      END IF;
      v_price := round((v_item ->> 'price')::numeric, 2);
    END IF;
    -- The contract quantity: optional, positive, in the line's unit (the
    -- add_client_po_equipment rule).
    v_quantity := (v_item ->> 'quantity')::numeric;
    IF v_quantity IS NOT NULL AND (v_quantity <= 0 OR v_quantity > 9999999999.99) THEN
      RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
    END IF;
    v_note := NULLIF(btrim(v_item ->> 'note'), '');
    IF char_length(v_note) > 500 THEN
      RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
    END IF;

    -- The card's effective price BEFORE the link (the legacy card price, or
    -- an earlier contract line's): what an approval was given on.
    SELECT * INTO v_eff
    FROM public.equipment_card_effective_client_price(v_card.id);

    -- The line: the GIVEN price, the CARD's unit (E), the PO's standard
    -- hours (the legacy NOT NULL column). The 0169 trigger refuses a card
    -- already on an open client PO with its own token.
    INSERT INTO public.client_po_equipment (
      client_po_id, equipment_card_id, price, rate_unit, standard_hours, quantity, note, created_by
    ) VALUES (
      v_po.id, v_card.id, v_price, v_card.rate_unit, v_po.standard_hours,
      v_quantity, v_note, auth.uid()
    )
    RETURNING id INTO v_line_id;

    PERFORM public.record_client_po_event(
      v_po.id, 'equipment_added',
      jsonb_build_object(
        'via', 'card_link',
        'line_id', v_line_id,
        'equipment_card_id', v_card.id,
        'equipment_id', v_card.equipment_id,
        'price', v_price,
        'rate_unit', v_card.rate_unit,
        'legacy_price', v_card.client_price,
        'legacy_price_unit', v_card.client_price_unit,
        'quantity', v_quantity,
        'entry_log_id', v_card.entry_log_id
      )
    );

    -- An approved pricing stays only when the contract keeps the price (and
    -- the unit) it was approved with; else it is checked again.
    IF v_card.pricing_status = 'approved'
       AND (v_price IS DISTINCT FROM v_eff.eff_price
            OR v_card.rate_unit IS DISTINCT FROM v_eff.eff_unit) THEN
      UPDATE public.equipment_cards
      SET pricing_status = 'draft',
          pricing_approved_at = NULL,
          pricing_approved_by = NULL
      WHERE id = v_card.id;

      PERFORM public.record_equipment_card_event(
        v_card.id,
        'pricing_returned',
        jsonb_build_object(
          'via', 'contract_price',
          'note', NULL::text,
          'client_price', v_eff.eff_price,
          'old_price', v_eff.eff_price,
          'new_price', v_price,
          'old_unit', v_eff.eff_unit,
          'new_unit', v_card.rate_unit,
          'client_po_id', v_po.id,
          'client_line_id', v_line_id,
          'supplier_po_returned', false
        )
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) IS
  '0223: links equipment CARDS to an OPEN client PO (rental contract; client_po_closed; invalid_client_po): p_items is a non-empty array of {card_id, price|null, quantity|null, note|null} (invalid_items; a price that is not a JSON number 0 to 9999999999.99 or null: invalid_price); the cards are locked in card_id order, then the PO; each card must exist (invalid_card) and belong to the PO''s company and project (card_not_at_po_project, DETAIL = the unit code) — no movement or visit check —, the quantity positive (invalid_quantity), the note at most 500 characters (invalid_note). Each line takes the GIVEN price, the card''s rate_unit and the PO''s standard hours; a card already on an open client PO is refused by the 0169 trigger (equipment_already_on_open_client_po). Event equipment_added {via: card_link, price, rate_unit, legacy_price, …} per line. An APPROVED card whose given price or unit differs from its effective price before the link goes back to draft (card event pricing_returned {via: contract_price, old_price, new_price}); the same price keeps the approval. Returns the number of lines added. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) TO authenticated;

-- ===========================================================================
-- H. create_client_po: 0190 verbatim plus the percentage and the cards
-- ===========================================================================
-- The eight-argument function is dropped first: kept beside the new one, a
-- named call of the live screens could not tell the two apart.
DROP FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb);

CREATE FUNCTION public.create_client_po(
  p_company_id uuid,
  p_project_id uuid,
  p_po_number text,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_standard_hours integer DEFAULT 260,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_cards jsonb DEFAULT '[]'::jsonb,
  p_reference_type text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_number text;
  v_standard_hours integer;
  v_notes text;
  v_item jsonb;
  v_pct numeric(5, 2);
  v_reference_type text;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  -- The client's own number: trimmed, at most 60 characters. 0190: it is
  -- optional; a blank one takes an internal reference below.
  v_number := NULLIF(btrim(p_po_number), '');
  IF v_number IS NOT NULL AND char_length(v_number) > 60 THEN
    RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
  END IF;
  IF v_number IS NOT NULL THEN
    -- Unique per client company, compared as upper(btrim()).
    IF EXISTS (
      SELECT 1 FROM public.client_pos p
      WHERE p.company_id = p_company_id
        AND upper(btrim(p.po_number)) = upper(v_number)
    ) THEN
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
    END IF;
  ELSE
    -- 0190: the next internal reference CPO-#### that this client does not
    -- already use (a client may have typed one as its own number).
    LOOP
      v_number := public.next_client_po_ref();
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.client_pos p
        WHERE p.company_id = p_company_id
          AND upper(btrim(p.po_number)) = upper(v_number)
      );
    END LOOP;
  END IF;
  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_standard_hours := COALESCE(p_standard_hours, 260);
  IF v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND jsonb_typeof(p_equipment) <> 'array' THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نسبة ايجار الدوام الاضافي %», optional, 0 to 100.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := round(p_additional_shift_pct, 2);
  -- 0223: the cards to link (an array; empty = none).
  IF p_cards IS NOT NULL AND jsonb_typeof(p_cards) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نوع المستند المرجعي»: NULL or blank = not set, else one of the
  -- three. Independent of the number (no cross-check).
  v_reference_type := NULLIF(btrim(p_reference_type), '');
  IF v_reference_type IS NOT NULL
     AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
    RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
  END IF;

  BEGIN
    INSERT INTO public.client_pos (
      company_id, project_id, po_number, issue_date, expiry_date, standard_hours,
      notes, created_by, additional_shift_pct, reference_type
    ) VALUES (
      p_company_id, p_project_id, v_number, p_issue_date, p_expiry_date, v_standard_hours,
      v_notes, auth.uid(), v_pct, v_reference_type
    )
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent creation with the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    v_id, 'created',
    jsonb_build_object(
      'po_number', v_number,
      'company_id', p_company_id,
      'project_id', p_project_id,
      'issue_date', p_issue_date,
      'expiry_date', p_expiry_date,
      'standard_hours', v_standard_hours,
      'additional_shift_pct', v_pct,
      'reference_type', v_reference_type
    )
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_client_po_equipment or the whole call is rolled back. Each item:
  -- {"equipment_id": uuid, "price": number|null, "rate_unit":
  -- "month"|"day"|"hour"|null, "standard_hours": integer|null, "quantity":
  -- number|null, "note": text|null}.
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_client_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'standard_hours', '')::integer,
      NULLIF(v_item->>'quantity', '')::numeric,
      v_item->>'note'
    );
  END LOOP;

  -- 0223: the cards, in the same transaction, through the card link.
  IF p_cards IS NOT NULL AND jsonb_array_length(p_cards) > 0 THEN
    PERFORM public.link_cards_to_client_po(v_id, p_cards);
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text) IS
  '0169/0190/0223: creates an open client PO for one company and project under the client''s own number (trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number) — 0190: the number is optional, a blank one stores the next internal reference CPO-#### (next_client_po_ref) that the company does not already use —, with its issue date, optional expiry date (invalid_expiry_date when before the issue date), default standard hours (260), notes and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct, 0 to 100 or NULL: invalid_additional_shift_pct) and «نوع المستند المرجعي» (p_reference_type: NULL or blank = not set, else contract / po / quotation: invalid_reference_type; independent of the number), and, in the same transaction, its lines: p_equipment ([{equipment_id, price|null, rate_unit, standard_hours|null, quantity|null, note}]) through add_client_po_equipment, then p_cards ([{card_id, price|null, quantity|null, note|null}], 0223: each line takes the given price and the card''s unit) through link_cards_to_client_po; a refused line rolls the whole call back. A PO with neither stays allowed. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)
  TO authenticated;

-- ===========================================================================
-- I. update_client_po: 0169 verbatim plus the percentage and the number
-- ===========================================================================
DROP FUNCTION public.update_client_po(uuid, date, date, text);

CREATE FUNCTION public.update_client_po(
  p_client_po_id uuid,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_clear_additional_shift boolean DEFAULT false,
  p_po_number text DEFAULT NULL,
  p_reference_type text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_notes text;
  v_pct numeric(5, 2);
  v_number text;
  v_reference_type text;
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;

  -- 0223: «نسبة ايجار الدوام الاضافي %»: NULL = unchanged, the clear flag =
  -- back to NULL (both at once is ambiguous and refused), else 0 to 100.
  IF COALESCE(p_clear_additional_shift, false) AND p_additional_shift_pct IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := CASE
    WHEN COALESCE(p_clear_additional_shift, false) THEN NULL
    WHEN p_additional_shift_pct IS NOT NULL THEN round(p_additional_shift_pct, 2)
    ELSE v_po.additional_shift_pct
  END;

  -- 0223: the client's number typed later (NULL or blank = unchanged):
  -- trimmed, at most 60 characters, unique per company.
  v_number := NULLIF(btrim(p_po_number), '');
  IF v_number IS NULL THEN
    v_number := v_po.po_number;
  ELSE
    IF char_length(v_number) > 60 THEN
      RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.client_pos p
      WHERE p.company_id = v_po.company_id
        AND p.id <> v_po.id
        AND upper(btrim(p.po_number)) = upper(v_number)
    ) THEN
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
    END IF;
  END IF;

  -- 0223: «نوع المستند المرجعي»: NULL = unchanged, blank = cleared to NULL,
  -- else one of the three. Independent of the number (no cross-check).
  IF p_reference_type IS NULL THEN
    v_reference_type := v_po.reference_type;
  ELSE
    v_reference_type := NULLIF(btrim(p_reference_type), '');
    IF v_reference_type IS NOT NULL
       AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
      RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_issue_date = v_po.issue_date
     AND p_expiry_date IS NOT DISTINCT FROM v_po.expiry_date
     AND v_notes IS NOT DISTINCT FROM v_po.notes
     AND v_pct IS NOT DISTINCT FROM v_po.additional_shift_pct
     AND v_number = v_po.po_number
     AND v_reference_type IS NOT DISTINCT FROM v_po.reference_type THEN
    RETURN;
  END IF;

  BEGIN
    UPDATE public.client_pos
    SET issue_date = p_issue_date,
        expiry_date = p_expiry_date,
        notes = v_notes,
        additional_shift_pct = v_pct,
        po_number = v_number,
        reference_type = v_reference_type
    WHERE id = p_client_po_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent change to the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    p_client_po_id, 'updated',
    jsonb_build_object(
      'old_issue_date', v_po.issue_date,
      'new_issue_date', p_issue_date,
      'old_expiry_date', v_po.expiry_date,
      'new_expiry_date', p_expiry_date,
      'old_notes', v_po.notes,
      'new_notes', v_notes,
      'old_additional_shift_pct', v_po.additional_shift_pct,
      'new_additional_shift_pct', v_pct,
      'old_po_number', v_po.po_number,
      'new_po_number', v_number,
      'old_reference_type', v_po.reference_type,
      'new_reference_type', v_reference_type
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) IS
  '0169/0223: changes the issue date, the expiry date (NULL = none) and the notes of an OPEN client PO and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, 0 to 100; p_clear_additional_shift = back to NULL; both at once or out of range: invalid_additional_shift_pct) and the client''s number (p_po_number: NULL or blank = unchanged; trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number) and «نوع المستند المرجعي» (p_reference_type: NULL = unchanged, blank = cleared, else contract / po / quotation: invalid_reference_type; independent of the number), recording old and new (event updated). The company and the project never change. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) TO authenticated;


-- ===========================================================================
-- J. update_client_po_equipment: 0185 verbatim, the card locked first
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.update_client_po_equipment(
  p_line_id uuid,
  p_price numeric,
  p_rate_unit text DEFAULT NULL,
  p_standard_hours integer DEFAULT NULL,
  p_quantity numeric DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.client_po_equipment%ROWTYPE;
  v_status text;
  v_equipment_id uuid;
  v_note text;
  v_price_changed boolean;
  v_rate_unit text;
  v_standard_hours integer;
  v_card_id uuid;
  v_card public.equipment_cards%ROWTYPE;
BEGIN
  PERFORM public.assert_sales_manage();

  -- 0223: the card row first (every sales writer locks the card before the
  -- client PO and its line). A line never changes its card.
  SELECT l.equipment_card_id INTO v_card_id
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_card_id
  FOR UPDATE;

  SELECT * INTO v_line
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.status INTO v_status
  FROM public.client_pos p
  WHERE p.id = v_line.client_po_id
  FOR UPDATE;
  IF v_status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  -- NULL = «تحتاج سعر»: the price is a value, not "unchanged".
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  -- The unit and the standard hours are NOT NULL on the line: nothing given
  -- keeps the line's own. 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), v_line.rate_unit);
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0223: the unit is the card's (purchasing's); another one is refused
  -- (the trigger client_po_equipment_card_rate_unit says the same).
  IF v_rate_unit IS DISTINCT FROM v_card.rate_unit THEN
    RAISE EXCEPTION 'card_price_unit_from_supplier'
      USING ERRCODE = '55000',
            DETAIL = v_card.rate_unit,
            HINT = 'The unit of a client line is the card''s unit, set by purchasing.';
  END IF;
  v_standard_hours := COALESCE(p_standard_hours, v_line.standard_hours);
  IF v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  -- The quantity and the note are values: NULL clears the ceiling / note.
  IF p_quantity IS NOT NULL AND (p_quantity <= 0 OR p_quantity > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  v_price_changed := p_price IS DISTINCT FROM v_line.price;
  -- 0223: the line's price is the card's client price: an approved pricing
  -- is locked (return it for editing first).
  IF v_price_changed AND v_card.pricing_status = 'approved' THEN
    RAISE EXCEPTION 'card_pricing_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is approved; return it for editing first.';
  END IF;
  IF NOT v_price_changed
     AND v_rate_unit = v_line.rate_unit
     AND v_standard_hours = v_line.standard_hours
     AND p_quantity IS NOT DISTINCT FROM v_line.quantity
     AND v_note IS NOT DISTINCT FROM v_line.note THEN
    RETURN;
  END IF;

  SELECT c.equipment_id INTO v_equipment_id
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.client_po_equipment
  SET price = p_price,
      rate_unit = v_rate_unit,
      standard_hours = v_standard_hours,
      quantity = p_quantity,
      note = v_note
  WHERE id = v_line.id;

  PERFORM public.record_client_po_event(
    v_line.client_po_id,
    CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END,
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'old_price', v_line.price,
      'new_price', p_price,
      'old_rate_unit', v_line.rate_unit,
      'new_rate_unit', v_rate_unit,
      'old_standard_hours', v_line.standard_hours,
      'new_standard_hours', v_standard_hours,
      'old_quantity', v_line.quantity,
      'new_quantity', p_quantity,
      'old_note', v_line.note,
      'new_note', v_note
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text) IS
  '0169/0185/0223: changes one line of an OPEN client PO (client_po_closed; invalid_line) — its price (NULL = «تحتاج سعر»; 0 to 9999999999.99: invalid_price), unit (NULL = unchanged; since 0223 only the card''s rate_unit is accepted: card_price_unit_from_supplier), standard hours, contract quantity and note — and records price_changed or line_updated with old and new. 0223: the line''s price is the card''s effective client price, so a price change on a card whose pricing is approved is refused (card_pricing_approved_locked); the card row is locked before the line and the PO. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text) TO authenticated;

-- ===========================================================================
-- K. remove_client_po_equipment
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.remove_client_po_equipment(p_line_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_po_id uuid;
  v_status text;
  v_card public.equipment_cards%ROWTYPE;
  v_line public.client_po_equipment%ROWTYPE;
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT l.client_po_id, l.equipment_card_id INTO v_po_id, v_card_id
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  -- The card first, then the PO, then the line (the order of every sales
  -- writer).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_card_id
  FOR UPDATE;

  SELECT p.status INTO v_status
  FROM public.client_pos p
  WHERE p.id = v_po_id
  FOR UPDATE;
  IF v_status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_line
  FROM public.client_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  -- Removing the line changes the card's effective client price: an
  -- approved pricing is returned first.
  IF v_card.pricing_status = 'approved' THEN
    RAISE EXCEPTION 'card_pricing_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is approved; return it for editing first.';
  END IF;

  -- The line goes; the card stays (the supplier side and its months use it).
  DELETE FROM public.client_po_equipment WHERE id = v_line.id;

  PERFORM public.record_client_po_event(
    v_line.client_po_id, 'equipment_removed',
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_card_id', v_line.equipment_card_id,
      'equipment_id', v_card.equipment_id,
      'price', v_line.price,
      'rate_unit', v_line.rate_unit,
      'quantity', v_line.quantity,
      'note', v_line.note
    )
  );
END;
$$;

COMMENT ON FUNCTION public.remove_client_po_equipment(uuid) IS
  '0223: removes one line from an OPEN client PO (client_po_closed; invalid_line for an unknown line); the card itself is kept. Refused while the card''s pricing is approved (card_pricing_approved_locked: the line is the card''s client price). Records the event equipment_removed {line_id, equipment_card_id, equipment_id, price, rate_unit, quantity, note}. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.remove_client_po_equipment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_client_po_equipment(uuid) TO authenticated;

-- ===========================================================================
-- L. set_equipment_card_client_price: write-through to the open contract
--    line, else 0185 verbatim
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.set_equipment_card_client_price(
  p_card_id uuid,
  p_price numeric,
  p_rate_unit text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_price numeric(12, 2);
  v_unit text;
  v_given_unit text;
  v_line public.client_po_equipment%ROWTYPE;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_card_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- The card, locked first (approval and the batch queue here too).
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- An approved pricing is locked: return it for editing first.
  IF v_card.pricing_status = 'approved' THEN
    RAISE EXCEPTION 'card_pricing_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is approved; return it for editing first.';
  END IF;

  -- NULL = no price; else numeric(12, 2) >= 0 (NaN is numeric too).
  IF p_price IS NOT NULL
     AND (p_price = 'NaN'::numeric OR p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  v_price := round(p_price, 2);

  -- 0223 (owner 2026-12-05, «لا يكون في العقد»): a card on an OPEN rental
  -- contract has its client price on that contract's line — the price is
  -- written THROUGH to the line (the PO, then the line, locked after the
  -- card); the card's legacy columns are not touched.
  SELECT l.* INTO v_line
  FROM public.client_po_equipment l
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE l.equipment_card_id = p_card_id
    AND p.status = 'open'
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1;
  IF FOUND THEN
    v_given_unit := NULLIF(btrim(p_rate_unit), '');
    IF v_given_unit IS NOT NULL AND v_given_unit NOT IN ('month', 'week', 'day', 'hour') THEN
      RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
    END IF;
    IF v_given_unit IS NOT NULL AND v_given_unit <> v_card.rate_unit THEN
      RAISE EXCEPTION 'card_price_unit_from_supplier'
        USING ERRCODE = '55000',
              DETAIL = v_card.rate_unit,
              HINT = 'The unit of a client price is the card''s unit, set by purchasing.';
    END IF;

    PERFORM 1
    FROM public.client_pos p
    WHERE p.id = v_line.client_po_id
    FOR UPDATE;
    SELECT * INTO v_line
    FROM public.client_po_equipment l
    WHERE l.id = v_line.id
    FOR UPDATE;

    -- Nothing changed: no write, no event.
    IF v_price IS NOT DISTINCT FROM v_line.price THEN
      RETURN;
    END IF;

    UPDATE public.client_po_equipment
    SET price = v_price
    WHERE id = v_line.id;

    PERFORM public.record_client_po_event(
      v_line.client_po_id,
      'price_changed',
      jsonb_build_object(
        'via', 'card_prices',
        'line_id', v_line.id,
        'equipment_card_id', p_card_id,
        'equipment_id', v_card.equipment_id,
        'old_price', v_line.price,
        'new_price', v_price,
        'rate_unit', v_line.rate_unit
      )
    );
    RETURN;
  END IF;

  -- No open contract line: the 0185 behaviour, on the card's legacy price.
  -- 0185: the unit of the price; nothing given keeps the card's own.
  v_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), v_card.client_price_unit);
  IF v_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;

  -- Nothing changed: no write, no event.
  IF v_price IS NOT DISTINCT FROM v_card.client_price
     AND v_unit = v_card.client_price_unit THEN
    RETURN;
  END IF;

  UPDATE public.equipment_cards
  SET client_price = v_price,
      client_price_unit = v_unit
  WHERE id = p_card_id;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'client_price_changed',
    jsonb_build_object(
      'old_price', v_card.client_price,
      'new_price', v_price,
      'old_unit', v_card.client_price_unit,
      'new_unit', v_unit
    )
  );
END;
$$;

COMMENT ON FUNCTION public.set_equipment_card_client_price(uuid, numeric, text) IS
  '0174/0185/0223: sets the client''s rental price (excluding VAT) of one equipment card — NULL = no price, else 0 to 9999999999.99 (invalid_price) — unless the card''s pricing is approved (card_pricing_approved_locked). 0223: for a card with a line on an OPEN client PO (rental contract) the price is written THROUGH to that line (client PO event price_changed {via: card_prices}; p_rate_unit NULL or the card''s rate_unit, else card_price_unit_from_supplier; the card''s legacy columns untouched); any other card keeps the 0185 behaviour on its legacy client_price / client_price_unit (p_rate_unit month|week|day|hour, NULL = unchanged; invalid_rate_unit; event client_price_changed {old_price, new_price, old_unit, new_unit}). No event when nothing changed. Locks the card row first. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.set_equipment_card_client_price(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_equipment_card_client_price(uuid, numeric, text) TO authenticated;

COMMENT ON FUNCTION public.set_equipment_card_client_prices(jsonb) IS
  '0174/0185/0223: the batch save of the card prices: p_items is an array of {card_id, price|null, rate_unit|null (optional)} (shape → invalid_items), each set through set_equipment_card_client_price in order inside ONE transaction (0223: a card on an open rental contract writes through to its line), so any refused item refuses the whole batch with its own token. Returns the number of items processed (an empty array → 0). Needs sales.manage.';

-- ===========================================================================
-- M. approve_equipment_card_pricing: 0193 verbatim, the effective client
--    price
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.approve_equipment_card_pricing(p_card_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_line public.supplier_po_equipment%ROWTYPE;
  v_po public.supplier_pos%ROWTYPE;
  v_po_approved boolean := false;
  v_line_count integer;
  v_po_number text;
  v_draft_ref text;
BEGIN
  PERFORM public.assert_sales_approve();

  IF p_card_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;
  IF v_card.pricing_status <> 'draft' THEN
    RAISE EXCEPTION 'card_pricing_not_draft'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is already approved.';
  END IF;

  -- 0223: the EFFECTIVE client price — the rental contract's line when the
  -- card has one (even unpriced), else the legacy card price. Every writer
  -- of either locks the card first, so it holds until the end.
  SELECT * INTO v_eff
  FROM public.equipment_card_effective_client_price(p_card_id);
  IF v_eff.eff_price IS NULL THEN
    RAISE EXCEPTION 'card_pricing_no_client_price'
      USING ERRCODE = '55000',
            HINT = 'The card needs a client price before approval.';
  END IF;

  -- The supplier line: the line of the card's LATEST supplier PO, as the
  -- view does (0189: a card may sit on several POs and none is «open»).
  SELECT sl.* INTO v_line
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = p_card_id
  ORDER BY sp.created_at DESC, sp.id DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_pricing_no_supplier_line'
      USING ERRCODE = '55000',
            HINT = 'The card sits on no supplier PO.';
  END IF;

  -- The PO row lock: every purchasing write and approve_supplier_po take it,
  -- so nothing changes the PO or its lines between the checks and the update.
  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;

  -- 0193: the line again, under the PO lock, so the price and the unit
  -- checked below are the locked ones (the card lock above keeps the choice
  -- of the latest PO's line: no line of this card is added or removed
  -- meanwhile).
  SELECT * INTO v_line
  FROM public.supplier_po_equipment sl
  WHERE sl.id = v_line.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_pricing_no_supplier_line'
      USING ERRCODE = '55000',
            HINT = 'The card sits on no supplier PO.';
  END IF;

  IF v_line.price IS NULL THEN
    RAISE EXCEPTION 'card_pricing_no_supplier_price'
      USING ERRCODE = '55000',
            HINT = 'The supplier line of the card needs a price before approval.';
  END IF;

  -- 0193 (owner 2026-11-12, «اذا اختلفت الوحدة يرفض»): the client price and
  -- the supplier line are in the same unit (a daily line with a daily client
  -- price is fine). 0223: the effective unit — a contract line carries the
  -- card's unit, so only a legacy card price can still differ.
  IF v_eff.eff_unit IS DISTINCT FROM v_line.rate_unit THEN
    RAISE EXCEPTION 'card_pricing_unit_mismatch'
      USING ERRCODE = '55000',
            HINT = format(
              'The client price is per %s and the supplier line per %s; the units must match.',
              v_eff.eff_unit, v_line.rate_unit
            );
  END IF;

  UPDATE public.equipment_cards
  SET pricing_status = 'approved',
      pricing_approved_at = now(),
      pricing_approved_by = auth.uid()
  WHERE id = p_card_id;

  -- Owner 2026-11-04 («الاعتماد يخلي PO المورد يصير معتمد»): when every line
  -- of the PO sits on a card whose pricing is approved (this one included,
  -- updated above) and the PO is a draft, the PO becomes approved —
  -- directly, not through approve_supplier_po: its purchasing.approve and
  -- self-approval checks belong to the manual path. A PO with other cards
  -- still in draft waits for them. 0193: so does a PO with an unpriced line.
  IF v_po.approval_status = 'draft' THEN
    SELECT count(*) INTO v_line_count
    FROM public.supplier_po_equipment l
    WHERE l.supplier_po_id = v_po.id;
    IF v_line_count > 0 AND NOT EXISTS (
      SELECT 1
      FROM public.supplier_po_equipment l
      JOIN public.equipment_cards c ON c.id = l.equipment_card_id
      WHERE l.supplier_po_id = v_po.id
        AND c.pricing_status <> 'approved'
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.supplier_po_equipment l
      WHERE l.supplier_po_id = v_po.id
        AND l.price IS NULL
    ) THEN
      v_po_approved := true;
    END IF;
  END IF;

  -- 0190: the number the PO ends up with, decided before the card event —
  -- the first approval issues the official number in place of the draft
  -- reference; a PO returned to draft keeps the number it had.
  v_po_number := v_po.po_number;
  IF v_po_approved AND v_po.po_number ~ '^DRAFT-[0-9]{4,}$' THEN
    v_draft_ref := v_po.po_number;
    v_po_number := public.next_supplier_po_number();
  END IF;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'pricing_approved',
    jsonb_build_object(
      'client_price', v_eff.eff_price,
      'client_price_unit', v_eff.eff_unit,
      'client_price_source', v_eff.eff_source,
      'supplier_price', v_line.price,
      'supplier_rate_unit', v_line.rate_unit,
      'supplier_po_id', v_po.id,
      'supplier_po_number', v_po_number,
      'supplier_po_approved', v_po_approved
    )
      || CASE
           WHEN v_eff.eff_source = 'contract' THEN jsonb_build_object(
             'client_po_id', v_eff.eff_client_po_id,
             'client_line_id', v_eff.eff_client_line_id
           )
           ELSE '{}'::jsonb
         END
  );

  IF v_po_approved THEN
    UPDATE public.supplier_pos
    SET approval_status = 'approved',
        approved_at = now(),
        approved_by = auth.uid(),
        po_number = v_po_number
    WHERE id = v_po.id;

    -- The 0160 event shape (actor_id; the PO page resolves the name).
    INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
    VALUES (
      v_po.id, 'approved',
      jsonb_build_object(
        'via', 'card_pricing',
        'card_id', p_card_id,
        'line_count', v_line_count,
        'po_number', v_po_number
      )
        || CASE
             WHEN v_draft_ref IS NOT NULL THEN jsonb_build_object('draft_ref', v_draft_ref)
             ELSE '{}'::jsonb
           END,
      auth.uid()
    );
  END IF;
END;
$$;

COMMENT ON FUNCTION public.approve_equipment_card_pricing(uuid) IS
  '0174/0189/0190/0193/0223: «اعتماد الاسعار والهامش» of one card (sales.approve): a draft card (card_pricing_not_draft) with an EFFECTIVE client price (0223: its rental contract line''s price when it has one, else the legacy card price; card_pricing_no_client_price) and a priced line on its LATEST supplier PO (card_pricing_no_supplier_line, card_pricing_no_supplier_price) in the same unit (card_pricing_unit_mismatch). Records pricing_approved {client_price, client_price_unit, client_price_source, client_po_id / client_line_id from a contract, supplier side, supplier_po_number, supplier_po_approved}. When every line of that supplier PO sits on an approved card and none is unpriced, the draft PO is approved too, taking its official number at its first approval (0190).';

REVOKE ALL ON FUNCTION public.approve_equipment_card_pricing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_equipment_card_pricing(uuid) TO authenticated;

-- ===========================================================================
-- N. return_equipment_card_pricing: 0189 verbatim, the effective client price
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.return_equipment_card_pricing(
  p_card_id uuid,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_eff record;
  v_note text;
  v_po public.supplier_pos%ROWTYPE;
  v_po_found boolean := false;
  v_po_returned boolean := false;
BEGIN
  PERFORM public.assert_sales_approve();

  IF p_card_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;
  IF v_card.pricing_status <> 'approved' THEN
    RAISE EXCEPTION 'card_pricing_not_approved'
      USING ERRCODE = '55000',
            HINT = 'Only an approved pricing is returned for editing.';
  END IF;

  -- The note (ready for the owner's later reasons): trimmed, blank = none,
  -- at most 500 characters.
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  -- 0223: the effective client price, for the event.
  SELECT * INTO v_eff
  FROM public.equipment_card_effective_client_price(p_card_id);

  UPDATE public.equipment_cards
  SET pricing_status = 'draft',
      pricing_approved_at = NULL,
      pricing_approved_by = NULL
  WHERE id = p_card_id;

  -- The card's supplier PO (its LATEST one, as the view; 0189: no open /
  -- closed state): an approved PO goes back into draft, so the PO and its
  -- lines are editable again (0160's lock reads approval_status).
  SELECT sp.* INTO v_po
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = p_card_id
  ORDER BY sp.created_at DESC, sp.id DESC
  LIMIT 1
  FOR UPDATE OF sp;
  v_po_found := FOUND;
  IF v_po_found AND v_po.approval_status = 'approved' THEN
    v_po_returned := true;
  END IF;

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'pricing_returned',
    jsonb_build_object(
      'note', v_note,
      'client_price', v_eff.eff_price,
      'client_price_source', v_eff.eff_source,
      'supplier_po_id', CASE WHEN v_po_found THEN v_po.id END,
      'supplier_po_returned', v_po_returned
    )
  );

  IF v_po_returned THEN
    UPDATE public.supplier_pos
    SET approval_status = 'draft',
        approved_at = NULL,
        approved_by = NULL
    WHERE id = v_po.id;

    INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
    VALUES (
      v_po.id, 'approval_returned',
      jsonb_build_object(
        'via', 'card_pricing',
        'card_id', p_card_id,
        'note', v_note,
        'approved_at', v_po.approved_at,
        'approved_by', v_po.approved_by
      ),
      auth.uid()
    );
  END IF;
END;
$$;

COMMENT ON FUNCTION public.return_equipment_card_pricing(uuid, text) IS
  '0174/0189/0223: returns an approved card pricing to draft (sales.approve; card_pricing_not_approved; the note trimmed, at most 500 characters: invalid_note) and, when the card''s LATEST supplier PO is approved, that PO to draft (event approval_returned {via: card_pricing}). The card event pricing_returned carries the EFFECTIVE client price (0223: the rental contract line''s, else the legacy card price) with client_price_source.';

REVOKE ALL ON FUNCTION public.return_equipment_card_pricing(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_equipment_card_pricing(uuid, text) TO authenticated;


-- ===========================================================================
-- O. sales_equipment_cards: 0222 verbatim plus six trailing columns
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_equipment_cards
WITH (security_invoker = true)
AS
SELECT
  -- The card.
  c.id AS card_id,
  c.equipment_id,
  c.company_id,
  c.project_id,
  c.rate_unit,
  c.standard_hours,
  c.note,
  c.entry_log_id,
  el.recorded_at AS entry_at,
  -- 0189: the exit that closes the card's entry (NULL while the unit is
  -- still inside, or for a reader who may not see the movement).
  CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at,
  c.created_at,
  c.updated_at,
  -- The unit.
  e.code AS equipment_code,
  e.type AS equipment_type,
  e.type_search AS equipment_type_search,
  e.plate_number AS equipment_plate_number,
  e.plate_digits AS equipment_plate_digits,
  e.chassis_number AS equipment_chassis_number,
  e.ownership_status AS equipment_ownership_status,
  e.lessor_id AS equipment_lessor_id,
  ls.name AS equipment_lessor_name,
  -- The company (the client) and the project.
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  -- The client side.
  cl.client_line_id,
  cl.client_po_id,
  cl.client_po_number,
  cl.client_po_status,
  cl.client_price,
  cl.client_rate_unit,
  cl.client_standard_hours,
  cl.client_quantity,
  (cl.client_po_id IS NOT NULL AND cl.client_po_status = 'open') AS has_client_po,
  -- The supplier side.
  sp.supplier_line_id,
  sp.supplier_po_id,
  sp.supplier_po_number,
  sp.supplier_price,
  sp.supplier_rate_unit,
  (sp.supplier_po_id IS NOT NULL) AS has_supplier_po,
  -- 0174: the card's own client price («اسعار المعدات») and its approval.
  c.client_price AS card_client_price,
  c.pricing_status,
  c.pricing_approved_at,
  c.pricing_approved_by,
  pn.full_name AS pricing_approved_by_name,
  m.card_margin,
  CASE
    WHEN m.card_margin IS NULL OR c.client_price IS NULL OR c.client_price = 0 THEN NULL
    ELSE round(m.card_margin / c.client_price * 100, 2)
  END AS card_margin_pct,
  sp.supplier_po_approval_status,
  -- 0184: the two PO dates and the latest modification, at the END.
  cl.client_po_updated_at,
  sp.supplier_po_updated_at,
  GREATEST(c.updated_at, cl.client_po_updated_at, sp.supplier_po_updated_at) AS last_modified_at,
  -- 0185: the unit of the card's client price.
  c.client_price_unit AS card_client_price_unit,
  -- 0189: the supplier PO's start date — the date of the card's supplier
  -- side now that the card has no period.
  sp.supplier_po_start_date,
  -- 0222: the percentage «نسبة ايجار الدوام الاضافي» and the start date of
  -- the client line's PO, and the percentage of the card's latest supplier
  -- PO, at the END.
  cl.client_po_additional_shift_pct,
  cl.client_po_issue_date,
  sp.supplier_additional_shift_pct,
  -- 0222: «نوع المستند المرجعي» of the client line's document.
  cl.client_po_reference_type,
  -- 0223: THE unit of the card (equal to its latest supplier line's), the
  -- EFFECTIVE client price — the rental contract line's (the cl lateral)
  -- whenever the card has one, even unpriced, else the legacy card price —
  -- with its unit and source, and the margin over it (the 0185 rule: both
  -- prices set and the same unit), at the END.
  c.rate_unit AS card_rate_unit,
  ef.effective_client_price,
  ef.effective_client_price_unit,
  ef.client_price_source,
  em.effective_margin,
  CASE
    WHEN em.effective_margin IS NULL OR ef.effective_client_price IS NULL
         OR ef.effective_client_price = 0 THEN NULL
    ELSE round(em.effective_margin / ef.effective_client_price * 100, 2)
  END AS effective_margin_pct
FROM public.equipment_cards c
LEFT JOIN public.equipment e ON e.id = c.equipment_id
LEFT JOIN public.lessors ls ON ls.id = e.lessor_id
LEFT JOIN public.companies co ON co.id = c.company_id
LEFT JOIN public.projects pr ON pr.id = c.project_id
LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
-- 0189: the unit's next movement in the entry's context, in the chain's own
-- (recorded_at, id) order (the index idx_entry_exit_logs_equipment_context_time
-- serves it): an exit closes the visit.
LEFT JOIN LATERAL (
  SELECT n.movement_type, n.recorded_at
  FROM public.entry_exit_logs n
  WHERE n.equipment_id = el.equipment_id
    AND n.movement_context = el.movement_context
    AND (n.recorded_at, n.id) > (el.recorded_at, el.id)
  ORDER BY n.recorded_at, n.id
  LIMIT 1
) nx ON true
LEFT JOIN public.profile_names pn ON pn.id = c.pricing_approved_by
LEFT JOIN LATERAL (
  SELECT
    l.id AS client_line_id,
    p.id AS client_po_id,
    p.po_number AS client_po_number,
    p.status AS client_po_status,
    l.price AS client_price,
    l.rate_unit AS client_rate_unit,
    l.standard_hours AS client_standard_hours,
    l.quantity AS client_quantity,
    p.updated_at AS client_po_updated_at,
    p.additional_shift_pct AS client_po_additional_shift_pct,
    p.issue_date AS client_po_issue_date,
    p.reference_type AS client_po_reference_type
  FROM public.client_po_equipment l
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE l.equipment_card_id = c.id
  ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
  LIMIT 1
) cl ON true
LEFT JOIN LATERAL (
  SELECT
    sl.id AS supplier_line_id,
    sp2.id AS supplier_po_id,
    sp2.po_number AS supplier_po_number,
    sl.price AS supplier_price,
    sl.rate_unit AS supplier_rate_unit,
    sp2.approval_status AS supplier_po_approval_status,
    sp2.updated_at AS supplier_po_updated_at,
    sp2.start_date AS supplier_po_start_date,
    sp2.additional_shift_pct AS supplier_additional_shift_pct
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp2 ON sp2.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = c.id
  -- 0189: the card's LATEST supplier PO (no open / closed state).
  ORDER BY sp2.created_at DESC, sp2.id DESC
  LIMIT 1
) sp ON true
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN c.client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         -- 0185: the same unit on both sides (any of the four).
         AND sp.supplier_rate_unit = c.client_price_unit
      THEN round(c.client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS card_margin
) m
-- 0223: the effective client price.
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN cl.client_line_id IS NOT NULL THEN cl.client_price ELSE c.client_price END
      AS effective_client_price,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN cl.client_rate_unit
      WHEN c.client_price IS NOT NULL THEN c.client_price_unit
    END AS effective_client_price_unit,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN 'contract'
      WHEN c.client_price IS NOT NULL THEN 'card'
    END AS client_price_source
) ef
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN ef.effective_client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         AND sp.supplier_rate_unit = ef.effective_client_price_unit
      THEN round(ef.effective_client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS effective_margin
) em;

COMMENT ON VIEW public.sales_equipment_cards IS
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- ===========================================================================
-- P. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_last_columns text[];
BEGIN
  IF to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '0223: the eight-argument create_client_po is still there';
  END IF;
  IF to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)') IS NULL THEN
    RAISE EXCEPTION '0223: create_client_po with the percentage and the cards is missing';
  END IF;
  IF to_regprocedure('public.update_client_po(uuid, date, date, text)') IS NOT NULL THEN
    RAISE EXCEPTION '0223: the four-argument update_client_po is still there';
  END IF;
  IF to_regprocedure('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text)') IS NULL THEN
    RAISE EXCEPTION '0223: update_client_po with the percentage and the number is missing';
  END IF;
  IF to_regprocedure('public.link_cards_to_client_po(uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION '0223: link_cards_to_client_po(uuid, jsonb) is missing';
  END IF;
  IF to_regprocedure('public.remove_client_po_equipment(uuid)') IS NULL THEN
    RAISE EXCEPTION '0223: remove_client_po_equipment(uuid) is missing';
  END IF;
  IF to_regprocedure('public.equipment_card_effective_client_price(uuid)') IS NULL THEN
    RAISE EXCEPTION '0223: equipment_card_effective_client_price(uuid) is missing';
  END IF;

  -- The card is no longer a price source: the first draft's objects are gone.
  IF to_regprocedure('public.sync_client_lines_from_card_price()') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgname = 'sync_client_lines_from_card_price' AND NOT t.tgisinternal
     ) THEN
    RAISE EXCEPTION '0223: sync_client_lines_from_card_price still exists';
  END IF;
  IF to_regprocedure('public.follow_card_price_unit_from_supplier_line()') IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgname = 'supplier_po_equipment_card_price_unit' AND NOT t.tgisinternal
     ) THEN
    RAISE EXCEPTION '0223: the first draft''s unit trigger still exists';
  END IF;

  -- The two unit triggers.
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.supplier_po_equipment'::regclass
      AND t.tgname = 'supplier_po_equipment_card_rate_unit'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION '0223: the trigger supplier_po_equipment_card_rate_unit is missing';
  END IF;
  -- It follows a deleted line too (TRIGGER_TYPE_DELETE = 8), and a unit
  -- flip clears the open contract line's price («تتفرغ القيمة»).
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.supplier_po_equipment'::regclass
      AND t.tgname = 'supplier_po_equipment_card_rate_unit'
      AND NOT t.tgisinternal
      AND (t.tgtype::integer & 8) <> 0
  ) THEN
    RAISE EXCEPTION '0223: supplier_po_equipment_card_rate_unit does not fire on DELETE';
  END IF;
  IF position('price = NULL' IN pg_get_functiondef(
       'public.follow_card_rate_unit_from_supplier_line()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: a unit flip does not clear the contract line''s price';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.client_po_equipment'::regclass
      AND t.tgname = 'client_po_equipment_card_rate_unit'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION '0223: the trigger client_po_equipment_card_rate_unit is missing';
  END IF;

  -- The updated_at triggers are enabled again after the backfill.
  IF (
    SELECT count(*) FROM pg_trigger t
    WHERE t.tgenabled = 'O'
      AND (
        (t.tgrelid = 'public.equipment_cards'::regclass AND t.tgname = 'equipment_cards_updated_at')
        OR (t.tgrelid = 'public.client_po_equipment'::regclass
            AND t.tgname IN ('client_po_equipment_updated_at', 'client_po_equipment_touch_po'))
      )
  ) <> 3 THEN
    RAISE EXCEPTION '0223: an updated_at trigger is not enabled again';
  END IF;

  -- The writers carry their 0223 rules.
  IF position('client_po_equipment' IN pg_get_functiondef(
       'public.set_equipment_card_client_price(uuid, numeric, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: set_equipment_card_client_price does not write through to the contract line';
  END IF;
  IF position('card_pricing_approved_locked' IN pg_get_functiondef(
       'public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text)'::regprocedure)) = 0
     OR position('card_pricing_approved_locked' IN pg_get_functiondef(
       'public.remove_client_po_equipment(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: a client line writer does not respect an approved card pricing';
  END IF;
  IF position('equipment_card_effective_client_price' IN pg_get_functiondef(
       'public.approve_equipment_card_pricing(uuid)'::regprocedure)) = 0
     OR position('equipment_card_effective_client_price' IN pg_get_functiondef(
       'public.return_equipment_card_pricing(uuid, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: the card pricing approval does not read the effective client price';
  END IF;
  IF position('next_supplier_po_number' IN pg_get_functiondef(
       'public.approve_equipment_card_pricing(uuid)'::regprocedure)) = 0
     OR position('l.price IS NULL' IN pg_get_functiondef(
       'public.approve_equipment_card_pricing(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: approve_equipment_card_pricing lost the 0190 / 0193 linkage rules';
  END IF;
  IF position('link_cards_to_client_po' IN pg_get_functiondef(
       'public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: create_client_po does not link the cards';
  END IF;
  IF position('invalid_reference_type' IN pg_get_functiondef(
       'public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)'::regprocedure)) = 0
     OR position('invalid_reference_type' IN pg_get_functiondef(
       'public.update_client_po(uuid, date, date, text, numeric, boolean, text, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0223: the client PO writers do not check the reference type';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'reference_type'
  ) THEN
    RAISE EXCEPTION '0223: client_pos.reference_type is missing (apply 0222 first)';
  END IF;
  IF position('equipment_removed' IN pg_get_constraintdef(
       (SELECT oid FROM pg_constraint
        WHERE conrelid = 'public.client_po_events'::regclass
          AND conname = 'client_po_events_type_check'))) = 0 THEN
    RAISE EXCEPTION '0223: client_po_events_type_check does not allow equipment_removed';
  END IF;

  -- The data: every client line carries its card's unit, and every card on
  -- a supplier line carries the unit of its latest one.
  IF EXISTS (
    SELECT 1
    FROM public.client_po_equipment l
    JOIN public.equipment_cards c ON c.id = l.equipment_card_id
    WHERE l.rate_unit <> c.rate_unit
  ) THEN
    RAISE EXCEPTION '0223: a client line''s rate_unit differs from its card''s';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.equipment_cards c
    CROSS JOIN LATERAL (
      SELECT sl.rate_unit
      FROM public.supplier_po_equipment sl
      JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
      WHERE sl.equipment_card_id = c.id
      ORDER BY sp.created_at DESC, sp.id DESC
      LIMIT 1
    ) s
    WHERE c.rate_unit <> s.rate_unit
      -- B113 is left as it is on the owner's word (see the backfill).
      AND NOT EXISTS (
        SELECT 1 FROM public.equipment e
        WHERE e.id = c.equipment_id AND upper(btrim(e.code)) = 'B113'
      )
  ) THEN
    RAISE EXCEPTION '0223: a card''s rate_unit differs from its latest supplier line''s';
  END IF;

  -- The six new columns are the LAST six of the view, in this order.
  SELECT array_agg(a.attname::text ORDER BY a.attnum DESC)
  INTO v_last_columns
  FROM (
    SELECT attname, attnum
    FROM pg_attribute
    WHERE attrelid = 'public.sales_equipment_cards'::regclass
      AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum DESC
    LIMIT 7
  ) a;
  IF v_last_columns IS DISTINCT FROM ARRAY[
    'effective_margin_pct', 'effective_margin', 'client_price_source',
    'effective_client_price_unit', 'effective_client_price', 'card_rate_unit',
    'client_po_reference_type'
  ] THEN
    RAISE EXCEPTION '0223: sales_equipment_cards does not end with the six new columns (%)', v_last_columns;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
