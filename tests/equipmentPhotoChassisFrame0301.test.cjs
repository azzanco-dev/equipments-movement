// 0301 (owner 2026-12-27: «اللوحة المعدنية بلتيه خليها "بليتة المعدة" / رقم
// الهيكل خليه "بليتة الغمارة" / وصورة اضافية "صورة الهيكل (الشاصي)"»): the two
// renames are labels only, the new slot is a ninth kind, chassis_frame. Static
// checks of the migration; no database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase/migrations')
const FILE = '20261227120000_0301_equipment_photo_chassis_frame.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const OLD = fs.readFileSync(path.join(DIR, '20261221190000_0272_equipment_photo_slots.sql'), 'utf8')
const code = (sql) => sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
const CODE = code(RAW)
const fn = (sql) => {
  const at = sql.indexOf('CREATE OR REPLACE FUNCTION public.set_equipment_photo_kind(')
  assert.ok(at >= 0)
  return sql.slice(at, sql.indexOf('$$;', at) + 3)
}
const EIGHT = "'right', 'left', 'front', 'back', 'plate', 'chassis', 'dashboard', 'hour_meter'"
const NINE = "'right', 'left', 'front', 'back', 'plate', 'chassis', 'chassis_frame', 'dashboard', 'hour_meter'"

test('0301 sorts after 0299 and 0302 after it, LF only', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  // 0300 (the supplier waiting figure) was shelved on 2026-12-29, never applied.
  assert.match(files[files.indexOf(FILE) - 1], /_0299_/)
  assert.match(files[files.indexOf(FILE) + 1], /_0302_receivable_client_payment\.sql$/)
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('the check takes the ninth kind and no row is written', () => {
  assert.match(CODE, /DROP CONSTRAINT IF EXISTS equipment_photos_photo_kind_check;/)
  assert.ok(CODE.includes('CHECK (photo_kind IS NULL OR photo_kind IN (\n    ' + NINE + '\n  ));'))
  const top = CODE.replace(/AS \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(top, /\b(UPDATE|DELETE|INSERT)\b/)
  assert.doesNotMatch(top, /DROP (TABLE|COLUMN|INDEX|FUNCTION)/)
  assert.match(CODE, /RAISE EXCEPTION '0301: the kind check does not hold chassis_frame'/)
})

test('set_equipment_photo_kind is 0272\'s own body with the ninth kind, and keeps its grants', () => {
  assert.equal(fn(RAW), fn(OLD).replace(EIGHT, NINE))
  assert.notEqual(fn(RAW), fn(OLD))
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.set_equipment_photo_kind\(uuid, text\) FROM PUBLIC, anon;/)
  assert.match(CODE, /GRANT EXECUTE ON FUNCTION public\.set_equipment_photo_kind\(uuid, text\) TO authenticated;/)
  // nothing else of 0272 is replaced
  assert.equal((CODE.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1)
  assert.doesNotMatch(CODE, /CREATE (UNIQUE )?INDEX|CREATE TRIGGER|CREATE POLICY/)
})

test('the screen: the two labels and the new slot after the two plates', () => {
  const lib = fs.readFileSync(path.join(ROOT, 'src/lib/equipmentPhotos.ts'), 'utf8')
  assert.match(lib, /'plate',\n  'chassis',\n  'chassis_frame',\n  'dashboard',/)
  assert.match(lib, /chassis_frame: 'eqPhotoKindChassisFrame',/)
  const tr = fs.readFileSync(path.join(ROOT, 'src/i18n/translations.ts'), 'utf8')
  assert.ok(tr.includes("eqPhotoKindPlate: 'بليتة المعدة',"))
  assert.ok(tr.includes("eqPhotoKindChassis: 'بليتة الغمارة',"))
  assert.ok(tr.includes("eqPhotoKindChassisFrame: 'صورة الهيكل (الشاصي)',"))
  assert.ok(tr.includes("eqPhotoKindChassisFrame: 'Chassis photo',"))
  assert.ok(!tr.includes('اللوحة المعدنية (بليته)'))
  // the form's identification «رقم الهيكل» is another thing and keeps its name
  assert.ok(tr.includes("eqFormNoPlate: 'رقم الهيكل',"))
  assert.ok(tr.includes("chassisNumber: 'رقم الهيكل',"))
})
