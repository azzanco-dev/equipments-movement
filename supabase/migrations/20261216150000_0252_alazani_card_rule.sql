-- ===========================================================================
-- 0252: Al-Azani units — ONE equipment card per company + project, the
-- visits it holds, and the split of a card
-- ===========================================================================
-- Owner decisions 2026-12-15 / 2026-12-16 (the approved plan, «موافق
-- بتوصياتك»):
--   «احنا نتكلم على معدات العزاني فقط, معدات الموردين بتمشي من مسؤول
--   المشتريات» — everything below is for AL-AZANI units only
--   (equipment.ownership_status = 'alazani'). A supplier unit keeps today's
--   flow: its card comes from purchasing's PO, one card per visit (0189).
--   For an Al-Azani unit: «كرت وفقط» — a site entry makes the card by
--   itself, no supplier PO; a return to the same company and project goes
--   on «نفس الكرت» unless the unit was away more than 60 days («خلها 60
--   يوم») or the company number differs (a blank, «-» or «لايوجد» is
--   unknown, never different; a blank card takes the new number); a manual
--   «فصل في كرت جديد» covers the exceptions, and «الشهر المشترك يبقى على
--   الكرت القديم». Deleting the existing Al-Azani POs is deferred («خلي
--   موضوع حذف الPO لبعدين»): they stay as they are.
--
-- A. equipment_card_visits (equipment_card_id → equipment_cards ON DELETE
--    CASCADE; entry_log_id → entry_exit_logs ON DELETE CASCADE, the PRIMARY
--    KEY, so a site entry belongs to ONE card; created_at; created_by). A
--    link table: no updated_at. RLS: read like equipment_cards
--    (purchasing.view or sales.view); no client write, only the SECURITY
--    DEFINER functions below. Index on equipment_card_id. Backfill: one row
--    for every card that has an entry_log_id (supplier cards included: a
--    supplier card holds one visit), with the card's created_at /
--    created_by. equipment_cards.entry_log_id stays the card's FIRST visit;
--    the trigger equipment_cards_first_visit (function
--    link_equipment_card_first_visit) keeps a row for it on every insert and
--    change of entry_log_id (a card of one visit follows its entry).
--    Helpers (internal): card_company_number(text) — «ترقيم الشركة»
--    normalised (upper(btrim()), blank → NULL; «-» (one or more dashes) and
--    «لايوجد» with or without hamza or spaces → NULL = unknown);
--    equipment_card_is_alazani(uuid); site_visits_months(uuid[]) — the Saudi
--    months of some site visits (each from the month of its entry to the
--    smaller of the month of its exit and the current month, distinct);
--    card_month_in_visits(card, month, without entry) — whether a visit the
--    card holds covers a month (no current-month cap).
-- B. alazani_card_for_entry(p_entry_id) RETURNS uuid (internal): on a site
--    ENTRY of an Al-Azani unit (else NULL), under the unit's advisory key
--    hashtextextended(equipment_id::text, 0): the card that already holds
--    the entry; else the card created from it (entry_log_id) with its link
--    row added; else the card of the PREVIOUS visit — the unit's latest
--    earlier site entry in the same company + project in (recorded_at, id)
--    order — when that visit has a card, is closed by a site exit before
--    this entry, the entry comes at most interval '60 days' after that exit
--    and the company numbers are compatible (either unknown, or equal; the
--    card's number is the one of its latest visit that has a known number);
--    the entry joins it (card event visit_joined {entry_log_id}); else a NEW
--    card (unit, company, project, entry_log_id = the entry, created_by =
--    auth.uid() else the entry's supervisor, the defaults of the table) with
--    its link row. equipment_card_events_type_check gains visit_joined and
--    card_split.
-- C. When the rule runs and what follows a visit:
--    C1. AFTER INSERT trigger entry_exit_logs_alazani_card (a site ENTRY):
--        the movement form, «اضافة زيارة كاملة» (0197) and the Excel import
--        all insert rows. AFTER UPDATE trigger entry_exit_logs_alazani_card_moved
--        (a site entry's time, unit, company, project, type or context
--        changed): the card's
--        entry_log_id stays its earliest visit, and an Al-Azani site entry
--        with no card gets one. A failure of the rule NEVER fails the
--        movement: it is caught and logged as a WARNING (choice 3 below).
--    C2. guard_movement_with_po (latest 0238): the "cards of a movement" are
--        now the cards created from it (entry_log_id) OR holding it as a visit
--        (equipment_card_visits). Unchanged for a card of one visit (every
--        supplier card): the 0193 lock of a card on a PO, the 'card months'
--        refusal, the card deleted with its visit, a card on no PO following
--        its movement, the 0238 marker of the day rule. NEW for a card that
--        holds OTHER visits: a change of the unit, company or project (or the
--        row ceasing to be a site entry) is refused with card_has_other_visits
--        (55000, DETAIL = the unit code: split first); a time change passes;
--        a DELETE of the visit is refused while the card sits on a PO (the
--        0193 lock, kept), or while a month record of the card lies in a
--        month that only this visit covers ('card months'); otherwise the
--        visit's link goes, the card stays, and when it was the card's
--        entry_log_id that moves to the earliest visit left.
--        admin_update_movement (0238) is NOT re-created: its cascade finds
--        the card of a single-visit entry by entry_log_id as before (the card
--        follows), and for a card of several visits the guard refuses inside
--        the same transaction, so the cascade is rolled back.
--    C3. The removal rule of 0189 never deletes an Al-Azani card (the card
--        is its visits' own): remove_supplier_po_equipment (latest 0189) and
--        delete_supplier_po (latest 0193), each verbatim plus that condition.
--        remove_client_po_equipment (0223) already keeps every card.
--    C4. add_client_po_equipment (latest 0189, the hidden «PO العملاء» path
--        of create_client_po's p_equipment): the visit's card is also found
--        through equipment_card_visits, and an Al-Azani visit without one
--        takes the card of the rule (choice 5) instead of a second card.
-- D. Backfill (equipment_cards_updated_at DISABLED around it, the 0223 way,
--    so no «اخر تعديل» moves; the inserted cards and link rows are new):
--    D1. every Al-Azani site entry (with a company and a project) that holds
--        no card runs the rule in (recorded_at, id) order (production had 34,
--        26 still inside; some join the previous visit's card). NOTICE with
--        the counts.
--    D2. the empty duplicates are merged (owner: only those whose LATER card
--        is empty): among the cards that existed BEFORE D1 (choice 6), an
--        Al-Azani unit + company + project with more than one card, a card
--        that is not the earliest and has no supplier line, no client line,
--        no month, no hold, no pending note, no sales or supplier invoice
--        line, draft pricing and a legacy client price that is none or the
--        kept card's own price and unit (choice 7) moves its
--        visit links to the card of the visit just before its first visit,
--        its card events too (equipment_card_events is ON DELETE CASCADE:
--        the history is KEPT on the kept card, with one visit_joined {via:
--        merge_0252, from_card_id} per moved visit), then it is deleted.
--        Expected on production: A067, A265, A294, A340, A366 (NOTICE lists
--        the codes). Every other card stays exactly as it is.
-- E. Purchasing does not see Al-Azani units:
--    E1. purchasing_site_visits (latest 0227): the Al-Azani visits are left
--        out, and a visit's supplier PO is read through the card that HOLDS
--        that visit only — the earlier-card fallback of 0194 / 0227 is gone
--        (problem 4: two visits showed one PO). Every other column verbatim.
--        purchasing_site_units (0227, the inquiry's PO card) is not touched.
--    E2. add_supplier_po_equipment and create_supplier_po (latest 0237)
--        refuse an Al-Azani unit, and a party owner_class = 'alazani', with
--        alazani_card_only (55000). Existing Al-Azani POs stay: no deletion,
--        no change of their lines.
-- F. The price unit of an Al-Azani card comes from its rental contract
--    (monthly / daily …), there is no supplier line to set it:
--    F1. guard_client_line_rate_unit (0223): for an Al-Azani card a line of
--        an OPEN contract SETS equipment_cards.rate_unit instead of being
--        refused; any other card: unchanged (card_price_unit_from_supplier).
--    F2. link_cards_to_client_po (0223): an item may carry "rate_unit"
--        (string|null, optional; month|week|day|hour else invalid_rate_unit):
--        an Al-Azani card takes it, another card refuses a unit other than
--        its own (card_price_unit_from_supplier); without it the card's unit
--        as before. create_client_po (0235) passes p_cards to it unchanged,
--        so it is not re-created.
--    F3. update_client_po_equipment (0223): an Al-Azani card accepts any
--        valid unit (written to the line and, by F1, to the card); a unit
--        change on an approved card is locked like a price change
--        (card_pricing_approved_locked).
--    F4. set_equipment_card_client_price (0223): on an open contract line an
--        Al-Azani card accepts any valid p_rate_unit (written to the line,
--        and by F1 to the card); the legacy path (no open contract line) is
--        unchanged — it never raised the token.
--    Supplier cards: unchanged.
-- G. Pricing approval without a supplier line: approve_equipment_card_pricing
--    (0223) approves an Al-Azani card on its effective client price alone —
--    no supplier line, price or unit check, no supplier PO auto-approval; the
--    event's supplier side is NULL (supplier_po_approved false).
--    return_equipment_card_pricing (0223) never returns a supplier PO for an
--    Al-Azani card (the approval never approved one).
-- H. The months of a card are the months of the visits it holds. For a card
--    of ONE visit (every supplier card, and most Al-Azani cards) every
--    reader returns exactly what it returned before (the visit IS the
--    card's entry_log_id); a card of several visits (visits_count > 1):
--    H1. sales_equipment_cards (latest 0237): entry_at stays the entry of
--        entry_log_id, which the triggers keep at the card's FIRST visit;
--        exit_at = the exit of its LATEST visit (NULL while that one is
--        open); visits_count appended at the END (the visits the card holds,
--        1 for a supplier card). contractor_equipment_code stays the first
--        visit's (choice 11).
--    H2. sales_card_months and sales_card_month_slots (latest 0244): the
--        slots are the DISTINCT union of each visit's months, from
--        month(entry) to LEAST(month(exit or now), current month); for an
--        Al-Azani card presence_days counts only the visits it holds, not
--        every visit of the unit in the company + project. Columns verbatim.
--    H3. sales_hours_rows (latest 0235, search_path reset by 0247): a card of
--        several visits touches a month when one of its visits does. It
--        stays SECURITY INVOKER with NO SET search_path (0247), so it is
--        still folded into sales_hours_hub / sales_hours_attention.
--    H4. foreman_hours_slots (latest 0251, SECURITY DEFINER, keeps its own
--        search_path): the same months and exit_at. It copies 0251, which was
--        not applied when this was written: should 0251 change before it is
--        applied, this copy must follow.
--    H5. card_visit_months (0225), the month-in-visit check of
--        record_equipment_card_month (0235), hold_card_month (0225),
--        set_card_month_note (0232) and foreman_record_card_months (0251):
--        for a card of several visits the range from its first visit's
--        month to its latest visit's exit month (NULL while open); the months
--        BETWEEN two visits are refused by the new trigger
--        guard_card_month_in_visits (BEFORE INSERT / UPDATE OF
--        equipment_card_id, month on equipment_card_months,
--        equipment_card_month_holds and equipment_card_month_notes:
--        month_outside_card, 55000, DETAIL = the unit code), which does
--        nothing for a card of one visit.
--    Unaffected (they read the two month views, or exclude owned units):
--    supplier_dues_unit_months / _units / _counts / _stats (0245, 0246),
--    supplier_dues_summary (0249), supplier_invoice_waiting_units (0244),
--    the sales invoice functions (0236), sales_hours_hub and
--    sales_hours_attention (they call sales_hours_rows), the foreman's
--    units / counts / options (they call foreman_hours_slots).
-- I. split_equipment_card(p_card_id, p_entry_log_id) RETURNS uuid
--    («فصل في كرت جديد», sales.manage): an Al-Azani card only
--    (card_split_not_alazani); the entry must be a visit of this card
--    (card_split_visit_not_on_card) and not its first (card_split_first_visit).
--    Locks the card row, then the unit's advisory key. The visit and every
--    later one (recorded_at, id) move to a NEW card (same unit, company,
--    project; entry_log_id = the moved first entry; draft pricing, no client
--    or supplier line, rate_unit at its default). A month moves when it is a
--    month of a moved visit and of no remaining visit, with its month
--    record, hold and pending note; refused (card_split_month_invoiced,
--    DETAIL = the months YYYY-MM) when a month that would move is invoiced
--    or sits on a sales or supplier invoice line. Events card_split on both
--    cards: {new_card_id, entry_log_id, months} on the old one,
--    {from_card_id, entry_log_id, months} on the new one. Returns the new
--    card's id.
-- J. Every new function: SECURITY DEFINER, SET search_path = public,
--    pg_temp, REVOKE ALL FROM PUBLIC, anon (and authenticated when internal),
--    GRANT EXECUTE TO authenticated only for split_equipment_card, a COMMENT.
--    Every re-created function keeps its security, search_path and grants.
--    The views keep every column (name, type, place); the closing guard
--    checks it.
--
-- New stable tokens: alazani_card_only, card_has_other_visits,
-- card_split_not_alazani, card_split_first_visit,
-- card_split_visit_not_on_card, card_split_month_invoiced (55000). Reused:
-- invalid_card (22023), month_outside_card (55000), movement_on_po (55000),
-- card_price_unit_from_supplier, card_pricing_approved_locked,
-- invalid_rate_unit, sales_manage_required (assert_sales_manage).
--
-- Choices where the plan left room (the safest reading, written here):
--   1. The link's key: entry_log_id is the PRIMARY KEY (unique, one card per
--      site entry). Both FKs cascade: a deleted entry or card takes its link.
--   2. «-» counts as unknown also when doubled («--»); «لايوجد» also with
--      alif-hamza or a space («لا يوجد»). No other word is read as unknown.
--   3. The rule runs inside the movement's transaction but its failure is
--      caught (RAISE WARNING) so a movement never fails because of a card.
--   4. Presence days (H2) count only the visits an AL-AZANI card holds; a
--      supplier card keeps the 0185 rule (every visit of the unit in the
--      company + project), so no supplier figure moves.
--   5. add_client_po_equipment is re-created (C4) so the hidden client path
--      cannot make a second card for an Al-Azani visit.
--   6. D2 merges only cards that existed before this migration: a card D1
--      creates is new BECAUSE of the 60-day / company-number rule.
--   7. D2 merges a card with a legacy client price (equipment_cards.client_price)
--      only when the kept card carries the SAME price and unit, so nothing is
--      lost (the rehearsal of 2026-12-16 found the five expected cards each
--      carrying their earlier card's price: A067 18,000, A265 20,000, A294
--      23,000, A340 11,000, A366 18,000 per month). A card whose price or
--      unit differs stays as it is, with a NOTICE.
--   8. A delete of a visit of a card of several visits keeps the 0193 lock
--      for a card on a PO (split it off first), and is refused only when a
--      month record would fall outside the remaining visits.
--   9. A time change of a visit of a card of several visits passes (only the
--      unit, company and project are named in the plan); the card's
--      entry_log_id then follows the earliest visit.
--  10. The removal rule keeps a card when its unit is Al-Azani, whatever
--      made the card.
--  11. «ترقيم الشركة» shown for a card (sales_equipment_cards,
--      foreman_hours_slots) stays the first visit's; the number of each
--      visit is on its movement (the «الزيارات» table reads it there).
--  12. The new triggers on the month tables refuse only the months BETWEEN
--      two visits of a card of several visits; the writers keep their own
--      check of the range (card_visit_months), which now runs to the latest
--      visit's exit for such a card.
--  13. split_equipment_card also refuses through the 0239 guards of
--      equipment_card_months (card_month_supplier_invoiced,
--      card_month_transfer_target / _source) when a month that would move
--      carries a supplier figure transfer.
--
-- Rollout: apply BEFORE the screens that send "rate_unit" for an Al-Azani
-- card or call split_equipment_card. The live screens keep working: no
-- signature changes, the views only gain visits_count at the end, and a
-- card of one visit reads as before. From the apply on, an Al-Azani site
-- entry gets its card at once and purchasing no longer lists Al-Azani visits
-- nor accepts Al-Azani units on a PO.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*) FROM public.equipment_cards WHERE entry_log_id IS NOT NULL;
--   SELECT count(*) FROM public.equipment_card_visits;               -- same + D1
--   SELECT count(*) FROM public.entry_exit_logs l
--   JOIN public.equipment e ON e.id = l.equipment_id
--   WHERE e.ownership_status = 'alazani' AND l.movement_type = 'entry'
--     AND l.movement_context = 'site'
--     AND NOT EXISTS (SELECT 1 FROM public.equipment_card_visits v
--                     WHERE v.entry_log_id = l.id);                 -- 0 after
--   SELECT max(updated_at) FROM public.equipment_cards;              -- unchanged
--   SELECT count(*) FROM public.sales_card_month_slots
--   WHERE equipment_ownership_status IS DISTINCT FROM 'alazani';     -- unchanged
-- ===========================================================================

-- The column lists of the views before they are replaced, for the guard.
CREATE TEMP TABLE m0252_view_cols AS
SELECT c.table_name::text AS table_name, c.ordinal_position, c.column_name::text AS column_name,
       c.data_type::text AS data_type
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name IN (
    'sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots',
    'purchasing_site_visits'
  );

-- The cards that exist before this migration (D2 merges only those).
CREATE TEMP TABLE m0252_cards_before AS
SELECT c.id FROM public.equipment_cards c;

-- ===========================================================================
-- A. The visits of a card
-- ===========================================================================
CREATE TABLE public.equipment_card_visits (
  -- The site ENTRY of the visit: one card per entry.
  entry_log_id uuid NOT NULL REFERENCES public.entry_exit_logs(id) ON DELETE CASCADE,
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT equipment_card_visits_pkey PRIMARY KEY (entry_log_id)
);

CREATE INDEX equipment_card_visits_card_idx
  ON public.equipment_card_visits (equipment_card_id);

COMMENT ON TABLE public.equipment_card_visits IS
  '0252 (owner 2026-12-16, «موافق بتوصياتك»): the site visits an equipment card holds — one row per site ENTRY (entry_log_id, the primary key: an entry belongs to ONE card). A supplier card holds one visit (its entry_log_id, the 0189 rule); an Al-Azani card holds every return of the unit to the same company + project within 60 days with a compatible company number (alazani_card_for_entry), until split_equipment_card moves a visit and the later ones to a new card. equipment_cards.entry_log_id stays the card''s FIRST visit. A link table (no updated_at). Read by purchasing.view or sales.view, as equipment_cards; written only by the 0252 functions and triggers (SECURITY DEFINER); a deleted entry or card takes its rows with it.';
COMMENT ON COLUMN public.equipment_card_visits.entry_log_id IS
  '0252: the site entry of the visit (entry_exit_logs); unique.';
COMMENT ON COLUMN public.equipment_card_visits.equipment_card_id IS
  '0252: the card that holds the visit.';
COMMENT ON COLUMN public.equipment_card_visits.created_by IS
  '0252: who made the link (the user whose entry, edit or split made it; for the backfill the card''s creator).';

ALTER TABLE public.equipment_card_visits ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_equipment_card_visits ON public.equipment_card_visits
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('purchasing.view')) OR (SELECT public.has_permission('sales.view')));

REVOKE ALL ON public.equipment_card_visits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.equipment_card_visits TO authenticated;

-- A1. Backfill: every card's own visit (supplier cards included). The
-- earliest card wins should two cards ever name one entry (production had
-- none on 2026-12-15); the cards are not updated.
INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_at, created_by)
SELECT DISTINCT ON (c.entry_log_id)
  c.entry_log_id, c.id, c.created_at, c.created_by
FROM public.equipment_cards c
WHERE c.entry_log_id IS NOT NULL
ORDER BY c.entry_log_id, c.created_at, c.id
ON CONFLICT (entry_log_id) DO NOTHING;

DO $$
DECLARE
  v_left integer;
BEGIN
  SELECT count(*) INTO v_left
  FROM public.equipment_cards c
  WHERE c.entry_log_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.equipment_card_visits v
      WHERE v.equipment_card_id = c.id AND v.entry_log_id = c.entry_log_id
    );
  IF v_left > 0 THEN
    RAISE NOTICE '0252: % card(s) share their entry with an earlier card and hold no visit row', v_left;
  END IF;
END;
$$;

-- A2. The card's first visit always has its row.
CREATE FUNCTION public.link_equipment_card_first_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- A card of ONE visit follows its entry: the old row goes.
  IF TG_OP = 'UPDATE'
     AND OLD.entry_log_id IS NOT NULL
     AND OLD.entry_log_id IS DISTINCT FROM NEW.entry_log_id
     AND NOT EXISTS (
       SELECT 1
       FROM public.equipment_card_visits v
       WHERE v.equipment_card_id = NEW.id
         AND v.entry_log_id <> OLD.entry_log_id
     ) THEN
    DELETE FROM public.equipment_card_visits v
    WHERE v.equipment_card_id = NEW.id
      AND v.entry_log_id = OLD.entry_log_id;
  END IF;

  -- The first visit's row; an entry another card already holds stays there
  -- (split_equipment_card moves the rows itself).
  IF NEW.entry_log_id IS NOT NULL THEN
    INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_by)
    VALUES (
      NEW.entry_log_id,
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NEW.created_by
           ELSE (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()) END
    )
    ON CONFLICT (entry_log_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.link_equipment_card_first_visit() IS
  '0252: AFTER INSERT / UPDATE OF entry_log_id trigger function of equipment_cards — the card''s entry_log_id (its first visit) always has its equipment_card_visits row (an entry another card already holds is left there); on a change, a card that holds only its old first visit lets that row go (a card of one visit follows its entry). Not callable by clients.';

REVOKE ALL ON FUNCTION public.link_equipment_card_first_visit() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_cards_first_visit
  AFTER INSERT OR UPDATE OF entry_log_id ON public.equipment_cards
  FOR EACH ROW EXECUTE FUNCTION public.link_equipment_card_first_visit();

-- A3. Helpers (internal).
CREATE FUNCTION public.card_company_number(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN n.code IS NULL THEN NULL
    WHEN n.code ~ '^-+$' THEN NULL
    WHEN replace(translate(n.code, 'أإآ', 'ااا'), ' ', '') = 'لايوجد' THEN NULL
    ELSE n.code
  END
  FROM (SELECT NULLIF(upper(btrim(p_code)), '') AS code) n
$$;

COMMENT ON FUNCTION public.card_company_number(text) IS
  '0252: «ترقيم الشركة» (contractor_equipment_code) as the Al-Azani card rule compares it: upper(btrim()), blank → NULL; «-» (one or more dashes) and «لايوجد» (also with alif-hamza or a space) → NULL = unknown, never different. Internal.';

REVOKE ALL ON FUNCTION public.card_company_number(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.equipment_card_is_alazani(p_card_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.equipment_cards c
    JOIN public.equipment e ON e.id = c.equipment_id
    WHERE c.id = p_card_id
      AND e.ownership_status = 'alazani'
  )
$$;

COMMENT ON FUNCTION public.equipment_card_is_alazani(uuid) IS
  '0252: whether the card''s unit is an Al-Azani unit (equipment.ownership_status = alazani) — the cards of the 0252 rules (one card per company + project, the unit from the rental contract, approval without a supplier line, the split). Internal.';

REVOKE ALL ON FUNCTION public.equipment_card_is_alazani(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.site_visits_months(p_entry_ids uuid[])
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT s::date
  FROM public.entry_exit_logs le
  LEFT JOIN LATERAL (
    SELECT n.movement_type, n.recorded_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = le.equipment_id
      AND n.movement_context = le.movement_context
      AND (n.recorded_at, n.id) > (le.recorded_at, le.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) lx ON true
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', le.recorded_at AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s
  WHERE le.id = ANY (p_entry_ids)
$$;

COMMENT ON FUNCTION public.site_visits_months(uuid[]) IS
  '0252: the distinct Saudi months of the given site visits (entry ids) — each from the month of its entry to the smaller of the month of the exit that closes it (the next movement of its context in (recorded_at, id) order) and the current month, the 0189 rule of the month views. Used by split_equipment_card. Internal.';

REVOKE ALL ON FUNCTION public.site_visits_months(uuid[]) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.card_month_in_visits(
  p_card_id uuid,
  p_month date,
  p_without_entry_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.equipment_card_visits cv
    JOIN public.entry_exit_logs le ON le.id = cv.entry_log_id
    LEFT JOIN LATERAL (
      SELECT n.movement_type, n.recorded_at
      FROM public.entry_exit_logs n
      WHERE n.equipment_id = le.equipment_id
        AND n.movement_context = le.movement_context
        AND (n.recorded_at, n.id) > (le.recorded_at, le.id)
      ORDER BY n.recorded_at, n.id
      LIMIT 1
    ) lx ON true
    WHERE cv.equipment_card_id = p_card_id
      AND cv.entry_log_id IS DISTINCT FROM p_without_entry_id
      AND date_trunc('month', le.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
        <= date_trunc('month', p_month::timestamp)::date
      AND (
        lx.movement_type IS DISTINCT FROM 'exit'
        OR date_trunc('month', lx.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
          >= date_trunc('month', p_month::timestamp)::date
      )
  )
$$;

COMMENT ON FUNCTION public.card_month_in_visits(uuid, date, uuid) IS
  '0252: whether a visit the card holds (equipment_card_visits; p_without_entry_id left out) covers the Saudi month: from the month of its entry to the month of its exit, open while inside (no current-month cap: the writers refuse a future month with their own token). Used by guard_card_month_in_visits and guard_movement_with_po. Internal.';

REVOKE ALL ON FUNCTION public.card_month_in_visits(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. The rule
-- ===========================================================================
ALTER TABLE public.equipment_card_events
  DROP CONSTRAINT equipment_card_events_type_check;
ALTER TABLE public.equipment_card_events
  ADD CONSTRAINT equipment_card_events_type_check CHECK (
    event_type IN (
      'month_recorded', 'month_updated', 'month_deleted',
      'client_price_changed', 'pricing_approved', 'pricing_returned',
      'card_ended', 'card_reopened',
      'month_submitted', 'month_approved', 'month_returned',
      'month_held', 'month_released', 'standard_hours_changed',
      'month_invoiced', 'month_uninvoiced',
      'month_supplier_invoiced', 'month_supplier_uninvoiced',
      'month_supplier_figures_set', 'month_supplier_figures_cleared',
      'month_supplier_hours_received', 'month_supplier_hours_withdrawn',
      'month_supplier_delivered', 'month_supplier_undelivered',
      'month_supplier_price_set', 'month_supplier_price_changed', 'month_supplier_price_cleared',
      'visit_joined', 'card_split'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236 / 0239 / 0242 / 0244 / 0252: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}), since 0236 the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) and, since 0239, the supplier invoice (month_supplier_invoiced {month, month_id, invoice_id, invoice_number, lessor_id, owner_class, amount and, since 0244, month_price}, month_supplier_uninvoiced {month, month_id, invoice_id, invoice_number, amount, via: removed | invoice_deleted}) and «ساعات المورد» (month_supplier_figures_set {month, month_id, hours, days, additional_hours, additional_days, reason, target_month_id, target_equipment_code, the four deducted_, their old_ values, old_reason, old_target_month_id, old_note, the client_ figures, note}, month_supplier_figures_cleared {month, month_id, the old_ figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client_ figures, note}; on the unit that receives a «تعويض معدة اخرى»: month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, hours, days, additional_hours, additional_days, their old_ values, note} and month_supplier_hours_withdrawn {month, month_id, from_month_id, from_equipment_code, the four, via: changed | cleared | source_deleted}), since 0242 «تم التسليم» (month_supplier_delivered {month, month_id, lessor_id, owner_class}, month_supplier_undelivered {month, month_id, delivered_at, delivered_by}) and, since 0244, «سعر الشهر» (month_supplier_price_set / month_supplier_price_changed {month, month_id, price, old_price, po_price, rate_unit, reason, old_reason, note, old_note, supplier_line_id, supplier_po_id, supplier_po_number}, month_supplier_price_cleared {month, month_id, old_price, old_rate_unit, old_reason, old_note, po_price, rate_unit, supplier_line_id, note}) and, since 0252, the visits of a card (visit_joined {entry_log_id; via merge_0252, from_card_id when the 0252 backfill merged an empty duplicate card — that card''s own events were moved to the kept card then}, card_split {new_card_id, entry_log_id, months} on the old card and {from_card_id, entry_log_id, months} on the new one) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

CREATE FUNCTION public.alazani_card_for_entry(p_entry_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry public.entry_exit_logs%ROWTYPE;
  v_card_id uuid;
  v_prev public.entry_exit_logs%ROWTYPE;
  v_prev_card_id uuid;
  v_exit_id uuid;
  v_exit_type text;
  v_exit_at timestamptz;
  v_card_number text;
  v_new_number text;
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
  IF NOT EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.id = v_entry.equipment_id
      AND e.ownership_status = 'alazani'
  ) THEN
    RETURN NULL;
  END IF;

  -- The chain's key of the unit (re-entrant: the movement functions hold it).
  PERFORM pg_advisory_xact_lock(hashtextextended(v_entry.equipment_id::text, 0));

  -- The card that already holds the visit.
  SELECT v.equipment_card_id INTO v_card_id
  FROM public.equipment_card_visits v
  WHERE v.entry_log_id = v_entry.id;
  IF FOUND THEN
    RETURN v_card_id;
  END IF;

  -- A card made from this very entry (a PO card of the past) without its row.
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

  -- The previous visit: the unit's latest earlier site entry in the same
  -- company and project, in the chain's (recorded_at, id) order.
  SELECT l.* INTO v_prev
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = v_entry.equipment_id
    AND l.movement_type = 'entry'
    AND l.movement_context = 'site'
    AND l.company_id = v_entry.company_id
    AND l.project_id = v_entry.project_id
    AND (l.recorded_at, l.id) < (v_entry.recorded_at, v_entry.id)
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1;

  IF FOUND THEN
    SELECT v.equipment_card_id INTO v_prev_card_id
    FROM public.equipment_card_visits v
    JOIN public.equipment_cards c ON c.id = v.equipment_card_id
    WHERE v.entry_log_id = v_prev.id
      AND c.equipment_id = v_entry.equipment_id
      AND c.company_id = v_entry.company_id
      AND c.project_id = v_entry.project_id;

    IF v_prev_card_id IS NOT NULL THEN
      -- That visit is closed by a site exit before this entry.
      SELECT n.id, n.movement_type, n.recorded_at
      INTO v_exit_id, v_exit_type, v_exit_at
      FROM public.entry_exit_logs n
      WHERE n.equipment_id = v_prev.equipment_id
        AND n.movement_context = 'site'
        AND (n.recorded_at, n.id) > (v_prev.recorded_at, v_prev.id)
      ORDER BY n.recorded_at, n.id
      LIMIT 1;

      IF v_exit_type = 'exit'
         AND (v_exit_at, v_exit_id) < (v_entry.recorded_at, v_entry.id)
         -- «خلها 60 يوم»: away at most 60 days.
         AND v_entry.recorded_at - v_exit_at <= interval '60 days' THEN
        -- The company numbers: unknown on either side, or equal. The card's
        -- is the number of its latest visit that has a known one.
        v_new_number := public.card_company_number(v_entry.contractor_equipment_code);
        SELECT public.card_company_number(l.contractor_equipment_code) INTO v_card_number
        FROM public.equipment_card_visits v
        JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
        WHERE v.equipment_card_id = v_prev_card_id
          AND public.card_company_number(l.contractor_equipment_code) IS NOT NULL
        ORDER BY l.recorded_at DESC, l.id DESC
        LIMIT 1;

        IF v_new_number IS NULL OR v_card_number IS NULL OR v_new_number = v_card_number THEN
          INSERT INTO public.equipment_card_visits (entry_log_id, equipment_card_id, created_by)
          VALUES (
            v_entry.id,
            v_prev_card_id,
            COALESCE(
              (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()),
              (SELECT p.id FROM public.profiles p WHERE p.id = v_entry.supervisor_id)
            )
          );
          PERFORM public.record_equipment_card_event(
            v_prev_card_id,
            'visit_joined',
            jsonb_build_object('entry_log_id', v_entry.id)
          );
          RETURN v_prev_card_id;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Otherwise a new card for this visit (its row comes from the trigger
  -- equipment_cards_first_visit).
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

COMMENT ON FUNCTION public.alazani_card_for_entry(uuid) IS
  '0252 (owner 2026-12-16, «احنا نتكلم على معدات العزاني فقط»; «نفس الكرت»; «خلها 60 يوم»): the card of a site ENTRY of an AL-AZANI unit (else NULL; also NULL for an entry without company or project). Under the unit''s advisory key: the card that already holds the entry (equipment_card_visits); else the card made from it (entry_log_id) with its row added; else the card of the PREVIOUS visit (the unit''s latest earlier site entry in the same company + project, (recorded_at, id) order) when that visit has a card, is closed by a site exit before this entry, the entry is at most 60 days after that exit and the company numbers are compatible (card_company_number: unknown on either side, or equal; the card''s is the one of its latest visit with a known number) — the entry joins it (card event visit_joined {entry_log_id}); else a NEW card (unit, company, project, entry_log_id = the entry, created_by = auth.uid() else the entry''s supervisor). Called by the movement triggers, add_client_po_equipment and the backfill. Internal.';

REVOKE ALL ON FUNCTION public.alazani_card_for_entry(uuid) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. When the rule runs, and what follows a visit
-- ===========================================================================
-- C1. The movement triggers.
CREATE FUNCTION public.alazani_card_on_site_entry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
BEGIN
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      -- The card's entry_log_id stays its earliest visit.
      FOR v_card_id IN
        SELECT v.equipment_card_id
        FROM public.equipment_card_visits v
        WHERE v.entry_log_id = NEW.id
      LOOP
        UPDATE public.equipment_cards c
        SET entry_log_id = f.first_id
        FROM (
          SELECT l.id AS first_id
          FROM public.equipment_card_visits v2
          JOIN public.entry_exit_logs l ON l.id = v2.entry_log_id
          WHERE v2.equipment_card_id = v_card_id
          ORDER BY l.recorded_at, l.id
          LIMIT 1
        ) f
        WHERE c.id = v_card_id
          AND c.entry_log_id IS DISTINCT FROM f.first_id;
      END LOOP;
    END IF;

    PERFORM public.alazani_card_for_entry(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    -- A card never fails a movement (choice 3 of the header).
    RAISE WARNING '0252: the card of entry % was not made: % (%)', NEW.id, SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.alazani_card_on_site_entry() IS
  '0252: AFTER INSERT and AFTER UPDATE (time, unit, company, project) trigger function of a SITE ENTRY in entry_exit_logs — runs alazani_card_for_entry (an Al-Azani unit''s entry gets its card: the same card on a return within 60 days with a compatible company number, else a new one) and, on an update, keeps every card''s entry_log_id at its earliest visit. Any failure is caught and logged as a WARNING: a card never fails a movement. Not callable by clients.';

REVOKE ALL ON FUNCTION public.alazani_card_on_site_entry() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER entry_exit_logs_alazani_card
  AFTER INSERT ON public.entry_exit_logs
  FOR EACH ROW
  WHEN (NEW.movement_type = 'entry' AND NEW.movement_context = 'site')
  EXECUTE FUNCTION public.alazani_card_on_site_entry();

CREATE TRIGGER entry_exit_logs_alazani_card_moved
  AFTER UPDATE OF recorded_at, equipment_id, company_id, project_id, movement_type, movement_context
  ON public.entry_exit_logs
  FOR EACH ROW
  WHEN (
    NEW.movement_type = 'entry'
    AND NEW.movement_context = 'site'
    AND (
      NEW.recorded_at IS DISTINCT FROM OLD.recorded_at
      OR NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
      OR NEW.company_id IS DISTINCT FROM OLD.company_id
      OR NEW.project_id IS DISTINCT FROM OLD.project_id
      OR NEW.movement_type IS DISTINCT FROM OLD.movement_type
      OR NEW.movement_context IS DISTINCT FROM OLD.movement_context
    )
  )
  EXECUTE FUNCTION public.alazani_card_on_site_entry();

-- C2. guard_movement_with_po: latest 0238, the cards of a movement read
-- through equipment_card_visits too, and a card of several visits.
CREATE OR REPLACE FUNCTION public.guard_movement_with_po()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old_day date;
  v_new_day date;
  v_site_entry boolean;
  v_numbers text;
  v_inconsistent boolean;
  v_code text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old_day := (OLD.recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    v_new_day := (NEW.recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    -- The cheap exit: no locked fact changes.
    IF NEW.equipment_id IS NOT DISTINCT FROM OLD.equipment_id
       AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id
       AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
       AND NEW.movement_type IS NOT DISTINCT FROM OLD.movement_type
       AND NEW.movement_context IS NOT DISTINCT FROM OLD.movement_context
       AND v_new_day IS NOT DISTINCT FROM v_old_day THEN
      RETURN NEW;
    END IF;
  END IF;

  -- No card from this movement: nothing to guard (every exit, every
  -- workshop row, most entries). 0252: the cards of a movement are the
  -- cards created from it (entry_log_id) and the cards that HOLD it as a
  -- visit (equipment_card_visits).
  IF NOT EXISTS (
    SELECT 1 FROM public.equipment_cards c WHERE c.entry_log_id = OLD.id
  ) AND NOT EXISTS (
    SELECT 1 FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id
  ) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  -- The sequence trigger's key of the unit(s), in uuid order (re-entrant:
  -- the admin functions already hold it), then the cards themselves.
  IF TG_OP = 'UPDATE' AND NEW.equipment_id IS DISTINCT FROM OLD.equipment_id THEN
    IF NEW.equipment_id < OLD.equipment_id THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.equipment_id::text, 0));
      PERFORM pg_advisory_xact_lock(hashtextextended(OLD.equipment_id::text, 0));
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended(OLD.equipment_id::text, 0));
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.equipment_id::text, 0));
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(OLD.equipment_id::text, 0));
  END IF;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.entry_log_id = OLD.id
     OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id)
  ORDER BY c.id
  FOR UPDATE;

  -- 0252: a card that holds OTHER visits (an Al-Azani card of several
  -- visits) keeps its unit, company and project: the visit is split off
  -- first («فصل في كرت جديد»). A time change passes.
  IF TG_OP = 'UPDATE'
     AND (
       NOT (NEW.movement_type = 'entry'
            AND NEW.movement_context = 'site'
            AND NEW.company_id IS NOT NULL
            AND NEW.project_id IS NOT NULL)
       OR NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
     )
     AND EXISTS (
       SELECT 1
       FROM public.equipment_cards c
       WHERE (c.entry_log_id = OLD.id
              OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
         AND EXISTS (
           SELECT 1 FROM public.equipment_card_visits cv2
           WHERE cv2.equipment_card_id = c.id
             AND cv2.entry_log_id <> OLD.id
         )
     ) THEN
    SELECT e.code INTO v_code
    FROM public.equipment e
    WHERE e.id = OLD.equipment_id;
    RAISE EXCEPTION 'card_has_other_visits'
      USING ERRCODE = '55000',
            DETAIL = COALESCE(v_code, ''),
            HINT = 'The card of this visit holds other visits; split the visit into a new card first.';
  END IF;

  -- The PO numbers of the movement's cards: supplier first, then client.
  SELECT NULLIF(concat_ws(', ',
    (SELECT string_agg(DISTINCT sp.po_number, ', ' ORDER BY sp.po_number)
     FROM public.equipment_cards c
     JOIN public.supplier_po_equipment sl ON sl.equipment_card_id = c.id
     JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
     WHERE c.entry_log_id = OLD.id
        OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id)),
    (SELECT string_agg(DISTINCT cp.po_number, ', ' ORDER BY cp.po_number)
     FROM public.equipment_cards c
     JOIN public.client_po_equipment cl ON cl.equipment_card_id = c.id
     JOIN public.client_pos cp ON cp.id = cl.client_po_id
     WHERE c.entry_log_id = OLD.id
        OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
  ), '')
  INTO v_numbers;

  IF TG_OP = 'DELETE' THEN
    IF v_numbers IS NOT NULL THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = v_numbers,
              HINT = 'The unit of this movement sits on a purchase order; remove it from the PO first.';
    END IF;
    -- A card of this visit alone: any month record refuses. 0252: a card
    -- that holds other visits refuses only for a month no other visit
    -- covers.
    IF EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      JOIN public.equipment_card_months m ON m.equipment_card_id = c.id
      WHERE (c.entry_log_id = OLD.id
             OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
        AND (
          NOT EXISTS (
            SELECT 1 FROM public.equipment_card_visits cv2
            WHERE cv2.equipment_card_id = c.id
              AND cv2.entry_log_id <> OLD.id
          )
          OR NOT public.card_month_in_visits(c.id, m.month, OLD.id)
        )
    ) THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = 'card months',
              HINT = 'The card of this movement has recorded months; delete them first.';
    END IF;
    -- Cards of this visit alone, on no PO and without months: they go with
    -- their visit (their equipment_card_events and visit rows cascade).
    DELETE FROM public.equipment_cards c
    WHERE (c.entry_log_id = OLD.id
           OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
      AND NOT EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv2
        WHERE cv2.equipment_card_id = c.id
          AND cv2.entry_log_id <> OLD.id
      );
    -- 0252: a card that holds other visits stays; its first visit moves to
    -- the earliest visit left, and the visit's row goes.
    UPDATE public.equipment_cards c
    SET entry_log_id = (
      SELECT l.id
      FROM public.equipment_card_visits cv
      JOIN public.entry_exit_logs l ON l.id = cv.entry_log_id
      WHERE cv.equipment_card_id = c.id
        AND cv.entry_log_id <> OLD.id
      ORDER BY l.recorded_at, l.id
      LIMIT 1
    )
    WHERE c.entry_log_id = OLD.id
      AND EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv2
        WHERE cv2.equipment_card_id = c.id
          AND cv2.entry_log_id <> OLD.id
      );
    DELETE FROM public.equipment_card_visits cv
    WHERE cv.entry_log_id = OLD.id;
    RETURN OLD;
  END IF;

  -- UPDATE with a changed locked fact.
  v_site_entry := NEW.movement_type = 'entry'
    AND NEW.movement_context = 'site'
    AND NEW.company_id IS NOT NULL
    AND NEW.project_id IS NOT NULL;

  IF v_numbers IS NOT NULL THEN
    -- The cards on a PO must already match the new row (a data fix moves
    -- the PO and the card first, then the movement, in one transaction).
    SELECT
      NOT v_site_entry
      OR EXISTS (
        SELECT 1
        FROM public.equipment_cards c
        WHERE (c.entry_log_id = OLD.id
               OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
          AND (
            EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
            OR EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id)
          )
          AND (
            c.equipment_id IS DISTINCT FROM NEW.equipment_id
            OR c.company_id IS DISTINCT FROM NEW.company_id
            OR c.project_id IS DISTINCT FROM NEW.project_id
          )
      )
      -- 0194: the PO start date is free, so it no longer tells whether a
      -- new entry day is consistent: a day change is refused whenever a
      -- card of the movement sits on a supplier PO line.
      -- 0238: except the one update admin_update_movement makes after it
      -- moved the POs and the cards of this movement: it marks this row and
      -- this new time (transaction-local, cleared right after).
      OR (
        v_new_day IS DISTINCT FROM v_old_day
        AND COALESCE(current_setting('app.movement_po_cascade', true), '')
              <> OLD.id::text || '@' || extract(epoch FROM NEW.recorded_at)::text
        AND EXISTS (
          SELECT 1
          FROM public.equipment_cards c
          JOIN public.supplier_po_equipment sl ON sl.equipment_card_id = c.id
          WHERE c.entry_log_id = OLD.id
             OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id)
        )
      )
    INTO v_inconsistent;

    IF v_inconsistent THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = v_numbers,
              HINT = 'The unit of this movement sits on a purchase order; its unit, company, project, type and day are locked.';
    END IF;
  END IF;

  -- The cards on NO PO follow the movement (0252: a card that holds other
  -- visits was refused above unless its unit, company and project stay).
  IF NOT v_site_entry THEN
    IF EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      JOIN public.equipment_card_months m ON m.equipment_card_id = c.id
      WHERE (c.entry_log_id = OLD.id
             OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
        AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id)
    ) THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = 'card months',
              HINT = 'The card of this movement has recorded months; delete them first.';
    END IF;
    DELETE FROM public.equipment_cards c
    WHERE (c.entry_log_id = OLD.id
           OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
      AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id);
  ELSE
    UPDATE public.equipment_cards c
    SET equipment_id = NEW.equipment_id,
        company_id = NEW.company_id,
        project_id = NEW.project_id
    WHERE (c.entry_log_id = OLD.id
           OR c.id IN (SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id))
      AND (
        c.equipment_id IS DISTINCT FROM NEW.equipment_id
        OR c.company_id IS DISTINCT FROM NEW.company_id
        OR c.project_id IS DISTINCT FROM NEW.project_id
      )
      AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id);
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_movement_with_po() IS
  '0193/0194/0238/0252 (owner 2026-11-12, «حلو قفل الحركة, اعتمده»): BEFORE UPDATE OR DELETE trigger function of entry_exit_logs. A movement whose card sits on a supplier or client PO cannot be deleted, nor change its unit, company, project, type or context unless the cards on a PO already match the new row: movement_on_po (55000), DETAIL = the PO numbers (supplier, then client). Its Saudi day cannot change while a card of it sits on a SUPPLIER PO line (0194: the PO start date is free, so it no longer vouches for the day); a card only on a client PO lets the day change. A card on no PO follows the movement (unit, company, project), or is deleted with it / when the row stops being a site entry; one with month records refuses (movement_on_po, DETAIL card months). Any other update returns at once. 0238: the day rule lets through the one update admin_update_movement marks (app.movement_po_cascade = this movement id @ the epoch of its new recorded_at, set and cleared around that update) after it moved the POs, contracts and cards of the entry; DELETE and every other path are unchanged. 0252: the cards of a movement are the cards created from it (entry_log_id) and the cards that hold it as a visit (equipment_card_visits); a card of one visit behaves exactly as before. A card that holds OTHER visits (an Al-Azani card): a change of the unit, company or project, or the row ceasing to be a site entry, is refused with card_has_other_visits (55000, DETAIL = the unit code; split the visit first), a time change passes; a DELETE keeps the PO lock and refuses only for a month record no other visit covers (movement_on_po, DETAIL card months), otherwise the card stays, its entry_log_id moves to the earliest visit left and the visit''s row goes.';

