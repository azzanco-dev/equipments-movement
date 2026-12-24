const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Owner 2026-12-24, «حل مشاكل الدروبداون», after the dropdown audit: the
// closed select shows its value on one line, the admin home's owner filter
// and the filters dialog's multi-selects apply on «تم», and a custom date
// range is one load for one period.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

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
