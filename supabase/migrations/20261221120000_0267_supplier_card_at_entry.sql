-- ===========================================================================
-- 0267: a SUPPLIER unit's equipment card opens at its project ENTRY
-- ===========================================================================
-- Owner decisions 2026-12-20 / 2026-12-21 (to the lead; his go «قل لجلسة كرت
-- المورد تبدأ»): asked «الحين الكرت يفتح اذا سوينا PO مورد؟», he agreed that a
-- supplier unit's card opens from the entry like an Al-Azani unit's (0252), so
-- the row starts at the entry and sales and purchasing fill it afterwards;
-- «1. تمام»: purchasing's PO then LINKS to the visit's card instead of making
-- one; «3. كرت جديد ايوه»: a unit that exits and returns gets a NEW card (one
-- card per visit stays, no 60-day join as Al-Azani's). Opening cards for the
-- units ALREADY inside a project without one is NOT part of this migration:
-- it is 0268, written apart, and waits for his word («2. خلني بتاكد من هذي
-- النقطة»).
--
-- Scope: every unit that is NOT Al-Azani (ownership_status IS DISTINCT FROM
-- 'alazani': external_supplier, takween, third_party_f,
-- third_party_partnership_b, and a unit without an owner class). These are the
-- units a supplier PO takes today: «مالك اخر» through the PO's lessor
-- (equipment.lessor_id), the other three through the PO's owner class
-- (create_supplier_po accepts takween, third_party_f,
-- third_party_partnership_b; alazani is refused since 0252). An «مالك اخر»
-- unit WITHOUT a supplier set gets its card too, but no PO can take it until
-- its supplier is set (the 0138 party rule, unchanged).
--
-- A. supplier_card_for_entry(p_entry_id) RETURNS uuid (internal): on a site
--    ENTRY with a company and a project of a unit that is not Al-Azani (else
--    NULL), under the unit's advisory key hashtextextended(equipment_id::text,
--    0): the card that already holds the entry (equipment_card_visits); else
--    the card made from it (entry_log_id) with its link row added; else a NEW
--    card — unit, company, project, entry_log_id = the entry, created_by =
--    auth.uid() else the entry's supervisor, the table's defaults (rate_unit
--    month, standard_hours 260, draft pricing): the same columns
--    add_supplier_po_equipment writes when it makes a card — with its link
--    row. «ترقيم الشركة» is not copied: every reader takes it from the
--    movement (as for the PO-made cards). Never joins an earlier visit's card.
-- B. AFTER INSERT trigger entry_exit_logs_supplier_card (a site ENTRY), function
--    supplier_card_on_site_entry(): the movement form, «اضافة زيارة كاملة»
--    (0197) and the Excel import all insert rows. A failure is caught and
--    logged as a WARNING: a card never fails a movement (0252 choice 3). It
--    runs on INSERT only, so an entry recorded before this migration gets a
--    card only from 0268 or from purchasing's PO, as today.
--    What follows an entry-made card is guard_movement_with_po (0252,
--    unchanged): a card on no PO / contract follows its entry's unit, company
--    and project, and goes with the entry (or when the row stops being a site
--    entry); a card with month records refuses the delete (movement_on_po,
--    DETAIL card months); a card on a supplier PO or a rental contract keeps
--    the 0193 / 0238 lock; an invoice reaches a card only through its months.
-- C. add_supplier_po_equipment (latest 0252): the visit's card is also found
--    through equipment_card_visits (a card holding the visit is preferred, so a
--    visit merged into an earlier card by 0258 / 0260 no longer gets a second
--    card); a card is still made only when the visit has none (a visit
--    recorded before this migration and not covered by 0268). Every other
--    line verbatim. create_supplier_po (0252) calls it and is not re-created.
--    add_client_po_equipment (0252) already finds the visit's card through the
--    link and is not re-created.
-- D. The removal rule: remove_supplier_po_equipment and delete_supplier_po
--    (latest 0252) never delete a card that HOLDS a visit (an
--    equipment_card_visits row): the card is the visit's, not the PO's, so a
--    removed line or a deleted draft PO leaves the visit with its card («بدون
--    PO» again). A card holding no visit (a duplicate of a visit another card
--    holds) keeps the old rule. Every other line verbatim; card_kept /
--    card_deleted / cards_deleted keep their meaning.
-- E. rental_units_chip_counts (latest 0259): «عقود التاجير» › «حسب المعدات»
--    lists EVERY card — the base condition «a supplier PO line or an Al-Azani
--    card» is gone, so a supplier card waiting for its PO is there from the
--    entry (in «ناقص سعر المورد»: draft, no supplier price, not Al-Azani). On
--    production on 2026-12-21 every non-Al-Azani card had a supplier line, so
--    no number changes at the apply. The screen drops the same condition
--    (src/lib/rentalContracts.ts RENTAL_UNITS_BASE_CONDITIONS). Every other
--    line verbatim (signature, LANGUAGE sql, STABLE, SECURITY INVOKER, no SET).
--
-- Unchanged on purpose: purchasing_site_visits (its has_po reads PO lines, not
-- cards: a visit without a PO stays «بدون PO»), sales_equipment_cards and the
-- month views (a card without a supplier line already reads NULL supplier
-- columns and has_supplier_po false), sales_hours_rows / foreman_hours_slots
-- (they read every card), the supplier dues (has_supplier_po false =
-- «بدون امر شراء»), approve_equipment_card_pricing (a supplier card still
-- needs its supplier line: «المعدة ليست على PO مورد.»), guard_movement_with_po,
-- admin_update_movement (0238).
--
-- New functions: SECURITY DEFINER, SET search_path = public, pg_temp, REVOKE
-- ALL FROM PUBLIC, anon, authenticated (internal), a COMMENT. Re-created
-- functions keep their security, search_path and grants.
--
-- Rollout: may be applied before or after the screens (the screen's base
-- condition and the chips' must change together: apply this with the push of
-- that screen). From the apply on, every non-Al-Azani project entry gets its
-- card at once.
--
-- What the lead checks in the rolled-back rehearsal (expected):
--   1. No existing card changes: count and md5 of equipment_cards and of
--      equipment_card_visits before = after the apply (the migration writes
--      no row).
--   2. A test site ENTRY of a supplier unit (a real unit outside any project,
--      inside the rehearsal transaction) gets ONE card (entry_log_id = the
--      entry, one visit row, draft, month, 260); an Al-Azani entry still gets
--      the 0252 card; a workshop entry, an exit and an entry without company or
--      project get none.
--   3. add_supplier_po_equipment for that unit and visit LINKS the card: the
--      equipment_added event has card_created false, the card count is
--      unchanged, the line's unit flows to the card (0223 trigger).
--   4. remove_supplier_po_equipment of that line: card_deleted false, the card
--      and its visit row stay; delete_supplier_po of a one-line draft:
--      cards_deleted 0.
--   5. Deleting the test entry (no PO line, no month) deletes its card; with a
--      month record it is refused (movement_on_po, DETAIL card months); a
--      company / project change of the entry moves the empty card with it.
--   6. rental_units_chip_counts() equals the counts of 0259 at the apply (no
--      non-Al-Azani card without a supplier line exists yet); after step 2
--      all_count and no_supplier_price grow by one.

