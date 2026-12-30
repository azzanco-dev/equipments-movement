-- TAKWEEN'S DATABASE ONLY. Never run on the first company's database.
-- Kept outside supabase/migrations on purpose (see t0001). Apply it by hand,
-- in one transaction, after a rolled-back rehearsal. It is safe to run again.
--
-- t0002: the workshop link, THIS side (the receiver).
--
-- Owner 2026-12-29: the first company's workshop records the workshop entries
-- and exits of this company's units on its own site. Its server copies every
-- such movement here: the photos too, the old ones too, with no mark on the
-- movement, one way only.
--
-- How it works (docs/features/takween-branch.md, «The workshop link»):
--   * The sending server signs in here as ONE dedicated account, named in
--     workshop_copy_config. Every function and the Storage rule below answer
--     that account only; an admin is refused too. No service-role key and no
--     new permission key.
--   * workshop_copy_apply_unit receives the WHOLE workshop chain of one unit
--     as it is at the sender (contract 1, tests/fixtures/
--     workshopLinkPayload.json) and brings the copy to the same state:
--     removes, corrects, then adds in (recorded_at, id) order, and stops at
--     the first movement that cannot be stored. It answers with the photos it
--     still misses.
--   * Each photo is uploaded under the exact name this side announced, then
--     workshop_copy_confirm_photo links it to its movement.
--   * The existing rules are neither changed nor bypassed: the sequence
--     trigger, the photo limit and path rules and the audit run on every row.
--     No function, trigger or policy of the migrations is re-created, so an
--     update from main never undoes this file.
--
-- The names start with workshop_copy (the receiver); the sender's own objects
-- (main's migration 0311, which arrives here with an update and stays off)
-- start with workshop_link.
--
-- After it, with the account created on the Users page (any role but admin):
--   SELECT public.workshop_copy_set_account('<email of the writer account>');

-- ===========================================================================
-- 1. Tables
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.workshop_copy_config (
  id boolean PRIMARY KEY DEFAULT true
    CONSTRAINT workshop_copy_config_single_row CHECK (id),
  link_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.workshop_copy_config IS
  't0002: one row. link_user_id = the one account that may write the copies; NULL = the link is off. Set by workshop_copy_set_account.';

INSERT INTO public.workshop_copy_config (id) VALUES (true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.workshop_copy_units (
  source_equipment_id uuid PRIMARY KEY,
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE CASCADE,
  -- The sender's claim number of the last snapshot applied.
  last_version bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.workshop_copy_units IS
  't0002: which unit here a unit of the sender is, and the last snapshot applied to it.';

CREATE TABLE IF NOT EXISTS public.workshop_copy_movements (
  source_movement_id uuid PRIMARY KEY,
  movement_id uuid NOT NULL UNIQUE
    REFERENCES public.entry_exit_logs(id) ON DELETE CASCADE,
  source_equipment_id uuid NOT NULL
    REFERENCES public.workshop_copy_units(source_equipment_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workshop_copy_movements_unit_idx
  ON public.workshop_copy_movements (source_equipment_id);
COMMENT ON TABLE public.workshop_copy_movements IS
  't0002: the sender''s movement and its copy here. A copied movement is known only by this table.';

CREATE TABLE IF NOT EXISTS public.workshop_copy_photos (
  source_photo_id uuid PRIMARY KEY,
  movement_id uuid NOT NULL REFERENCES public.entry_exit_logs(id) ON DELETE CASCADE,
  -- The one object name the link account may upload.
  file_path text NOT NULL UNIQUE,
  sort_order integer NOT NULL DEFAULT 0,
  -- NULL until the file is here and linked.
  photo_id uuid REFERENCES public.entry_exit_photos(id) ON DELETE SET NULL,
  -- Removed at the sender; goes as soon as another photo is linked.
  stale boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workshop_copy_photos_movement_idx
  ON public.workshop_copy_photos (movement_id);
COMMENT ON TABLE public.workshop_copy_photos IS
  't0002: the sender''s photos of the copied movements: the announced name, then the linked photo.';

DROP TRIGGER IF EXISTS workshop_copy_config_updated_at ON public.workshop_copy_config;
CREATE TRIGGER workshop_copy_config_updated_at
  BEFORE UPDATE ON public.workshop_copy_config
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
DROP TRIGGER IF EXISTS workshop_copy_units_updated_at ON public.workshop_copy_units;
CREATE TRIGGER workshop_copy_units_updated_at
  BEFORE UPDATE ON public.workshop_copy_units
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
DROP TRIGGER IF EXISTS workshop_copy_photos_updated_at ON public.workshop_copy_photos;
CREATE TRIGGER workshop_copy_photos_updated_at
  BEFORE UPDATE ON public.workshop_copy_photos
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.workshop_copy_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workshop_copy_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workshop_copy_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workshop_copy_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workshop_copy_config FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.workshop_copy_units FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.workshop_copy_movements FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.workshop_copy_photos FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 2. The one caller
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.is_workshop_copy_caller()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workshop_copy_config c
    WHERE c.id
      AND c.link_user_id IS NOT NULL
      AND c.link_user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.is_workshop_copy_caller() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workshop_copy_caller() TO authenticated;

-- ===========================================================================
-- 3. Which unit here
-- ===========================================================================
-- {"id": uuid} or {"code": reason}. The sender's current code against the
-- current codes here, then against the previous codes here, then the
-- sender's previous codes against the current codes here.
CREATE OR REPLACE FUNCTION public.workshop_copy_find_unit(p_unit jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text := upper(btrim(p_unit ->> 'code'));
  v_ids uuid[];
  v_unit public.equipment;
  v_plate text := regexp_replace(upper(COALESCE(p_unit ->> 'plate_number', '')), '[\s-]+', '', 'g');
BEGIN
  SELECT array_agg(e.id) INTO v_ids
  FROM public.equipment e
  WHERE upper(btrim(e.code)) = v_code;

  IF v_ids IS NULL THEN
    SELECT array_agg(DISTINCT ch.equipment_id) INTO v_ids
    FROM public.equipment_code_changes ch
    WHERE upper(btrim(ch.old_code)) = v_code;
  END IF;

  IF v_ids IS NULL THEN
    SELECT array_agg(DISTINCT e.id) INTO v_ids
    FROM jsonb_array_elements_text(p_unit -> 'previous_codes') AS old(code)
    JOIN public.equipment e ON upper(btrim(e.code)) = upper(btrim(old.code));
  END IF;

  IF v_ids IS NULL THEN
    RETURN jsonb_build_object('code', 'unit_not_found');
  END IF;
  IF cardinality(v_ids) > 1 THEN
    RETURN jsonb_build_object('code', 'unit_ambiguous');
  END IF;

  SELECT e.* INTO v_unit FROM public.equipment e WHERE e.id = v_ids[1];
  IF v_unit.ownership_status IS DISTINCT FROM 'takween' THEN
    RETURN jsonb_build_object('code', 'unit_other_owner');
  END IF;

  -- A generated number (U001, U1A2B3) is given on BOTH sites, each to its own
  -- unit: the code alone proves nothing, the plate has to agree. A unit with
  -- its own code and no plate is matched by the code (the first rehearsal,
  -- 2026-12-30: fifteen such units were refused for having no plate).
  IF v_code ~ '^U[0-9A-F]+$'
     OR upper(btrim(v_unit.code)) ~ '^U[0-9A-F]+$' THEN
    IF v_plate = ''
       OR regexp_replace(upper(COALESCE(v_unit.plate_number, '')), '[\s-]+', '', 'g')
          IS DISTINCT FROM v_plate THEN
      RETURN jsonb_build_object('code', 'unit_not_confirmed');
    END IF;
  END IF;

  RETURN jsonb_build_object('id', v_unit.id);
END;
$$;
REVOKE ALL ON FUNCTION public.workshop_copy_find_unit(jsonb)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 4. Photos removed at the sender
-- ===========================================================================
-- A workshop movement keeps at least one photo (0104), so the last removed
-- photo stays until its replacement is linked. The file itself is left to
-- the site's own orphan cleanup.
CREATE OR REPLACE FUNCTION public.workshop_copy_drop_stale_photos(p_movement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_photo record;
BEGIN
  DELETE FROM public.workshop_copy_photos c
  WHERE c.movement_id = p_movement_id AND c.stale AND c.photo_id IS NULL;

  FOR v_photo IN
    SELECT c.source_photo_id, c.photo_id
    FROM public.workshop_copy_photos c
    WHERE c.movement_id = p_movement_id AND c.stale
    ORDER BY c.sort_order, c.source_photo_id
  LOOP
    EXIT WHEN (
      SELECT count(*) FROM public.entry_exit_photos p
      WHERE p.entry_exit_log_id = p_movement_id
    ) <= 1;
    DELETE FROM public.entry_exit_photos p WHERE p.id = v_photo.photo_id;
    DELETE FROM public.workshop_copy_photos c
    WHERE c.source_photo_id = v_photo.source_photo_id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.workshop_copy_drop_stale_photos(uuid)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 5. Bring one unit to the sender's state
-- ===========================================================================
-- Answers
--   { "ok": true | false,
--     "code": why it stopped, or null,
--     "failed_movement": the sender's movement it stopped at, or null,
--     "applied": copied movements written by this call,
--     "missing_photos": [ { "source_id", "path" } … ] }
-- What was written before the stop stays. Never raises for a refusal of the
-- data: only for a caller that is not the link account (workshop_copy_forbidden).
CREATE OR REPLACE FUNCTION public.workshop_copy_apply_unit(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_source uuid;
  v_version bigint;
  v_found jsonb;
  v_equipment_id uuid;
  v_unit public.workshop_copy_units;
  v_item record;
  v_log public.entry_exit_logs;
  v_recorder uuid;
  v_before integer;
  v_code text;
  v_failed uuid;
  v_applied integer := 0;
  v_copy_id uuid;
BEGIN
  IF NOT public.is_workshop_copy_caller() THEN
    RAISE EXCEPTION 'workshop_copy_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_payload -> 'contract' IS DISTINCT FROM '1'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'contract_unknown',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;
  v_source := public.safe_uuid(p_payload #>> '{unit,source_id}');
  IF v_source IS NULL
     OR jsonb_typeof(p_payload -> 'version') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_payload #> '{unit,previous_codes}') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_payload -> 'movements') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'payload_invalid',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;
  v_version := (p_payload ->> 'version')::bigint;

  -- One copy at a time on this side.
  PERFORM pg_advisory_xact_lock(hashtextextended('workshop_copy', 0));

  v_found := public.workshop_copy_find_unit(p_payload -> 'unit');
  v_equipment_id := (v_found ->> 'id')::uuid;
  IF v_equipment_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', v_found ->> 'code',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;

  SELECT u.* INTO v_unit
  FROM public.workshop_copy_units u
  WHERE u.source_equipment_id = v_source;
  IF FOUND THEN
    IF v_unit.last_version > v_version THEN
      -- An older snapshot arriving late: a newer one is already here.
      RETURN jsonb_build_object('ok', true, 'code', NULL,
        'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
    END IF;
    IF v_unit.equipment_id <> v_equipment_id AND EXISTS (
      SELECT 1 FROM public.workshop_copy_movements m
      WHERE m.source_equipment_id = v_source
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'unit_mismatch',
        'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.workshop_copy_units u
    JOIN public.workshop_copy_movements m ON m.source_equipment_id = u.source_equipment_id
    WHERE u.equipment_id = v_equipment_id
      AND u.source_equipment_id <> v_source
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unit_already_linked',
      'failed_movement', NULL, 'applied', 0, 'missing_photos', '[]'::jsonb);
  END IF;
  INSERT INTO public.workshop_copy_units (source_equipment_id, equipment_id, last_version)
  VALUES (v_source, v_equipment_id, v_version)
  ON CONFLICT (source_equipment_id) DO UPDATE
    SET equipment_id = EXCLUDED.equipment_id, last_version = EXCLUDED.last_version;

  -- The project's lock order: the movement rows, then the unit's key.
  PERFORM 1
  FROM public.entry_exit_logs l
  JOIN public.workshop_copy_movements m ON m.movement_id = l.id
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
      SELECT m.movement_id
      FROM public.workshop_copy_movements m
      JOIN public.entry_exit_logs l ON l.id = m.movement_id
      WHERE m.source_equipment_id = v_source
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
          WHERE public.safe_uuid(e.item ->> 'source_id') = m.source_movement_id
        )
      ORDER BY l.recorded_at DESC, l.id DESC
    LOOP
      -- The marker of admin_delete_movement, read by
      -- protect_workshop_required_photo (0104).
      PERFORM set_config('app.movement_delete', v_item.movement_id::text, true);
      DELETE FROM public.entry_exit_photos p WHERE p.entry_exit_log_id = v_item.movement_id;
      DELETE FROM public.entry_exit_logs l WHERE l.id = v_item.movement_id;
      PERFORM set_config('app.movement_delete', '', true);
      v_applied := v_applied + 1;
    END LOOP;

    FOR v_item IN
      SELECT
        s.source_id,
        m.movement_id,
        s.item ->> 'type' AS movement_type,
        (s.item ->> 'recorded_at')::timestamptz AS recorded_at,
        lower(btrim(s.item ->> 'recorder_email')) AS recorder_email,
        s.item ->> 'purpose' AS purpose,
        s.item ->> 'notes' AS notes
      FROM (
        SELECT e.item, e.pos, public.safe_uuid(e.item ->> 'source_id') AS source_id
        FROM jsonb_array_elements(p_payload -> 'movements') WITH ORDINALITY AS e(item, pos)
      ) s
      JOIN public.workshop_copy_movements m
        ON m.source_movement_id = s.source_id
       AND m.source_equipment_id = v_source
      ORDER BY s.pos
    LOOP
      v_failed := v_item.source_id;
      SELECT l.* INTO v_log FROM public.entry_exit_logs l WHERE l.id = v_item.movement_id;
      SELECT p.id INTO v_recorder
      FROM auth.users u
      JOIN public.profiles p ON p.id = u.id
      WHERE lower(btrim(u.email)) = v_item.recorder_email;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'copy_recorder_not_found';
      END IF;
      IF v_item.recorded_at > now() THEN
        RAISE EXCEPTION 'movement time cannot be in the future';
      END IF;
      IF v_log.movement_type IS DISTINCT FROM v_item.movement_type
         OR v_log.supervisor_id IS DISTINCT FROM v_recorder
         OR v_log.recorded_at IS DISTINCT FROM v_item.recorded_at
         OR v_log.notes IS DISTINCT FROM v_item.notes
         OR v_log.workshop_purpose IS DISTINCT FROM v_item.purpose THEN
        UPDATE public.entry_exit_logs l
        SET movement_type = v_item.movement_type,
            supervisor_id = v_recorder,
            recorded_at = v_item.recorded_at,
            notes = v_item.notes,
            workshop_purpose = v_item.purpose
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
    v_code := public.workshop_copy_error_code(SQLERRM);
    RAISE LOG 't0002: a workshop copy was refused (%, %)', v_code, SQLSTATE;
  END;

  -- -------------------------------------------------------------------------
  -- B. Add what is new, in the sender's order, up to the first refusal.
  -- -------------------------------------------------------------------------
  IF v_code IS NULL THEN
    FOR v_item IN
      SELECT
        s.source_id,
        s.item ->> 'type' AS movement_type,
        s.item ->> 'recorded_at' AS recorded_at,
        lower(btrim(s.item ->> 'recorder_email')) AS recorder_email,
        s.item ->> 'purpose' AS purpose,
        s.item ->> 'notes' AS notes,
        other.source_equipment_id AS copied_under
      FROM (
        SELECT e.item, e.pos, public.safe_uuid(e.item ->> 'source_id') AS source_id
        FROM jsonb_array_elements(p_payload -> 'movements') WITH ORDINALITY AS e(item, pos)
      ) s
      LEFT JOIN public.workshop_copy_movements other ON other.source_movement_id = s.source_id
      WHERE other.source_equipment_id IS DISTINCT FROM v_source
      ORDER BY s.pos
    LOOP
      BEGIN
        IF v_item.copied_under IS NOT NULL THEN
          RAISE EXCEPTION 'copy_movement_in_other_unit';
        END IF;
        SELECT p.id INTO v_recorder
        FROM auth.users u
        JOIN public.profiles p ON p.id = u.id
        WHERE lower(btrim(u.email)) = v_item.recorder_email;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'copy_recorder_not_found';
        END IF;

        -- The sender's id is kept as the row's own id: rows of the same
        -- moment are ordered by id, so a new id could turn an entry and its
        -- exit around. It is shown nowhere.
        INSERT INTO public.entry_exit_logs (
          id, equipment_id, supervisor_id, movement_type, movement_context,
          registration_method, notes, recorded_at
        ) VALUES (
          v_item.source_id, v_equipment_id, v_recorder, v_item.movement_type,
          'workshop', 'manual', v_item.notes, v_item.recorded_at::timestamptz
        )
        RETURNING id INTO v_copy_id;
        -- The sequence trigger clears the purpose for a caller who may not
        -- classify (0135); it was set by a classifier at the sender.
        IF v_item.purpose IS NOT NULL THEN
          UPDATE public.entry_exit_logs l
          SET workshop_purpose = v_item.purpose
          WHERE l.id = v_copy_id;
        END IF;
        INSERT INTO public.workshop_copy_movements (
          source_movement_id, movement_id, source_equipment_id
        ) VALUES (v_item.source_id, v_copy_id, v_source);
        v_applied := v_applied + 1;
      EXCEPTION WHEN OTHERS THEN
        v_code := public.workshop_copy_error_code(SQLERRM);
        v_failed := v_item.source_id;
        RAISE LOG 't0002: a workshop copy was refused (%, %)', v_code, SQLSTATE;
      END;
      EXIT WHEN v_code IS NOT NULL;
    END LOOP;
  END IF;

  -- -------------------------------------------------------------------------
  -- C. The photos of the movements that are here.
  -- -------------------------------------------------------------------------
  UPDATE public.workshop_copy_photos c
  SET stale = true
  FROM public.workshop_copy_movements m
  WHERE m.source_equipment_id = v_source
    AND c.movement_id = m.movement_id
    AND NOT c.stale
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
      CROSS JOIN LATERAL jsonb_array_elements(e.item -> 'photos') AS ph(photo)
      WHERE public.safe_uuid(ph.photo ->> 'source_id') = c.source_photo_id
    );

  INSERT INTO public.workshop_copy_photos (source_photo_id, movement_id, file_path, sort_order)
  SELECT
    public.safe_uuid(ph.photo ->> 'source_id'),
    l.id,
    -- <uploader>/<movement>/<file>, the one shape 0109 accepts.
    l.supervisor_id::text || '/' || l.id::text || '/' || (ph.photo ->> 'source_id')
      || '.' || CASE WHEN ph.photo ->> 'ext' IN ('png', 'webp') THEN ph.photo ->> 'ext' ELSE 'jpg' END,
    COALESCE((ph.photo ->> 'sort_order')::integer, 0)
  FROM jsonb_array_elements(p_payload -> 'movements') AS e(item)
  CROSS JOIN LATERAL jsonb_array_elements(e.item -> 'photos') AS ph(photo)
  JOIN public.workshop_copy_movements m
    ON m.source_movement_id = public.safe_uuid(e.item ->> 'source_id')
   AND m.source_equipment_id = v_source
  JOIN public.entry_exit_logs l ON l.id = m.movement_id
  WHERE public.safe_uuid(ph.photo ->> 'source_id') IS NOT NULL
  ON CONFLICT (source_photo_id) DO UPDATE
    SET sort_order = EXCLUDED.sort_order, stale = false
    WHERE workshop_copy_photos.stale
       OR workshop_copy_photos.sort_order IS DISTINCT FROM EXCLUDED.sort_order;

  UPDATE public.entry_exit_photos p
  SET sort_order = c.sort_order
  FROM public.workshop_copy_photos c
  JOIN public.workshop_copy_movements m ON m.movement_id = c.movement_id
  WHERE m.source_equipment_id = v_source
    AND p.id = c.photo_id
    AND NOT c.stale
    AND p.sort_order IS DISTINCT FROM c.sort_order;

  FOR v_item IN
    SELECT DISTINCT c.movement_id
    FROM public.workshop_copy_photos c
    JOIN public.workshop_copy_movements m ON m.movement_id = c.movement_id
    WHERE m.source_equipment_id = v_source AND c.stale
  LOOP
    PERFORM public.workshop_copy_drop_stale_photos(v_item.movement_id);
  END LOOP;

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
      JOIN public.workshop_copy_movements m ON m.movement_id = c.movement_id
      JOIN public.entry_exit_logs l ON l.id = c.movement_id
      WHERE m.source_equipment_id = v_source
        AND c.photo_id IS NULL
        AND NOT c.stale
    ), '[]'::jsonb)
  );
END;
$$;
COMMENT ON FUNCTION public.workshop_copy_apply_unit(jsonb) IS
  't0002: the link account only (workshop_copy_forbidden, 42501). Brings one unit''s copied workshop movements to the sender''s state (contract 1) under the unit''s sequence key, stops at the first refusal with a safe code, and lists the photos still missing.';

-- ===========================================================================
-- 6. A refusal in one safe word
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.workshop_copy_error_code(p_message text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_message LIKE '%copy_recorder_not_found%' THEN 'recorder_not_found'
    WHEN p_message LIKE '%copy_movement_in_other_unit%' THEN 'movement_in_other_unit'
    WHEN p_message LIKE '%sequence would be invalid%'
      OR p_message LIKE '%no prior entry found%'
      OR p_message LIKE '%exit_equipment_on_site%' THEN 'sequence_conflict'
    WHEN p_message LIKE '%cannot be in the future%' THEN 'future_time'
    WHEN p_message LIKE '%workshop role required%' THEN 'link_role_missing'
    WHEN p_message LIKE '%maximum 3 photos%' THEN 'photo_limit'
    ELSE 'apply_failed'
  END;
$$;
REVOKE ALL ON FUNCTION public.workshop_copy_error_code(text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.workshop_copy_apply_unit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_copy_apply_unit(jsonb) TO authenticated;

-- ===========================================================================
-- 7. Link a photo whose file has arrived
-- ===========================================================================
-- Answers { "ok": true } or { "ok": false, "code": reason }.
CREATE OR REPLACE FUNCTION public.workshop_copy_confirm_photo(p_source_photo_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_photo public.workshop_copy_photos;
  v_metadata jsonb;
  v_photo_id uuid;
  v_code text;
BEGIN
  IF NOT public.is_workshop_copy_caller() THEN
    RAISE EXCEPTION 'workshop_copy_forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('workshop_copy', 0));

  SELECT c.* INTO v_photo
  FROM public.workshop_copy_photos c
  WHERE c.source_photo_id = p_source_photo_id
    AND NOT c.stale;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'photo_not_expected');
  END IF;
  IF v_photo.photo_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true);
  END IF;

  SELECT o.metadata INTO v_metadata
  FROM storage.objects o
  WHERE o.bucket_id = 'log-photos' AND o.name = v_photo.file_path;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'photo_not_uploaded');
  END IF;
  -- 10 MB, JPEG / PNG / WEBP: the rule of the movement photos.
  IF COALESCE((v_metadata ->> 'size')::bigint, 0) NOT BETWEEN 1 AND 10485760
     OR COALESCE(v_metadata ->> 'mimetype', '') NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'photo_invalid');
  END IF;

  BEGIN
    PERFORM public.workshop_copy_drop_stale_photos(v_photo.movement_id);
    INSERT INTO public.entry_exit_photos (entry_exit_log_id, file_path, uploaded_by, sort_order)
    VALUES (
      v_photo.movement_id,
      v_photo.file_path,
      -- The officer the name was announced under (0109: uploader = folder).
      split_part(v_photo.file_path, '/', 1)::uuid,
      v_photo.sort_order
    )
    RETURNING id INTO v_photo_id;
    UPDATE public.workshop_copy_photos c
    SET photo_id = v_photo_id
    WHERE c.source_photo_id = p_source_photo_id;
    PERFORM public.workshop_copy_drop_stale_photos(v_photo.movement_id);
  EXCEPTION WHEN OTHERS THEN
    v_code := public.workshop_copy_error_code(SQLERRM);
    IF v_code <> 'photo_limit' THEN
      v_code := 'photo_failed';
    END IF;
    RAISE LOG 't0002: a workshop photo was refused (%, %)', v_code, SQLSTATE;
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END;
  RETURN jsonb_build_object('ok', true);
END;
$$;
COMMENT ON FUNCTION public.workshop_copy_confirm_photo(uuid) IS
  't0002: the link account only. Links an announced photo to its movement once its file is in the bucket with an accepted type and size.';
REVOKE ALL ON FUNCTION public.workshop_copy_confirm_photo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_copy_confirm_photo(uuid) TO authenticated;

-- ===========================================================================
-- 8. Storage: upload an announced name, nothing else
-- ===========================================================================
-- INSERT only: the link account cannot read, replace or delete a file.
CREATE OR REPLACE FUNCTION public.workshop_copy_expects_photo(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_workshop_copy_caller() AND EXISTS (
    SELECT 1
    FROM public.workshop_copy_photos c
    WHERE c.file_path = p_name
      AND c.photo_id IS NULL
      AND NOT c.stale
  );
$$;
REVOKE ALL ON FUNCTION public.workshop_copy_expects_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_copy_expects_photo(text) TO authenticated;

DROP POLICY IF EXISTS insert_log_photos_workshop_copy ON storage.objects;
CREATE POLICY insert_log_photos_workshop_copy ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'log-photos'
  AND (SELECT public.is_workshop_copy_caller())
  AND public.workshop_copy_expects_photo(name)
);

-- ===========================================================================
-- 9. Set-up: SQL editor only
-- ===========================================================================
-- Names the account and gives it a role with the ONE key the sequence
-- trigger asks of whoever writes a workshop movement. Refuses an admin and an
-- account that recorded movements.
CREATE OR REPLACE FUNCTION public.workshop_copy_set_account(p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT p.id INTO v_user_id
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id
  WHERE lower(btrim(u.email)) = lower(btrim(p_email));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workshop_copy_account_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.profile_roles pr
    WHERE pr.profile_id = v_user_id AND pr.role_key = 'admin'
  ) OR EXISTS (
    SELECT 1 FROM public.entry_exit_logs l WHERE l.supervisor_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'workshop_copy_account_in_use' USING ERRCODE = '55000',
      HINT = 'Use a new account made for the link only.';
  END IF;

  INSERT INTO public.roles (key, name_ar, name_en, description_ar, description_en)
  VALUES (
    'workshop_copy', 'حساب نسخ حركات الورشة', 'Workshop copy account',
    'حساب يستخدمه النظام وحده لاستقبال حركات الورشة.',
    'Used by the system alone to receive the workshop movements.'
  )
  ON CONFLICT (key) DO NOTHING;
  INSERT INTO public.role_permissions (role_key, permission_key, scope)
  VALUES ('workshop_copy', 'movements.workshop.create', NULL)
  ON CONFLICT (role_key, permission_key) DO NOTHING;
  INSERT INTO public.profile_roles (profile_id, role_key)
  VALUES (v_user_id, 'workshop_copy')
  ON CONFLICT (profile_id) DO UPDATE SET role_key = EXCLUDED.role_key;

  UPDATE public.workshop_copy_config SET link_user_id = v_user_id WHERE id;
  RETURN v_user_id;
END;
$$;
REVOKE ALL ON FUNCTION public.workshop_copy_set_account(text)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 10. The file's own check
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'workshop\_copy\_%' OR p.proname = 'is_workshop_copy_caller')
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 't0002: a copy function is open to anon';
  END IF;
  IF has_function_privilege('authenticated', 'public.workshop_copy_set_account(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 't0002: the set-up function is open to signed-in users';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
