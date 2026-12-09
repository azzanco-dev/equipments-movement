-- ===========================================================================
-- 0237: the SUPPLIER «ايجار الدوام الاضافي» is PER UNIT again — one optional
-- fixed amount on each supplier PO line, in that line's own price unit
-- ===========================================================================
-- Owner decision 2026-12-09 («خلي ايجار الاضافي حق الموردين على مستوى
-- المعدة»), on top of the APPLIED 0235 (which put ONE amount on the supplier
-- PO header, supplier_pos.additional_shift_amount):
--   - SUPPLIER: the amount moves from the PO to each of its lines
--     (supplier_po_equipment.additional_shift_amount), optional, read in the
--     line's own price unit (rate_unit). It may be typed and changed AFTER
--     the PO's approval through set_supplier_po_line_additional_amount, the
--     only writer that works on an approved PO, and for the amount only.
--   - CLIENT: unchanged — the rental contract's way (pct | amount) and its
--     percentage or ONE amount stay on client_pos exactly as 0235 made them.
--   Read-only count on production that day: no supplier PO (0 of 810) and no
--   contract carries an amount; no deployed screen sends the header amount.
--
-- A. supplier_po_equipment.additional_shift_amount numeric(12, 2) NULL
--    (NULL or 0 to 9999999999.99), with a comment. ADD COLUMN with no
--    default: no row rewritten, no trigger fires, no updated_at moves.
-- B. The header amount leaves supplier_pos:
--    B1. Defensive copy: a PO's header amount is copied to each of its lines
--        that has none (on 2026-12-09 there is none to copy). The amount was
--        already read in each line's own unit, so the copy keeps every due.
--        The triggers supplier_po_equipment_updated_at and
--        supplier_po_equipment_touch_po are DISABLED around the UPDATE, so
--        updated_at moves on no line and no PO (the owner's rule after
--        0218); supplier_po_equipment_card_rate_unit fires on rate_unit only.
--        No PO event is written for the copy. A check right after it.
--    B2. sales_equipment_cards (CREATE OR REPLACE VIEW, the same columns,
--        names, order and types): supplier_additional_shift_amount is now
--        the amount of the supplier LINE behind supplier_price, no longer
--        of that line's PO. It is the only object that reads the PO column
--        (pg_depend, 2026-12-09), so it is replaced before the drop.
--        sales_card_months and sales_card_month_slots read that column
--        through the cards view (sc.supplier_additional_shift_amount, with
--        sc.supplier_rate_unit) and are NOT recreated; sales_hours_rows
--        reads only the client figures. Their comments are corrected (D).
--    B3. supplier_pos.additional_shift_amount and its check are dropped.
-- C. The supplier writers (bodies = the live definitions plus the lines
--    named in each section):
--    C1. add_supplier_po_equipment (+ p_additional_shift_amount; the
--        six-argument function is dropped).
--    C2. create_supplier_po back to its eight arguments (the nine-argument
--        0235 function is dropped): each p_equipment item may carry
--        additional_shift_amount (a JSON number or null / missing),
--        passed to add_supplier_po_equipment; p_additional_shift_pct stays
--        accepted and dead.
--    C3. update_supplier_po back to its four arguments (the six-argument
--        0235 function is dropped), the 0224 body.
--    C4. update_supplier_po_equipment (+ p_additional_shift_amount,
--        p_clear_additional_shift_amount; DRAFT only, as live; a change of
--        the price unit without a new amount clears the amount).
--    C5. NEW set_supplier_po_line_additional_amount(line, amount): NULL
--        clears; on a draft AND on an approved PO; the amount only.
-- D. The comments of the readers that keep their bodies:
--    card_month_additional_amount_due, sales_card_months,
--    sales_card_month_slots, supplier_pos.additional_shift_pct.
-- E. Tokens: invalid_additional_shift_amount (22023), as in 0235. No new
--    token, no new event type (supplier_po_events reuse equipment_added,
--    price_changed and line_updated).
-- F. The closing guard.
--
-- Every function whose argument list changes is DROPPED first and created
-- again (no overload remains: PostgREST would find a named call ambiguous).
-- Every callable function: SECURITY DEFINER, SET search_path = public,
-- pg_temp, REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE TO authenticated, a
-- COMMENT.
--
-- Not changed: the client side of 0235 (client_pos.additional_shift_mode /
-- additional_shift_amount and their checks, create_client_po,
-- update_client_po, card_month_effective_additional, record_equipment_card_month),
-- update_supplier_po_equipment_price, follow_card_rate_unit_from_supplier_line,
-- sales_card_months, sales_card_month_slots, sales_hours_rows, sales_hours_hub,
-- sales_hours_attention, card_month_additional_amount_due (its comment only).
-- Works whether 0236 (sales invoices) is applied before or after it: 0236
-- reads only client-side columns of sales_card_months and recreates none of
-- the objects above.
--
-- Rollout: no deployed screen sends the 0235 header amount, so the live
-- screens keep working: their named calls of add_supplier_po_equipment,
-- create_supplier_po, update_supplier_po and update_supplier_po_equipment
-- resolve to exactly one function each through the trailing defaults, and
-- the views keep their columns. The local (unpushed) 0235 supplier screens
-- that send p_additional_shift_amount to create_supplier_po /
-- update_supplier_po stop working against 0237 and are being rebuilt.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(additional_shift_amount) FROM public.supplier_pos;   -- 0 (before)
--   SELECT count(additional_shift_amount) FROM public.supplier_po_equipment; -- 0 (after)
--   SELECT max(updated_at) FROM public.supplier_po_equipment;         -- unchanged
--   SELECT max(updated_at) FROM public.supplier_pos;                  -- unchanged
--   SELECT month, count(*) FILTER (WHERE supplier_additional_missing)
--   FROM public.sales_card_months GROUP BY month;                     -- as before

