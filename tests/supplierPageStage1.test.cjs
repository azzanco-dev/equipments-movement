// The reworked supplier page, stage 1 (owner 2026-12-14, «ابني الجميع محليا»;
// the Figma section «4 · فواتير الموردين»): the parts that need no database
// change, built on the current page and its current readers.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const screen = () => read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')

// 1. «تحديد الكل» (approved 14-12 on `505:61592`).
test('the shared Checkbox has a real half state: the minus in the filled box', () => {
  const box = read('src', 'components', 'ui', 'Checkbox.tsx')
  assert.match(box, /import \{ Check, Minus \} from 'lucide-react'/)
  // Radix carries the state itself (aria-checked="mixed"); the look follows it.
  assert.match(
    box,
    /'data-\[state=indeterminate\]:border-primary data-\[state=indeterminate\]:bg-primary'/,
  )
  assert.match(box, /\{props\.checked === 'indeterminate' \? \(\s+<Minus/)
})

test('«تحديد الكل» ticks every tickable row of the filtered month, the first 500, and a second press clears', () => {
  const source = screen()
  assert.match(source, /const SELECT_ALL_LIMIT = 500/)
  const selectAll = source.slice(source.indexOf('const selectAll = async'), source.indexOf('const tickableOnPage'))
  // The list's own reader, under the month, the search and the filters, page 1 of 500.
  assert.match(selectAll, /fetchSupplierWaitingPage\(\{\s+monthStart: monthStartOf\(month\),\s+search: query\.search,\s+party: query\.party,\s+companyId: query\.company,\s+projectId: query\.project,/)
  assert.match(selectAll, /page: 1,\s+pageSize: SELECT_ALL_LIMIT,/)
  // Only the rows that can be ticked.
  assert.match(selectAll, /const tickable = page\.rows\.filter\(canSelect\)/)
  // More than 500: the capped toast; a failed read: the load error, nothing ticked.
  assert.match(selectAll, /if \(page\.count > page\.rows\.length\)\s+toast\(\{\s+title: t\('rentalUnitsSelectAllCapped'\)/)
  assert.match(selectAll, /catch \{\s+toast\(\{ title: t\('supplierWaitLoadError'\), tone: 'danger' \}\)/)
  // The header box: ticked, half or empty; the tooltip and the label «تحديد الكل».
  assert.match(source, /<Tooltip content=\{t\('selectAll'\)\}>\s+<Checkbox\s+aria-label=\{t\('selectAll'\)\}/)
  assert.match(source, /checked=\{allBox\}/)
  assert.match(source, /if \(allBox === true\) setSelected\(new Map\(\)\)\s+else void selectAll\(\)/)
  assert.match(source, /: 'indeterminate'/)
})
