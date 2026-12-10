-- ===========================================================================
-- 0238: the admin edit of a project ENTRY moves its PO, its card and its
-- rental contract with it
-- ===========================================================================
-- Owner decision 2026-12-10 («انا ابغى التعديل يكون مسموح لكن ظهور التحذير
-- بيحد من الاخطاء. مثلا تاريخ الحركة, المشرف, المشروع الترقيم السائق: هذي
-- اسمح بتغييرها بعد ظهور رسالة التأكيد, حتى لو عليها امر شراء, او كرت,
-- والتعديل مفروض ينعكس عليهم كلهم»). Until now the lock of 0193 / 0194
-- (entry_exit_logs_po_guard, guard_movement_with_po) refused every change of
-- the unit, company, project or Saudi day of an entry whose equipment card
-- sits on a supplier PO line or a rental-contract line (movement_on_po). The
-- screen now asks first (the warning of ee6d408 on every save); this file
-- lets the ONE admin path through and makes the documents follow.
--
-- Only admin_update_movement opens. The trigger keeps refusing every other
-- path (a raw statement, any other function), DELETE stays locked, and a
-- change of type / context is never made by the admin edit.
--
-- A. guard_movement_with_po(): the 0194 body VERBATIM except the day clause:
--    a change of the entry's Saudi day with a card on a supplier PO line is
--    still refused, unless the transaction-local marker
--    app.movement_po_cascade equals '<this movement id>@<epoch of the new
--    recorded_at>'. Only admin_update_movement sets it, right before its own
--    UPDATE of the row, and clears it right after. The unit / company /
--    project rule is unchanged: it passes because the cascade has already
--    moved the cards on a PO to the new row (the 0230 order). The marker
--    cannot be set from outside: PostgREST exposes the functions of the
--    public schema only (set_config lives in pg_catalog), every request is
--    its own transaction, and no function of public sets a configuration
--    name taken from its caller (the names in use: app.movement_delete,
--    app.movement_excel_import, app.equipment_code_change_reason,
--    app.past_site_visit, now app.movement_po_cascade).
-- B. admin_update_movement(...ten arguments...): the 0195 body VERBATIM plus
--    one block before the UPDATE of the row (the cascade), the marker around
--    that UPDATE, and new DECLARE lines. On a project ENTRY whose card sits
--    on a supplier PO line or a contract line, when the unit, company,
--    project or Saudi day changes, under the advisory key(s) and the row
--    locks it already holds, then the cards (FOR UPDATE, id order), then the
--    supplier POs and the contracts (FOR UPDATE, id order):
--    refusals, before anything is written (55000, DETAIL = the numbers):
--      movement_invoiced          — a unit, company or project change while
--                                   the card has an invoiced month or an
--                                   invoice line (sales_invoice_lines keeps
--                                   the unit, company and project; for a
--                                   company / project change also an invoice
--                                   line of the contract). DETAIL = invoice
--                                   numbers.
--      movement_po_shared         — a company or project change while a
--                                   supplier PO of the card carries another
--                                   unit. DETAIL = PO numbers.
--      movement_contract_shared   — the same for a rental contract. DETAIL =
--                                   the contracts' internal numbers (RC…).
--      movement_po_other_supplier — a unit change to a unit that is not of
--                                   the PO's supplier or owner class (the
--                                   0138 rule of add_supplier_po_equipment).
--                                   DETAIL = PO numbers.
--      movement_card_months_outside — a day change that leaves a recorded
--                                   month of the card before the new entry
--                                   month (card_visit_months starts the
--                                   visit at the entry's month; the exit is
--                                   not moved). DETAIL = the months YYYY-MM.
--    then, in this order:
--      1. each supplier PO: company / project follow (the PO carries this
--         card only, guaranteed by movement_po_shared); start_date follows a
--         day change only when the PO has ONE line and started on the old
--         entry day; the approval status is never touched. One
--         supplier_po_events row 'updated' (reason movement_edited, old and
--         new company, project, start date, unit and entry day; old = new
--         notes, the 0230 shape) per PO that changed or whose unit changed,
--         actor auth.uid().
--      2. the lines: supplier_po_equipment / client_po_equipment store no
--         unit (they name the card), so nothing to write.
--      3. each rental contract: company / project follow (one card only,
--         no invoice: guaranteed above). One client_po_events row 'updated'
--         (record_client_po_event: actor and name) per contract that
--         changed or whose unit changed.
--      4. the cards of the entry: unit, company, project = the new row.
--         equipment_card_events has no event type for it (its CHECK list);
--         the card's PO and contract events and the movement audit record
--         the change, as for a card on no PO that follows its movement.
--      5. the movement (the guard passes: the cards match; the day by the
--         marker), then its pair exit as before.
--    updated_at moves on the rows that really change (their triggers).
--    Driver, supervisor and the company numbering (contractor_equipment_code)
--    are not copied by any PO, card or contract table: the readers take them
--    from the movement, so they follow by themselves.
-- C. The comments of both functions gain one 0238 sentence; SECURITY
--    DEFINER, search_path, REVOKE / GRANT as live.
-- D. A closing guard, then NOTIFY pgrst.
--
-- Rollout: apply together with the push of the screens. Between the apply
-- and the push the LIVE dialog sends an edit of the unit, company, project
-- or day of such an entry WITHOUT its question (movementEditHitsPoLock), and
-- that edit now passes; the new refusals show its generic failure. Plain $$
-- quoting.
-- ===========================================================================

