-- 0230: the units of «مركز التنس القدية» move to their own client record.
--
-- Owner 2026-12-08, with the visits export of the 17 units attached: «هذي
-- المعدات نبغى نعدل اسم الشركة تبعها الى تضامن مركز التنس القدية والمشاريع
-- الى مركز التنس القدية», then «جهزه وجربه» after he read what it touches.
--
-- What moves, in ONE transaction:
--   * the 17 site entries listed below (recorded under «تضامن فرع شركة بويج
--     انترناشونال وشركة المباني مقاولون عامون», 8 in «مركز التنس القدية» and 9
--     in «موقع القدية») and the exit of every one that has left;
--   * the card of each of them (`equipment_cards`: it COPIES the company and
--     the project of its entry);
--   * the supplier PO of each card (`supplier_pos` copies them too), with an
--     `updated` event in its timeline (reason `company_project_moved`, the
--     old and new names; the shape of the «الدرعية» move of 2026-11-11).
-- All of them get the company «تضامن مركز التنس القدية» and the project
-- «مركز التنس القدية». PO numbers, prices, suppliers, dates, drivers and the
-- units themselves are untouched. The two units of the old company in
-- «متنزه سيكس فلاجز مدينة القدية» (A063, A193) were not in his file and stay.
--
-- Why a migration and not the edit dialog: the trigger of 0193
-- (`entry_exit_logs_po_guard`) locks the company and project of a movement
-- whose card sits on a PO. It passes when the cards ALREADY match the new
-- row, so the order here is PO, card, entry, exit. Every trigger stays ON:
-- the lock re-checks each entry, and the movement audit records each change
-- (with no actor: it is this migration).
--
-- `updated_at` DOES move on the rows changed here (21 movements at the time
-- of writing, 16 cards, 16 POs). The rule «a backfill keeps updated_at» is
-- for rows whose facts did not change; these rows say something else after
-- this migration, and the owner was told «اخر تعديل» moves.
--
-- It refuses, changing nothing, when what it finds is not what was read on
-- 2026-12-08: an entry that is no longer a site entry of the old company in
-- one of the two projects, a card on a client PO or with recorded hours
-- (those would need a decision: the contract and the months belong to a
-- company), a PO that carries a unit outside this list, a card or a PO that
-- no longer matches its entry. Rows added since (an exit, a draft PO for
-- U260) are picked up, not counted against it.

DO $move$
DECLARE
  c_old_company constant uuid := '00aa99a2-b547-4c9f-a10f-063c9a2dcd23';
  c_new_company constant uuid := 'f90508a9-51ba-416b-9740-710e37e22246';
  c_new_project constant uuid := 'a22244f2-3aaf-40c4-9ede-96f42c927b6a';
  -- «موقع القدية», the project 9 of the entries carry today.
  c_site_project constant uuid := '54b6190d-65f3-4f12-892a-7402d7669cf3';
  -- The site entries of his file, newest first (code, Saudi entry day).
  v_entries constant uuid[] := ARRAY[
    'a73c7ded-52e5-4393-8477-ae008402b68c',  -- U260      2026-12-02
    'd086b1f6-3afe-4661-a259-d4a72e05a47e',  -- TK-TH-03  2026-11-19
    '06450d6c-38da-4607-888f-f918ab6ec982',  -- A382      2026-11-11
    '25365c34-45fe-4b06-8e69-1734d0c880ac',  -- A312      2026-11-10
    'e0a5af70-7206-4871-8815-582799375b42',  -- TK-TH-04  2026-10-21
    '3b8fc9ac-f70c-41e9-8137-8799eddee01e',  -- U073      2026-10-07
    'f6f2db7b-740e-4009-a997-19d65a7c9a66',  -- F092      2026-09-29
    'd8b4bbe9-b986-47dc-8ec4-fe2bf13933b2',  -- U229      2026-08-03 (left)
    '7aed8555-9cbc-4a07-a6b4-17d79a7f35d7',  -- U227      2026-08-01 (left)
    '9ff0ca8f-2d17-4337-881d-58ec1b144cd5',  -- A192      2026-07-25
    'b6569b5a-4e49-484a-adbb-bac3775cf68b',  -- U194      2026-06-23
    '5ddb0958-5d50-4797-bcb5-09b9353c6b3b',  -- U098      2026-05-20
    '24f3cfa5-c007-47d1-b1f1-0deaa35f154f',  -- U097      2026-05-03 (left)
    '7ecd8252-abc2-4483-a074-f7a9e812bd99',  -- U096      2026-05-03
    'ffd96082-d099-499f-a0ca-5d9f1eb2f47b',  -- A330      2026-04-05
    'fe829d98-ce42-44f1-8f32-52a2f74bcacf',  -- U091      2026-01-31
    'e87d587c-4119-46fa-a2a4-7313e1db0ab7'   -- TK-BL-03  2025-12-01 (left)
  ]::uuid[];
  v_exits uuid[];
  v_cards uuid[];
  v_pos uuid[];
  v_new_company_name text;
  v_new_project_name text;
  v_n integer;
