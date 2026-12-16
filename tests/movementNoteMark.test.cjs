// The movement-note mark (owner 2026-12-16, «في العقود والكروت وpo الموردين
// ابغى تظهر علامة تعجب رمادية في حال فيه ملاحظة في الدخولية او الخروجية,
// ويظهر بالhover»): the pure matcher of src/lib/movementNotes.ts, the read
// beside the lists (no migration), the neutral mark and the screens that show
// it.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadNotes() {
  const code = ts.transpileModule(read('src', 'lib', 'movementNotes.ts'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, Date, Number })
  return exports
}

const lib = loadNotes()

const LOGS = [
  { id: 'e1', equipment_id: 'u1', movement_type: 'entry', recorded_at: '2026-12-01T05:00:00+00:00', notes: 'دخلت بدون مفتاح' },
  { id: 'x1', equipment_id: 'u1', movement_type: 'exit', recorded_at: '2026-12-10T08:30:00+00:00', notes: 'خرجت للصيانة' },
  { id: 'e2', equipment_id: 'u2', movement_type: 'entry', recorded_at: '2026-12-02T05:00:00+00:00', notes: '   \n ' },
  { id: 'x2', equipment_id: 'u2', movement_type: 'exit', recorded_at: '2026-12-11T08:30:00+00:00', notes: 'ملاحظة' },
]

test('the entry note by the entry id, the exit note by unit and time', () => {
  const notes = lib.matchMovementNotes(
    [
      // exit_at in another offset: the same instant, compared as a time.
      { key: 'c1', equipmentId: 'u1', entryLogId: 'e1', exitAt: '2026-12-10T11:30:00+03:00' },
    ],
    LOGS,
  )
  assert.deepEqual({ ...notes.get('c1') }, {
    entry: 'دخلت بدون مفتاح',
    exit: 'خرجت للصيانة',
  })
})

test('whitespace is no note; a visit with none is left out', () => {
  const notes = lib.matchMovementNotes(
    [
      { key: 'c2', equipmentId: 'u2', entryLogId: 'e2', exitAt: null },
      { key: 'c3', equipmentId: 'u3', entryLogId: 'e9', exitAt: null },
    ],
    LOGS,
  )
  assert.equal(notes.has('c2'), false)
  assert.equal(notes.has('c3'), false)
  assert.equal(lib.cleanMovementNote('  '), null)
  assert.equal(lib.cleanMovementNote(' a '), ' a ')
  assert.equal(lib.hasMovementNotes({ entry: null, exit: null }), false)
})

test('no cross-unit match, and an open visit has no exit note', () => {
  const notes = lib.matchMovementNotes(
    [
      // Unit u3 at the very instant of u1's exit, and u1's entry id given to
      // another unit: neither matches.
      { key: 'a', equipmentId: 'u3', entryLogId: 'e1', exitAt: '2026-12-10T08:30:00Z' },
      // Still inside: only the entry note.
      { key: 'b', equipmentId: 'u1', entryLogId: 'e1', exitAt: null },
      // Another exit time of the same unit: no exit note.
      { key: 'c', equipmentId: 'u2', entryLogId: null, exitAt: '2026-12-11T08:31:00Z' },
    ],
    LOGS,
  )
  assert.equal(notes.has('a'), false)
  assert.deepEqual({ ...notes.get('b') }, { entry: 'دخلت بدون مفتاح', exit: null })
  assert.equal(notes.has('c'), false)
  assert.deepEqual(
    [...lib.movementNoteUnitIds([
      { key: 'a', equipmentId: 'u2', entryLogId: 'e2', exitAt: null },
      { key: 'b', equipmentId: 'u1', entryLogId: null, exitAt: '2026-12-10T08:30:00Z' },
      { key: 'c', equipmentId: 'u1', entryLogId: 'e1', exitAt: null },
    ])],
    ['u1', 'u2'],
  )
})

