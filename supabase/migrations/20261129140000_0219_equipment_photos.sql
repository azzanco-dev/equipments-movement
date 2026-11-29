-- 0219: equipment photos («صور المعدات»).
--
-- Owner 2026-11-29: «برضه نبغى الصور تنرفع, صور المعدات», «في صفحة المعدة
-- فقط», and «اعتمد» on the Figma drawings (the unit page's «الصور» tab, the
-- cover photo in the unit card, the upload window, the photo's menu and the
-- viewer). The points he left to my suggestion and accepted with the drawing:
-- at most 10 photos a unit, a key of its own «صور المعدات: رفع وحذف» held by
-- the admin, photos for every owner («مالك اخر» included), the first photo
-- the cover automatically.
--
-- What this migration does
--   1. The key equipment.photos.manage (group equipment, unscoped, requires
--      equipment.read, enforced in the database, held by the admin role,
--      assignable to any role). Reading needs equipment.read.
--   2. The private bucket equipment-photos (10 MB, JPEG / PNG / WEBP), each
--      unit's folder named after its CODE as stored now (the 0217 rule of the
--      documents: a photo uploaded before a code change keeps its folder).
--   3. equipment_photos: one row per photo (the file, who uploaded it, when,
--      is_cover). At most 10 a unit (`equipment_photo_limit`); exactly one
--      cover while the unit has photos: the first photo becomes the cover,
--      and deleting the cover makes the oldest remaining photo the cover.
--      Only is_cover changes after the upload, through
--      set_equipment_photo_cover (the other fields are locked).
--   4. Storage helpers and policies for this bucket only (the 0216 pattern):
--      upload into <code of an existing unit>/<file> with the key; read a
--      stored path with equipment.read (or any path with the key, as Storage
--      reads an object back on upload and removal); delete a path no row
--      stores, with the key.
--
-- Tokens: equipment_photos_manage_required (42501); invalid_equipment,
-- invalid_photo, equipment_photo_path_invalid, equipment_photo_identity_locked,
-- equipment_photo_limit (22023).

-- ===========================================================================
-- 1. The permission key
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES (
  'equipment.photos.manage', 'equipment',
  'المعدات: رفع صور المعدات وحذفها', 'Equipment: upload and delete photos',
  'رفع صور المعدة من صفحتها، وتعيين الصورة الرئيسية، وحذف الصور.',
  'Upload a unit''s photos from its page, choose the cover photo and delete photos.',
  false, NULL, '{equipment.read}', false, 'database', 497
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES ('admin', 'equipment.photos.manage', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ===========================================================================
-- 2. The bucket
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'equipment-photos',
  'equipment-photos',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ===========================================================================
-- 3. The photos
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.equipment_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE RESTRICT,
  storage_path text NOT NULL,
  file_name text NOT NULL CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 255),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  is_cover boolean NOT NULL DEFAULT false,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT equipment_photos_storage_path_key UNIQUE (storage_path)
);

COMMENT ON TABLE public.equipment_photos IS
  '0219: the photos of a unit, shown on its page only (owner 2026-11-29). At most 10 a unit, one cover while it has photos. The file lives in the private bucket equipment-photos at storage_path (<code>/<uuid>.<ext>). Written by the screens under RLS (equipment.photos.manage); the cover changes through set_equipment_photo_cover.';

