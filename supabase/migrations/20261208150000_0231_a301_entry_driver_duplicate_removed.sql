-- 0231: the duplicate driver «حسين النعمي» leaves the open visit of A301.
--
-- Owner, 2026-12-08, with the entry id: «هذي الدخولية شيل حسين النعمي من سجل
-- تغييرات السائقين حقها».
--
-- What was there (read on 2026-12-08):
--   * 2026-10-14 15:26 UTC  Quick Create made the driver «حسين النعمي»
--     (mobile +966533459791, no id number), a second record of the driver
--     «حسين سالم عبدالله النعمي» (mobile 0533459791, on file since
--     2026-09-10).
--   * 2026-10-14 15:32 UTC  the site entry of A301 was recorded with the
--     duplicate as its driver. The visit is still open.
--   * 2026-10-15 07:59 UTC  System Manager changed the visit's driver from
--     the duplicate to the real record (movement_driver_changes
--     61ddee74-45ee-42ac-8c9e-66920762d6c7, no note).
--   The entry and that one change are the only rows that name the duplicate.
--
-- What this does: exactly what admin_correct_visit_driver(entry, NULL, real
-- driver) does (0166), which needs a signed-in admin and so cannot run from
-- a migration: the entry driver becomes the real record, and the change,
-- now from a driver to the same driver, is deleted. The audit trigger of
-- entry_exit_logs records the entry update (no actor). Every trigger stays
-- on. The duplicate driver record itself is not touched.
--
-- If the correction was already made by hand (the entry carries the real
-- driver and has no change left), this is a no-op. Any other state refuses.

DO $fix$
DECLARE
  c_entry constant uuid := '23aad7f9-1380-4863-a037-b6ebac34e270';
  c_change constant uuid := '61ddee74-45ee-42ac-8c9e-66920762d6c7';
  c_duplicate constant uuid := 'e10bc253-e437-43a2-807b-d124bd5daecb';
  c_driver constant uuid := 'a62e5a1d-700d-426b-87f4-80604a8153bd';
  v_entry public.entry_exit_logs;
  v_driver_name text;
  v_changes integer;
  v_n integer;
BEGIN
  SELECT l.* INTO v_entry
  FROM public.entry_exit_logs l
  WHERE l.id = c_entry
    AND l.movement_type = 'entry'
    AND l.movement_context = 'site'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'fix_0231: the entry is not found';
  END IF;

  -- The key of the sequence trigger, after the row lock.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_entry.equipment_id::text, 0));

  SELECT d.full_name INTO v_driver_name
  FROM public.drivers d
  WHERE d.id = c_driver;
  IF NOT FOUND OR v_driver_name IS DISTINCT FROM 'حسين سالم عبدالله النعمي' THEN
    RAISE EXCEPTION 'fix_0231: the real driver record is not as read';
  END IF;

  SELECT count(*) INTO v_changes
  FROM public.movement_driver_changes c
  WHERE c.entry_log_id = c_entry;

  -- Already corrected by hand.
  IF v_entry.driver_id = c_driver AND v_changes = 0 THEN
    RAISE NOTICE 'fix_0231: nothing to do, the entry already carries the real driver';
    RETURN;
  END IF;

  IF v_entry.driver_id IS DISTINCT FROM c_duplicate THEN
    RAISE EXCEPTION 'fix_0231: the entry driver is not the duplicate';
  END IF;

  SELECT count(*) INTO v_n
  FROM public.movement_driver_changes c
  WHERE c.entry_log_id = c_entry
    AND c.id = c_change
    AND c.previous_driver_id = c_duplicate
    AND c.new_driver_id = c_driver;
  IF v_changes <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'fix_0231: the driver changes of the entry are not as read';
  END IF;

  -- The visit is open: no later project movement of the unit carries a driver
  -- taken from this chain.
  IF EXISTS (
    SELECT 1
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = v_entry.equipment_id
      AND n.movement_context = 'site'
      AND (n.recorded_at, n.id) > (v_entry.recorded_at, v_entry.id)
  ) THEN
    RAISE EXCEPTION 'fix_0231: the visit is no longer open';
  END IF;

  UPDATE public.entry_exit_logs l
  SET driver_id = c_driver,
      driver_name = v_driver_name
  WHERE l.id = c_entry;

  DELETE FROM public.movement_driver_changes c
  WHERE c.id = c_change;

  -- Self-check: the visit names the real driver only.
  SELECT count(*) INTO v_n
  FROM public.entry_exit_logs l
  WHERE l.id = c_entry
    AND l.driver_id = c_driver
    AND l.driver_name = v_driver_name;
  IF v_n <> 1
     OR EXISTS (
       SELECT 1 FROM public.movement_driver_changes c WHERE c.entry_log_id = c_entry
     )
     OR EXISTS (
       SELECT 1 FROM public.entry_exit_logs l WHERE l.driver_id = c_duplicate
     )
     OR EXISTS (
       SELECT 1
       FROM public.movement_driver_changes c
       WHERE c.previous_driver_id = c_duplicate OR c.new_driver_id = c_duplicate
     ) THEN
    RAISE EXCEPTION 'fix_0231: self-check failed';
  END IF;

  RAISE NOTICE 'fix_0231: entry % now carries %, 1 driver change removed', c_entry, v_driver_name;
END;
$fix$;
