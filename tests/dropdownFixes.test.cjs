const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-24, «حل مشاكل الدروبداون», after the dropdown audit: the
// closed select shows its value on one line, the admin home's owner filter
// and the filters dialog's multi-selects apply on «تم», and a custom date
// range is one load for one period.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

function loadCalendar() {
  const code = ts.transpileModule(read('src', 'lib', 'calendar.ts'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports })
  return exports
}

test('the closed select never inherits the open list wrapping', () => {
  const source = read('src', 'components', 'ui', 'Select.tsx')
  // Radix copies ItemText's children into the trigger, so ItemText holds the
  // bare label and the wrapping class sits outside it.
  assert.match(
    source,
    /<span className="block min-w-0 whitespace-normal break-words text-start">\s*<RadixSelect\.ItemText>\{option\.label\}<\/RadixSelect\.ItemText>\s*<\/span>/,
  )
  assert.doesNotMatch(source, /<RadixSelect\.ItemText>\s*<span/)
  // the trigger keeps one line with «…»
  assert.match(
    source,
    /<span className="min-w-0 truncate-safe" title=\{triggerTitle\}>\s*<RadixSelect\.Value/,
  )
  const css = read('src', 'index.css')
  assert.match(css, /\.truncate-safe \{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/)
})

test('the admin home owner filter applies on «تم»', () => {
  const source = read('src', 'components', 'admin-home', 'OwnerFilter.tsx')
  assert.match(source, /<MultiSelect[\s\S]*?applyOnDone\s*\/>/)
  // every card of the home goes through it, none renders its own
  for (const card of [
    'AvailableCard',
    'AvailabilityCard',
    'AvailabilitySection',
    'EntriesCard',
    'FleetStateSection',
    'WorkshopCard',
    'WorkshopPurposeCard',
  ]) {
    const file = read('src', 'components', 'admin-home', `${card}.tsx`)
    assert.match(file, /<(Home|Fleet)?OwnerFilter\b/, card)
    assert.doesNotMatch(file, /<MultiSelect\b/, card)
  }
})

test('the filters dialog multi-selects apply on their own «تم»', () => {
  const bar = read('src', 'components', 'data-list', 'FilterBar.tsx')
  assert.match(bar, /<AsyncMultiSelect[^>]*?size="sm"[\s\S]*?applyOnDone[\s\S]*?\/>/)
  assert.match(
    bar,
    /<MultiSelect\s+id=\{wiring\.id\}[\s\S]*?applyOnDone[\s\S]*?onValueChange=\{\(next\) => applyMany\(field, next\)\}/,
  )
  // the dialog's own «تم» still only closes it
  const dialog = read('src', 'components', 'data-list', 'FilterDialog.tsx')
  assert.match(dialog, /onClick=\{\(\) => onOpenChange\(false\)\}\s*>\s*\{t\('filterDialogDone'\)\}/)
})

test('a custom range is ready once both ends are picked, or both cleared', () => {
  const { customRangeReady } = loadCalendar()
  const set = (...ends) => new Set(ends)
  const both = { from: '2026-10-01', to: '2026-10-20' }
  assert.equal(customRangeReady({ from: '2026-10-01', to: '' }, set('from')), false)
  assert.equal(customRangeReady({ from: '', to: '2026-10-20' }, set('to')), false)
  // a range already whole, one end changed: waits for the other end
  assert.equal(customRangeReady(both, set('from')), false)
  assert.equal(customRangeReady(both, set('to')), false)
  assert.equal(customRangeReady(both, set('from', 'to')), true)
  assert.equal(customRangeReady({ from: '', to: '' }, set('to')), true)
})

test('the custom range holds a lone end and gives it on unmount', () => {
  const source = read('src', 'components', 'ui', 'DateRangeFilter.tsx')
  assert.match(source, /picked\.current\.add\(end\)/)
  assert.match(
    source,
    /if \(customRangeReady\(next, picked\.current\)\) \{[\s\S]*?onChange\(\{ preset: 'custom', \.\.\.next \}\)\s*\} else setDraft\(next\)/,
  )
  assert.match(source, /if \(held\) onChangeRef\.current\(\{ preset: 'custom', \.\.\.held \}\)/)
  // the pickers show the held range
  assert.match(source, /value=\{range\.from\}/)
  assert.match(source, /value=\{range\.to\}/)
  // a month preset still applies at once
  assert.match(
    source,
    /const \{ from, to \} = saudiMonthKeys\(MONTH_PRESET_BACK\[next\], today\)\s*onChange\(\{ preset: next, from, to \}\)/,
  )
})
