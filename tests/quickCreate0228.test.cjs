// 0228 (owner 2026-12-07): Quick Create asks for more.
//   «عند اضافة مورد جديد سريع, ضيف حقل الشخص المسؤول ورقم جواله, وخليهم
//   الزاميين»
//   «عند اضافة سائق جديد سريع, حقل رقم الجوال ... لازم يبدا ب05 والاجمالي
//   يكون 10 ارقام, واضف رقم الهوية ويكون الزامي»
// Static checks only: the migration text, the schemas, the database maps and
// the dialogs. No database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      Date,
      Math,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        throw new Error(`Unexpected module: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const cache = new Map()
const driverForm = loadLibModule('driverForm', cache)
const lessorForm = loadLibModule('lessorForm', cache)
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
const FILE = files.find((name) => /_0228_/.test(name))
const SQL = FILE ? read('supabase', 'migrations', FILE) : ''
const CODE = SQL.split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
const FLAT = CODE.replace(/\s+/g, ' ')
const HAMZA_ALIF = /[أإآ]/

/** The body of `CREATE FUNCTION public.<name>(` up to its `$$;`. */
function definition(name) {
  const start = CODE.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, `${name} is created`)
  const open = CODE.indexOf('$$', start)
  return CODE.slice(start, CODE.indexOf('$$;', open + 2) + 3)
}

// --- Migration --------------------------------------------------------------

test('0228 is the only 0228 and comes after the earlier migrations', () => {
  assert.equal(files.filter((name) => /_0228_/.test(name)).length, 1)
  assert.equal(FILE, '20261207140000_0228_quick_create_contact_and_id.sql')
  // Production may carry it without 0226 / 0227 (pushed on its own).
  const previous = files[files.indexOf(FILE) - 1]
  assert.ok(Number(/_(\d{4})_/.exec(previous)[1]) < 228, previous)
})

test('0228 only re-creates the two quick-create functions', () => {
  const created = [...CODE.matchAll(/CREATE (?:OR REPLACE )?FUNCTION ([\w.]+)\(/g)]
    .map((m) => m[1])
    .sort()
  assert.deepEqual(created, [
    'public.quick_create_driver',
    'public.quick_create_lessor_by_name',
  ])
  // No table, constraint, policy or view change: the full forms, the
  // imports and the existing rows keep their rules.
  assert.ok(!/\b(ALTER|CREATE|DROP) (TABLE|POLICY|VIEW|INDEX|TRIGGER)\b/i.test(CODE))
  assert.ok(!/\bADD CONSTRAINT\b/i.test(CODE))
  // em237 keeps employee_number to its own migration.
  assert.ok(!SQL.includes('employee_number'))
})

test('the old signatures are dropped first, no overload is left', () => {
  for (const [name, old] of [
    ['quick_create_lessor_by_name', 'text'],
    ['quick_create_driver', 'text, text, uuid'],
  ]) {
    const drop = FLAT.indexOf(`DROP FUNCTION IF EXISTS public.${name}(${old});`)
    assert.ok(drop >= 0, `${name}(${old}) is dropped`)
    assert.ok(drop < FLAT.indexOf(`CREATE FUNCTION public.${name}(`))
  }
  assert.ok(!/CREATE OR REPLACE FUNCTION/.test(CODE))
  assert.match(FLAT, /NOTIFY pgrst, 'reload schema';/)
})

test('both stay hardened: definer, fixed search_path, grants, permission keys', () => {
  for (const [name, signature, key] of [
    ['quick_create_lessor_by_name', 'text, text, text', 'lessors.quick_create'],
    ['quick_create_driver', 'text, text, uuid, text', 'drivers.quick_create'],
  ]) {
    const body = definition(name)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
    assert.ok(body.includes(`public.has_permission('${key}')`))
    assert.ok(
      FLAT.includes(
        `REVOKE ALL ON FUNCTION public.${name}(${signature}) FROM PUBLIC, anon;`,
      ),
    )
    assert.ok(
      FLAT.includes(
        `GRANT EXECUTE ON FUNCTION public.${name}(${signature}) TO authenticated;`,
      ),
    )
  }
})

test('the live (old) calls still resolve: the new arguments default to NULL', () => {
  const lessor = definition('quick_create_lessor_by_name').replace(/\s+/g, ' ')
  assert.match(
    lessor,
    /\( p_name text, p_contact_person text DEFAULT NULL, p_contact_number text DEFAULT NULL \)/,
  )
  const driver = definition('quick_create_driver').replace(/\s+/g, ' ')
  assert.match(
    driver,
    /\( p_full_name text, p_mobile_number text, p_equipment_id uuid DEFAULT NULL, p_id_number text DEFAULT NULL \)/,
  )
  // The old rules stay for a call without the new arguments.
  assert.match(lessor, /v_with_contact boolean := p_contact_person IS NOT NULL OR p_contact_number IS NOT NULL;/)
  assert.match(driver, /v_with_id boolean := p_id_number IS NOT NULL;/)
  assert.match(driver, /ELSIF COALESCE\(v_mobile, ''\) !~ '\^\\\+\?\[0-9\]\{7,15\}\$' THEN RAISE EXCEPTION 'invalid_quick_driver';/)
  assert.match(SQL, /Rollout: apply BEFORE pushing the new form/)
})

test('quick supplier: contact person and number required, stored', () => {
  const body = definition('quick_create_lessor_by_name').replace(/\s+/g, ' ')
  for (const token of [
    'quick_lessor_contact_person_required',
    'quick_lessor_contact_person_too_long',
    'quick_lessor_contact_number_required',
    'quick_lessor_contact_number_invalid',
  ])
    assert.ok(body.includes(`RAISE EXCEPTION '${token}'`), token)
  assert.match(body, /char_length\(v_person\) > 120/)
  assert.match(body, /v_number !~ '\^\\\+\?\[0-9\]\{7,15\}\$'/)
  assert.match(body, /translate\(p_contact_number, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'\)/)
  assert.match(
    body,
    /INSERT INTO public\.lessors\(name, contact_person, contact_number\) VALUES \(v_name, NULLIF\(v_person, ''\), NULLIF\(v_number, ''\)\)/,
  )
  // The name rule, the lock and the dedupe by name are unchanged.
  assert.match(body, /OR v_name = '' OR char_length\(v_name\) > 150 THEN RAISE EXCEPTION 'invalid_quick_lessor';/)
  assert.match(body, /PERFORM pg_advisory_xact_lock\(hashtextextended\(lower\(v_name\), 0\)\);/)
  assert.match(body, /IF FOUND THEN RETURN v_lessor; END IF;/)
})

test('quick driver: 05 mobile of 10 digits, required ID, duplicates named', () => {
  const body = definition('quick_create_driver').replace(/\s+/g, ' ')
  assert.match(body, /IF COALESCE\(v_mobile, ''\) !~ '\^05\[0-9\]\{8\}\$' THEN RAISE EXCEPTION 'quick_driver_mobile_invalid';/)
  assert.match(body, /IF v_id IS NULL THEN RAISE EXCEPTION 'quick_driver_id_required';/)
  // No invented ID pattern: the column rule drivers_id_number_check.
  assert.match(body, /IF v_id !~ '\^\[0-9\]\{5,20\}\$' THEN RAISE EXCEPTION 'quick_driver_id_invalid';/)
  assert.match(body, /v_driver\.id_number <> v_id THEN RAISE EXCEPTION 'quick_driver_mobile_other_id';/)
  assert.match(body, /WHERE d\.id_number = v_id \) THEN RAISE EXCEPTION 'quick_driver_id_taken';/)
  assert.match(
    body,
    /INSERT INTO public\.drivers\(full_name, mobile_number, id_number, employment_type\) VALUES \(btrim\(p_full_name\), v_mobile, v_id, v_employment_type\)/,
  )
  // The 0119 employment type rule and the fail-closed gate are kept.
  assert.match(body, /SELECT 'مورد خارجي' INTO v_employment_type/)
  assert.match(body, /IF auth\.uid\(\) IS NULL OR NOT public\.has_permission\('drivers\.quick_create'\) THEN RAISE EXCEPTION 'quick_driver_not_allowed'/)
})

test('0228 header: the owner words, written not applied, no hamza alif', () => {
  assert.match(SQL, /Owner 2026-12-07/)
  assert.match(SQL, /NOT applied/)
  assert.ok(!HAMZA_ALIF.test(SQL))
})

// --- Schemas and database maps ---------------------------------------------

test('quick driver schema: 05 + 10 digits, ID required, Arabic digits accepted', () => {
  const v = (form) => plain(driverForm.validateQuickDriverForm(form))
  const ok = { fullName: 'احمد علي', mobile: '0512345678', idNumber: '1023456789' }
  assert.deepEqual(v(ok), {})
  for (const mobile of ['512345678', '05123456789', '0612345678', '+966512345678'])
    assert.deepEqual(v({ ...ok, mobile }), { mobile: 'quickDriverMobileInvalid' }, mobile)
  assert.deepEqual(v({ ...ok, mobile: '' }), { mobile: 'mobileNumberRequired' })
  assert.deepEqual(v({ ...ok, mobile: '٠٥١٢٣٤٥٦٧٨' }), {})
  assert.deepEqual(v({ ...ok, mobile: '051 234 5678' }), {})
  assert.deepEqual(v({ ...ok, idNumber: ' ' }), { idNumber: 'quickDriverIdRequired' })
  assert.deepEqual(v({ ...ok, idNumber: '١٠٢٣٤٥٦٧٨٩' }), {})
  // Lenient: any 5 to 20 digits, the column's own rule.
  assert.deepEqual(v({ ...ok, idNumber: '12345' }), {})
  assert.deepEqual(v({ ...ok, idNumber: '1234' }), { idNumber: 'idNumberFormatInvalid' })
  assert.deepEqual(plain(driverForm.QUICK_DRIVER_FIELD_ORDER), ['fullName', 'mobile', 'idNumber'])
  assert.equal(driverForm.sanitizeQuickDriverMobile('٠٥-١٢ 3a'), '05123')
  assert.equal(driverForm.sanitizeQuickDriverIdNumber('١٠٢ 3'), '1023')
})

test('quick driver database map: every 0228 token and both unique indexes', () => {
  const map = (error) => plain(driverForm.quickDriverSaveFieldErrors(error))
  const raised = (message) => map({ code: 'P0001', message })
  assert.deepEqual(raised('quick_driver_mobile_invalid'), { mobile: 'quickDriverMobileInvalid' })
  assert.deepEqual(raised('quick_driver_mobile_other_id'), { mobile: 'quickDriverMobileOtherId' })
  assert.deepEqual(raised('quick_driver_id_required'), { idNumber: 'quickDriverIdRequired' })
  assert.deepEqual(raised('quick_driver_id_invalid'), { idNumber: 'idNumberFormatInvalid' })
  assert.deepEqual(raised('quick_driver_id_taken'), { idNumber: 'quickDriverIdTaken' })
  assert.deepEqual(
    map({ code: '23505', message: 'duplicate key value violates unique constraint "drivers_id_number_key"' }),
    { idNumber: 'quickDriverIdTaken' },
  )
  assert.deepEqual(
    map({ code: '23505', message: 'duplicate key value violates unique constraint "drivers_mobile_number_unique"' }),
    { mobile: 'mobileExists' },
  )
  assert.deepEqual(
    map({ code: '23514', message: 'violates check constraint "drivers_id_number_check"' }),
    { idNumber: 'idNumberFormatInvalid' },
  )
  assert.equal(map({ code: '42501', message: 'quick_driver_not_allowed' }), null)
})

test('quick supplier schema and database map', () => {
  const v = (form) => plain(lessorForm.validateQuickLessorForm(form))
  const ok = { name: 'مورد', contactPerson: 'سالم', contactNumber: '0512345678' }
  assert.deepEqual(v(ok), {})
  assert.deepEqual(v({ name: '', contactPerson: '', contactNumber: '' }), {
    name: 'lessorNameRequired',
    contactPerson: 'quickLessorContactPersonRequired',
    contactNumber: 'quickLessorContactMobileRequired',
  })
  // Lenient: the general phone rule, not the driver's 05 rule.
  assert.deepEqual(v({ ...ok, contactNumber: '+966512345678' }), {})
  assert.deepEqual(v({ ...ok, contactNumber: '٠١١٤٥٦٧٨٩٠' }), {})
  assert.deepEqual(v({ ...ok, contactNumber: '12345' }), { contactNumber: 'mobileNumberFormatInvalid' })
  assert.deepEqual(v({ ...ok, contactPerson: 'x'.repeat(121) }), { contactPerson: 'contactPersonTooLong' })
  assert.deepEqual(
    plain(lessorForm.buildQuickLessorArgs({ name: ' مورد ', contactPerson: ' سالم ', contactNumber: '٠٥١ 234-5678' })),
    { p_name: 'مورد', p_contact_person: 'سالم', p_contact_number: '0512345678' },
  )
  const map = (message) => plain(lessorForm.quickLessorSaveFieldErrors({ code: 'P0001', message }))
  assert.deepEqual(map('quick_lessor_contact_person_required'), { contactPerson: 'quickLessorContactPersonRequired' })
  assert.deepEqual(map('quick_lessor_contact_person_too_long'), { contactPerson: 'contactPersonTooLong' })
  assert.deepEqual(map('quick_lessor_contact_number_required'), { contactNumber: 'quickLessorContactMobileRequired' })
  assert.deepEqual(map('quick_lessor_contact_number_invalid'), { contactNumber: 'mobileNumberFormatInvalid' })
  assert.deepEqual(map('invalid_quick_lessor'), { name: 'lessorNameTooLong' })
  assert.equal(map('something else'), null)
})

// --- Dialogs and the entry form ---------------------------------------------

test('the quick dialogs carry the new required fields, numeric and LTR', () => {
  const driver = read('src', 'components', 'movement', 'QuickDriverForm.tsx')
  assert.match(driver, /name="idNumber"\s+required/)
  assert.match(driver, /hint=\{t\('quickDriverMobileHint'\)\}/)
  assert.equal((driver.match(/inputMode="numeric"/g) ?? []).length, 2)
  assert.equal((driver.match(/dir="ltr"/g) ?? []).length, 2)
  const lessor = read('src', 'components', 'movement', 'QuickLessorDialog.tsx')
  assert.match(lessor, /name="contactPerson"\s+required/)
  assert.match(lessor, /name="contactNumber"\s+required/)
  assert.match(lessor, /inputMode="tel"/)
  assert.match(lessor, /dir="ltr"/)
  assert.match(lessor, /t\('dialogDescQuickLessorContact'\)/)
})

test('the entry form validates, sends and maps the new fields', () => {
  const form = read('src', 'components', 'EntryExitForm.tsx')
  assert.match(form, /validateQuickLessorForm\(quickLessor\)/)
  assert.match(form, /rpc\(\s*'quick_create_lessor_by_name',\s*buildQuickLessorArgs\(quickLessor\),\s*\)/)
  assert.match(form, /quickLessorSaveFieldErrors\(error\)/)
  assert.match(form, /focusFirstError\(invalid, QUICK_LESSOR_FIELD_ORDER/)
  assert.match(form, /p_id_number: normalizeQuickNumber\(quickDriver\.idNumber\)/)
})

test('the new Arabic copy has no hamza alif, both languages carry the keys', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  const keys = [
    'quickDriverMobileHint',
    'quickDriverMobileInvalid',
    'quickDriverIdRequired',
    'quickDriverIdTaken',
    'quickDriverMobileOtherId',
    'quickLessorContactMobile',
    'quickLessorContactPersonRequired',
    'quickLessorContactMobileRequired',
    'dialogDescQuickLessorContact',
  ]
  const enStart = translations.indexOf('\n  en: {')
  for (const key of keys) {
    const pattern = new RegExp(`\\n\\s+${key}:\\s*\\n?\\s*'([^']*)'`, 'g')
    const found = [...translations.matchAll(pattern)]
    assert.equal(found.length, 2, key)
    const arabic = found.find((m) => m.index < enStart)
    assert.ok(arabic, `${key} in Arabic`)
    assert.ok(!HAMZA_ALIF.test(arabic[1]), `${key} has no hamza alif`)
    assert.ok(!/يرجى|بنجاح|حدث خطا|حدث خطأ/.test(arabic[1]), key)
  }
})
