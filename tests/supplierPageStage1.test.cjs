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

// 2. The selection bar (decided 14-12; the frames `510:66741` / `510:66779` / `510:66817`).
test('the selection bar floats light blue over the last rows, before the pagination, with his text', () => {
  const source = screen()
  const bar = source.slice(source.indexOf('{/* The selection bar (owner 2026-12-14'), source.indexOf('<DataListPagination'))
  // Floating: a sticky zero-height holder above the safe area, the bar hanging from it.
  assert.match(bar, /className="pointer-events-none sticky z-20 flex h-0 justify-center"\s+style=\{\{ bottom: 'max\(1rem, env\(safe-area-inset-bottom\)\)' \}\}/)
  assert.match(bar, /pointer-events-auto absolute bottom-0 [^"]*rounded-xl border border-info bg-info-soft px-4 py-2\.5 shadow-xl/)
  // The phone keeps its last row reachable.
  assert.match(bar, /<div aria-hidden="true" className="h-24 md:hidden" \/>/)
  // His text, no «المحدد: …» line; the one-supplier line with the warning icon.
  assert.match(bar, /\{t\('supplierWaitSelectedTotal'\)\}[\s\S]*?<Price\s+value=\{summary\.total\}/)
  assert.match(bar, /\{mixed && \([\s\S]*?text-warning">\s+<AlertTriangle size=\{13\} aria-hidden="true" \/>\s+\{t\('supplierWaitPickOne'\)\}/)
  assert.doesNotMatch(source, /supplierWaitSelected'|<Notice/)
  // The four small buttons in the drawing's order; the register primary.
  const order = ["t('supplierWaitClearSelection')", "t('supplierWaitDeliver')", "t('supplierStmtPrint')", "t('supplierInvRegister')"].map((key) => bar.indexOf(key))
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), String(order))
  assert.equal((bar.match(/size="sm"/g) ?? []).length >= 6, true)
  assert.match(bar, /actions\.register === 'mixed' \? \(\s+<Button variant="primary" size="sm" disabled>/)
  // The pagination comes after the bar, so it stays usable.
  assert.ok(source.indexOf('data-selection-bar') < source.indexOf('<DataListPagination'))
  const tr = read('src', 'i18n', 'translations.ts')
  assert.match(tr, /supplierWaitSelectedTotal: 'الاجمالي قبل الضريبة',\n    supplierWaitPickOne: 'اختر معدات مورد واحد!',/)
  assert.match(tr, /supplierWaitSelectedTotal: 'Total before VAT',\n    supplierWaitPickOne: 'Select the units of one supplier!',/)
})

// 3. The page header as drawn (`498:53359`): the title and the description;
// the sidebar and the tab title stay «فواتير الموردين».
test('the page header reads «استحقاقات وفواتير الموردين» with the drawn description', () => {
  const source = screen()
  assert.match(source, /title=\{t\('supplierPageTitle'\)\}\s+description=\{t\('supplierInvoicesDesc'\)\}/)
  assert.match(source, /<AppLink href=\{SUPPLIER_INVOICE_NEW_PATH\}>/)
  const tr = read('src', 'i18n', 'translations.ts')
  assert.match(tr, /supplierPageTitle: 'استحقاقات وفواتير الموردين',/)
  assert.match(tr, /supplierInvoicesDesc: 'مستحقات معدات الموردين في الشهر بعد ما يضيف موظف التشغيل الساعات، وفواتيرهم وسدادها\.',/)
  assert.match(tr, /supplierPageTitle: 'Supplier dues and invoices',/)
  assert.match(read('src', 'App.tsx'), /'purchasing\/invoices': 'supplierInvoices',/)
})
