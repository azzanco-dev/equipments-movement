-- ===========================================================================
-- 0264: two optional fields of a unit — «الرقم التسلسلي» and «رقم التسجيل - ساسو»
-- ===========================================================================
-- Owner 2026-12-20: «اضافة حقول اختيارية في المعدة, (الرقم التسلسلي, رقم
-- التسجيل - ساسو ...)». Two nullable text columns on public.equipment:
--
--   serial_number             the unit's serial number
--   saso_registration_number  its SASO registration number
--
-- Both optional, trimmed by the form and the Excel import (a blank is sent as
-- NULL); a stored value is 1 to 60 characters without leading or trailing
-- spaces (the checks below). No uniqueness, no search, no index: they are
-- facts of the unit page, nothing filters or sorts by them.
--
-- RLS is unchanged: the equipment policies cover every column (no column
-- grants exist on public.equipment). The audit trigger (0168 / 0214) compares
-- to_jsonb(OLD) and to_jsonb(NEW), so a change of either column is recorded in
-- equipment_audit_logs with no change to it. updated_at follows through the
-- table's existing BEFORE UPDATE trigger.
--
-- B. update_equipment_from_excel («تحديث المعدات من Excel») is re-created
--    from its 0163 body VERBATIM plus the two columns: a row that carries the
--    key writes it (blank = NULL), a row WITHOUT the key keeps the stored
--    value, so a workbook exported before 0264 (and the live page, which
--    sends neither key) changes nothing in them. Three error codes are added
--    to its per-row answer: serial_number_too_long,
--    saso_registration_number_too_long and equipment_chassis_required (the
--    token of 0265; unused until 0265 is applied). Gate, SECURITY DEFINER,
--    search_path and grants are unchanged. The Excel IMPORT inserts into the
--    table directly and needs no change here.
--
-- Rollout: additive only; the live screens keep working before and after.
-- Apply it BEFORE deploying the form and the Excel pages that send the two
-- columns.

ALTER TABLE public.equipment
  ADD COLUMN serial_number text,
  ADD COLUMN saso_registration_number text;

ALTER TABLE public.equipment
  ADD CONSTRAINT equipment_serial_number_check
    CHECK (
      serial_number IS NULL
      OR (serial_number = btrim(serial_number)
          AND char_length(serial_number) BETWEEN 1 AND 60)
    ),
  ADD CONSTRAINT equipment_saso_registration_number_check
    CHECK (
      saso_registration_number IS NULL
      OR (saso_registration_number = btrim(saso_registration_number)
          AND char_length(saso_registration_number) BETWEEN 1 AND 60)
    );

COMMENT ON COLUMN public.equipment.serial_number IS
  '0264: «الرقم التسلسلي», optional, 1 to 60 characters, trimmed.';
COMMENT ON COLUMN public.equipment.saso_registration_number IS
  '0264: «رقم التسجيل - ساسو», optional, 1 to 60 characters, trimmed.';