REVOKE ALL ON FUNCTION public.guard_movement_with_po() FROM PUBLIC, anon, authenticated;

-- C3. The removal rule keeps an Al-Azani card.
-- remove_supplier_po_equipment: latest 0189, plus the Al-Azani condition.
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
  '0187/0189: removes a line from a DRAFT supplier PO (po_approved_locked; invalid_line, invalid_note > 500) and records equipment_removed {line_id, equipment_id, equipment_code, card_id, price, rate_unit, line_note, note, card_kept}. The card is deleted too when nothing else uses it (no supplier or client PO line, no month record, no card event, draft pricing, no client price), else kept. Returns {line_id, card_id, card_deleted}. Needs purchasing.manage. 0252: the card of an Al-Azani unit is never deleted (it holds its visits; card_kept true).';

REVOKE ALL ON FUNCTION public.remove_supplier_po_equipment(uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_supplier_po_equipment(uuid, text)
  TO authenticated;

-- delete_supplier_po: latest 0193, plus the Al-Azani condition.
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
  '0193 (owner 2026-11-12, «حذف الامر الدرافت مو موجود؟ سويه»): deletes a DRAFT supplier PO that still carries its draft reference (DRAFT-####) — po_approved_locked for an approved PO, po_number_issued for a draft that holds an official number (returned after an approval), invalid_po. Every line goes with the card rule of remove_supplier_po_equipment (the card too when nothing else uses it: draft pricing, no client price, no other supplier or client line, no month, no card event). The PO, its lines and its events are recorded in supplier_po_deletions first. An empty draft is deletable. Returns {po_id, po_number, line_count, cards_deleted}. Needs purchasing.manage. 0252: the card of an Al-Azani unit is never deleted (it holds its visits).';

REVOKE ALL ON FUNCTION public.delete_supplier_po(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_supplier_po(uuid)
  TO authenticated;

-- C4. add_client_po_equipment: latest 0189, the visit's card through
-- equipment_card_visits and the Al-Azani rule.
CREATE OR REPLACE FUNCTION public.add_client_po_equipment(
  p_client_po_id uuid,
  p_equipment_id uuid,
  p_price numeric DEFAULT NULL,
  p_rate_unit text DEFAULT 'month',
  p_standard_hours integer DEFAULT NULL,
  p_quantity numeric DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_card_id uuid;
  v_card_created boolean := false;
  v_line_id uuid;
  v_last public.entry_exit_logs%ROWTYPE;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_rate_unit text;
  v_standard_hours integer;
  v_note text;
BEGIN
  PERFORM public.assert_sales_manage();

  -- The PO row lock: every write to the PO and its lines takes it.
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

  IF p_equipment_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.equipment e WHERE e.id = p_equipment_id) THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- The sale price is optional («تحتاج سعر» while NULL); when given it is
  -- numeric(12, 2) >= 0.
  IF p_price IS NOT NULL AND (p_price < 0 OR p_price > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_price' USING ERRCODE = '22023';
  END IF;
  -- The price unit: month, week (0185), day or hour; nothing given = month.
  v_rate_unit := COALESCE(NULLIF(btrim(p_rate_unit), ''), 'month');
  IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
    RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
  END IF;
  -- The line's standard hours: given, else the PO's default.
  v_standard_hours := COALESCE(p_standard_hours, v_po.standard_hours);
  IF v_standard_hours IS NULL OR v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  -- The contract quantity: optional, positive, in the line's unit.
  IF p_quantity IS NOT NULL AND (p_quantity <= 0 OR p_quantity > 9999999999.99) THEN
    RAISE EXCEPTION 'invalid_quantity' USING ERRCODE = '22023';
  END IF;
  v_note := NULLIF(btrim(p_note), '');
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;

  -- The unit's advisory key (the one every movement function takes), so two
  -- concurrent calls never create two cards for one unit.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0));

  -- 0188 (owner 2026-11-09): the unit joins through a SITE VISIT of the
  -- PO's company and project, open or closed (no entry-day rule on the
  -- client side). Was (0137 / 0169): the latest movement is an open site
  -- entry there. The open visit is preferred (the entry that is the unit's
  -- latest movement, in the chain's own order), else the latest closed one.
  -- The key above is the sequence trigger's, so a movement being recorded
  -- at the same moment is serialised against these reads.
  SELECT l.* INTO v_last
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = p_equipment_id
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1;

  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = p_equipment_id
    AND l.movement_type = 'entry'
    AND l.movement_context = 'site'
    AND l.company_id = v_po.company_id
    AND l.project_id = v_po.project_id
  ORDER BY (l.id IS NOT DISTINCT FROM v_last.id) DESC, l.recorded_at DESC, l.id DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'equipment_not_at_po_project'
      USING ERRCODE = '55000',
            HINT = 'The equipment has no visit in the PO''s company and project.';
  END IF;
  -- 0189: the card is the unit's VISIT there — the card created from this
  -- very entry (the supplier side's, when it came first), else a new card
  -- linked to it, with this line's unit and standard hours as the card's
  -- shared fields. A card has no period any more, so no overlap rule.
  -- 0252: or the card that HOLDS this visit (equipment_card_visits: an
  -- Al-Azani card of several visits); an Al-Azani visit without a card
  -- takes the card of the Al-Azani rule (alazani_card_for_entry), never a
  -- second card.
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
  ORDER BY c.created_at, c.id
  LIMIT 1;

  IF v_card_id IS NULL THEN
    v_card_id := public.alazani_card_for_entry(v_entry.id);
    IF v_card_id IS NOT NULL THEN
      v_card_created := EXISTS (
        SELECT 1 FROM public.equipment_cards c
        WHERE c.id = v_card_id
          AND c.entry_log_id = v_entry.id
          AND c.created_at = now()
      );
    END IF;
  END IF;

  IF v_card_id IS NULL THEN
    INSERT INTO public.equipment_cards (
      equipment_id, company_id, project_id, rate_unit, standard_hours,
      created_by, entry_log_id
    ) VALUES (
      p_equipment_id, v_po.company_id, v_po.project_id, v_rate_unit, v_standard_hours,
      auth.uid(), v_entry.id
    )
    RETURNING id INTO v_card_id;
    v_card_created := true;
  END IF;

  -- A card sits on at most one OPEN client PO: this PO (the unique
  -- constraint) or another (the trigger); both raise the same token.
  IF EXISTS (
    SELECT 1
    FROM public.client_po_equipment l
    JOIN public.client_pos p ON p.id = l.client_po_id
    WHERE l.equipment_card_id = v_card_id
      AND p.status = 'open'
  ) THEN
    RAISE EXCEPTION 'equipment_already_on_open_client_po'
      USING ERRCODE = '23505',
            HINT = 'This equipment already sits on an open client PO for this company and project.';
  END IF;

  BEGIN
    INSERT INTO public.client_po_equipment (
      client_po_id, equipment_card_id, price, rate_unit, standard_hours, quantity, note, created_by
    ) VALUES (
      v_po.id, v_card_id, p_price, v_rate_unit, v_standard_hours, p_quantity, v_note, auth.uid()
    )
    RETURNING id INTO v_line_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'equipment_already_on_open_client_po'
        USING ERRCODE = '23505',
              HINT = 'This equipment is already on this PO.';
  END;

  PERFORM public.record_client_po_event(
    v_po.id, 'equipment_added',
    jsonb_build_object(
      'line_id', v_line_id,
      'equipment_id', p_equipment_id,
      'equipment_card_id', v_card_id,
      'card_created', v_card_created,
      'price', p_price,
      'rate_unit', v_rate_unit,
      'standard_hours', v_standard_hours,
      'quantity', p_quantity,
      'entry_log_id', v_entry.id
    )
  );

  RETURN v_line_id;
END;
$$;

COMMENT ON FUNCTION public.add_client_po_equipment(uuid, uuid, numeric, text, integer, numeric, text) IS
  '0169/0185/0188/0189: adds a unit to an OPEN client PO with an optional sale price (excluding VAT) per month / week / day / hour (p_rate_unit, default month; invalid_rate_unit), the line''s standard hours (p_standard_hours, NULL = the PO''s default), an optional contract quantity and a note, through a site visit of the unit in the PO''s company and project, open or closed (0188; the open visit first, else the latest closed one; none: equipment_not_at_po_project). 0189: the card is that visit''s (the card linked to the entry, else a new one linked to it; no period, no overlap rule). A card sits on at most one open client PO (equipment_already_on_open_client_po). Serialises on the unit''s advisory key. Needs sales.manage. 0252: the visit''s card is also the card that holds it (equipment_card_visits), and an Al-Azani visit without one takes the card of alazani_card_for_entry instead of a new one.';

REVOKE ALL ON FUNCTION public.add_client_po_equipment(uuid, uuid, numeric, text, integer, numeric, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_client_po_equipment(uuid, uuid, numeric, text, integer, numeric, text)
  TO authenticated;

-- ===========================================================================
-- D. Backfill (no «اخر تعديل» moves)
-- ===========================================================================
ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;

-- D1. Every Al-Azani site entry without a card, in the chain's order.
DO $$
DECLARE
  v_id uuid;
  v_card_id uuid;
  v_created integer := 0;
  v_joined integer := 0;
BEGIN
  FOR v_id IN
    SELECT l.id
    FROM public.entry_exit_logs l
    JOIN public.equipment e ON e.id = l.equipment_id
    WHERE e.ownership_status = 'alazani'
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id IS NOT NULL
      AND l.project_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.equipment_card_visits v WHERE v.entry_log_id = l.id
      )
    ORDER BY l.recorded_at, l.id
  LOOP
    v_card_id := public.alazani_card_for_entry(v_id);
    IF v_card_id IS NULL THEN
      RAISE EXCEPTION '0252: the Al-Azani entry % got no card', v_id;
    END IF;
    IF EXISTS (SELECT 1 FROM public.equipment_cards c WHERE c.id = v_card_id AND c.entry_log_id = v_id) THEN
      v_created := v_created + 1;
    ELSE
      v_joined := v_joined + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '0252: Al-Azani entries without a card: % got a new card, % joined the previous visit''s card',
    v_created, v_joined;
END;
$$;

-- D2. The empty duplicates of the cards that existed before, merged into
-- the card of the visit before them.
DO $$
DECLARE
  r record;
  v_target uuid;
  v_entry uuid;
  v_codes text[] := ARRAY[]::text[];
  v_kept text[] := ARRAY[]::text[];
BEGIN
  FOR r IN
    SELECT c.id AS card_id, c.equipment_id, c.company_id, c.project_id,
           fl.id AS first_id, fl.recorded_at AS first_at, e.code
    FROM public.equipment_cards c
    JOIN public.equipment e ON e.id = c.equipment_id
    JOIN public.entry_exit_logs fl ON fl.id = c.entry_log_id
    WHERE e.ownership_status = 'alazani'
      AND c.id IN (SELECT b.id FROM m0252_cards_before b)
    ORDER BY fl.recorded_at, fl.id
  LOOP
    -- Still there (an earlier pass may not delete it, but stay safe) and empty.
    IF NOT EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      WHERE c.id = r.card_id
        AND c.pricing_status = 'draft'
        AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.equipment_card_months x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.equipment_card_month_holds x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.equipment_card_month_notes x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.sales_invoice_lines x WHERE x.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines x WHERE x.equipment_card_id = c.id)
    ) THEN
      CONTINUE;
    END IF;

    -- The card of the visit just before its first visit, in the same company
    -- and project (none: it is the earliest card there, nothing to merge).
    v_target := NULL;
    SELECT v.equipment_card_id INTO v_target
    FROM public.entry_exit_logs l
    JOIN public.equipment_card_visits v ON v.entry_log_id = l.id
    JOIN public.equipment_cards tc ON tc.id = v.equipment_card_id
    WHERE l.equipment_id = r.equipment_id
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id = r.company_id
      AND l.project_id = r.project_id
      AND (l.recorded_at, l.id) < (r.first_at, r.first_id)
      AND tc.id <> r.card_id
      AND tc.equipment_id = r.equipment_id
      AND tc.company_id = r.company_id
      AND tc.project_id = r.project_id
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1;
    IF v_target IS NULL THEN
      CONTINUE;
    END IF;

    -- Choice 7: a legacy client price merges only when it is the kept card's
    -- own price and unit; nothing is lost.
    IF EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      JOIN public.equipment_cards tc ON tc.id = v_target
      WHERE c.id = r.card_id
        AND c.client_price IS NOT NULL
        AND (c.client_price IS DISTINCT FROM tc.client_price
             OR c.client_price_unit IS DISTINCT FROM tc.client_price_unit)
    ) THEN
      v_kept := v_kept || r.code;
      CONTINUE;
    END IF;

    -- The history stays on the kept card (the events cascade with a card).
    UPDATE public.equipment_card_events ev
    SET equipment_card_id = v_target
    WHERE ev.equipment_card_id = r.card_id;

    FOR v_entry IN
      SELECT v.entry_log_id
      FROM public.equipment_card_visits v
      JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
      WHERE v.equipment_card_id = r.card_id
      ORDER BY l.recorded_at, l.id
    LOOP
      UPDATE public.equipment_card_visits v
      SET equipment_card_id = v_target
      WHERE v.entry_log_id = v_entry;
      PERFORM public.record_equipment_card_event(
        v_target,
        'visit_joined',
        jsonb_build_object('entry_log_id', v_entry, 'via', 'merge_0252', 'from_card_id', r.card_id)
      );
    END LOOP;

    DELETE FROM public.equipment_cards c WHERE c.id = r.card_id;
    v_codes := v_codes || r.code;
  END LOOP;

  RAISE NOTICE '0252: empty duplicate cards merged (%): %',
    cardinality(v_codes), COALESCE(NULLIF(array_to_string(v_codes, ', '), ''), 'none');
  RAISE NOTICE '0252: duplicate cards kept, their legacy client price differs (%): %',
    cardinality(v_kept), COALESCE(NULLIF(array_to_string(v_kept, ', '), ''), 'none');
