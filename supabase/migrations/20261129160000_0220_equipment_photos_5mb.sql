-- 0220: equipment photos at most 5 MB each (was 10 MB in 0219).
--
-- Owner 2026-11-29, right after 0219 was applied: «5 ميقا للصورة». At that
-- moment no photo was stored (checked read-only), so the tighter CHECK holds
-- for every row. The bucket's own limit and the row's CHECK change together;
-- nothing else of 0219 changes (the 10-photo limit stays, unwritten on the
-- screens on his word «لا تكتب حد الصور الاقصى»).

UPDATE storage.buckets
SET file_size_limit = 5242880
WHERE id = 'equipment-photos';

ALTER TABLE public.equipment_photos
  DROP CONSTRAINT IF EXISTS equipment_photos_size_bytes_check;
ALTER TABLE public.equipment_photos
  ADD CONSTRAINT equipment_photos_size_bytes_check
  CHECK (size_bytes > 0 AND size_bytes <= 5242880);

DO $guard$
BEGIN
  IF (SELECT file_size_limit FROM storage.buckets WHERE id = 'equipment-photos') <> 5242880 THEN
    RAISE EXCEPTION '0220: the bucket limit is not 5 MB';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_photos_size_bytes_check'
      AND pg_get_constraintdef(oid) LIKE '%5242880%'
  ) THEN
    RAISE EXCEPTION '0220: the size check is not 5 MB';
  END IF;
END
$guard$;