-- ===========================================================================
-- B. update_equipment_from_excel: 0163 verbatim plus the two columns
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.update_equipment_from_excel(p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row jsonb;
  v_equipment public.equipment;
  v_results jsonb := '[]'::jsonb;
  v_id uuid;
  v_version timestamptz;
  v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('equipment.import') THEN
    RAISE EXCEPTION 'admin_required';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 500 THEN
    RAISE EXCEPTION 'invalid_update_rows';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    BEGIN
      v_id := (v_row->>'record_id')::uuid;
      v_version := (v_row->>'record_version')::timestamptz;
      SELECT * INTO v_equipment FROM public.equipment WHERE id = v_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'record_not_found'; END IF;
      IF v_equipment.updated_at IS DISTINCT FROM v_version THEN
        RAISE EXCEPTION 'record_changed';
      END IF;
      IF NULLIF(btrim(v_row->>'code'), '') IS NULL OR NULLIF(btrim(v_row->>'type'), '') IS NULL THEN
        RAISE EXCEPTION 'required_value_missing';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.equipment_types et WHERE et.name = btrim(v_row->>'type')) THEN
        RAISE EXCEPTION 'equipment_type_not_found';
      END IF;

      -- 0134 (C-11): a changed code needs equipment.change_code; the row gets
      -- its own status and the other rows of the batch still go through.
      IF upper(btrim(v_equipment.code)) IS DISTINCT FROM upper(btrim(v_row->>'code'))
         AND NOT public.has_permission('equipment.change_code') THEN
        RAISE EXCEPTION 'equipment_code_change_not_allowed';
      END IF;

      -- Absent or blank keeps the current status; anything else must be one of
      -- the known values (0125: active or sold; 0163: rental_ended).
      v_status := COALESCE(
        NULLIF(btrim(v_row->>'status'), ''),
        v_equipment.status
      );
      IF v_status NOT IN ('active', 'sold', 'rental_ended') THEN
        RAISE EXCEPTION 'invalid_equipment_status';
      END IF;

      UPDATE public.equipment SET
        code = btrim(v_row->>'code'),
        type = btrim(v_row->>'type'),
        plate_number = NULLIF(btrim(v_row->>'plate_number'), ''),
        ownership_status = (v_row->>'ownership_status')::text,
        status = v_status,
        project_id = NULLIF(v_row->>'project_id', '')::uuid,
        lessor_id = CASE WHEN v_row->>'ownership_status' = 'external_supplier'
          THEN NULLIF(v_row->>'lessor_id', '')::uuid ELSE NULL END,
        brand = NULLIF(btrim(v_row->>'brand'), ''),
        model = NULLIF(btrim(v_row->>'model'), ''),
        manufacture_year = NULLIF(v_row->>'manufacture_year', '')::integer,
        chassis_number = NULLIF(btrim(v_row->>'chassis_number'), ''),
        -- 0264: an absent key keeps the stored value (a workbook exported
        -- before 0264, or the live page before its deploy, sends none).
        serial_number = CASE WHEN v_row ? 'serial_number'
          THEN NULLIF(btrim(v_row->>'serial_number'), '')
          ELSE v_equipment.serial_number END,
        saso_registration_number = CASE WHEN v_row ? 'saso_registration_number'
          THEN NULLIF(btrim(v_row->>'saso_registration_number'), '')
          ELSE v_equipment.saso_registration_number END,
        registration_type = NULLIF(v_row->>'registration_type', '')::text,
        last_maintenance_date = NULLIF(v_row->>'last_maintenance_date', '')::date,
        registration_expiry = NULLIF(v_row->>'registration_expiry', '')::date,
        insurance_expiry = NULLIF(v_row->>'insurance_expiry', '')::date,
        master_data_complete = true
      WHERE id = v_id;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'record_id', v_id, 'status', 'updated'
      ));
    EXCEPTION WHEN OTHERS THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'record_id', v_row->>'record_id', 'status', 'error',
        'error_code', CASE
          WHEN SQLERRM LIKE '%record_not_found%' THEN 'record_not_found'
          WHEN SQLERRM LIKE '%record_changed%' THEN 'record_changed'
          WHEN SQLERRM LIKE '%required_value_missing%' THEN 'required_value_missing'
          WHEN SQLERRM LIKE '%equipment_type_not_found%' THEN 'equipment_type_not_found'
          WHEN SQLERRM LIKE '%equipment_code_change_not_allowed%' THEN 'equipment_code_change_not_allowed'
          WHEN SQLERRM LIKE '%invalid_equipment_status%' THEN 'invalid_equipment_status'
          WHEN SQLERRM LIKE '%invalid_plate_number%' THEN 'invalid_plate_number'
          -- 0163
          WHEN SQLERRM LIKE '%equipment_rental_ended_external_check%' THEN 'rental_ended_external_only'
          WHEN SQLERRM LIKE '%equipment_inside_cannot_end%' THEN 'equipment_inside_cannot_end'
          -- 0264 / 0265
          WHEN SQLERRM LIKE '%equipment_serial_number_check%' THEN 'serial_number_too_long'
          WHEN SQLERRM LIKE '%equipment_saso_registration_number_check%' THEN 'saso_registration_number_too_long'
          WHEN SQLERRM LIKE '%equipment_chassis_required%' THEN 'equipment_chassis_required'
          ELSE 'update_failed' END
      ));
    END;
  END LOOP;
  RETURN v_results;
END;
$$;

REVOKE ALL ON FUNCTION public.update_equipment_from_excel(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_equipment_from_excel(jsonb) TO authenticated;

COMMENT ON FUNCTION public.update_equipment_from_excel(jsonb) IS
  '0264: 0163 verbatim plus serial_number and saso_registration_number (an '
  'absent key keeps the stored value) and the error codes '
  'serial_number_too_long, saso_registration_number_too_long, '
  'equipment_chassis_required (0265). Gate: equipment.import.';

NOTIFY pgrst, 'reload schema';
