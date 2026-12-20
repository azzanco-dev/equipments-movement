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
  // The list's own reader (0245), under the month, the filters, the search
  // and the chip, page 1 of 500.
  assert.match(selectAll, /fetchSupplierDuesPage\(\s+\{\s+monthStart,\s+args,\s+search: list\.search,\s+tab: 'waiting',\s+chip,/)
  assert.match(selectAll, /page: 1,\s+pageSize: SELECT_ALL_LIMIT,/)
  // Only the rows that can be ticked (never a month with no hours record).
  assert.match(selectAll, /const tickable = page\.rows\.filter\(canSelectDue\)/)
  // More than 500: the capped toast; a failed read: the load error, nothing ticked.
  assert.match(selectAll, /if \(\(page\.count \?\? 0\) > page\.rows\.length\)\s+toast\(\{\s+title: t\('rentalUnitsSelectAllCapped'\)/)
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

// 4. The Excel export of both tabs (the dialogs `510:67131` / `510:68433`;
// «المحدد فقط» the proposal `510:68934`).
test('the export columns follow the drawing, less the ones whose data comes later', () => {
  const lib = read('src', 'lib', 'supplierInvoicesExport.ts')
  const keysOf = (body) => [...body.matchAll(/^\s+key: '(\w+)',$/gm)].map((m) => m[1])
  const unit = lib.slice(lib.indexOf('function unitColumns'), lib.indexOf('function followColumns'))
  const follow = lib.slice(lib.indexOf('function followColumns'), lib.indexOf('export function supplierWaitingExportColumns'))
  const waiting = lib.slice(lib.indexOf('export function supplierWaitingExportColumns'), lib.indexOf('export function supplierInvoicedExportColumns'))
  const invoiced = lib.slice(lib.indexOf('export function supplierInvoicedExportColumns'))
  assert.deepEqual(keysOf(unit), [
    'equipment_code', 'plate', 'type', 'supplier', 'client', 'project', 'po_number', 'month',
    'hours', 'additional', 'price', 'month_price', 'additional_price', 'month_additional_price',
    'rate_unit', 'due',
  ])
  // Stage 3 (0245): «ملاحظة التشغيل» joins «المتابعة» (`510:67131`).
  assert.deepEqual(keysOf(follow), ['sales_invoice', 'delivered_at', 'operations_note'])
  assert.deepEqual(keysOf(waiting), ['status'])
  // Stage 4 (0246): the payment group «السداد» closes «المفوتر» (`510:68433`).
  assert.deepEqual(keysOf(invoiced), [
    'invoice_number', 'invoice_date', 'invoice_subtotal', 'invoice_vat', 'invoice_total', 'invoice_supplier_amount',
    'payment_status', 'paid_on', 'hold_note',
  ])
  // 20 and 28 columns (stage 2 of the screens adds «سعر الشهر»; 0261 «ايجار
  // الاضافي» and «ايجار الشهر للاضافي», owner 2026-12-20); the basic ones
  // are the drawing's.
  assert.equal(keysOf(unit).length + keysOf(follow).length + keysOf(waiting).length, 20)
  assert.equal(keysOf(unit).length + keysOf(follow).length + keysOf(invoiced).length, 28)
  const mandatory = [...lib.matchAll(/key: '(\w+)',\s+mandatory: true,/g)].map((m) => m[1])
  assert.deepEqual(mandatory, ['equipment_code', 'supplier', 'month', 'due', 'invoice_number'])
  // The payment group has no list of hold reasons (a note only, owner
  // 2026-12-15). «سعر الشهر» (0244) is the month price the dues use, empty
  // without one; «سعر الايجار» is then the PO price.
  assert.doesNotMatch(lib, /key: '(paid_at|hold_reason\w*)'/)
  assert.match(lib, /key: 'month_price',[\s\S]*?row\.supplier_month_price_applied \? amount\(row\.supplier_price\) : null/)
  assert.match(lib, /key: 'price',[\s\S]*?amount\(row\.supplier_po_price \?\? row\.supplier_price\)/)
  // Numbers stay numbers; the two dates are days, no time.
  assert.match(lib, /key: 'delivered_at',[\s\S]*?formatDate\(saudiDateKey\(row\.delivered_at\)\)/)
  assert.match(lib, /key: 'invoice_date',[\s\S]*?formatDate\(row\.supplier_invoice_date\)/)
  assert.doesNotMatch(lib, /type: 'date'/)
  // The due is the reader's `due_amount`; a month with no hours record has
  // no figures and no due (its state still shows).
  assert.match(lib, /value: \(row\) => amount\(row\.due_amount\),/)
  assert.match(lib, /function figuresOf\(row: SupplierDuesRow\) \{\s+return row\.recorded \? rowFigures\(row as SupplierWaitingRow\) : null/)
  assert.match(lib, /value: \(row\) => figuresOf\(row\)\?\.supplier \?\? null,/)
})

test('the export reads the tab under its search and filters, and throws on any failed read', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  const block = data.slice(data.indexOf('// --- The Excel export'), data.indexOf('// --- The supplier filter of the dialog'))
  // The page's own reader (0245): the tab, the chip, the order; the delivery
  // mark and the sales invoice come with the row, so no second read.
  assert.match(block, /duesQuery\(request, \{ count: 'exact' \}\)\.select\('row_id'\)\.limit\(1\)/)
  // The export's pages keep their exact count (collectAllPages stops on it).
  assert.match(block, /fetchSupplierDuesPage\(\s+\{ \.\.\.request, page, pageSize \},\s+undefined,\s+\{ count: true \},\s+\)/)
  assert.match(block, /return \{ rows: result\.rows, total: result\.count \?\? 0 \}/)
  assert.doesNotMatch(block, /attachSalesInvoices|attachDeliveries|catch/)
  assert.match(block, /if \(error\) throw error/)
  const query = data.slice(data.indexOf('function duesQuery('), data.indexOf('function ordered'))
  // 0256: «المفوتر» and «نقدي» are both on a supplier invoice.
  assert.match(query, /\.eq\(\s+'supplier_invoiced',\s+request\.tab !== 'waiting',\s+\)/)

  const source = screen()
  assert.match(source, /<ExportDialog<SupplierDuesExportRow>/)
  assert.match(source, /fileTypes=\{EXCEL_ONLY\}/)
  assert.match(source, /collectAllPages<SupplierDuesExportRow>\(/)
  assert.match(source, /search: current \? list\.search : '',/)
  assert.match(source, /chip: current \? chip : 'all',/)
  // For every reader: the button is not gated by a permission.
  assert.match(source, /<Button\s+size="sm"\s+variant="outline"\s+icon=\{<Download size=\{14\} aria-hidden="true" \/>\}\s+onClick=\{\(\) => setExportOpen\(true\)\}/)
  // «المحدد فقط» only on «بانتظار الفوترة» with ticked rows, read by their ids.
  assert.match(source, /selectedOnly=\{\s+!payTab && selected\.size > 0/)
  assert.match(source, /await fetchSupplierDuesByMonthIds\(\s+monthStart,\s+ids\.slice\(0, maxRows\),/)
})

test('the export dialog takes «المحدد فقط» as an optional prop, passed by the supplier page alone', () => {
  const dialog = read('src', 'components', 'data-list', 'ExportDialog.tsx')
  assert.match(dialog, /selectedOnly\?: ExportSelectedOnlyOption<T>/)
  assert.match(dialog, /const useSelected = onlySelected && selectedCount > 0/)
  assert.match(dialog, /disabled=\{exporting \|\| useSelected\}/)
  assert.match(dialog, /\{useSelected \? t\('exportScopeOffSelected'\) : scopeNote\}/)
  assert.match(dialog, /useSelected && selectedOnly\s+\? await selectedOnly\.collectRows\(cap\)/)
  const passing = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(rel)
      else if (/\.tsx?$/.test(entry.name) && /selectedOnly=\{/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')))
        passing.push(rel.replace(/\\/g, '/'))
    }
  }
  walk('src')
  // 2026-12-16: the operating hours export passes it too.
  assert.deepEqual(passing.sort(), [
    'src/screens/operations/OperationsHoursHubScreen.tsx',
    'src/screens/purchasing/SupplierInvoicesScreen.tsx',
  ])
  const tr = read('src', 'i18n', 'translations.ts')
  for (const [ar, en] of [
    ["exportSelectedOnly: 'المحدد فقط ({count})',", "exportSelectedOnly: 'Selected only ({count})',"],
    ["supplierExportCode: 'رقم المعدة',", "supplierExportCode: 'Unit number',"],
    ["supplierExportDue: 'المستحق قبل الضريبة',", "supplierExportDue: 'Due before VAT',"],
    ["supplierExportInvSupplierAmount: 'مبلغ الفاتورة الاجمالي',", "supplierExportInvSupplierAmount: 'Invoice total amount',"],
  ]) {
    assert.ok(tr.includes(ar), ar)
    assert.ok(tr.includes(en), en)
  }
})