END;
$$;

ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;

-- ===========================================================================
-- E. Purchasing does not see Al-Azani units
-- ===========================================================================
-- E1. purchasing_site_visits: latest 0227, without the Al-Azani visits, the
-- supplier PO through the card that holds the visit only.
CREATE OR REPLACE VIEW public.purchasing_site_visits
WITH (security_invoker = true)
AS
SELECT
  v.entry_id,
  v.equipment_id,
  v.equipment_code,
  v.equipment_type,
  v.equipment_type_search,
  v.equipment_plate_number,
  e.chassis_number AS equipment_chassis_number,
  v.equipment_ownership_status,
  v.equipment_lessor_id,
  v.equipment_lessor_name,
  v.company_id,
  v.company_name_ar,
  v.company_name_en,
  v.project_id,
  v.project_name_ar,
  v.project_name_en,
  -- The foreman who recorded the site entry.
  v.entry_supervisor_id,
  v.entry_supervisor_name,
  v.entry_at,
  -- «ترقيم الشركة»: the client company's number on the entry, when set.
  v.contractor_equipment_code,
  -- The supplier PO of the visit (0189; 0252: through the card that holds
  -- this very visit only, see the join below).
  po.id AS supplier_po_id,
  po.po_number,
  (po.id IS NOT NULL) AS has_po,
  -- Without one: the open PO of the unit's party for this company and
  -- project, which the unit can join (add_supplier_po_equipment re-checks).
  -- 0148: only a PO whose start date is the day this unit entered.
  -- 0160: and only a DRAFT one (an approved PO is locked).
  party_po.id AS party_po_id,
  party_po.po_number AS party_po_number,
  -- 0169: the open CLIENT PO the unit sits on for this company and project.
  cpo.id AS client_po_id,
  cpo.po_number AS client_po_number,
  (cpo.id IS NOT NULL) AS has_client_po,
  -- 0169: without one, the open client PO of this company and project that
  -- the unit can join (add_client_po_equipment re-checks).
  project_cpo.id AS project_client_po_id,
  project_cpo.po_number AS project_client_po_number,
  -- 0188: the visit's state and its exit (NULL while inside).
  CASE WHEN v.exit_id IS NULL THEN 'inside' ELSE 'exited' END AS visit_state,
  v.exit_at,
  v.exit_purpose,
  -- 0192: appended; everything above is 0189 verbatim. When the visit's
  -- ENTRY was registered in the system (movement_visits, 0159).
  v.entry_created_at,
  -- 0195: appended; everything above is 0194 verbatim. The visit is open
  -- AND the unit sits in the workshop now (a nested workshop stay).
  (v.is_open AND ws_now.movement_type IS NOT DISTINCT FROM 'entry') AS in_workshop