-- ===========================================================================
-- A. guard_movement_with_po: 0194 verbatim, the day clause honours the marker
-- ===========================================================================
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
  -- workshop row, most entries).
  IF NOT EXISTS (
    SELECT 1 FROM public.equipment_cards c WHERE c.entry_log_id = OLD.id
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
  ORDER BY c.id
  FOR UPDATE;

  -- The PO numbers of the movement's cards: supplier first, then client.
  SELECT NULLIF(concat_ws(', ',
    (SELECT string_agg(DISTINCT sp.po_number, ', ' ORDER BY sp.po_number)
     FROM public.equipment_cards c
     JOIN public.supplier_po_equipment sl ON sl.equipment_card_id = c.id
     JOIN public.supplier_pos sp ON sp.id = sl.supplier_po_id
     WHERE c.entry_log_id = OLD.id),
    (SELECT string_agg(DISTINCT cp.po_number, ', ' ORDER BY cp.po_number)
     FROM public.equipment_cards c
     JOIN public.client_po_equipment cl ON cl.equipment_card_id = c.id
     JOIN public.client_pos cp ON cp.id = cl.client_po_id
     WHERE c.entry_log_id = OLD.id)
  ), '')
  INTO v_numbers;

  IF TG_OP = 'DELETE' THEN
    IF v_numbers IS NOT NULL THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = v_numbers,
              HINT = 'The unit of this movement sits on a purchase order; remove it from the PO first.';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      JOIN public.equipment_card_months m ON m.equipment_card_id = c.id
      WHERE c.entry_log_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = 'card months',
              HINT = 'The card of this movement has recorded months; delete them first.';
    END IF;
    -- Cards on no PO and without months: they go with their visit (their
    -- equipment_card_events cascade).
    DELETE FROM public.equipment_cards c WHERE c.entry_log_id = OLD.id;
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
        WHERE c.entry_log_id = OLD.id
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

  -- The cards on NO PO follow the movement.
  IF NOT v_site_entry THEN
    IF EXISTS (
      SELECT 1
      FROM public.equipment_cards c
      JOIN public.equipment_card_months m ON m.equipment_card_id = c.id
      WHERE c.entry_log_id = OLD.id
        AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id)
    ) THEN
      RAISE EXCEPTION 'movement_on_po'
        USING ERRCODE = '55000',
              DETAIL = 'card months',
              HINT = 'The card of this movement has recorded months; delete them first.';
    END IF;
    DELETE FROM public.equipment_cards c
    WHERE c.entry_log_id = OLD.id
      AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id);
  ELSE
    UPDATE public.equipment_cards c
    SET equipment_id = NEW.equipment_id,
        company_id = NEW.company_id,
        project_id = NEW.project_id
    WHERE c.entry_log_id = OLD.id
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
  '0193/0194 (owner 2026-11-12, «حلو قفل الحركة, اعتمده»): BEFORE UPDATE OR DELETE trigger function of entry_exit_logs. A movement whose card (equipment_cards.entry_log_id) sits on a supplier or client PO cannot be deleted, nor change its unit, company, project, type or context unless the cards on a PO already match the new row: movement_on_po (55000), DETAIL = the PO numbers (supplier, then client). Its Saudi day cannot change while a card of it sits on a SUPPLIER PO line (0194: the PO start date is free, so it no longer vouches for the day); a card only on a client PO lets the day change. A card on no PO follows the movement (unit, company, project), or is deleted with it / when the row stops being a site entry; one with month records refuses (movement_on_po, DETAIL card months). Any other update returns at once. 0238: the day rule lets through the one update admin_update_movement marks (app.movement_po_cascade = this movement id @ the epoch of its new recorded_at, set and cleared around that update) after it moved the POs, contracts and cards of the entry; DELETE and every other path are unchanged.';

