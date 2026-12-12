-- 0240: the inquiry names the last exit of a unit the reader cannot open
--
-- Owner 2026-12-12 («خل الايجنت الثاني يشتغل على الـ Migration حق اخر حركة»,
-- after «نبغى يظهر لهم تفاصيل مثل المشروع والفورمين فقط لاخر حركة»): a
-- foreman who looks up a unit that is OUTSIDE (its latest movement an exit
-- recorded in another foreman's visit) read «لا توجد حركات بعد», or his own
-- older exit. He should read the last exit: the project and the foreman of a
-- project exit, who is responsible for a workshop exit, and its date. Nothing
-- more: no company, driver, «ترقيم الشركة», photo or movement id.
--
-- One new, narrow function. Nothing existing changes: no policy, no table, no
-- other function (get_equipment_presence stays the 0195 definition), so the
-- live screens are untouched whether or not this migration is applied. The
-- new screen falls back to the place and date get_equipment_presence already
-- answers when this function is absent.
--
-- Independent of 0239.

-- ===========================================================================
-- get_equipment_last_exit: the unit's latest movement, when it is an EXIT
-- ===========================================================================
-- Gate: the gate of get_equipment_presence (0195): movements.read or a
-- movement create key. The context and the time go to everyone the gate
-- passes (get_equipment_presence already answers them as last_movement_*);
-- the project and the person only when can_access_movement() allows the exit
-- or the caller holds a create key, exactly as the names of an open visit.
--
-- The person is the foreman of the visit: the supervisor of the ENTRY the
-- exit closes (the movement just before it in its own context, by
-- (recorded_at, id), when that is an entry), else the exit's own recorder (a
-- legacy exit with no entry). The inquiry shows the entry's foreman on every
-- stay of «سجل الزيارات» for the same reason.
--
-- No row when the unit never moved or its latest movement is an entry.
CREATE FUNCTION public.get_equipment_last_exit(p_equipment_id uuid)
RETURNS TABLE(
  exit_context text,
  exit_at timestamptz,
  project_name_ar text,
  project_name_en text,
  foreman_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_can_record boolean;
BEGIN
  -- Fail closed: no session, no profile, no role or no key is rejected.
  IF auth.uid() IS NULL OR NOT (
    public.has_permission('movements.read')
    OR public.has_permission('movements.site.create')
    OR public.has_permission('movements.workshop.create')
  ) THEN
    RAISE EXCEPTION 'authenticated role required' USING ERRCODE = '42501';
  END IF;

  v_can_record := public.has_permission('movements.site.create')
    OR public.has_permission('movements.workshop.create');

  RETURN QUERY
  SELECT
    lm.movement_context::text,
    lm.recorded_at,
    CASE
      WHEN lm.movement_context = 'site' AND (acc.can_read OR v_can_record)
      THEN pr.name_ar::text
    END,
    CASE
      WHEN lm.movement_context = 'site' AND (acc.can_read OR v_can_record)
      THEN pr.name_en::text
    END,
    CASE WHEN acc.can_read OR v_can_record THEN sup.full_name::text END
  FROM (
    -- The unit's latest movement overall.
    SELECT l.id, l.movement_type, l.movement_context, l.recorded_at,
           l.project_id, l.supervisor_id
    FROM public.entry_exit_logs l
    WHERE l.equipment_id = p_equipment_id
    ORDER BY l.recorded_at DESC, l.id DESC
    LIMIT 1
  ) lm
  -- The movement just before it in its own context: the entry it closes.
  LEFT JOIN LATERAL (
    SELECT b.movement_type, b.project_id, b.supervisor_id
    FROM public.entry_exit_logs b
    WHERE b.equipment_id = p_equipment_id
      AND b.movement_context = lm.movement_context
      AND (b.recorded_at, b.id) < (lm.recorded_at, lm.id)
    ORDER BY b.recorded_at DESC, b.id DESC
    LIMIT 1
  ) pe ON pe.movement_type = 'entry'
  LEFT JOIN public.projects pr
    ON pr.id = COALESCE(lm.project_id, pe.project_id)
  LEFT JOIN public.profiles sup
    ON sup.id = COALESCE(pe.supervisor_id, lm.supervisor_id)
  CROSS JOIN LATERAL (
    SELECT public.can_access_movement(lm.id) AS can_read
  ) acc
  WHERE lm.movement_type = 'exit';
END;
$$;

REVOKE ALL ON FUNCTION public.get_equipment_last_exit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_equipment_last_exit(uuid) TO authenticated;

COMMENT ON FUNCTION public.get_equipment_last_exit(uuid) IS
  '0240: one row when the unit''s latest movement (by (recorded_at, id)) is an EXIT, else none: its context and time, the project of a site exit and the foreman of the visit (the supervisor of the entry it closes, else the exit''s recorder). Gate as get_equipment_presence: movements.read or a create key. The context and time always; the project and foreman names only when can_access_movement() allows the exit or the caller holds a create key. Never the company, driver, contractor code or a movement id. Read by the inquiry page for a reader whose access hides that exit.';

-- A new RPC: PostgREST learns it from its schema cache.
NOTIFY pgrst, 'reload schema';
