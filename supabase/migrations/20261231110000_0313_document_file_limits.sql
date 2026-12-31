-- 0313: the size limit of the document files
--
-- Owner 2026-12-31: «مستندات المعدات, نبغى نحط لها حد كبير بس مو كلها, خليها
-- كلها 20 ميقا, ماعدا كتاب المواصفات هذا بدون حد» and «مستندات العملاء
-- والموردين والسائقين وملف الحوالة زيدها الى 20 ميقا».
--
-- What changes (20 MB = 20971520 bytes)
--   party-documents       5 MB -> 20 MB: the bucket, party_documents_size_bytes_check
--                         (0183). That check was NOT VALID for the rows of
--                         0182's 10 MB; under 20 MB every row passes, so it
--                         is a plain validated check again.
--   driver-documents      10 MB -> 20 MB: the bucket, driver_documents_size_bytes_check
--                         (0309).
--   installment-receipts  5 MB -> 20 MB: the bucket,
--                         installment_payment_receipts_size_bytes_check and
--                         set_installment_payment_receipt (0206's body).
--   equipment-documents   5 MB -> by the document type. A bucket has one
--                         limit for all its files, so the bucket's own is
--                         removed and the row decides:
--                         equipment_document_types.max_file_bytes (20 MB by
--                         default, for the types of today and new ones; NULL
--                         = no limit, «كتاب المواصفات» only), checked by
--                         enforce_equipment_document_row() when a file is
--                         added (token equipment_document_file_too_large). A
--                         named document («مستندات اخرى») takes 20 MB. The
--                         column check keeps only size_bytes >= 1.
--
-- WITHOUT A BUCKET LIMIT the only ceiling of «كتاب المواصفات» is the global
-- upload limit of the Supabase project (Dashboard, Storage, Settings); no
-- migration can read or change it.
--
-- «كتاب المواصفات» was added from Settings, so it has no key: it is found
-- here ONCE by its name. From then on the column decides, and renaming the
-- type changes nothing. A database without that type (a fresh one) gets a
-- warning, not a failure.
--
-- No policy, grant, permission key or stored file changes. No stored row
-- moves its updated_at: the one UPDATE runs with that trigger off.
--
-- Rollout: apply BEFORE the screens that read max_file_bytes are deployed.
-- The screens of before keep refusing at their old numbers by themselves.
--
-- WHAT THE LEAD PROVES in the rolled-back rehearsal, as the admin:
--   1. a 21 MB row (size_bytes 22020096) of a normal type, and one with a
--      title and no type: equipment_document_file_too_large; the same row of
--      exactly 20971520: saved;
--   2. the 21 MB row for «كتاب المواصفات»: saved;
--   3. the dates of a stored file still edit; equipment_documents and
--      equipment_document_types keep every updated_at of before;
--   4. save_equipment_document_type: a new type gets 20971520, and editing
--      «كتاب المواصفات» keeps its NULL.

-- ===========================================================================
-- 1. Suppliers, clients, drivers and the transfer file: 20 MB
-- ===========================================================================
UPDATE storage.buckets
SET file_size_limit = 20971520
WHERE id IN ('party-documents', 'driver-documents', 'installment-receipts');

ALTER TABLE public.party_documents
  DROP CONSTRAINT IF EXISTS party_documents_size_bytes_check;
ALTER TABLE public.party_documents
  ADD CONSTRAINT party_documents_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND 20971520);
COMMENT ON CONSTRAINT party_documents_size_bytes_check ON public.party_documents IS
  '0313: a document is at most 20 MB (owner 2026-12-31; 5 MB since 0183).';

ALTER TABLE public.driver_documents
  DROP CONSTRAINT IF EXISTS driver_documents_size_bytes_check;
ALTER TABLE public.driver_documents
  ADD CONSTRAINT driver_documents_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND 20971520);

ALTER TABLE public.installment_payment_receipts
  DROP CONSTRAINT IF EXISTS installment_payment_receipts_size_bytes_check;
ALTER TABLE public.installment_payment_receipts
  ADD CONSTRAINT installment_payment_receipts_size_bytes_check
  CHECK (size_bytes BETWEEN 1 AND 20971520);