REVOKE ALL ON FUNCTION public.guard_movement_with_po() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. admin_update_movement: 0195 verbatim plus the 0238 cascade
-- ===========================================================================
-- admin_update_movement: latest 0195 (ten arguments), same signature.
CREATE OR REPLACE FUNCTION public.admin_update_movement(
  p_movement_id uuid,
  p_equipment_id uuid,
  p_supervisor_id uuid,
  p_recorded_at timestamptz,
  p_company_id uuid,
  p_project_id uuid,
  p_contractor_equipment_code text,
  p_driver_id uuid DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_exit_purpose text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_log public.entry_exit_logs;
  v_pair public.entry_exit_logs;
  v_adjacent_id uuid;
  v_adjacent_type text;
  v_driver_name text;
  v_driver_changed boolean := false;
  v_has_later boolean;
  v_code text;
  v_notes text;
  v_old_before integer;
  v_new_before integer;
  v_old_after integer;
  v_new_after integer;
  -- 0238: the cascade of an entry on a PO / contract.
  v_old_day date;
  v_new_day date;
  v_unit_changed boolean := false;
  v_place_changed boolean := false;
  v_day_changed boolean := false;
  v_cascade boolean := false;
  v_cards uuid[];
  v_spos uuid[];
  v_cpos uuid[];
  v_spo public.supplier_pos;
  v_cpo public.client_pos;
  v_doc_numbers text;
  v_doc_company uuid;
  v_doc_project uuid;
  v_doc_start date;
  v_old_code text;
  v_new_code text;
BEGIN
  -- Fail closed: no session, no profile or a non-admin role is rejected.
  IF auth.uid() IS NULL OR NOT public.has_permission('movements.edit_delete') THEN
    RAISE EXCEPTION 'admin_required'
      USING ERRCODE = '42501',
            HINT = 'Only an administrator may edit a movement.';
  END IF;

  SELECT l.* INTO v_log
  FROM public.entry_exit_logs l
  WHERE l.id = p_movement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'movement_not_found'
      USING HINT = 'No movement matches this identifier.';
  END IF;

  IF p_equipment_id IS NULL OR p_supervisor_id IS NULL OR p_recorded_at IS NULL THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF p_recorded_at > now() THEN
    RAISE EXCEPTION 'future_time';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.equipment e WHERE e.id = p_equipment_id)
     OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_supervisor_id) THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;
  IF v_log.movement_context = 'site' AND (p_company_id IS NULL OR p_project_id IS NULL) THEN
    RAISE EXCEPTION 'invalid_payload';
  END IF;

  v_code := NULLIF(btrim(p_contractor_equipment_code), '');
  IF v_log.movement_context = 'site'
     AND v_code IS DISTINCT FROM v_log.contractor_equipment_code
     AND char_length(v_code) > 50 THEN
    RAISE EXCEPTION 'contractor_code_too_long'
      USING HINT = 'The contractor equipment code is limited to 50 characters.';
  END IF;

  -- NULL keeps the stored note; an empty value clears it.
  IF p_notes IS NULL THEN
    v_notes := v_log.notes;
  ELSE
    v_notes := NULLIF(btrim(p_notes), '');
    IF v_notes IS NOT NULL AND char_length(v_notes) > 1000 THEN
      RAISE EXCEPTION 'movement_notes_too_long'
        USING HINT = 'The note is limited to 1000 characters.';
    END IF;
  END IF;

  -- 0186: the purpose of a SITE exit. NULL keeps the stored purpose; any
  -- other row (an entry, a workshop movement) never carries one.
  IF p_exit_purpose IS NOT NULL THEN
    IF v_log.movement_context IS DISTINCT FROM 'site'
       OR v_log.movement_type IS DISTINCT FROM 'exit' THEN
      RAISE EXCEPTION 'exit_purpose_not_allowed'
        USING ERRCODE = '22023',
              HINT = 'Only a project (site) exit carries an exit purpose.';
    END IF;
    IF p_exit_purpose NOT IN ('maintenance', 'work_completed') THEN
      RAISE EXCEPTION 'invalid_exit_purpose'
        USING ERRCODE = '22023',
              HINT = 'The exit purpose is maintenance or work_completed.';
    END IF;
  END IF;

  -- EXACTLY the key of enforce_movement_sequence(): one lock per equipment,
  -- no context suffix. When the equipment changes both locks are taken in
  -- ascending uuid order, so two concurrent corrections cannot deadlock.
  IF p_equipment_id = v_log.equipment_id THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_log.equipment_id::text, 0));
  ELSIF p_equipment_id < v_log.equipment_id THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(v_log.equipment_id::text, 0));
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended(v_log.equipment_id::text, 0));
    PERFORM pg_advisory_xact_lock(hashtextextended(p_equipment_id::text, 0));
  END IF;

  -- Baseline of the sequence of both equipments (0195: per context plus the
  -- nesting rule, movement_sequence_violations), under the locks.
  v_old_before := public.movement_sequence_violations(v_log.equipment_id);
  IF p_equipment_id = v_log.equipment_id THEN
    v_new_before := v_old_before;
  ELSE
    v_new_before := public.movement_sequence_violations(p_equipment_id);
  END IF;

  -- Resolve the existing visit pair before changing time/equipment. 0195:
  -- the pair is the SAME-CONTEXT partner only: an entry's next row of its
  -- context when that is an exit, an exit's previous row of its context
  -- when that is an entry (a nested workshop row is never a site row's
  -- pair, nor the other way round).
  IF v_log.movement_type = 'entry' THEN
    SELECT l.id, l.movement_type INTO v_adjacent_id, v_adjacent_type
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_log.equipment_id
      AND l.movement_context = v_log.movement_context
      AND (l.recorded_at, l.id) > (v_log.recorded_at, v_log.id)
    ORDER BY l.recorded_at, l.id
    LIMIT 1;

    IF v_adjacent_type IS NOT DISTINCT FROM 'exit' THEN
      SELECT l.* INTO v_pair
      FROM public.entry_exit_logs l
      WHERE l.id = v_adjacent_id
      FOR UPDATE;
    END IF;
  ELSE
    SELECT l.id, l.movement_type INTO v_adjacent_id, v_adjacent_type
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = v_log.equipment_id
      AND l.movement_context = v_log.movement_context
      AND (l.recorded_at, l.id) < (v_log.recorded_at, v_log.id)
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1;

    IF v_adjacent_type IS NOT DISTINCT FROM 'entry' THEN
      SELECT l.* INTO v_pair
      FROM public.entry_exit_logs l
      WHERE l.id = v_adjacent_id
      FOR UPDATE;
    END IF;
  END IF;

  IF p_driver_id IS NOT NULL AND p_driver_id IS DISTINCT FROM v_log.driver_id THEN
    IF v_log.movement_context <> 'site' THEN
      RAISE EXCEPTION 'driver_not_supported'
        USING HINT = 'Workshop movements are recorded without a driver.';
    END IF;

    SELECT d.full_name INTO v_driver_name
    FROM public.drivers d
    WHERE d.id = p_driver_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_driver'
        USING HINT = 'The selected driver does not exist.';
    END IF;

    IF v_log.movement_type = 'entry' THEN
      -- Decided on the stored (pre-edit) position, under the lock above. The
      -- visit is closed when a later movement exists in its own context, or
      -- when the next movement of the equipment is an EXIT in the other
      -- context (an admin cross-context exit).
      SELECT EXISTS (
        SELECT 1
        FROM public.entry_exit_logs l
        WHERE l.equipment_id = v_log.equipment_id
          AND l.movement_context = v_log.movement_context
          AND (l.recorded_at, l.id) > (v_log.recorded_at, v_log.id)
      ) INTO v_has_later;

      IF NOT v_has_later AND v_adjacent_type IS DISTINCT FROM 'exit' THEN
        RAISE EXCEPTION 'open_visit_driver_change'
          USING HINT = 'Use change_active_movement_driver while the visit is open.';
      END IF;
    END IF;

    v_driver_changed := true;
  END IF;

  -- 0238 (owner 2026-12-10, «والتعديل مفروض ينعكس عليهم كلهم»): a project
  -- ENTRY whose card sits on a supplier PO line or a rental-contract line
  -- takes its documents with it when its unit, company, project or Saudi day
  -- changes: refusals first, then PO, contract, card, and the movement below.
  -- Under the advisory key(s) and the row locks taken above, then the cards,
  -- then the POs and contracts, each in id order.
  IF v_log.movement_type = 'entry' AND v_log.movement_context = 'site' THEN
    v_old_day := (v_log.recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    v_new_day := (p_recorded_at AT TIME ZONE 'Asia/Riyadh')::date;
    v_unit_changed := p_equipment_id IS DISTINCT FROM v_log.equipment_id;
    v_place_changed := p_company_id IS DISTINCT FROM v_log.company_id
      OR p_project_id IS DISTINCT FROM v_log.project_id;
    v_day_changed := v_new_day IS DISTINCT FROM v_old_day;

    IF (v_unit_changed OR v_place_changed OR v_day_changed)
       AND EXISTS (
         SELECT 1
         FROM public.equipment_cards c
         WHERE c.entry_log_id = v_log.id
           AND (
             EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)
             OR EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id)
           )
       ) THEN
      v_cascade := true;

      PERFORM 1
      FROM public.equipment_cards c
      WHERE c.entry_log_id = v_log.id
      ORDER BY c.id
      FOR UPDATE;
      SELECT COALESCE(array_agg(c.id ORDER BY c.id), ARRAY[]::uuid[])
      INTO v_cards
      FROM public.equipment_cards c
      WHERE c.entry_log_id = v_log.id;

      SELECT COALESCE(array_agg(DISTINCT sl.supplier_po_id), ARRAY[]::uuid[])
      INTO v_spos
      FROM public.supplier_po_equipment sl
      WHERE sl.equipment_card_id = ANY (v_cards);
      PERFORM 1
      FROM public.supplier_pos sp
      WHERE sp.id = ANY (v_spos)
      ORDER BY sp.id
      FOR UPDATE;

      SELECT COALESCE(array_agg(DISTINCT cl.client_po_id), ARRAY[]::uuid[])
      INTO v_cpos
      FROM public.client_po_equipment cl
      WHERE cl.equipment_card_id = ANY (v_cards);
      PERFORM 1
      FROM public.client_pos cp
      WHERE cp.id = ANY (v_cpos)
      ORDER BY cp.id
      FOR UPDATE;

      -- Refusals, before anything is written.
      -- An invoice keeps the unit, company and project of its lines
      -- (sales_invoice_lines, 0236): none of them may move under it.
      IF v_unit_changed OR v_place_changed THEN
        SELECT string_agg(DISTINCT si.invoice_number, ', ' ORDER BY si.invoice_number)
        INTO v_doc_numbers
        FROM public.sales_invoice_lines il
        JOIN public.sales_invoices si ON si.id = il.invoice_id
        WHERE il.equipment_card_id = ANY (v_cards)
           OR (v_place_changed AND il.client_po_id = ANY (v_cpos));
        IF v_doc_numbers IS NOT NULL OR EXISTS (
          SELECT 1
          FROM public.equipment_card_months m
          WHERE m.equipment_card_id = ANY (v_cards)
            AND m.status = 'invoiced'
        ) THEN
          RAISE EXCEPTION 'movement_invoiced'
            USING ERRCODE = '55000',
                  DETAIL = COALESCE(v_doc_numbers, ''),
                  HINT = 'A month of this visit is invoiced; its unit, company and project cannot change.';
        END IF;
      END IF;

      IF v_place_changed THEN
        SELECT string_agg(DISTINCT sp.po_number, ', ' ORDER BY sp.po_number)
        INTO v_doc_numbers
        FROM public.supplier_pos sp
        WHERE sp.id = ANY (v_spos)
          AND EXISTS (
            SELECT 1
            FROM public.supplier_po_equipment sl
            WHERE sl.supplier_po_id = sp.id
              AND NOT (sl.equipment_card_id = ANY (v_cards))
          );
        IF v_doc_numbers IS NOT NULL THEN
          RAISE EXCEPTION 'movement_po_shared'
            USING ERRCODE = '55000',
                  DETAIL = v_doc_numbers,
                  HINT = 'The supplier PO carries another unit; remove this unit from it before moving the visit.';
        END IF;

        SELECT string_agg(DISTINCT cp.contract_number, ', ' ORDER BY cp.contract_number)
        INTO v_doc_numbers
        FROM public.client_pos cp
        WHERE cp.id = ANY (v_cpos)
          AND EXISTS (
            SELECT 1
            FROM public.client_po_equipment cl
            WHERE cl.client_po_id = cp.id
              AND NOT (cl.equipment_card_id = ANY (v_cards))
          );
        IF v_doc_numbers IS NOT NULL THEN
          RAISE EXCEPTION 'movement_contract_shared'
            USING ERRCODE = '55000',
                  DETAIL = v_doc_numbers,
                  HINT = 'The rental contract carries another unit; remove this unit from it before moving the visit.';
        END IF;
      END IF;

      -- The unit belongs to the PO's party (0138, add_supplier_po_equipment).
      IF v_unit_changed THEN
        SELECT string_agg(DISTINCT sp.po_number, ', ' ORDER BY sp.po_number)
        INTO v_doc_numbers
        FROM public.supplier_pos sp
        JOIN public.equipment e ON e.id = p_equipment_id
        WHERE sp.id = ANY (v_spos)
          AND NOT COALESCE(
            (sp.lessor_id IS NOT NULL AND e.lessor_id = sp.lessor_id)
            OR (sp.owner_class IS NOT NULL AND e.ownership_status = sp.owner_class),
            false
          );
        IF v_doc_numbers IS NOT NULL THEN
          RAISE EXCEPTION 'movement_po_other_supplier'
            USING ERRCODE = '55000',
                  DETAIL = v_doc_numbers,
                  HINT = 'The new unit does not belong to the PO''s supplier or owner class.';
        END IF;
      END IF;

      -- A recorded month stays within the visit (card_visit_months: from the
      -- entry's month; the exit does not move here).
      IF v_day_changed THEN
        SELECT string_agg(DISTINCT to_char(m.month, 'YYYY-MM'), ', ' ORDER BY to_char(m.month, 'YYYY-MM'))
        INTO v_doc_numbers
        FROM public.equipment_card_months m
        WHERE m.equipment_card_id = ANY (v_cards)
          AND m.month < date_trunc('month', v_new_day::timestamp)::date;
        IF v_doc_numbers IS NOT NULL THEN
          RAISE EXCEPTION 'movement_card_months_outside'
            USING ERRCODE = '55000',
                  DETAIL = v_doc_numbers,
                  HINT = 'A recorded month of this visit would lie before the new entry day.';
        END IF;
      END IF;

      SELECT e.code INTO v_old_code FROM public.equipment e WHERE e.id = v_log.equipment_id;
      SELECT e.code INTO v_new_code FROM public.equipment e WHERE e.id = p_equipment_id;

      -- 1. The supplier POs (the approval status is never touched).
      FOR v_spo IN
        SELECT sp.*
        FROM public.supplier_pos sp
        WHERE sp.id = ANY (v_spos)
        ORDER BY sp.id
      LOOP
        v_doc_company := CASE WHEN v_place_changed THEN p_company_id ELSE v_spo.company_id END;
        v_doc_project := CASE WHEN v_place_changed THEN p_project_id ELSE v_spo.project_id END;
        v_doc_start := v_spo.start_date;
        IF v_day_changed
           AND v_spo.start_date = v_old_day
           AND (SELECT count(*) FROM public.supplier_po_equipment sl WHERE sl.supplier_po_id = v_spo.id) = 1 THEN
          v_doc_start := v_new_day;
        END IF;

        IF v_doc_company IS DISTINCT FROM v_spo.company_id
           OR v_doc_project IS DISTINCT FROM v_spo.project_id
           OR v_doc_start IS DISTINCT FROM v_spo.start_date
           OR v_unit_changed THEN
          INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
          VALUES (
            v_spo.id, 'updated',
            jsonb_build_object(
              'reason', 'movement_edited',
              'movement_id', v_log.id,
              'old_company_id', v_spo.company_id,
              'old_company', (SELECT co.name_ar FROM public.companies co WHERE co.id = v_spo.company_id),
              'new_company_id', v_doc_company,
              'new_company', (SELECT co.name_ar FROM public.companies co WHERE co.id = v_doc_company),
              'old_project_id', v_spo.project_id,
              'old_project', (SELECT pr.name_ar FROM public.projects pr WHERE pr.id = v_spo.project_id),
              'new_project_id', v_doc_project,
              'new_project', (SELECT pr.name_ar FROM public.projects pr WHERE pr.id = v_doc_project),
              'old_start_date', v_spo.start_date,
              'new_start_date', v_doc_start,
              'old_notes', v_spo.notes,
              'new_notes', v_spo.notes,
              'old_equipment_id', v_log.equipment_id,
              'old_equipment_code', v_old_code,
              'new_equipment_id', p_equipment_id,
              'new_equipment_code', v_new_code,
              'old_entry_day', v_old_day,
              'new_entry_day', v_new_day
            ),
            auth.uid()
          );
        END IF;

        IF v_doc_company IS DISTINCT FROM v_spo.company_id
           OR v_doc_project IS DISTINCT FROM v_spo.project_id
           OR v_doc_start IS DISTINCT FROM v_spo.start_date THEN
          UPDATE public.supplier_pos sp
          SET company_id = v_doc_company,
              project_id = v_doc_project,
              start_date = v_doc_start
          WHERE sp.id = v_spo.id;
        END IF;
      END LOOP;

      -- 2. The lines name the card, not the unit: nothing to write.

      -- 3. The rental contracts.
      FOR v_cpo IN
        SELECT cp.*
        FROM public.client_pos cp
        WHERE cp.id = ANY (v_cpos)
        ORDER BY cp.id
      LOOP
        v_doc_company := CASE WHEN v_place_changed THEN p_company_id ELSE v_cpo.company_id END;
        v_doc_project := CASE WHEN v_place_changed THEN p_project_id ELSE v_cpo.project_id END;

        IF v_doc_company IS DISTINCT FROM v_cpo.company_id
           OR v_doc_project IS DISTINCT FROM v_cpo.project_id
           OR v_unit_changed THEN
          PERFORM public.record_client_po_event(
            v_cpo.id,
            'updated',
            jsonb_build_object(
              'reason', 'movement_edited',
              'movement_id', v_log.id,
              'old_company_id', v_cpo.company_id,
              'old_company', (SELECT co.name_ar FROM public.companies co WHERE co.id = v_cpo.company_id),
              'new_company_id', v_doc_company,
              'new_company', (SELECT co.name_ar FROM public.companies co WHERE co.id = v_doc_company),
              'old_project_id', v_cpo.project_id,
              'old_project', (SELECT pr.name_ar FROM public.projects pr WHERE pr.id = v_cpo.project_id),
              'new_project_id', v_doc_project,
              'new_project', (SELECT pr.name_ar FROM public.projects pr WHERE pr.id = v_doc_project),
              'old_issue_date', v_cpo.issue_date,
              'new_issue_date', v_cpo.issue_date,
              'old_expiry_date', v_cpo.expiry_date,
              'new_expiry_date', v_cpo.expiry_date,
              'old_equipment_id', v_log.equipment_id,
              'old_equipment_code', v_old_code,
              'new_equipment_id', p_equipment_id,
              'new_equipment_code', v_new_code
            )
          );
        END IF;

        IF v_doc_company IS DISTINCT FROM v_cpo.company_id
           OR v_doc_project IS DISTINCT FROM v_cpo.project_id THEN
          UPDATE public.client_pos cp
          SET company_id = v_doc_company,
              project_id = v_doc_project
          WHERE cp.id = v_cpo.id;
        END IF;
      END LOOP;

      -- 4. The cards of the entry follow the new row.
      UPDATE public.equipment_cards c
      SET equipment_id = p_equipment_id,
          company_id = p_company_id,
          project_id = p_project_id
      WHERE c.id = ANY (v_cards)
        AND (
          c.equipment_id IS DISTINCT FROM p_equipment_id
          OR c.company_id IS DISTINCT FROM p_company_id
          OR c.project_id IS DISTINCT FROM p_project_id
        );
    END IF;
  END IF;

  -- 0238: the one update below may change the day of an entry on a supplier
  -- PO (guard_movement_with_po honours this marker for this row and this
  -- time only); cleared right after it.
  IF v_cascade AND v_day_changed THEN
    PERFORM set_config(
      'app.movement_po_cascade',
      p_movement_id::text || '@' || extract(epoch FROM p_recorded_at)::text,
      true
    );
  END IF;

  UPDATE public.entry_exit_logs l SET
    equipment_id = p_equipment_id,
    supervisor_id = p_supervisor_id,
    recorded_at = p_recorded_at,
    company_id = CASE WHEN l.movement_context = 'site' THEN p_company_id ELSE NULL END,
    project_id = CASE WHEN l.movement_context = 'site' THEN p_project_id ELSE NULL END,
    contractor_equipment_code = CASE WHEN l.movement_context = 'site' THEN v_code ELSE NULL END,
    driver_id = CASE WHEN v_driver_changed THEN p_driver_id ELSE l.driver_id END,
    driver_name = CASE WHEN v_driver_changed THEN v_driver_name ELSE l.driver_name END,
    notes = v_notes,
    exit_purpose = CASE
      WHEN l.movement_context = 'site' AND l.movement_type = 'exit'
        THEN COALESCE(p_exit_purpose, l.exit_purpose)
      ELSE l.exit_purpose
    END
  WHERE l.id = p_movement_id;

  IF v_cascade AND v_day_changed THEN
    PERFORM set_config('app.movement_po_cascade', '', true);
  END IF;

  -- Visit identity and inherited site facts stay consistent on both rows. A
  -- workshop pair row never carries site facts, and a site pair row receives
  -- them only when the edited row is a site movement too: correcting a
  -- workshop exit must not blank the site entry it closed.
  IF v_pair.id IS NOT NULL THEN
    UPDATE public.entry_exit_logs l SET
      equipment_id = p_equipment_id,
      company_id = CASE
        WHEN l.movement_context <> 'site' THEN NULL
        WHEN v_log.movement_context = 'site' THEN p_company_id
        ELSE l.company_id
      END,
      project_id = CASE
        WHEN l.movement_context <> 'site' THEN NULL
        WHEN v_log.movement_context = 'site' THEN p_project_id
        ELSE l.project_id
      END,
      contractor_equipment_code = CASE
        WHEN l.movement_context <> 'site' THEN NULL
        WHEN v_log.movement_context = 'site' THEN v_code
        ELSE l.contractor_equipment_code
      END
    WHERE l.id = v_pair.id;
  END IF;

  -- 0195: the chain is per context plus the nesting rule
  -- (movement_sequence_violations). Refuse the correction only when it
  -- introduces a violation: a chain that was already broken before 0043 must
  -- stay correctable, but it may never get worse.
  v_old_after := public.movement_sequence_violations(v_log.equipment_id);
  IF p_equipment_id = v_log.equipment_id THEN
    v_new_after := v_old_after;
  ELSE
    v_new_after := public.movement_sequence_violations(p_equipment_id);
  END IF;
  IF v_old_after > v_old_before OR v_new_after > v_new_before THEN
    RAISE EXCEPTION 'invalid_sequence';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text) IS
  'Admin-only correction of one movement in one transaction: equipment, supervisor, recorded_at, site company/project/contractor code (copied to the paired visit row: since 0195 its SAME-CONTEXT partner only), driver, notes and (0186) the purpose of a site exit. Requires movements.edit_delete (0127). Serialises on the sequence trigger''s per-equipment advisory lock and refuses a change that introduces a violation of the chain (0195: per context plus the nesting rule, movement_sequence_violations) ordered by (recorded_at, id). An open site visit keeps its immutable entry driver: change_active_movement_driver is the only path there. p_notes NULL keeps the note, empty clears it. p_exit_purpose NULL keeps the purpose; maintenance or work_completed on a site exit only (invalid_exit_purpose, exit_purpose_not_allowed). Audited by the audit_entry_exit_logs trigger. 0238: on a site ENTRY whose card sits on a supplier PO or rental-contract line, a change of the unit, company, project or Saudi day moves the documents first (supplier PO company / project, and its start date when it has one line and started on the old day; contract company / project; the cards), one updated event per touched PO / contract (reason movement_edited), then the movement; refused with movement_invoiced, movement_po_shared, movement_contract_shared, movement_po_other_supplier or movement_card_months_outside (55000, DETAIL = the numbers).';