FROM public.movement_visits v
LEFT JOIN public.equipment e ON e.id = v.equipment_id
LEFT JOIN LATERAL (
  -- 0189: the visit's supplier PO — a line of the unit on a PO of this
  -- company and project, through the card of this very visit: the card
  -- created from its entry, or (0252) the card that holds it as a visit
  -- (equipment_card_visits). 0252 (owner 2026-12-15, problem 4: two visits
  -- showed one PO): the 0194 fallback to a card of an EARLIER visit is gone.
  -- The card created from the entry first, then the latest PO.
  SELECT p.id, p.po_number
  FROM public.supplier_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.supplier_pos p ON p.id = l.supplier_po_id
  WHERE c.equipment_id = v.equipment_id
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND (
      c.entry_log_id IS NOT DISTINCT FROM v.entry_id
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = c.id
          AND cv.entry_log_id = v.entry_id
      )
    )
  ORDER BY (c.entry_log_id IS NOT DISTINCT FROM v.entry_id) DESC,
           p.created_at DESC, p.id DESC
  LIMIT 1
) po ON true
LEFT JOIN LATERAL (
  SELECT p.id, p.po_number
  FROM public.supplier_pos p
  WHERE po.id IS NULL
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND p.start_date = (v.entry_at AT TIME ZONE 'Asia/Riyadh')::date
    AND p.approval_status = 'draft'
    AND (
      (v.equipment_ownership_status = 'external_supplier'
        AND p.lessor_id IS NOT NULL
        AND p.lessor_id = v.equipment_lessor_id)
      OR (v.equipment_ownership_status <> 'external_supplier'
        AND p.owner_class = v.equipment_ownership_status)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) party_po ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE c.equipment_id = v.equipment_id
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    -- 0189: a CLOSED visit only through its own card (0188 used the card's
    -- period, which is gone), so a later visit's PO does not cover it.
    AND (
      v.exit_id IS NULL
      OR c.entry_log_id IS NOT DISTINCT FROM v.entry_id
    )
  ORDER BY (c.entry_log_id IS NOT DISTINCT FROM v.entry_id) DESC, p.created_at DESC, p.id DESC
  LIMIT 1
) cpo ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_pos p
  WHERE cpo.id IS NULL
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) project_cpo ON true
-- 0195: the unit's latest WORKSHOP movement, for in_workshop.
LEFT JOIN LATERAL (
  SELECT wl.movement_type
  FROM public.entry_exit_logs wl
  WHERE wl.equipment_id = v.equipment_id
    AND wl.movement_context = 'workshop'
  ORDER BY wl.recorded_at DESC, wl.id DESC
  LIMIT 1
) ws_now ON v.is_open
WHERE v.movement_context = 'site'
  -- 0252 (owner 2026-12-15, «كرت وفقط»): an Al-Azani unit has a card only,
  -- no supplier PO: its visits are not purchasing's.
  AND v.equipment_ownership_status IS DISTINCT FROM 'alazani';

