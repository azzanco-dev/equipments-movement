-- TAKWEEN'S DATABASE ONLY. Never run on the first company's database.
-- Kept outside supabase/migrations on purpose: it is not part of main's
-- chain, the pinned migration lists of the tests do not count it, and merges
-- from main never touch it. Apply it by hand, in one transaction, after a
-- rolled-back rehearsal; re-apply it after any update from main that
-- re-creates quick_create_workshop_equipment (it would bring 'alazani' back).
--
-- t0001: this site's own owner is Takween (owner 2026-12-29: nothing on this
-- site shows or depends on the owners Al-Azani, F and B).
--  A. A unit created without an owner is Takween's: the column default.
--  B. The workshop quick create (latest definition: main's 0156) writes
--     'takween' where it wrote 'alazani'; verbatim otherwise. Same signature,
--     security, search_path and grants (CREATE OR REPLACE keeps them).
-- No stored row changes.

ALTER TABLE public.equipment ALTER COLUMN ownership_status SET DEFAULT 'takween';

CREATE OR REPLACE FUNCTION public.quick_create_workshop_equipment(
  p_numbering_status text,
  p_code text,
  p_plate_number text
)
RETURNS public.equipment
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_equipment public.equipment;
  v_plate text := upper(btrim(p_plate_number));
  v_code text;
BEGIN
  -- Fail closed: a missing profile (NULL role) is rejected too.
  IF COALESCE(public.permission_scope('equipment.quick_create'), '') NOT IN ('all', 'workshop')
     OR p_numbering_status NOT IN ('numbered', 'unnumbered')
     OR v_plate = '' THEN
    RAISE EXCEPTION 'invalid_workshop_equipment';
  END IF;

  SELECT * INTO v_equipment
  FROM public.equipment
  WHERE upper(btrim(plate_number)) = v_plate
  LIMIT 1;
  IF FOUND THEN RETURN v_equipment; END IF;

  IF p_numbering_status = 'numbered' THEN
    v_code := upper(btrim(p_code));
    IF v_code = '' THEN RAISE EXCEPTION 'equipment code required'; END IF;
    -- 0135 (em:notice-text:equipment-code-from-workshop-quick-create): the
    -- code opens every WhatsApp notice, so it is letters, digits, space,
    -- `_` and `-` only, at most 30 characters. Same rule as
    -- equipment_code_format_check below; the client maps the token.
    IF char_length(v_code) > 30 OR v_code !~ '^[A-Z0-9][A-Z0-9 _-]*$' THEN
      RAISE EXCEPTION 'invalid_equipment_code' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.equipment WHERE upper(btrim(code)) = v_code) THEN
      RAISE EXCEPTION 'duplicate equipment code';
    END IF;
  ELSE
    LOOP
      v_code := 'U' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.equipment WHERE code = v_code);
    END LOOP;
  END IF;

  INSERT INTO public.equipment(
    code, type, plate_number, operational_status, ownership_status,
    qr_value, master_data_complete, numbering_status
  )
  VALUES (
    v_code, 'غير محدد', v_plate, 'operational', 'takween',
    gen_random_uuid()::text, false, p_numbering_status
  )
  RETURNING * INTO v_equipment;
  RETURN v_equipment;
END;
$$;

DO $$
BEGIN
  IF (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d
      JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
      WHERE d.adrelid = 'public.equipment'::regclass AND a.attname = 'ownership_status')
     NOT LIKE '%takween%' THEN
    RAISE EXCEPTION 't0001: the owner default is not takween';
  END IF;
  IF pg_get_functiondef((SELECT p.oid FROM pg_proc p WHERE p.proname = 'quick_create_workshop_equipment' AND p.pronamespace = 'public'::regnamespace))
     LIKE '%''alazani''%' THEN
    RAISE EXCEPTION 't0001: the workshop quick create still writes alazani';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
