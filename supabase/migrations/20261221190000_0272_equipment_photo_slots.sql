-- 0272: named photo slots on a unit («اسماء للصور»), the front photo is the
-- main one, «صور اخرى» at most 5, 10 MB a photo.
--
-- Owner 2026-12-21: «نبغى اضافة اسماء للصور, بحيث يعرف ايش يرفع … (صورة من
-- جهة اليمين, واليسار وامام وخلف, وصورة اللوحة المعدنية (بليته), وصورة لرقم
-- الهيكل, وصورة للطبلون, وصورة لعداد ساعات التشغيل)», then «الثمان صور غير
-- الزامية, ونعم صورة وحدة لكل بند, و5 صور اضافية كحد اقصى», «من الامام
-- الاساسية», «الصورة كحد اقصى 10 ميقا» and «ابدا على اللوكل مباشرة».
--
-- What this migration does
--   1. equipment_photos.photo_kind: NULL (a photo of «صور اخرى», every photo
--      stored today) or one of eight kinds: right, left, front, back, plate,
--      chassis, dashboard, hour_meter. A nullable column without a default:
--      no row is rewritten or updated, so no photo's and no unit's updated_at
--      moves. At most one photo of each kind a unit (partial unique index
--      equipment_photos_one_kind, plus the token equipment_photo_kind_taken).
--   2. The limit: at most 5 UNNAMED photos a unit (was 10 photos of any kind);
--      the eight named ones are outside it. Counted under the unit row lock,
--      on an insert and when a photo loses its name.
--   3. The main photo (is_cover, still the ONE stored truth every screen
--      reads): a front photo is always the cover — it takes the cover when it
--      is uploaded or named, and no other photo may take the cover while a
--      front photo exists (equipment_photo_cover_front). A unit without a
--      front photo keeps the rule of 0219: the first photo, or the one chosen
--      by hand. When the cover is deleted, a front photo left takes it, else
--      the oldest photo left (0219's rule). A front photo that loses its name
--      keeps the cover until another is chosen.
--   4. set_equipment_photo_kind(photo, kind | NULL): names a photo, renames
--      it, or puts it back under «صور اخرى».
--   5. replace_equipment_photo(old photo, new file …): the new file is
--      already in Storage; one transaction under the unit row lock deletes
--      the old row and inserts the new one with the same kind (and the cover
--      when the old one had it). The caller removes the old file afterwards
--      (the 0219 Storage rule lets it once no row stores the path); a failed
--      call leaves the old photo untouched and the caller removes the new
--      file. Two replaces of one photo: the second finds it gone
--      (invalid_photo).
--   6. 10 MB a photo: the bucket's limit and the row's CHECK (0220 had 5 MB).
--      Movement photos and equipment documents are not touched.
--   RLS is unchanged: reading needs equipment.read, uploading and deleting
--   equipment.photos.manage; the two new functions check that key. No new key.
--
-- Rollout (the LIVE site keeps the old «الصور» tab until a push; the owner's
-- local site reads the same production database). Under the old screen after
-- 0272:
--   - an upload is an unnamed photo as before; the 6th unnamed photo of a
--     unit is refused with equipment_photo_limit, which the old screen shows
--     as «وصلت المعدة الحد الاقصى للصور» (no unit has more than 4 today, so
--     no unit starts over the limit). The old screen still offers «اضف صورة»
--     up to 10 and still checks 5 MB in the browser (under the new 10 MB).
--   - «اجعلها الصورة الرئيسية» works as before on every unit without a front
--     photo (all of them today); on a unit given a front photo from the new
--     screen it is refused with equipment_photo_cover_front, which the old
--     screen shows as its generic «تعذر حفظ الصورة.».
--   - deleting, downloading and viewing are unchanged; named photos show in
--     the old grid as plain photos.
--   Every function the old screen calls keeps its arguments
--   (set_equipment_photo_cover(uuid)); the insert it sends is unchanged. So
--   one migration is enough: it is applied first, the new screen follows.
--
-- Rehearsal (inside BEGIN … ROLLBACK, as the lead does):
--   Before / after, compare:
--     SELECT count(*), count(DISTINCT equipment_id), max(updated_at)
--       FROM public.equipment_photos;                 -- 675 on 246 on 2026-12-21
--     SELECT md5(string_agg(id || ':' || is_cover || ':' || updated_at, ',' ORDER BY id))
--       FROM public.equipment_photos;                 -- rows and covers unchanged
--     SELECT md5(string_agg(id || ':' || updated_at, ',' ORDER BY id))
--       FROM public.equipment;                        -- no unit moved
--     SELECT count(*) FROM public.equipment_photos WHERE photo_kind IS NOT NULL;  -- 0
--     SELECT file_size_limit FROM storage.buckets WHERE id = 'equipment-photos';  -- 10485760
--   Test round (SET LOCAL role authenticated + request.jwt.claims of an
--   admin; a unit U with 4 unnamed photos P1..P4, P1 the cover):
--     set_equipment_photo_kind(P2, 'right')            -> P2 named, still not cover
--     set_equipment_photo_kind(P3, 'right')            -> equipment_photo_kind_taken
--     insert an unnamed row with a path under U's code -> passes (4 unnamed: P1, P3, P4, new)
--     insert another unnamed row                       -> passes (5)
--     insert a 6th unnamed row                         -> equipment_photo_limit
--     insert a row with photo_kind 'back'              -> passes (named, outside the 5)
--     set_equipment_photo_kind(P2, NULL)               -> equipment_photo_limit (5 unnamed already)
--     replace_equipment_photo(P2, <new path>, …)       -> new row 'right', P2 gone
--     replace_equipment_photo(P2, <path>, …) again     -> invalid_photo
--     set_equipment_photo_kind(P4, 'front')            -> P4 the cover, P1 not
--     set_equipment_photo_cover(P1)                    -> equipment_photo_cover_front
--     DELETE P4                                        -> the oldest photo left is the cover
--   then ROLLBACK.
--
-- Tokens (new): equipment_photo_kind_taken, invalid_photo_kind,
-- equipment_photo_cover_front (22023). Kept: equipment_photo_limit,
-- invalid_photo, equipment_photos_manage_required, equipment_photo_path_invalid,
-- equipment_photo_identity_locked, invalid_equipment.

-- ===========================================================================
-- 1. The kind of a photo
-- ===========================================================================
ALTER TABLE public.equipment_photos
  ADD COLUMN IF NOT EXISTS photo_kind text;

ALTER TABLE public.equipment_photos
  DROP CONSTRAINT IF EXISTS equipment_photos_photo_kind_check;
ALTER TABLE public.equipment_photos
  ADD CONSTRAINT equipment_photos_photo_kind_check
  CHECK (photo_kind IS NULL OR photo_kind IN (
    'right', 'left', 'front', 'back', 'plate', 'chassis', 'dashboard', 'hour_meter'
  ));

COMMENT ON COLUMN public.equipment_photos.photo_kind IS
  '0272: the named slot of the photo (right, left, front, back, plate, chassis, dashboard, hour_meter) or NULL for «صور اخرى». One photo of a kind a unit; the front photo is the cover.';

CREATE UNIQUE INDEX IF NOT EXISTS equipment_photos_one_kind
  ON public.equipment_photos (equipment_id, photo_kind)
  WHERE photo_kind IS NOT NULL;

-- ===========================================================================
-- 2. 10 MB a photo (0220 had 5 MB)
-- ===========================================================================
UPDATE storage.buckets
SET file_size_limit = 10485760
WHERE id = 'equipment-photos';

ALTER TABLE public.equipment_photos
  DROP CONSTRAINT IF EXISTS equipment_photos_size_bytes_check;
ALTER TABLE public.equipment_photos
  ADD CONSTRAINT equipment_photos_size_bytes_check
  CHECK (size_bytes > 0 AND size_bytes <= 10485760);

-- ===========================================================================
-- 3. The row rules: the 5 unnamed, one of a kind, the front photo the cover
-- ===========================================================================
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
  v_unnamed integer;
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

    IF NEW.photo_kind IS DISTINCT FROM OLD.photo_kind THEN
      PERFORM 1 FROM public.equipment e WHERE e.id = NEW.equipment_id FOR UPDATE;
      IF NEW.photo_kind IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.equipment_photos p
        WHERE p.equipment_id = NEW.equipment_id
          AND p.photo_kind = NEW.photo_kind
          AND p.id <> NEW.id
      ) THEN
        RAISE EXCEPTION 'equipment_photo_kind_taken' USING ERRCODE = '22023';
      END IF;
      IF NEW.photo_kind IS NULL THEN
        SELECT count(*) INTO v_unnamed
        FROM public.equipment_photos p
        WHERE p.equipment_id = NEW.equipment_id
          AND p.photo_kind IS NULL
          AND p.id <> NEW.id;
        IF v_unnamed >= 5 THEN
          RAISE EXCEPTION 'equipment_photo_limit' USING ERRCODE = '22023';
        END IF;
      END IF;
      -- A photo named «من الامام» takes the cover.
      IF NEW.photo_kind = 'front' AND NOT NEW.is_cover THEN
        UPDATE public.equipment_photos p
        SET is_cover = false
        WHERE p.equipment_id = NEW.equipment_id AND p.is_cover AND p.id <> NEW.id;
        NEW.is_cover := true;
      END IF;
    END IF;

    -- While a front photo exists no other photo takes the cover.
    IF NEW.is_cover AND NOT OLD.is_cover
       AND NEW.photo_kind IS DISTINCT FROM 'front'
       AND EXISTS (
         SELECT 1 FROM public.equipment_photos p
         WHERE p.equipment_id = NEW.equipment_id
           AND p.photo_kind = 'front'
           AND p.id <> NEW.id
       ) THEN
      RAISE EXCEPTION 'equipment_photo_cover_front' USING ERRCODE = '22023';
    END IF;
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

  IF NEW.photo_kind IS NULL THEN
    SELECT count(*) INTO v_unnamed
    FROM public.equipment_photos p
    WHERE p.equipment_id = NEW.equipment_id
      AND p.photo_kind IS NULL;
    IF v_unnamed >= 5 THEN
      RAISE EXCEPTION 'equipment_photo_limit' USING ERRCODE = '22023';
    END IF;
  ELSIF EXISTS (
    SELECT 1 FROM public.equipment_photos p
    WHERE p.equipment_id = NEW.equipment_id
      AND p.photo_kind = NEW.photo_kind
  ) THEN
    RAISE EXCEPTION 'equipment_photo_kind_taken' USING ERRCODE = '22023';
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

  SELECT count(*) INTO v_count
  FROM public.equipment_photos p
  WHERE p.equipment_id = NEW.equipment_id;
  IF NEW.photo_kind = 'front' THEN
    -- The front photo is the cover.
    UPDATE public.equipment_photos p
    SET is_cover = false
    WHERE p.equipment_id = NEW.equipment_id AND p.is_cover;
    NEW.is_cover := true;
  ELSE
    -- Otherwise the first photo of a unit is its cover (0219).
    NEW.is_cover := v_count = 0;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_equipment_photo_row() IS
  '0272: BEFORE INSERT OR UPDATE on equipment_photos: at most 5 unnamed photos a unit and one of each kind (the unit row locked first), the file directly in <code>/, uploaded_by the caller; the front photo is the cover and no other photo takes it while one exists, else the first photo is the cover; after the upload only is_cover and photo_kind change.';

