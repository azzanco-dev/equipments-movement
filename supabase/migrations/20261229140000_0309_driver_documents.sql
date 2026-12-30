-- 0309: driver documents («مستندات السائقين»).
--
-- Owner 2026-12-29: «نبغى نضيف مستندات للسائقين، صورة الهوية صورة الرخصة
-- مبدئيا هذي لين اعطيك زيادة». The equipment documents (0216) in a simpler
-- form: no expiry date, no categories, no requirement rules.
--
-- What this migration does
--   1. Two permission keys (group drivers, unscoped, enforced in the
--      database): drivers.documents.view and drivers.documents.manage.
--      Grants: both to `admin` (every new key goes to the admin role too);
--      view to every role that holds drivers.read today; manage to every role
--      that holds drivers.read and drivers.edit today (they already write the
--      driver's data). A copy of that day's grants, not a link: a role that
--      gets drivers.read later is given the new keys on the roles page.
--   2. public.driver_document_kinds: the small catalogue, seeded with «صورة
--      الهوية» and «صورة الرخصة». Read by every signed-in user; no client
--      write (a new kind is a migration until a settings page is asked for).
--   3. public.driver_documents: one row per stored FILE of a driver and a
--      kind. The newest file of a kind is the current one; the screen deletes
--      the older ones once the new file is saved, which is why no unique
--      constraint holds one row per kind (it would refuse the new file while
--      the old one is still there). A row is never edited: no UPDATE grant or
--      policy. The driver's foreign key CASCADES (deleting a driver deletes
--      his rows); the kind's is RESTRICT.
--   4. The private bucket `driver-documents` (10 MB, PDF / JPEG / PNG / WEBP,
--      objects at <driver id>/<random uuid>.<ext>: no name or number in a
--      path) with the 0216 storage pattern: upload first, then the row; a
--      file is removed only once no row stores it.
--
-- The cascade deletes rows, not Storage objects: the files of a deleted
-- driver stay in the bucket, where only a manage holder can reach them.
-- See docs/features/driver-documents.md.
--
-- Rollout: nothing live reads any of it; apply before the screen. Until then
-- the card is not drawn at all (nobody holds the key).

-- ===========================================================================
-- 1. Permission keys
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES
(
  'drivers.documents.view', 'drivers',
  'السائقين: عرض المستندات', 'Drivers: view documents',
  'عرض مستندات السائقين (صورة الهوية وصورة الرخصة) وفتح ملفاتها.',
  'See the driver documents (ID image, licence image) and open their files.',
  false, NULL, '{drivers.read}', false, 'database', 560
),
(
  'drivers.documents.manage', 'drivers',
  'السائقين: ادارة المستندات', 'Drivers: manage documents',
  'رفع مستندات السائقين واستبدالها وحذفها.',
  'Upload, replace and delete driver documents.',
  false, NULL, '{drivers.documents.view}', false, 'database', 565
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES
  ('admin', 'drivers.documents.view', NULL),
  ('admin', 'drivers.documents.manage', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT rp.role_key, 'drivers.documents.view', NULL
FROM public.role_permissions rp
WHERE rp.permission_key = 'drivers.read'
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- manage requires view, which requires drivers.read.
INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT rp.role_key, 'drivers.documents.manage', NULL
FROM public.role_permissions rp
WHERE rp.permission_key = 'drivers.edit'
  AND EXISTS (
    SELECT 1 FROM public.role_permissions r
    WHERE r.role_key = rp.role_key AND r.permission_key = 'drivers.read'
  )
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ===========================================================================
-- 2. The kinds
-- ===========================================================================
CREATE TABLE public.driver_document_kinds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z_]{1,39}$'),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 100),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 100),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.driver_document_kinds IS
  '0309: the kinds of a driver''s documents, in their order on the card. No client write: a new kind is a migration.';

CREATE TRIGGER set_driver_document_kinds_updated_at
BEFORE UPDATE ON public.driver_document_kinds
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.driver_document_kinds (key, name_ar, name_en, position) VALUES
  ('identity', 'صورة الهوية', 'ID image', 1),
  ('licence', 'صورة الرخصة', 'Licence image', 2);

ALTER TABLE public.driver_document_kinds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_document_kinds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.driver_document_kinds TO authenticated;

CREATE POLICY select_driver_document_kinds ON public.driver_document_kinds
FOR SELECT TO authenticated
USING (true);

-- ===========================================================================
-- 3. The files
-- ===========================================================================
CREATE TABLE public.driver_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.drivers(id) ON DELETE CASCADE,
  kind_id uuid NOT NULL REFERENCES public.driver_document_kinds(id) ON DELETE RESTRICT,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT driver_documents_storage_path_key UNIQUE (storage_path),
  CONSTRAINT driver_documents_file_name_check
    CHECK (char_length(file_name) BETWEEN 1 AND 255),
  CONSTRAINT driver_documents_mime_type_check
    CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT driver_documents_size_bytes_check
    CHECK (size_bytes BETWEEN 1 AND 10485760)
);

COMMENT ON TABLE public.driver_documents IS
  '0309: the document files of a driver; the newest file of a kind is the current one, and the screen deletes the older ones once it is saved. The file lives in the private bucket driver-documents at storage_path. Written by the screen under RLS (drivers.documents.manage); a row is never edited.';

