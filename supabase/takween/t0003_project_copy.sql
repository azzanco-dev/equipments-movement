-- TAKWEEN'S DATABASE ONLY. Never run on the first company's database.
-- Kept outside supabase/migrations on purpose (see t0001). Needs t0002. Apply
-- it by hand, in one transaction, after a rolled-back rehearsal. It is safe to
-- run again.
--
-- t0003: the copy of the PROJECT movements (context «site»), THIS side.
--
-- Owner 2026-12-30: the project movements the first company recorded for this
-- company's units on its own site come here too, like the workshop movements
-- of t0002: with their photos, one way, with no mark on the movement.
--   * Every copied visit is under ONE company, named by the set-up call below,
--     never the end client of the first site.
--   * The project is the real one, matched by name. It is never created.
--   * «مو لازم السواقين تجاوز هذي النقطة»: no driver is created. An entry
--     takes driver_id only when a driver with the same id_number is here;
--     otherwise the sender's name is kept in driver_name, or nothing.
--   * The recorder is the profile here with the recorder's email.
--
-- What it shares with t0002: the one caller (is_workshop_copy_caller), the way
-- a unit is found (workshop_copy_find_unit), the copy lock, and everything
-- about photos (workshop_copy_photos, the Storage rule,
-- workshop_copy_confirm_photo: they know a movement by its id only). What it
-- does NOT share: the units and movements tables, because
-- workshop_copy_apply_unit deletes every movement mapped in ITS table that its
-- payload does not name.
--
-- The existing rules are neither changed nor bypassed:
--   * enforce_movement_sequence (0197) runs on every new row. On an EXIT it
--     writes the company, project, contractor code and driver of the entry it
--     closes. It runs on INSERT only, so a CORRECTED exit gets the same facts
--     from this function.
--   * A project entry needs a driver (0120, latest 0197) and a project exit a
--     purpose (0115, latest 0156). Both triggers let an import of old rows
--     through: the transaction-local setting app.movement_excel_import AND a
--     caller who holds movements.import. This is such an import, so the
--     function uses that setting, for one row at a time and only for a row
--     that lacks the fact. The permission is still asked of the real caller by
--     the triggers: without it the row is refused (link_role_missing).
--   * So the caller needs movements.site.create, movements.import and
--     movements.exit_cross_context (an exit recorded by somebody else than its
--     entry). The admin holds them; t0002's link account does not.
--
-- The payload, contract 1 (tests/fixtures/projectCopyPayload.json), is the
-- WHOLE project chain of one unit as it is at the sender:
--   { "contract": 1,
--     "kind": "project",        -- anything else is payload_invalid
--     "version": <whole number>,-- an older one than the last applied is ignored
--     "unit": { "source_id": uuid, "code": text, "previous_codes": [text],
--               "plate_number": text | null,
--               "unnumbered": boolean },          -- decides nothing (t0002)
--     "movements": [ {
--       "source_id": uuid,      -- kept as the id of the row here
--       "type": "entry" | "exit",
--       "recorded_at": timestamp with its zone, full precision,
--       "recorder_email": text,
--       "project": { "name_ar": text | null, "name_en": text | null },
--       "driver": { "id_number": text | null, "name": text | null } | null,
--       "exit_purpose": "maintenance" | "work_completed" | null, -- exits only
--       "contractor_equipment_code": text | null,
--       "notes": text | null,
--       "photos": [ { "source_id": uuid, "sort_order": integer,
--                     "ext": "jpg" | "png" | "webp" } ] } ] }
-- The project, driver and contractor code of an EXIT are not used: an exit
-- takes them from its entry. An empty «movements» removes every copy.
-- NEVER send this payload to workshop_copy_apply_unit: t0002 does not look at
-- «kind».
--
-- After it, the company (exact Arabic name in companies):
--   SELECT public.project_copy_set_company('<name_ar>');

DO $$
BEGIN
  IF to_regclass('public.workshop_copy_photos') IS NULL
     OR to_regprocedure('public.is_workshop_copy_caller()') IS NULL
     OR to_regprocedure('public.workshop_copy_find_unit(jsonb)') IS NULL
     OR to_regprocedure('public.workshop_copy_confirm_photo(uuid)') IS NULL THEN
    RAISE EXCEPTION 't0003: t0002 is not on this database';
  END IF;
END;
$$;

