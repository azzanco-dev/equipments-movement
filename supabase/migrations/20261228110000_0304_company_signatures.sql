-- ===========================================================================
-- 0304: a person's signature on «مصادقة حساب», readable by its owner only
-- ===========================================================================
-- Owner 2026-12-28, «بالنسبة للتواقيع اضف التوقيعين … وخليه مربوط بحسابهم,
-- بحيث لو اصدر عاشور وحدد مع الختم والتوقيع يظهر ختم الشركة وتوقيع عاشور»:
-- two people sign the letter, each with his own signature, and a signature
-- prints only when its owner issues the letter from his own account.
--
-- The image lives beside the stamp in the PRIVATE bucket company-private
-- (0303), at signatures/<the profile's id>.png. The rule is in the database,
-- not in the screen: the ONE new storage policy lets an account read the
-- object named after its OWN id, and no other; so nobody, the admin
-- included, can print a letter with another person's signature.
--
-- What this adds
--   1. One storage policy: SELECT of signatures/<auth.uid()>.png in bucket
--      company-private for a caller who holds receivables.view.
-- No INSERT / UPDATE / DELETE policy on purpose, as for the stamp: no screen
-- uploads, replaces or removes a signature; a file is put there from the
-- service side, on the owner's word, for the account he names.
-- No table, no function, no permission key, no data. The bucket's limits of
-- 0303 (PNG, 2 MB) cover the signatures.
--
-- Rollout: the screen offers «مع توقيعي» only to an account whose own file
-- it can see, so before this is applied (or for an account without a file)
-- the option does not show and nothing else changes.
--
-- Rehearsal (rolled back): the policy exists once; with two objects in the
-- bucket named after two accounts, each account sees its own and not the
-- other's; an account without receivables.view sees none; anon sees none;
-- the stamp's policy (0303) still answers as before.
-- ===========================================================================

DROP POLICY IF EXISTS select_own_signature_object ON storage.objects;
CREATE POLICY select_own_signature_object ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'company-private'
  AND name = 'signatures/' || (SELECT auth.uid())::text || '.png'
  AND (SELECT public.has_permission('receivables.view'))
);
