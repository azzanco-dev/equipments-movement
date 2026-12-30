-- ===========================================================================
-- 0310: the supplier price typed on «عقود التاجير», locked while approved
-- ===========================================================================
-- Owner 2026-12-29: «سعر المورد في صفحة عقود التأجير نبغى نفتحه زي سعر العميل
-- بس شرط مايكون معتمد، في حال كان معتمد ورجعه للتعديل ينفتح، ويصير متاح
-- للادمن انه يعدل السعر ثم يعتمد».
--
-- The supplier price of a unit is supplier_po_equipment.price, one line per
-- card. It is approved in two ways: with its PO (approval_status) and with
-- the card's pricing (pricing_status, «اعتماد» on that page).
--
-- What was missing:
--   A. The line writers refuse a line of an APPROVED PO (po_approved_locked,
--      0160), but not a line of a DRAFT PO whose card is approved. That
--      happens on a PO of several units: one unit approved while another
--      waits, or one unit returned for editing (which returns the PO). The
--      approved unit's supplier price could then change under its approval.
--      A trigger now refuses it, for every writer.
--   B. The page saves every typed price in one all-or-nothing call, as the
--      client side does (set_equipment_card_client_prices).
--
-- Not touched: the existing writers, the approval, both returns, the keys
-- (purchasing.manage types a price; sales.approve / purchasing.approve
-- approve and return). No stored row changes.

-- ---------------------------------------------------------------------------
-- A. An approved supplier price does not change
-- ---------------------------------------------------------------------------
-- Only the card's CURRENT supplier line (of its latest PO) carries the
-- approved price; an Al-Azani card is approved on its client price alone
-- (0252). A change of the UNIT is left to 0223: it already puts an approved
-- card back to draft, so nothing stays approved on the new figure. The line
-- writers and approve_equipment_card_pricing all hold the PO row lock, so the
-- status read here cannot change before the write commits.
CREATE FUNCTION public.guard_supplier_line_approved_price()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.price IS NOT DISTINCT FROM OLD.price
     OR NEW.rate_unit IS DISTINCT FROM OLD.rate_unit THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
       SELECT 1
       FROM public.equipment_cards c
       WHERE c.id = NEW.equipment_card_id
         AND c.pricing_status = 'approved'
     )
     AND public.card_current_supplier_line(NEW.equipment_card_id) = NEW.id
     AND NOT public.equipment_card_is_alazani(NEW.equipment_card_id) THEN
    RAISE EXCEPTION 'card_pricing_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'The card''s pricing is approved; return it for editing first.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_supplier_line_approved_price() IS
  '0310: BEFORE UPDATE OF price, rate_unit trigger of supplier_po_equipment — refuses a new price, in the same unit, on the current supplier line of a card whose pricing is approved (card_pricing_approved_locked, 55000), even on a draft PO; not for an Al-Azani card. A change of the unit passes: follow_card_rate_unit_from_supplier_line (0223) returns the card to draft. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_supplier_line_approved_price()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER supplier_po_equipment_approved_price_guard
  BEFORE UPDATE OF price, rate_unit ON public.supplier_po_equipment
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_line_approved_price();

-- ---------------------------------------------------------------------------
-- B. The batch save of the page
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.set_supplier_po_line_prices(p_items jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_ids uuid[] := '{}'::uuid[];
  v_line public.supplier_po_equipment%ROWTYPE;
  v_unit text;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- An array of {"line_id": uuid, "price": number | null,
  -- "rate_unit": the unit the price was typed in}.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR jsonb_typeof(v_item -> 'line_id') IS DISTINCT FROM 'string'
       OR COALESCE(jsonb_typeof(v_item -> 'price'), 'null') NOT IN ('number', 'null')
       OR jsonb_typeof(v_item -> 'rate_unit') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_ids := v_ids || (v_item ->> 'line_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;
  END LOOP;

  -- The order of the single writers (the line, then its PO), taken for the
  -- whole batch: every line in id order, then every PO in id order, so two
  -- batches, or a batch and a single write, cannot deadlock.
  PERFORM 1
  FROM public.supplier_po_equipment l
  WHERE l.id = ANY (v_ids)
  ORDER BY l.id
  FOR UPDATE;
  PERFORM 1
  FROM public.supplier_pos p
  WHERE p.id IN (
    SELECT l.supplier_po_id
    FROM public.supplier_po_equipment l
    WHERE l.id = ANY (v_ids)
  )
  ORDER BY p.id
  FOR UPDATE;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(value, ord)
    ORDER BY ord
  LOOP
    SELECT * INTO v_line
    FROM public.supplier_po_equipment l
    WHERE l.id = (v_item ->> 'line_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
    END IF;

    -- Typed in another unit than the line's now: the amount means something
    -- else, so it is typed again.
    v_unit := v_item ->> 'rate_unit';
    IF v_unit <> v_line.rate_unit THEN
      RAISE EXCEPTION 'card_price_unit_from_supplier'
        USING ERRCODE = '55000',
              DETAIL = v_line.rate_unit,
              HINT = 'The price unit of the supplier line changed; refresh and type the price again.';
    END IF;

    -- The existing writer: the lock of an approved PO, the range, the event;
    -- the note, the unit and the additional amount go back as they are.
    PERFORM public.update_supplier_po_equipment(
      v_line.id,
      round((v_item ->> 'price')::numeric, 2),
      v_line.note
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_supplier_po_line_prices(jsonb) IS
  '0310: the batch save of the supplier prices typed on «عقود التاجير»: p_items is an array of {line_id, price|null, rate_unit} (shape → invalid_items), each set through update_supplier_po_equipment (po_approved_locked, invalid_price, the event price_changed) with the line''s note, unit and additional amount unchanged, in ONE transaction: a refused item refuses the whole batch. rate_unit is the unit the price was typed in; another unit on the line now is card_price_unit_from_supplier. An approved card is refused by the trigger (card_pricing_approved_locked). Returns the number of items processed. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.set_supplier_po_line_prices(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_po_line_prices(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
