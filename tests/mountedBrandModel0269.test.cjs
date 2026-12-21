// Owner 2026-12-21: «نبغى حقول اضافية في المواصفات, هل تتطابق ماركة المركبة
// مع ماركة المعدة؟ اذا نعم مايصير شي, اذا لا يفتح حقلين اضافيين, ماركة المعدة
// موديل المعدة او طراز المعدة», then «ابدا فيها بس لاتخليها الزامية».
// Migration 0269 adds mounted_brand (one of the brands list, the rule of
// equipment.brand from 0218) and mounted_model; the form asks a yes / no
// question that is not stored, the unit page shows the pair when set and the
// Excel export carries it.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const F269 = '20261221150000_0269_equipment_mounted_brand_model.sql'
const SQL = read('supabase', 'migrations', F269)
const strip = (sql) => sql.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)

test('0269: one file, after 0268, LF only', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files.filter((f) => /_0269_/.test(f)).length, 1)
  const at = files.indexOf(F269)
  assert.ok(at > 0)
  assert.ok(files[at - 1] < F269 && /^20261221/.test(files[at - 1]))
  assert.ok(!SQL.includes('\r'))
})

test('0269: two nullable columns, no default, no data written', () => {
  assert.match(
    CODE,
    /ADD COLUMN IF NOT EXISTS mounted_brand text,\s+ADD COLUMN IF NOT EXISTS mounted_model text;/,
  )
  assert.doesNotMatch(CODE, /\bUPDATE public\.equipment\b/)
  assert.doesNotMatch(CODE, /\bINSERT INTO\b/)
  assert.doesNotMatch(CODE, /\bDEFAULT\b/)
  assert.doesNotMatch(CODE, /SET NOT NULL|text NOT NULL/)
})

test('0269: the mounted brand follows the rule of equipment.brand', () => {
  assert.match(
    CODE,
    /ADD CONSTRAINT equipment_mounted_brand_fkey\s+FOREIGN KEY \(mounted_brand\) REFERENCES public\.equipment_brands\(name\)\s+ON UPDATE CASCADE ON DELETE RESTRICT;/,
  )
  assert.match(CODE, /CREATE INDEX IF NOT EXISTS equipment_mounted_brand_idx\s+ON public\.equipment \(mounted_brand\)\s+WHERE mounted_brand IS NOT NULL;/)
  // the trigger: trimmed, blank = NULL, the list's spelling for any case
  assert.match(CODE, /NEW\.mounted_model := nullif\(btrim\(NEW\.mounted_model\), ''\);/)
  assert.match(CODE, /NEW\.mounted_brand := nullif\(btrim\(NEW\.mounted_brand\), ''\);/)
  assert.match(CODE, /WHERE lower\(btrim\(b\.name\)\) = lower\(NEW\.mounted_brand\);/)
  assert.match(CODE, /SET search_path = public, pg_temp/)
  assert.match(
    CODE,
    /REVOKE ALL ON FUNCTION public\.normalise_equipment_mounted\(\) FROM PUBLIC, anon, authenticated;/,
  )
  assert.match(
    CODE,
    /CREATE TRIGGER normalise_equipment_mounted\s+BEFORE INSERT OR UPDATE OF mounted_brand, mounted_model ON public\.equipment/,
  )
  assert.match(CODE, /NOTIFY pgrst, 'reload schema';/)
})

test('0269: the header says how to rehearse it', () => {
  for (const step of [
    'Rehearsal',
    'md5(string_agg(id::text',
    'equipment_mounted_brand_fkey',
    'ROLLBACK',
  ])
    assert.ok(SQL.includes(step), step)
})