test('the read: one select of site notes beside the list, no migration', () => {
  const data = read('src', 'lib', 'movementNotesData.ts')
  assert.match(data, /'id,equipment_id,movement_type,recorded_at,notes'/)
  assert.match(data, /\.from\('entry_exit_logs'\)/)
  assert.match(data, /\.in\('equipment_id', ids\)/)
  assert.match(data, /\.eq\('movement_context', 'site'\)/)
  assert.match(data, /\.not\('notes', 'is', null\)/)
  assert.match(data, /unwrapRows<MovementNoteLog>/)
  assert.match(data, /\.from\('sales_equipment_cards'\)/)
  assert.match(data, /'card_id,equipment_id,entry_log_id,exit_at'/)
  // A failed read is no mark and a stale answer is dropped.
  const hooks = read('src', 'components', 'movement', 'useMovementNotes.ts')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
  assert.match(hooks, /new AbortController\(\)/)
  assert.match(hooks, /\.catch\(\(\) => \{/)
  assert.doesNotMatch(hooks, /toast|ErrorState/)
})

test('the mark is neutral, a tooltip and a popover, with both lines', () => {
  const mark = read('src', 'components', 'movement', 'MovementNoteMark.tsx')
  assert.match(mark, /<Tooltip content=\{content\}>/)
  assert.match(mark, /<PopoverTrigger asChild>/)
  assert.match(mark, /aria-label=\{spoken\}/)
  assert.match(mark, /t\('movementNoteEntry'\)/)
  assert.match(mark, /t\('movementNoteExit'\)/)
  // The ring is the grey of the «!» (`text-muted`), not the faint border colour
  // (owner 2026-12-16, «مو واضحة»), on the soft neutral fill, at 16 px.
  assert.match(mark, /className="fill-surface-hover"\s+stroke="currentColor"\s+strokeWidth="1\.25"/)
  assert.match(mark, /width="16"\s+height="16"\s+viewBox="0 0 14 14"/)
  assert.doesNotMatch(mark, /stroke-border/)
  assert.doesNotMatch(mark, /#[0-9a-f]{3,6}\b|warning|danger|(gray|slate|zinc)-\d/i)
  assert.match(mark, /if \(!entry && !exit\) return null/)
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /movementNoteEntry: 'ملاحظة الدخولية'/)
  assert.match(translations, /movementNoteExit: 'ملاحظة الخروجية'/)
  assert.match(translations, /movementNoteMarkLabel: 'ملاحظة على الحركة'/)
  assert.match(translations, /movementNoteEntry: 'Entry note'/)
  assert.match(translations, /movementNoteExit: 'Exit note'/)
})

test('every screen of contracts, cards and supplier POs shows the mark', () => {
  // The wide card: after each date from lg, after the unit below lg.
  const wide = read('src', 'components', 'sales', 'UnitWideCard.tsx')
  assert.match(wide, /<MovementNoteMark notes=\{notes\} show="entry" \/>/)
  assert.match(wide, /<MovementNoteMark notes=\{notes\} show="exit" \/>/)
  assert.match(wide, /<MovementNoteMark notes=\{notes\} \/>/)
  // «عقود التاجير» › «حسب المعدات» and «كروت المعدات».
  for (const file of ['RentalUnitsList.tsx', 'OperationsCardsList.tsx']) {
    const list = read('src', 'components', 'sales', file)
    assert.match(list, /useMovementNotes\(loading \? \[\] : cardRowNoteVisits\(rows\)\)/, file)
    assert.match(list, /notes=\{notes(\.get\(row\.card_id\) \?\? null)?\}/, file)
  }
  const sales = read('src', 'lib', 'salesData.ts')
  for (const name of ['RENTAL_UNITS_SELECT', 'OPERATIONS_CARDS_SELECT']) {
    const select = new RegExp(`${name} =\\s+'([^']+)'`).exec(sales)[1].split(',')
    assert.ok(select.includes('entry_log_id') && select.includes('exit_at'), name)
  }
  // The card page: after the entry and the exit dates.
  const card = read('src', 'screens', 'sales', 'EquipmentCardDetail.tsx')
  assert.match(card, /useMovementNotes\(/)
  assert.match(card, /<MovementNoteMark notes=\{notes\} show=\{which\} \/>/)
  // The lines by card: the contract page, the supplier PO page, the two
  // panels of the lists and «حسب المعدات» of the PO list.
  for (const parts of [
    ['src', 'screens', 'sales', 'ClientPoDetail.tsx'],
    ['src', 'screens', 'purchasing', 'SupplierPoDetail.tsx'],
    ['src', 'components', 'sales', 'ClientPoLinesPanel.tsx'],
    ['src', 'components', 'purchasing', 'SupplierPoLinesPanel.tsx'],
    ['src', 'screens', 'purchasing', 'PoUnitsList.tsx'],
  ]) {
    const source = read(...parts)
    assert.match(source, /useCardMovementNotes\(/, parts.at(-1))
    assert.match(source, /<MovementNoteMark/, parts.at(-1))
  }
  const purchasing = read('src', 'lib', 'purchasingData.ts')
  assert.match(purchasing, /PO_UNITS_SELECT =\s+'[^']*,equipment_card_id'/)
})