REVOKE ALL ON FUNCTION public.enforce_equipment_photo_row() FROM PUBLIC, anon, authenticated;

-- Deleting the cover: a front photo left takes it, else the oldest one left.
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
      ORDER BY (x.photo_kind = 'front') DESC NULLS LAST, x.created_at, x.id
      LIMIT 1
    );
  END IF;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.reassign_equipment_photo_cover() IS
  '0272: AFTER DELETE on equipment_photos: when the cover goes, a front photo left becomes the cover, else the oldest photo left (0219).';

REVOKE ALL ON FUNCTION public.reassign_equipment_photo_cover() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 4. Naming a photo
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.set_equipment_photo_kind(p_photo_id uuid, p_kind text)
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
  IF p_kind IS NOT NULL AND p_kind NOT IN (
    'right', 'left', 'front', 'back', 'plate', 'chassis', 'dashboard', 'hour_meter'
  ) THEN
    RAISE EXCEPTION 'invalid_photo_kind' USING ERRCODE = '22023';
  END IF;
  SELECT p.equipment_id INTO v_equipment
  FROM public.equipment_photos p
  WHERE p.id = p_photo_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_photo' USING ERRCODE = '22023';
  END IF;
  -- The unit first, then the photo: the order of the row trigger.
  PERFORM 1 FROM public.equipment e WHERE e.id = v_equipment FOR UPDATE;
  UPDATE public.equipment_photos
  SET photo_kind = p_kind
  WHERE id = p_photo_id AND photo_kind IS DISTINCT FROM p_kind;
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM public.equipment_photos p WHERE p.id = p_photo_id
  ) THEN
    RAISE EXCEPTION 'invalid_photo' USING ERRCODE = '22023';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.set_equipment_photo_kind(uuid, text) IS
  '0272: names a photo of a unit (one of the eight kinds) or puts it back under «صور اخرى» (NULL). equipment.photos.manage; tokens equipment_photos_manage_required, invalid_photo_kind, invalid_photo, equipment_photo_kind_taken, equipment_photo_limit.';