-- 0206's body with 20 MB.
CREATE OR REPLACE FUNCTION public.set_installment_payment_receipt(
  p_payment_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes integer
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_payment public.installment_payments%ROWTYPE;
  v_name text := btrim(COALESCE(p_file_name, ''));
  v_old text;
BEGIN
  PERFORM public.assert_installments_manage();

  IF p_payment_id IS NULL THEN
    RAISE EXCEPTION 'invalid_payment' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_payment
  FROM public.installment_payments
  WHERE id = p_payment_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_payment' USING ERRCODE = '22023';
  END IF;
  IF v_payment.status <> 'posted' THEN
    RAISE EXCEPTION 'payment_already_voided' USING ERRCODE = '55000';
  END IF;

  IF p_storage_path IS NULL
     OR cardinality(string_to_array(p_storage_path, '/')) <> 3
     OR split_part(p_storage_path, '/', 1) <> v_payment.contract_id::text
     OR split_part(p_storage_path, '/', 2) <> v_payment.id::text
     OR split_part(p_storage_path, '/', 3) = ''
     OR char_length(v_name) NOT BETWEEN 1 AND 255
     OR p_mime_type IS NULL
     OR p_mime_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
     OR p_size_bytes IS NULL
     OR p_size_bytes NOT BETWEEN 1 AND 20971520 THEN
    RAISE EXCEPTION 'invalid_receipt' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'installment-receipts' AND o.name = p_storage_path
  ) THEN
    RAISE EXCEPTION 'receipt_file_missing' USING ERRCODE = '55000';
  END IF;

  SELECT storage_path INTO v_old
  FROM public.installment_payment_receipts
  WHERE payment_id = p_payment_id;

  IF v_old = p_storage_path THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.installment_payment_receipts (
    payment_id, storage_path, file_name, mime_type, size_bytes, uploaded_by
  )
  VALUES (p_payment_id, p_storage_path, v_name, p_mime_type, p_size_bytes, auth.uid())
  ON CONFLICT (payment_id) DO UPDATE
  SET storage_path = EXCLUDED.storage_path,
      file_name = EXCLUDED.file_name,
      mime_type = EXCLUDED.mime_type,
      size_bytes = EXCLUDED.size_bytes,
      uploaded_by = EXCLUDED.uploaded_by;

  RETURN v_old;
END;
$$;

COMMENT ON FUNCTION public.set_installment_payment_receipt(uuid, text, text, text, integer) IS
  '0206, 0313 (20 MB): attaches (or replaces) the transfer receipt of a POSTED payment; the file must already be stored at <contract>/<payment>/<file> in bucket installment-receipts. installments.manage. Returns the replaced path (NULL when none) for the client to remove.';

