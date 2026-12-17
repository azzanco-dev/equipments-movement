-- 0255: a contract file of the installments goes up to 50 MB
--
-- Owner 2026-12-17 («في صفحة الاقساط في العقود نبغى نفتح حد ال5 ميقا»,
-- «ملفات العقد», «50 ميقا»): 0209 capped a contract file at 5 MB in three
-- places (the bucket installment-contract-files, the column check
-- installment_contract_files_size_check and add_installment_contract_file).
-- All three become 50 MB (52428800 bytes). Nothing else changes: the type is
-- still a PDF or a JPEG / PNG / WEBP image, the path is still
-- <contract id>/<file>, a cancelled contract still takes no file. The payment
-- receipts (0206, bucket installment-receipts) keep their 5 MB.
--
-- Rollout: apply before the screen that accepts 50 MB is deployed. The old
-- screen keeps refusing a file over 5 MB by itself.

-- ===========================================================================
-- A. The bucket
-- ===========================================================================
UPDATE storage.buckets
SET file_size_limit = 52428800
WHERE id = 'installment-contract-files';

-- ===========================================================================
-- B. The column check
-- ===========================================================================
ALTER TABLE public.installment_contract_files
  DROP CONSTRAINT installment_contract_files_size_check;
ALTER TABLE public.installment_contract_files
  ADD CONSTRAINT installment_contract_files_size_check
  CHECK (size_bytes BETWEEN 1 AND 52428800);

-- ===========================================================================
-- C. add_installment_contract_file: the 0209 body with 50 MB
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.add_installment_contract_file(
  p_contract_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes integer,
  p_kind text,
  p_title text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.installment_contracts%ROWTYPE;
  v_name text := btrim(COALESCE(p_file_name, ''));
  v_title text := NULLIF(btrim(COALESCE(p_title, '')), '');
  v_id uuid;
BEGIN
  PERFORM public.assert_installments_manage();

  SELECT * INTO c FROM public.installment_contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_contract' USING ERRCODE = '22023';
  END IF;
  IF c.status = 'cancelled' THEN
    RAISE EXCEPTION 'contract_not_active' USING ERRCODE = '55000';
  END IF;

  IF p_storage_path IS NULL
     OR cardinality(string_to_array(p_storage_path, '/')) <> 2
     OR split_part(p_storage_path, '/', 1) <> c.id::text
     OR split_part(p_storage_path, '/', 2) = ''
     OR char_length(v_name) NOT BETWEEN 1 AND 255
     OR char_length(v_title) > 100
     OR p_kind IS NULL OR p_kind NOT IN ('contract', 'annex', 'schedule', 'other')
     OR p_mime_type IS NULL
     OR p_mime_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
     OR p_size_bytes IS NULL OR p_size_bytes NOT BETWEEN 1 AND 52428800
     OR EXISTS (
       SELECT 1 FROM public.installment_contract_files f WHERE f.storage_path = p_storage_path
     ) THEN
    RAISE EXCEPTION 'invalid_contract_file' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'installment-contract-files' AND o.name = p_storage_path
  ) THEN
    RAISE EXCEPTION 'contract_file_missing' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.installment_contract_files (
    contract_id, kind, title, storage_path, file_name, mime_type, size_bytes,
    uploaded_by, uploaded_by_name
  ) VALUES (
    c.id, p_kind, v_title, p_storage_path, v_name, p_mime_type, p_size_bytes,
    auth.uid(),
    (SELECT pn.full_name FROM public.profile_names pn WHERE pn.id = auth.uid())
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.add_installment_contract_file(uuid, text, text, text, integer, text, text) IS
  '0209, 0255 (50 MB): attaches a file already uploaded to installment-contract-files to a contract that is not cancelled. installments.manage.';

REVOKE ALL ON FUNCTION public.add_installment_contract_file(uuid, text, text, text, integer, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_installment_contract_file(uuid, text, text, text, integer, text, text)
  TO authenticated;

-- ===========================================================================
-- D. Self-check
-- ===========================================================================
DO $$
BEGIN
  IF (SELECT b.file_size_limit FROM storage.buckets b
      WHERE b.id = 'installment-contract-files') IS DISTINCT FROM 52428800 THEN
    RAISE EXCEPTION '0255: the bucket installment-contract-files is not 50 MB';
  END IF;
  IF position('52428800' IN (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
       WHERE c.conname = 'installment_contract_files_size_check')) = 0 THEN
    RAISE EXCEPTION '0255: installment_contract_files_size_check is not 50 MB';
  END IF;
  IF pg_get_functiondef(
       'public.add_installment_contract_file(uuid, text, text, text, integer, text, text)'::regprocedure)
       ~ '\m5242880\M'
     OR position('52428800' IN pg_get_functiondef(
       'public.add_installment_contract_file(uuid, text, text, text, integer, text, text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0255: add_installment_contract_file still carries the 5 MB limit';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