BEGIN
  -- The two records he named, by id AND by name.
  SELECT name_ar INTO v_new_company_name
  FROM public.companies WHERE id = c_new_company;
  SELECT name_ar INTO v_new_project_name
  FROM public.projects WHERE id = c_new_project;
  IF v_new_company_name IS DISTINCT FROM 'تضامن مركز التنس القدية'
     OR v_new_project_name IS DISTINCT FROM 'مركز التنس القدية' THEN
    RAISE EXCEPTION 'move_0230: the target company or project is not the one read on 2026-12-08';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = c_old_company) THEN
    RAISE EXCEPTION 'move_0230: the old company is gone';
  END IF;
  -- The new company must already offer the project in the entry form.
  IF NOT EXISTS (
    SELECT 1 FROM public.company_projects cp
    WHERE cp.company_id = c_new_company AND cp.project_id = c_new_project
  ) THEN
    RAISE EXCEPTION 'move_0230: the new company is not linked to the project';
  END IF;

  -- The entries, locked in id order (the lock trigger locks the unit and
  -- the cards itself, row by row).
  PERFORM 1 FROM public.entry_exit_logs l
  WHERE l.id = ANY (v_entries)
  ORDER BY l.id
  FOR UPDATE;

  SELECT count(*) INTO v_n
  FROM public.entry_exit_logs l
  WHERE l.id = ANY (v_entries)
    AND l.movement_type = 'entry'
    AND l.movement_context = 'site'
    AND l.company_id = c_old_company
    AND l.project_id IN (c_new_project, c_site_project);
  IF v_n <> cardinality(v_entries) THEN
    RAISE EXCEPTION 'move_0230: expected % site entries of the old company, found %',
      cardinality(v_entries), v_n;
  END IF;

  -- The exit of each entry that has left: the next project movement of the
  -- unit in (recorded_at, id) order, when it is an exit.
  SELECT array_agg(x.id ORDER BY x.id) INTO v_exits
  FROM public.entry_exit_logs en
  CROSS JOIN LATERAL (
    SELECT n.id, n.movement_type, n.company_id, n.project_id
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = en.equipment_id
      AND n.movement_context = 'site'
      AND (n.recorded_at, n.id) > (en.recorded_at, en.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) x
  WHERE en.id = ANY (v_entries)
    AND x.movement_type = 'exit';
  v_exits := COALESCE(v_exits, ARRAY[]::uuid[]);

  PERFORM 1 FROM public.entry_exit_logs l
  WHERE l.id = ANY (v_exits)
  ORDER BY l.id
  FOR UPDATE;

  -- An exit inherits the company and project of its entry: one that does
  -- not is a row this migration does not understand.
  IF EXISTS (
    SELECT 1 FROM public.entry_exit_logs x
    WHERE x.id = ANY (v_exits)
      AND (x.company_id IS DISTINCT FROM c_old_company
           OR x.project_id NOT IN (c_new_project, c_site_project))
  ) THEN
    RAISE EXCEPTION 'move_0230: an exit does not carry the old company';
  END IF;

  -- The cards of these entries.
  SELECT COALESCE(array_agg(c.id ORDER BY c.id), ARRAY[]::uuid[]) INTO v_cards
  FROM public.equipment_cards c
  WHERE c.entry_log_id = ANY (v_entries);

  PERFORM 1 FROM public.equipment_cards c
  WHERE c.id = ANY (v_cards)
  ORDER BY c.id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM public.equipment_cards c
    JOIN public.entry_exit_logs l ON l.id = c.entry_log_id
    WHERE c.id = ANY (v_cards)
      AND (c.company_id IS DISTINCT FROM l.company_id
           OR c.project_id IS DISTINCT FROM l.project_id
           OR c.equipment_id IS DISTINCT FROM l.equipment_id)
  ) THEN
    RAISE EXCEPTION 'move_0230: a card does not match its entry';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.client_po_equipment cl
    WHERE cl.equipment_card_id = ANY (v_cards)
  ) THEN
    RAISE EXCEPTION 'move_0230: a card is on a client contract; decide the contract first';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.equipment_card_months m
    WHERE m.equipment_card_id = ANY (v_cards)
  ) THEN
    RAISE EXCEPTION 'move_0230: a card has recorded hours; decide them first';
  END IF;

  -- The supplier POs of these cards.
  SELECT COALESCE(array_agg(DISTINCT sl.supplier_po_id), ARRAY[]::uuid[])
  INTO v_pos
  FROM public.supplier_po_equipment sl
  WHERE sl.equipment_card_id = ANY (v_cards);

  PERFORM 1 FROM public.supplier_pos sp
  WHERE sp.id = ANY (v_pos)
  ORDER BY sp.id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.supplier_po_equipment sl
    WHERE sl.supplier_po_id = ANY (v_pos)
      AND NOT (sl.equipment_card_id = ANY (v_cards))
  ) THEN
    RAISE EXCEPTION 'move_0230: a PO carries a unit outside this list';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.supplier_pos sp
    JOIN public.supplier_po_equipment sl ON sl.supplier_po_id = sp.id
    JOIN public.equipment_cards c ON c.id = sl.equipment_card_id
    WHERE sp.id = ANY (v_pos)
      AND (sp.company_id IS DISTINCT FROM c.company_id
           OR sp.project_id IS DISTINCT FROM c.project_id)
  ) THEN
    RAISE EXCEPTION 'move_0230: a PO does not match its card';
  END IF;

  -- 1. The POs: the timeline entry (old values read before the change),
  --    then the PO itself.
  INSERT INTO public.supplier_po_events (supplier_po_id, event_type, payload, actor_id)
  SELECT sp.id, 'updated',
    jsonb_build_object(
      'reason', 'company_project_moved',
      'old_company_id', sp.company_id,
      'old_company', oc.name_ar,
      'new_company_id', c_new_company,
      'new_company', v_new_company_name,
      'old_project_id', sp.project_id,
      'old_project', op.name_ar,
      'new_project_id', c_new_project,
      'new_project', v_new_project_name,
      'old_start_date', sp.start_date,
      'new_start_date', sp.start_date,
      'old_notes', sp.notes,
      'new_notes', sp.notes
    ),
    NULL
  FROM public.supplier_pos sp
  JOIN public.companies oc ON oc.id = sp.company_id
  JOIN public.projects op ON op.id = sp.project_id
  WHERE sp.id = ANY (v_pos)
  ORDER BY sp.created_at, sp.id;

  UPDATE public.supplier_pos sp
  SET company_id = c_new_company,
      project_id = c_new_project
  WHERE sp.id = ANY (v_pos);

  -- 2. The cards.
  UPDATE public.equipment_cards c
  SET company_id = c_new_company,
      project_id = c_new_project
  WHERE c.id = ANY (v_cards);

  -- 3. The entries (the 0193 lock passes: their cards already match), then
  --    their exits.
  UPDATE public.entry_exit_logs l
  SET company_id = c_new_company,
      project_id = c_new_project
  WHERE l.id = ANY (v_entries);

  UPDATE public.entry_exit_logs l
  SET company_id = c_new_company,
      project_id = c_new_project
  WHERE l.id = ANY (v_exits);

  -- Self-check: everything named above reads the new company and project,
  -- and nothing of the list is left behind.
  IF EXISTS (
    SELECT 1 FROM public.entry_exit_logs l
    WHERE (l.id = ANY (v_entries) OR l.id = ANY (v_exits))
      AND (l.company_id IS DISTINCT FROM c_new_company
           OR l.project_id IS DISTINCT FROM c_new_project)
  ) OR EXISTS (
    SELECT 1 FROM public.equipment_cards c
    WHERE c.id = ANY (v_cards)
      AND (c.company_id IS DISTINCT FROM c_new_company
           OR c.project_id IS DISTINCT FROM c_new_project)
  ) OR EXISTS (
    SELECT 1 FROM public.supplier_pos sp
    WHERE sp.id = ANY (v_pos)
      AND (sp.company_id IS DISTINCT FROM c_new_company
           OR sp.project_id IS DISTINCT FROM c_new_project)
  ) THEN
    RAISE EXCEPTION 'move_0230: self-check failed, a row did not move';
  END IF;

  RAISE NOTICE 'move_0230: % entries, % exits, % cards, % supplier POs moved',
    cardinality(v_entries), cardinality(v_exits),
    cardinality(v_cards), cardinality(v_pos);
END;
$move$;
