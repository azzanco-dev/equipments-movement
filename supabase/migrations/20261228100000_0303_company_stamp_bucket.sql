-- ===========================================================================
-- 0303: the company stamp of «مصادقة حساب», in a private bucket
-- ===========================================================================
-- Owner 2026-12-28, «بالنسبة للمصادقة عندي ختم png نبغى نضيفه», then
-- «باختيار» (a tick in the print dialog, not on every letter) and «خليه فقط
-- على المصادقة» (no other sheet prints it).
--
-- Why a bucket and not a file of the site: the repository is public and the
-- files under public/ open by a direct link with no sign-in; a company stamp
-- must not be downloadable by anyone. So the image lives in a PRIVATE bucket
-- and is read only at print time, by whoever may print the letter.
--
-- What this adds
--   1. The private bucket company-private (PNG only, 2 MB).
--   2. ONE storage policy: SELECT of the single object stamp.png for a caller
--      who holds receivables.view (the key of «مصادقة حساب», 0297).
-- No INSERT / UPDATE / DELETE policy on purpose: no screen uploads, replaces
-- or removes the stamp. The file is put there once from the Supabase
-- dashboard or the CLI (the service side), on the owner's word.
-- No table, no function, no permission key, no data.
--
-- Rollout: the screen reads the stamp only when «مع ختم الشركة» is ticked
-- (off by default), so the order with the site does not matter. Until this
-- is applied and the file is uploaded, a ticked print answers «تعذر تحميل
-- الختم …» before any request number is taken.
--
-- Rehearsal (rolled back): the bucket row is private with the limits below;
-- the policy exists once; as a receivables.view holder the SELECT policy
-- passes for stamp.png and for no other name; anon has no policy on it.
-- ===========================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'company-private',
  'company-private',
  false,
  2097152,
  ARRAY['image/png']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS select_company_stamp_object ON storage.objects;
CREATE POLICY select_company_stamp_object ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'company-private'
  AND name = 'stamp.png'
  AND (SELECT public.has_permission('receivables.view'))
);
