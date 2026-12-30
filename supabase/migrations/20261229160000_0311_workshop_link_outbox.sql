-- 0311: the workshop link, OUR side (the sender).
--
-- Owner 2026-12-29 and 2026-12-30: the workshop and the PROJECT entries and
-- exits of Takween's units are recorded on OUR site; every such movement is
-- copied to Takween's own database behind the scenes: with its photos, the
-- old ones too, with no mark on the copy, one way only. A failed copy never
-- blocks or delays our movement and is retried. The names say «workshop»
-- because the link began there; they cover both.
--
-- How it works (docs/features/integrations.md, «The workshop link»):
--   * AFTER triggers on entry_exit_logs and entry_exit_photos write one
--     outbox row per change of a movement, workshop or project, of a unit whose
--     ownership_status is 'takween'. A failure there is caught: the outbox
--     never fails a movement.
--   * Our server (src/lib/server/workshopLink.ts) signs in as ONE dedicated
--     account, claims a unit, sends the unit's whole workshop chain and then
--     its whole project chain as they are NOW, and records one outcome. The rows say WHAT changed and when; the
--     payload is always the current state, so repeats and late rows are
--     harmless.
--   * OFF by default: while workshop_link_config.link_user_id is NULL the
--     triggers write nothing and the functions refuse everybody. The other
--     site runs the same migrations and never sets it.
--
-- No service-role key and no new permission key: the server's functions and
-- the Storage rule answer only the one account named in the config row; the
-- admin list is gated on settings.integrations.
--
-- No stored row changes. No existing function, trigger or policy is
-- re-created.
--
-- Rollout: apply; deploy; set the server variables; then, in the SQL editor,
--   SELECT public.workshop_link_set_account('<email of the reader account>');
--   SELECT public.workshop_link_backfill();   -- once, on the owner's word

