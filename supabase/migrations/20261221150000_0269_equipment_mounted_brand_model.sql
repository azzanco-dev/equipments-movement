-- ===========================================================================
-- 0269: the manufacturer and model of the EQUIPMENT when they differ from
--       the VEHICLE that carries it — «الشركة المصنعة للمعدة», «طراز المعدة»
-- ===========================================================================
-- Owner 2026-12-21: «نبغى حقول اضافية في المواصفات, هل تتطابق ماركة المركبة
-- مع ماركة المعدة؟ اذا نعم مايصير شي, اذا لا يفتح حقلين اضافيين, ماركة
-- المعدة موديل المعدة او طراز المعدة», then «ابدا فيها بس لاتخليها الزامية».
--
-- Two nullable text columns on public.equipment:
--
--   mounted_brand  the manufacturer of the equipment mounted on the vehicle
--                  (a crane on a truck), one of public.equipment_brands
--   mounted_model  its model, free text
--
-- The names say what they hold: the existing brand / model stay the unit's
-- (the vehicle's, when the two differ) and the new pair is the equipment
-- MOUNTED on it. Both optional; the form's yes / no question is NOT stored:
-- it reads «لا» when either column has a value, else «نعم»; the form sends
-- NULL in both on «نعم».
--
-- mounted_brand follows the rule of equipment.brand (0218) exactly:
--   - the BEFORE trigger normalise_equipment_mounted writes the list's
--     spelling for any case or outer spaces, a blank is NULL;
--   - the foreign key equipment_mounted_brand_fkey references
--     equipment_brands(name) ON UPDATE CASCADE ON DELETE RESTRICT: an unknown
--     brand is refused, a renamed brand follows, a brand in use (by either
--     column) cannot be deleted;
--   - a partial index on the column, for that foreign key.
-- mounted_model: trimmed by the same trigger, a blank is NULL. equipment.model
-- has no length limit in the database or the form, so neither has this one.
--
-- RLS is unchanged (the equipment policies cover every column; no column
-- grants exist on public.equipment). The add / edit form writes the table
-- directly through PostgREST with the columns it sends, and reads the unit
-- with select('*'); the unit page reads select('*') too. No function or view
-- of the form's path lists equipment columns by hand: nothing else changes.
-- The audit trigger (0168 / 0214) compares to_jsonb(OLD) and to_jsonb(NEW),
-- so a change of either column is recorded with no change to it.
--
-- Purely additive: ADD COLUMN of a nullable column without a default writes
-- no row, so no updated_at moves; the trigger fires only on a later INSERT or
-- an UPDATE that names one of the two columns. The live screens keep working
-- before and after; apply it BEFORE deploying the form that sends them.
--
-- Rehearsal (in a transaction rolled back at the end):
--   1. Before: SELECT count(*), max(updated_at), md5(string_agg(id::text ||
--      updated_at::text, ',' ORDER BY id)) FROM public.equipment;
--   2. Apply this file.
--   3. After: the same query gives the same three values (no row moved), and
--      SELECT count(*) FROM public.equipment WHERE mounted_brand IS NOT NULL
--      OR mounted_model IS NOT NULL; gives 0.
--   4. A test update on one unit (pick a brand B of the list, e.g. the first
--      SELECT name FROM equipment_brands ORDER BY name LIMIT 1):
--        UPDATE equipment SET mounted_brand = '  ' || lower(B) || ' ',
--          mounted_model = '  XCMG QY50K ' WHERE id = <unit> RETURNING
--          mounted_brand, mounted_model, updated_at;
--      shows mounted_brand = B (the list's spelling), mounted_model =
--      'XCMG QY50K', updated_at = now(); equipment_audit_logs gains one row
--      for the unit with the two columns in its change.
--   5. UPDATE ... SET mounted_brand = 'NO SUCH BRAND' fails with 23503
--      (equipment_mounted_brand_fkey); SET mounted_model = '   ' stores NULL.
--   6. UPDATE equipment_brands SET name = B || ' X' WHERE name = B; the
--      unit's mounted_brand reads B || ' X'. DELETE FROM equipment_brands
--      WHERE name = B || ' X' fails with 23503.
--   7. ROLLBACK.

ALTER TABLE public.equipment
  ADD COLUMN IF NOT EXISTS mounted_brand text,
  ADD COLUMN IF NOT EXISTS mounted_model text;

COMMENT ON COLUMN public.equipment.mounted_brand IS
  '0269: «الشركة المصنعة للمعدة», the manufacturer of the equipment mounted on the vehicle when it differs from equipment.brand (then the vehicle''s); optional, one of public.equipment_brands like brand.';
COMMENT ON COLUMN public.equipment.mounted_model IS
  '0269: «طراز المعدة», the model of the equipment mounted on the vehicle when it differs from equipment.model; optional, trimmed, a blank is NULL.';

CREATE OR REPLACE FUNCTION public.normalise_equipment_mounted()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text;
BEGIN
  NEW.mounted_model := nullif(btrim(NEW.mounted_model), '');
  NEW.mounted_brand := nullif(btrim(NEW.mounted_brand), '');
  IF NEW.mounted_brand IS NOT NULL THEN
    SELECT b.name INTO v_name
    FROM public.equipment_brands AS b
    WHERE lower(btrim(b.name)) = lower(NEW.mounted_brand);
    IF FOUND THEN
      NEW.mounted_brand := v_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.normalise_equipment_mounted() IS
  '0269: BEFORE INSERT OR UPDATE OF mounted_brand, mounted_model on equipment: both trimmed (blank = NULL), the brand written in the list''s spelling whatever its case (the rule of normalise_equipment_brand, 0218); an unknown brand is left for the foreign key to refuse.';

REVOKE ALL ON FUNCTION public.normalise_equipment_mounted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS normalise_equipment_mounted ON public.equipment;
CREATE TRIGGER normalise_equipment_mounted
BEFORE INSERT OR UPDATE OF mounted_brand, mounted_model ON public.equipment
FOR EACH ROW EXECUTE FUNCTION public.normalise_equipment_mounted();

ALTER TABLE public.equipment
  DROP CONSTRAINT IF EXISTS equipment_mounted_brand_fkey;
ALTER TABLE public.equipment
  ADD CONSTRAINT equipment_mounted_brand_fkey
  FOREIGN KEY (mounted_brand) REFERENCES public.equipment_brands(name)
  ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS equipment_mounted_brand_idx
  ON public.equipment (mounted_brand)
  WHERE mounted_brand IS NOT NULL;

-- ===========================================================================
-- Guard
-- ===========================================================================
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'equipment_mounted_brand_fkey'
      AND conrelid = 'public.equipment'::regclass
  ) THEN
    RAISE EXCEPTION '0269: the mounted brand''s foreign key is missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.equipment
    WHERE mounted_brand IS NOT NULL OR mounted_model IS NOT NULL
  ) THEN
    RAISE EXCEPTION '0269: a unit already carries a mounted brand or model';
  END IF;
END
$guard$;

NOTIFY pgrst, 'reload schema';