COMMENT ON VIEW public.purchasing_site_visits IS
  '0188/0189/0192/0194/0195/0227: every SITE visit of movement_visits, open or closed, with the supplier PO of the visit (supplier_po_id, po_number, has_po) — a line of the unit on a PO of that company and project through the visit''s own card, else (0194) through a card whose entry is at or before the visit''s entry in (recorded_at, id) order (the visit''s card first, then the latest card entry, then the latest PO; a supplier PO has no open / closed state and its start date is free since 0194) —, else the DRAFT PO of its party there whose start date is the visit''s entry day that it can join (party_po_id, party_po_number), the client columns of 0169 (the open client PO; a closed visit only through its own card) and visit_state (inside / exited), exit_at and exit_purpose; since 0192 also entry_created_at, when the visit''s entry was registered in the system; since 0195 in_workshop, true while the visit is open and the unit''s latest workshop movement is an entry (a workshop stay nested in the visit); since 0227 client_po_number and project_client_po_number are the numbers to show (the rental contract''s reference, else its internal number contract_number). The «المعدات في المشاريع» page. security_invoker: movements RLS (also for the cards'' entries and the workshop rows), purchasing.view and sales.view apply as for the reader. 0252: the visits of an Al-Azani unit are left out (a card only, no supplier PO), and the supplier PO of a visit is read only through the card of that very visit — created from its entry or holding it (equipment_card_visits); the 0194 fallback to a card of an earlier visit is gone, so a PO of an earlier stay no longer marks a later one.';

REVOKE ALL ON public.purchasing_site_visits FROM PUBLIC, anon;
GRANT SELECT ON public.purchasing_site_visits TO authenticated;

-- E2. add_supplier_po_equipment: latest 0237, plus alazani_card_only.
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
  '0136/0137/0138/0148/0157/0160/0185/0188/0189/0194/0237: adds a unit of the PO''s party to a DRAFT supplier PO (an approved PO is locked: po_approved_locked), with or without a price (excluding VAT) per month, week, day or hour (p_rate_unit, default month; invalid_rate_unit), through a site visit of the unit in the PO''s company and project, open or closed (0188). 0194: the visit no longer follows the PO start date (which is free) — it is p_entry_log_id when given (a site entry of the unit in the PO''s company and project, else equipment_not_at_po_project), else the unit''s entry there on the entry day of one of the PO''s lines, then the open visit, then the latest closed one (none: equipment_not_at_po_project); the new unit''s entry day must be the entry day of one of the PO''s current lines (entry_date_mismatch; a PO without lines accepts any day). 0189: the card is that visit''s (the card linked to the entry, else a new one linked to it) and the unit may already sit on other POs — only the same card twice on this PO is refused (equipment_already_on_po). 0237 (owner 2026-12-09, per unit again): p_additional_shift_amount, the unit''s «ايجار الدوام الاضافي» (a fixed amount in the line''s price unit; NULL = none; 0 to 9999999999.99: invalid_additional_shift_amount), stored on the line and carried by the equipment_added event. Serialises on the unit''s advisory key. Needs purchasing.manage. 0252 (owner 2026-12-15, «كرت وفقط»): an Al-Azani unit, or any unit on a PO of the Al-Azani owner class, is refused with alazani_card_only (55000, DETAIL = the unit code); the existing Al-Azani POs stay as they are.';

REVOKE ALL ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)
  TO authenticated;

-- create_supplier_po: latest 0237, plus alazani_card_only.
CREATE OR REPLACE FUNCTION public.create_supplier_po(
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
  -- 0252 (owner 2026-12-15, «كرت وفقط»): no supplier PO for the Al-Azani
  -- owner class (its units have a card only); checked before the draft
  -- reference is consumed. An Al-Azani unit under another party is refused
  -- by add_supplier_po_equipment.
  IF p_owner_class = 'alazani' THEN
    RAISE EXCEPTION 'alazani_card_only'
      USING ERRCODE = '55000',
            HINT = 'An Al-Azani unit has an equipment card only, no supplier PO.';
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
  '0136/0138/0139/0148/0157/0189/0190/0193/0194/0224/0235/0237: creates a supplier PO (a draft; no open / closed state since 0189) for a party (a lessor OR an owner class) under a DRAFT REFERENCE (DRAFT-####, 0190: the official PO number is issued at its first approval) and, in the same transaction, its equipment lines (p_equipment: [{equipment_id, price|null, note, rate_unit month|week|day|hour, entry_log_id|null (0194: the unit''s visit), additional_shift_amount|null (0237)}], at least one since 0193 — po_has_no_lines otherwise, before the reference is taken) through add_supplier_po_equipment, so every unit must have entered on the same Saudi day (entry_date_mismatch rolls the whole call back); a unit may already sit on other POs. Since 0194 the start date is free (any date; only required: invalid_start_date). 0224: «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = the default 70, else 0 to 100: invalid_additional_shift_pct), carried by the created event — a DEAD parameter since 0235: still validated and stored, read by no due. 0237 (owner 2026-12-09, «على مستوى المعدة»): the supplier''s «ايجار الدوام الاضافي» is a FIXED AMOUNT PER UNIT again — each p_equipment item may carry additional_shift_amount (a JSON number or null / missing; anything else or outside 0 to 9999999999.99: invalid_additional_shift_amount, checked before the reference is taken), stored on its line through add_supplier_po_equipment and carried by its equipment_added event; the 0235 header argument p_additional_shift_amount is gone. Needs purchasing.manage. 0252 (owner 2026-12-15, «كرت وفقط»): the Al-Azani owner class is refused with alazani_card_only (55000) before the draft reference is taken, and an Al-Azani unit under any party by add_supplier_po_equipment (the same token).';

REVOKE ALL ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  TO authenticated;

-- ===========================================================================
-- F. The unit of an Al-Azani card comes from its rental contract
-- ===========================================================================
-- F1. guard_client_line_rate_unit: latest 0223.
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

  -- 0252: an Al-Azani card has no supplier line; its unit comes from its
  -- rental contract — a line of an OPEN contract sets the card's unit.
  IF v_card_unit IS NOT NULL AND public.equipment_card_is_alazani(NEW.equipment_card_id) THEN
    IF NEW.rate_unit IS DISTINCT FROM v_card_unit
       AND EXISTS (
         SELECT 1 FROM public.client_pos p
         WHERE p.id = NEW.client_po_id
           AND p.status = 'open'
       ) THEN
      UPDATE public.equipment_cards
      SET rate_unit = NEW.rate_unit
      WHERE id = NEW.equipment_card_id;
    END IF;
    RETURN NEW;
  END IF;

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
  '0223: BEFORE INSERT / UPDATE OF rate_unit, equipment_card_id trigger of client_po_equipment — the line''s rate_unit must equal its card''s rate_unit (the unit purchasing set), else card_price_unit_from_supplier (55000, DETAIL = the card''s unit). Not callable by clients. 0252: for the card of an Al-Azani unit (no supplier line) a line of an OPEN rental contract SETS equipment_cards.rate_unit instead (a line of a closed contract passes); every other card is unchanged.';

REVOKE ALL ON FUNCTION public.guard_client_line_rate_unit()
  FROM PUBLIC, anon, authenticated;

-- F2. link_cards_to_client_po: latest 0223, plus "rate_unit" per item.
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
  v_rate_unit text;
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
  -- "quantity": number|null (optional), "note": text|null (optional),
  -- 0252: "rate_unit": text|null (optional)}.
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
       OR COALESCE(jsonb_typeof(v_item -> 'note'), 'null') NOT IN ('string', 'null')
       OR COALESCE(jsonb_typeof(v_item -> 'rate_unit'), 'null') NOT IN ('string', 'null') THEN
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
    -- 0252: the unit of the line — the given one, else the card's. The
    -- card of an Al-Azani unit takes the given unit (its unit comes from
    -- the rental contract: the trigger client_po_equipment_card_rate_unit
    -- writes it to the card); any other card refuses a unit other than its
    -- own (card_price_unit_from_supplier, the trigger's token).
    v_rate_unit := COALESCE(NULLIF(btrim(v_item ->> 'rate_unit'), ''), v_card.rate_unit);
    IF v_rate_unit NOT IN ('month', 'week', 'day', 'hour') THEN
      RAISE EXCEPTION 'invalid_rate_unit' USING ERRCODE = '22023';
    END IF;

    -- The card's effective price BEFORE the link (the legacy card price, or
    -- an earlier contract line's): what an approval was given on.
    SELECT * INTO v_eff
    FROM public.equipment_card_effective_client_price(v_card.id);

    -- The line: the GIVEN price, the CARD's unit (E; 0252: the given unit of
    -- an Al-Azani card), the PO's standard
    -- hours (the legacy NOT NULL column). The 0169 trigger refuses a card
    -- already on an open client PO with its own token.
    INSERT INTO public.client_po_equipment (
      client_po_id, equipment_card_id, price, rate_unit, standard_hours, quantity, note, created_by
    ) VALUES (
      v_po.id, v_card.id, v_price, v_rate_unit, v_po.standard_hours,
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
        'rate_unit', v_rate_unit,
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
            OR v_rate_unit IS DISTINCT FROM v_eff.eff_unit) THEN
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
          'new_unit', v_rate_unit,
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
  '0223: links equipment CARDS to an OPEN client PO (rental contract; client_po_closed; invalid_client_po): p_items is a non-empty array of {card_id, price|null, quantity|null, note|null} (invalid_items; a price that is not a JSON number 0 to 9999999999.99 or null: invalid_price); the cards are locked in card_id order, then the PO; each card must exist (invalid_card) and belong to the PO''s company and project (card_not_at_po_project, DETAIL = the unit code) — no movement or visit check —, the quantity positive (invalid_quantity), the note at most 500 characters (invalid_note). Each line takes the GIVEN price, the card''s rate_unit and the PO''s standard hours; a card already on an open client PO is refused by the 0169 trigger (equipment_already_on_open_client_po). Event equipment_added {via: card_link, price, rate_unit, legacy_price, …} per line. An APPROVED card whose given price or unit differs from its effective price before the link goes back to draft (card event pricing_returned {via: contract_price, old_price, new_price}); the same price keeps the approval. Returns the number of lines added. Needs sales.manage. 0252: an item may carry rate_unit (string|null, optional; else invalid_items; month|week|day|hour else invalid_rate_unit): the card of an Al-Azani unit takes it (its unit comes from the rental contract; the trigger writes it to the card), any other card refuses a unit other than its own (card_price_unit_from_supplier); without it the card''s unit as before. create_client_po passes p_cards here.';