-- ===========================================================================
-- 1. The configuration (one row)
-- ===========================================================================
CREATE TABLE public.workshop_link_config (
  id boolean PRIMARY KEY DEFAULT true
    CONSTRAINT workshop_link_config_single_row CHECK (id),
  link_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_run_at timestamptz,
  -- A short safe code, never raw text.
  last_run_error text
    CONSTRAINT workshop_link_config_error_format
      CHECK (last_run_error IS NULL OR last_run_error ~ '^[a-z0-9_]{1,40}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.workshop_link_config IS
  '0311: one row. link_user_id = the one account our server signs in with to deliver the outbox; NULL = the link is off (nothing is queued). Set by workshop_link_set_account. No client role reads or writes it.';

CREATE TRIGGER workshop_link_config_updated_at
  BEFORE UPDATE ON public.workshop_link_config
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.workshop_link_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workshop_link_config FROM PUBLIC, anon, authenticated;

INSERT INTO public.workshop_link_config (id) VALUES (true)
ON CONFLICT (id) DO NOTHING;

-- ===========================================================================
-- 2. The outbox
-- ===========================================================================
CREATE TABLE public.workshop_link_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE CASCADE,
  -- No foreign key: a deleted movement is an event too.
  movement_id uuid NOT NULL,
  event text NOT NULL
    CONSTRAINT workshop_link_outbox_event_check
      CHECK (event IN (
        'movement_created', 'movement_updated', 'movement_deleted',
        'photo_changed', 'backfill'
      )),
  status text NOT NULL DEFAULT 'pending'
    CONSTRAINT workshop_link_outbox_status_check
      CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  -- A short safe code, never raw text.
  last_error text
    CONSTRAINT workshop_link_outbox_error_format
      CHECK (last_error IS NULL OR last_error ~ '^[a-z0-9_]{1,40}$'),
  -- The movement the unit stopped at, when the failure names one.
  failed_movement_id uuid,
  -- The claim that is sending the row (see workshop_link_claim).
  claim_version bigint,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.workshop_link_outbox IS
  '0311: one row per change of a workshop or project movement of a Takween unit, waiting to be copied to the other site. Written by the two link triggers and workshop_link_backfill, moved on by workshop_link_claim / workshop_link_complete. The unit of delivery is the equipment: every open row of a unit goes together. No client role reads or writes it; the admin reads workshop_link_status().';

CREATE INDEX workshop_link_outbox_open_idx
  ON public.workshop_link_outbox (equipment_id, id)
  WHERE status <> 'sent';
CREATE INDEX workshop_link_outbox_equipment_idx
  ON public.workshop_link_outbox (equipment_id);

CREATE TRIGGER workshop_link_outbox_updated_at
  BEFORE UPDATE ON public.workshop_link_outbox
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.workshop_link_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workshop_link_outbox FROM PUBLIC, anon, authenticated;

-- The order of the claims. The other side ignores a snapshot older than the
-- last one it applied.
CREATE SEQUENCE public.workshop_link_version_seq AS bigint;
REVOKE ALL ON SEQUENCE public.workshop_link_version_seq
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 3. Writing the outbox
-- ===========================================================================
CREATE FUNCTION public.workshop_link_enqueue(
  p_equipment_id uuid,
  p_movement_id uuid,
  p_event text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.workshop_link_config c
    WHERE c.id AND c.link_user_id IS NOT NULL
  ) THEN
    RETURN;
  END IF;
  INSERT INTO public.workshop_link_outbox (equipment_id, movement_id, event)
  SELECT e.id, p_movement_id, p_event
  FROM public.equipment e
  WHERE e.id = p_equipment_id
    AND e.ownership_status = 'takween';
END;
$$;

COMMENT ON FUNCTION public.workshop_link_enqueue(uuid, uuid, text) IS
  '0311: one outbox row for a movement of a Takween unit; nothing while the link is off or for any other unit. Internal.';

REVOKE ALL ON FUNCTION public.workshop_link_enqueue(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.workshop_link_movement_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      IF NEW.movement_context IN ('workshop', 'site') THEN
        PERFORM public.workshop_link_enqueue(NEW.equipment_id, NEW.id, 'movement_created');
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF OLD.movement_context IN ('workshop', 'site') THEN
        PERFORM public.workshop_link_enqueue(OLD.equipment_id, OLD.id, 'movement_deleted');
      END IF;
    ELSIF (OLD.movement_context IN ('workshop', 'site')
        OR NEW.movement_context IN ('workshop', 'site'))
      AND (
        NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
        OR NEW.supervisor_id IS DISTINCT FROM OLD.supervisor_id
        OR NEW.movement_type IS DISTINCT FROM OLD.movement_type
        OR NEW.movement_context IS DISTINCT FROM OLD.movement_context
        OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at
        OR NEW.notes IS DISTINCT FROM OLD.notes
        OR NEW.workshop_purpose IS DISTINCT FROM OLD.workshop_purpose
        OR NEW.project_id IS DISTINCT FROM OLD.project_id
        OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
        OR NEW.driver_name IS DISTINCT FROM OLD.driver_name
        OR NEW.exit_purpose IS DISTINCT FROM OLD.exit_purpose
        OR NEW.contractor_equipment_code IS DISTINCT FROM OLD.contractor_equipment_code
      ) THEN
      -- A movement moved to another unit: the unit it left goes first, so
      -- the copy is taken away there before it is made again here.
      IF NEW.equipment_id IS DISTINCT FROM OLD.equipment_id THEN
        PERFORM public.workshop_link_enqueue(OLD.equipment_id, OLD.id, 'movement_updated');
      END IF;
      PERFORM public.workshop_link_enqueue(NEW.equipment_id, NEW.id, 'movement_updated');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- The link never fails a movement.
    RAISE WARNING '0311: a movement was not queued for the link (%)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.workshop_link_movement_changed() IS
  '0311: AFTER trigger function of entry_exit_logs. Queues every insert, delete and real change of a workshop or project movement of a Takween unit, in what the payloads carry. Any failure is caught and logged as a WARNING. Not callable by clients.';

REVOKE ALL ON FUNCTION public.workshop_link_movement_changed()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER entry_exit_logs_workshop_link
  AFTER INSERT OR UPDATE OR DELETE ON public.entry_exit_logs
  FOR EACH ROW EXECUTE FUNCTION public.workshop_link_movement_changed();

CREATE FUNCTION public.workshop_link_photo_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_movement_id uuid := CASE
    WHEN TG_OP = 'DELETE' THEN OLD.entry_exit_log_id
    ELSE NEW.entry_exit_log_id
  END;
  v_equipment_id uuid;
BEGIN
  BEGIN
    -- With the whole movement gone the row is not found: its own trigger
    -- queues the delete.
    SELECT l.equipment_id INTO v_equipment_id
    FROM public.entry_exit_logs l
    WHERE l.id = v_movement_id
      AND l.movement_context IN ('workshop', 'site');
    IF FOUND THEN
      PERFORM public.workshop_link_enqueue(v_equipment_id, v_movement_id, 'photo_changed');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '0311: a movement photo was not queued for the link (%)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.workshop_link_photo_changed() IS
  '0311: AFTER trigger function of entry_exit_photos. Queues the movement of a workshop or project photo that was added, removed or reordered. Any failure is caught and logged as a WARNING. Not callable by clients.';

REVOKE ALL ON FUNCTION public.workshop_link_photo_changed()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER entry_exit_photos_workshop_link
  AFTER INSERT OR DELETE OR UPDATE OF sort_order ON public.entry_exit_photos
  FOR EACH ROW EXECUTE FUNCTION public.workshop_link_photo_changed();

-- ===========================================================================
-- 4. The one caller
-- ===========================================================================
CREATE FUNCTION public.is_workshop_link_caller()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.workshop_link_config c
    WHERE c.id
      AND c.link_user_id IS NOT NULL
      AND c.link_user_id = auth.uid()
  );
$$;

COMMENT ON FUNCTION public.is_workshop_link_caller() IS
  '0311: true only for the account named in workshop_link_config. No session or no configured account is false; an admin is false too.';

REVOKE ALL ON FUNCTION public.is_workshop_link_caller() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_workshop_link_caller() TO authenticated;

-- ===========================================================================
-- 5. The payloads: a unit's two chains as they are now (contract 1 each)
-- ===========================================================================
-- The workshop chain, for workshop_copy_apply_unit of the other site.
-- Pinned by tests/fixtures/workshopLinkPayload.json, the same file on both
-- sites. A new field or meaning is a new contract number.
CREATE FUNCTION public.workshop_link_unit_payload(
  p_equipment_id uuid,
  p_version bigint
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'contract', 1,
    'version', p_version,
    'unit', jsonb_build_object(
      'source_id', e.id,
      'code', e.code,
      'previous_codes', COALESCE((
        SELECT jsonb_agg(DISTINCT ch.old_code)
        FROM public.equipment_code_changes ch
        WHERE ch.equipment_id = e.id
          AND upper(btrim(ch.old_code)) <> upper(btrim(e.code))
      ), '[]'::jsonb),
      'plate_number', e.plate_number,
      'unnumbered', e.numbering_status = 'unnumbered'
    ),
    'movements', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'source_id', l.id,
          'type', l.movement_type,
          'recorded_at', to_char(l.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'recorder_email', lower(btrim(u.email)),
          'purpose', l.workshop_purpose,
          'notes', l.notes,
          'photos', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'source_id', p.id,
                'sort_order', p.sort_order,
                'ext', CASE
                  WHEN lower(p.file_path) LIKE '%.png' THEN 'png'
                  WHEN lower(p.file_path) LIKE '%.webp' THEN 'webp'
                  ELSE 'jpg'
                END
              )
              ORDER BY p.sort_order, p.id
            )
            FROM public.entry_exit_photos p
            WHERE p.entry_exit_log_id = l.id
          ), '[]'::jsonb)
        )
        ORDER BY l.recorded_at, l.id
      )
      FROM public.entry_exit_logs l
      LEFT JOIN auth.users u ON u.id = l.supervisor_id
      WHERE l.equipment_id = e.id
        AND l.movement_context = 'workshop'
    ), '[]'::jsonb)
  )
  FROM public.equipment e
  WHERE e.id = p_equipment_id;
