-- ===========================================================================
-- 0265: a unit identified by its chassis number must carry one
-- ===========================================================================
-- Owner 2026-12-20: «طريقة التعريف خليها التعريف ... اذا استمارة تطلع اللوحة
-- الزامي ورقم الهيكل اختياري, واذا بطاقة جمركية فلازم الشاصي», then the same
-- day «بدال استمارة وبطاقة جمركية, خليها رقم لوحة, رقم الهيكل». The form's
-- «التعريف» stores numbering_status: 'numbered' = «رقم لوحة» (the plate is
-- required, 0075 already derives it from the plate), 'unnumbered' = «رقم
-- الهيكل» (the chassis number is required: THIS migration).
--
-- Rule: a complete unit (master_data_complete = true) with numbering_status
-- 'unnumbered' needs a non-blank chassis_number. Refused with the token
-- equipment_chassis_required (SQLSTATE 23514, DETAIL = the unit's code).
--
-- When it is checked (BEFORE INSERT OR UPDATE OF plate_number,
-- chassis_number, numbering_status, master_data_complete):
--   * every INSERT of a complete unit: the add page and the admin Excel
--     import (an Excel row with neither a plate nor a chassis is refused);
--   * an UPDATE only when the plate, the chassis, numbering_status or
--     master_data_complete really CHANGED. On 2026-12-20 production held 42
--     units with numbering 'unnumbered' and no chassis (20 with no plate
--     either, 38 of the 42 «مالك اخر» units): an update
--     that leaves those fields as they are (a status change, an Excel update
--     resending the same values) still passes. The form itself asks for the
--     chassis when such a unit is edited.
-- Not checked: the quick-create units of the movement form (0040 / 0109 set
-- master_data_complete = false) — the quick create keeps working unchanged.
--
-- The trigger's name sorts after trg_normalize_equipment_plate_parts (0074)
-- and trg_sync_complete_equipment_plate_status (0075), so it sees the plate
-- normalised and numbering_status derived from it (Postgres fires BEFORE
-- triggers of one table in name order).
--
-- Rollout: this is a NEW requirement the live form of 2026-12-20 does not
-- meet (it saves «بدون لوحة» without a chassis). Apply it only AFTER the new
-- form (chassis required for «رقم الهيكل») is deployed, as 0111 then 0115.

CREATE FUNCTION public.enforce_equipment_chassis_required()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.master_data_complete IS NOT TRUE
     OR NEW.numbering_status IS DISTINCT FROM 'unnumbered'
     OR NULLIF(btrim(NEW.chassis_number), '') IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.plate_number IS NOT DISTINCT FROM OLD.plate_number
     AND NEW.chassis_number IS NOT DISTINCT FROM OLD.chassis_number
     AND NEW.numbering_status IS NOT DISTINCT FROM OLD.numbering_status
     AND NEW.master_data_complete IS NOT DISTINCT FROM OLD.master_data_complete
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'equipment_chassis_required'
    USING ERRCODE = '23514', DETAIL = NEW.code;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_equipment_chassis_required()
  FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.enforce_equipment_chassis_required() IS
  '0265: BEFORE INSERT / UPDATE trigger of public.equipment. A complete unit '
  '(master_data_complete) identified by its chassis (numbering_status '
  '''unnumbered'', «رقم الهيكل») needs a chassis_number; checked on every '
  'insert and on an update that changes the plate, the chassis, '
  'numbering_status or master_data_complete. Token equipment_chassis_required '
  '(23514).';

CREATE TRIGGER trg_unnumbered_equipment_chassis_required
  BEFORE INSERT OR UPDATE OF plate_number, chassis_number, numbering_status,
    master_data_complete
  ON public.equipment
  FOR EACH ROW EXECUTE FUNCTION public.enforce_equipment_chassis_required();