-- ===========================================================================
-- A. The card of a supplier unit's site entry
-- ===========================================================================
CREATE FUNCTION public.supplier_card_for_entry(p_entry_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry public.entry_exit_logs%ROWTYPE;
  v_card_id uuid;
  v_creator uuid;
BEGIN
  IF p_entry_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.id = p_entry_id;
  IF NOT FOUND
     OR v_entry.movement_type IS DISTINCT FROM 'entry'
     OR v_entry.movement_context IS DISTINCT FROM 'site'
     OR v_entry.company_id IS NULL
     OR v_entry.project_id IS NULL THEN
    RETURN NULL;
  END IF;
  -- Every unit but an Al-Azani one (0252 makes that card).
  IF NOT EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.id = v_entry.equipment_id
      AND e.ownership_status IS DISTINCT FROM 'alazani'
  ) THEN
    RETURN NULL;
  END IF;

  -- The chain's key of the unit (re-entrant: the movement functions and the
  -- sequence trigger already hold it).
  PERFORM pg_advisory_xact_lock(hashtextextended(v_entry.equipment_id::text, 0));

  -- The card that already holds the visit.
  SELECT v.equipment_card_id INTO v_card_id
  FROM public.equipment_card_visits v
  WHERE v.entry_log_id = v_entry.id;
  IF FOUND THEN
    RETURN v_card_id;
  END IF;

  -- A card made from this very entry without its row.
  SELECT c.id INTO v_card_id
  FROM public.equipment_cards c
  WHERE c.entry_log_id = v_entry.id
  ORDER BY c.created_at, c.id
  LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_at, created_by)
    SELECT v_entry.id, c.id, c.created_at, c.created_by
    FROM public.equipment_cards c
    WHERE c.id = v_card_id
    ON CONFLICT (entry_log_id) DO NOTHING;
    RETURN v_card_id;
  END IF;

  -- «كرت جديد ايوه»: one card per visit, never an earlier visit's card. The
  -- columns add_supplier_po_equipment writes when it makes a card; its link
  -- row also comes from the trigger equipment_cards_first_visit (0252).
  v_creator := COALESCE(
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
    (SELECT p.id FROM public.profiles p WHERE p.id = v_entry.supervisor_id)
  );
  INSERT INTO public.equipment_cards (
    equipment_id, company_id, project_id, created_by, entry_log_id
  ) VALUES (
    v_entry.equipment_id, v_entry.company_id, v_entry.project_id, v_creator, v_entry.id
  )
  RETURNING id INTO v_card_id;

  INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_by)
  VALUES (v_entry.id, v_card_id, v_creator)
  ON CONFLICT (entry_log_id) DO NOTHING;

  RETURN v_card_id;