-- The column list of the cards view before it is replaced, for the guard.
CREATE TEMP TABLE m0237_card_cols AS
SELECT c.ordinal_position, c.column_name::text AS column_name, c.data_type::text AS data_type,
       c.numeric_precision, c.numeric_scale
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards';

-- ===========================================================================
-- A. The line column
-- ===========================================================================

ALTER TABLE public.supplier_po_equipment
  ADD COLUMN additional_shift_amount numeric(12, 2)
    CONSTRAINT supplier_po_equipment_additional_shift_amount_check
      CHECK (additional_shift_amount IS NULL
             OR (additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999.99));

COMMENT ON COLUMN public.supplier_po_equipment.additional_shift_amount IS
  '0237: «ايجار الدوام الاضافي» of the unit on this supplier PO line — ONE fixed amount (excluding VAT) in the line''s own price unit (rate_unit), paid for the additional (second) shift; NULL = not typed. Written by add_supplier_po_equipment / create_supplier_po and update_supplier_po_equipment (draft only), and by set_supplier_po_line_additional_amount (draft or approved PO). Read by sales_equipment_cards.supplier_additional_shift_amount and so by the month views'' supplier_due_additional through card_month_additional_amount_due. 0235 held one amount on the PO header instead (dropped by 0237).';

-- ===========================================================================
-- B. The header amount leaves supplier_pos
-- ===========================================================================

-- B1. Defensive copy of a header amount to the lines that have none, with
-- updated_at kept on every line and every PO.
ALTER TABLE public.supplier_po_equipment DISABLE TRIGGER supplier_po_equipment_updated_at;
ALTER TABLE public.supplier_po_equipment DISABLE TRIGGER supplier_po_equipment_touch_po;

UPDATE public.supplier_po_equipment l
SET additional_shift_amount = p.additional_shift_amount
FROM public.supplier_pos p
WHERE p.id = l.supplier_po_id
  AND p.additional_shift_amount IS NOT NULL
  AND l.additional_shift_amount IS NULL;

ALTER TABLE public.supplier_po_equipment ENABLE TRIGGER supplier_po_equipment_touch_po;
ALTER TABLE public.supplier_po_equipment ENABLE TRIGGER supplier_po_equipment_updated_at;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.supplier_po_equipment l
    JOIN public.supplier_pos p ON p.id = l.supplier_po_id
    WHERE p.additional_shift_amount IS NOT NULL
      AND l.additional_shift_amount IS DISTINCT FROM p.additional_shift_amount
  ) THEN
    RAISE EXCEPTION '0237: a line of a PO with a header amount did not take it';
  END IF;
END;
$$;

-- B2. sales_equipment_cards: 0235 verbatim, supplier_additional_shift_amount
-- from the supplier LINE (sl) instead of its PO (sp2).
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
  END AS effective_margin_pct,
  -- 0227: the client line's contract internal number and «ترقيم الشركة» of
  -- the card's entry movement, at the END.
  cl.client_po_internal_number,
  el.contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the way of the client line's contract
  -- (pct | amount), that contract's fixed amount and (0237) the fixed amount
  -- of the supplier LINE of supplier_price, at the END (each read in the
  -- unit's own price unit).
  cl.client_po_additional_shift_mode,
  cl.client_additional_shift_amount,
  sp.supplier_additional_shift_amount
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
    -- 0227: the number to show — the reference, else the internal number.
    COALESCE(p.po_number, p.contract_number) AS client_po_number,
    p.status AS client_po_status,
    l.price AS client_price,
    l.rate_unit AS client_rate_unit,
    l.standard_hours AS client_standard_hours,
    l.quantity AS client_quantity,
    p.updated_at AS client_po_updated_at,
    p.additional_shift_pct AS client_po_additional_shift_pct,
    p.issue_date AS client_po_issue_date,
    p.reference_type AS client_po_reference_type,
    p.contract_number AS client_po_internal_number,
    p.additional_shift_mode AS client_po_additional_shift_mode,
    p.additional_shift_amount AS client_additional_shift_amount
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
    sp2.additional_shift_pct AS supplier_additional_shift_pct,
    -- 0237: the amount of the supplier LINE, no longer of its PO.
    sl.additional_shift_amount AS supplier_additional_shift_amount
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
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223 / 0227 / 0235 / 0237: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. Since 0227 client_po_number is the number to SHOW — the client line''s contract reference (po_number), else its internal number — so it is never NULL for a linked contract, and two trailing columns: client_po_internal_number (that contract''s contract_number, RC + YY + sequence) and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). Since 0235 three more trailing columns for «ايجار الدوام الاضافي»: client_po_additional_shift_mode (the client line''s contract: pct = its percentage client_po_additional_shift_pct, amount = one fixed amount for every unit of the contract), client_additional_shift_amount (that contract''s fixed amount, read in the unit''s price unit) and supplier_additional_shift_amount (since 0237 the fixed amount of the supplier LINE of supplier_price, supplier_po_equipment.additional_shift_amount, read in that line''s price unit; 0235 read it from that line''s supplier PO); supplier_additional_shift_pct is retired (kept, read by no due). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- B3. The header amount and its check are dropped (nothing reads them now).
ALTER TABLE public.supplier_pos DROP CONSTRAINT supplier_pos_additional_shift_amount_check;
ALTER TABLE public.supplier_pos DROP COLUMN additional_shift_amount;

-- ===========================================================================
-- C1. add_supplier_po_equipment: live (0194) verbatim plus the unit's amount
-- ===========================================================================

-- The six-argument function is dropped first: kept beside the new one, a
-- call with the old named arguments would be ambiguous.
DROP FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid);

