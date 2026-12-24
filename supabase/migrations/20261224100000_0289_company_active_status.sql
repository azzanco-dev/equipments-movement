-- ===========================================================================
-- 0289: a client is «نشط» while one of its units is inside one of its
-- projects, «غير نشط» otherwise — a STORED column kept by the database
-- ===========================================================================
-- Owner 2026-12-23: «نبغى نفرق بين العميل النشط والغير نشط, راح تكون المعلومة
-- مبنية حسب الحركة, اذا ماله حركة او اخر معدة عنده خرجت تصير حالته غير نشط,
-- وهذي لازم تكون عمود في العملاء عشان مو كل مرة يستعلم على اخر حركة له».
-- Plan and assumptions approved 2026-12-24: «افتراضاتك سليمة ابدا حالة العميل».
--
-- THE DEFINITION (one SQL definition, company_has_units_inside(uuid)):
--   a client is active when at least one unit's LATEST `site` movement, by
--   (recorded_at, id), is an ENTRY of that client (company_id). Inactive: the
--   client never had a project movement, or its last unit left. So:
--   * per client, all its projects together (not per project);
--   * a unit of the client that went to the workshop while its project visit
--     is still open keeps the client active (workshop rows are not read: a
--     workshop stay nests inside the project visit since 0195);
--   * the exit of its last unit, «للصيانة» or «انتهاء عمل», makes it inactive,
--     and any new entry makes it active again;
--   * a sold or «منتهية» unit whose project visit is still open counts.
--   This is "the unit's open project visit" of 0195: the latest site movement
--   is an entry. It differs from "no later site EXIT" only on a broken chain;
--   the lead's read-only count of 2026-12-24 found none (34 active of 183
--   clients by both readings).
--
-- A. THE COLUMN companies.has_units_inside boolean NOT NULL DEFAULT false.
--    The name states the fact it stores (a unit is inside now), so it cannot
--    be read as a soft-delete / «موقوف» flag the way `is_active` is read on
--    equipment and roles; the screens label it «الحالة» نشط / غير نشط. Nobody
--    edits it: only the worker below writes it.
--
-- B. company_has_units_inside(p_company_id) — the definition, internal
--    (EXECUTE revoked from clients). It walks the client's site entries
--    (idx_logs_company_id, 0010) and, for each, probes the unit's later site
--    rows (idx_entry_exit_logs_equipment_context_time, 0040).
--
-- C. sync_company_active_status(p_company_id) RETURNS boolean (changed) — THE
--    WORKER, SECURITY DEFINER, fixed search_path, EXECUTE revoked from PUBLIC,
--    anon and authenticated. It recomputes ONE client FROM THE TABLE (never
--    from NEW alone) and writes only when the value changes.
--    Locking: the per-unit advisory key does not serialise two units of the
--    same client (two last units exiting at once would each still see the
--    other inside and leave the client active). So the worker first locks the
--    client row FOR NO KEY UPDATE, then reads in a LATER statement, which in
--    READ COMMITTED takes a fresh snapshot that sees the other transaction's
--    committed movement. NO KEY UPDATE, not UPDATE: every movement insert
--    holds FOR KEY SHARE on its company through the foreign key, and FOR
--    UPDATE would conflict with it. Order: the unit's advisory key (taken by
--    the sequence trigger or the admin function, unchanged), then client
--    rows in ascending id.
--
-- D. THE TRIGGER entry_exit_logs_company_status, AFTER INSERT OR DELETE OR
--    UPDATE OF equipment_id, movement_type, movement_context, recorded_at,
--    company_id (project_id cannot change a per-client answer; 0163's list
--    plus company_id). It recomputes every client the change can touch, in
--    ascending id:
--    * the row's own client: OLD.company_id and NEW.company_id;
--    * INSERT / DELETE of a SITE row: also the client of the site row right
--      before it on the same unit, by (recorded_at, id). One inserted or
--      deleted row changes the unit's latest site row only when it is (or
--      was) that latest row, and then the only other row whose "latest"
--      changes is the one right before it. A workshop row changes nothing.
--    * UPDATE that moves a row in a site chain (its unit, time, type or
--      context changed, and it is or was a site row): every client named on
--      a site row of the old and the new unit, since a reorder can change
--      which row is the latest for a third client.
--    Every path that changes a movement passes here: the movement API
--    (insert), admin_update_movement (two updates), admin_delete_movement,
--    import_movement_rows (inserts), add_past_site_visit («اضافة زيارة
--    كاملة», two inserts) and any later SQL.
--
--    A FAILURE NEVER FAILS A MOVEMENT (owner): each client's recompute runs
--    in its own BEGIN … EXCEPTION block; an error (a deadlock with a long
--    Excel import holding client rows in row order, a lock or statement
--    timeout) is caught and logged with RAISE WARNING naming the client, as
--    the 0252 / 0267 card triggers do. The value is then stale for that
--    client until its next movement or a repair, and it is NOT silent: the
--    WARNING is in the database log, and refresh_company_active_status()
--    (E) recomputes every client and RETURNS how many it corrected, so a run
--    that answers 0 proves nothing drifted. The movement itself waits only
--    for the client row of a concurrent movement of the same client (one
--    short transaction), or of a running Excel import until it commits.
--
-- E. refresh_company_active_status() RETURNS integer — the repair: every
--    client in ascending id through the worker; the number of rows it
--    changed. Gate: companies_projects.edit (the admin holds it), else
--    company_status_refresh_denied (42501). A permission key, not a role test
--    (no function tests a role name since 0127); no new key, because the
--    repair can only write the true value and whoever edits clients may run
--    it.
--
-- F. «اخر تعديل» DOES NOT MOVE for the status alone. trg_companies_updated_at
--    (0073, update_updated_at() = always now()) is re-created on a narrow
--    function companies_touch_updated_at(): when has_units_inside changed and
--    NOTHING else did (the row as jsonb without has_units_inside, updated_at
--    and the generated name_ar_search, whose NEW value is not computed yet in
--    a BEFORE trigger), updated_at keeps its old value; EVERY other update —
--    a field edited, the same values saved again, an import row — still sets
--    now(), exactly as update_updated_at() did. A new column added later is
--    compared too without touching this function. update_updated_at() itself
--    is shared and is not changed.
--
-- G. THE GUARD guard_company_active_status (BEFORE INSERT OR UPDATE on
--    companies): a holder of companies_projects.edit may write the row
--    through PostgREST (0127's policies cover the whole row), so a change of
--    has_units_inside is refused with company_status_read_only (42501)
--    unless the transaction-local marker app.company_status_sync equals the
--    row's id, which only the worker sets, for its own update. A new client
--    is inserted inactive (true is refused). PostgREST cannot set an app.*
--    setting; never add a public wrapper of set_config. The client form and
--    the import never send the column, so no screen meets the refusal.
--
-- H. THE BACKFILL, here: the column is added false, then the clients whose
--    definition holds are set true with trg_companies_updated_at and the
--    guard disabled around it (as 0227 does), so no «اخر تعديل» moves.
--    Expected on the data of 2026-12-24: 34 active of 183. The table
--    entry_exit_logs is locked first (SHARE ROW EXCLUSIVE, as long as this
--    migration runs) so no movement can commit between the backfill and the
--    trigger; movements wait the few milliseconds of the apply.
--
-- I. NO NEW INDEX. The per-client check uses idx_logs_company_id then the
--    unit's (equipment_id, movement_context, recorded_at, id) index, and the
--    trigger's neighbour lookups use that same index. A partial index on
--    (company_id) WHERE site entry would only spare the heap visits of a
--    client's workshop-free past rows: 1278 site movements in all today
--    (the largest client has a few hundred), so it is not needed.
--
-- Rollout: apply before deploying the clients-list column; the list reads
-- the column and, before the apply, falls back to the list without it.
--
-- WHAT THE LEAD PROVES in the rolled-back rehearsal: the brief
-- side-session-notes/…/0289-client-status.md.

-- ===========================================================================
-- 0. No movement commits between the backfill and the trigger
-- ===========================================================================
LOCK TABLE public.entry_exit_logs IN SHARE ROW EXCLUSIVE MODE;

-- ===========================================================================
-- A. The column
-- ===========================================================================
ALTER TABLE public.companies
  ADD COLUMN has_units_inside boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.companies.has_units_inside IS
  '0289 (owner 2026-12-23, «اذا ماله حركة او اخر معدة عنده خرجت تصير حالته غير نشط»): the client''s status «نشط» (true) / «غير نشط» (false). True while at least one unit''s latest site movement by (recorded_at, id) is an ENTRY of this client: per client, a nested workshop stay and a sold or ended unit inside still count. Written only by sync_company_active_status (trigger entry_exit_logs_company_status); never edited (guard_company_active_status); a change of it alone does not move updated_at.';

-- ===========================================================================
-- B. The definition
-- ===========================================================================
CREATE FUNCTION public.company_has_units_inside(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.entry_exit_logs e
    WHERE e.company_id = p_company_id
      AND e.movement_context = 'site'
      AND e.movement_type = 'entry'
      AND NOT EXISTS (
        SELECT 1
        FROM public.entry_exit_logs n
        WHERE n.equipment_id = e.equipment_id
          AND n.movement_context = 'site'
          AND (n.recorded_at, n.id) > (e.recorded_at, e.id)
      )
  );
$$;

REVOKE ALL ON FUNCTION public.company_has_units_inside(uuid) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.company_has_units_inside(uuid) IS
  '0289: the ONE definition of a client''s status: true when at least one unit''s latest site movement by (recorded_at, id) is an ENTRY of this client. Internal: read by sync_company_active_status and the 0289 backfill.';

-- ===========================================================================
-- C. The worker
-- ===========================================================================
CREATE FUNCTION public.sync_company_active_status(p_company_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inside boolean;
  v_rows integer;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN false;
  END IF;

  -- Serialise the clients' recomputes: lock first, read in a later statement
  -- (a fresh READ COMMITTED snapshot). NO KEY UPDATE leaves the foreign keys'
  -- KEY SHARE locks of other movements alone.
  PERFORM 1
  FROM public.companies c
  WHERE c.id = p_company_id
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT public.company_has_units_inside(p_company_id) INTO v_inside;

  PERFORM set_config('app.company_status_sync', p_company_id::text, true);
  UPDATE public.companies
  SET has_units_inside = v_inside
  WHERE id = p_company_id
    AND has_units_inside IS DISTINCT FROM v_inside;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  PERFORM set_config('app.company_status_sync', '', true);

  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_company_active_status(uuid) FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.sync_company_active_status(uuid) IS
  '0289: recomputes ONE client''s has_units_inside from entry_exit_logs (company_has_units_inside) and writes it only when it changed; returns whether it changed. Locks the client row FOR NO KEY UPDATE, then reads in a later statement, so two units of one client leaving at once end right. Sets app.company_status_sync to the client''s id for its own update (guard_company_active_status). Internal: called by the movement trigger and refresh_company_active_status.';

-- ===========================================================================
-- D. The movement trigger
-- ===========================================================================
CREATE FUNCTION public.company_active_status_on_movement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_companies uuid[] := ARRAY[]::uuid[];
  v_neighbour uuid;
  v_company uuid;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_companies := v_companies || OLD.company_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_companies := v_companies || NEW.company_id;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.movement_context = 'site' THEN
    -- The site row right before the new one: the only row whose "latest"
    -- the new row can take away.
    SELECT l.company_id INTO v_neighbour
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = NEW.equipment_id
      AND l.movement_context = 'site'
      AND (l.recorded_at, l.id) < (NEW.recorded_at, NEW.id)
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1;
    v_companies := v_companies || v_neighbour;
  ELSIF TG_OP = 'DELETE' AND OLD.movement_context = 'site' THEN
    -- The site row right before the deleted one: the only row that can
    -- become the latest again.
    SELECT l.company_id INTO v_neighbour
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = OLD.equipment_id
      AND l.movement_context = 'site'
      AND (l.recorded_at, l.id) < (OLD.recorded_at, OLD.id)
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1;
    v_companies := v_companies || v_neighbour;
  ELSIF TG_OP = 'UPDATE'
        AND (OLD.movement_context = 'site' OR NEW.movement_context = 'site')
        AND (OLD.equipment_id, OLD.recorded_at, OLD.movement_type, OLD.movement_context)
            IS DISTINCT FROM
            (NEW.equipment_id, NEW.recorded_at, NEW.movement_type, NEW.movement_context) THEN
    -- A row moved in a site chain: every client named on a site row of the
    -- old and the new unit.
    v_companies := v_companies || ARRAY(
      SELECT DISTINCT l.company_id
      FROM public.entry_exit_logs l
      WHERE l.equipment_id IN (OLD.equipment_id, NEW.equipment_id)
        AND l.movement_context = 'site'
        AND l.company_id IS NOT NULL
    );
  END IF;

  FOR v_company IN
    SELECT DISTINCT c
    FROM unnest(v_companies) AS c
    WHERE c IS NOT NULL
    ORDER BY c
  LOOP
    BEGIN
      PERFORM public.sync_company_active_status(v_company);
    EXCEPTION WHEN OTHERS THEN
      -- A client's status never fails a movement (owner); a stale value is
      -- logged here and repaired by refresh_company_active_status().
      RAISE WARNING '0289: the status of client % was not updated: % (%)',
        v_company, SQLERRM, SQLSTATE;
    END;
  END LOOP;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.company_active_status_on_movement() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.company_active_status_on_movement() IS
  '0289: AFTER trigger function of entry_exit_logs — recomputes, in ascending id, every client a movement change can touch: OLD and NEW company_id; on an insert or delete of a site row, the client of the site row right before it on the unit; on an update that moves a row in a site chain, every client on a site row of the old and the new unit. Each recompute is caught and logged as a WARNING: a client''s status never fails a movement. Not callable by clients.';

CREATE TRIGGER entry_exit_logs_company_status
  AFTER INSERT OR DELETE OR UPDATE OF equipment_id, movement_type, movement_context, recorded_at, company_id
  ON public.entry_exit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.company_active_status_on_movement();

-- ===========================================================================
-- E. The repair, for companies_projects.edit
-- ===========================================================================
CREATE FUNCTION public.refresh_company_active_status()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_fixed integer := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('companies_projects.edit') THEN
    RAISE EXCEPTION 'company_status_refresh_denied' USING ERRCODE = '42501';
  END IF;

  FOR v_id IN
    SELECT c.id FROM public.companies c ORDER BY c.id
  LOOP
    IF public.sync_company_active_status(v_id) THEN
      v_fixed := v_fixed + 1;
    END IF;
  END LOOP;

  RETURN v_fixed;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_company_active_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_company_active_status() TO authenticated;

COMMENT ON FUNCTION public.refresh_company_active_status() IS
  '0289: for companies_projects.edit (else company_status_refresh_denied, 42501). Recomputes every client''s has_units_inside in ascending id through sync_company_active_status and returns how many rows it corrected: 0 means no client drifted (a recompute the movement trigger caught and logged as a WARNING is repaired here).';

-- ===========================================================================
-- F. «اخر تعديل» does not move for the status alone
-- ===========================================================================
CREATE FUNCTION public.companies_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.has_units_inside IS DISTINCT FROM OLD.has_units_inside
     AND (to_jsonb(NEW) - ARRAY['has_units_inside', 'updated_at', 'name_ar_search'])
         = (to_jsonb(OLD) - ARRAY['has_units_inside', 'updated_at', 'name_ar_search']) THEN
    -- Only the status changed (the worker): not an edit of the client.
    NEW.updated_at := OLD.updated_at;
  ELSE
    -- Every other update, as update_updated_at() (0001).
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.companies_touch_updated_at() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.companies_touch_updated_at() IS
  '0289: BEFORE UPDATE function of trg_companies_updated_at — sets updated_at = now() like update_updated_at(), except when has_units_inside is the ONLY change (the row compared as jsonb without has_units_inside, updated_at and the generated name_ar_search): then updated_at keeps its value, so a client''s status never moves its «اخر تعديل».';

DROP TRIGGER IF EXISTS trg_companies_updated_at ON public.companies;
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.companies_touch_updated_at();

-- ===========================================================================
-- G. The guard: only the worker writes the status
-- ===========================================================================
CREATE FUNCTION public.guard_company_active_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.has_units_inside THEN
      RAISE EXCEPTION 'company_status_read_only' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.has_units_inside IS DISTINCT FROM OLD.has_units_inside
        AND COALESCE(current_setting('app.company_status_sync', true), '')
            <> NEW.id::text THEN
    RAISE EXCEPTION 'company_status_read_only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_company_active_status() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.guard_company_active_status() IS
  '0289: BEFORE INSERT OR UPDATE on companies — has_units_inside is written only by sync_company_active_status (the transaction-local marker app.company_status_sync = the row''s id); any other change of it, or a new client inserted active, is company_status_read_only (42501).';

CREATE TRIGGER guard_company_active_status
  BEFORE INSERT OR UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.guard_company_active_status();

-- ===========================================================================
-- H. The backfill: not an edit by a user, so updated_at does not move
-- ===========================================================================
ALTER TABLE public.companies DISABLE TRIGGER trg_companies_updated_at;
ALTER TABLE public.companies DISABLE TRIGGER guard_company_active_status;

UPDATE public.companies c
SET has_units_inside = true
WHERE public.company_has_units_inside(c.id);

ALTER TABLE public.companies ENABLE TRIGGER guard_company_active_status;
ALTER TABLE public.companies ENABLE TRIGGER trg_companies_updated_at;

NOTIFY pgrst, 'reload schema';