END;
$$;

COMMENT ON FUNCTION public.supplier_card_for_entry(uuid) IS
  '0267 (owner 2026-12-21, the card opens at the entry; «كرت جديد ايوه»): the card of a site ENTRY (with a company and a project) of a unit that is NOT Al-Azani (else NULL). Under the unit''s advisory key: the card that already holds the entry (equipment_card_visits); else the card made from it (entry_log_id) with its row added; else a NEW card (unit, company, project, entry_log_id = the entry, created_by = auth.uid() else the entry''s supervisor, the table''s defaults) with its row. Never joins an earlier visit''s card: one card per visit. Called by the trigger entry_exit_logs_supplier_card and by the 0268 backfill. Internal.';

REVOKE ALL ON FUNCTION public.supplier_card_for_entry(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. When it runs: a new site entry
-- ===========================================================================
CREATE FUNCTION public.supplier_card_on_site_entry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    PERFORM public.supplier_card_for_entry(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    -- A card never fails a movement (0252 choice 3).
    RAISE WARNING '0267: the card of entry % was not made: % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.supplier_card_on_site_entry() IS
  '0267: AFTER INSERT trigger function of a SITE ENTRY in entry_exit_logs — runs supplier_card_for_entry (a unit that is not Al-Azani gets the card of its visit at the entry). Any failure is caught and logged as a WARNING: a card never fails a movement. Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_card_on_site_entry() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER entry_exit_logs_supplier_card
  AFTER INSERT ON public.entry_exit_logs
  FOR EACH ROW
  WHEN (NEW.movement_type = 'entry' AND NEW.movement_context = 'site')
  EXECUTE FUNCTION public.supplier_card_on_site_entry();

-- ===========================================================================
-- C. add_supplier_po_equipment: latest 0252, the visit's card through
-- equipment_card_visits too.
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.add_supplier_po_equipment(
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
  -- 0252 (owner 2026-12-15, «كرت وفقط»): an Al-Azani unit has a card only,
  -- no supplier PO; nor does a PO of the Al-Azani owner class take units.
  IF v_unit.ownership_status = 'alazani' OR v_po.owner_class = 'alazani' THEN
    RAISE EXCEPTION 'alazani_card_only'
      USING ERRCODE = '55000',
            DETAIL = COALESCE(v_unit.code, ''),
            HINT = 'An Al-Azani unit has an equipment card only, no supplier PO.';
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
  -- 0267 (owner 2026-12-21, «1. تمام»): since 0267 the visit's card is made
  -- at the entry, so the PO LINKS to it. It is also found through
  -- equipment_card_visits — the card that HOLDS the visit first (a visit
  -- merged into an earlier card by 0258 / 0260 no longer gets a second card),
  -- then the card created from it. A card is made here only for a visit that
  -- has none (recorded before 0267).
  SELECT c.id INTO v_card_id
  FROM public.equipment_cards c
  WHERE c.equipment_id = p_equipment_id
    AND c.company_id = v_po.company_id
    AND c.project_id = v_po.project_id
    AND (
      c.entry_log_id = v_entry.id
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = c.id
          AND cv.entry_log_id = v_entry.id
      )
    )
  ORDER BY EXISTS (
             SELECT 1 FROM public.equipment_card_visits cv
             WHERE cv.equipment_card_id = c.id
               AND cv.entry_log_id = v_entry.id
           ) DESC,
           c.created_at, c.id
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
  '0136/0137/0138/0148/0157/0160/0185/0188/0189/0194/0237: adds a unit of the PO''s party to a DRAFT supplier PO (an approved PO is locked: po_approved_locked), with or without a price (excluding VAT) per month, week, day or hour (p_rate_unit, default month; invalid_rate_unit), through a site visit of the unit in the PO''s company and project, open or closed (0188). 0194: the visit no longer follows the PO start date (which is free) — it is p_entry_log_id when given (a site entry of the unit in the PO''s company and project, else equipment_not_at_po_project), else the unit''s entry there on the entry day of one of the PO''s lines, then the open visit, then the latest closed one (none: equipment_not_at_po_project); the new unit''s entry day must be the entry day of one of the PO''s current lines (entry_date_mismatch; a PO without lines accepts any day). 0189: the card is that visit''s (the card linked to the entry, else a new one linked to it) and the unit may already sit on other POs — only the same card twice on this PO is refused (equipment_already_on_po). 0237 (owner 2026-12-09, per unit again): p_additional_shift_amount, the unit''s «ايجار الدوام الاضافي» (a fixed amount in the line''s price unit; NULL = none; 0 to 9999999999.99: invalid_additional_shift_amount), stored on the line and carried by the equipment_added event. Serialises on the unit''s advisory key. Needs purchasing.manage. 0252 (owner 2026-12-15, «كرت وفقط»): an Al-Azani unit, or any unit on a PO of the Al-Azani owner class, is refused with alazani_card_only (55000, DETAIL = the unit code); the existing Al-Azani POs stay as they are. 0267 (owner 2026-12-21, the card opens at the entry, «1. تمام»): the visit''s card is the one that holds it (equipment_card_visits) first, then the one created from it; a card is made only when the visit has none (an entry recorded before 0267), so the PO links to the card the entry made.';

REVOKE ALL ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  TO authenticated;


-- ===========================================================================
-- D. The removal rule keeps the card of a visit.
-- ===========================================================================
-- remove_supplier_po_equipment: latest 0252, plus the visit condition.
CREATE OR REPLACE FUNCTION public.remove_supplier_po_equipment(
  p_line_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.supplier_po_equipment%ROWTYPE;
  v_po public.supplier_pos%ROWTYPE;
  v_card public.equipment_cards%ROWTYPE;
  v_equipment_id uuid;
  v_code text;
  v_note text;
  v_card_deleted boolean := false;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_line
  FROM public.supplier_po_equipment l
  WHERE l.id = p_line_id
  FOR UPDATE;
  IF p_line_id IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'invalid_line' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_po
  FROM public.supplier_pos p
  WHERE p.id = v_line.supplier_po_id
  FOR UPDATE;
  IF v_po.approval_status <> 'draft' THEN
    RAISE EXCEPTION 'po_approved_locked'
      USING ERRCODE = '55000',
            HINT = 'An approved PO is locked; return it to draft first.';
  END IF;

  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  SELECT c.equipment_id INTO v_equipment_id
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_equipment_id::text, 0));

  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = v_line.equipment_card_id
  FOR UPDATE;

  SELECT e.code INTO v_code
  FROM public.equipment e
  WHERE e.id = v_card.equipment_id;

  DELETE FROM public.supplier_po_equipment WHERE id = v_line.id;

  IF v_card.pricing_status = 'draft'
     AND v_card.client_price IS NULL
     -- 0252: an Al-Azani card is its visits' own: never deleted here.
     AND NOT public.equipment_card_is_alazani(v_card.id)
     -- 0267: nor a card that holds a visit: the card is the visit's, not the
     -- PO's (it opens at the entry), so the visit keeps it, «بدون PO» again.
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
  END IF;

  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  VALUES (
    v_po.id, 'equipment_removed',
    jsonb_build_object(
      'line_id', v_line.id,
      'equipment_id', v_card.equipment_id,
      'equipment_code', v_code,
      'card_id', v_card.id,
      'price', v_line.price,
      'rate_unit', v_line.rate_unit,
      'line_note', v_line.note,
      'note', v_note,
      'card_kept', NOT v_card_deleted
    ),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'line_id', v_line.id,
    'card_id', v_card.id,
    'card_deleted', v_card_deleted
  );
END;
$$;

COMMENT ON FUNCTION public.remove_supplier_po_equipment(uuid, text) IS
  '0187/0189: removes a line from a DRAFT supplier PO (po_approved_locked; invalid_line, invalid_note > 500) and records equipment_removed {line_id, equipment_id, equipment_code, card_id, price, rate_unit, line_note, note, card_kept}. The card is deleted too when nothing else uses it (no supplier or client PO line, no month record, no card event, draft pricing, no client price), else kept. Returns {line_id, card_id, card_deleted}. Needs purchasing.manage. 0252: the card of an Al-Azani unit is never deleted (it holds its visits; card_kept true). 0267 (owner 2026-12-21, the card opens at the entry): nor is a card that holds a visit (an equipment_card_visits row): the visit keeps its card without a PO; only a card that holds no visit keeps the old rule.';

REVOKE ALL ON FUNCTION public.remove_supplier_po_equipment(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_supplier_po_equipment(uuid, text)
  TO authenticated;


-- delete_supplier_po: latest 0252, plus the visit condition.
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
  -- 0190: an official number stays issued (the numbers are contiguous).
  IF v_po.po_number !~ '^DRAFT-[0-9]{4,}$' THEN
    RAISE EXCEPTION 'po_number_issued'
      USING ERRCODE = '55000',
            HINT = 'A PO whose official number was issued cannot be deleted.';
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
  '0193 (owner 2026-11-12, «حذف الامر الدرافت مو موجود؟ سويه»): deletes a DRAFT supplier PO that still carries its draft reference (DRAFT-####) — po_approved_locked for an approved PO, po_number_issued for a draft that holds an official number (returned after an approval), invalid_po. Every line goes with the card rule of remove_supplier_po_equipment (the card too when nothing else uses it: draft pricing, no client price, no other supplier or client line, no month, no card event). The PO, its lines and its events are recorded in supplier_po_deletions first. An empty draft is deletable. Returns {po_id, po_number, line_count, cards_deleted}. Needs purchasing.manage. 0252: the card of an Al-Azani unit is never deleted (it holds its visits). 0267 (owner 2026-12-21, the card opens at the entry): nor is a card that holds a visit (an equipment_card_visits row): the visit keeps its card without a PO.';

REVOKE ALL ON FUNCTION public.delete_supplier_po(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_supplier_po(uuid)
  TO authenticated;


-- ===========================================================================
-- E. rental_units_chip_counts: latest 0259, every card.
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.rental_units_chip_counts(
  p_search text DEFAULT NULL,
  p_plate_digits text DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  all_count integer,
  no_client_price integer,
  no_supplier_price integer,
  pending integer,
  approved integer,
  no_contract_all_count integer,
  no_contract_no_client_price integer,
  no_contract_no_supplier_price integer,
  no_contract_pending integer,
  no_contract_approved integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    (count(*))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'approved'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'approved'))::integer
  FROM public.sales_equipment_cards c
  -- 0267: every card (a supplier card is made at the entry, before its PO);
  -- 0259 read a supplier PO line or an Al-Azani card only.
  WHERE (
      p_search IS NULL
      OR c.equipment_code ILIKE '%' || p_search || '%'
      OR c.equipment_chassis_number ILIKE '%' || p_search || '%'
      OR c.supplier_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_internal_number ILIKE '%' || p_search || '%'
      OR c.contractor_equipment_code ILIKE '%' || p_search || '%'
      OR (p_plate_digits IS NOT NULL AND c.equipment_plate_digits ILIKE '%' || p_plate_digits || '%')
    )
    AND (
      p_owner_classes IS NULL
      OR c.equipment_ownership_status = ANY (p_owner_classes)
      OR (c.equipment_ownership_status IS NULL AND array_position(p_owner_classes, NULL) IS NOT NULL)
    )
    AND (
      p_lessor_ids IS NULL
      OR c.equipment_lessor_id = ANY (p_lessor_ids)
      OR (c.equipment_lessor_id IS NULL AND array_position(p_lessor_ids, NULL) IS NOT NULL)
    )
    AND (
      p_company_ids IS NULL
      OR c.company_id = ANY (p_company_ids)
      OR (c.company_id IS NULL AND array_position(p_company_ids, NULL) IS NOT NULL)
    )
    AND (
      p_project_ids IS NULL
      OR c.project_id = ANY (p_project_ids)
      OR (c.project_id IS NULL AND array_position(p_project_ids, NULL) IS NOT NULL)
    )
$$;

COMMENT ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) IS
  '0257 / 0259 / 0267: ONE row for the chips of «عقود التاجير» › «حسب المعدات» over EVERY card of sales_equipment_cards (0267: a supplier unit''s card is made at its entry, before its supplier PO; 0259 read the cards with a supplier PO line or of an Al-Azani unit — equipment_ownership_status alazani: since 0252 its card is made at the entry with no supplier line, and it is approved on its client price alone): all_count, no_client_price (draft, the supplier price set or an Al-Azani card, no effective client price), no_supplier_price (draft, no supplier price, not an Al-Azani card), pending (draft, the supplier price set or an Al-Azani card, an effective client price), approved (pricing_status approved), then the same five with has_client_po = false (no_contract_*, the toggle «بدون عقد تاجير»), under the page''s search (p_search: the sanitised term, ILIKE ''%term%'' on equipment_code, equipment_chassis_number, supplier_po_number, client_po_number, client_po_internal_number, contractor_equipment_code; p_plate_digits: the compact digits of a digits-only term on equipment_plate_digits) and its four «in» filters (NULL = none; a NULL element = the «no value» option, the column IS NULL). Each number equals the separate exact count of the screen under the same conditions (src/lib/rentalContracts.ts rentalUnitsConditions); 0259 added the Al-Azani cards (owner 2026-12-19). No SET clause on purpose (0247). SECURITY INVOKER: the view''s gate and RLS.';

REVOKE ALL ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) TO authenticated;

-- ===========================================================================
-- The closing guard
-- ===========================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'entry_exit_logs'
      AND t.tgname = 'entry_exit_logs_supplier_card'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION '0267: the trigger entry_exit_logs_supplier_card is missing';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'supplier_card_for_entry', 'supplier_card_on_site_entry',
        'add_supplier_po_equipment', 'remove_supplier_po_equipment',
        'delete_supplier_po'
      )
      AND (NOT p.prosecdef OR p.proconfig IS NULL)
  ) THEN
    RAISE EXCEPTION '0267: a card function is not SECURITY DEFINER with a fixed search_path';
  END IF;
  IF has_function_privilege('authenticated', 'public.supplier_card_for_entry(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.supplier_card_for_entry(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0267: supplier_card_for_entry must stay internal';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
