// Owner 2026-12-20: «اضافة حقول اختيارية في المعدة, (الرقم التسلسلي, رقم
// التسجيل - ساسو, الماركة تصير الشركة المصنعة, الموديل يصير الطراز, الشاصي
// خليه الهيكل) ... طريقة التعريف خليها التعريف», then «بدال استمارة وبطاقة
// جمركية, خليها رقم لوحة, رقم الهيكل». Migration 0264 adds the two columns
// and carries them through the Excel update writer; 0265 makes «رقم الهيكل»
// need a chassis number in the database (applied after the new form).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const F264 = '20261220150000_0264_equipment_serial_and_saso.sql'
const F265 = '20261220160000_0265_equipment_chassis_required.sql'
const SQL264 = read('supabase', 'migrations', F264)
const SQL265 = read('supabase', 'migrations', F265)
const strip = (sql) => sql.replace(/--[^\n]*/g, '')

test('0264 and 0265 follow 0263, one file each, LF only', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  const at = files.indexOf(F264)
  assert.equal(files[at - 1], '20261220140000_0263_foreman_hours_back_to_assignments.sql')
  assert.equal(files[at + 1], F265)
  assert.equal(files.filter((f) => /_0264_/.test(f)).length, 1)
  assert.equal(files.filter((f) => /_0265_/.test(f)).length, 1)
  assert.ok(!SQL264.includes('\r') && !SQL265.includes('\r'))
})

