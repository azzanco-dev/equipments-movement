const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// The foremen's hours save a row when he leaves its field (owner
// 2026-12-20, «يحفظ لما يطلع من الخانة اعتمدها»): no send bar, one item per
// save, one save at a time per row, a mark at the row's end with a retry.
const ROOT = path.join(__dirname, '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')
const SCREEN = read('src/screens/operations/ForemanHoursScreen.tsx')

function loadModule(relative, cache = new Map()) {
  const file = path.join(ROOT, 'src', `${relative}.ts`)
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file, exports)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'es2020' },
  }).outputText
  const localRequire = (specifier) => {
    if (!specifier.startsWith('@/')) throw new Error(`Unexpected import ${specifier}`)
    return loadModule(specifier.slice(2), cache)
  }
  vm.runInNewContext(code, { exports, require: localRequire }, { filename: file })
  return exports
}

const body = (name) => {
  const start = SCREEN.indexOf(name)
  assert.ok(start >= 0, name)
  return SCREEN.slice(start, SCREEN.indexOf('\n  }\n', start))
}

test('the autosave item: a changed, valid row only', () => {
  const lib = loadModule('lib/foremanHours')
  const base = {
    card_id: 'c1', month: '2026-11-01', month_id: null, updated_at: null,
    foreman_status: 'pending', hours: null, days: null, additional_hours: null,
    additional_days: null, note: null, foreman_hours: null, foreman_days: null,
    foreman_additional_hours: null, foreman_additional_days: null, return_reason: null,
    card_rate_unit: 'month', equipment_code: 'A1',
  }
  // Empty and was empty: nothing.
  assert.equal(lib.foremanAutosaveItem(base, { basic: '', extra: '', note: '' }), null)
  // A first figure saves, without a timestamp (no record yet).
  const first = lib.foremanAutosaveItem(base, { basic: '220', extra: '', note: '' })
  assert.equal(first.hours, 220)
  assert.equal(first.expected_updated_at, null)
  // Only an extra: the basic is required, nothing is saved.
  assert.equal(lib.foremanAutosaveItem(base, { basic: '', extra: '10', note: '' }), null)
  // A saved row left unchanged saves nothing, a returned one included.
  const saved = { ...base, month_id: 'm1', updated_at: '2026-12-20T08:00:00+00:00', foreman_status: 'review', hours: 220 }
  assert.equal(lib.foremanAutosaveItem(saved, lib.foremanInitialDraft(saved)), null)
  const returned = { ...saved, foreman_status: 'returned', return_reason: 'x' }
  assert.equal(lib.foremanRowChanged(returned, lib.foremanInitialDraft(returned)), false)
  assert.equal(lib.foremanAutosaveItem(returned, lib.foremanInitialDraft(returned)), null)
  // A change saves with the timestamp the page read.
  const changed = lib.foremanAutosaveItem(saved, { basic: '230', extra: '', note: '' })
  assert.equal(changed.hours, 230)
  assert.equal(changed.expected_updated_at, '2026-12-20T08:00:00+00:00')
  // A note change alone saves.
  assert.ok(lib.foremanAutosaveItem(saved, { basic: '220', extra: '', note: 'مطر' }))
  // An invalid figure or an approved month never saves.
  assert.equal(lib.foremanAutosaveItem(saved, { basic: 'abc', extra: '', note: '' }), null)
  assert.equal(lib.foremanAutosaveItem({ ...saved, foreman_status: 'approved' }, { basic: '1', extra: '', note: '' }), null)
  // The row's month key, and the refusals whose retry reads the row again.
  assert.equal(lib.foremanRowMonthKey(base), '2026-11')
  assert.ok(lib.foremanErrorNeedsReload('foremanHoursErrChanged'))
  assert.ok(lib.foremanErrorNeedsReload('foremanHoursErrApproved'))
  assert.ok(!lib.foremanErrorNeedsReload('foremanHoursErrSave'))
})

test('leaving a figure field (blur or Enter) or the note «تم» saves the row', () => {
  const input = SCREEN.slice(SCREEN.indexOf('function FigureInput('), SCREEN.indexOf('function RowSaveStatus('))
  assert.match(input, /onBlur=\{onCommit\}/)
  assert.match(input, /event\.key === 'Enter'[\s\S]*onCommit\(\)/)
  // Every figure field and the note carry it, on the card and on the table.
  assert.equal((SCREEN.match(/onCommit=\{onCommit\}/g) ?? []).length, 5)
  assert.match(SCREEN, /onDraft\(\{ note: text \}\)\s+setOpen\(false\)\s+onCommit\(\)/)
  assert.match(SCREEN, /onCommit=\{\(\) => void saveRow\(row\.card_id\)\}/)
  assert.match(SCREEN, /onCommit=\{\(cardId\) => void saveRow\(cardId\)\}/)
})

