-- 0217: the storage folder of an equipment document is the unit's CODE.
--
-- Owner 2026-11-29: «الملفات الي تنرفع في الستورج ابغا المجلد حقها يكون باسم
-- رقم المعدة», and on a code change «اعتمد الاقتراح الاول»: the files
-- uploaded before keep their folder of the old code (their row still points
-- at it and they open as before), and the files uploaded after go to the
-- folder of the new code. Nothing is moved.
--
-- 0216 put every object at <equipment id>/<uuid>.<ext>. From this migration a
-- new object lies at <equipment code>/<uuid>.<ext>, the code exactly as
-- stored in equipment.code. Checked read-only before writing it (2026-11-29):
-- no row of equipment_documents exists yet, so nothing has to be moved; all
-- 841 codes are made of [A-Za-z0-9_-] only (a safe storage key), equipment.code
-- is unique, and a previous code of one unit is never given to another (0114),
-- so a folder never belongs to two units.
--
-- What changes
--   1. enforce_equipment_document_row(): 0216's body verbatim, except that it
--      reads the unit's code with its owner and checks the path ON INSERT
--      ONLY, against <code>/ (0216 checked <equipment id>/ on insert and on
--      every update; an update of the dates of a file uploaded before a code
--      change would otherwise be refused).
--   2. can_upload_equipment_document_object(): the first segment of the
--      object name must be the code of an existing unit that is not of
--      «مالك اخر» (was: its id). The read and delete rules of 0216 are
--      unchanged (they look at the rows, not at the folder).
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
    IF v_type.expiry = 'required' AND NEW.expires_on IS NULL THEN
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
  '0216 / 0217: BEFORE INSERT OR UPDATE on equipment_documents: never for a unit of «مالك اخر»; the unit, the type and the file never change (only the dates, the kind and the title); the registration carries its kind (istimara / customs_card); the expiry follows the type (required / optional / none); uploaded_by is the caller; a NEW file lies directly in <equipment code>/ (0217; checked on insert only, so a file keeps the folder of the code it was uploaded under).';

REVOKE ALL ON FUNCTION public.enforce_equipment_document_row() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.can_upload_equipment_document_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 2
     OR v_parts[1] = '' OR v_parts[2] = '' THEN
    RETURN false;
  END IF;
  IF NOT public.has_permission('equipment.documents.manage') THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.code = v_parts[1] AND e.ownership_status <> 'external_supplier'
  );
END;
$$;

COMMENT ON FUNCTION public.can_upload_equipment_document_object(text) IS
  '0216 / 0217: the storage INSERT rule of bucket equipment-documents: <the code of an existing unit, not «مالك اخر»>/<file> and the caller holds equipment.documents.manage.';

REVOKE ALL ON FUNCTION public.can_upload_equipment_document_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_equipment_document_object(text) TO authenticated;
