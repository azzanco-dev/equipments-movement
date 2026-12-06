-- 0222: the rental cycle, stage 1 — the percentage «نسبة ايجار الدوام
-- الاضافي» on both purchase orders, «نوع المستند المرجعي» on the client
-- document, their exposure on sales_equipment_cards and the new label of
-- sales.approve. Additive only: safe before or after
-- any deploy.
--
-- Owner decisions 2026-12-05 (the rental-cycle plan and its two rounds of
-- notes): the field reads «نسبة ايجار الدوام الاضافي %» everywhere; the
-- column and parameter names stay additional_shift_pct. «النسبة 70 للموردين
-- افتراضي وقابل للتغيير»: on a supplier PO it is 70 by default and editable
-- on a draft. A client PO has NO end date and NO standard hours («الساعات
-- القياسية» belong to the month, a later stage), so this migration adds no
-- standard-hours rule anywhere and no terms or percentage on the card. The
-- approval is «اعتماد الاسعار والهامش», wording only.
--
-- A. client_pos.additional_shift_pct numeric(5, 2) NULL, CHECK 0 to 100
--    (client_pos_additional_shift_pct_check). NULL = not set. Every existing
--    client PO reads NULL; ADD COLUMN without a default fires no trigger.
-- A2. client_pos.reference_type text NULL, CHECK contract / po / quotation
--    (client_pos_reference_type_check): «نوع المستند المرجعي» (owner
--    2026-12-05) — what the document's po_number («الرقم المرجعي») is: a
--    contract number, the client's PO number or the number of a quotation
--    issued by Al-Azani. The document is «عقد التاجير» in the UI; the
--    database names do not change. NULL for every existing row (no UPDATE,
--    no backfill).
-- B. supplier_pos.additional_shift_pct numeric(5, 2) NOT NULL DEFAULT 70,
--    CHECK 0 to 100 (supplier_pos_additional_shift_pct_check). Every PO
--    printed so far carried 70%, so every existing PO reads 70 through the
--    constant default: no row is rewritten by an UPDATE, no row trigger
--    fires and updated_at does not move.
-- C. sales_equipment_cards: CREATE OR REPLACE VIEW, the 0189 definition
--    VERBATIM (every column in place and in order: the 0172 / 0185 / 0189
--    month views select from it) plus four TRAILING columns:
--      client_po_additional_shift_pct — the percentage of the client line's
--        PO (the existing cl lateral: the open PO's line first, else the
--        latest),
--      client_po_issue_date — that PO's start date (issue_date),
--      supplier_additional_shift_pct — the percentage of the card's LATEST
--        supplier PO (the existing sp lateral, the 0189 rule),
--      client_po_reference_type — the reference type of the client line's
--        PO (the cl lateral).
--    Nothing else changes in the view.
-- D. The catalogue label of sales.approve becomes «المبيعات: اعتماد الاسعار
--    والهامش» / "Sales: approve prices and margin" (name_ar / name_en of
--    the 0174 row; the grants are untouched).
--
-- Not added on the owner's word (2026-12-05): any standard-hours rule column
-- on client_pos or equipment_cards, any terms / percentage column on
-- equipment_cards, and a helper for the month's standard hours.
--
-- Nothing here changes a movement, a photo, the master data, a policy, a
-- grant or a function.

-- ===========================================================================
-- A. client_pos.additional_shift_pct
-- ===========================================================================
ALTER TABLE public.client_pos
  ADD COLUMN IF NOT EXISTS additional_shift_pct numeric(5, 2)
    CONSTRAINT client_pos_additional_shift_pct_check
      CHECK (additional_shift_pct IS NULL OR (additional_shift_pct >= 0 AND additional_shift_pct <= 100));

COMMENT ON COLUMN public.client_pos.additional_shift_pct IS
  '0222: «نسبة ايجار الدوام الاضافي %» of the client PO — the share of the normal rent paid for an additional (second) shift, 0 to 100 with two decimals; NULL = not set. Written by create_client_po / update_client_po (0223).';

-- A2. client_pos.reference_type: what po_number («الرقم المرجعي») is.
ALTER TABLE public.client_pos
  ADD COLUMN IF NOT EXISTS reference_type text
    CONSTRAINT client_pos_reference_type_check
      CHECK (reference_type IS NULL OR reference_type IN ('contract', 'po', 'quotation'));