CREATE INDEX IF NOT EXISTS equipment_photos_equipment_idx
  ON public.equipment_photos (equipment_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS equipment_photos_one_cover
  ON public.equipment_photos (equipment_id)
  WHERE is_cover;

DROP TRIGGER IF EXISTS set_equipment_photos_updated_at ON public.equipment_photos;
CREATE TRIGGER set_equipment_photos_updated_at
BEFORE UPDATE ON public.equipment_photos
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

-- SECURITY DEFINER: the unit row is locked FOR UPDATE, which a holder of
-- equipment.photos.manage without equipment.edit may not do as himself.
CREATE OR REPLACE FUNCTION public.enforce_equipment_photo_row()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_code text;
  v_folder text;
  v_count integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
       OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes THEN
      RAISE EXCEPTION 'equipment_photo_identity_locked' USING ERRCODE = '22023';
    END IF;
    NEW.uploaded_by := OLD.uploaded_by;
    NEW.created_at := OLD.created_at;
    RETURN NEW;
  END IF;

  -- The unit row is locked first, so two uploads at once count each other.
  SELECT e.code INTO v_code
  FROM public.equipment e
  WHERE e.id = NEW.equipment_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.equipment_photos p
  WHERE p.equipment_id = NEW.equipment_id;
  IF v_count >= 10 THEN
    RAISE EXCEPTION 'equipment_photo_limit' USING ERRCODE = '22023';
  END IF;

  v_folder := v_code || '/';
  IF NEW.storage_path IS NULL
     OR left(NEW.storage_path, char_length(v_folder)) <> v_folder
     OR position('/' IN substr(NEW.storage_path, char_length(v_folder) + 1)) > 0
     OR char_length(NEW.storage_path) = char_length(v_folder) THEN
    RAISE EXCEPTION 'equipment_photo_path_invalid' USING ERRCODE = '22023';
  END IF;

  NEW.file_name := btrim(NEW.file_name);
  NEW.uploaded_by := auth.uid();
  -- clock_timestamp(): two uploads in one transaction keep their order.
  NEW.created_at := clock_timestamp();
  -- The first photo of a unit is its cover.
  NEW.is_cover := v_count = 0;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_equipment_photo_row() IS
  '0219: BEFORE INSERT OR UPDATE on equipment_photos: at most 10 a unit (the unit row locked first), the file directly in <code>/, uploaded_by the caller, the first photo the cover; after the upload only is_cover changes.';

REVOKE ALL ON FUNCTION public.enforce_equipment_photo_row() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_equipment_photo_row ON public.equipment_photos;
CREATE TRIGGER enforce_equipment_photo_row
BEFORE INSERT OR UPDATE ON public.equipment_photos
FOR EACH ROW EXECUTE FUNCTION public.enforce_equipment_photo_row();

-- Deleting the cover makes the oldest remaining photo the cover.
CREATE OR REPLACE FUNCTION public.reassign_equipment_photo_cover()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.is_cover THEN
    UPDATE public.equipment_photos p
    SET is_cover = true
    WHERE p.id = (
      SELECT x.id FROM public.equipment_photos x
      WHERE x.equipment_id = OLD.equipment_id
      ORDER BY x.created_at, x.id
      LIMIT 1
    );
  END IF;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.reassign_equipment_photo_cover() IS
  '0219: AFTER DELETE on equipment_photos: when the cover goes, the oldest remaining photo of the unit becomes the cover.';

REVOKE ALL ON FUNCTION public.reassign_equipment_photo_cover() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reassign_equipment_photo_cover ON public.equipment_photos;
CREATE TRIGGER reassign_equipment_photo_cover
AFTER DELETE ON public.equipment_photos
FOR EACH ROW EXECUTE FUNCTION public.reassign_equipment_photo_cover();

ALTER TABLE public.equipment_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.equipment_photos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.equipment_photos TO authenticated;

DROP POLICY IF EXISTS select_equipment_photos ON public.equipment_photos;
CREATE POLICY select_equipment_photos ON public.equipment_photos
FOR SELECT TO authenticated
USING ((SELECT public.has_permission('equipment.read')));

DROP POLICY IF EXISTS insert_equipment_photos ON public.equipment_photos;
CREATE POLICY insert_equipment_photos ON public.equipment_photos
FOR INSERT TO authenticated
WITH CHECK ((SELECT public.has_permission('equipment.photos.manage')));

DROP POLICY IF EXISTS delete_equipment_photos ON public.equipment_photos;
CREATE POLICY delete_equipment_photos ON public.equipment_photos
FOR DELETE TO authenticated
USING ((SELECT public.has_permission('equipment.photos.manage')));

-- The cover: one call that moves it (the partial unique index allows one).
CREATE OR REPLACE FUNCTION public.set_equipment_photo_cover(p_photo_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_equipment uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('equipment.photos.manage') THEN
    RAISE EXCEPTION 'equipment_photos_manage_required' USING ERRCODE = '42501';
  END IF;
  SELECT p.equipment_id INTO v_equipment
  FROM public.equipment_photos p
  WHERE p.id = p_photo_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_photo' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.equipment e WHERE e.id = v_equipment FOR UPDATE;
  UPDATE public.equipment_photos
  SET is_cover = false
  WHERE equipment_id = v_equipment AND is_cover AND id <> p_photo_id;
  UPDATE public.equipment_photos
  SET is_cover = true
  WHERE id = p_photo_id AND NOT is_cover;
END;
$$;

COMMENT ON FUNCTION public.set_equipment_photo_cover(uuid) IS
  '0219: makes a photo its unit''s cover (equipment.photos.manage; tokens equipment_photos_manage_required, invalid_photo).';

REVOKE ALL ON FUNCTION public.set_equipment_photo_cover(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_equipment_photo_cover(uuid) TO authenticated;

-- ===========================================================================
-- 4. Storage helpers and policies (this bucket only)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.can_upload_equipment_photo_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 2
     OR v_parts[1] = '' OR v_parts[2] = '' THEN
    RETURN false;
  END IF;
  IF NOT public.has_permission('equipment.photos.manage') THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.equipment e WHERE e.code = v_parts[1]);
END;
$$;

COMMENT ON FUNCTION public.can_upload_equipment_photo_object(text) IS
  '0219: the storage INSERT rule of bucket equipment-photos: <the code of an existing unit>/<file> and the caller holds equipment.photos.manage.';

REVOKE ALL ON FUNCTION public.can_upload_equipment_photo_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_equipment_photo_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_read_equipment_photo_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('equipment.read')
      AND EXISTS (SELECT 1 FROM public.equipment_photos p WHERE p.storage_path = p_name))
    -- Storage reads an object back when it uploads or removes it, before or
    -- after any row stores the path.
    OR public.has_permission('equipment.photos.manage')
  );
