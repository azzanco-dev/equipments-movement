-- 0301: a ninth named photo slot on a unit, «صورة الهيكل (الشاصي)»
-- (photo_kind 'chassis_frame').
--
-- Owner 2026-12-27: «وبرضه في المعدات / اللوحة المعدنية بلتيه خليها "بليتة
-- المعدة" / رقم الهيكل خليه "بليتة الغمارة" / وصورة اضافية "صورة الهيكل
-- (الشاصي)"». The two renames are labels of the screen only: the stored kinds
-- 'plate' and 'chassis' keep their names ('plate' is shown as «بليتة المعدة»,
-- 'chassis' as «بليتة الغمارة»). The new slot is a new kind.
--
-- What this migration does
--   1. equipment_photos_photo_kind_check takes a ninth value, 'chassis_frame'.
--      The check is dropped and added again: the rows are read once to be
--      checked (about 680 photos), none is written, so no photo's and no
--      unit's updated_at moves.
--   2. set_equipment_photo_kind(photo, kind | NULL): the same body as 0272
--      with the ninth kind in its list (it names a photo of «صور اخرى»).
--   Nothing else of 0272 changes: one photo of a kind a unit (the index
--   equipment_photos_one_kind), at most 5 unnamed photos, the front photo the
--   cover, replace_equipment_photo (it copies the old row's kind), RLS, the
--   key equipment.photos.manage. No new key.
--
-- Rollout: applied BEFORE the screen that offers the slot (the owner's local
-- site reads the production database, so the slot works there once this is
-- applied; before that an upload to it is refused by the check and the screen
-- shows «تعذر حفظ الصورة.»). Under the LIVE screen after 0301 nothing changes:
-- it offers its eight slots as before, and a 'chassis_frame' photo uploaded
-- from the new screen shows there with «صور اخرى» (a kind the screen does not
-- know is shown with the unnamed photos, not lost).
--
-- Rehearsal (inside BEGIN … ROLLBACK, as the lead does):
--   Before / after, compare:
--     SELECT count(*), md5(string_agg(id || ':' || coalesce(photo_kind, '-') || ':' || is_cover || ':' || updated_at, ',' ORDER BY id))
--       FROM public.equipment_photos;                 -- rows, kinds, covers unchanged
--     SELECT md5(string_agg(id || ':' || updated_at, ',' ORDER BY id))
--       FROM public.equipment;                        -- no unit moved
--   Test round (request.jwt.claims of an admin; a unit U with an unnamed photo P):
--     set_equipment_photo_kind(P, 'chassis_frame')    -> P named
--     set_equipment_photo_kind(P, 'frame')            -> invalid_photo_kind
--     insert a second 'chassis_frame' row for U       -> equipment_photo_kind_taken
--     set_equipment_photo_kind(P, NULL)               -> P unnamed again
--   then ROLLBACK.
--
-- Tokens: none new.

-- ===========================================================================
-- 1. The ninth kind
-- ===========================================================================
ALTER TABLE public.equipment_photos
  DROP CONSTRAINT IF EXISTS equipment_photos_photo_kind_check;
ALTER TABLE public.equipment_photos
  ADD CONSTRAINT equipment_photos_photo_kind_check
  CHECK (photo_kind IS NULL OR photo_kind IN (
    'right', 'left', 'front', 'back', 'plate', 'chassis', 'chassis_frame', 'dashboard', 'hour_meter'
  ));

COMMENT ON COLUMN public.equipment_photos.photo_kind IS
  '0272 / 0301: the named slot of the photo (right, left, front, back, plate, chassis, chassis_frame, dashboard, hour_meter) or NULL for «صور اخرى». One photo of a kind a unit; the front photo is the cover. On the screen plate is «بليتة المعدة», chassis «بليتة الغمارة», chassis_frame «صورة الهيكل (الشاصي)».';

-- ===========================================================================
-- 2. Naming a photo: the same function with the ninth kind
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
    'right', 'left', 'front', 'back', 'plate', 'chassis', 'chassis_frame', 'dashboard', 'hour_meter'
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
  '0272 / 0301: names a photo of a unit (one of the nine kinds) or puts it back under «صور اخرى» (NULL). equipment.photos.manage; tokens equipment_photos_manage_required, invalid_photo_kind, invalid_photo, equipment_photo_kind_taken, equipment_photo_limit.';

REVOKE ALL ON FUNCTION public.set_equipment_photo_kind(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_equipment_photo_kind(uuid, text) TO authenticated;

COMMENT ON TABLE public.equipment_photos IS
  '0219 / 0272 / 0301: the photos of a unit, shown on its page only. Nine named slots (photo_kind, one each) and at most 5 unnamed photos («صور اخرى»); the front photo is the cover, else the first or the chosen one. The file lives in the private bucket equipment-photos at storage_path (<code>/<uuid>.<ext>), at most 10 MB. Written by the screens under RLS (equipment.photos.manage); the cover changes through set_equipment_photo_cover, the name through set_equipment_photo_kind, a named photo is replaced through replace_equipment_photo.';

-- ===========================================================================
-- Guard
-- ===========================================================================
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_photos_photo_kind_check'
      AND conrelid = 'public.equipment_photos'::regclass
      AND pg_get_constraintdef(oid) LIKE '%chassis_frame%'
  ) THEN
    RAISE EXCEPTION '0301: the kind check does not hold chassis_frame';
  END IF;
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'set_equipment_photo_kind') <> 1 THEN
    RAISE EXCEPTION '0301: set_equipment_photo_kind is not one function';
  END IF;
END
$guard$;

NOTIFY pgrst, 'reload schema';
