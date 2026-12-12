-- 0241: the file of a sales invoice has no size limit of ours
--
-- Owner 2026-12-12 («بالنسبة لرفع الفواتير, شيل قيد المساحة, خليه يرفع زي
-- مايبغى»): 0236 capped the file of a sales invoice at 5 MB in three places
-- (the bucket, the column check and set_sales_invoice_file). The cap goes
-- from all three. What stays: the file must not be empty, the type is still a
-- PDF or a JPEG / PNG / WEBP image, the path is still <invoice id>/<file>,
-- and the Storage service keeps its own project-wide ceiling (a bucket with
-- no limit of its own follows it).
--
-- Rollout: apply before the screen that stops checking the size is deployed.
-- The old screen keeps refusing a file over 5 MB by itself; the new screen
-- before this migration gets the Storage refusal and shows it.
--
-- Independent of 0239 (supplier invoices, not applied): its file rule is
-- changed in that file.

-- ===========================================================================
-- A. The column check: not empty, no ceiling
-- ===========================================================================
ALTER TABLE public.sales_invoices
  DROP CONSTRAINT sales_invoices_file_size_check;
ALTER TABLE public.sales_invoices
  ADD CONSTRAINT sales_invoices_file_size_check
  CHECK (file_size IS NULL OR file_size >= 1);

-- ===========================================================================
-- B. set_sales_invoice_file: the 0236 body without the 5 MB ceiling
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.set_sales_invoice_file(
  p_invoice_id uuid,
  p_path text,
  p_name text DEFAULT NULL,
  p_size integer DEFAULT NULL,
  p_type text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.sales_invoices%ROWTYPE;
  v_parts text[];
  v_name text := NULLIF(btrim(p_name), '');
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_old FROM public.sales_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sales_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_path IS NULL THEN
    UPDATE public.sales_invoices
    SET file_path = NULL, file_name = NULL, file_size = NULL, file_type = NULL
    WHERE id = p_invoice_id;
    RETURN v_old.file_path;
  END IF;

  v_parts := string_to_array(p_path, '/');
  IF cardinality(v_parts) <> 2
     OR v_parts[1] <> p_invoice_id::text
     OR v_parts[2] = ''
     OR v_name IS NULL OR char_length(v_name) > 200
     OR p_size IS NULL OR p_size < 1
     OR p_type IS NULL OR p_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') THEN
    RAISE EXCEPTION 'invalid_file'
      USING ERRCODE = '22023',
            HINT = 'A file <invoice id>/<name>: PDF, JPEG, PNG or WEBP, not empty.';
  END IF;

  UPDATE public.sales_invoices
  SET file_path = p_path, file_name = v_name, file_size = p_size, file_type = p_type
  WHERE id = p_invoice_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) IS
  '0236, 0241: stores (or with p_path NULL clears) the file of a sales invoice after its upload to the bucket sales-invoices at <invoice id>/<file> (invalid_file: the path shape, a name of 1 to 200, at least 1 byte with no ceiling since 0241, PDF / JPEG / PNG / WEBP). sales_invoice_not_found. Needs sales.manage. Returns the previous path when it changed (the screen removes that object), else NULL.';

REVOKE ALL ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_sales_invoice_file(uuid, text, text, integer, text) TO authenticated;

-- ===========================================================================
-- C. The bucket: no limit of its own (the Storage ceiling of the project)
-- ===========================================================================
UPDATE storage.buckets
SET file_size_limit = NULL
WHERE id = 'sales-invoices';

-- ===========================================================================
-- D. Guard: the three caps are gone and nothing else moved
-- ===========================================================================
DO $$
BEGIN
  IF (SELECT b.file_size_limit FROM storage.buckets b WHERE b.id = 'sales-invoices') IS NOT NULL
     OR NOT (SELECT b.public IS FALSE AND cardinality(b.allowed_mime_types) = 4
             FROM storage.buckets b WHERE b.id = 'sales-invoices') THEN
    RAISE EXCEPTION '0241: the bucket sales-invoices is not as expected';
  END IF;
  IF position('5242880' IN pg_get_functiondef('public.set_sales_invoice_file(uuid, text, text, integer, text)'::regprocedure)) > 0
     OR position('5242880' IN (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
                               WHERE c.conrelid = 'public.sales_invoices'::regclass
                                 AND c.conname = 'sales_invoices_file_size_check')) > 0 THEN
    RAISE EXCEPTION '0241: a 5 MB ceiling is still in place';
  END IF;
END;
$$;
