-- ===========================================================================
-- 0285: «مسؤولو الاقسام» — a department for a client's responsible person.
--
-- Owner 2026-12-23: «بالنسبة للشركات نبغى نضيف حقول, نبغى نضيف بيانات
-- المسؤولين عن الاقسام: المشاريع, المشتريات, الحسابات», then, on adding a
-- department to the existing list: «ليش مايكون: مسؤول الحسابات / + اضافة شخص
-- مسؤول / مسؤول المشتريات وهكذا». So ONE list (0204's company_contacts) with
-- an optional department per person, shown as a section per department,
-- several persons per department allowed.
--
-- * company_contacts.department: NULL (no department, «اخرون») or one of
--   projects, purchasing, accounts (company_contacts_department_check).
--   Existing rows stay NULL. Adding a nullable column with no default
--   rewrites no row and fires no trigger, so «اخر تعديل» (updated_at) of
--   every person stays as it is.
-- * save_company_contact gains a seventh, trailing parameter
--   p_department text DEFAULT NULL. The six-parameter version is DROPPED
--   (two overloads that differ by a trailing default cannot be told apart);
--   every call that names the six parameters (the live quotation form and
--   company section) resolves to the new one unchanged.
--     - SQL NULL: a NEW person gets no department; an EDIT KEEPS the stored
--       one (so the live screens, which do not send it, never clear it).
--     - '' (blank after trim): no department (clears it on an edit).
--     - projects / purchasing / accounts (trimmed, any case): that one.
--     - anything else: invalid_department (22023).
--   The gate (assert_company_contacts_manage: sales.manage OR
--   companies_projects.edit), SECURITY DEFINER, the fixed search_path and
--   the other tokens are 0204's, unchanged.
-- * The screens read the table through PostgREST (RLS select policy of
--   0204, table-level SELECT for authenticated): the new column is readable
--   with no view or reader to change.
-- ===========================================================================

DO $$
BEGIN
  IF to_regprocedure('public.save_company_contact(uuid, uuid, text, text, text, uuid[])') IS NULL THEN
    RAISE EXCEPTION '0285: apply 0204 first (save_company_contact is missing)';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'company_contacts'
      AND column_name = 'department'
  ) THEN
    RAISE EXCEPTION '0285: company_contacts.department already exists';
  END IF;
END;
$$;

-- ===========================================================================
-- 1. The column
-- ===========================================================================
ALTER TABLE public.company_contacts
  ADD COLUMN department text
    CONSTRAINT company_contacts_department_check
      CHECK (department IS NULL OR department IN ('projects', 'purchasing', 'accounts'));

COMMENT ON COLUMN public.company_contacts.department IS
  '0285: the department the person is responsible for at the client («مسؤولو الاقسام», owner 2026-12-23): projects («مسؤول المشاريع»), purchasing («مسؤول المشتريات») or accounts («مسؤول الحسابات»); NULL = no department («اخرون»). Several persons may share a department. Written only by save_company_contact.';

-- ===========================================================================
-- 2. save_company_contact with the department
-- ===========================================================================
DROP FUNCTION public.save_company_contact(uuid, uuid, text, text, text, uuid[]);