-- ===========================================================================
-- 1. Tables
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.project_copy_config (
  id boolean PRIMARY KEY DEFAULT true
    CONSTRAINT project_copy_config_single_row CHECK (id),
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.project_copy_config IS
  't0003: one row. company_id = the one company of every copied project movement; NULL = nothing is copied. Set by project_copy_set_company.';

INSERT INTO public.project_copy_config (id) VALUES (true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.project_copy_units (
  source_equipment_id uuid PRIMARY KEY,
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE CASCADE,
  -- The sender's number of the last snapshot applied.
  last_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.project_copy_units IS
  't0003: which unit here a unit of the sender is, and the last project snapshot applied to it.';

CREATE TABLE IF NOT EXISTS public.project_copy_movements (
  source_movement_id uuid PRIMARY KEY,
  movement_id uuid NOT NULL UNIQUE
    REFERENCES public.entry_exit_logs(id) ON DELETE CASCADE,
  source_equipment_id uuid NOT NULL
    REFERENCES public.project_copy_units(source_equipment_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS project_copy_movements_unit_idx
  ON public.project_copy_movements (source_equipment_id);
COMMENT ON TABLE public.project_copy_movements IS
  't0003: the sender''s project movement and its copy here. A copied movement is known only by this table.';

DROP TRIGGER IF EXISTS project_copy_config_updated_at ON public.project_copy_config;
CREATE TRIGGER project_copy_config_updated_at
  BEFORE UPDATE ON public.project_copy_config
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
DROP TRIGGER IF EXISTS project_copy_units_updated_at ON public.project_copy_units;
CREATE TRIGGER project_copy_units_updated_at
  BEFORE UPDATE ON public.project_copy_units
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.project_copy_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_copy_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_copy_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_copy_config FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.project_copy_units FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.project_copy_movements FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 2. Which project here
-- ===========================================================================
-- {"id": uuid} or {"code": reason}. The Arabic name first, then the English.
CREATE OR REPLACE FUNCTION public.project_copy_find_project(p_project jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(p.id) INTO v_ids
  FROM public.projects p
  WHERE lower(btrim(p.name_ar)) = NULLIF(lower(btrim(p_project ->> 'name_ar')), '');

  IF v_ids IS NULL THEN
    SELECT array_agg(p.id) INTO v_ids
    FROM public.projects p
    WHERE lower(btrim(p.name_en)) = NULLIF(lower(btrim(p_project ->> 'name_en')), '');
  END IF;

  IF v_ids IS NULL THEN
    RETURN jsonb_build_object('code', 'project_not_found');
  END IF;
  IF cardinality(v_ids) > 1 THEN
    RETURN jsonb_build_object('code', 'project_ambiguous');
  END IF;
  RETURN jsonb_build_object('id', v_ids[1]);
END;
$$;
REVOKE ALL ON FUNCTION public.project_copy_find_project(jsonb)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 3. A refusal in one safe word
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.project_copy_error_code(p_message text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_message LIKE '%copy_recorder_not_found%' THEN 'recorder_not_found'
    WHEN p_message LIKE '%copy_movement_in_other_unit%' THEN 'movement_in_other_unit'
    WHEN p_message LIKE '%copy_project_not_found%' THEN 'project_not_found'
    WHEN p_message LIKE '%copy_project_ambiguous%' THEN 'project_ambiguous'
    WHEN p_message LIKE '%sequence would be invalid%'
      OR p_message LIKE '%no prior entry found%'
      OR p_message LIKE '%exit_equipment_in_workshop%' THEN 'sequence_conflict'
    -- A project entry while the unit is inside the workshop here: its workshop
    -- exit has to come first (0195).
    WHEN p_message LIKE '%equipment_in_workshop%' THEN 'unit_in_workshop'
    WHEN p_message LIKE '%cannot be in the future%' THEN 'future_time'
    -- The caller lacks one of the permissions named in the header.
    WHEN p_message LIKE '%foreman role required%'
      OR p_message LIKE '%exit_not_entry_owner%'
      OR p_message LIKE '%site_entry_driver_required%'
      OR p_message LIKE '%exit_purpose_required%' THEN 'link_role_missing'
    -- The copy has work of this site on it: a PO, a contract or months of its
    -- card (0193, 0252), or a driver change recorded here (0040).
    WHEN p_message LIKE '%movement_on_po%'
      OR p_message LIKE '%card_has_other_visits%'
      OR p_message LIKE '%movement_driver_changes%' THEN 'movement_in_use'
    ELSE 'apply_failed'
  END;
$$;
REVOKE ALL ON FUNCTION public.project_copy_error_code(text)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 4. Bring one unit to the sender's state
-- ===========================================================================
-- Answers, like workshop_copy_apply_unit:
--   { "ok": true | false,
--     "code": why it stopped, or null,
--     "failed_movement": the sender's movement it stopped at, or null,
--     "applied": copied movements written by this call,
--     "missing_photos": [ { "source_id", "path" } … ] }
-- What was written before the stop stays. A refusal of the data never raises:
-- only a caller that is not the link account does (workshop_copy_forbidden).
CREATE OR REPLACE FUNCTION public.project_copy_apply_unit(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source uuid;
  v_version bigint;
  v_valid boolean := false;
  v_company_id uuid;
  v_found jsonb;
  v_equipment_id uuid;
  v_unit public.project_copy_units;
  v_item record;
  v_log public.entry_exit_logs;
  v_entry public.entry_exit_logs;
  v_new public.entry_exit_logs;
  v_import boolean;
  v_before integer;
  v_code text;
  v_failed uuid;
  v_applied integer := 0;
BEGIN
  IF NOT public.is_workshop_copy_caller() THEN
    RAISE EXCEPTION 'workshop_copy_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_payload -> 'contract' IS DISTINCT FROM '1'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'contract_unknown',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;

  -- The whole payload is read once before anything is written: a missing id
  -- would otherwise read as «removed at the sender». A value of the wrong
  -- shape raises here and is the same refusal.
  v_source := public.safe_uuid(p_payload #>> '{unit,source_id}');
  IF p_payload -> 'kind' IS NOT DISTINCT FROM '"project"'::jsonb
     AND v_source IS NOT NULL
     AND jsonb_typeof(p_payload -> 'version') IS NOT DISTINCT FROM 'number'
     AND jsonb_typeof(p_payload #> '{unit,previous_codes}') IS NOT DISTINCT FROM 'array'
     AND jsonb_typeof(p_payload -> 'movements') IS NOT DISTINCT FROM 'array' THEN
    BEGIN
      v_version := (p_payload ->> 'version')::bigint;
      SELECT
        COALESCE(bool_and(COALESCE(
          public.safe_uuid(e.item ->> 'source_id') IS NOT NULL
          AND (e.item ->> 'recorded_at')::timestamptz IS NOT NULL
          AND jsonb_typeof(e.item -> 'project') = 'object'
          AND jsonb_typeof(e.item -> 'photos') = 'array'
          AND (
            e.item ->> 'type' = 'entry' AND e.item ->> 'exit_purpose' IS NULL
            OR e.item ->> 'type' = 'exit'
               AND COALESCE(e.item ->> 'exit_purpose', 'maintenance')
                   IN ('maintenance', 'work_completed')
          ), false)), true)
        AND count(DISTINCT public.safe_uuid(e.item ->> 'source_id')) = count(*)
      INTO v_valid
      FROM jsonb_array_elements(p_payload -> 'movements') AS e(item);

      IF v_valid THEN
        SELECT
          COALESCE(bool_and(COALESCE(
            public.safe_uuid(ph.photo ->> 'source_id') IS NOT NULL
            AND (ph.photo ->> 'sort_order')::integer >= 0, false)), true)
          AND count(DISTINCT public.safe_uuid(ph.photo ->> 'source_id')) = count(*)
        INTO v_valid
        FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
        CROSS JOIN LATERAL jsonb_array_elements(e.item -> 'photos') AS ph(photo);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_valid := false;
    END;
  END IF;
  IF NOT v_valid THEN
    RETURN jsonb_build_object('ok', false, 'code', 'payload_invalid',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;

  -- One copy at a time on this side: t0002's key, for both kinds.
  PERFORM pg_advisory_xact_lock(hashtextextended('workshop_copy', 0));

  SELECT c.company_id INTO v_company_id FROM public.project_copy_config c WHERE c.id;
  IF v_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'company_not_set',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;

  v_found := public.workshop_copy_find_unit(p_payload -> 'unit');
  v_equipment_id := (v_found ->> 'id')::uuid;
  IF v_equipment_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', v_found ->> 'code',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;

  SELECT u.* INTO v_unit
  FROM public.project_copy_units u
  WHERE u.source_equipment_id = v_source;
  IF FOUND THEN
    IF v_unit.last_version > v_version THEN
      -- An older snapshot arriving late: a newer one is already here.
      RETURN jsonb_build_object('ok', true, 'code', NULL,
        'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
    END IF;
    IF v_unit.equipment_id <> v_equipment_id AND EXISTS (
      SELECT 1 FROM public.project_copy_movements m
      WHERE m.source_equipment_id = v_source
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'unit_mismatch',
        'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.project_copy_units u
    JOIN public.project_copy_movements m ON m.source_equipment_id = u.source_equipment_id
    WHERE u.equipment_id = v_equipment_id
      AND u.source_equipment_id <> v_source
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unit_already_linked',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;
  INSERT INTO public.project_copy_units (source_equipment_id, equipment_id, last_version)
  VALUES (v_source, v_equipment_id, v_version)
  ON CONFLICT (source_equipment_id) DO UPDATE
    SET equipment_id = EXCLUDED.equipment_id, last_version = EXCLUDED.last_version;

  -- The project's lock order: the movement rows, then the unit's key.
  PERFORM 1
  FROM public.entry_exit_logs l
  JOIN public.project_copy_movements m ON m.movement_id = l.id
  WHERE m.source_equipment_id = v_source
  ORDER BY l.id
  FOR UPDATE OF l;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_equipment_id::text, 0));

  -- -------------------------------------------------------------------------
  -- A. Remove and correct, all or nothing.
  -- -------------------------------------------------------------------------
  BEGIN
    v_before := public.movement_sequence_violations(v_equipment_id);

    FOR v_item IN
      SELECT m.movement_id, m.source_movement_id
      FROM public.project_copy_movements m
      JOIN public.entry_exit_logs l ON l.id = m.movement_id
      WHERE m.source_equipment_id = v_source
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
          WHERE public.safe_uuid(e.item ->> 'source_id') = m.source_movement_id
        )
      ORDER BY l.recorded_at DESC, l.id DESC
    LOOP
      v_failed := v_item.source_movement_id;
      -- Its photos and its rows in the copy tables cascade. An entry's own
      -- card goes with it (guard_movement_with_po, 0252).
      DELETE FROM public.entry_exit_logs l WHERE l.id = v_item.movement_id;
      v_applied := v_applied + 1;
    END LOOP;

    -- The entries first: an exit takes its facts from the corrected entry.
    FOR v_item IN
      SELECT s.*, m.movement_id
      FROM (
        SELECT
          public.safe_uuid(e.item ->> 'source_id') AS source_id,
          e.item ->> 'type' AS movement_type,
          (e.item ->> 'recorded_at')::timestamptz AS recorded_at,
          lower(btrim(e.item ->> 'recorder_email')) AS recorder_email,
          e.item -> 'project' AS project,
          btrim(e.item #>> '{driver,id_number}') AS driver_id_number,
          NULLIF(btrim(e.item #>> '{driver,name}'), '') AS driver_name,
          e.item ->> 'exit_purpose' AS exit_purpose,
          NULLIF(btrim(e.item ->> 'contractor_equipment_code'), '') AS contractor_code,
          e.item ->> 'notes' AS notes
        FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
      ) s
      JOIN public.project_copy_movements m
        ON m.source_movement_id = s.source_id
       AND m.source_equipment_id = v_source
      ORDER BY (s.movement_type = 'exit'), s.recorded_at, s.source_id
    LOOP
      v_failed := v_item.source_id;
      SELECT l.* INTO v_log FROM public.entry_exit_logs l WHERE l.id = v_item.movement_id;
      v_new := v_log;
      v_new.movement_type := v_item.movement_type;
      v_new.recorded_at := v_item.recorded_at;
      v_new.notes := v_item.notes;
      v_new.exit_purpose := v_item.exit_purpose;

      SELECT p.id INTO v_new.supervisor_id
      FROM auth.users u
      JOIN public.profiles p ON p.id = u.id
      WHERE lower(btrim(u.email)) = v_item.recorder_email;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'copy_recorder_not_found';
      END IF;
      IF v_item.recorded_at > now() THEN
        RAISE EXCEPTION 'movement time cannot be in the future';
      END IF;

      IF v_item.movement_type = 'entry' THEN
        v_found := public.project_copy_find_project(v_item.project);
        IF v_found ->> 'id' IS NULL THEN
          RAISE EXCEPTION 'copy_%', v_found ->> 'code';
        END IF;
        v_new.company_id := v_company_id;
        v_new.project_id := (v_found ->> 'id')::uuid;
        v_new.contractor_equipment_code := v_item.contractor_code;
        SELECT d.id, d.full_name INTO v_new.driver_id, v_new.driver_name
        FROM public.drivers d
        WHERE d.id_number = v_item.driver_id_number;
        IF NOT FOUND THEN
          v_new.driver_id := NULL;
          v_new.driver_name := v_item.driver_name;
        ELSIF v_new.driver_id = v_log.driver_id THEN
          -- A snapshot of the same driver is never rewritten.
          v_new.driver_name := v_log.driver_name;
        END IF;
      ELSE
        -- What the sequence trigger writes on a new exit (0195): the facts of
        -- the entry it closes, and the visit's current driver.
        SELECT l.* INTO v_entry
        FROM public.entry_exit_logs l
        WHERE l.equipment_id = v_equipment_id
          AND l.movement_context = 'site'
          AND l.movement_type = 'entry'
          AND l.id <> v_item.movement_id
          AND (l.recorded_at, l.id) < (v_item.recorded_at, v_item.movement_id)
        ORDER BY l.recorded_at DESC, l.id DESC
        LIMIT 1;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'no prior entry found for this equipment';
        END IF;
        v_new.company_id := v_entry.company_id;
        v_new.project_id := v_entry.project_id;
        v_new.contractor_equipment_code := v_entry.contractor_equipment_code;
        SELECT c.new_driver_id, c.new_driver_name INTO v_new.driver_id, v_new.driver_name
        FROM public.movement_driver_changes c
        WHERE c.entry_log_id = v_entry.id
        ORDER BY c.changed_at DESC, c.id DESC
        LIMIT 1;
        IF NOT FOUND THEN
          v_new.driver_id := v_entry.driver_id;
          v_new.driver_name := v_entry.driver_name;
        END IF;
      END IF;

      IF ROW(v_new.movement_type, v_new.supervisor_id, v_new.recorded_at, v_new.company_id,
             v_new.project_id, v_new.contractor_equipment_code, v_new.driver_id,
             v_new.driver_name, v_new.exit_purpose, v_new.notes)
         IS DISTINCT FROM
         ROW(v_log.movement_type, v_log.supervisor_id, v_log.recorded_at, v_log.company_id,
             v_log.project_id, v_log.contractor_equipment_code, v_log.driver_id,
             v_log.driver_name, v_log.exit_purpose, v_log.notes) THEN
        UPDATE public.entry_exit_logs l
        SET movement_type = v_new.movement_type,
            supervisor_id = v_new.supervisor_id,
            recorded_at = v_new.recorded_at,
            company_id = v_new.company_id,
            project_id = v_new.project_id,
            contractor_equipment_code = v_new.contractor_equipment_code,
            driver_id = v_new.driver_id,
            driver_name = v_new.driver_name,
            exit_purpose = v_new.exit_purpose,
            notes = v_new.notes
        WHERE l.id = v_item.movement_id;
        v_applied := v_applied + 1;
      END IF;
    END LOOP;
    v_failed := NULL;

    -- The sequence trigger runs on INSERT only: the same check as the admin
    -- edit (admin_update_movement), an edit may not add a violation.
    IF public.movement_sequence_violations(v_equipment_id) > v_before THEN
      RAISE EXCEPTION 'sequence would be invalid';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_applied := 0;
    v_code := public.project_copy_error_code(SQLERRM);
    RAISE LOG 't0003: a project copy was refused (%, %)', v_code, SQLSTATE;
  END;

  -- -------------------------------------------------------------------------
  -- B. Add what is new, in (recorded_at, id) order, up to the first refusal.
  -- -------------------------------------------------------------------------
  IF v_code IS NULL THEN
    FOR v_item IN
      SELECT s.*, other.source_equipment_id AS copied_under
      FROM (
        SELECT
          public.safe_uuid(e.item ->> 'source_id') AS source_id,
          e.item ->> 'type' AS movement_type,
          (e.item ->> 'recorded_at')::timestamptz AS recorded_at,
          lower(btrim(e.item ->> 'recorder_email')) AS recorder_email,
          e.item -> 'project' AS project,
          btrim(e.item #>> '{driver,id_number}') AS driver_id_number,
          NULLIF(btrim(e.item #>> '{driver,name}'), '') AS driver_name,
          e.item ->> 'exit_purpose' AS exit_purpose,
          NULLIF(btrim(e.item ->> 'contractor_equipment_code'), '') AS contractor_code,
          e.item ->> 'notes' AS notes
        FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
      ) s
      LEFT JOIN public.project_copy_movements other ON other.source_movement_id = s.source_id
      WHERE other.source_equipment_id IS DISTINCT FROM v_source
      ORDER BY s.recorded_at, s.source_id
    LOOP
      BEGIN
        IF v_item.copied_under IS NOT NULL THEN
          RAISE EXCEPTION 'copy_movement_in_other_unit';
        END IF;
        v_new := NULL;
        SELECT p.id INTO v_new.supervisor_id
        FROM auth.users u
        JOIN public.profiles p ON p.id = u.id
        WHERE lower(btrim(u.email)) = v_item.recorder_email;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'copy_recorder_not_found';
        END IF;

        -- An exit is sent bare: the sequence trigger fills it from its entry.
        IF v_item.movement_type = 'entry' THEN
          v_found := public.project_copy_find_project(v_item.project);
          IF v_found ->> 'id' IS NULL THEN
            RAISE EXCEPTION 'copy_%', v_found ->> 'code';
          END IF;
          v_new.company_id := v_company_id;
          v_new.project_id := (v_found ->> 'id')::uuid;
          v_new.contractor_equipment_code := v_item.contractor_code;
          -- With a driver_id the trigger writes the driver's name itself.
          SELECT d.id INTO v_new.driver_id
          FROM public.drivers d
          WHERE d.id_number = v_item.driver_id_number;
          v_new.driver_name := v_item.driver_name;
        END IF;

        -- The import marker (header): this row only, and only for the fact an
        -- old row lacks. The triggers still ask for movements.import.
        v_import := (v_item.movement_type = 'entry' AND v_new.driver_id IS NULL)
          OR (v_item.movement_type = 'exit' AND v_item.exit_purpose IS NULL);
        IF v_import THEN
          PERFORM set_config('app.movement_excel_import', 'true', true);
        END IF;
        -- The sender's id is kept as the row's own id: rows of the same
        -- moment are ordered by id, so a new id could turn an entry and its
        -- exit around. It is shown nowhere.
        INSERT INTO public.entry_exit_logs (
          id, equipment_id, supervisor_id, movement_type, movement_context,
          registration_method, company_id, project_id, contractor_equipment_code,
          driver_id, driver_name, exit_purpose, notes, recorded_at
        ) VALUES (
          v_item.source_id, v_equipment_id, v_new.supervisor_id, v_item.movement_type, 'site',
          'manual', v_new.company_id, v_new.project_id, v_new.contractor_equipment_code,
          v_new.driver_id, v_new.driver_name, v_item.exit_purpose, v_item.notes, v_item.recorded_at
        );
        IF v_import THEN
          PERFORM set_config('app.movement_excel_import', '', true);
        END IF;

        INSERT INTO public.project_copy_movements (
          source_movement_id, movement_id, source_equipment_id
        ) VALUES (v_item.source_id, v_item.source_id, v_source);
        v_applied := v_applied + 1;
      EXCEPTION WHEN OTHERS THEN
        -- The marker goes back with the row.
        v_code := public.project_copy_error_code(SQLERRM);
        v_failed := v_item.source_id;
        RAISE LOG 't0003: a project copy was refused (%, %)', v_code, SQLSTATE;
      END;
      EXIT WHEN v_code IS NOT NULL;
    END LOOP;
  END IF;

  -- -------------------------------------------------------------------------
  -- C. The photos of the movements that are here (t0002's table).
  -- -------------------------------------------------------------------------
  -- A project movement may have no photo at all, so a photo removed at the
  -- sender goes at once. Its file is left to the site's own orphan cleanup.
  UPDATE public.workshop_copy_photos c
  SET stale = true
  FROM public.project_copy_movements m
  WHERE m.source_equipment_id = v_source
    AND c.movement_id = m.movement_id
    AND NOT c.stale
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
      CROSS JOIN LATERAL jsonb_array_elements(e.item -> 'photos') AS ph(photo)
      WHERE public.safe_uuid(ph.photo ->> 'source_id') = c.source_photo_id
    );
  DELETE FROM public.entry_exit_photos p
  USING public.workshop_copy_photos c, public.project_copy_movements m
  WHERE m.source_equipment_id = v_source
    AND c.movement_id = m.movement_id
    AND c.stale
    AND p.id = c.photo_id;
  DELETE FROM public.workshop_copy_photos c
  USING public.project_copy_movements m
  WHERE m.source_equipment_id = v_source
    AND c.movement_id = m.movement_id
    AND c.stale;

  INSERT INTO public.workshop_copy_photos (source_photo_id, movement_id, file_path, sort_order)
  SELECT
    public.safe_uuid(ph.photo ->> 'source_id'),
    l.id,
    -- <uploader>/<movement>/<file>, the one shape 0109 accepts.
    l.supervisor_id::text || '/' || l.id::text || '/' || (ph.photo ->> 'source_id')
      || '.' || CASE WHEN ph.photo ->> 'ext' IN ('png', 'webp') THEN ph.photo ->> 'ext' ELSE 'jpg' END,
    (ph.photo ->> 'sort_order')::integer
  FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
  CROSS JOIN LATERAL jsonb_array_elements(e.item -> 'photos') AS ph(photo)
  JOIN public.project_copy_movements m
    ON m.source_movement_id = public.safe_uuid(e.item ->> 'source_id')
   AND m.source_equipment_id = v_source
  JOIN public.entry_exit_logs l ON l.id = m.movement_id
  ON CONFLICT (source_photo_id) DO UPDATE
    SET sort_order = EXCLUDED.sort_order
    WHERE workshop_copy_photos.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

  UPDATE public.entry_exit_photos p
  SET sort_order = c.sort_order
  FROM public.workshop_copy_photos c
  JOIN public.project_copy_movements m ON m.movement_id = c.movement_id
  WHERE m.source_equipment_id = v_source
    AND p.id = c.photo_id
    AND p.sort_order IS DISTINCT FROM c.sort_order;

  RETURN jsonb_build_object(
    'ok', v_code IS NULL,
    'code', v_code,
    'failed_movement', v_failed,
    'applied', v_applied,
    'missing_photos', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('source_id', c.source_photo_id, 'path', c.file_path)
        ORDER BY l.recorded_at, l.id, c.sort_order, c.source_photo_id
      )
      FROM public.workshop_copy_photos c
      JOIN public.project_copy_movements m ON m.movement_id = c.movement_id
      JOIN public.entry_exit_logs l ON l.id = c.movement_id
      WHERE m.source_equipment_id = v_source
        AND c.photo_id IS NULL
    ), '[]'::jsonb)
  );
END;
$$;
COMMENT ON FUNCTION public.project_copy_apply_unit(jsonb) IS
  't0003: the link account of t0002 only (workshop_copy_forbidden, 42501). Brings one unit''s copied project movements to the sender''s state (contract 1, kind project) under the unit''s sequence key and the one company of project_copy_config, stops at the first refusal with a safe code, and lists the photos still missing. A row without a driver or an exit purpose goes in as an import (app.movement_excel_import, movements.import of the caller).';
REVOKE ALL ON FUNCTION public.project_copy_apply_unit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_copy_apply_unit(jsonb) TO authenticated;

-- ===========================================================================
-- 5. Set-up: SQL editor only
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.project_copy_set_company(p_name_ar text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(c.id) INTO v_ids
  FROM public.companies c
  WHERE lower(btrim(c.name_ar)) = lower(btrim(p_name_ar));
  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'project_copy_company_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF cardinality(v_ids) > 1 THEN
    RAISE EXCEPTION 'project_copy_company_ambiguous' USING ERRCODE = '55000';
  END IF;
  UPDATE public.project_copy_config SET company_id = v_ids[1] WHERE id;
  RETURN v_ids[1];
END;
$$;
REVOKE ALL ON FUNCTION public.project_copy_set_company(text)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 6. The file's own check
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname LIKE 'project\_copy\_%'
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 't0003: a copy function is open to anon';
  END IF;
  IF has_function_privilege('authenticated', 'public.project_copy_set_company(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 't0003: the set-up function is open to signed-in users';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