REVOKE ALL ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_cards_to_client_po(uuid, jsonb) TO authenticated;

-- F3. update_client_po_equipment: latest 0223.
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
  -- 0252: except the card of an Al-Azani unit, whose unit comes from its
  -- rental contract (the trigger writes the new unit to the card).
  IF v_rate_unit IS DISTINCT FROM v_card.rate_unit
     AND NOT public.equipment_card_is_alazani(v_card.id) THEN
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
  -- 0252: so is a unit change of an Al-Azani card (the card's unit).
  IF (v_price_changed
      OR (v_rate_unit IS DISTINCT FROM v_line.rate_unit
          AND public.equipment_card_is_alazani(v_card.id)))
     AND v_card.pricing_status = 'approved' THEN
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
  '0169/0185/0223: changes one line of an OPEN client PO (client_po_closed; invalid_line) — its price (NULL = «تحتاج سعر»; 0 to 9999999999.99: invalid_price), unit (NULL = unchanged; since 0223 only the card''s rate_unit is accepted: card_price_unit_from_supplier), standard hours, contract quantity and note — and records price_changed or line_updated with old and new. 0223: the line''s price is the card''s effective client price, so a price change on a card whose pricing is approved is refused (card_pricing_approved_locked); the card row is locked before the line and the PO. Needs sales.manage. 0252: the card of an Al-Azani unit accepts any valid unit (written to the line and, by the trigger, to the card); a unit change on its approved pricing is locked like a price change (card_pricing_approved_locked). Every other card unchanged.';

REVOKE ALL ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po_equipment(uuid, numeric, text, integer, numeric, text) TO authenticated;

-- F4. set_equipment_card_client_price: latest 0223.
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
    -- 0252: the card of an Al-Azani unit takes the given unit (its unit
    -- comes from the rental contract; the trigger writes it to the card).
    IF v_given_unit IS NOT NULL AND v_given_unit <> v_card.rate_unit
       AND NOT public.equipment_card_is_alazani(p_card_id) THEN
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

    -- 0252: the line's unit — the given one for an Al-Azani card, else
    -- the line's own (unchanged).
    v_unit := v_line.rate_unit;
    IF v_given_unit IS NOT NULL AND public.equipment_card_is_alazani(p_card_id) THEN
      v_unit := v_given_unit;
    END IF;

    -- Nothing changed: no write, no event.
    IF v_price IS NOT DISTINCT FROM v_line.price
       AND v_unit IS NOT DISTINCT FROM v_line.rate_unit THEN
      RETURN;
    END IF;

    UPDATE public.client_po_equipment
    SET price = v_price
    WHERE id = v_line.id;
    IF v_unit IS DISTINCT FROM v_line.rate_unit THEN
      UPDATE public.client_po_equipment
      SET rate_unit = v_unit
      WHERE id = v_line.id;
    END IF;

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
        'rate_unit', v_unit
      )
        || CASE
             WHEN v_unit IS DISTINCT FROM v_line.rate_unit
               THEN jsonb_build_object('old_rate_unit', v_line.rate_unit)
             ELSE '{}'::jsonb
           END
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
  '0174/0185/0223: sets the client''s rental price (excluding VAT) of one equipment card — NULL = no price, else 0 to 9999999999.99 (invalid_price) — unless the card''s pricing is approved (card_pricing_approved_locked). 0223: for a card with a line on an OPEN client PO (rental contract) the price is written THROUGH to that line (client PO event price_changed {via: card_prices}; p_rate_unit NULL or the card''s rate_unit, else card_price_unit_from_supplier; the card''s legacy columns untouched); any other card keeps the 0185 behaviour on its legacy client_price / client_price_unit (p_rate_unit month|week|day|hour, NULL = unchanged; invalid_rate_unit; event client_price_changed {old_price, new_price, old_unit, new_unit}). No event when nothing changed. Locks the card row first. Needs sales.manage. 0252: on an open contract line the card of an Al-Azani unit accepts any valid p_rate_unit — written to the line (and by the trigger to the card), the event price_changed then carries rate_unit = the new unit and old_rate_unit; every other card unchanged.';