test('one item per save, one save at a time per row, the row read again', () => {
  const save = body('const saveRow = async')
  assert.match(save, /saveForemanHours\(foremanRowMonthKey\(row\), \[item\]\)/)
  assert.doesNotMatch(SCREEN, /saveForemanHours\(month, items\)/)
  // A leave during a save queues one more, run after the first returns.
  assert.match(save, /if \(inFlight\.current\.has\(cardId\)\) \{\s+again\.current\.add\(cardId\)\s+return/)
  assert.match(save, /if \(again\.current\.delete\(cardId\)\) void saveRow\(cardId\)/)
  // Only a changed, valid row.
  assert.match(save, /foremanAutosaveItem\(row, draft\)/)
  // After a save: the row read again (its updated_at), the counts re-read.
  assert.match(save, /fetchForemanHoursRow\(row\)/)
  assert.match(save, /replaceRow\(fresh\)/)
  assert.match(save, /refreshCounts\(\)/)
  assert.doesNotMatch(save, /\bload\(/)
  // A failure is the row's own, mapped, with its code.
  assert.match(save, /kind: 'failed'/)
  assert.match(save, /foremanHoursErrorMessage\(result\.error\)/)
})

test('no send bar; a save mark at the row end with a retry', () => {
  assert.doesNotMatch(SCREEN, /foremanHoursSend|foremanHoursReadyToSend|foremanHoursFixFigures|foremanHoursSent/)
  assert.doesNotMatch(SCREEN, /fixed inset-x-0 bottom-0/)
  assert.doesNotMatch(SCREEN, /<Send /)
  // The mark: saving, «حُفظت», failed with a retry; on the card and the table.
  const mark = SCREEN.slice(SCREEN.indexOf('function RowSaveStatus('), SCREEN.indexOf('function NoteControl('))
  assert.match(mark, /t\('foremanHoursRowSaving'\)/)
  assert.match(mark, /t\('foremanHoursRowSaved'\)/)
  assert.match(mark, /text-danger/)
  assert.match(mark, /onClick=\{onRetry\}/)
  assert.equal((SCREEN.match(/<RowSaveStatus save=\{save\} code=\{row\.equipment_code\} onRetry=\{onRetry\} \/>/g) ?? []).length, 2)
  assert.match(SCREEN, /onRetry=\{\(\) => void retryRow\(row\.card_id\)\}/)
  // A retry after a stale refusal reads the row again; else it saves again.
  const retry = body('const retryRow = async')
  assert.match(retry, /if \(!failed\.reload\) \{\s+void saveRow\(cardId\)/)
  assert.match(retry, /fetchForemanHoursRow\(row\)/)
  // A row saving or failed warns before the page is left.
  assert.match(SCREEN, /addEventListener\('beforeunload', warn\)/)
})

test('the new keys exist in both languages, the Arabic without hamza on alif', () => {
  const tr = read('src/i18n/translations.ts')
  for (const key of [
    'foremanHoursRowSaving',
    'foremanHoursRowSaved',
    'foremanHoursRowRetryOf',
    'foremanHoursRowReload',
    'foremanHoursRowReloadOf',
    'foremanHoursRowReloadError',
  ])
    assert.equal((tr.match(new RegExp(`^\\s+${key}:`, 'gm')) ?? []).length, 2, key)
  assert.match(tr, /foremanHoursRowSaved: 'حُفظت'/)
  assert.match(tr, /foremanHoursErrSave: 'تعذر الحفظ، حاول مرة اخرى'/)
  for (const key of ['foremanHoursReadyToSend', 'foremanHoursSend', 'foremanHoursSent', 'foremanHoursFixFigures'])
    assert.doesNotMatch(tr, new RegExp(`^\\s+${key}:`, 'm'), key)
  const ar = tr.slice(tr.indexOf('foremanHoursRowSaving'), tr.indexOf('foremanHoursColUnit'))
  assert.doesNotMatch(ar, /[أإآ]|يرجى|بنجاح|تم /)
})
