-- 0216: equipment documents («مستندات المعدات») with their types and the
-- equipment categories («تصنيفات المعدات»).
--
-- Owner 2026-11-22 to 2026-11-28: upload the documents of each unit with
-- their expiry dates; the drawings in Figma were approved one by one
-- (the list, the add and edit pages, the unit's documents tab, Settings ›
-- «انواع المستندات» and its dialog). His decisions:
--   * «معدات الموردين مابتكون ضمن الي نرفع لها مستندات»: a unit of «مالك اخر»
--     (ownership_status = 'external_supplier') has NO documents; Takween, F and
--     B have them like Al-Azani.
--   * The 14 categories: «اعتمدها, بس خليها على مستوى قاعدة البيانات فقط,
--     لاتخلي شي معتمد عليها … مبدئيا المستندات فقط» — a master list and the
--     category of every equipment type, assigned once by words of the type
--     name; NO screen reads them except the document types.
--   * His nine documents («شوف هذي الشهادات الي احصيتها», «بطاقة المبايعة»
--     dropped, then «فقط اذا كانت استمارة», «من نوع التسجيل», «السطحات هي
--     boom trucks», «بدون تاريخ انتهاء»):
--       1 الاستمارة او البطاقة الجمركية  expiry required  every unit
--       2 التامين                          expiry required  every unit
--       3 شهادة الفحص الدوري              expiry optional  only when document 1 is a استمارة
--       4 بطاقة التشغيل                    expiry optional  registration_type = public_transport
--       5 شهادة ساسو                       no expiry        every unit except صهاريج
--       6 TUV المعدة                        expiry required  every unit except صهاريج
--       7 TUV الجنازير                      expiry required  رافعات + بوم ترك
--       8 TUV webbing sling                 expiry required  رافعات + بوم ترك
--       9 TUV shackle                       expiry required  رافعات
--     An optional expiry date left empty never expires.
--
-- What this migration does
--   1. Two permission keys (group equipment, unscoped, enforced in the
--      database, held by the admin role, assignable to any role):
--        equipment.documents.view    reads the documents and their state
--                                    (requires equipment.read);
--        equipment.documents.manage  uploads, renews, edits and deletes the
--                                    documents and manages the document types
--                                    (requires equipment.documents.view).
--      My choice, not equipment.edit: that key is held by the purchasing and
--      sales roles too.
--   2. public.equipment_categories (14 rows, read by every signed-in user, no
--      client write) and equipment_types.category_id, filled by
--      equipment_category_for_type(name) (the keyword rule of the Figma family
--      icons, first match wins, anything else «مركبات خفيفة») for every type
--      and, by a trigger, for a new or renamed type that has none.
--   3. public.equipment_document_types (+ equipment_document_type_categories):
--      name, `requirement` all / categories / all_except_categories /
--      condition / optional, `condition` registration_istimara /
--      public_transport, `expiry` required / optional / none, `position`, and
--      a `key` for the nine seeded types (a type with a key is never deleted:
--      the condition of document 3 names the registration). Read by every
--      signed-in user; written only by save_equipment_document_type /
--      delete_equipment_document_type (equipment.documents.manage).
--   4. public.equipment_documents: one row per stored FILE of a unit — a
--      document of a type (renewing adds a row: the newest upload of a type
--      is the current one, the older ones are its history) or an «other»
--      document named by `title`; `variant` istimara / customs_card on the
--      registration only; `issued_on` / `expires_on` by the type's expiry
--      rule. Written by the screens under RLS (manage key), its rules in the
--      trigger enforce_equipment_document_row(); read with the view key.
--      The equipment and type foreign keys are RESTRICT: a unit or a type
--      that still has files is not deleted.
--   5. The private bucket `equipment-documents` (5 MB, PDF / JPEG / PNG /
--      WEBP, objects at <equipment id>/<random uuid>.<ext>) with the 0182
--      storage pattern: upload first, then the row; remove a file only once
--      no row stores it.
--   6. The security_invoker views:
--        equipment_document_requirements  every document a unit needs, with
--                                         its current file and its state
--                                         (valid / expiring within 30 days /
--                                         expired / missing);
--        equipment_document_summary       one row per unit: required,
--                                         uploaded, missing, expired,
--                                         expiring;
--        equipment_document_type_list     the types for Settings, with their
--                                         categories, their file count and
--                                         the active fleet units missing them.
--      They return rows only to a holder of equipment.documents.view.
--
-- Decided here and told to the owner: document 3 is required while the
-- registration is not uploaded yet (only a customs card removes it); a unit
-- of any asset status needs its documents (the screens count the active
-- fleet); «قرب ينتهي» = 30 days or less.
--
-- Rollout: nothing live reads any of it; apply before the screens.