REVOKE ALL ON FUNCTION public.set_equipment_photo_kind(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_equipment_photo_kind(uuid, text) TO authenticated;

-- ===========================================================================
-- 5. Replacing a named photo
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.replace_equipment_photo(
  p_photo_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_equipment uuid;
  v_kind text;
  v_was_cover boolean;
  v_new uuid;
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

  -- Read again under the lock: a replace that waited finds the photo gone.
  DELETE FROM public.equipment_photos p
  WHERE p.id = p_photo_id AND p.photo_kind IS NOT NULL
  RETURNING p.photo_kind, p.is_cover INTO v_kind, v_was_cover;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_photo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.equipment_photos (
    equipment_id, storage_path, file_name, mime_type, size_bytes, photo_kind
  ) VALUES (
    v_equipment, p_storage_path, left(coalesce(p_file_name, 'photo'), 255),
    p_mime_type, p_size_bytes, v_kind
  )
  RETURNING id INTO v_new;

  -- The new photo keeps the cover of the old one (the front photo has it already).
  IF v_was_cover AND NOT EXISTS (
    SELECT 1 FROM public.equipment_photos p WHERE p.id = v_new AND p.is_cover
  ) THEN
    UPDATE public.equipment_photos
    SET is_cover = false
    WHERE equipment_id = v_equipment AND is_cover AND id <> v_new;
    UPDATE public.equipment_photos
    SET is_cover = true
    WHERE id = v_new;
  END IF;
  RETURN v_new;
END;
$$;

COMMENT ON FUNCTION public.replace_equipment_photo(uuid, text, text, text, integer) IS
  '0272: replaces a named photo by a file already uploaded: under the unit row lock the old row goes and the new one takes its kind (and its cover). The caller removes the old file afterwards. equipment.photos.manage; tokens equipment_photos_manage_required, invalid_photo, and the row trigger''s.';

REVOKE ALL ON FUNCTION public.replace_equipment_photo(uuid, text, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.replace_equipment_photo(uuid, text, text, text, integer) TO authenticated;

COMMENT ON TABLE public.equipment_photos IS
  '0219 / 0272: the photos of a unit, shown on its page only. Eight named slots (photo_kind, one each) and at most 5 unnamed photos («صور اخرى»); the front photo is the cover, else the first or the chosen one. The file lives in the private bucket equipment-photos at storage_path (<code>/<uuid>.<ext>), at most 10 MB. Written by the screens under RLS (equipment.photos.manage); the cover changes through set_equipment_photo_cover, the name through set_equipment_photo_kind, a named photo is replaced through replace_equipment_photo.';

-- ===========================================================================
-- Guard
-- ===========================================================================
DO $guard$
BEGIN
  IF (SELECT file_size_limit FROM storage.buckets WHERE id = 'equipment-photos') <> 10485760 THEN
    RAISE EXCEPTION '0272: the bucket limit is not 10 MB';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_photos_size_bytes_check'
      AND pg_get_constraintdef(oid) LIKE '%10485760%'
  ) THEN
    RAISE EXCEPTION '0272: the size check is not 10 MB';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'equipment_photos_one_kind'
  ) THEN
    RAISE EXCEPTION '0272: the one-of-a-kind index is missing';
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipment_photos WHERE photo_kind IS NOT NULL) THEN
    RAISE EXCEPTION '0272: a photo already has a kind';
  END IF;
END
$guard$;

NOTIFY pgrst, 'reload schema';
