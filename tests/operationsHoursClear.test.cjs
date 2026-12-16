// «ساعات التشغيل», deleting a month's hours (owner 2026-12-16, «امكانية
// اني اشيل الساعات واسوي حفظ, فيه حقل مكتوب فيه 0 اذا حذفته مايقبل اني
// احفظ»): an emptied basic of a recorded, not invoiced month, with the extra
// empty or 0, is a deletion through delete_equipment_card_month, sent before
// the page's one batch call; its note stays as the month's note without
// hours.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    out,
    {
      exports,
      Intl,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('operationsHours')
const plain = (value) => JSON.parse(JSON.stringify(value))

const slot = (patch = {}) => ({
  card_id: 'c1',
  slot_id: 's1',
  card_rate_unit: 'month',
  recorded: true,
  status: 'ready',
  display_status: 'ready',
  hours: 0,
  days: null,
  additional_hours: null,
  additional_days: null,
  note: null,
  pending_note: null,
  ...patch,
})
const draft = (basic, extra = '', note = '') => ({ basic, extra, note })

test('a recorded 0 emptied is a deletion, not an invalid row', () => {
  const row = slot({ hours: 0 })
  assert.equal(lib.slotClearsHours(row, draft('')), true)
  assert.equal(lib.slotClearsHours(row, draft('   ')), true)
  assert.equal(lib.slotDraftInvalid(row, draft('')), false)
  assert.equal(lib.slotSaveItem(row, draft('')), null)
})

test('a recorded figure emptied with the extra empty or 0 is a deletion', () => {
  const row = slot({ hours: 180, additional_hours: 0 })
  assert.equal(lib.slotClearsHours(row, draft('', '')), true)
  assert.equal(lib.slotClearsHours(row, draft('', '0')), true)
  assert.equal(lib.slotClearsHours(row, draft('', '0.00')), true)
  // A days unit the same way.
  const days = slot({ card_rate_unit: 'day', hours: 0, days: 20 })
  assert.equal(lib.slotClearsHours(days, draft('')), true)
  // A typed basic is no deletion.
  assert.equal(lib.slotClearsHours(row, draft('0')), false)
})

test('emptied with the extra above 0 is invalid, not a deletion', () => {
  const row = slot({ hours: 180, additional_hours: 10 })
  assert.equal(lib.slotClearsHours(row, draft('', '10')), false)
  assert.equal(lib.slotClearConflict(row, draft('', '10')), true)
  assert.equal(lib.slotDraftInvalid(row, draft('', '10')), true)
  assert.equal(lib.slotClearConflict(row, draft('180', '10')), false)
})

test('a row with no record and an empty basic is unchanged', () => {
  const row = slot({ recorded: false, status: null, display_status: 'pending', hours: null })
  assert.equal(lib.slotClearsHours(row, draft('')), false)
  assert.equal(lib.slotClearConflict(row, draft('', '5')), false)
  assert.equal(lib.slotDraftInvalid(row, draft('', '5')), false)
  assert.equal(lib.slotSaveItem(row, draft('')), null)
  // Its pending note path stays as it was.
  assert.deepEqual(plain(lib.slotSaveItem(row, draft('', '', 'لا يوجد كرت'))), {
    card_id: 'c1',
    hours: null,
    days: null,
    additional_hours: null,
    additional_days: null,
    note: 'لا يوجد كرت',
  })
})

test('an invoiced month never deletes', () => {
  const row = slot({ status: 'invoiced', display_status: 'invoiced', hours: 0 })
  assert.equal(lib.slotClearsHours(row, draft('')), false)
  assert.equal(lib.slotClearConflict(row, draft('', '3')), false)
  const plan = lib.hoursSavePlan([row], () => draft(''))
  assert.deepEqual(plain(plan), { deletions: [], items: [], changed: [] })
})

test('the plan: deletions apart, the note kept as a note without hours', () => {
  const cleared = slot({ card_id: 'a', slot_id: 'a', hours: 0, note: 'old' })
  const clearedNoNote = slot({ card_id: 'b', slot_id: 'b', hours: 50 })
  const typed = slot({ card_id: 'c', slot_id: 'c', hours: 100 })
  const untouched = slot({ card_id: 'd', slot_id: 'd', hours: 70 })
  const drafts = {
    a: draft('', '', '  لا يوجد كرت '),
    b: draft(''),
    c: draft('120'),
  }
  const plan = lib.hoursSavePlan(
    [cleared, clearedNoNote, typed, untouched],
    (row) => drafts[row.slot_id],
  )
  assert.deepEqual(plain(plan.deletions.map((row) => row.card_id)), ['a', 'b'])
  assert.deepEqual(plain(plan.changed.map((row) => row.card_id)), ['a', 'b', 'c'])
  assert.deepEqual(plain(plan.items), [
    {
      card_id: 'a',
      hours: null,
      days: null,
      additional_hours: null,
      additional_days: null,
      note: 'لا يوجد كرت',
    },
    {
      card_id: 'c',
      hours: 120,
      days: null,
      additional_hours: null,
      additional_days: null,
      note: null,
    },
  ])
})

test('the screen deletes first, one call per unit, then the batch', () => {
  const screen = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  const save = screen.slice(
    screen.indexOf('const save = async'),
    screen.indexOf('const saveNext'),
  )
  const del = save.indexOf('deleteEquipmentCardMonth(')
  const batch = save.indexOf('saveHoursMonth(')
  assert.ok(del > 0 && batch > del, 'the deletions come before the batch')
  assert.match(save, /for \(const row of deletions\)/)
  assert.match(save, /clearFailedText\(row, removed\.error\)/)
  assert.match(save, /opsHoursCleared/)
  assert.match(screen, /hoursSavePlan\(rows/)
  // The refusal is mapped, never the raw text.
  assert.match(screen, /cardMonthErrorText\(t, error\)/)
  assert.doesNotMatch(save, /error\.message/)
  const row = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(row, /opsHoursClearHint/)
  assert.match(row, /opsHoursClearConflict/)
})

test('the translations, Arabic and English, without hamza forms', () => {
  const file = read('src', 'i18n', 'translations.ts')
  for (const key of [
    'opsHoursCleared',
    'opsHoursClearHint',
    'opsHoursClearConflict',
    'opsHoursClearFailed',
  ]) {
    const lines = file.split('\n').filter((line) => line.includes(`    ${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]/, key)
  }
})