test('the form: the question, the two fields on «لا», the NULLs on «نعم»', () => {
  const lib = read('src', 'lib', 'equipmentForm.ts')
  assert.match(lib, /same_maker: 'yes' \| 'no'/)
  assert.match(lib, /same_maker: 'yes',\s+mounted_brand: '',\s+mounted_model: '',/)
  assert.match(
    lib,
    /same_maker:\s+equipment\.mounted_brand \|\| equipment\.mounted_model \? 'no' : 'yes',/,
  )
  assert.match(
    lib,
    /mounted_brand:\s+form\.same_maker === 'no' \? form\.mounted_brand\.trim\(\) \|\| null : null,/,
  )
  assert.match(
    lib,
    /mounted_model:\s+form\.same_maker === 'no' \? form\.mounted_model\.trim\(\) \|\| null : null,/,
  )
  // optional: no rule of the schema names them
  const schema = read('src', 'lib', 'formValidation.ts')
  assert.doesNotMatch(schema, /mounted_|same_maker/)

  const cards = read('src', 'components', 'equipment', 'form', 'EquipmentFormCards.tsx')
  const question = cards.indexOf("t('eqFormSameMaker')")
  assert.ok(question > cards.indexOf("name=\"manufacture_year\""))
  assert.ok(question < cards.indexOf('name="serial_number"'))
  assert.match(cards, /<RadioGroupItem value="yes" label=\{t\('yes'\)\} \/>\s+<RadioGroupItem value="no" label=\{t\('no'\)\} \/>/)
  // owner 2026-12-21, second word: the labels above never change, the two
  // fields slide open and shut (the sidebar tree's way) at the full width
  assert.match(cards, /label=\{label\('brand', t\('eqFormBrand'\)\)\}/)
  assert.match(cards, /label=\{label\('model', t\('model'\)\)\}/)
  assert.doesNotMatch(cards, /eqFormVehicle/)
  assert.match(
    cards,
    /data-mounted-fields\s+aria-hidden=\{!twoMakers\}[\s\S]*?'grid transition-\[grid-template-rows,opacity,visibility\] duration-200 ease-out motion-reduce:transition-none'[\s\S]*?\? 'visible grid-rows-\[1fr\] opacity-100'\s+: 'invisible grid-rows-\[0fr\] opacity-0'/,
  )
  assert.match(cards, /<div className="-mx-1 min-h-0 overflow-hidden px-1">\s+<div className="grid grid-cols-1 gap-4 pb-1 pt-4 sm:grid-cols-2">/)
  assert.match(cards, /\{\/\* 0269[\s\S]*?\*\/\}\s+<div className="sm:col-span-3">/)
  assert.match(cards, /loadOptions=\{loadEquipmentBrandOptions\}[\s\S]*?setBrandDialog\(\{ name: query, field: 'mounted_brand' \}\)/)
  assert.match(cards, /onCreated=\{\(name\) => set\(brandDialog\?\.field \?\? 'brand', name\)\}/)
  // the quick «معدة جديدة» of the movement form is untouched
  const quick = read('src', 'components', 'movement', 'QuickEquipmentForm.tsx')
  assert.doesNotMatch(quick, /mounted_|same_maker/)
})

test('the unit page and the Excel export carry the pair; the upload does not read it', () => {
  const detail = read('src', 'screens', 'EquipmentDetail.tsx')
  assert.match(detail, /\{ key: 'brand', label: t\('brand'\), value: equipment\.brand \},/)
  assert.match(detail, /\{ key: 'model', label: t\('model'\), value: equipment\.model \},/)
  assert.doesNotMatch(detail, /twoMakers|eqFormVehicle/)
  assert.match(detail, /\.\.\.\(equipment\.mounted_brand\s+\?/)
  assert.match(detail, /\.\.\.\(equipment\.mounted_model\s+\?/)

  const workbook = read('src', 'lib', 'equipmentUpdateExcel.ts')
  assert.match(workbook, /\[t\('eqFormMountedBrand'\)\]: item\.mounted_brand \?\? '',/)
  assert.match(workbook, /\[t\('eqFormMountedModel'\)\]: item\.mounted_model \?\? '',/)
  assert.match(workbook, /length: 20 \}/)
  const update = read('src', 'components', 'EquipmentExcelUpdate.tsx')
  assert.equal((update.match(/mounted_brand,mounted_model/g) ?? []).length, 1)

  const excel = read('src', 'lib', 'excel.ts')
  assert.doesNotMatch(excel, /mounted_/)
})

test('the three strings, Arabic without hamza forms, English beside them', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const ar = {
    eqFormSameMaker: 'هل تتطابق ماركة المركبة مع ماركة المعدة؟',
    eqFormMountedBrand: 'الشركة المصنعة للمعدة',
    eqFormMountedModel: 'طراز المعدة',
  }
  for (const [key, text] of Object.entries(ar)) {
    assert.ok(tr.includes(`    ${key}: '${text}',`), key)
    assert.doesNotMatch(text, /[أإآ]/)
    assert.equal((tr.match(new RegExp(`^    ${key}:`, 'gm')) ?? []).length, 2, key)
  }
  assert.doesNotMatch(tr, /eqFormVehicle/)
  const audit = read('src', 'lib', 'activityFields.ts')
  assert.match(audit, /\{ key: 'mounted_brand', label: 'eqFormMountedBrand' \},/)
  assert.match(audit, /\{ key: 'mounted_model', label: 'eqFormMountedModel' \},/)
})
