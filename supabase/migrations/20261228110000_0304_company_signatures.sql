-- ===========================================================================
-- 0304: the signature of «مصادقة حساب», beside the stamp
-- ===========================================================================
-- Owner 2026-12-28. He first asked for two signatures, each bound to its
-- person's account, then settled it the same day: «خليه توقيع واحد بس»,
-- «توقيع عمر بلبحيث هو المدير المالي», «وخليه اي احد عنده صلاحية طباعة
-- المصادقة يطلع له التوقيع». So there is ONE signature, the finance
-- manager's, and whoever may print the letter may print it with that
-- signature, exactly as with the stamp. (The lead advised binding it to the
-- signer's own account; the owner chose this.)
--
-- The image lives beside the stamp in the PRIVATE bucket company-private
-- (0303), as signature.png: never a file of the site or of the repository.
--
-- What this adds
--   1. One storage policy: SELECT of the single object signature.png for a
--      caller who holds receivables.view (the key of «مصادقة حساب», 0297).
-- No INSERT / UPDATE / DELETE policy on purpose, as for the stamp: no screen
-- uploads, replaces or removes the signature; the file is put there from the
-- service side, on the owner's word.
-- No table, no function, no permission key, no data. The bucket's limits of
-- 0303 (PNG, 2 MB) cover it.
--
-- Rollout: the screen has ONE tick for both, «تضمين الختم والتوقيع» (off by
-- default), and reads the stamp and the signature together, both or neither.
-- So this is applied and the file uploaded BEFORE the site that carries that
-- tick is deployed: otherwise a ticked print answers «تعذر تحميل الختم
-- والتوقيع …» (before any request number is taken), where the stamp alone
-- printed until then.
--
-- Rehearsal (rolled back): the policy exists once; as a receivables.view
-- holder the SELECT passes for signature.png and stamp.png and for no other
-- name; an account without the key sees none; anon sees none.
-- ===========================================================================

DROP POLICY IF EXISTS select_company_signature_object ON storage.objects;
CREATE POLICY select_company_signature_object ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'company-private'
  AND name = 'signature.png'
  AND (SELECT public.has_permission('receivables.view'))
);
