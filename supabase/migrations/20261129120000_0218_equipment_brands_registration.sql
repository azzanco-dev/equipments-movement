-- 0218: equipment brands from the database, and every unit «اشغال عامة».
--
-- Owner 2026-11-29: «اضف انواع التسجيل المختلفة, نقل خاص, نقل عام, اشغال
-- عامة, وخل كل المعدات اشغال عامة» and «البراند نبغاه يكون من الداتابيس,
-- عشان ماتتكرر الاسماء, بيكون select واخر شي اضافة جديد, ويضيف في dialog
-- حقل واحد البراند»; the plan with the merge of the duplicate brands was
-- approved «اعتمد وابدا».
--
-- Read-only facts of production before writing it (2026-11-29): 779 units
-- carry registration_type heavy_equipment and 62 carry none; 283 units carry
-- one of 33 brand spellings, 558 none.
--
-- 1. Registration type. The three values exist since 0001
--    (private_transport «نقل خاص», public_transport «نقل عام»,
--    heavy_equipment, shown as «معدات ثقيلة» until now and «اشغال عامة» from
--    the screens of this change; the value keeps its name). The 62 units
--    without one become heavy_equipment, the column defaults to it and is
--    NOT NULL; a BEFORE trigger turns a NULL written by any older path (the
--    Excel imports, the quick-create functions) into heavy_equipment so none
--    of them breaks.
-- 2. Brands. The master table equipment_brands (the banks pattern of 0177 /
--    0178: the name unique also as lower(btrim(name)), 1–60 characters, the
--    generated name_search with its trigram index, updated_at with its
--    trigger). Read by every signed-in user; added by whoever may add or
--    edit a unit (equipment.create OR equipment.edit — the form's «اضافة
--    براند جديد»); renamed and deleted by settings.equipment_types (no screen
--    yet). equipment.brand references equipment_brands(name) ON UPDATE
--    CASCADE ON DELETE RESTRICT, and the BEFORE trigger
--    normalise_equipment_brand writes the list's spelling for any case or
--    outer spaces (so «cat» from an Excel file becomes «CAT»); an unknown
--    brand is refused by the foreign key.
-- 3. The approved merge, before the list is built:
--      CAT-966 H              → CAT        (the model already reads «CAT-966 H»)
--      DOSSAN, DOOSAN -420,
--      DOOSAN - 300           → DOOSAN     (their models keep the old text)
--      UD - NISSAN            → UD
--      ACTROS, Mercedes       → MERCEDES   (the ACTROS units' model is ACTROS)
--    and one swap found while checking: unit F035 carried brand «H2415» and
--    model «MITSUBISHI» — the two are exchanged (brand MITSUBISHI, model
--    H2415). Every other spelling is kept as stored, trimmed.

-- ===========================================================================
-- 1. Registration type
-- ===========================================================================
UPDATE public.equipment
SET registration_type = 'heavy_equipment'
WHERE registration_type IS NULL;

ALTER TABLE public.equipment
  ALTER COLUMN registration_type SET DEFAULT 'heavy_equipment';

CREATE OR REPLACE FUNCTION public.default_equipment_registration_type()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.registration_type IS NULL THEN
    NEW.registration_type := 'heavy_equipment';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.default_equipment_registration_type() IS
  '0218: BEFORE INSERT OR UPDATE on equipment: a NULL registration type is «اشغال عامة» (heavy_equipment), so the older write paths that send NULL keep working with the NOT NULL column.';

REVOKE ALL ON FUNCTION public.default_equipment_registration_type() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS default_equipment_registration_type ON public.equipment;
CREATE TRIGGER default_equipment_registration_type
BEFORE INSERT OR UPDATE OF registration_type ON public.equipment
FOR EACH ROW EXECUTE FUNCTION public.default_equipment_registration_type();

ALTER TABLE public.equipment
  ALTER COLUMN registration_type SET NOT NULL;

COMMENT ON COLUMN public.equipment.registration_type IS
  '0001 / 0218: private_transport «نقل خاص», public_transport «نقل عام» or heavy_equipment «اشغال عامة» (the default; NOT NULL since 0218).';

-- ===========================================================================
-- 2. The approved merge of the brands
-- ===========================================================================
UPDATE public.equipment
SET brand = 'MITSUBISHI', model = 'H2415'
WHERE brand = 'H2415' AND model = 'MITSUBISHI';

UPDATE public.equipment SET brand = 'CAT' WHERE brand = 'CAT-966 H';
UPDATE public.equipment SET brand = 'DOOSAN'
WHERE brand IN ('DOSSAN', 'DOOSAN -420', 'DOOSAN - 300');
UPDATE public.equipment SET brand = 'UD' WHERE brand = 'UD - NISSAN';
UPDATE public.equipment SET brand = 'MERCEDES' WHERE brand IN ('ACTROS', 'Mercedes');

UPDATE public.equipment
SET brand = nullif(btrim(brand), '')
WHERE brand IS DISTINCT FROM nullif(btrim(brand), '');

-- ===========================================================================
-- 3. The brands list
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.equipment_brands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
    CONSTRAINT equipment_brands_name_check
      CHECK (btrim(name) = name AND name <> '' AND char_length(name) <= 60),
  name_search text GENERATED ALWAYS AS (public.normalize_search_text(name)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.equipment_brands IS
  '0218: the brands a unit''s brand is chosen from (owner 2026-11-29, «عشان ماتتكرر الاسماء»). Added from the equipment form by equipment.create / equipment.edit; equipment.brand references equipment_brands.name.';
COMMENT ON COLUMN public.equipment_brands.name_search IS
  'normalize_search_text(name), generated (0218). Search only; never displayed.';

CREATE UNIQUE INDEX IF NOT EXISTS equipment_brands_name_lower_key
  ON public.equipment_brands (lower(btrim(name)));
CREATE INDEX IF NOT EXISTS equipment_brands_name_search_trgm_idx
  ON public.equipment_brands USING gin (name_search extensions.gin_trgm_ops);

DROP TRIGGER IF EXISTS equipment_brands_updated_at ON public.equipment_brands;
CREATE TRIGGER equipment_brands_updated_at
  BEFORE UPDATE ON public.equipment_brands
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.equipment_brands (name)
SELECT DISTINCT ON (lower(e.brand)) e.brand
FROM public.equipment AS e
WHERE e.brand IS NOT NULL
ORDER BY lower(e.brand), e.brand
ON CONFLICT DO NOTHING;

-- the list's spelling on every unit (two spellings that differ by case only)
UPDATE public.equipment AS e
SET brand = b.name
FROM public.equipment_brands AS b
WHERE e.brand IS NOT NULL
  AND lower(e.brand) = lower(b.name)
  AND e.brand <> b.name;

ALTER TABLE public.equipment_brands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS select_equipment_brands ON public.equipment_brands;
CREATE POLICY select_equipment_brands ON public.equipment_brands
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS insert_equipment_brands ON public.equipment_brands;
CREATE POLICY insert_equipment_brands ON public.equipment_brands
FOR INSERT TO authenticated
WITH CHECK (
  (SELECT public.has_permission('equipment.create'))
  OR (SELECT public.has_permission('equipment.edit'))
);

DROP POLICY IF EXISTS update_equipment_brands ON public.equipment_brands;
CREATE POLICY update_equipment_brands ON public.equipment_brands
FOR UPDATE TO authenticated
USING ((SELECT public.has_permission('settings.equipment_types')))
WITH CHECK ((SELECT public.has_permission('settings.equipment_types')));

DROP POLICY IF EXISTS delete_equipment_brands ON public.equipment_brands;
CREATE POLICY delete_equipment_brands ON public.equipment_brands
FOR DELETE TO authenticated
USING ((SELECT public.has_permission('settings.equipment_types')));

REVOKE ALL ON TABLE public.equipment_brands FROM anon;

-- ===========================================================================
-- 4. A unit's brand is one of the list
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.normalise_equipment_brand()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text;
BEGIN
  NEW.brand := nullif(btrim(NEW.brand), '');
  IF NEW.brand IS NOT NULL THEN
    SELECT b.name INTO v_name
    FROM public.equipment_brands AS b
    WHERE lower(btrim(b.name)) = lower(NEW.brand);
    IF FOUND THEN
      NEW.brand := v_name;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.normalise_equipment_brand() IS
  '0218: BEFORE INSERT OR UPDATE OF brand on equipment: the brand trimmed (blank = NULL) and written in the list''s spelling whatever its case; an unknown brand is left for the foreign key to refuse.';

REVOKE ALL ON FUNCTION public.normalise_equipment_brand() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS normalise_equipment_brand ON public.equipment;
CREATE TRIGGER normalise_equipment_brand
BEFORE INSERT OR UPDATE OF brand ON public.equipment
FOR EACH ROW EXECUTE FUNCTION public.normalise_equipment_brand();

ALTER TABLE public.equipment
  DROP CONSTRAINT IF EXISTS equipment_brand_fkey;
ALTER TABLE public.equipment
  ADD CONSTRAINT equipment_brand_fkey
  FOREIGN KEY (brand) REFERENCES public.equipment_brands(name)
  ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS equipment_brand_idx
  ON public.equipment (brand)
  WHERE brand IS NOT NULL;

COMMENT ON COLUMN public.equipment.brand IS
  '0001 / 0218: the unit''s brand, one of public.equipment_brands (foreign key on the name, renamed along with the brand, a used brand cannot be deleted).';

-- ===========================================================================
-- 5. Guard
-- ===========================================================================
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM public.equipment WHERE registration_type IS NULL) THEN
    RAISE EXCEPTION '0218: a unit without a registration type is left';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.equipment
    WHERE brand IN ('CAT-966 H', 'DOSSAN', 'DOOSAN -420', 'DOOSAN - 300',
                    'UD - NISSAN', 'ACTROS', 'Mercedes', 'H2415')
  ) THEN
    RAISE EXCEPTION '0218: a merged brand spelling is left';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.equipment e
    WHERE e.brand IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.equipment_brands b WHERE b.name = e.brand)
  ) THEN
    RAISE EXCEPTION '0218: a unit''s brand is not in the list';
  END IF;
END
$guard$;

NOTIFY pgrst, 'reload schema';