CREATE FUNCTION public.add_supplier_po_equipment(
  p_po_id uuid,
  p_equipment_id uuid,
  p_price numeric DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_rate_unit text DEFAULT 'month',
  p_entry_log_id uuid DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_unit public.equipment%ROWTYPE;
  v_card_id uuid;
  v_card_created boolean := false;
  v_line_id uuid;
  v_last public.entry_exit_logs%ROWTYPE;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_rate_unit text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;
  -- 0160: an approved PO is locked (owner 2026-10-28). 0189: it is returned
  -- to draft to change it (there is no closing any more).
  IF v_po.approval_status = 'approved' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  IF p_equipment_id IS NOT NULL THEN
    SELECT * INTO v_unit FROM public.equipment e WHERE e.id = p_equipment_id;
  END IF;
  IF p_equipment_id IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0138: the price is optional («تحتاج سعر» while NULL); when given it is
  -- numeric(12, 2) >= 0. No owner-based rule (owner 2026-10-20).
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  -- 0237: «ايجار الدوام الاضافي» of the unit: optional (NULL = none), a
  -- fixed amount in the line's price unit, 0 to 9999999999.99.
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  -- 0157: the price is per month or per day; nothing given = month.
  -- 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), 'month');
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0138: the unit belongs to the PO's party: the PO's lessor, or the PO's
  -- owner class.
  IF NOT (
    (v_po.lessor_id IS NOT NULL AND v_unit.lessor_id = v_po.lessor_id)
    OR (v_po.owner_class IS NOT NULL AND v_unit.ownership_status = v_po.owner_class)
  ) THEN
    RAISE EXCEPTION 'equipment_not_of_po_supplier'
      USING ERRCODE = '55000',
            HINT = 'The equipment does not belong to the PO''s supplier or owner class.';
  END IF;

  -- The unit's advisory key (the one every movement function takes), so two
  -- concurrent calls never create two cards for one unit.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0));

  -- 0194 (owner 2026-11-14, «خلي تاريخ البداية قابل للتعديل»): the unit
  -- joins through a SITE VISIT of the PO's company and project, open or
  -- closed (0188), found WITHOUT the PO start date (0148 matched the entry
  -- day to it). The visit is the given entry (p_entry_log_id), else the
  -- entry on the entry day of one of the PO's current lines, then the open
  -- visit (the entry that is the unit's latest movement, in the chain's own
  -- order), then the latest closed one. The key above is the sequence
  -- trigger's, so a movement being recorded at the same moment is
  -- serialised against these reads.
  SELECT l.* INTO v_last
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = p_equipment_id
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1;

  IF p_entry_log_id IS NOT NULL THEN
    SELECT l.* INTO v_entry
    FROM public.entry_exit_logs l
    WHERE l.id = p_entry_log_id
      AND l.equipment_id = p_equipment_id
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id = v_po.company_id
      AND l.project_id = v_po.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'equipment_not_at_po_project'
        USING ERRCODE = '55000',
              HINT = 'The given entry is not a site entry of the equipment in the PO''s company and project.';
    END IF;
  ELSE
    SELECT l.* INTO v_entry
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = p_equipment_id
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id = v_po.company_id
      AND l.project_id = v_po.project_id
    ORDER BY EXISTS (
               SELECT 1
               FROM public.supplier_po_equipment pl
               JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
               JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
               WHERE pl.supplier_po_id = v_po.id
                 AND (pe.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
                   = (l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
             ) DESC,
             -- A caller that names no entry (the screens deployed before
             -- 0194, whose start date IS the ticked visit's entry day) still
             -- lands on that visit, not on a later one of the same unit.
             ((l.recorded_at AT TIME ZONE 'Asia/Riyadh')::date = v_po.start_date) DESC,
             (l.id IS NOT DISTINCT FROM v_last.id) DESC, l.recorded_at DESC, l.id DESC
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'equipment_not_at_po_project'
        USING ERRCODE = '55000',
              HINT = 'The equipment has no visit in the PO''s company and project.';
    END IF;
  END IF;

  -- 0148 kept, detached from the start date (0194): every unit of one PO
  -- entered on the same Saudi day — the new unit's entry day must be the
  -- entry day of ONE of the PO's current lines (their cards' entries). A PO
  -- without such lines accepts any day.
  IF EXISTS (
    SELECT 1
    FROM public.supplier_po_equipment pl
    JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
    JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
    WHERE pl.supplier_po_id = v_po.id
  ) AND NOT EXISTS (
    SELECT 1
    FROM public.supplier_po_equipment pl
    JOIN public.equipment_cards pc ON pc.id = pl.equipment_card_id
    JOIN public.entry_exit_logs pe ON pe.id = pc.entry_log_id
    WHERE pl.supplier_po_id = v_po.id
      AND (pe.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
        = (v_entry.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
  ) THEN
    RAISE EXCEPTION 'entry_date_mismatch'
      USING ERRCODE = '55000',
            HINT = 'The equipment entered the project on a day other than the PO''s units.';
  END IF;

  -- 0189 (owner 2026-11-11): the card is the unit's VISIT in the PO's
  -- company and project — the card created from this very entry, else a new
  -- card linked to it. A card has no period any more, so there is no
  -- overlap rule and the unit's other cards and POs do not matter.
  SELECT c.id INTO v_card_id
  FROM public.equipment_cards c
  WHERE c.equipment_id = p_equipment_id
    AND c.company_id = v_po.company_id
    AND c.project_id = v_po.project_id
    AND c.entry_log_id = v_entry.id
  ORDER BY c.created_at, c.id
  LIMIT 1;

  IF v_card_id IS NULL THEN
    INSERT INTO public.equipment_cards (
      equipment_id, company_id, project_id, created_by, entry_log_id
    ) VALUES (
      p_equipment_id, v_po.company_id, v_po.project_id, auth.uid(), v_entry.id
    )
    RETURNING id INTO v_card_id;
    v_card_created := true;
  END IF;

  BEGIN
    INSERT INTO public.supplier_po_equipment (
      supplier_po_id, equipment_card_id, price, note, rate_unit,
      additional_shift_amount
    ) VALUES (
      v_po.id, v_card_id, p_price, NULLIF(btrim(p_note), ''), v_rate_unit,
      round(p_additional_shift_amount, 2)
    )
    RETURNING id INTO v_line_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- The one rule left (0189): a card is on a PO once. The 0136 «one open
      -- PO per card» trigger is gone, so the unit may sit on other POs.
      RAISE EXCEPTION 'equipment_already_on_po'
        USING ERRCODE = '23505',
              HINT = 'This equipment is already on this PO.';
  END;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_po.id, 'equipment_added',
    jsonb_build_object(
      'line_id', v_line_id,
      'equipment_id', p_equipment_id,
      'equipment_card_id', v_card_id,
      'card_created', v_card_created,
      'price', p_price,
      'rate_unit', v_rate_unit,
      'entry_log_id', v_entry.id,
      'additional_shift_amount', round(p_additional_shift_amount, 2)
    ),
    auth.uid()
  );

  RETURN v_line_id;
END;
$$;

COMMENT ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric) IS
  '0136/0137/0138/0148/0157/0160/0185/0188/0189/0194/0237: adds a unit of the PO''s party to a DRAFT supplier PO (an approved PO is locked: po_approved_locked), with or without a price (excluding VAT) per month, week, day or hour (p_rate_unit, default month; invalid_rate_unit), through a site visit of the unit in the PO''s company and project, open or closed (0188). 0194: the visit no longer follows the PO start date (which is free) — it is p_entry_log_id when given (a site entry of the unit in the PO''s company and project, else equipment_not_at_po_project), else the unit''s entry there on the entry day of one of the PO''s lines, then the open visit, then the latest closed one (none: equipment_not_at_po_project); the new unit''s entry day must be the entry day of one of the PO''s current lines (entry_date_mismatch; a PO without lines accepts any day). 0189: the card is that visit''s (the card linked to the entry, else a new one linked to it) and the unit may already sit on other POs — only the same card twice on this PO is refused (equipment_already_on_po). 0237 (owner 2026-12-09, per unit again): p_additional_shift_amount, the unit''s «ايجار الدوام الاضافي» (a fixed amount in the line''s price unit; NULL = none; 0 to 9999999999.99: invalid_additional_shift_amount), stored on the line and carried by the equipment_added event. Serialises on the unit''s advisory key. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  TO authenticated;

-- ===========================================================================
-- C2. create_supplier_po: live (0235) back to eight arguments, each unit's amount
-- ===========================================================================

-- The nine-argument 0235 function is dropped first (no overload may remain).
DROP FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric);

CREATE FUNCTION public.create_supplier_po(
  p_lessor_id uuid,
  p_owner_class text,
  p_company_id uuid,
  p_project_id uuid,
  p_start_date date,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_number text;
  v_item jsonb;
  v_pct numeric(5, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- Exactly one party: a lessor row, or an owner class.
  IF p_lessor_id IS NULL AND p_owner_class IS NULL THEN
    RAISE EXCEPTION 'party_required' USING ERRCODE = '22023';
  END IF;
  IF p_lessor_id IS NOT NULL AND p_owner_class IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_party' USING ERRCODE = '22023';
  END IF;
  IF p_owner_class IS NOT NULL
     AND p_owner_class NOT IN ('alazani', 'takween', 'third_party_f', 'third_party_partnership_b') THEN
    RAISE EXCEPTION 'invalid_owner_class' USING ERRCODE = '22023';
  END IF;
  IF p_lessor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.lessors l WHERE l.id = p_lessor_id) THEN
    RAISE EXCEPTION 'invalid_lessor' USING ERRCODE = '22023';
  END IF;
  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'invalid_start_date' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND jsonb_typeof(p_equipment) <> 'array' THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0193 (owner 2026-11-12, «حلو يصير لازم يكون فيه معدة»): a PO is created
  -- with at least one unit; checked before the draft reference is consumed.
  IF p_equipment IS NULL OR jsonb_array_length(p_equipment) = 0 THEN
    RAISE EXCEPTION 'po_has_no_lines'
      USING ERRCODE = '55000',
            HINT = 'A purchase order needs at least one unit.';
  END IF;
  -- 0224: «نسبة ايجار الدوام الاضافي %»: NULL = the column default (70),
  -- else 0 to 100; checked before the draft reference is consumed.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  -- 0237: each unit's «ايجار الدوام الاضافي» (an optional fixed amount in
  -- the line's price unit): a JSON number 0 to 9999999999.99, or null /
  -- missing; checked before the draft reference is consumed
  -- (add_supplier_po_equipment checks it again).
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_equipment)
  LOOP
    IF jsonb_typeof(v_item) = 'object'
       AND (COALESCE(jsonb_typeof(v_item -> 'additional_shift_amount'), 'null') NOT IN ('number', 'null')
            OR (jsonb_typeof(v_item -> 'additional_shift_amount') = 'number'
                AND ((v_item ->> 'additional_shift_amount')::numeric < 0
                     OR (v_item ->> 'additional_shift_amount')::numeric > 9999999999.99))) THEN
      RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 0190: a new PO is a draft and carries a draft reference; the official
  -- number is issued at its first approval.
  v_number := public.next_supplier_po_draft_ref();

  INSERT INTO public.supplier_pos (
    po_number, lessor_id, owner_class, is_internal, company_id, project_id,
    start_date, notes, created_by
  ) VALUES (
    v_number, p_lessor_id, p_owner_class, COALESCE(p_owner_class = 'alazani', false),
    p_company_id, p_project_id, p_start_date,
    NULLIF(btrim(p_notes), ''), auth.uid()
  )
  RETURNING id, additional_shift_pct INTO v_id, v_pct;

  -- 0224: a given percentage replaces the default, in the same transaction.
  IF p_additional_shift_pct IS NOT NULL THEN
    v_pct := round(p_additional_shift_pct, 2);
    UPDATE public.supplier_pos
    SET additional_shift_pct = v_pct
    WHERE id = v_id;
  END IF;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_id, 'created',
    jsonb_build_object(
      'po_number', v_number,
      'lessor_id', p_lessor_id,
      'owner_class', p_owner_class,
      'company_id', p_company_id,
      'project_id', p_project_id,
      'start_date', p_start_date,
      'additional_shift_pct', v_pct
    ),
    auth.uid()
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_supplier_po_equipment or the whole call (and the reference) is
  -- rolled back. Each item: {"equipment_id": uuid, "price": number|null,
  -- "note": text|null, "rate_unit": "month"|"day"|null} (0157: the unit;
  -- null or missing = month). 0194: and "entry_log_id": uuid|null, the
  -- unit's visit (null or missing = found by add_supplier_po_equipment).
  -- 0237: and "additional_shift_amount": number|null, the unit's fixed
  -- additional-shift rent (null or missing = none).
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_supplier_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      v_item->>'note',
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'entry_log_id', '')::uuid,
      NULLIF(v_item->>'additional_shift_amount', '')::numeric
    );
  END LOOP;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric) IS
  '0136/0138/0139/0148/0157/0189/0190/0193/0194/0224/0235/0237: creates a supplier PO (a draft; no open / closed state since 0189) for a party (a lessor OR an owner class) under a DRAFT REFERENCE (DRAFT-####, 0190: the official PO number is issued at its first approval) and, in the same transaction, its equipment lines (p_equipment: [{equipment_id, price|null, note, rate_unit month|week|day|hour, entry_log_id|null (0194: the unit''s visit), additional_shift_amount|null (0237)}], at least one since 0193 — po_has_no_lines otherwise, before the reference is taken) through add_supplier_po_equipment, so every unit must have entered on the same Saudi day (entry_date_mismatch rolls the whole call back); a unit may already sit on other POs. Since 0194 the start date is free (any date; only required: invalid_start_date). 0224: «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = the default 70, else 0 to 100: invalid_additional_shift_pct), carried by the created event — a DEAD parameter since 0235: still validated and stored, read by no due. 0237 (owner 2026-12-09, «على مستوى المعدة»): the supplier''s «ايجار الدوام الاضافي» is a FIXED AMOUNT PER UNIT again — each p_equipment item may carry additional_shift_amount (a JSON number or null / missing; anything else or outside 0 to 9999999999.99: invalid_additional_shift_amount, checked before the reference is taken), stored on its line through add_supplier_po_equipment and carried by its equipment_added event; the 0235 header argument p_additional_shift_amount is gone. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  TO authenticated;