CREATE INDEX driver_documents_current_idx
  ON public.driver_documents (driver_id, kind_id, created_at DESC, id DESC);
CREATE INDEX driver_documents_kind_idx
  ON public.driver_documents (kind_id);

CREATE TRIGGER set_driver_documents_updated_at
BEFORE UPDATE ON public.driver_documents
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE FUNCTION public.enforce_driver_document_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_folder text := NEW.driver_id::text || '/';
BEGIN
  NEW.uploaded_by := auth.uid();
  -- clock_timestamp(), not now(): two uploads in one transaction keep their
  -- order, and the newest is the current one.
  NEW.created_at := clock_timestamp();
  NEW.updated_at := NEW.created_at;

  IF NEW.storage_path IS NULL
     OR left(NEW.storage_path, char_length(v_folder)) <> v_folder
     OR position('/' IN substr(NEW.storage_path, char_length(v_folder) + 1)) > 0
     OR char_length(NEW.storage_path) = char_length(v_folder) THEN
    RAISE EXCEPTION 'driver_document_path_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_driver_document_row() IS
  '0309: BEFORE INSERT on driver_documents: uploaded_by is the caller, the time is the server''s, and the file lies directly in <driver id>/.';

REVOKE ALL ON FUNCTION public.enforce_driver_document_row() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enforce_driver_document_row
BEFORE INSERT ON public.driver_documents
FOR EACH ROW EXECUTE FUNCTION public.enforce_driver_document_row();

ALTER TABLE public.driver_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_documents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.driver_documents TO authenticated;

CREATE POLICY select_driver_documents ON public.driver_documents
FOR SELECT TO authenticated
USING ((SELECT public.has_permission('drivers.documents.view')));

CREATE POLICY insert_driver_documents ON public.driver_documents
FOR INSERT TO authenticated
WITH CHECK ((SELECT public.has_permission('drivers.documents.manage')));

CREATE POLICY delete_driver_documents ON public.driver_documents
FOR DELETE TO authenticated
USING ((SELECT public.has_permission('drivers.documents.manage')));

-- ===========================================================================
-- 4. The bucket, its helpers and policies (this bucket only)
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'driver-documents',
  'driver-documents',
  false,
  10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- SECURITY DEFINER like 0216: the DELETE rule must see every row that stores
-- the path, whatever the caller's own RLS shows him.
CREATE FUNCTION public.can_upload_driver_document_object(p_name text)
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
  IF NOT public.has_permission('drivers.documents.manage') THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[1]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN EXISTS (SELECT 1 FROM public.drivers d WHERE d.id = v_id);
END;
$$;

COMMENT ON FUNCTION public.can_upload_driver_document_object(text) IS
  '0309: the storage INSERT rule of bucket driver-documents: <existing driver id>/<file> and the caller holds drivers.documents.manage.';

REVOKE ALL ON FUNCTION public.can_upload_driver_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_driver_document_object(text) TO authenticated;

CREATE FUNCTION public.can_read_driver_document_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('drivers.documents.view')
      AND EXISTS (SELECT 1 FROM public.driver_documents d WHERE d.storage_path = p_name))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after any row stores the path.
    OR public.has_permission('drivers.documents.manage')
  );
$$;

COMMENT ON FUNCTION public.can_read_driver_document_object(text) IS
  '0309: the storage SELECT rule of bucket driver-documents: a row stores this path and the caller holds drivers.documents.view, or the caller holds drivers.documents.manage (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_driver_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_driver_document_object(text) TO authenticated;

CREATE FUNCTION public.can_delete_driver_document_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.has_permission('drivers.documents.manage')
    AND NOT EXISTS (
      SELECT 1 FROM public.driver_documents d WHERE d.storage_path = p_name
    );
$$;

COMMENT ON FUNCTION public.can_delete_driver_document_object(text) IS
  '0309: the storage DELETE rule of bucket driver-documents: the caller holds drivers.documents.manage and no row stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_driver_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_driver_document_object(text) TO authenticated;

-- No UPDATE policy: a stored file is never overwritten or moved.
CREATE POLICY select_driver_documents_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND public.can_read_driver_document_object(name)
);

CREATE POLICY insert_driver_documents_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'driver-documents'
  AND public.can_upload_driver_document_object(name)
);

CREATE POLICY delete_driver_documents_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'driver-documents'
  AND public.can_delete_driver_document_object(name)
);

-- ===========================================================================
-- 5. Guard
-- ===========================================================================
DO $$
BEGIN
  IF (SELECT count(*) FROM public.role_permissions
      WHERE role_key = 'admin'
        AND permission_key IN ('drivers.documents.view', 'drivers.documents.manage')) <> 2 THEN
    RAISE EXCEPTION '0309 guard: the admin role must hold both keys';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    JOIN public.permissions p ON p.key = rp.permission_key
    CROSS JOIN LATERAL unnest(p.requires) AS needed(key)
    WHERE rp.permission_key IN ('drivers.documents.view', 'drivers.documents.manage')
      AND NOT EXISTS (
        SELECT 1 FROM public.role_permissions r
        WHERE r.role_key = rp.role_key AND r.permission_key = needed.key
      )
  ) THEN
    RAISE EXCEPTION '0309 guard: a role holds a document key without the key it requires';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'driver-documents' AND public) THEN
    RAISE EXCEPTION '0309 guard: the bucket must be private';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
