-- 0224: the rental cycle, stage 1 — the purchasing writers of «نسبة ايجار
-- الدوام الاضافي %» (supplier_pos.additional_shift_pct, 0222). Apply BEFORE
-- the purchasing screens that send it (harmless earlier).
--
-- Owner decision 2026-12-05: «النسبة 70 للموردين افتراضي وقابل للتغيير» —
-- 70 is the default, typed in the create dialog, changed on a draft; an
-- approved PO is locked (po_approved_locked), its notes stay free.
--
-- A. create_supplier_po — the 0194 body VERBATIM plus the trailing
--    p_additional_shift_pct numeric DEFAULT NULL: NULL = the column default
--    (70); else 0 to 100 (invalid_additional_shift_pct, 22023, checked
--    before the draft reference is consumed). The INSERT is the verbatim
--    one (the column takes its default); a given percentage is set right
--    after it in the same transaction (updated_at = now() = the creation
--    time, so nothing visible moves). The created event carries the stored
--    percentage. The seven-argument function is DROPPED first.
-- B. update_supplier_po — the 0194 body VERBATIM plus the trailing
--    p_additional_shift_pct numeric DEFAULT NULL (NULL = unchanged; 0 to
--    100, invalid_additional_shift_pct). A CHANGE of it on an APPROVED PO →
--    po_approved_locked (the start-date rule; the notes stay free). The
--    event updated carries old_additional_shift_pct / new_additional_
--    shift_pct. The three-argument function is DROPPED first.
-- C. The closing guard.
--
-- Every function: SECURITY DEFINER, SET search_path = public, pg_temp,
-- REVOKE ALL FROM PUBLIC, anon, GRANT EXECUTE TO authenticated, a COMMENT.
-- The live screens' named calls resolve to the new signatures through the
-- default.

-- ===========================================================================
-- A. create_supplier_po: 0194 verbatim plus the percentage
-- ===========================================================================
DROP FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb);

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
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_supplier_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      v_item->>'note',
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'entry_log_id', '')::uuid
    );
  END LOOP;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric) IS
  '0136/0138/0139/0148/0157/0189/0190/0193/0194/0224: creates a supplier PO (a draft; no open / closed state since 0189) for a party (a lessor OR an owner class) under a DRAFT REFERENCE (DRAFT-####, 0190: the official PO number is issued at its first approval) and, in the same transaction, its equipment lines (p_equipment: [{equipment_id, price|null, note, rate_unit month|week|day|hour, entry_log_id|null (0194: the unit''s visit)}], at least one since 0193 — po_has_no_lines otherwise, before the reference is taken) through add_supplier_po_equipment, so every unit must have entered on the same Saudi day (entry_date_mismatch rolls the whole call back); a unit may already sit on other POs. Since 0194 the start date is free (any date; only required: invalid_start_date). 0224: «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = the default 70, else 0 to 100: invalid_additional_shift_pct), carried by the created event. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)
  TO authenticated;

-- ===========================================================================
-- B. update_supplier_po: 0194 verbatim plus the percentage
-- ===========================================================================
DROP FUNCTION public.update_supplier_po(uuid, date, text);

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
  '0142/0148/0160/0189/0194/0224: changes the start date, the notes and, since 0224, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, else 0 to 100: invalid_additional_shift_pct) of a supplier PO and records old and new (event updated). The start date of a DRAFT may be any date, with or without lines; on an APPROVED PO only the notes change (a new start date or percentage: po_approved_locked). The party, company and project never change. A PO has no open / closed state (0189). Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_po(uuid, date, text, numeric)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_po(uuid, date, text, numeric)
  TO authenticated;

-- ===========================================================================
-- C. The closing guard
-- ===========================================================================
DO $$
BEGIN
  IF to_regprocedure('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION '0224: the seven-argument create_supplier_po is still there';
  END IF;
  IF to_regprocedure('public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)') IS NULL THEN
    RAISE EXCEPTION '0224: create_supplier_po with the percentage is missing';
  END IF;
  IF to_regprocedure('public.update_supplier_po(uuid, date, text)') IS NOT NULL THEN
    RAISE EXCEPTION '0224: the three-argument update_supplier_po is still there';
  END IF;
  IF to_regprocedure('public.update_supplier_po(uuid, date, text, numeric)') IS NULL THEN
    RAISE EXCEPTION '0224: update_supplier_po with the percentage is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'supplier_pos'
      AND column_name = 'additional_shift_pct'
  ) THEN
    RAISE EXCEPTION '0224: supplier_pos.additional_shift_pct is missing (apply 0222 first)';
  END IF;
  IF position('po_has_no_lines' IN pg_get_functiondef(
       'public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0224: create_supplier_po lost the 0193 rule';
  END IF;
  IF position('po_approved_locked' IN pg_get_functiondef(
       'public.update_supplier_po(uuid, date, text, numeric)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0224: update_supplier_po lost the approval lock';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