-- ===========================================================================
-- C3. update_supplier_po: back to its four arguments, the 0224 body
-- ===========================================================================

-- The six-argument 0235 function is dropped first (no overload may remain).
DROP FUNCTION public.update_supplier_po(uuid, date, text, numeric, numeric, boolean);

CREATE FUNCTION public.update_supplier_po(
  p_po_id uuid,
  p_start_date date,
  p_notes text DEFAULT NULL,
  p_additional_shift_pct numeric DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.supplier_pos%ROWTYPE;
  v_notes text;
  v_pct numeric(5, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = p_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';
  END IF;

  IF p_start_date IS NULL THEN
    RAISE EXCEPTION 'invalid_start_date' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;
  -- 0224: «نسبة ايجار الدوام الاضافي %»: NULL = unchanged, else 0 to 100.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := COALESCE(round(p_additional_shift_pct, 2), v_po.additional_shift_pct);

  -- 0160: an approved PO is locked (owner 2026-10-28) — its notes stay
  -- editable, its start date does not. 0224: nor its percentage.
  IF v_po.approval_status = 'approved'
     AND (p_start_date <> v_po.start_date
          OR v_pct <> v_po.additional_shift_pct) THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  -- 0194 (owner 2026-11-14, «اي تاريخ»): the 0148 lock is gone — on a
  -- draft the start date may be any date, with or without lines.

  IF p_start_date = v_po.start_date
     AND v_notes IS NOT DISTINCT FROM v_po.notes
     AND v_pct = v_po.additional_shift_pct THEN
    RETURN;
  END IF;

  UPDATE public.supplier_pos
  SET start_date = p_start_date,
      notes = v_notes,
      additional_shift_pct = v_pct
  WHERE id = p_po_id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    p_po_id, 'updated',
    jsonb_build_object(
      'old_start_date', v_po.start_date,
      'new_start_date', p_start_date,
      'old_notes', v_po.notes,
      'new_notes', v_notes,
      'old_additional_shift_pct', v_po.additional_shift_pct,
      'new_additional_shift_pct', v_pct
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.update_supplier_po(uuid, date, text, numeric) IS
  '0142/0148/0160/0189/0194/0224/0237: changes the start date, the notes and, since 0224, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, else 0 to 100: invalid_additional_shift_pct; retired since 0235, read by no due) of a supplier PO and records old and new (event updated). The start date of a DRAFT may be any date, with or without lines; on an APPROVED PO only the notes change (a new start date or percentage: po_approved_locked). 0237: back to the 0224 signature and body — the 0235 header amount (p_additional_shift_amount, p_clear_additional_shift_amount) is gone; the supplier''s «ايجار الدوام الاضافي» is per unit (supplier_po_equipment.additional_shift_amount, update_supplier_po_equipment / set_supplier_po_line_additional_amount). The party, company and project never change. A PO has no open / closed state (0189). Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_po(uuid, date, text, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_po(uuid, date, text, numeric)
  TO authenticated;

-- ===========================================================================
-- C4. update_supplier_po_equipment: live (0189) verbatim plus the unit's amount (draft only)
-- ===========================================================================

-- The four-argument function is dropped first (no overload may remain).
DROP FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text);

CREATE FUNCTION public.update_supplier_po_equipment(
  p_line_id uuid,
  p_price numeric,
  p_note text DEFAULT NULL,
  p_rate_unit text DEFAULT NULL,
  p_additional_shift_amount numeric DEFAULT NULL,
  p_clear_additional_shift_amount boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.supplier_po_equipment%ROWTYPE;
  v_equipment_id uuid;
  v_note text;
  v_price_changed boolean;
  v_rate_unit text;
  v_approval text;
  v_amount numeric(12, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_line
  FROM public.supplier_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.approval_status INTO v_approval
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;
  -- 0160: an approved PO is locked (owner 2026-10-28).
  IF v_approval = 'approved' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  -- NULL = «تحتاج تسعير» (0138: prices are optional).
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  -- 0157: the unit, month or day; nothing given keeps the line's own.
  -- 0185: month, week, day or hour.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), v_line.rate_unit);
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- 0237: «ايجار الدوام الاضافي» of the unit, a fixed amount in the line's
  -- price unit: NULL = unchanged, the clear flag = back to NULL (both at
  -- once is refused), else 0 to 9999999999.99. Written in the price unit,
  -- it is cleared when the unit changes and no new amount is given. On an
  -- approved PO it changes through set_supplier_po_line_additional_amount.
  IF COALESCE(p_clear_additional_shift_amount, false) AND p_additional_shift_amount IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_amount IS NOT NULL
     AND (p_additional_shift_amount = 'NaN'::numeric
          OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := CASE
    WHEN COALESCE(p_clear_additional_shift_amount, false) THEN NULL
    WHEN p_additional_shift_amount IS NOT NULL THEN round(p_additional_shift_amount, 2)
    WHEN v_rate_unit <> v_line.rate_unit THEN NULL
    ELSE v_line.additional_shift_amount
  END;

  v_price_changed := p_price IS DISTINCT FROM v_line.price;
  IF NOT v_price_changed
     AND v_note IS NOT DISTINCT FROM v_line.note
     AND v_rate_unit = v_line.rate_unit
     AND v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN
    RETURN;
  END IF;

  SELECT c.equipment_id INTO v_equipment_id
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.supplier_po_equipment
  SET price = p_price,
      note = v_note,
      rate_unit = v_rate_unit,
      additional_shift_amount = v_amount
  WHERE id = v_line.id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_line.supplier_po_id,
    CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END,
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'old_price', v_line.price,
      'new_price', p_price,
      'old_note', v_line.note,
      'new_note', v_note,
      'old_rate_unit', v_line.rate_unit,
      'new_rate_unit', v_rate_unit,
      'old_additional_shift_amount', v_line.additional_shift_amount,
      'new_additional_shift_amount', v_amount
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean) IS
  '0142/0157/0160/0185/0189/0237: sets the price (NULL = unpriced), the note and the price unit (p_rate_unit month|week|day|hour, NULL = unchanged; invalid_rate_unit) of a line of a DRAFT supplier PO in one call (an approved PO is locked: po_approved_locked); a price change is the event price_changed, a note- or unit-only change is line_updated. 0237 (owner 2026-12-09, per unit): also the unit''s «ايجار الدوام الاضافي», a fixed amount in the line''s price unit (p_additional_shift_amount: NULL = unchanged, else 0 to 9999999999.99; p_clear_additional_shift_amount = back to NULL; both at once or out of range: invalid_additional_shift_amount); a change of the price unit without a new amount clears it; an amount-only change is line_updated; both events carry old_additional_shift_amount / new_additional_shift_amount. On an APPROVED PO the amount changes through set_supplier_po_line_additional_amount only. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)
  TO authenticated;

-- ===========================================================================
-- C5. set_supplier_po_line_additional_amount: the amount on a draft or an approved PO
-- ===========================================================================

CREATE FUNCTION public.set_supplier_po_line_additional_amount(
  p_line_id uuid,
  p_amount numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.supplier_po_equipment%ROWTYPE;
  v_approval text;
  v_amount numeric(12, 2);
  v_equipment_id uuid;
  v_code text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- The locking order of update_supplier_po_equipment: the line, then its PO.
  SELECT * INTO v_line
  FROM public.supplier_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT p.approval_status INTO v_approval
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;
  -- Owner 2026-12-09: the additional amount may be typed and changed AFTER
  -- the approval, so this function works on a draft AND on an approved PO.
  -- It writes the amount only; every other line or PO change stays behind
  -- the approval lock of the other writers.

  -- NULL clears; else 0 to 9999999999.99.
  IF p_amount IS NOT NULL
     AND (p_amount = 'NaN'::numeric OR p_amount < 0 OR p_amount > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);

  IF v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN
    RETURN;
  END IF;

  SELECT c.equipment_id, e.code INTO v_equipment_id, v_code
  FROM public.equipment_cards c
  LEFT JOIN public.equipment e ON e.id = c.equipment_id
  WHERE c.id = v_line.equipment_card_id;

  UPDATE public.supplier_po_equipment
  SET additional_shift_amount = v_amount
  WHERE id = v_line.id;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_line.supplier_po_id,
    'line_updated',
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_equipment_id,
      'equipment_code', v_code,
      'old_additional_shift_amount', v_line.additional_shift_amount,
      'new_additional_shift_amount', v_amount,
      'po_approval_status', v_approval
    ),
    auth.uid()
  );
END;
$$;

COMMENT ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric) IS
  '0237: sets the unit''s «ايجار الدوام الاضافي» on one supplier PO line — a fixed amount in the line''s price unit (p_amount NULL = cleared; 0 to 9999999999.99: invalid_additional_shift_amount; invalid_line) — on a DRAFT or an APPROVED PO (owner 2026-12-09: typed and changed after the approval; it changes nothing else, and every other writer keeps the approval lock). No change, no event; else the event line_updated {line_id, equipment_id, equipment_code, old_additional_shift_amount, new_additional_shift_amount, po_approval_status}. Locks the line, then its PO (the update_supplier_po_equipment order). The line''s triggers move its updated_at and its PO''s, as for any line change. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_po_line_additional_amount(uuid, numeric)
  TO authenticated;