-- ===========================================================================
-- 1. Permission keys
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES
(
  'equipment.documents.view', 'equipment',
  'المعدات: عرض المستندات', 'Equipment: view documents',
  'عرض مستندات المعدات وتواريخ انتهائها وحالتها (سارية، قرب تنتهي، منتهية، ناقصة).',
  'See the equipment documents, their expiry dates and their state (valid, expiring, expired, missing).',
  false, NULL, '{equipment.read}', false, 'database', 490
),
(
  'equipment.documents.manage', 'equipment',
  'المعدات: ادارة المستندات وانواعها', 'Equipment: manage documents and their types',
  'رفع مستندات المعدات وتجديدها وتعديل تواريخها وحذفها، وادارة انواع المستندات من الاعدادات.',
  'Upload, renew, date and delete equipment documents, and manage the document types in Settings.',
  false, NULL, '{equipment.documents.view}', false, 'database', 495
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES
  ('admin', 'equipment.documents.view', NULL),
  ('admin', 'equipment.documents.manage', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ===========================================================================
-- 2. Equipment categories (database only)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.equipment_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z_]{1,39}$'),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 60),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 60),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.equipment_categories IS
  '0216: the general categories of the equipment types (owner 2026-11-28, database only: the equipment document types are their one reader for now). No client write.';

DROP TRIGGER IF EXISTS set_equipment_categories_updated_at ON public.equipment_categories;
CREATE TRIGGER set_equipment_categories_updated_at
BEFORE UPDATE ON public.equipment_categories
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.equipment_categories (key, name_ar, name_en, position) VALUES
  ('cranes', 'رافعات', 'Cranes', 1),
  ('boom_trucks', 'بوم ترك', 'Boom trucks', 2),
  ('excavators', 'حفارات', 'Excavators', 3),
  ('loaders', 'شيولات', 'Loaders', 4),
  ('dump_trucks', 'قلابات', 'Dump trucks', 5),
  ('forklifts', 'رافعات شوكية', 'Forklifts', 6),
  ('dozers_graders', 'بلدوزرات وقريدرات', 'Dozers and graders', 7),
  ('rollers', 'دحالات', 'Rollers', 8),
  ('tankers', 'صهاريج', 'Tankers', 9),
  ('man_lifts', 'رافعات افراد', 'Man lifts', 10),
  ('trailers', 'تريلات', 'Trailers', 11),
  ('sweepers', 'كناسات', 'Sweepers', 12),
  ('buses', 'باصات', 'Buses', 13),
  ('light_vehicles', 'مركبات خفيفة', 'Light vehicles', 14)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.equipment_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.equipment_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.equipment_categories TO authenticated;

DROP POLICY IF EXISTS select_equipment_categories ON public.equipment_categories;
CREATE POLICY select_equipment_categories ON public.equipment_categories
FOR SELECT TO authenticated
USING (true);

ALTER TABLE public.equipment_types
  ADD COLUMN IF NOT EXISTS category_id uuid
    REFERENCES public.equipment_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS equipment_types_category_idx
  ON public.equipment_types (category_id);

COMMENT ON COLUMN public.equipment_types.category_id IS
  '0216: the general category of the type (database only). Filled by words of the name when empty.';

-- The category of a type name by its words, first match wins (the rule of
-- the Figma family icons of 2026-11-26); anything else is «مركبات خفيفة».
CREATE OR REPLACE FUNCTION public.equipment_category_key_for_type(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN t ~ '(MAN LIFT|SCISSOR)' THEN 'man_lifts'
    WHEN t ~ 'BOOM TRUCK' THEN 'boom_trucks'
    WHEN t ~ 'CRANE' THEN 'cranes'
    WHEN t ~ 'EXCAVATOR' THEN 'excavators'
    WHEN t ~ '(FORKLIFT|TELEHANDLER)' THEN 'forklifts'
    WHEN t ~ 'SWEEPER' THEN 'sweepers'
    WHEN t ~ 'LOADER' THEN 'loaders'
    WHEN t ~ '(BULLDOZER|GRADER)' THEN 'dozers_graders'
    WHEN t ~ '(ROLLER|COMPACTOR)' THEN 'rollers'
    WHEN t ~ 'TANKER' THEN 'tankers'
    WHEN t ~ '(DUMP|TIPPER)' THEN 'dump_trucks'
    WHEN t ~ 'BUS' THEN 'buses'
    WHEN t ~ '(TRAILER|LOWBED|TRUCK HEAD|FLAT TRUCK)' THEN 'trailers'
    ELSE 'light_vehicles'
  END
  FROM (SELECT upper(coalesce(p_name, '')) AS t) s;
$$;

COMMENT ON FUNCTION public.equipment_category_key_for_type(text) IS
  '0216: the category key of an equipment type name by its words (first match wins; else light_vehicles).';

REVOKE ALL ON FUNCTION public.equipment_category_key_for_type(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_category_key_for_type(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_equipment_type_category()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.category_id IS NULL THEN
    SELECT c.id INTO NEW.category_id
    FROM public.equipment_categories c
    WHERE c.key = public.equipment_category_key_for_type(NEW.name);
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.assign_equipment_type_category() IS
  '0216: BEFORE INSERT OR UPDATE OF name on equipment_types: a type without a category takes the one of its words.';

REVOKE ALL ON FUNCTION public.assign_equipment_type_category() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assign_equipment_type_category ON public.equipment_types;
CREATE TRIGGER assign_equipment_type_category
BEFORE INSERT OR UPDATE OF name ON public.equipment_types
FOR EACH ROW EXECUTE FUNCTION public.assign_equipment_type_category();

UPDATE public.equipment_types t
SET category_id = c.id
FROM public.equipment_categories c
WHERE t.category_id IS NULL
  AND c.key = public.equipment_category_key_for_type(t.name);

-- ===========================================================================
-- 3. Document types
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.equipment_document_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE CHECK (key IS NULL OR key ~ '^[a-z][a-z_]{1,39}$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  requirement text NOT NULL DEFAULT 'all'
    CHECK (requirement IN ('all', 'categories', 'all_except_categories', 'condition', 'optional')),
  condition text
    CHECK (condition IS NULL OR condition IN ('registration_istimara', 'public_transport')),
  expiry text NOT NULL DEFAULT 'required'
    CHECK (expiry IN ('required', 'optional', 'none')),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT equipment_document_types_requirement_condition_check
    CHECK ((requirement = 'condition') = (condition IS NOT NULL))
);

COMMENT ON TABLE public.equipment_document_types IS
  '0216: the equipment document types: who needs each (all / categories / all_except_categories / condition / optional) and its expiry rule (required / optional / none). The nine seeded types carry a key and are never deleted. Written only by save_equipment_document_type / delete_equipment_document_type.';

CREATE UNIQUE INDEX IF NOT EXISTS equipment_document_types_name_key
  ON public.equipment_document_types (lower(btrim(name)));

DROP TRIGGER IF EXISTS set_equipment_document_types_updated_at ON public.equipment_document_types;
CREATE TRIGGER set_equipment_document_types_updated_at
BEFORE UPDATE ON public.equipment_document_types
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- The categories a type names (for categories / all_except_categories).
CREATE TABLE IF NOT EXISTS public.equipment_document_type_categories (
  document_type_id uuid NOT NULL REFERENCES public.equipment_document_types(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES public.equipment_categories(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_type_id, category_id)
);

CREATE INDEX IF NOT EXISTS equipment_document_type_categories_category_idx
  ON public.equipment_document_type_categories (category_id);

COMMENT ON TABLE public.equipment_document_type_categories IS
  '0216: the categories an equipment document type names (required for them, or for every unit except them).';

INSERT INTO public.equipment_document_types (key, name, requirement, condition, expiry, position) VALUES
  ('registration', 'الاستمارة او البطاقة الجمركية', 'all', NULL, 'required', 1),
  ('insurance', 'التامين', 'all', NULL, 'required', 2),
  ('periodic_inspection', 'شهادة الفحص الدوري', 'condition', 'registration_istimara', 'optional', 3),
  ('operating_card', 'بطاقة التشغيل', 'condition', 'public_transport', 'optional', 4),
  ('saso', 'شهادة ساسو', 'all_except_categories', NULL, 'none', 5),
  ('tuv_equipment', 'TUV المعدة', 'all_except_categories', NULL, 'required', 6),
  ('tuv_chains', 'TUV الجنازير', 'categories', NULL, 'required', 7),
  ('tuv_webbing', 'TUV webbing sling', 'categories', NULL, 'required', 8),
  ('tuv_shackle', 'TUV shackle', 'categories', NULL, 'required', 9)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.equipment_document_type_categories (document_type_id, category_id)
SELECT dt.id, c.id
FROM (VALUES
  ('saso', 'tankers'),
  ('tuv_equipment', 'tankers'),
  ('tuv_chains', 'cranes'),
  ('tuv_chains', 'boom_trucks'),
  ('tuv_webbing', 'cranes'),
  ('tuv_webbing', 'boom_trucks'),
  ('tuv_shackle', 'cranes')
) AS v(type_key, category_key)
JOIN public.equipment_document_types dt ON dt.key = v.type_key
JOIN public.equipment_categories c ON c.key = v.category_key
ON CONFLICT DO NOTHING;

ALTER TABLE public.equipment_document_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment_document_type_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.equipment_document_types FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.equipment_document_type_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.equipment_document_types TO authenticated;
GRANT SELECT ON public.equipment_document_type_categories TO authenticated;

DROP POLICY IF EXISTS select_equipment_document_types ON public.equipment_document_types;
CREATE POLICY select_equipment_document_types ON public.equipment_document_types
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS select_equipment_document_type_categories ON public.equipment_document_type_categories;
CREATE POLICY select_equipment_document_type_categories ON public.equipment_document_type_categories
FOR SELECT TO authenticated
USING (true);

-- ===========================================================================
-- 4. Documents (the files)
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'equipment-documents',
  'equipment-documents',
  false,
  5242880,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.equipment_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE RESTRICT,
  document_type_id uuid REFERENCES public.equipment_document_types(id) ON DELETE RESTRICT,
  title text,
  variant text CHECK (variant IS NULL OR variant IN ('istimara', 'customs_card')),
  issued_on date,
  expires_on date,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT equipment_documents_title_check
    CHECK (
      (document_type_id IS NULL AND title IS NOT NULL AND char_length(btrim(title)) BETWEEN 1 AND 100)
      OR (document_type_id IS NOT NULL AND title IS NULL)
    ),
  CONSTRAINT equipment_documents_dates_check
    CHECK (issued_on IS NULL OR expires_on IS NULL OR issued_on <= expires_on),
  CONSTRAINT equipment_documents_storage_path_key UNIQUE (storage_path),
  CONSTRAINT equipment_documents_file_name_check
    CHECK (char_length(file_name) BETWEEN 1 AND 255),
  CONSTRAINT equipment_documents_mime_type_check
    CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT equipment_documents_size_bytes_check
    CHECK (size_bytes BETWEEN 1 AND 5242880)
);

COMMENT ON TABLE public.equipment_documents IS
  '0216: the document files of a unit: of a type (the newest upload is the current one, older rows its history) or an «other» document named by title. Never for a unit of «مالك اخر». The file lives in the private bucket equipment-documents at storage_path. Written by the screens under RLS (equipment.documents.manage).';

CREATE INDEX IF NOT EXISTS equipment_documents_current_idx
  ON public.equipment_documents (equipment_id, document_type_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS equipment_documents_type_idx
  ON public.equipment_documents (document_type_id);
CREATE INDEX IF NOT EXISTS equipment_documents_expires_idx
  ON public.equipment_documents (expires_on)
  WHERE expires_on IS NOT NULL;

DROP TRIGGER IF EXISTS set_equipment_documents_updated_at ON public.equipment_documents;
CREATE TRIGGER set_equipment_documents_updated_at
BEFORE UPDATE ON public.equipment_documents
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_equipment_document_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner text;
  v_type public.equipment_document_types%ROWTYPE;
  v_folder text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
       OR NEW.document_type_id IS DISTINCT FROM OLD.document_type_id
       OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes THEN
      RAISE EXCEPTION 'equipment_document_identity_locked'
        USING ERRCODE = '22023';
    END IF;
    NEW.uploaded_by := OLD.uploaded_by;
    NEW.created_at := OLD.created_at;
  ELSE
    SELECT e.ownership_status INTO v_owner
    FROM public.equipment e
    WHERE e.id = NEW.equipment_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
    END IF;
    IF v_owner = 'external_supplier' THEN
      RAISE EXCEPTION 'equipment_document_supplier_unit' USING ERRCODE = '22023';
    END IF;
    NEW.uploaded_by := auth.uid();
    -- clock_timestamp(), not now(): two uploads in one transaction keep
    -- their order, and the newest is the current one.
    NEW.created_at := clock_timestamp();
  END IF;

  NEW.title := nullif(btrim(NEW.title), '');

  IF NEW.document_type_id IS NOT NULL THEN
    SELECT * INTO v_type
    FROM public.equipment_document_types
    WHERE id = NEW.document_type_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_document_type' USING ERRCODE = '22023';
    END IF;
    -- The registration carries its kind; no other type has one.
    IF v_type.key = 'registration' THEN
      IF NEW.variant IS NULL THEN
        RAISE EXCEPTION 'equipment_document_variant_required' USING ERRCODE = '22023';
      END IF;
    ELSIF NEW.variant IS NOT NULL THEN
      RAISE EXCEPTION 'equipment_document_variant_not_allowed' USING ERRCODE = '22023';
    END IF;
    IF v_type.expiry = 'required' AND NEW.expires_on IS NULL THEN
      RAISE EXCEPTION 'equipment_document_expiry_required' USING ERRCODE = '22023';
    END IF;
    IF v_type.expiry = 'none' AND NEW.expires_on IS NOT NULL THEN
      RAISE EXCEPTION 'equipment_document_expiry_not_allowed' USING ERRCODE = '22023';
    END IF;
  ELSIF NEW.variant IS NOT NULL THEN
    RAISE EXCEPTION 'equipment_document_variant_not_allowed' USING ERRCODE = '22023';
  END IF;

  v_folder := NEW.equipment_id::text || '/';
  IF NEW.storage_path IS NULL
     OR left(NEW.storage_path, char_length(v_folder)) <> v_folder
     OR position('/' IN substr(NEW.storage_path, char_length(v_folder) + 1)) > 0
     OR char_length(NEW.storage_path) = char_length(v_folder) THEN
    RAISE EXCEPTION 'equipment_document_path_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_equipment_document_row() IS
  '0216: BEFORE INSERT OR UPDATE on equipment_documents: never for a unit of «مالك اخر»; the unit, the type and the file never change (only the dates, the kind and the title); the registration carries its kind (istimara / customs_card); the expiry follows the type (required / optional / none); uploaded_by is the caller; the file lies directly in <equipment id>/.';

REVOKE ALL ON FUNCTION public.enforce_equipment_document_row() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_equipment_document_row ON public.equipment_documents;
CREATE TRIGGER enforce_equipment_document_row
BEFORE INSERT OR UPDATE ON public.equipment_documents
FOR EACH ROW EXECUTE FUNCTION public.enforce_equipment_document_row();

ALTER TABLE public.equipment_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.equipment_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.equipment_documents TO authenticated;

DROP POLICY IF EXISTS select_equipment_documents ON public.equipment_documents;
CREATE POLICY select_equipment_documents ON public.equipment_documents
FOR SELECT TO authenticated
USING ((SELECT public.has_permission('equipment.documents.view')));

DROP POLICY IF EXISTS insert_equipment_documents ON public.equipment_documents;
CREATE POLICY insert_equipment_documents ON public.equipment_documents
FOR INSERT TO authenticated
WITH CHECK ((SELECT public.has_permission('equipment.documents.manage')));

DROP POLICY IF EXISTS update_equipment_documents ON public.equipment_documents;
CREATE POLICY update_equipment_documents ON public.equipment_documents
FOR UPDATE TO authenticated
USING ((SELECT public.has_permission('equipment.documents.manage')))
WITH CHECK ((SELECT public.has_permission('equipment.documents.manage')));

DROP POLICY IF EXISTS delete_equipment_documents ON public.equipment_documents;
CREATE POLICY delete_equipment_documents ON public.equipment_documents
FOR DELETE TO authenticated
USING ((SELECT public.has_permission('equipment.documents.manage')));

-- ===========================================================================
-- 5. Storage helpers and policies (this bucket only)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.can_upload_equipment_document_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 2 OR v_parts[2] = '' THEN
    RETURN false;
  END IF;
  IF NOT public.has_permission('equipment.documents.manage') THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[1]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.id = v_id AND e.ownership_status <> 'external_supplier'
  );
END;
$$;

COMMENT ON FUNCTION public.can_upload_equipment_document_object(text) IS
  '0216: the storage INSERT rule of bucket equipment-documents: <existing equipment id, not «مالك اخر»>/<file> and the caller holds equipment.documents.manage.';

REVOKE ALL ON FUNCTION public.can_upload_equipment_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_equipment_document_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_read_equipment_document_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('equipment.documents.view')
      AND EXISTS (SELECT 1 FROM public.equipment_documents d WHERE d.storage_path = p_name))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after any row stores the path.
    OR public.has_permission('equipment.documents.manage')
  );
$$;

COMMENT ON FUNCTION public.can_read_equipment_document_object(text) IS
  '0216: the storage SELECT rule of bucket equipment-documents: a row stores this path and the caller holds equipment.documents.view, or the caller holds equipment.documents.manage (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_equipment_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_equipment_document_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_delete_equipment_document_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.has_permission('equipment.documents.manage')
    AND NOT EXISTS (
      SELECT 1 FROM public.equipment_documents d WHERE d.storage_path = p_name
    );
$$;

COMMENT ON FUNCTION public.can_delete_equipment_document_object(text) IS
  '0216: the storage DELETE rule of bucket equipment-documents: the caller holds equipment.documents.manage and no row stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_equipment_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_equipment_document_object(text) TO authenticated;

DROP POLICY IF EXISTS select_equipment_documents_objects ON storage.objects;
CREATE POLICY select_equipment_documents_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'equipment-documents'
  AND public.can_read_equipment_document_object(name)
);

DROP POLICY IF EXISTS insert_equipment_documents_objects ON storage.objects;
CREATE POLICY insert_equipment_documents_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'equipment-documents'
  AND public.can_upload_equipment_document_object(name)
);