$$;

COMMENT ON FUNCTION public.workshop_link_unit_payload(uuid, bigint) IS
  '0311: the workshop chain of a unit in (recorded_at, id) order with its photos'' ids, the shape the other site''s workshop_copy_apply_unit reads (contract 1). Internal: it carries the recorder''s email.';

REVOKE ALL ON FUNCTION public.workshop_link_unit_payload(uuid, bigint)
  FROM PUBLIC, anon, authenticated;

-- The unit's PROJECT chain, for project_copy_apply_unit of the other site
-- (contract 1, kind project). Pinned by tests/fixtures/projectCopyPayload.json,
-- the same file on both sites. An exit carries no driver: there it takes the
-- one of the entry it closes. The driver is the linked record as it is now;
-- the name kept on the movement speaks only when no record is linked.
CREATE FUNCTION public.workshop_link_unit_project_payload(
  p_equipment_id uuid,
  p_version bigint
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'contract', 1,
    'kind', 'project',
    'version', p_version,
    'unit', jsonb_build_object(
      'source_id', e.id,
      'code', e.code,
      'previous_codes', COALESCE((
        SELECT jsonb_agg(DISTINCT ch.old_code)
        FROM public.equipment_code_changes ch
        WHERE ch.equipment_id = e.id
          AND upper(btrim(ch.old_code)) <> upper(btrim(e.code))
      ), '[]'::jsonb),
      'plate_number', e.plate_number,
      'unnumbered', e.numbering_status = 'unnumbered'
    ),
    'movements', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'source_id', l.id,
          'type', l.movement_type,
          'recorded_at', to_char(l.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'recorder_email', lower(btrim(u.email)),
          'project', jsonb_build_object(
            'name_ar', pr.name_ar,
            'name_en', pr.name_en
          ),
          'driver', CASE
            WHEN l.movement_type <> 'entry' THEN NULL
            WHEN d.id IS NOT NULL THEN jsonb_build_object(
              'id_number', d.id_number,
              'name', d.full_name
            )
            WHEN NULLIF(btrim(l.driver_name), '') IS NOT NULL THEN jsonb_build_object(
              'id_number', NULL,
              'name', l.driver_name
            )
          END,
          'exit_purpose', CASE WHEN l.movement_type = 'exit' THEN l.exit_purpose END,
          'contractor_equipment_code', l.contractor_equipment_code,
          'notes', l.notes,
          'photos', COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'source_id', p.id,
                'sort_order', p.sort_order,
                'ext', CASE
                  WHEN lower(p.file_path) LIKE '%.png' THEN 'png'
                  WHEN lower(p.file_path) LIKE '%.webp' THEN 'webp'
                  ELSE 'jpg'
                END
              )
              ORDER BY p.sort_order, p.id
            )
            FROM public.entry_exit_photos p
            WHERE p.entry_exit_log_id = l.id
          ), '[]'::jsonb)
        )
        ORDER BY l.recorded_at, l.id
      )
      FROM public.entry_exit_logs l
      LEFT JOIN auth.users u ON u.id = l.supervisor_id
      LEFT JOIN public.projects pr ON pr.id = l.project_id
      LEFT JOIN public.drivers d ON d.id = l.driver_id
      WHERE l.equipment_id = e.id
        AND l.movement_context = 'site'
    ), '[]'::jsonb)
  )
  FROM public.equipment e
  WHERE e.id = p_equipment_id;
