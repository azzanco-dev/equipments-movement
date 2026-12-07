-- 0228: Quick Create (the small create forms of the movement entry form)
-- asks for more. Written 2026-12-07, NOT applied.
--
-- Owner 2026-12-07:
--   «عند اضافة مورد جديد سريع, ضيف حقل الشخص المسؤول ورقم جواله, وخليهم
--   الزاميين» — the quick supplier takes the contact person and his mobile
--   number, both required;
--   «عند اضافة سائق جديد سريع, حقل رقم الجوال يلزم يكون له معيار معين, مثلا
--   لازم يبدا ب05 والاجمالي يكون 10 ارقام, واضف رقم الهوية ويكون الزامي» —
--   the quick driver's mobile is exactly 10 digits starting with 05, and the
--   ID number is added and required.
--
-- Only the two Quick Create functions change. No table, CHECK, index, RLS,
-- policy or view changes: the existing drivers and suppliers, the full admin
-- forms and the Excel imports keep their rules (supplier contact fields stay
-- free text; a driver's ID number stays optional in the master record).
--
-- A. quick_create_lessor_by_name(text) → (text, text DEFAULT NULL,
--    text DEFAULT NULL): p_contact_person, p_contact_number. The latest body
--    (0156) VERBATIM plus the lines marked 0228. When either new argument is
--    given (the new form always sends both): the person is required, trimmed,
--    at most 120 characters (the length of the clients' contact person); the
--    number is required and, after Arabic-Indic / Persian digits become Latin
--    and spaces and dashes are removed, is 7 to 15 digits with an optional
--    leading + (the general phone rule of the driver records; the owner gave
--    the 05 rule for the driver only). Tokens:
--      quick_lessor_contact_person_required, quick_lessor_contact_person_too_long,
--      quick_lessor_contact_number_required, quick_lessor_contact_number_invalid.
--    A supplier that already exists by name is returned UNCHANGED, as before:
--    its contact fields are not overwritten.
-- B. quick_create_driver(text, text, uuid) → (text, text, uuid DEFAULT NULL,
--    text DEFAULT NULL): p_id_number. The latest body (0156) VERBATIM plus the
--    lines marked 0228. When p_id_number is given (the new form always sends
--    it): the mobile, digits made Latin and spaces / dashes removed, must be
--    ^05[0-9]{8}$ (quick_driver_mobile_invalid); the ID number, digits made
--    Latin and trimmed, is required (quick_driver_id_required) and must fit
--    the existing column rule drivers_id_number_check, 5 to 20 digits
--    (quick_driver_id_invalid) — no other pattern is invented. Duplicates:
--      * the mobile belongs to a driver → that driver is returned unchanged,
--        as before, unless he carries a DIFFERENT ID number
--        (quick_driver_mobile_other_id); a driver without an ID number is
--        returned as is (his ID is not filled in here);
--      * no driver has the mobile but one has the ID number →
--        quick_driver_id_taken (the form says to pick him from the driver
--        list, which searches the ID number);
--      * a concurrent insert still meets the unique indexes
--        drivers_mobile_number_unique / drivers_id_number_key (23505), which
--        the form maps to the same fields.
--    The new driver row stores the ID number. The employment type rule of
--    0119 (an external supplier's unit) is unchanged.
--
-- Rollout: apply BEFORE pushing the new form. The live site (old code) calls
-- quick_create_lessor_by_name(p_name) and quick_create_driver(p_full_name,
-- p_mobile_number, p_equipment_id): both still resolve, through the DEFAULT
-- NULL arguments, and a call without the new arguments keeps exactly the old
-- rules (supplier: the name only; driver: 7 to 15 digits, no ID). The new
-- form cannot work before this migration (PostgREST would not find the new
-- arguments). Once the new form is live, a later migration should make the
-- new arguments mandatory (refuse NULL) so the database alone holds the
-- owner's rule; it is not part of 0228 because it would break the live
-- quick create until the push.
--
-- The old signatures are DROPPED first so PostgREST never sees two overloads;
-- grants are re-stated (REVOKE from PUBLIC and anon, EXECUTE to
-- authenticated), SECURITY DEFINER with a fixed search_path, the same
-- permission keys (lessors.quick_create, drivers.quick_create).

-- ---------------------------------------------------------------------------
-- A. Quick supplier: contact person and mobile
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.quick_create_lessor_by_name(text);

CREATE FUNCTION public.quick_create_lessor_by_name(
  p_name text,
  p_contact_person text DEFAULT NULL,
  p_contact_number text DEFAULT NULL
)
RETURNS public.lessors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lessor public.lessors;
  v_name text := btrim(p_name);
  -- 0228: the contact person, trimmed.
  v_person text := btrim(p_contact_person);
  -- 0228: the contact number with Latin digits, no spaces or dashes.
  v_number text := regexp_replace(
    translate(p_contact_number, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
    '[[:space:]-]', '', 'g'
  );
  -- 0228: the new form sends both; the live (old) form sends neither.
  v_with_contact boolean :=
    p_contact_person IS NOT NULL OR p_contact_number IS NOT NULL;
BEGIN
  -- Fail closed: a missing profile (NULL role) is rejected too.
  IF NOT public.has_permission('lessors.quick_create')
     OR v_name = ''
     OR char_length(v_name) > 150 THEN
    RAISE EXCEPTION 'invalid_quick_lessor';
  END IF;

  -- 0228: both contact fields are required from the new form.
  IF v_with_contact THEN
    IF COALESCE(v_person, '') = '' THEN
      RAISE EXCEPTION 'quick_lessor_contact_person_required';
    END IF;
    IF char_length(v_person) > 120 THEN
      RAISE EXCEPTION 'quick_lessor_contact_person_too_long';
    END IF;
    IF COALESCE(v_number, '') = '' THEN
      RAISE EXCEPTION 'quick_lessor_contact_number_required';
    END IF;
    IF v_number !~ '^\+?[0-9]{7,15}$' THEN
      RAISE EXCEPTION 'quick_lessor_contact_number_invalid';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(lower(v_name), 0));
  SELECT * INTO v_lessor
  FROM public.lessors
  WHERE lower(btrim(name)) = lower(v_name)
  LIMIT 1;
  IF FOUND THEN RETURN v_lessor; END IF;

  -- 0228: the contact fields are stored with the new supplier.
  INSERT INTO public.lessors(name, contact_person, contact_number)
  VALUES (v_name, NULLIF(v_person, ''), NULLIF(v_number, ''))
  RETURNING * INTO v_lessor;
  RETURN v_lessor;
END;
$$;

COMMENT ON FUNCTION public.quick_create_lessor_by_name(text, text, text) IS
  'Quick Create of an external supplier from the movement form (lessors.quick_create). Deduplicated by name (an existing supplier is returned unchanged). Since 0228 the contact person and mobile are required when either is given (the new form sends both); a call with the name only keeps the old rule until a later migration makes them mandatory.';

REVOKE ALL ON FUNCTION public.quick_create_lessor_by_name(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quick_create_lessor_by_name(text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- B. Quick driver: the 05 mobile rule and the required ID number
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.quick_create_driver(text, text, uuid);

CREATE FUNCTION public.quick_create_driver(
  p_full_name text,
  p_mobile_number text,
  p_equipment_id uuid DEFAULT NULL,
  p_id_number text DEFAULT NULL
)
RETURNS public.drivers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_driver public.drivers;
  v_employment_type text;
  -- 0228: the mobile with Latin digits, no spaces or dashes.
  v_mobile text := regexp_replace(
    translate(p_mobile_number, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
    '[[:space:]-]', '', 'g'
  );
  -- 0228: the ID number with Latin digits, trimmed; blank is NULL.
  v_id text := NULLIF(btrim(
    translate(p_id_number, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
  ), '');
  -- 0228: the new form always sends the ID number; the live (old) form never.
  v_with_id boolean := p_id_number IS NOT NULL;
BEGIN
  -- Only the roles that record a site movement may quick-create a driver.
  -- Fail closed: no session and a missing profile (NULL role) are rejected.
  IF auth.uid() IS NULL
     OR NOT public.has_permission('drivers.quick_create') THEN
    RAISE EXCEPTION 'quick_driver_not_allowed'
      USING ERRCODE = '42501',
            HINT = 'Only an admin or a site foreman may quick-create a driver.';
  END IF;

  IF btrim(p_full_name) = '' THEN
    RAISE EXCEPTION 'invalid_quick_driver';
  END IF;

  -- 0228: the new form's rules (owner 2026-12-07); the old call keeps the
  -- 7 to 15 digit rule of 0109.
  IF v_with_id THEN
    IF COALESCE(v_mobile, '') !~ '^05[0-9]{8}$' THEN
      RAISE EXCEPTION 'quick_driver_mobile_invalid';
    END IF;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'quick_driver_id_required';
    END IF;
    IF v_id !~ '^[0-9]{5,20}$' THEN
      RAISE EXCEPTION 'quick_driver_id_invalid';
    END IF;
  ELSIF COALESCE(v_mobile, '') !~ '^\+?[0-9]{7,15}$' THEN
    RAISE EXCEPTION 'invalid_quick_driver';
  END IF;

  SELECT * INTO v_driver
  FROM public.drivers
  WHERE mobile_number = v_mobile
  LIMIT 1;
  IF FOUND THEN
    -- 0228: the mobile is someone with another ID number: refuse rather
    -- than pick the wrong person.
    IF v_with_id
       AND v_driver.id_number IS NOT NULL
       AND v_driver.id_number <> v_id THEN
      RAISE EXCEPTION 'quick_driver_mobile_other_id';
    END IF;
    RETURN v_driver;
  END IF;

  -- 0228: the ID number belongs to a driver with another mobile.
  IF v_with_id AND EXISTS (
    SELECT 1 FROM public.drivers d WHERE d.id_number = v_id
  ) THEN
    RAISE EXCEPTION 'quick_driver_id_taken';
  END IF;

  -- wave 13: a NEW driver of an external supplier's unit gets the
  -- external-supplier employment type. Decided from the equipment row; an
  -- unknown or missing equipment leaves the type empty, as before.
  IF p_equipment_id IS NOT NULL THEN
    SELECT 'مورد خارجي' INTO v_employment_type
    FROM public.equipment e
    WHERE e.id = p_equipment_id
      AND e.ownership_status = 'external_supplier';
  END IF;

  -- 0228: the ID number is stored with the new driver.
  INSERT INTO public.drivers(full_name, mobile_number, id_number, employment_type)
  VALUES (btrim(p_full_name), v_mobile, v_id, v_employment_type)
  RETURNING * INTO v_driver;
  RETURN v_driver;
END;
$$;

COMMENT ON FUNCTION public.quick_create_driver(text, text, uuid, text) IS
  'Quick Create of a driver from the site movement form (drivers.quick_create): full name, mobile and, since 0228, the ID number. Deduplicated by mobile number (an existing driver is returned unchanged unless he carries another ID number). A NEW driver gets employment_type ''مورد خارجي'' when p_equipment_id names an external_supplier unit. With p_id_number the mobile must be 05 and 10 digits and the ID 5 to 20 digits; a call without it keeps the old rule until a later migration makes it mandatory.';

REVOKE ALL ON FUNCTION public.quick_create_driver(text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quick_create_driver(text, text, uuid, text) TO authenticated;

-- PostgREST must see the new signatures before the new form calls them.
NOTIFY pgrst, 'reload schema';
