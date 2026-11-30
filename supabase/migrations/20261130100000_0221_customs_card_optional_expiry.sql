-- 0221: the customs card («البطاقة الجمركية») has no expiry date.
--
-- Owner 2026-11-30: «البطاقة الجمركية مالها تاريخ انتهاء, فخليه اختياري».
-- The document type «الاستمارة او البطاقة الجمركية» (key registration) keeps
-- its rule «expiry required» for the istimara; a file of the kind
-- customs_card may now be stored without an expiry (an empty expiry never
-- expires: its state is valid, as for every document without one).
--
-- What changes
--   enforce_equipment_document_row(): 0217's body verbatim, except that the
--   required-expiry check skips a registration of the kind customs_card.
--   No table, column, policy, view or grant changes; the trigger itself is
--   kept (CREATE OR REPLACE of its function).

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
  '0216 / 0217 / 0221: BEFORE INSERT OR UPDATE on equipment_documents: never for a unit of «مالك اخر»; the unit, the type and the file never change (only the dates, the kind and the title); the registration carries its kind (istimara / customs_card); the expiry follows the type (required / optional / none), except that a customs card never needs one (0221); uploaded_by is the caller; a NEW file lies directly in <equipment code>/ (0217; checked on insert only, so a file keeps the folder of the code it was uploaded under).';

REVOKE ALL ON FUNCTION public.enforce_equipment_document_row() FROM PUBLIC, anon, authenticated;