test('0264: two optional text columns, trimmed, 1 to 60 characters', () => {
  const code = strip(SQL264)
  assert.match(code, /ADD COLUMN serial_number text,\s+ADD COLUMN saso_registration_number text;/)
  for (const column of ['serial_number', 'saso_registration_number']) {
    assert.match(
      code,
      new RegExp(
        `CONSTRAINT equipment_${column}_check\\s+CHECK \\(\\s+${column} IS NULL\\s+OR \\(${column} = btrim\\(${column}\\)\\s+AND char_length\\(${column}\\) BETWEEN 1 AND 60\\)`,
      ),
    )
    assert.doesNotMatch(code, new RegExp(`${column} text NOT NULL`))
  }
  // No data written before the writer, no index, no unique rule.
  assert.doesNotMatch(
    code.slice(0, code.indexOf('CREATE OR REPLACE FUNCTION')),
    /^\s*(UPDATE|INSERT|DELETE)\b/m,
  )
  assert.doesNotMatch(code, /CREATE (UNIQUE )?INDEX/)
  assert.match(SQL264.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('0264: the Excel update writer is 0163 plus the two columns, an absent key keeps the value', () => {
  const fn = (sql) => {
    const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.update_equipment_from_excel')
    return sql.slice(start, sql.indexOf('$$;', start) + 3)
  }
  const old = fn(read('supabase', 'migrations', '20261029130000_0163_supplier_rental_ended.sql'))
  const now = fn(SQL264)
  // Every line of 0163 stays.
  for (const line of old.split('\n').filter((l) => l.trim()))
    assert.ok(now.includes(line), line)
  assert.match(now, /serial_number = CASE WHEN v_row \? 'serial_number'\s+THEN NULLIF\(btrim\(v_row->>'serial_number'\), ''\)\s+ELSE v_equipment\.serial_number END,/)
  assert.match(now, /saso_registration_number = CASE WHEN v_row \? 'saso_registration_number'\s+THEN NULLIF\(btrim\(v_row->>'saso_registration_number'\), ''\)\s+ELSE v_equipment\.saso_registration_number END,/)
  assert.match(now, /THEN 'equipment_chassis_required'/)
  assert.match(now, /SECURITY DEFINER\s+SET search_path = public/)
  assert.match(now, /has_permission\('equipment\.import'\)/)
  assert.match(SQL264, /REVOKE ALL ON FUNCTION public\.update_equipment_from_excel\(jsonb\) FROM PUBLIC, anon;/)
  assert.match(SQL264, /GRANT EXECUTE ON FUNCTION public\.update_equipment_from_excel\(jsonb\) TO authenticated;/)
})

test('0265: «رقم الهيكل» needs a chassis on complete units, on insert and on a real change', () => {
  const code = strip(SQL265)
  assert.match(code, /CREATE FUNCTION public\.enforce_equipment_chassis_required\(\)/)
  assert.match(code, /SET search_path = public, pg_temp/)
  assert.match(code, /NEW\.master_data_complete IS NOT TRUE/)
  assert.match(code, /NEW\.numbering_status IS DISTINCT FROM 'unnumbered'/)
  assert.match(code, /NULLIF\(btrim\(NEW\.chassis_number\), ''\) IS NOT NULL/)
  // An update that leaves the identification as it is passes (old units).
  for (const column of ['plate_number', 'chassis_number', 'numbering_status', 'master_data_complete'])
    assert.match(code, new RegExp(`NEW\\.${column} IS NOT DISTINCT FROM OLD\\.${column}`))
  assert.match(code, /RAISE EXCEPTION 'equipment_chassis_required'\s+USING ERRCODE = '23514', DETAIL = NEW\.code;/)
  assert.match(code, /REVOKE ALL ON FUNCTION public\.enforce_equipment_chassis_required\(\)\s+FROM PUBLIC, anon, authenticated;/)
  // Fires after the plate normalisation (0074) and the 0075 numbering sync.
  const name = code.match(/CREATE TRIGGER (\w+)/)[1]
  assert.ok(name > 'trg_sync_complete_equipment_plate_status', name)
  assert.ok(name > 'trg_normalize_equipment_plate_parts', name)
  assert.match(code, /BEFORE INSERT OR UPDATE OF plate_number, chassis_number, numbering_status,\s+master_data_complete\s+ON public\.equipment/)
  // The rollout order is written in the file.
  assert.match(SQL265, /Apply it only\s+(?:--\s*)?AFTER the new\s+(?:--\s*)?form/)
})

test('the screens: the new fields, the renamed labels, old Excel headers still read', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  for (const [key, ar] of [
    ['serialNumber', 'الرقم التسلسلي'],
    ['sasoRegistrationNumber', 'رقم التسجيل - ساسو'],
    ['brand', 'الشركة المصنعة'],
    ['model', 'الطراز'],
    ['chassisNumber', 'رقم الهيكل'],
    ['eqUnitChassis', 'الهيكل'],
    ['chassisNumberRequired', 'رقم الهيكل مطلوب.'],
  ])
    assert.ok(tr.includes(`    ${key}: '${ar}',`), key)
  assert.match(tr, /serialNumber: 'Serial number',/)
  assert.match(tr, /sasoRegistrationNumber: 'SASO registration number',/)
  assert.match(tr, /equipmentNumberTooLong: 'الرقم طويل \(60 حرفا على الاكثر\)\.',/)

  const detail = read('src', 'screens', 'EquipmentDetail.tsx')
  assert.match(detail, /label: t\('serialNumber'\),\s+value: equipment\.serial_number,/)
  assert.match(detail, /label: t\('sasoRegistrationNumber'\),\s+value: equipment\.saso_registration_number,/)

  const excel = read('src', 'lib', 'excel.ts')
  for (const header of ['البراند', 'الماركة', 'الموديل', 'رقم_الشاصي'])
    assert.match(excel, new RegExp(`${header}: '`), header)
  assert.match(excel, /\[t\('serialNumber'\)\]: '',/)
  const update = read('src', 'components', 'EquipmentExcelUpdate.tsx')
  assert.match(update, /serial_number: row\.serial_number \?\? '',/)
  assert.match(update, /'saso_registration_number',\n  'registration_type',/)
  const importer = read('src', 'screens', 'equipment', 'EquipmentImportDialog.tsx')
  assert.match(importer, /serial_number: row\.serial_number,/)
})
