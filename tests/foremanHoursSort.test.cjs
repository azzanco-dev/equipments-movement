// The foremen's hours page sorts by column on the server (migration 0262,
// owner 2026-12-20, «فنبغى فرز للاعمدة»): «ترقيم الشركة» ascending by default.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const lib = read('src/lib/foremanHours.ts')
const data = read('src/lib/foremanHoursData.ts')
const screen = read('src/screens/operations/ForemanHoursScreen.tsx')

test('the sort keys are the four of foreman_hours_units, «ترقيم الشركة» first', () => {
  assert.match(lib, /FOREMAN_SORTS: readonly ForemanSort\[\] = \['company_number', 'code', 'plate', 'state'\]/)
  assert.match(lib, /FOREMAN_DEFAULT_SORT: ForemanSort = 'company_number'/)
})

test('the page reader sends p_sort and p_direction', () => {
  assert.match(data, /p_sort: input\.sort,\s*p_direction: input\.direction,/)
})

test('the sort lives in the URL and reloads the list', () => {
  assert.match(screen, /params\.get\('sort'\)/)
  assert.match(screen, /params\.get\('dir'\) === 'desc'/)
  assert.match(screen, /fetchForemanHoursUnits\(\{ \.\.\.filter, status, page, pageSize, sort, direction \}, signal\)/)
  assert.match(screen, /page, pageSize, sort, direction, startRows\]/)
})

test('the desktop heads of the unit, company number, plate and status sort; the phone has the sort menu', () => {
  for (const key of ['code', 'company_number', 'plate', 'state']) assert.ok(screen.includes(`{sortHead('${key}')}`), key)
  assert.match(screen, /<SortMenu\s+fields=\{sortFields\}/)
  assert.match(screen, /aria-sort=/)
})
