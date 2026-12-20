// 0218: equipment brands from the database and every unit «اشغال عامة»
// (owner 2026-11-29, «البراند نبغاه يكون من الداتابيس, عشان ماتتكرر
// الاسماء» and «خل كل المعدات اشغال عامة»; plan approved «اعتمد وابدا»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const SQL = read('supabase/migrations/20261129120000_0218_equipment_brands_registration.sql')

test('0218 comes right after 0217', () => {
  const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort()
  const at = files.indexOf('20261129120000_0218_equipment_brands_registration.sql')
  assert.ok(at > 0)
  assert.match(files[at - 1], /_0217_/)
  assert.equal(files.filter((file) => /_0218_/.test(file)).length, 1)
})

test('registration: every unit heavy_equipment, the default, NOT NULL, a NULL turned', () => {
  assert.match(SQL, /UPDATE public\.equipment\s+SET registration_type = 'heavy_equipment'\s+WHERE registration_type IS NULL;/)
  assert.match(SQL, /ALTER COLUMN registration_type SET DEFAULT 'heavy_equipment'/)
  assert.match(SQL, /ALTER COLUMN registration_type SET NOT NULL/)
  // the trigger exists before the NOT NULL is set
  assert.ok(
    SQL.indexOf('CREATE TRIGGER default_equipment_registration_type') <
      SQL.indexOf('ALTER COLUMN registration_type SET NOT NULL'),
  )
  assert.match(SQL, /BEFORE INSERT OR UPDATE OF registration_type ON public\.equipment/)
})

test('the approved merge of the brands, before the list is built', () => {
  assert.match(SQL, /SET brand = 'MITSUBISHI', model = 'H2415'\s+WHERE brand = 'H2415' AND model = 'MITSUBISHI'/)
  assert.match(SQL, /SET brand = 'CAT' WHERE brand = 'CAT-966 H'/)
  assert.match(SQL, /SET brand = 'DOOSAN'\s+WHERE brand IN \('DOSSAN', 'DOOSAN -420', 'DOOSAN - 300'\)/)
  assert.match(SQL, /SET brand = 'UD' WHERE brand = 'UD - NISSAN'/)
  assert.match(SQL, /SET brand = 'MERCEDES' WHERE brand IN \('ACTROS', 'Mercedes'\)/)
  assert.ok(SQL.indexOf("SET brand = 'CAT'") < SQL.indexOf('CREATE TABLE IF NOT EXISTS public.equipment_brands'))
})

test('the brands list: unique in any case, searched, RLS, the foreign key', () => {
  assert.match(SQL, /CHECK \(btrim\(name\) = name AND name <> '' AND char_length\(name\) <= 60\)/)
  assert.match(SQL, /ON public\.equipment_brands \(lower\(btrim\(name\)\)\)/)
  assert.match(SQL, /name_search text GENERATED ALWAYS AS \(public\.normalize_search_text\(name\)\) STORED/)
  assert.match(SQL, /equipment_brands_updated_at\s+BEFORE UPDATE ON public\.equipment_brands/)
  assert.match(SQL, /ALTER TABLE public\.equipment_brands ENABLE ROW LEVEL SECURITY/)
  assert.match(
    SQL,
    /CREATE POLICY insert_equipment_brands[\s\S]*has_permission\('equipment\.create'\)\)\s+OR \(SELECT public\.has_permission\('equipment\.edit'\)\)/,
  )
  assert.match(SQL, /REVOKE ALL ON TABLE public\.equipment_brands FROM anon/)
  assert.match(
    SQL,
    /FOREIGN KEY \(brand\) REFERENCES public\.equipment_brands\(name\)\s+ON UPDATE CASCADE ON DELETE RESTRICT/,
  )
  assert.match(SQL, /BEFORE INSERT OR UPDATE OF brand ON public\.equipment/)
  assert.match(SQL, /RAISE EXCEPTION '0218: a unit''s brand is not in the list'/)
})

test('the form: a brand select with «اضافة شركة مصنعة جديدة», no empty registration', () => {
  const cards = read('src/components/equipment/form/EquipmentFormCards.tsx')
  assert.match(cards, /loadOptions=\{loadEquipmentBrandOptions\}/)
  assert.match(cards, /createLabel=\{t\('eqBrandAddNew'\)\}\s+alwaysShowCreate/)
  assert.match(cards, /<AddBrandDialog/)
  assert.doesNotMatch(cards, /NO_REGISTRATION_TYPE/)
  assert.match(cards, /const DEFAULT_REGISTRATION_TYPE = 'heavy_equipment'/)
  const dialog = read('src/components/equipment/form/AddBrandDialog.tsx')
  assert.match(dialog, /createEquipmentBrand\(name\)/)
  assert.equal((dialog.match(/<Field/g) ?? []).length, 1, 'one field')
  const data = read('src/lib/equipmentFormData.ts')
  assert.match(data, /\.from\('equipment_brands'\)\s*\.select\('name'\)\s*\.order\('name'\)\s*\.limit\(20\)/)
  assert.match(data, /error\?\.code === '23505'/)
  const form = read('src/lib/equipmentForm.ts')
  assert.match(form, /registration_type: 'heavy_equipment',/)
  const tr = read('src/i18n/translations.ts')
  assert.match(tr, /heavyEquipment: 'اشغال عامة'/)
  // 2026-12-20 (owner «الماركة تصير الشركة المصنعة»): the label changed,
  // the list and the column did not.
  assert.match(tr, /eqBrandAddNew: '\+ اضافة شركة مصنعة جديدة'/)
  for (const line of tr.slice(tr.indexOf('// equipment-brands (0218)'), tr.indexOf('// equipment-brands — end')).split('\n'))
    assert.doesNotMatch(line, /[أإآ]/, line)
  const excel = read('src/lib/excel.ts')
  assert.match(excel, /اشغال_عامة: 'heavy_equipment'/)
  const imp = read('src/screens/equipment/EquipmentImportDialog.tsx')
  assert.match(imp, /\.from\('equipment_brands'\)/)
  assert.match(imp, /t\('equipmentBrandNotFound'\)/)
})