CREATE FUNCTION public.save_company_contact(
  p_id uuid,
  p_company_id uuid,
  p_name text,
  p_contact_number text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_department text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_c public.company_contacts%ROWTYPE;
  v_id uuid;
  v_name text;
  v_number text;
  v_email text;
  v_department text;
  v_project_ids uuid[] := '{}';
  v_found integer;
BEGIN
  PERFORM public.assert_company_contacts_manage();

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_c
    FROM public.company_contacts c
    WHERE c.id = p_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_contact' USING ERRCODE = '22023';
    END IF;
    -- A person never moves to another company.
    IF p_company_id IS NOT NULL AND p_company_id <> v_c.company_id THEN
      RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
    END IF;
  ELSIF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;

  v_name := NULLIF(btrim(p_name), '');
  IF v_name IS NULL OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  v_number := NULLIF(btrim(p_contact_number), '');
  IF char_length(v_number) > 30 THEN
    RAISE EXCEPTION 'invalid_contact_number' USING ERRCODE = '22023';
  END IF;
  v_email := NULLIF(lower(btrim(p_email)), '');
  IF v_email IS NOT NULL
     AND (char_length(v_email) > 120 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;

  -- The department: SQL NULL keeps an edited person's own (none for a new
  -- person), a blank clears it, otherwise one of the three.
  IF p_department IS NULL THEN
    v_department := CASE WHEN p_id IS NULL THEN NULL ELSE v_c.department END;
  ELSE
    v_department := NULLIF(lower(btrim(p_department)), '');
    IF v_department IS NOT NULL
       AND v_department NOT IN ('projects', 'purchasing', 'accounts') THEN
      RAISE EXCEPTION 'invalid_department' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- The projects: NULL or empty = every project of the company. Companies
  -- and projects are independent selections in this program, so any
  -- existing project is accepted.
  IF p_project_ids IS NOT NULL AND cardinality(p_project_ids) > 0 THEN
    IF array_position(p_project_ids, NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(DISTINCT x) INTO v_project_ids
    FROM unnest(p_project_ids) AS x;
    SELECT count(*) INTO v_found
    FROM public.projects p
    WHERE p.id = ANY (v_project_ids);
    IF v_found <> cardinality(v_project_ids) THEN
      RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.company_contacts (
      company_id, name, contact_number, email, department, created_by
    ) VALUES (
      p_company_id, v_name, v_number, v_email, v_department, auth.uid()
    )
    RETURNING id INTO v_id;
  ELSE
    v_id := p_id;
    UPDATE public.company_contacts
    SET name = v_name,
        contact_number = v_number,
        email = v_email,
        department = v_department,
        updated_at = now()
    WHERE id = p_id;
    DELETE FROM public.company_contact_projects
    WHERE contact_id = p_id AND NOT (project_id = ANY (v_project_ids));
  END IF;

  INSERT INTO public.company_contact_projects (contact_id, project_id)
  SELECT v_id, x
  FROM unnest(v_project_ids) AS x
  ON CONFLICT (contact_id, project_id) DO NOTHING;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_company_contact(uuid, uuid, text, text, text, uuid[], text) IS
  '0285 (0204 + the department): p_id NULL adds a responsible person to the client company p_company_id, otherwise edits that person (the company never changes). The name is trimmed (1–120), a blank number or email is stored as NULL (number ≤ 30; email lower-cased, ≤ 120, a lenient shape), p_project_ids replaces the person''s projects (NULL / empty = every project of the company). p_department: SQL NULL keeps an edited person''s department (none for a new person), a blank clears it, otherwise projects, purchasing or accounts (trimmed, any case). Returns the person''s id. Tokens company_contacts_manage_required, invalid_contact, invalid_company, invalid_name, invalid_contact_number, invalid_email, invalid_department, invalid_project. Needs sales.manage or companies_projects.edit. A saved quotation keeps its own copy and is not touched.';

REVOKE ALL ON FUNCTION public.save_company_contact(uuid, uuid, text, text, text, uuid[], text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_company_contact(uuid, uuid, text, text, text, uuid[], text)
  TO authenticated;

-- ===========================================================================
-- 3. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_fn constant text :=
    'public.save_company_contact(uuid, uuid, text, text, text, uuid[], text)';
BEGIN
  IF to_regprocedure('public.save_company_contact(uuid, uuid, text, text, text, uuid[])') IS NOT NULL THEN
    RAISE EXCEPTION '0285: the six-parameter save_company_contact is still there';
  END IF;
  IF to_regprocedure(v_fn) IS NULL THEN
    RAISE EXCEPTION '0285: % is missing', v_fn;
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '0285: the grants of % are wrong', v_fn;
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.company_contacts', 'department', 'SELECT') THEN
    RAISE EXCEPTION '0285: the department is not readable';
  END IF;
  IF has_table_privilege('authenticated', 'public.company_contacts', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION '0285: a client can write company_contacts';
  END IF;
  IF EXISTS (SELECT 1 FROM public.company_contacts WHERE department IS NOT NULL) THEN
    RAISE EXCEPTION '0285: an existing person got a department';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
