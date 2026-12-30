const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-24, «حل مشاكل الدروبداون», after the dropdown audit: the
// closed select shows its value on one line, the admin home's owner filter
// applies on its «تم», and a custom date range is one load for one period.
// Then «مرات يكون فيه nested تم, خلي الفلتر على اخر تم»: the filters dialog
// holds every change as a draft and applies it on its own «تم».

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

function load(...parts) {
  const code = ts.transpileModule(read(...parts), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports })
  return exports
}
const loadCalendar = () => load('src', 'lib', 'calendar.ts')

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
  // The takween branch (owner 2026-12-30): the home's cards have no owner
  // filter; only the fleet tables keep theirs. None renders its own.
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
    if (card === 'FleetStateSection')
      assert.match(file, /<FleetOwnerFilter\b/, card)
    else assert.doesNotMatch(file, /<(Home|Fleet)?OwnerFilter\b/, card)
    assert.doesNotMatch(file, /<MultiSelect\b/, card)
  }
})

test('the filters dialog holds a draft and applies it on its «تم»', () => {
  const dialog = read('src', 'components', 'data-list', 'FilterDialog.tsx')
  // the draft starts from the applied filters each time the dialog opens
  assert.match(dialog, /if \(open !== wasOpen\) \{\s*setWasOpen\(open\)\s*setDraft\(open \? filters : null\)\s*\}/)
  assert.match(dialog, /const shown = draft \?\? filters/)
  assert.match(dialog, /const dirty = !sameListFilters\(shown, filters\)/)
  // «تم» gives the whole draft once, then closes
  assert.match(dialog, /const apply = \(\) => \{\s*if \(dirty\) onChange\(shown\)\s*setDraft\(null\)\s*onOpenChange\(false\)\s*\}/)
  assert.match(dialog, /variant=\{dirty \? 'primary' : 'outline'\}\s*size="sm"\s*onClick=\{apply\}\s*>\s*\{t\('filterDialogDone'\)\}/)
  // X, a press outside or Escape drops it
  assert.match(dialog, /onOpenChange=\{\(next\) => \{[\s\S]*?if \(!next\) setDraft\(null\)\s*onOpenChange\(next\)/)
  // «مسح الكل» empties the draft, the fields read and write the draft
  assert.match(dialog, /onClick=\{\(\) => setDraft\(\[\]\)\}/)
  assert.match(dialog, /<FilterBar\s+fields=\{fields\}\s+filters=\{shown\}\s+onChange=\{setDraft\}/)
  assert.doesNotMatch(dialog, /onChange\(\[\]\)/)
  // the button outside counts the applied filters
  const button = read('src', 'components', 'data-list', 'FilterButton.tsx')
  assert.match(button, /countActiveFilters\(filters\)/)
})

test('inside the dialog a tick, a date or a letter goes straight to the draft', () => {
  const bar = read('src', 'components', 'data-list', 'FilterBar.tsx')
  // as a prop (a comment may still name it)
  assert.doesNotMatch(bar, /\n\s*applyOnDone\b/)
  assert.doesNotMatch(bar, /TEXT_DEBOUNCE_MS/)
  assert.match(bar, /onChange=\{\(event\) => onCommit\(event\.target\.value\)\}/)
  assert.match(bar, /<DateRangeFilter[\s\S]*?holdCustomEdit=\{false\}/)
  // a field hidden by the draft drops its value in the draft too
  assert.match(bar, /const result = withoutHiddenFilters\(changed, fields\)/)
})

test('two filter lists are the same whatever their order or ids', () => {
  const { sameListFilters } = load('src', 'components', 'data-list', 'listFilterState.ts')
  const a = { id: '1', field: 'owner', operator: 'in', value: 'a,b' }
  const b = { id: '2', field: 'date', operator: 'between', value: '2026-10-01', valueTo: '2026-10-20' }
  assert.equal(sameListFilters([a, b], [{ ...b, id: 'x' }, { ...a, id: 'y' }]), true)
  assert.equal(sameListFilters([a], [{ ...a, value: 'a' }]), false)
  assert.equal(sameListFilters([b], [{ ...b, valueTo: '2026-10-21' }]), false)
  assert.equal(sameListFilters([], []), true)
  assert.equal(sameListFilters([a], []), false)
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
    /if \(!holdCustomEdit \|\| customRangeReady\(next, picked\.current\)\) \{[\s\S]*?onChange\(\{ preset: 'custom', \.\.\.next \}\)\s*\} else setDraft\(next\)/,
  )
  assert.match(source, /holdCustomEdit = true/)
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

test('the documents list custom period is one load for one period', () => {
  const source = read('src', 'components', 'equipment', 'documents', 'DocumentPeriodFilter.tsx')
  assert.match(source, /const custom = draft \?\? applied/)
  assert.match(source, /picked\.current\.add\(end\)\s*if \(customRangeReady\(next, picked\.current\)\) give\(next\)\s*else setDraft\(next\)/)
  // closing the popover gives a held end; opening starts afresh
  assert.match(source, /if \(!next && draft\) give\(draft\)/)
  assert.match(source, /<Popover open=\{open\} onOpenChange=\{openChange\}>/)
  assert.match(source, /onChange=\{\(from\) => setCustomEnd\('from', from\)\}/)
  assert.match(source, /onChange=\{\(to\) => setCustomEnd\('to', to\)\}/)
  // a ready period still applies at once and drops a held edit
  assert.match(source, /setDraft\(null\)\s*picked\.current = new Set\(\)\s*onChange\(next\)\s*setOpen\(false\)/)
})