REVOKE ALL ON FUNCTION public.set_equipment_card_client_price(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_equipment_card_client_price(uuid, numeric, text) TO authenticated;

-- ===========================================================================
-- G. Pricing approval without a supplier line
-- ===========================================================================
-- approve_equipment_card_pricing: latest 0223.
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

  -- 0252 (owner 2026-12-15): the card of an Al-Azani unit has no supplier
  -- side — approved on its effective client price alone, no supplier line,
  -- price or unit check and no supplier PO approval; the event's supplier
  -- side is NULL.
  IF public.equipment_card_is_alazani(p_card_id) THEN
    UPDATE public.equipment_cards
    SET pricing_status = 'approved',
        pricing_approved_at = now(),
        pricing_approved_by = auth.uid()
    WHERE id = p_card_id;

    PERFORM public.record_equipment_card_event(
      p_card_id,
      'pricing_approved',
      jsonb_build_object(
        'client_price', v_eff.eff_price,
        'client_price_unit', v_eff.eff_unit,
        'client_price_source', v_eff.eff_source,
        'supplier_price', NULL::numeric,
        'supplier_rate_unit', NULL::text,
        'supplier_po_id', NULL::uuid,
        'supplier_po_number', NULL::text,
        'supplier_po_approved', false
      )
        || CASE
             WHEN v_eff.eff_source = 'contract' THEN jsonb_build_object(
               'client_po_id', v_eff.eff_client_po_id,
               'client_line_id', v_eff.eff_client_line_id
             )
             ELSE '{}'::jsonb
           END
    );
    RETURN;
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
  '0174/0189/0190/0193/0223: «اعتماد الاسعار والهامش» of one card (sales.approve): a draft card (card_pricing_not_draft) with an EFFECTIVE client price (0223: its rental contract line''s price when it has one, else the legacy card price; card_pricing_no_client_price) and a priced line on its LATEST supplier PO (card_pricing_no_supplier_line, card_pricing_no_supplier_price) in the same unit (card_pricing_unit_mismatch). Records pricing_approved {client_price, client_price_unit, client_price_source, client_po_id / client_line_id from a contract, supplier side, supplier_po_number, supplier_po_approved}. When every line of that supplier PO sits on an approved card and none is unpriced, the draft PO is approved too, taking its official number at its first approval (0190). 0252: the card of an Al-Azani unit is approved on its effective client price alone — no supplier line, price or unit check, no supplier PO approval; the event''s supplier side is NULL (supplier_po_approved false).';

REVOKE ALL ON FUNCTION public.approve_equipment_card_pricing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_equipment_card_pricing(uuid) TO authenticated;

-- return_equipment_card_pricing: latest 0223.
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
  -- 0252: never for the card of an Al-Azani unit (its approval approved no
  -- supplier PO).
  IF v_po_found AND v_po.approval_status = 'approved'
     AND NOT public.equipment_card_is_alazani(p_card_id) THEN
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
  '0174/0189/0223: returns an approved card pricing to draft (sales.approve; card_pricing_not_approved; the note trimmed, at most 500 characters: invalid_note) and, when the card''s LATEST supplier PO is approved, that PO to draft (event approval_returned {via: card_pricing}). The card event pricing_returned carries the EFFECTIVE client price (0223: the rental contract line''s, else the legacy card price) with client_price_source. 0252: the card of an Al-Azani unit never returns a supplier PO to draft (its approval approved none).';

REVOKE ALL ON FUNCTION public.return_equipment_card_pricing(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_equipment_card_pricing(uuid, text) TO authenticated;

-- ===========================================================================
-- H. The months of a card are the months of its visits
-- ===========================================================================
-- H1. sales_equipment_cards: latest 0237, a card of several visits, and
-- visits_count at the END.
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
  -- still inside, or for a reader who may not see the movement). 0252: for
  -- a card of several visits the exit of its LATEST visit (NULL while that
  -- one is open); entry_at stays the first visit's (entry_log_id).
  CASE
    WHEN vc.visits_count > 1 THEN vs.last_exit_at
    WHEN nx.movement_type = 'exit' THEN nx.recorded_at
  END AS exit_at,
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
  sp.supplier_additional_shift_amount,
  -- 0252: the number of site visits the card holds (equipment_card_visits;
  -- 1 for a supplier card), at the END.
  vc.visits_count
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
-- 0252: the visits the card holds, and for a card of several visits the
-- exit of its latest one.
CROSS JOIN LATERAL (
  SELECT count(*)::integer AS visits_count
  FROM public.equipment_card_visits cv
  WHERE cv.equipment_card_id = c.id
) vc
LEFT JOIN LATERAL (
  SELECT CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END AS last_exit_at
  FROM public.equipment_card_visits cv
  JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
  LEFT JOIN LATERAL (
    SELECT n.movement_type, n.recorded_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = lv.equipment_id
      AND n.movement_context = lv.movement_context
      AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) lx ON true
  WHERE vc.visits_count > 1
    AND cv.equipment_card_id = c.id
  ORDER BY lv.recorded_at DESC, lv.id DESC
  LIMIT 1
) vs ON true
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
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223 / 0227 / 0235 / 0237: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. Since 0227 client_po_number is the number to SHOW — the client line''s contract reference (po_number), else its internal number — so it is never NULL for a linked contract, and two trailing columns: client_po_internal_number (that contract''s contract_number, RC + YY + sequence) and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). Since 0235 three more trailing columns for «ايجار الدوام الاضافي»: client_po_additional_shift_mode (the client line''s contract: pct = its percentage client_po_additional_shift_pct, amount = one fixed amount for every unit of the contract), client_additional_shift_amount (that contract''s fixed amount, read in the unit''s price unit) and supplier_additional_shift_amount (since 0237 the fixed amount of the supplier LINE of supplier_price, supplier_po_equipment.additional_shift_amount, read in that line''s price unit; 0235 read it from that line''s supplier PO); supplier_additional_shift_pct is retired (kept, read by no due). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit. 0252: a card of SEVERAL visits (an Al-Azani card, equipment_card_visits): exit_at is the exit of its latest visit (NULL while that one is open), entry_at stays its first visit''s (entry_log_id); one trailing column visits_count (the visits it holds; 1 for a supplier card). A card of one visit reads as before.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- H2. sales_card_months: latest 0244, presence days of an Al-Azani card.
CREATE OR REPLACE VIEW public.sales_card_months
WITH (security_invoker = true)
AS
SELECT
  -- The record.
  m.id,
  m.month,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
  sc.supplier_rate_unit,
  -- The amounts.
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END.
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(m.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, m.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (m.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
    AND v.entry_at < ((m.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (m.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = m.equipment_card_id
 AND h.month = m.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = m.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(m.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < m.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_months IS
  '0172/0185/0189/0225/0227/0235/0237/0239/0244: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (since 0237 the line''s own, sales_equipment_cards.supplier_additional_shift_amount; 0235 read the PO''s), read in that line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line with no amount, not an owned unit). Since 0239 the SUPPLIER side reads «ساعات المورد»: supplier_due, supplier_due_basic, supplier_due_additional (and so margin and supplier_due_total) and supplier_additional_missing use the supplier figures — the month''s supplier invoice line''s once it is on one (and then its frozen amount_basic / amount_additional, supplier_additional_missing false), else purchasing''s card_month_supplier_figures or the client''s plus what other units moved to the month («تعويض معدة اخرى»: the deducted_ figures of the rows whose target_card_month_id is the month), column by column; the client columns are unchanged; eighteen trailing columns supplier_hours, supplier_days, supplier_additional_hours, supplier_additional_days (those figures), supplier_figures_set (purchasing typed its own), supplier_figures_differ (any of the four differs from the client''s), supplier_figures_note, supplier_figures_updated_by, supplier_figures_updated_at, supplier_invoiced (on a supplier invoice), supplier_figures_reason («سبب الخصم»: fine | other_unit), supplier_transfer_target_month_id and supplier_transfer_target_code (the unit the deduction went to), supplier_received_hours, supplier_received_days, supplier_received_additional_hours, supplier_received_additional_days (what other units moved to it, NULL when nothing) and supplier_received_from (their codes). Nothing is stored. security_invoker. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row). 0252: presence_days of an Al-Azani card counts only the site visits the card holds (equipment_card_visits), not every visit of the unit in the company and project; every other card unchanged.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- sales_card_month_slots: latest 0244, the months of the card's visits.
CREATE OR REPLACE VIEW public.sales_card_month_slots
WITH (security_invoker = true)
AS
SELECT
  -- The slot (a stable id for a list row) and the record, when any.
  sc.card_id::text || ':' || to_char(g.month, 'YYYY-MM') AS slot_id,
  g.month,
  (m.id IS NOT NULL) AS recorded,
  m.id AS month_id,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
  sc.supplier_rate_unit,
  -- The amounts (NULL while not recorded).
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END (NULL figures while not
  -- recorded; display_status pending).
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    WHEN m.id IS NULL THEN 'pending'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(g.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).
  pn.note AS pending_note,
  -- 0232: the entry movement of the card, for the link on the unit code.
  sc.entry_log_id,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount
FROM public.sales_equipment_cards sc
CROSS JOIN LATERAL (
  SELECT s::date AS month
  FROM generate_series(
    -- 0189: the months of the card's VISIT — from the Saudi month of its
    -- entry (the month the card was created when the entry is not visible)
    -- to the smaller of the month of its exit and the current month.
    date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s
  WHERE sc.visits_count <= 1
  UNION
  -- 0252: a card of SEVERAL visits — the distinct union of each visit's
  -- months, from the month of its entry to the smaller of the month of its
  -- exit and the current month (a month between two visits is not one).
  SELECT s2::date
  FROM public.equipment_card_visits cv
  JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
  LEFT JOIN LATERAL (
    SELECT n.movement_type, n.recorded_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = lv.equipment_id
      AND n.movement_context = lv.movement_context
      AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) lx ON true
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s2
  WHERE sc.visits_count > 1
    AND cv.equipment_card_id = sc.card_id
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, g.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (g.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
    AND v.entry_at < ((g.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (g.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = sc.card_id
 AND h.month = g.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
-- 0232: a month without a record may carry a note of its own.
LEFT JOIN public.equipment_card_month_notes pn
  ON pn.equipment_card_id = sc.card_id
 AND pn.month = g.month
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = g.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(g.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN m.id IS NULL THEN NULL
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < g.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_month_slots IS
  '0172/0185/0189/0225/0227/0232/0235/0237/0239/0244: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id; since 0239 the supplier side reads «ساعات المورد» as in sales_card_months, with the same eighteen trailing columns supplier_hours … supplier_received_from after supplier_additional_missing (NULL figures and false marks while not recorded). Feeds the hours page''s project panel. security_invoker as sales_card_months. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row). 0252: the months of a card of SEVERAL visits (an Al-Azani card, equipment_card_visits) are the distinct union of each visit''s months (from the month of its entry to the smaller of the month of its exit and the current month); presence_days of an Al-Azani card counts only the visits it holds. A card of one visit (every supplier card) reads as before.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- H3. sales_hours_rows: latest 0235 (search_path reset by 0247: none here).
CREATE OR REPLACE FUNCTION public.sales_hours_rows(p_month date)
RETURNS TABLE (
  card_id uuid,
  equipment_id uuid,
  equipment_code text,
  company_id uuid,
  project_id uuid,
  company_name_ar text,
  company_name_en text,
  project_name_ar text,
  project_name_en text,
  month date,
  month_id uuid,
  status text,
  display_status text,
  rate_unit text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  basic_quantity numeric,
  additional_quantity numeric,
  effective_standard_hours integer,
  month_standard_hours integer,
  proposed_standard_hours integer,
  client_additional_pct numeric,
  client_due_basic numeric,
  client_due_additional numeric,
  client_due_total numeric,
  additional_pct_missing boolean,
  hold_reason_id uuid,
  hold_reason_code text,
  hold_reason_name_ar text,
  hold_reason_name_en text,
  usual_quantity numeric,
  quantity_unusual boolean,
  owned boolean,
  contractor_equipment_code text,
  client_additional_mode text,
  client_additional_amount numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH mo AS (
    SELECT date_trunc('month', p_month::timestamp)::date AS month
  )
  SELECT
    sc.card_id,
    sc.equipment_id,
    sc.equipment_code,
    sc.company_id,
    sc.project_id,
    sc.company_name_ar,
    sc.company_name_en,
    sc.project_name_ar,
    sc.project_name_en,
    mo.month,
    m.id,
    m.status,
    CASE
      WHEN m.status = 'invoiced' THEN 'invoiced'
      WHEN h.id IS NOT NULL THEN 'held'
      WHEN m.id IS NULL THEN 'pending'
      ELSE m.status
    END,
    sc.rate_unit,
    m.hours,
    m.days,
    m.additional_hours,
    m.additional_days,
    f.basic_qty,
    f.add_qty,
    f.std,
    pm.standard_hours,
    public.month_days_standard_hours(mo.month),
    sc.client_po_additional_shift_pct,
    nd.client_due_basic,
    nd.client_due_additional,
    CASE
      WHEN nd.client_due_basic IS NULL THEN NULL
      ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
    END,
    -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
    -- the contract's amount in mode amount.
    (COALESCE(f.add_qty, 0) > 0
     AND CASE
           WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
           ELSE sc.client_po_additional_shift_pct IS NULL
         END),
    h.reason_id,
    hr.code,
    hr.name_ar,
    hr.name_en,
    u.usual_quantity,
    (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5),
    (sc.equipment_ownership_status = 'alazani'),
    -- 0227: «ترقيم الشركة» of the card's entry movement, at the END.
    sc.contractor_equipment_code,
    -- 0235: the rental contract's way and fixed amount of
    -- «ايجار الدوام الاضافي», at the END.
    sc.client_po_additional_shift_mode,
    sc.client_additional_shift_amount
  FROM mo
  JOIN public.sales_equipment_cards sc
    ON date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
   AND LEAST(
         date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
         date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
       )::date >= mo.month
   -- 0252: a card of several visits touches the month only through one of
   -- its visits (a month between two visits is not one of its months).
   AND (
     sc.visits_count <= 1
     OR EXISTS (
       SELECT 1
       FROM public.equipment_card_visits cv
       JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
       LEFT JOIN LATERAL (
         SELECT n.movement_type, n.recorded_at
         FROM public.entry_exit_logs n
         WHERE n.equipment_id = lv.equipment_id
           AND n.movement_context = lv.movement_context
           AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
         ORDER BY n.recorded_at, n.id
         LIMIT 1
       ) lx ON true
       WHERE cv.equipment_card_id = sc.card_id
         AND date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
         AND LEAST(
               date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
               date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
             )::date >= mo.month
     )
   )
  LEFT JOIN public.equipment_card_months m
    ON m.equipment_card_id = sc.card_id
   AND m.month = mo.month
  LEFT JOIN public.equipment_card_month_holds h
    ON h.equipment_card_id = sc.card_id
   AND h.month = mo.month
  LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
  LEFT JOIN public.project_month_standard_hours pm
    ON pm.company_id = sc.company_id
   AND pm.project_id = sc.project_id
   AND pm.month = mo.month
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(mo.month)) AS std,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
  ) f
  CROSS JOIN LATERAL (
    SELECT
      public.card_month_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
      ) AS client_due_basic,
      -- 0235: by the contract's way — the percentage of the price (mode pct)
      -- or the contract's fixed amount read in the unit's price unit (mode
      -- amount), with the same unit, additional figures and standard hours.
      CASE
        WHEN m.id IS NULL THEN NULL
        WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
          sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
          m.additional_days
        )
        ELSE public.card_month_additional_due(
          sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
          m.additional_days, sc.client_po_additional_shift_pct
        )
      END AS client_due_additional
  ) nd
  LEFT JOIN LATERAL (
    SELECT round(avg(q.qty), 2) AS usual_quantity
    FROM (
      SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
      FROM public.equipment_card_months m2
      JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
      WHERE c2.equipment_id = sc.equipment_id
        AND m2.month < mo.month
      ORDER BY m2.month DESC
      LIMIT 3
    ) q
  ) u ON true
  WHERE mo.month IS NOT NULL
$$;

COMMENT ON FUNCTION public.sales_hours_rows(date) IS
  '0225/0227/0235: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual, owned and, since 0227, contractor_equipment_code («ترقيم الشركة» of the card''s entry); since 0235 the additional due and additional_pct_missing by the rental contract''s way (the percentage in mode pct, the contract''s fixed amount in mode amount) and two trailing columns client_additional_mode and client_additional_amount. The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention. 0247: no SET search_path (inlinable). 0252: a card of several visits (an Al-Azani card) touches a month only when one of its visits does; a card of one visit as before.';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- H4. foreman_hours_slots: latest 0251.
CREATE OR REPLACE FUNCTION public.foreman_hours_slots(p_month date)
RETURNS TABLE (
  card_id uuid,
  month date,
  month_id uuid,
  updated_at timestamptz,
  foreman_status text,
  status text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  note text,
  foreman_hours numeric,
  foreman_days numeric,
  foreman_additional_hours numeric,
  foreman_additional_days numeric,
  foreman_entered_at timestamptz,
  return_reason text,
  returned_at timestamptz,
  card_rate_unit text,
  equipment_id uuid,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  equipment_chassis_number text,
  contractor_equipment_code text,
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  entry_at timestamptz,
  exit_at timestamptz,
  status_rank integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH params AS (
    SELECT
      date_trunc('month', p_month::timestamp)::date AS month,
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date AS current_month,
      auth.uid() AS uid
  ),
  cards AS (
    SELECT
      c.id AS card_id,
      c.equipment_id,
      c.company_id,
      c.project_id,
      c.rate_unit,
      c.created_at,
      el.recorded_at AS entry_at,
      el.contractor_equipment_code,
      -- 0252: for a card of several visits the exit of its latest visit.
      CASE
        WHEN vc.visits_count > 1 THEN vs.last_exit_at
        WHEN nx.movement_type = 'exit' THEN nx.recorded_at
      END AS exit_at,
      vc.visits_count
    FROM params pr
    JOIN public.equipment_cards c
      ON public.foreman_card_allowed(pr.uid, c.company_id, c.project_id)
    LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
    LEFT JOIN LATERAL (
      SELECT n.movement_type, n.recorded_at
      FROM public.entry_exit_logs n
      WHERE el.id IS NOT NULL
        AND n.equipment_id = el.equipment_id
        AND n.movement_context = el.movement_context
        AND (n.recorded_at, n.id) > (el.recorded_at, el.id)
      ORDER BY n.recorded_at, n.id
      LIMIT 1
    ) nx ON true
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS visits_count
      FROM public.equipment_card_visits cv
      WHERE cv.equipment_card_id = c.id
    ) vc
    LEFT JOIN LATERAL (
      SELECT CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END AS last_exit_at
      FROM public.equipment_card_visits cv
      JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
      LEFT JOIN LATERAL (
        SELECT n.movement_type, n.recorded_at
        FROM public.entry_exit_logs n
        WHERE n.equipment_id = lv.equipment_id
          AND n.movement_context = lv.movement_context
          AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
        ORDER BY n.recorded_at, n.id
        LIMIT 1
      ) lx ON true
      WHERE vc.visits_count > 1
        AND cv.equipment_card_id = c.id
      ORDER BY lv.recorded_at DESC, lv.id DESC
      LIMIT 1
    ) vs ON true
    WHERE c.company_id IN (
      SELECT pc.company_id FROM public.profile_companies pc WHERE pc.profile_id = pr.uid
    )
  )
  SELECT
    k.card_id,
    pr.month,
    m.id AS month_id,
    m.updated_at,
    fs.foreman_status,
    m.status,
    m.hours,
    m.days,
    m.additional_hours,
    m.additional_days,
    COALESCE(m.note, pn.note) AS note,
    m.foreman_hours,
    m.foreman_days,
    m.foreman_additional_hours,
    m.foreman_additional_days,
    m.foreman_entered_at,
    m.return_reason,
    m.returned_at,
    k.rate_unit AS card_rate_unit,
    k.equipment_id,
    e.code AS equipment_code,
    e.type AS equipment_type,
    e.plate_number AS equipment_plate_number,
    e.chassis_number AS equipment_chassis_number,
    k.contractor_equipment_code,
    k.company_id,
    co.name_ar AS company_name_ar,
    co.name_en AS company_name_en,
    k.project_id,
    pj.name_ar AS project_name_ar,
    pj.name_en AS project_name_en,
    k.entry_at,
    k.exit_at,
    CASE fs.foreman_status
      WHEN 'returned' THEN 1
      WHEN 'pending' THEN 2
      WHEN 'review' THEN 3
      ELSE 4
    END AS status_rank
  FROM params pr
  JOIN cards k ON true
  JOIN public.equipment e ON e.id = k.equipment_id
  JOIN public.companies co ON co.id = k.company_id
  JOIN public.projects pj ON pj.id = k.project_id
  LEFT JOIN public.equipment_card_months m
    ON m.equipment_card_id = k.card_id
   AND m.month = pr.month
  LEFT JOIN public.equipment_card_month_notes pn
    ON pn.equipment_card_id = k.card_id
   AND pn.month = pr.month
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN m.id IS NULL THEN 'pending'
      WHEN m.status = 'draft' AND m.return_reason IS NOT NULL THEN 'returned'
      WHEN m.status = 'draft' THEN 'pending'
      WHEN m.status = 'under_review' THEN 'review'
      ELSE 'approved'
    END AS foreman_status
  ) fs
  WHERE pr.month <= pr.current_month
    AND pr.month >= date_trunc('month', COALESCE(k.entry_at, k.created_at) AT TIME ZONE 'Asia/Riyadh')::date
    AND pr.month <= date_trunc('month', COALESCE(k.exit_at, now()) AT TIME ZONE 'Asia/Riyadh')::date
    -- 0252: a month between two visits of a card is not one of its months.
    AND (k.visits_count <= 1 OR public.card_month_in_visits(k.card_id, pr.month))
$$;

COMMENT ON FUNCTION public.foreman_hours_slots(date) IS
  '0251: the unit-months of one Saudi month inside the CALLER''s assignments (foreman_card_allowed), by the visit rule of sales_card_month_slots, with the record''s figures, note (the pending note of 0232 when the month has no record), the foreman''s stamp and figures, the return and foreman_status (pending | returned | review | approved), and the unit''s facts. No price, no due. Internal: the three foreman readers call it after the key''s gate. 0252: a card of several visits (an Al-Azani card) has the months of its visits only (exit_at = its latest visit''s exit); a card of one visit as before.';

REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;

-- H5. card_visit_months: latest 0225.
CREATE OR REPLACE FUNCTION public.card_visit_months(
  p_card_id uuid,
  OUT month_from date,
  OUT month_to date
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_entry_log_id uuid;
  v_card_created_at timestamptz;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_next_type text;
  v_next_at timestamptz;
BEGIN
  SELECT c.entry_log_id, c.created_at INTO v_entry_log_id, v_card_created_at
  FROM public.equipment_cards c
  WHERE c.id = p_card_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.id = v_entry_log_id;
  IF FOUND THEN
    month_from := date_trunc('month', v_entry.recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    SELECT n.movement_type, n.recorded_at INTO v_next_type, v_next_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = v_entry.equipment_id
      AND n.movement_context = v_entry.movement_context
      AND (n.recorded_at, n.id) > (v_entry.recorded_at, v_entry.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1;
    IF FOUND AND v_next_type = 'exit' THEN
      month_to := date_trunc('month', v_next_at AT TIME ZONE 'Asia/Riyadh')::date;
    END IF;
  ELSE
    month_from := date_trunc('month', v_card_created_at AT TIME ZONE 'Asia/Riyadh')::date;
  END IF;

  -- 0252: a card of several visits (an Al-Azani card) runs to the exit of
  -- its LATEST visit (NULL while that one is open); the months between two
  -- visits are refused by the trigger guard_card_month_in_visits.
  IF (SELECT count(*) FROM public.equipment_card_visits cv WHERE cv.equipment_card_id = p_card_id) > 1 THEN
    month_to := NULL;
    SELECT CASE
             WHEN lx.movement_type = 'exit'
               THEN date_trunc('month', lx.recorded_at AT TIME ZONE 'Asia/Riyadh')::date
           END
    INTO month_to
    FROM public.equipment_card_visits cv
    JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
    LEFT JOIN LATERAL (
      SELECT n.movement_type, n.recorded_at
      FROM public.entry_exit_logs n
      WHERE n.equipment_id = lv.equipment_id
        AND n.movement_context = lv.movement_context
        AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
      ORDER BY n.recorded_at, n.id
      LIMIT 1
    ) lx ON true
    WHERE cv.equipment_card_id = p_card_id
    ORDER BY lv.recorded_at DESC, lv.id DESC
    LIMIT 1;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.card_visit_months(uuid) IS
  '0225: the Saudi months of a card''s VISIT (the 0189 rule): month_from = the month of its entry (the month the card was created when the entry row is gone), month_to = the month of the exit that closes the entry (the unit''s next movement in the entry''s context by (recorded_at, id)), NULL while inside. Internal; not callable by clients. 0252: for a card of several visits (an Al-Azani card) month_to is the month of the exit of its LATEST visit (NULL while it is open); the months between two visits are refused by the trigger guard_card_month_in_visits.';

REVOKE ALL ON FUNCTION public.card_visit_months(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.guard_card_month_in_visits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.equipment_card_id IS NOT DISTINCT FROM OLD.equipment_card_id
     AND NEW.month IS NOT DISTINCT FROM OLD.month THEN
    RETURN NEW;
  END IF;

  -- Only a card of several visits: a card of one visit is checked by the
  -- writers (card_visit_months) exactly as before.
  IF (SELECT count(*) FROM public.equipment_card_visits v WHERE v.equipment_card_id = NEW.equipment_card_id) > 1
     AND NOT public.card_month_in_visits(NEW.equipment_card_id, NEW.month) THEN
    RAISE EXCEPTION 'month_outside_card'
      USING ERRCODE = '55000',
            DETAIL = COALESCE(
              (SELECT e.code
               FROM public.equipment_cards c
               JOIN public.equipment e ON e.id = c.equipment_id
               WHERE c.id = NEW.equipment_card_id),
              NEW.equipment_card_id::text
            ),
            HINT = 'The month lies between two visits of the card: the unit was not inside then.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_card_month_in_visits() IS
  '0252: BEFORE INSERT / UPDATE OF equipment_card_id, month trigger function of equipment_card_months, equipment_card_month_holds and equipment_card_month_notes — for a card that holds SEVERAL visits (an Al-Azani card) the month must be covered by one of them (card_month_in_visits), else month_outside_card (55000, DETAIL = the unit code): a month between two visits is not a month of the card. A card of one visit is left to the writers'' own check (card_visit_months), unchanged. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_card_month_in_visits() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_card_months_in_visits
  BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public.equipment_card_months
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_in_visits();

CREATE TRIGGER equipment_card_month_holds_in_visits
  BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public.equipment_card_month_holds
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_in_visits();

CREATE TRIGGER equipment_card_month_notes_in_visits
  BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public.equipment_card_month_notes
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_in_visits();

-- ===========================================================================
-- I. «فصل في كرت جديد»
-- ===========================================================================
CREATE FUNCTION public.split_equipment_card(
  p_card_id uuid,
  p_entry_log_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card public.equipment_cards%ROWTYPE;
  v_entry public.entry_exit_logs%ROWTYPE;
  v_first_id uuid;
  v_moved uuid[];
  v_kept uuid[];
  v_months date[];
  v_invoiced text;
  v_new_id uuid;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_card_id IS NULL OR p_entry_log_id IS NULL THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;

  -- The card row first, then the unit's key.
  SELECT * INTO v_card
  FROM public.equipment_cards c
  WHERE c.id = p_card_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_card' USING ERRCODE = '22023';
  END IF;
  IF NOT public.equipment_card_is_alazani(p_card_id) THEN
    RAISE EXCEPTION 'card_split_not_alazani'
      USING ERRCODE = '55000',
            HINT = 'Only the card of an Al-Azani unit holds several visits.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_card.equipment_id::text, 0));

  SELECT l.* INTO v_entry
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id
    AND v.entry_log_id = p_entry_log_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_split_visit_not_on_card'
      USING ERRCODE = '55000',
            HINT = 'The visit is not on this card.';
  END IF;

  SELECT l.id INTO v_first_id
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id
  ORDER BY l.recorded_at, l.id
  LIMIT 1;
  IF v_first_id = p_entry_log_id OR v_card.entry_log_id = p_entry_log_id THEN
    RAISE EXCEPTION 'card_split_first_visit'
      USING ERRCODE = '55000',
            HINT = 'The first visit of a card stays on it.';
  END IF;

  -- This visit and every later one move; the earlier ones stay.
  SELECT
    COALESCE(array_agg(l.id ORDER BY l.recorded_at, l.id)
      FILTER (WHERE (l.recorded_at, l.id) >= (v_entry.recorded_at, v_entry.id)), ARRAY[]::uuid[]),
    COALESCE(array_agg(l.id ORDER BY l.recorded_at, l.id)
      FILTER (WHERE (l.recorded_at, l.id) < (v_entry.recorded_at, v_entry.id)), ARRAY[]::uuid[])
  INTO v_moved, v_kept
  FROM public.equipment_card_visits v
  JOIN public.entry_exit_logs l ON l.id = v.entry_log_id
  WHERE v.equipment_card_id = p_card_id;

  -- A month moves when it is a month of a moved visit and of no visit that
  -- stays («الشهر المشترك يبقى على الكرت القديم»).
  SELECT COALESCE(array_agg(x.month ORDER BY x.month), ARRAY[]::date[])
  INTO v_months
  FROM (
    SELECT s.month FROM public.site_visits_months(v_moved) AS s(month)
    EXCEPT
    SELECT k.month FROM public.site_visits_months(v_kept) AS k(month)
  ) x;

  -- The month records that move, locked (the card first, then its months).
  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.equipment_card_id = p_card_id
    AND m.month = ANY (v_months)
  ORDER BY m.id
  FOR UPDATE;

  -- An invoiced month does not move (sales or supplier invoice).
  SELECT string_agg(DISTINCT to_char(x.month, 'YYYY-MM'), ', ' ORDER BY to_char(x.month, 'YYYY-MM'))
  INTO v_invoiced
  FROM (
    SELECT m.month
    FROM public.equipment_card_months m
    WHERE m.equipment_card_id = p_card_id
      AND m.month = ANY (v_months)
      AND (
        m.status = 'invoiced'
        OR EXISTS (SELECT 1 FROM public.sales_invoice_lines il WHERE il.card_month_id = m.id)
        OR EXISTS (SELECT 1 FROM public.supplier_invoice_lines sl WHERE sl.card_month_id = m.id)
      )
    UNION
    SELECT il.month
    FROM public.sales_invoice_lines il
    WHERE il.equipment_card_id = p_card_id
      AND il.month = ANY (v_months)
    UNION
    SELECT sl.month
    FROM public.supplier_invoice_lines sl
    WHERE sl.equipment_card_id = p_card_id
      AND sl.month = ANY (v_months)
  ) x;
  IF v_invoiced IS NOT NULL THEN
    RAISE EXCEPTION 'card_split_month_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_invoiced,
            HINT = 'A month of the visits to split is invoiced; it cannot move to a new card.';
  END IF;

  -- The new card: same unit, company and project, the moved first visit,
  -- the table's defaults (draft pricing, rate_unit month, 260 hours).
  INSERT INTO public.equipment_cards (
    equipment_id, company_id, project_id, created_by, entry_log_id
  ) VALUES (
    v_card.equipment_id, v_card.company_id, v_card.project_id,
    (SELECT p.id FROM public.profiles p WHERE p.id = auth.uid()), p_entry_log_id
  )
  RETURNING id INTO v_new_id;

  -- The visits first (the month trigger reads them), then the months.
  UPDATE public.equipment_card_visits v
  SET equipment_card_id = v_new_id
  WHERE v.equipment_card_id = p_card_id
    AND v.entry_log_id = ANY (v_moved);

  UPDATE public.equipment_card_months m
  SET equipment_card_id = v_new_id
  WHERE m.equipment_card_id = p_card_id
    AND m.month = ANY (v_months);

  UPDATE public.equipment_card_month_holds h
  SET equipment_card_id = v_new_id
  WHERE h.equipment_card_id = p_card_id
    AND h.month = ANY (v_months);

  UPDATE public.equipment_card_month_notes n
  SET equipment_card_id = v_new_id
  WHERE n.equipment_card_id = p_card_id
    AND n.month = ANY (v_months);

  PERFORM public.record_equipment_card_event(
    p_card_id,
    'card_split',
    jsonb_build_object('new_card_id', v_new_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb(v_months))
  );
  PERFORM public.record_equipment_card_event(
    v_new_id,
    'card_split',
    jsonb_build_object('from_card_id', p_card_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb(v_months))
  );

  RETURN v_new_id;
END;
$$;

COMMENT ON FUNCTION public.split_equipment_card(uuid, uuid) IS
  '0252 (owner 2026-12-16, «فصل في كرت جديد», approved in Figma; «الشهر المشترك يبقى على الكرت القديم»): moves a visit of an AL-AZANI card (card_split_not_alazani) and every later visit ((recorded_at, id) order) to a NEW card of the same unit, company and project (entry_log_id = the moved first entry; draft pricing, no client or supplier line, the default unit). The entry must be a visit of the card (card_split_visit_not_on_card) and not its first (card_split_first_visit); invalid_card for an unknown or NULL card / entry. A month moves — with its month record, hold and pending note — when it is a month of a moved visit and of no visit that stays; refused when such a month is invoiced or on a sales or supplier invoice line (card_split_month_invoiced, DETAIL = the months YYYY-MM). Locks the card row, then the unit''s advisory key, then the month records. Events card_split {new_card_id, entry_log_id, months} on the old card and {from_card_id, entry_log_id, months} on the new one. Returns the new card''s id. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.split_equipment_card(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.split_equipment_card(uuid, uuid) TO authenticated;

-- ===========================================================================
-- J. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_def text;
  v_token text;
  v_missing integer;
BEGIN
  -- Every old column of the four views keeps its name, type and place.
  SELECT count(*) INTO v_missing
  FROM m0252_view_cols b
  WHERE NOT EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = b.table_name
      AND c.ordinal_position = b.ordinal_position
      AND c.column_name = b.column_name
      AND c.data_type = b.data_type
  );
  IF v_missing > 0 THEN
    RAISE EXCEPTION '0252: % view column(s) changed', v_missing;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = 'sales_equipment_cards'
      AND c.column_name = 'visits_count'
      AND c.ordinal_position = (SELECT max(b.ordinal_position) + 1 FROM m0252_view_cols b
                                WHERE b.table_name = 'sales_equipment_cards')
  ) THEN
    RAISE EXCEPTION '0252: sales_equipment_cards.visits_count is not the new last column';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name IN ('sales_card_months', 'sales_card_month_slots', 'purchasing_site_visits'))
     <> (SELECT count(*) FROM m0252_view_cols b
         WHERE b.table_name IN ('sales_card_months', 'sales_card_month_slots', 'purchasing_site_visits')) THEN
    RAISE EXCEPTION '0252: a month view or purchasing_site_visits gained or lost a column';
  END IF;

  -- Every card's first visit has its row; every Al-Azani site entry a card.
  IF EXISTS (
    SELECT 1
    FROM public.equipment_cards c
    WHERE c.entry_log_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.equipment_card_visits v WHERE v.entry_log_id = c.entry_log_id)
  ) THEN
    RAISE EXCEPTION '0252: a card''s first visit has no row';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.entry_exit_logs l
    JOIN public.equipment e ON e.id = l.equipment_id
    WHERE e.ownership_status = 'alazani'
      AND l.movement_type = 'entry'
      AND l.movement_context = 'site'
      AND l.company_id IS NOT NULL
      AND l.project_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.equipment_card_visits v WHERE v.entry_log_id = l.id)
  ) THEN
    RAISE EXCEPTION '0252: an Al-Azani site entry holds no card';
  END IF;

  -- The triggers.
  FOREACH v_token IN ARRAY ARRAY[
    'entry_exit_logs_alazani_card', 'entry_exit_logs_alazani_card_moved',
    'equipment_cards_first_visit', 'equipment_card_months_in_visits',
    'equipment_card_month_holds_in_visits', 'equipment_card_month_notes_in_visits'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = v_token AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION '0252: trigger % is missing', v_token;
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = 'public.equipment_cards'::regclass
      AND t.tgname = 'equipment_cards_updated_at'
      AND t.tgenabled <> 'D'
  ) THEN
    RAISE EXCEPTION '0252: equipment_cards_updated_at is not enabled again';
  END IF;

  -- The re-created functions carry their 0252 lines.
  v_def := pg_get_functiondef('public.guard_movement_with_po()'::regprocedure);
  IF strpos(v_def, 'card_has_other_visits') = 0 OR strpos(v_def, 'equipment_card_visits') = 0
     OR strpos(v_def, 'app.movement_po_cascade') = 0 THEN
    RAISE EXCEPTION '0252: guard_movement_with_po lacks its 0252 rules';
  END IF;
  v_def := pg_get_functiondef('public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)'::regprocedure);
  IF strpos(v_def, 'alazani_card_only') = 0 THEN
    RAISE EXCEPTION '0252: add_supplier_po_equipment does not refuse an Al-Azani unit';
  END IF;
  v_def := pg_get_functiondef('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)'::regprocedure);
  IF strpos(v_def, 'alazani_card_only') = 0 THEN
    RAISE EXCEPTION '0252: create_supplier_po does not refuse the Al-Azani owner class';
  END IF;
  v_def := pg_get_functiondef('public.approve_equipment_card_pricing(uuid)'::regprocedure);
  IF strpos(v_def, 'equipment_card_is_alazani') = 0 OR strpos(v_def, 'card_pricing_no_supplier_line') = 0 THEN
    RAISE EXCEPTION '0252: approve_equipment_card_pricing lacks the Al-Azani path';
  END IF;
  v_def := pg_get_functiondef('public.guard_client_line_rate_unit()'::regprocedure);
  IF strpos(v_def, 'equipment_cards') = 0 OR strpos(v_def, 'card_price_unit_from_supplier') = 0 THEN
    RAISE EXCEPTION '0252: guard_client_line_rate_unit lacks the Al-Azani unit';
  END IF;
  -- sales_hours_rows stays inlinable (0247): invoker and no SET.
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = 'public.sales_hours_rows(date)'::regprocedure
      AND (p.prosecdef OR p.proconfig IS NOT NULL)
  ) THEN
    RAISE EXCEPTION '0252: sales_hours_rows must stay SECURITY INVOKER without SET';
  END IF;
  -- Only the split is callable by clients among the new functions.
  FOREACH v_token IN ARRAY ARRAY[
    'public.alazani_card_for_entry(uuid)', 'public.card_company_number(text)',
    'public.equipment_card_is_alazani(uuid)', 'public.site_visits_months(uuid[])',
    'public.card_month_in_visits(uuid, date, uuid)', 'public.guard_card_month_in_visits()',
    'public.alazani_card_on_site_entry()', 'public.link_equipment_card_first_visit()'
  ] LOOP
    IF has_function_privilege('authenticated', v_token, 'EXECUTE')
       OR has_function_privilege('anon', v_token, 'EXECUTE') THEN
      RAISE EXCEPTION '0252: % is callable by a client', v_token;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.split_equipment_card(uuid, uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.split_equipment_card(uuid, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0252: split_equipment_card grants are wrong';
  END IF;
END;
$$;

DROP TABLE m0252_view_cols;
DROP TABLE m0252_cards_before;

NOTIFY pgrst, 'reload schema';