DROP POLICY IF EXISTS delete_equipment_documents_objects ON storage.objects;
CREATE POLICY delete_equipment_documents_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'equipment-documents'
  AND public.can_delete_equipment_document_object(name)
);

-- ===========================================================================
-- 6. Writers of the document types
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.save_equipment_document_type(
  p_id uuid,
  p_name text,
  p_requirement text,
  p_condition text,
  p_expiry text,
  p_category_ids uuid[],
  p_position integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
  v_categories uuid[];
  v_position integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('equipment.documents.manage') THEN
    RAISE EXCEPTION 'equipment_documents_manage_required' USING ERRCODE = '42501';
  END IF;

  IF p_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.equipment_document_types WHERE id = p_id
  ) THEN
    RAISE EXCEPTION 'invalid_document_type' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.equipment_document_types
    WHERE lower(btrim(name)) = lower(v_name)
      AND id IS DISTINCT FROM p_id
  ) THEN
    RAISE EXCEPTION 'duplicate_document_type_name' USING ERRCODE = '22023';
  END IF;
  IF p_requirement IS NULL
     OR p_requirement NOT IN ('all', 'categories', 'all_except_categories', 'condition', 'optional') THEN
    RAISE EXCEPTION 'invalid_requirement' USING ERRCODE = '22023';
  END IF;
  IF (p_requirement = 'condition') <> (p_condition IS NOT NULL)
     OR (p_condition IS NOT NULL
       AND p_condition NOT IN ('registration_istimara', 'public_transport')) THEN
    RAISE EXCEPTION 'invalid_condition' USING ERRCODE = '22023';
  END IF;
  IF p_expiry IS NULL OR p_expiry NOT IN ('required', 'optional', 'none') THEN
    RAISE EXCEPTION 'invalid_expiry' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(array_agg(DISTINCT c), '{}') INTO v_categories
  FROM unnest(coalesce(p_category_ids, '{}')) AS c
  WHERE c IS NOT NULL;
  IF p_requirement IN ('categories', 'all_except_categories') THEN
    IF cardinality(v_categories) = 0 THEN
      RAISE EXCEPTION 'categories_required' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM unnest(v_categories) AS c
      WHERE NOT EXISTS (SELECT 1 FROM public.equipment_categories WHERE id = c)
    ) THEN
      RAISE EXCEPTION 'invalid_category' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_categories := '{}';
  END IF;

  IF p_position IS NOT NULL AND p_position > 0 THEN
    v_position := p_position;
  ELSIF p_id IS NOT NULL THEN
    SELECT position INTO v_position FROM public.equipment_document_types WHERE id = p_id;
  ELSE
    SELECT coalesce(max(position), 0) + 1 INTO v_position FROM public.equipment_document_types;
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.equipment_document_types (name, requirement, condition, expiry, position)
    VALUES (v_name, p_requirement, p_condition, p_expiry, v_position)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.equipment_document_types
    SET name = v_name,
        requirement = p_requirement,
        condition = p_condition,
        expiry = p_expiry,
        position = v_position
    WHERE id = p_id;
    v_id := p_id;
  END IF;

  DELETE FROM public.equipment_document_type_categories
  WHERE document_type_id = v_id
    AND NOT (category_id = ANY (v_categories));
  INSERT INTO public.equipment_document_type_categories (document_type_id, category_id)
  SELECT v_id, c FROM unnest(v_categories) AS c
  ON CONFLICT DO NOTHING;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_equipment_document_type(uuid, text, text, text, text, uuid[], integer) IS
  '0216: create (NULL id) or edit an equipment document type with its categories (equipment.documents.manage). A change applies to every unit at once; stored files stay.';