-- ===========================================================================
-- D. The comments of the readers that keep their bodies
-- ===========================================================================

COMMENT ON FUNCTION public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric) IS
  '0235/0237: the additional («الاضافي») part of a month''s due when «ايجار الدوام الاضافي» is a FIXED amount (the supplier PO line''s amount since 0237, or the rental contract''s ONE amount, read in the unit''s own price unit) = card_month_due(amount, unit, additional hours, standard hours, additional days) — the additional DAYS for a day / week unit, the additional HOURS otherwise; 0 when there is no additional figure (the card_month_additional_due rule); NULL when there is one but no amount («الاضافي ينتظر المبلغ») or no usable unit.';

COMMENT ON VIEW public.sales_card_months IS
  '0172/0185/0189/0225/0227/0235/0237: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (since 0237 the line''s own, sales_equipment_cards.supplier_additional_shift_amount; 0235 read the PO''s), read in that line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line with no amount, not an owned unit). Nothing is stored. security_invoker.';

COMMENT ON VIEW public.sales_card_month_slots IS
  '0172/0185/0189/0225/0227/0232/0235/0237: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id. Feeds the hours page''s project panel. security_invoker as sales_card_months.';

COMMENT ON COLUMN public.supplier_pos.additional_shift_pct IS
  '0222: «نسبة ايجار الدوام الاضافي %» of the supplier PO, 70 by default. RETIRED since 0235 (owner 2026-12-09): the supplier''s additional-shift rent is a fixed amount — on the PO in 0235, per unit since 0237 (supplier_po_equipment.additional_shift_amount); this column is kept and still written by create_supplier_po / update_supplier_po, but no due reads it.';