REVOKE ALL ON FUNCTION public.set_installment_payment_receipt(uuid, text, text, text, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_installment_payment_receipt(uuid, text, text, text, integer)
  TO authenticated;

-- ===========================================================================
-- 2. Equipment documents: the limit of each type
-- ===========================================================================
ALTER TABLE public.equipment_document_types
  ADD COLUMN IF NOT EXISTS max_file_bytes bigint DEFAULT 20971520;
ALTER TABLE public.equipment_document_types
  DROP CONSTRAINT IF EXISTS equipment_document_types_max_file_bytes_check;
ALTER TABLE public.equipment_document_types
  ADD CONSTRAINT equipment_document_types_max_file_bytes_check
  CHECK (max_file_bytes IS NULL OR max_file_bytes >= 1);
COMMENT ON COLUMN public.equipment_document_types.max_file_bytes IS
  '0313: the largest file of this type in bytes (20 MB by default); NULL = no limit of ours, only the global upload limit of the Supabase project. Checked by enforce_equipment_document_row() on a new file.';

ALTER TABLE public.equipment_document_types DISABLE TRIGGER set_equipment_document_types_updated_at;
UPDATE public.equipment_document_types
SET max_file_bytes = NULL
WHERE btrim(name) = 'كتاب المواصفات';
ALTER TABLE public.equipment_document_types ENABLE TRIGGER set_equipment_document_types_updated_at;

-- 0221's body plus the size of a new file.
CREATE OR REPLACE FUNCTION public.enforce_equipment_document_row()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner text;
  v_code text;
  v_type public.equipment_document_types%ROWTYPE;
  v_folder text;
  v_max_bytes bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
       OR NEW.document_type_id IS DISTINCT FROM OLD.document_type_id
       OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes THEN
      RAISE EXCEPTION 'equipment_document_identity_locked'
        USING ERRCODE = '22023';
    END IF;
    NEW.uploaded_by := OLD.uploaded_by;
    NEW.created_at := OLD.created_at;
  ELSE
    SELECT e.ownership_status, e.code INTO v_owner, v_code
    FROM public.equipment e
    WHERE e.id = NEW.equipment_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
    END IF;
    IF v_owner = 'external_supplier' THEN
      RAISE EXCEPTION 'equipment_document_supplier_unit' USING ERRCODE = '22023';
    END IF;
    NEW.uploaded_by := auth.uid();
    -- clock_timestamp(), not now(): two uploads in one transaction keep
    -- their order, and the newest is the current one.
    NEW.created_at := clock_timestamp();
  END IF;

  NEW.title := nullif(btrim(NEW.title), '');

  IF NEW.document_type_id IS NOT NULL THEN
    SELECT * INTO v_type
    FROM public.equipment_document_types
    WHERE id = NEW.document_type_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_document_type' USING ERRCODE = '22023';
    END IF;
    -- The registration carries its kind; no other type has one.
    IF v_type.key = 'registration' THEN
      IF NEW.variant IS NULL THEN
        RAISE EXCEPTION 'equipment_document_variant_required' USING ERRCODE = '22023';
      END IF;
    ELSIF NEW.variant IS NOT NULL THEN
      RAISE EXCEPTION 'equipment_document_variant_not_allowed' USING ERRCODE = '22023';
    END IF;
    -- 0221: a customs card has no expiry date.
    IF v_type.expiry = 'required' AND NEW.expires_on IS NULL
       AND NOT (v_type.key = 'registration' AND NEW.variant = 'customs_card') THEN
      RAISE EXCEPTION 'equipment_document_expiry_required' USING ERRCODE = '22023';
    END IF;
    IF v_type.expiry = 'none' AND NEW.expires_on IS NOT NULL THEN
      RAISE EXCEPTION 'equipment_document_expiry_not_allowed' USING ERRCODE = '22023';
    END IF;
  ELSIF NEW.variant IS NOT NULL THEN
    RAISE EXCEPTION 'equipment_document_variant_not_allowed' USING ERRCODE = '22023';
  END IF;

  -- 0313: the size of a NEW file follows its type (NULL = no limit); a named
  -- document («مستندات اخرى») has no type and takes 20 MB. On INSERT only:
  -- the size never changes, and a stored file keeps its row and its dates.
  IF TG_OP = 'INSERT' THEN
    IF NEW.document_type_id IS NULL THEN
      v_max_bytes := 20971520;
    ELSE
      v_max_bytes := v_type.max_file_bytes;
    END IF;
    IF v_max_bytes IS NOT NULL AND NEW.size_bytes > v_max_bytes THEN
      RAISE EXCEPTION 'equipment_document_file_too_large' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 0217: a NEW file lies directly in the folder of the unit's CURRENT code
  -- (<code>/<file>). Checked on INSERT only: the path never changes, and a
  -- file uploaded before a code change keeps its folder of the old code.
  IF TG_OP = 'INSERT' THEN
    v_folder := v_code || '/';
    IF NEW.storage_path IS NULL
       OR left(NEW.storage_path, char_length(v_folder)) <> v_folder
       OR position('/' IN substr(NEW.storage_path, char_length(v_folder) + 1)) > 0
       OR char_length(NEW.storage_path) = char_length(v_folder) THEN
      RAISE EXCEPTION 'equipment_document_path_invalid' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_equipment_document_row() IS
  '0216 / 0217 / 0221 / 0313: BEFORE INSERT OR UPDATE on equipment_documents: never for a unit of «مالك اخر»; the unit, the type and the file never change (only the dates, the kind and the title); the registration carries its kind (istimara / customs_card); the expiry follows the type (required / optional / none), except that a customs card never needs one (0221); uploaded_by is the caller; a NEW file lies directly in <equipment code>/ (0217; checked on insert only, so a file keeps the folder of the code it was uploaded under); a NEW file is at most max_file_bytes of its type, no limit when that is NULL, 20 MB for a named document (0313).';

REVOKE ALL ON FUNCTION public.enforce_equipment_document_row() FROM PUBLIC, anon, authenticated;

-- The type decides the size, so the row check and the bucket let it through.
ALTER TABLE public.equipment_documents
  DROP CONSTRAINT IF EXISTS equipment_documents_size_bytes_check;
ALTER TABLE public.equipment_documents
  ADD CONSTRAINT equipment_documents_size_bytes_check
  CHECK (size_bytes >= 1);
COMMENT ON CONSTRAINT equipment_documents_size_bytes_check ON public.equipment_documents IS
  '0313: the largest size is that of the document type (equipment_document_types.max_file_bytes), checked by enforce_equipment_document_row().';

UPDATE storage.buckets
SET file_size_limit = NULL
WHERE id = 'equipment-documents';

-- 0216's view with the new column at its end (its grants stay).
CREATE OR REPLACE VIEW public.equipment_document_type_list
WITH (security_invoker = true) AS
SELECT
  dt.id,
  dt.key,
  dt.name,
  dt.requirement,
  dt.condition,
  dt.expiry,
  dt.position,
  dt.created_at,
  dt.updated_at,
  coalesce(cats.category_ids, '{}') AS category_ids,
  coalesce(cats.category_names, '{}') AS category_names,
  (SELECT count(*)::integer FROM public.equipment_documents d WHERE d.document_type_id = dt.id) AS file_count,
  (
    SELECT count(*)::integer
    FROM public.equipment_document_requirements r
    JOIN public.equipment e ON e.id = r.equipment_id
    WHERE r.document_type_id = dt.id
      AND r.state = 'missing'
      AND e.is_active
      AND e.status = 'active'
  ) AS missing_count,
  dt.max_file_bytes
FROM public.equipment_document_types dt
LEFT JOIN LATERAL (
  SELECT
    array_agg(c.id ORDER BY c.position) AS category_ids,
    array_agg(c.name_ar ORDER BY c.position) AS category_names
  FROM public.equipment_document_type_categories x
  JOIN public.equipment_categories c ON c.id = x.category_id
  WHERE x.document_type_id = dt.id
) cats ON true;

-- ===========================================================================
-- 3. Guard
-- ===========================================================================
DO $$
DECLARE
  v_unlimited integer;
BEGIN
  IF (SELECT count(*) FROM storage.buckets
      WHERE id IN ('party-documents', 'driver-documents', 'installment-receipts')
        AND file_size_limit = 20971520) <> 3 THEN
    RAISE EXCEPTION '0313: a bucket is not 20 MB';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets
                 WHERE id = 'equipment-documents' AND file_size_limit IS NULL) THEN
    RAISE EXCEPTION '0313: the bucket equipment-documents still has a limit';
  END IF;
  IF (SELECT count(*) FROM pg_constraint
      WHERE conname IN ('party_documents_size_bytes_check',
                        'driver_documents_size_bytes_check',
                        'installment_payment_receipts_size_bytes_check')
        AND convalidated
        AND pg_get_constraintdef(oid) LIKE '%20971520%') <> 3 THEN
    RAISE EXCEPTION '0313: a size check is not 20 MB';
  END IF;
  IF pg_get_functiondef(
       'public.set_installment_payment_receipt(uuid, text, text, text, integer)'::regprocedure)
       ~ '\m5242880\M' THEN
    RAISE EXCEPTION '0313: set_installment_payment_receipt still carries 5 MB';
  END IF;
  IF EXISTS (SELECT 1 FROM public.equipment_document_types
             WHERE key IS NOT NULL AND max_file_bytes IS NULL) THEN
    RAISE EXCEPTION '0313: a seeded document type has no limit';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger
             WHERE tgrelid = 'public.equipment_document_types'::regclass
               AND tgname = 'set_equipment_document_types_updated_at'
               AND tgenabled <> 'O') THEN
    RAISE EXCEPTION '0313: the updated_at trigger of the types is still off';
  END IF;
  SELECT count(*) INTO v_unlimited
  FROM public.equipment_document_types WHERE max_file_bytes IS NULL;
  IF v_unlimited = 0 THEN
    RAISE WARNING '0313: no document type is named «كتاب المواصفات», so every type has 20 MB';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