$$;

COMMENT ON FUNCTION public.can_read_equipment_photo_object(text) IS
  '0219: the storage SELECT rule of bucket equipment-photos: a row stores this path and the caller holds equipment.read, or the caller holds equipment.photos.manage.';

REVOKE ALL ON FUNCTION public.can_read_equipment_photo_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_equipment_photo_object(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_delete_equipment_photo_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.has_permission('equipment.photos.manage')
    AND NOT EXISTS (
      SELECT 1 FROM public.equipment_photos p WHERE p.storage_path = p_name
    );
$$;

COMMENT ON FUNCTION public.can_delete_equipment_photo_object(text) IS
  '0219: the storage DELETE rule of bucket equipment-photos: the caller holds equipment.photos.manage and no row stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_equipment_photo_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_equipment_photo_object(text) TO authenticated;

DROP POLICY IF EXISTS select_equipment_photos_objects ON storage.objects;
CREATE POLICY select_equipment_photos_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'equipment-photos'
  AND public.can_read_equipment_photo_object(name)
);

DROP POLICY IF EXISTS insert_equipment_photos_objects ON storage.objects;
CREATE POLICY insert_equipment_photos_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'equipment-photos'
  AND public.can_upload_equipment_photo_object(name)
);

DROP POLICY IF EXISTS delete_equipment_photos_objects ON storage.objects;
CREATE POLICY delete_equipment_photos_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'equipment-photos'
  AND public.can_delete_equipment_photo_object(name)
);

NOTIFY pgrst, 'reload schema';