$$;

COMMENT ON FUNCTION public.workshop_link_unit_project_payload(uuid, bigint) IS
  '0311: the project chain of a unit in (recorded_at, id) order with its photos'' ids, the shape the other site''s project_copy_apply_unit reads (contract 1, kind project). Internal: it carries the recorder''s email and the driver''s ID number.';

REVOKE ALL ON FUNCTION public.workshop_link_unit_project_payload(uuid, bigint)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 6. The functions our server calls as the link account
-- ===========================================================================
-- The start of a run: the database's own clock, which the claims compare
-- with, so a unit that fails in a run is not taken again by the same run.
CREATE FUNCTION public.workshop_link_start_run()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_workshop_link_caller() THEN
    RAISE EXCEPTION 'workshop_link_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.workshop_link_config SET last_run_at = now() WHERE id;
  RETURN now();
END;
$$;

COMMENT ON FUNCTION public.workshop_link_start_run() IS
  '0311: the link account only (workshop_link_forbidden, 42501). Notes the run and returns the database''s now().';

REVOKE ALL ON FUNCTION public.workshop_link_start_run() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_start_run() TO authenticated;

CREATE FUNCTION public.workshop_link_finish_run(p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.is_workshop_link_caller() THEN
    RAISE EXCEPTION 'workshop_link_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.workshop_link_config
  SET last_run_error = CASE
    WHEN p_error IS NULL THEN NULL
    WHEN p_error ~ '^[a-z0-9_]{1,40}$' THEN p_error
    ELSE 'unknown'
  END
  WHERE id;
END;
$$;

COMMENT ON FUNCTION public.workshop_link_finish_run(text) IS
  '0311: the link account only. Records why a whole run stopped (the other site unreachable, its sign-in refused), or clears it.';

REVOKE ALL ON FUNCTION public.workshop_link_finish_run(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_finish_run(text) TO authenticated;

-- Takes ONE unit, or NULL when nothing is left to send.
--   p_equipment_id   only this unit
--   p_failed_before  also take units whose last attempt failed before this
--                    moment; NULL = only units with something new
-- A unit another run is sending is left alone for five minutes; after that
-- its run is taken for dead. The oldest attempt goes first, never-tried
-- units before all.
CREATE FUNCTION public.workshop_link_claim(
  p_equipment_id uuid DEFAULT NULL,
  p_failed_before timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_equipment_id uuid;
  v_version bigint;
BEGIN
  IF NOT public.is_workshop_link_caller() THEN
    RAISE EXCEPTION 'workshop_link_forbidden' USING ERRCODE = '42501';
  END IF;

  -- One claim at a time, so two runs never take the same unit.
  PERFORM pg_advisory_xact_lock(hashtextextended('workshop_link_claim', 0));

  SELECT o.equipment_id INTO v_equipment_id
  FROM public.workshop_link_outbox o
  WHERE o.status <> 'sent'
    AND (p_equipment_id IS NULL OR o.equipment_id = p_equipment_id)
  GROUP BY o.equipment_id
  HAVING count(*) FILTER (
      WHERE o.status = 'sending' AND o.claimed_at > now() - interval '5 minutes'
    ) = 0
    AND count(*) FILTER (
      WHERE o.status IN ('pending', 'sending')
         OR (o.status = 'failed' AND o.claimed_at < p_failed_before)
    ) > 0
  ORDER BY max(o.claimed_at) NULLS FIRST, min(o.id)
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_version := nextval('public.workshop_link_version_seq');
  UPDATE public.workshop_link_outbox o
  SET status = 'sending',
      attempts = o.attempts + 1,
      claim_version = v_version,
      claimed_at = now()
  WHERE o.equipment_id = v_equipment_id
    AND o.status <> 'sent';

  RETURN jsonb_build_object(
    'equipment_id', v_equipment_id,
    'version', v_version,
    'payload', public.workshop_link_unit_payload(v_equipment_id, v_version),
    'project_payload', public.workshop_link_unit_project_payload(v_equipment_id, v_version),
    -- Where OUR server finds the files of both; never sent to the other site.
    'photo_files', COALESCE((
      SELECT jsonb_object_agg(p.id, p.file_path)
      FROM public.entry_exit_photos p
      JOIN public.entry_exit_logs l ON l.id = p.entry_exit_log_id
      WHERE l.equipment_id = v_equipment_id
        AND l.movement_context IN ('workshop', 'site')
    ), '{}'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.workshop_link_claim(uuid, timestamptz) IS
  '0311: the link account only. Marks every open outbox row of ONE unit as sending and returns {equipment_id, version, payload, project_payload, photo_files}, or NULL. Both payloads carry the one version. Units with something new, and with p_failed_before the units whose last attempt failed before it.';

REVOKE ALL ON FUNCTION public.workshop_link_claim(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_claim(uuid, timestamptz) TO authenticated;

-- p_error NULL = both chains of the unit and their photos arrived. 'time_limit' = the run ended
-- in the middle: the rows go back to waiting. Rows added since the claim
-- carry no claim_version and stay pending.
CREATE FUNCTION public.workshop_link_complete(
  p_equipment_id uuid,
  p_version bigint,
  p_error text DEFAULT NULL,
  p_failed_movement_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_error text := CASE
    WHEN p_error IS NULL THEN NULL
    WHEN p_error ~ '^[a-z0-9_]{1,40}$' THEN p_error
    ELSE 'unknown'
  END;
BEGIN
  IF NOT public.is_workshop_link_caller() THEN
    RAISE EXCEPTION 'workshop_link_forbidden' USING ERRCODE = '42501';
  END IF;
  UPDATE public.workshop_link_outbox o
  SET status = CASE
        WHEN v_error IS NULL THEN 'sent'
        WHEN v_error = 'time_limit' THEN 'pending'
        ELSE 'failed'
      END,
      last_error = NULLIF(v_error, 'time_limit'),
      failed_movement_id = CASE
        WHEN v_error IS NULL OR v_error = 'time_limit' THEN NULL
        ELSE p_failed_movement_id
      END,
      sent_at = CASE WHEN v_error IS NULL THEN now() END
  WHERE o.equipment_id = p_equipment_id
    AND o.claim_version = p_version
    AND o.status = 'sending';
END;
$$;

COMMENT ON FUNCTION public.workshop_link_complete(uuid, bigint, text, uuid) IS
  '0311: the link account only. Closes one claim: sent, failed with a safe code (and the movement the unit stopped at), or waiting again for time_limit.';

REVOKE ALL ON FUNCTION public.workshop_link_complete(uuid, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_complete(uuid, bigint, text, uuid) TO authenticated;

-- ===========================================================================
-- 7. Storage: the link account reads the photos it has to send, no other
-- ===========================================================================
CREATE FUNCTION public.workshop_link_may_read_photo(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_workshop_link_caller() AND EXISTS (
    SELECT 1
    FROM public.entry_exit_photos p
    JOIN public.entry_exit_logs l ON l.id = p.entry_exit_log_id
    JOIN public.equipment e ON e.id = l.equipment_id
    WHERE p.file_path = p_name
      AND l.movement_context IN ('workshop', 'site')
      AND e.ownership_status = 'takween'
  );
$$;

COMMENT ON FUNCTION public.workshop_link_may_read_photo(text) IS
  '0311: true for the link account and a photo of a workshop or project movement of a Takween unit. Used by the Storage policy select_log_photos_workshop_link.';

REVOKE ALL ON FUNCTION public.workshop_link_may_read_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_may_read_photo(text) TO authenticated;

CREATE POLICY select_log_photos_workshop_link ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'log-photos'
  AND (SELECT public.is_workshop_link_caller())
  AND public.workshop_link_may_read_photo(name)
);
COMMENT ON POLICY select_log_photos_workshop_link ON storage.objects IS
  '0311: the workshop link account reads the photos of the workshop and project movements of Takween units only. select_log_photos (0133) is unchanged.';

-- ===========================================================================
-- 8. The admin's view
-- ===========================================================================
CREATE FUNCTION public.workshop_link_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_config public.workshop_link_config;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('settings.integrations') THEN
    RAISE EXCEPTION 'access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO v_config FROM public.workshop_link_config c WHERE c.id;
  IF v_config.link_user_id IS NULL THEN
    RETURN jsonb_build_object('configured', false);
  END IF;

  RETURN (
    WITH units AS (
      SELECT
        o.equipment_id,
        bool_or(o.status = 'failed') AS failed,
        max(o.attempts) AS attempts,
        min(o.created_at) AS waiting_since,
        max(o.claimed_at) AS last_attempt_at,
        (array_agg(o.last_error ORDER BY o.claimed_at DESC NULLS LAST, o.id DESC)
          FILTER (WHERE o.last_error IS NOT NULL))[1] AS error,
        (array_agg(o.failed_movement_id ORDER BY o.claimed_at DESC NULLS LAST, o.id DESC)
          FILTER (WHERE o.failed_movement_id IS NOT NULL))[1] AS failed_movement_id
      FROM public.workshop_link_outbox o
      WHERE o.status <> 'sent'
      GROUP BY o.equipment_id
    ),
    shown AS (
      SELECT u.*, e.code, l.id AS movement_id, l.recorded_at AS movement_at
      FROM units u
      JOIN public.equipment e ON e.id = u.equipment_id
      LEFT JOIN public.entry_exit_logs l ON l.id = u.failed_movement_id
      WHERE u.failed
      ORDER BY u.last_attempt_at DESC NULLS LAST, e.code
      LIMIT 100
    )
    SELECT jsonb_build_object(
      'configured', true,
      'last_run_at', v_config.last_run_at,
      'last_run_error', v_config.last_run_error,
      'waiting_units', (SELECT count(*) FROM units WHERE NOT failed),
      'failed_units', (SELECT count(*) FROM units WHERE failed),
      'last_sent_at', (SELECT max(o.sent_at) FROM public.workshop_link_outbox o),
      'failures', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'equipment_id', s.equipment_id,
            'code', s.code,
            'error', s.error,
            'attempts', s.attempts,
            'waiting_since', s.waiting_since,
            'last_attempt_at', s.last_attempt_at,
            'movement_id', s.movement_id,
            'movement_at', s.movement_at
          )
          ORDER BY s.last_attempt_at DESC NULLS LAST, s.code
        )
        FROM shown s
      ), '[]'::jsonb)
    )
  );
END;
$$;

COMMENT ON FUNCTION public.workshop_link_status() IS
  '0311: settings.integrations (access_denied, 42501). {configured:false} while the link is off; else the last run, the counts of waiting and failed units and the latest 100 failed units with their safe error code.';

REVOKE ALL ON FUNCTION public.workshop_link_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workshop_link_status() TO authenticated;

-- ===========================================================================
-- 9. Set-up and backfill: SQL editor only, no client role
-- ===========================================================================
-- Names the account our server signs in with and gives it a role that holds
-- NO permission. The account is created first on the Users page (any role but
-- admin). Refuses an admin and an account that recorded movements, so a real
-- person's account cannot be turned into the link by a typing mistake.
CREATE FUNCTION public.workshop_link_set_account(p_email text)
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
    RAISE EXCEPTION 'workshop_link_account_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.profile_roles pr
    WHERE pr.profile_id = v_user_id AND pr.role_key = 'admin'
  ) OR EXISTS (
    SELECT 1 FROM public.entry_exit_logs l WHERE l.supervisor_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'workshop_link_account_in_use' USING ERRCODE = '55000',
      HINT = 'Use a new account made for the link only.';
  END IF;

  INSERT INTO public.roles (key, name_ar, name_en, description_ar, description_en)
  VALUES (
    'workshop_link', 'حساب ربط الورشة', 'Workshop link account',
    'حساب يستخدمه النظام وحده لنسخ حركات الورشة والمشاريع. لا يحمل اي صلاحية.',
    'Used by the system alone to copy the workshop and project movements. Holds no permission.'
  )
  ON CONFLICT (key) DO NOTHING;
  INSERT INTO public.profile_roles (profile_id, role_key)
  VALUES (v_user_id, 'workshop_link')
  ON CONFLICT (profile_id) DO UPDATE SET role_key = EXCLUDED.role_key;

  UPDATE public.workshop_link_config
  SET link_user_id = v_user_id, last_run_error = NULL
  WHERE id;
  RETURN v_user_id;
END;
$$;

COMMENT ON FUNCTION public.workshop_link_set_account(text) IS
  '0311: turns the link on: names the account and gives it the empty role workshop_link. SQL editor only. To turn the link off: UPDATE workshop_link_config SET link_user_id = NULL.';

REVOKE ALL ON FUNCTION public.workshop_link_set_account(text)
  FROM PUBLIC, anon, authenticated;

-- Queues every stored workshop and project movement of the Takween units, in
-- order. Safe to run again: the other site ends in the same state. Returns
-- the count.
CREATE FUNCTION public.workshop_link_backfill()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.workshop_link_config c
    WHERE c.id AND c.link_user_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'workshop_link_not_configured' USING ERRCODE = '55000',
      HINT = 'Run workshop_link_set_account first.';
  END IF;
  INSERT INTO public.workshop_link_outbox (equipment_id, movement_id, event)
  SELECT l.equipment_id, l.id, 'backfill'
  FROM public.entry_exit_logs l
  JOIN public.equipment e ON e.id = l.equipment_id
  WHERE l.movement_context IN ('workshop', 'site')
    AND e.ownership_status = 'takween'
  ORDER BY l.recorded_at, l.id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.workshop_link_backfill() IS
  '0311: queues the old workshop and project movements of the Takween units once, on the owner''s word. SQL editor only.';

REVOKE ALL ON FUNCTION public.workshop_link_backfill()
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 10. The file's own check
-- ===========================================================================
DO $$
BEGIN
  IF (SELECT count(*) FROM public.workshop_link_config WHERE link_user_id IS NULL) <> 1 THEN
    RAISE EXCEPTION '0311: the link must start switched off';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'workshop\_link\_%' OR p.proname = 'is_workshop_link_caller')
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION '0311: a link function is open to anon';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