-- ===========================================================================
-- F. The closing guard
-- ===========================================================================

DO $$
DECLARE
  v_name text;
  v_sig text;
  v_def text;
  v_cols text[];
BEGIN
  -- A. The line column and its check.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_po_equipment'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supplier_po_equipment'::regclass
      AND conname = 'supplier_po_equipment_additional_shift_amount_check'
  ) THEN
    RAISE EXCEPTION '0237: supplier_po_equipment.additional_shift_amount numeric(12, 2) NULL or its check is missing';
  END IF;

  -- B. The header amount and its check are gone; the retired percentage stays.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_amount'
  ) OR EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supplier_pos'::regclass
      AND conname = 'supplier_pos_additional_shift_amount_check'
  ) THEN
    RAISE EXCEPTION '0237: supplier_pos.additional_shift_amount is still there';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_pct'
  ) THEN
    RAISE EXCEPTION '0237: supplier_pos.additional_shift_pct must stay';
  END IF;

  -- The client side of 0235 is untouched: the contract's way and amount
  -- with their three checks, no amount on the client lines.
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'additional_shift_amount' AND is_nullable = 'YES'
      AND numeric_precision = 12 AND numeric_scale = 2 AND column_default IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'additional_shift_mode' AND is_nullable = 'NO'
      AND data_type = 'text' AND strpos(column_default, '''pct''') = 1
  ) OR (
    SELECT count(*) FROM pg_constraint
    WHERE conrelid = 'public.client_pos'::regclass
      AND conname IN ('client_pos_additional_shift_mode_check',
                      'client_pos_additional_shift_amount_check',
                      'client_pos_additional_shift_way_check')
  ) <> 3 OR EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_po_equipment'
      AND column_name = 'additional_shift_amount'
  ) THEN
    RAISE EXCEPTION '0237: the client side of 0235 changed';
  END IF;
  IF to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text, numeric)') IS NULL
     OR to_regprocedure('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text, text, numeric)') IS NULL
     OR to_regprocedure('public.card_month_effective_additional(uuid)') IS NULL
     OR to_regprocedure('public.card_month_additional_amount_due(numeric, text, numeric, integer, numeric)') IS NULL THEN
    RAISE EXCEPTION '0237: a client function of 0235 is missing';
  END IF;

  -- C. The old signatures are gone.
  IF to_regprocedure('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid)') IS NOT NULL
     OR to_regprocedure('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)') IS NOT NULL
     OR to_regprocedure('public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)') IS NOT NULL
     OR to_regprocedure('public.update_supplier_po_equipment(uuid, numeric, text, text)') IS NOT NULL THEN
    RAISE EXCEPTION '0237: an old signature is still there';
  END IF;

  -- Every recreated or new function: one signature, SECURITY DEFINER with a
  -- fixed search_path, not executable by anon, executable by authenticated.
  FOREACH v_sig IN ARRAY ARRAY[
    'public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)',
    'public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)',
    'public.update_supplier_po(uuid, date, text, numeric)',
    'public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)',
    'public.set_supplier_po_line_additional_amount(uuid, numeric)'
  ] LOOP
    IF to_regprocedure(v_sig) IS NULL THEN
      RAISE EXCEPTION '0237: % is missing', v_sig;
    END IF;
    v_name := split_part(split_part(v_sig, '(', 1), '.', 2);
    IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = v_name) <> 1 THEN
      RAISE EXCEPTION '0237: % has more than one signature', v_name;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = to_regprocedure(v_sig)
        AND p.prosecdef
        AND 'search_path=public, pg_temp' = ANY (p.proconfig)
    ) THEN
      RAISE EXCEPTION '0237: % is not SECURITY DEFINER with a fixed search_path', v_sig;
    END IF;
    IF has_function_privilege('anon', v_sig, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_sig, 'EXECUTE') THEN
      RAISE EXCEPTION '0237: the grants of % are wrong', v_sig;
    END IF;
  END LOOP;

  -- The writers keep their rules and the approval lock.
  v_def := pg_get_functiondef('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'entry_date_mismatch') = 0
     OR strpos(v_def, 'equipment_not_at_po_project') = 0
     OR strpos(v_def, 'equipment_already_on_po') = 0
     OR strpos(v_def, 'pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0))') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0237: add_supplier_po_equipment lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)'::regprocedure);
  IF strpos(v_def, 'po_has_no_lines') = 0
     OR strpos(v_def, 'entry_log_id') = 0
     OR strpos(v_def, 'invalid_additional_shift_pct') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0
     OR strpos(v_def, 'next_supplier_po_draft_ref') = 0
     OR strpos(v_def, 'add_supplier_po_equipment') = 0 THEN
    RAISE EXCEPTION '0237: create_supplier_po lost a rule';
  END IF;
  v_def := pg_get_functiondef('public.update_supplier_po(uuid, date, text, numeric)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'invalid_start_date') = 0
     OR strpos(v_def, 'invalid_additional_shift_pct') = 0
     OR strpos(v_def, 'assert_purchasing_manage') = 0
     OR strpos(v_def, 'additional_shift_amount') > 0 THEN
    RAISE EXCEPTION '0237: update_supplier_po is not the 0224 function';
  END IF;
  v_def := pg_get_functiondef('public.update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)'::regprocedure);
  IF strpos(v_def, 'po_approved_locked') = 0
     OR strpos(v_def, 'invalid_rate_unit') = 0
     OR strpos(v_def, 'price_changed') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0237: update_supplier_po_equipment lost a rule';
  END IF;
  IF strpos(pg_get_functiondef('public.update_supplier_po_equipment_price(uuid, numeric)'::regprocedure), 'po_approved_locked') = 0 THEN
    RAISE EXCEPTION '0237: update_supplier_po_equipment_price lost the approval lock';
  END IF;
  -- The only writer that works after the approval writes the amount alone.
  v_def := pg_get_functiondef('public.set_supplier_po_line_additional_amount(uuid, numeric)'::regprocedure);
  IF strpos(v_def, 'assert_purchasing_manage') = 0
     OR strpos(v_def, 'po_approved_locked') > 0
     OR strpos(v_def, 'SET additional_shift_amount = v_amount') = 0
     OR strpos(v_def, 'invalid_additional_shift_amount') = 0 THEN
    RAISE EXCEPTION '0237: set_supplier_po_line_additional_amount is not the amount-only writer';
  END IF;

  -- D. The cards view kept its columns, names, order and types, and stays
  -- security_invoker; the month views still end with the 0235 columns.
  IF EXISTS (
    (SELECT ordinal_position, column_name, data_type, numeric_precision, numeric_scale
     FROM pg_temp.m0237_card_cols
     EXCEPT
     SELECT c.ordinal_position, c.column_name::text, c.data_type::text, c.numeric_precision, c.numeric_scale
     FROM information_schema.columns c
     WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards')
    UNION ALL
    (SELECT c.ordinal_position, c.column_name::text, c.data_type::text, c.numeric_precision, c.numeric_scale
     FROM information_schema.columns c
     WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards'
     EXCEPT
     SELECT ordinal_position, column_name, data_type, numeric_precision, numeric_scale
     FROM pg_temp.m0237_card_cols)
  ) OR NOT EXISTS (SELECT 1 FROM pg_temp.m0237_card_cols) THEN
    RAISE EXCEPTION '0237: sales_equipment_cards changed its columns';
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards';
  IF v_cols[1:3] IS DISTINCT FROM ARRAY[
    'supplier_additional_shift_amount', 'client_additional_shift_amount', 'client_po_additional_shift_mode'
  ] THEN
    RAISE EXCEPTION '0237: sales_equipment_cards does not end with the 0235 columns (%)', v_cols[1:3];
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_months';
  IF v_cols[1:4] IS DISTINCT FROM ARRAY[
    'supplier_additional_missing', 'supplier_additional_amount',
    'client_additional_amount', 'client_additional_mode'
  ] THEN
    RAISE EXCEPTION '0237: sales_card_months does not end with the 0235 columns (%)', v_cols[1:4];
  END IF;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_card_month_slots';
  IF v_cols[1:4] IS DISTINCT FROM ARRAY[
    'supplier_additional_missing', 'supplier_additional_amount',
    'client_additional_amount', 'client_additional_mode'
  ] THEN
    RAISE EXCEPTION '0237: sales_card_month_slots does not end with the 0235 columns (%)', v_cols[1:4];
  END IF;
  FOREACH v_name IN ARRAY ARRAY['sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class k
      WHERE k.oid = ('public.' || v_name)::regclass
        AND 'security_invoker=true' = ANY (k.reloptions)
    ) THEN
      RAISE EXCEPTION '0237: % is not security_invoker', v_name;
    END IF;
  END LOOP;
  -- The view reads the line's amount, not the PO's.
  v_def := pg_get_viewdef('public.sales_equipment_cards'::regclass);
  IF strpos(v_def, 'sl.additional_shift_amount AS supplier_additional_shift_amount') = 0
     OR strpos(v_def, 'sp2.additional_shift_amount') > 0 THEN
    RAISE EXCEPTION '0237: sales_equipment_cards does not read the supplier line''s amount';
  END IF;

  DROP TABLE pg_temp.m0237_card_cols;
END;
$$;

NOTIFY pgrst, 'reload schema';