REVOKE ALL ON FUNCTION public.save_equipment_document_type(uuid, text, text, text, text, uuid[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_equipment_document_type(uuid, text, text, text, text, uuid[], integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_equipment_document_type(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_key text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('equipment.documents.manage') THEN
    RAISE EXCEPTION 'equipment_documents_manage_required' USING ERRCODE = '42501';
  END IF;
  SELECT key INTO v_key
  FROM public.equipment_document_types
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_document_type' USING ERRCODE = '22023';
  END IF;
  IF v_key IS NOT NULL THEN
    RAISE EXCEPTION 'document_type_system' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipment_documents WHERE document_type_id = p_id) THEN
    RAISE EXCEPTION 'document_type_in_use' USING ERRCODE = '55000';
  END IF;
  DELETE FROM public.equipment_document_types WHERE id = p_id;
END;
$$;

COMMENT ON FUNCTION public.delete_equipment_document_type(uuid) IS
  '0216: delete an equipment document type that no file uses and that is not one of the nine seeded types (equipment.documents.manage).';

REVOKE ALL ON FUNCTION public.delete_equipment_document_type(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_equipment_document_type(uuid) TO authenticated;

-- ===========================================================================
-- 7. Views
-- ===========================================================================
-- A document of 30 days or less is «قرب ينتهي».
CREATE OR REPLACE FUNCTION public.equipment_document_expiring_days()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$ SELECT 30 $$;

REVOKE ALL ON FUNCTION public.equipment_document_expiring_days() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.equipment_document_expiring_days() TO authenticated;

CREATE OR REPLACE VIEW public.equipment_document_requirements
WITH (security_invoker = true) AS
WITH units AS (
  SELECT e.id, e.registration_type, t.category_id
  FROM public.equipment e
  LEFT JOIN public.equipment_types t ON t.name = e.type
  WHERE e.ownership_status <> 'external_supplier'
    AND (SELECT public.has_permission('equipment.documents.view'))
),
registration AS (
  SELECT DISTINCT ON (d.equipment_id) d.equipment_id, d.variant
  FROM public.equipment_documents d
  JOIN public.equipment_document_types dt ON dt.id = d.document_type_id
  WHERE dt.key = 'registration'
  ORDER BY d.equipment_id, d.created_at DESC, d.id DESC
),
needed AS (
  SELECT u.id AS equipment_id, dt.*
  FROM units u
  CROSS JOIN public.equipment_document_types dt
  LEFT JOIN registration r ON r.equipment_id = u.id
  WHERE CASE dt.requirement
    WHEN 'all' THEN true
    WHEN 'categories' THEN EXISTS (
      SELECT 1 FROM public.equipment_document_type_categories x
      WHERE x.document_type_id = dt.id AND x.category_id = u.category_id)
    WHEN 'all_except_categories' THEN NOT EXISTS (
      SELECT 1 FROM public.equipment_document_type_categories x
      WHERE x.document_type_id = dt.id AND x.category_id = u.category_id)
    WHEN 'condition' THEN CASE dt.condition
      WHEN 'public_transport' THEN u.registration_type = 'public_transport'
      -- Required until the registration is uploaded as a customs card.
      WHEN 'registration_istimara' THEN coalesce(r.variant, 'istimara') <> 'customs_card'
      ELSE false
    END
    ELSE false
  END
)
SELECT
  n.equipment_id,
  n.id AS document_type_id,
  n.key AS document_type_key,
  n.name AS document_type_name,
  n.position,
  n.requirement,
  n.condition,
  n.expiry,
  cur.id AS document_id,
  cur.variant,
  cur.issued_on,
  cur.expires_on,
  cur.file_name,
  cur.created_at AS uploaded_at,
  CASE
    WHEN cur.id IS NULL THEN 'missing'
    WHEN cur.expires_on IS NULL THEN 'valid'
    WHEN cur.expires_on < public.saudi_today() THEN 'expired'
    WHEN cur.expires_on <= public.saudi_today() + public.equipment_document_expiring_days() THEN 'expiring'
    ELSE 'valid'
  END AS state,
  CASE WHEN cur.expires_on IS NOT NULL THEN cur.expires_on - public.saudi_today() END AS days_left
FROM needed n
LEFT JOIN LATERAL (
  SELECT d.*
  FROM public.equipment_documents d
  WHERE d.equipment_id = n.equipment_id
    AND d.document_type_id = n.id
  ORDER BY d.created_at DESC, d.id DESC
  LIMIT 1
) cur ON true;

COMMENT ON VIEW public.equipment_document_requirements IS
  '0216: every document a unit (not «مالك اخر») needs by the rules of equipment_document_types, with its current file (the newest upload) and its state: missing / valid / expiring (30 days or less) / expired, by the Saudi day. Rows only for equipment.documents.view.';

CREATE OR REPLACE VIEW public.equipment_document_summary
WITH (security_invoker = true) AS
SELECT
  r.equipment_id,
  count(*)::integer AS required_count,
  count(*) FILTER (WHERE r.state <> 'missing')::integer AS uploaded_count,
  count(*) FILTER (WHERE r.state = 'missing')::integer AS missing_count,
  count(*) FILTER (WHERE r.state = 'expired')::integer AS expired_count,
  count(*) FILTER (WHERE r.state = 'expiring')::integer AS expiring_count
FROM public.equipment_document_requirements r
GROUP BY r.equipment_id;

COMMENT ON VIEW public.equipment_document_summary IS
  '0216: one row per unit that needs documents: required, uploaded, missing, expired and expiring counts (the list ring). Rows only for equipment.documents.view.';

CREATE OR REPLACE VIEW public.equipment_document_type_list
WITH (security_invoker = true) AS
SELECT
  dt.id,
  dt.key,
  dt.name,
  dt.requirement,
  dt.condition,
  dt.expiry,
  dt.position,
  dt.created_at,
  dt.updated_at,
  coalesce(cats.category_ids, '{}') AS category_ids,
  coalesce(cats.category_names, '{}') AS category_names,
  (SELECT count(*)::integer FROM public.equipment_documents d WHERE d.document_type_id = dt.id) AS file_count,
  (
    SELECT count(*)::integer
    FROM public.equipment_document_requirements r
    JOIN public.equipment e ON e.id = r.equipment_id
    WHERE r.document_type_id = dt.id
      AND r.state = 'missing'
      AND e.is_active
      AND e.status = 'active'
  ) AS missing_count
FROM public.equipment_document_types dt
LEFT JOIN LATERAL (
  SELECT
    array_agg(c.id ORDER BY c.position) AS category_ids,
    array_agg(c.name_ar ORDER BY c.position) AS category_names
  FROM public.equipment_document_type_categories x
  JOIN public.equipment_categories c ON c.id = x.category_id
  WHERE x.document_type_id = dt.id
) cats ON true;

COMMENT ON VIEW public.equipment_document_type_list IS
  '0216: the equipment document types for Settings › «انواع المستندات»: their categories, their stored files and the active fleet units missing them.';

REVOKE ALL ON public.equipment_document_requirements FROM PUBLIC, anon;
REVOKE ALL ON public.equipment_document_summary FROM PUBLIC, anon;
REVOKE ALL ON public.equipment_document_type_list FROM PUBLIC, anon;
GRANT SELECT ON public.equipment_document_requirements TO authenticated;
GRANT SELECT ON public.equipment_document_summary TO authenticated;
GRANT SELECT ON public.equipment_document_type_list TO authenticated;

-- ===========================================================================
-- 8. Guard
-- ===========================================================================
DO $$
BEGIN
  IF (SELECT count(*) FROM public.equipment_categories) <> 14 THEN
    RAISE EXCEPTION '0216 guard: expected 14 equipment categories';
  END IF;
  IF (SELECT count(*) FROM public.equipment_document_types WHERE key IS NOT NULL) <> 9 THEN
    RAISE EXCEPTION '0216 guard: expected the nine seeded document types';
  END IF;
  IF (SELECT count(*) FROM public.equipment_document_type_categories) <> 7 THEN
    RAISE EXCEPTION '0216 guard: expected seven type-category links';
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipment_types WHERE category_id IS NULL) THEN
    RAISE EXCEPTION '0216 guard: an equipment type has no category';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
