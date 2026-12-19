// Owner 2026-12-19 «اضافة سائق جديد في تغيير السائق»: the movement page's
// «تغيير السائق» panel offers the entry form's quick driver create. Static
// checks only: the screen text and the translations. No database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const SCREEN = read('src', 'screens', 'MovementDetail.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const HAMZA_ALIF = /[أإآ]/

const between = (text, start, end) => {
  const from = text.indexOf(start)
  assert.ok(from >= 0, `missing ${start}`)
  const to = text.indexOf(end, from + start.length)
  assert.ok(to > from, `missing ${end} after ${start}`)
  return text.slice(from, to)
}

test('the change panel reuses the entry form quick driver create', () => {
  assert.match(SCREEN, /from '@\/components\/movement\/QuickDriverForm'/)
  assert.match(SCREEN, /validateQuickDriverForm,/)
  assert.match(SCREEN, /quickDriverSaveFieldErrors,/)
  assert.match(SCREEN, /<QuickDriverForm\b/)
  const create = between(
    SCREEN,
    'const createQuickDriver = async () => {',
    '\n  }\n',
  )
  // Same function and arguments as the entry form, with the movement's unit
  // so the «مورد خارجي» rule (0119) still applies.
  assert.match(create, /supabase\.rpc\('quick_create_driver', \{/)
  assert.match(create, /p_full_name: quickDriver\.fullName\.trim\(\)/)
  assert.match(create, /p_mobile_number: normalizeQuickNumber\(/)
  assert.match(create, /p_equipment_id: log\?\.equipment_id \?\? null/)
  assert.match(create, /p_id_number: normalizeQuickNumber\(/)
  // The created driver is selected in the change field, nothing more: the
  // change itself is not called from here.
  assert.match(create, /setNewDriverId\(driver\.id\)/)
  assert.match(create, /setNewDriverOption\(driverOption\(driver\)\)/)
  assert.doesNotMatch(create, /change_active_movement_driver/)
})

test('the create row follows drivers.quick_create through the form actions', () => {
  assert.match(
    SCREEN,
    /canQuickCreateDriver =\s*movementFormActions\(permissionState\)\.quickCreateDriver/,
  )
  const field = between(SCREEN, "label={t('newDriver')}", '</Field>')
  // No `phoneInline` here: AGENTS.md keeps it to the entry form until the
  // owner says otherwise (tests/asyncSearchSelectPhone.test.cjs).
  assert.match(field, /createLabel=\{`\$\{t\('addNewDriver'\)\} \+`\}/)
  assert.match(field, /canQuickCreateDriver\s*\?\s*\(query\)/)
  assert.match(field, /: undefined/)
})

test('a failed change after a quick create says the driver stays', () => {
  const change = between(
    SCREEN,
    'const changeDriver = async () => {',
    'const resetQuickDriver',
  )
  assert.match(change, /'change_active_movement_driver'/)
  assert.match(change, /quickCreatedDriverId === newDriverId/)
  assert.match(change, /'driverChangeFailedNewDriverSaved'/)
})

test('the new keys exist in Arabic and English, without hamza alif', () => {
  for (const key of [
    'driverChangeFailedNewDriverSaved',
    'driverChangeQuickDriverFailed',
    'driverChangeNewDriverReady',
  ]) {
    const matches = TRANSLATIONS.match(
      new RegExp(`\\n\\s+${key}:\\s*\\n?\\s*'([^']+)'`, 'g'),
    )
    assert.equal(matches?.length, 2, `${key} in both languages`)
    const arabic = /'([^']+)'/.exec(matches[0])[1]
    assert.doesNotMatch(arabic, HAMZA_ALIF, key)
    assert.doesNotMatch(arabic, /يرجى|بنجاح|حدث خطا|حدث خطأ/, key)
  }
})