REVOKE ALL ON FUNCTION public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text) TO authenticated;

-- ===========================================================================
-- D. Closing guard
-- ===========================================================================
DO $$
DECLARE
  v_guard text;
  v_edit text;
  v_token text;
BEGIN
  v_guard := pg_get_functiondef('public.guard_movement_with_po()'::regprocedure);
  v_edit := pg_get_functiondef(
    'public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text)'::regprocedure);

  -- The guard: still the lock, the day rule now honours the marker.
  IF strpos(v_guard, 'movement_on_po') = 0
     OR strpos(v_guard, 'app.movement_po_cascade') = 0
     OR strpos(v_guard, 'extract(epoch FROM NEW.recorded_at)') = 0 THEN
    RAISE EXCEPTION '0238: guard_movement_with_po does not carry the marker rule';
  END IF;
  -- The marker is honoured by the day clause only: TG_OP DELETE refuses
  -- before it is read.
  IF strpos(v_guard, 'app.movement_po_cascade') < strpos(v_guard, 'IF TG_OP = ''DELETE'' THEN') THEN
    RAISE EXCEPTION '0238: the marker is read before the DELETE refusal';
  END IF;

  -- The edit: the five refusals, the cascade, the marker set and cleared.
  FOREACH v_token IN ARRAY ARRAY[
    'movement_invoiced', 'movement_po_shared', 'movement_contract_shared',
    'movement_po_other_supplier', 'movement_card_months_outside',
    'UPDATE public.supplier_pos sp', 'UPDATE public.client_pos cp',
    'UPDATE public.equipment_cards c', 'record_client_po_event',
    'movement_edited', 'app.movement_po_cascade'
  ] LOOP
    IF strpos(v_edit, v_token) = 0 THEN
      RAISE EXCEPTION '0238: admin_update_movement lacks %', v_token;
    END IF;
  END LOOP;
  IF strpos(v_edit, 'PERFORM set_config(''app.movement_po_cascade'', '''', true)') = 0 THEN
    RAISE EXCEPTION '0238: admin_update_movement does not clear the marker';
  END IF;

  -- Both stay SECURITY DEFINER with the fixed search_path.
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.oid IN ('public.guard_movement_with_po()'::regprocedure,
                    'public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text)'::regprocedure)
      AND (NOT p.prosecdef
           OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_temp'])
  ) THEN
    RAISE EXCEPTION '0238: a function lost SECURITY DEFINER or its search_path';
  END IF;

  -- Privileges as live.
  IF has_function_privilege('anon', 'public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.admin_update_movement(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_movement_with_po()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.guard_movement_with_po()', 'EXECUTE') THEN
    RAISE EXCEPTION '0238: privileges differ from the live ones';
  END IF;

  -- The trigger is still in place: BEFORE UPDATE OR DELETE, row level.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    WHERE t.tgrelid = 'public.entry_exit_logs'::regclass
      AND t.tgname = 'entry_exit_logs_po_guard'
      AND t.tgfoid = 'public.guard_movement_with_po()'::regprocedure
      AND t.tgenabled = 'O'
      AND pg_get_triggerdef(t.oid) LIKE '%BEFORE DELETE OR UPDATE ON public.entry_exit_logs FOR EACH ROW%'
  ) THEN
    RAISE EXCEPTION '0238: entry_exit_logs_po_guard is missing or changed';
  END IF;

  -- The event type the cascade writes exists on both sides.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'supplier_po_events_type_check'
      AND pg_get_constraintdef(oid) LIKE '%''updated''%'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'client_po_events_type_check'
      AND pg_get_constraintdef(oid) LIKE '%''updated''%'
  ) THEN
    RAISE EXCEPTION '0238: the ''updated'' event type is missing';
  END IF;

  -- No marker is left behind by this migration.
  IF COALESCE(current_setting('app.movement_po_cascade', true), '') <> '' THEN
    RAISE EXCEPTION '0238: the marker is set';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