COMMENT ON COLUMN public.client_pos.reference_type IS
  '0222: «نوع المستند المرجعي» of the client document («عقد التاجير» in the UI) — what its po_number («الرقم المرجعي») is: contract (a contract number), po (the client''s PO number) or quotation (the number of a quotation issued by Al-Azani); NULL = not set (every document before 0222). Independent of the number: it may be set while po_number is still the internal CPO-#### reference. Written by create_client_po / update_client_po (0223).';

-- ===========================================================================
-- B. supplier_pos.additional_shift_pct
-- ===========================================================================
ALTER TABLE public.supplier_pos
  ADD COLUMN IF NOT EXISTS additional_shift_pct numeric(5, 2) NOT NULL DEFAULT 70
    CONSTRAINT supplier_pos_additional_shift_pct_check
      CHECK (additional_shift_pct >= 0 AND additional_shift_pct <= 100);

COMMENT ON COLUMN public.supplier_pos.additional_shift_pct IS
  '0222: «نسبة ايجار الدوام الاضافي %» of the supplier PO — the share of the normal rent paid for an additional (second) shift, 0 to 100 with two decimals; 70 by default (every PO before 0222 reads 70, the rate its PDF printed). Written by create_supplier_po / update_supplier_po (0224); locked with the PO once approved.';

-- ===========================================================================
-- C. sales_equipment_cards: 0189 verbatim plus four trailing columns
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
  cl.client_po_reference_type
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
) m;

COMMENT ON VIEW public.sales_equipment_cards IS
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- ===========================================================================
-- D. The label of sales.approve (wording only; grants untouched)
-- ===========================================================================
UPDATE public.permissions
SET name_ar = 'المبيعات: اعتماد الاسعار والهامش',
    name_en = 'Sales: approve prices and margin'
WHERE key = 'sales.approve';

-- ===========================================================================
-- E. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_last_columns text[];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'additional_shift_pct' AND is_nullable = 'YES'
      AND numeric_precision = 5 AND numeric_scale = 2
  ) THEN
    RAISE EXCEPTION '0222: client_pos.additional_shift_pct numeric(5, 2) NULL is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_pct' AND is_nullable = 'NO'
      AND numeric_precision = 5 AND numeric_scale = 2
      AND column_default LIKE '70%'
  ) THEN
    RAISE EXCEPTION '0222: supplier_pos.additional_shift_pct numeric(5, 2) NOT NULL DEFAULT 70 is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.client_pos'::regclass
      AND conname = 'client_pos_additional_shift_pct_check'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.supplier_pos'::regclass
      AND conname = 'supplier_pos_additional_shift_pct_check'
  ) THEN
    RAISE EXCEPTION '0222: a percentage CHECK is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.supplier_pos WHERE additional_shift_pct IS DISTINCT FROM 70
  ) THEN
    RAISE EXCEPTION '0222: an existing supplier PO does not read 70';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'client_pos'
      AND column_name = 'reference_type' AND is_nullable = 'YES'
      AND data_type = 'text'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.client_pos'::regclass
      AND conname = 'client_pos_reference_type_check'
  ) THEN
    RAISE EXCEPTION '0222: client_pos.reference_type with its CHECK is missing';
  END IF;

  -- The four new columns are the LAST four of the view, in this order.
  SELECT array_agg(a.attname::text ORDER BY a.attnum DESC)
  INTO v_last_columns
  FROM (
    SELECT attname, attnum
    FROM pg_attribute
    WHERE attrelid = 'public.sales_equipment_cards'::regclass
      AND attnum > 0 AND NOT attisdropped
    ORDER BY attnum DESC
    LIMIT 5
  ) a;
  IF v_last_columns IS DISTINCT FROM ARRAY[
    'client_po_reference_type', 'supplier_additional_shift_pct',
    'client_po_issue_date', 'client_po_additional_shift_pct',
    'supplier_po_start_date'
  ] THEN
    RAISE EXCEPTION '0222: sales_equipment_cards does not end with the four new columns (%)', v_last_columns;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.permissions
    WHERE key = 'sales.approve'
      AND name_ar = 'المبيعات: اعتماد الاسعار والهامش'
      AND name_en = 'Sales: approve prices and margin'
  ) THEN
    RAISE EXCEPTION '0222: the label of sales.approve was not changed';
  END IF;

  -- Not added on the owner's word.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('client_pos', 'equipment_cards')
      AND column_name IN ('standard_hours_rule', 'standard_hours_fixed')
  ) OR EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'equipment_cards'
      AND column_name = 'additional_shift_pct'
  ) THEN
    RAISE EXCEPTION '0222: a column the owner did not want exists';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
