// «تم التسليم» on the supplier invoices' «بانتظار الفوترة» (owner 2026-12-13,
// «اخر عمود يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم»; the
// drawing 487:46209, «معتمد وطبق»; migration 0242): the last column in its
// three states, the bar's bulk action, the undo through the mark's menu and a
// confirm, the marks read beside the list with the presser's name, and a safe
// message for every token of the writer.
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
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports, Map, Set, Array, Object, JSON, Math, Number, String, Date, Intl, URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('supplierInvoices')
const row = (overrides = {}) => ({
  card_month_id: 'm1',
  supplier_invoice_id: null,
  blocked_reason: null,
  delivered_at: null,
  ...overrides,
})

test('the button: a row the «مستخلص» prints, not marked yet', () => {
  assert.equal(lib.canDeliver(row()), true)
  assert.equal(lib.canDeliver(row({ blocked_reason: 'additional_missing' })), true)
  for (const reason of ['not_approved', 'po_not_approved', 'no_timesheet', 'no_supplier_price'])
    assert.equal(lib.canDeliver(row({ blocked_reason: reason })), false, reason)
  assert.equal(lib.canDeliver(row({ delivered_at: '2026-12-13T08:00:00Z' })), false)
  assert.equal(lib.canDeliver(row({ supplier_invoice_id: 'i1' })), false)
  // The bar marks the ticked rows not marked yet.
  assert.deepEqual(
    [...lib.deliveryTargets([
      row({ card_month_id: 'a' }),
      row({ card_month_id: 'b', delivered_at: '2026-12-13T08:00:00Z' }),
      row({ card_month_id: 'c', blocked_reason: 'additional_missing' }),
    ])],
    ['a', 'c'],
  )
})

test('every token of set_card_month_supplier_delivered has its own safe message', () => {
  const sql = read('supabase', 'migrations', '20261213100000_0242_supplier_month_delivered.sql')
  const writer = sql.slice(sql.indexOf('CREATE FUNCTION public.set_card_month_supplier_delivered('))
  const raised = [...writer.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1])
  for (const token of [...raised, 'purchasing_manage_required'])
    assert.ok(lib.SUPPLIER_DELIVERED_ERROR_MESSAGES[token], token)
  const message = (text, code) => lib.supplierDeliveredErrorMessage({ message: text, code })
  assert.equal(message('card_month_not_deliverable'), 'supplierDelivErrNotDeliverable')
  assert.equal(message('card_month_supplier_invoiced'), 'supplierDelivErrInvoiced')
  assert.equal(message('card_month_owned'), 'supplierDelivErrOwned')
  assert.equal(message('card_month_no_supplier_po'), 'supplierDelivErrNoPo')
  assert.equal(message('card_month_not_found', 'P0002'), 'supplierDelivErrMonthGone')
  assert.equal(message('invalid_items'), 'supplierDelivErrItems')
  assert.equal(message('invalid_delivered'), 'supplierDelivErrItems')
  assert.equal(message('purchasing_manage_required', '42501'), 'supplierDelivErrManage')
  assert.equal(message('permission denied', '42501'), 'supplierDelivErrManage')
  assert.equal(message('something else'), 'supplierDelivFailed')
  assert.equal(lib.supplierDeliveredErrorMessage(null), 'supplierDelivFailed')
})

test('the data layer reads the marks beside the list, then the names, and writes through the function', () => {
  const source = read('src', 'lib', 'supplierInvoicesData.ts')
  const attach = source.slice(
    source.indexOf('export async function attachDeliveries'),
    source.indexOf('export async function setSupplierDelivered'),
  )
  assert.match(attach, /\.from\('card_month_supplier_deliveries'\)\s+\.select\('card_month_id,created_by,created_at'\)/)
  assert.match(attach, /\.from\('profile_names'\)\.select\('id,full_name'\)/)
  assert.doesNotMatch(attach, /\.(insert|update|upsert|delete|rpc)\(/)
  // A failed mark read does not fail the list; the column marks it.
  assert.match(source, /await attachDeliveries\(rows, signal\)[\s\S]*?deliveriesFailed = true/)
  const write = source.slice(source.indexOf('export async function setSupplierDelivered'))
  assert.match(write, /supabase\.rpc\('set_card_month_supplier_delivered', \{\s+p_month_ids: \[\.\.\.monthIds\],\s+p_delivered: delivered,/)
  // The list's reader is unchanged: the marks are not part of its select.
  const select = source.slice(source.indexOf('const WAITING_SELECT'))
  assert.doesNotMatch(select.slice(0, select.indexOf('\n\n')), /deliver/)
})

test('the mark column shows the state only; the three dots hold «تم التسليم» and the undo', () => {
  const cell = read('src', 'components', 'supplierInvoices', 'DeliveredCell.tsx')
  const mark = cell.slice(cell.indexOf('export function DeliveredMark'), cell.indexOf('export function DeliveredMenu'))
  assert.match(mark, /if \(!row\.delivered_at\)\s+return <span className="text-muted">\{failed \? '؟' : '—'\}<\/span>/)
  assert.match(mark, /formatDate\(saudiDateKey\(row\.delivered_at\)\)/)
  assert.match(mark, /tone="success"\s+icon=\{<Check size=\{12\} aria-hidden="true" \/>\}/)
  // No action in the mark: no button, no menu (owner «بدال زر تم التسليم خليه زر 3 نقاط»).
  assert.doesNotMatch(mark, /<Button|<button|DropdownMenu|onClick|onSelect/)
  const menu = cell.slice(cell.indexOf('export function DeliveredMenu'))
  assert.match(menu, /const deliver = canManage && canDeliver\(row\)/)
  assert.match(menu, /const undo = canManage && marked/)
  assert.match(menu, /if \(!deliver && !undo && !by\) return null/)
  assert.match(menu, /<IconButton\s+size="sm"\s+label=\{t\('supplierDelivOptionsFor'\)/)
  assert.match(menu, /icon=\{<MoreHorizontal size=\{16\} aria-hidden="true" \/>\}/)
  assert.match(menu, /\{deliver && \([\s\S]*?onSelect=\{\(\) => onDeliver\(row\)\}[\s\S]*?\{t\('supplierWaitDelivered'\)\}/)
  assert.match(menu, /t\('supplierDelivBy'\)\.replace\('\{name\}', by\)/)
  assert.match(menu, /\{undo && \([\s\S]*?onSelect=\{\(\) => onUndo\(row\)\}[\s\S]*?\{t\('supplierDelivUndo'\)\}/)
  assert.doesNotMatch(cell, /<Button\b/)
})

test('the screen: the last column, the bar button before «طباعة مستخلص», the confirm, a reload after each write', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const columns: DataTableColumn'), screen.indexOf('const monthBar'))
  const keys = [...columns.matchAll(/key: '([a-z_]+)'/g)].map((m) => m[1])
  assert.deepEqual(keys.slice(-2), ['delivered', 'actions'])
  assert.match(columns, /cell: \(row\) => <DeliveredMark row=\{row\} failed=\{deliveriesFailed\} \/>/)
  assert.match(columns, /header: <span className="sr-only">\{t\('actions'\)\}<\/span>/)
  assert.match(columns, /<DeliveredMenu\s+row=\{row\}\s+canManage=\{canManage\}/)
  const bar = screen.slice(screen.indexOf("{tab === 'waiting' && summary.count > 0 && ("))
  const button = bar.indexOf("{t('supplierWaitDelivered')}")
  assert.ok(button > 0 && button < bar.indexOf("{t('supplierStmtPrint')}"))
  assert.match(bar, /\{canManage &&\s+\(toDeliver\.length \? \(/)
  assert.match(bar, /onClick=\{\(\) => void deliver\(toDeliver\)\}/)
  assert.match(bar, /t\('supplierDelivNothing'\)/)
  assert.match(screen, /const toDeliver = deliveryTargets\(\[\.\.\.selected\.values\(\)\]\)/)
  assert.match(screen, /await setSupplierDelivered\(ids, true\)/)
  assert.match(screen, /await setSupplierDelivered\(\[undoRow\.card_month_id\], false\)/)
  const writes = screen.slice(screen.indexOf('const deliver = async'), screen.indexOf('const columns: DataTableColumn'))
  assert.equal((writes.match(/void fetchRows\(\)/g) ?? []).length, 2)
  assert.match(screen, /<ConfirmDialog\s+open=\{undoRow !== null\}/)
  assert.match(screen, /title=\{t\('supplierDelivUndoTitle'\)\}/)
  assert.match(screen, /confirmLabel=\{t\('supplierDelivUndoConfirm'\)\}/)
  assert.match(screen, /title: t\(supplierDeliveredErrorMessage\(error\)\)/)
})

test('Arabic and English keys together, his wording kept, no hamza alif in the new Arabic', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierWaitDelivered', 'supplierDelivOptionsFor', 'supplierDelivBy',
    'supplierDelivUndo', 'supplierDelivUndoTitle', 'supplierDelivUndoBody', 'supplierDelivUndoConfirm',
    'supplierDelivDone', 'supplierDelivUndone', 'supplierDelivNothing', 'supplierDelivFailed',
    'supplierDelivErrManage', 'supplierDelivErrItems', 'supplierDelivErrMonthGone', 'supplierDelivErrInvoiced',
    'supplierDelivErrOwned', 'supplierDelivErrNoPo', 'supplierDelivErrNotDeliverable',
  ]
  for (const key of keys) {
    const lines = tr.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]/, key)
  }
  assert.ok(tr.includes("supplierWaitDelivered: 'تم التسليم',"))
  assert.ok(tr.includes("supplierWaitDelivered: 'Delivered',"))
  for (const key of keys.filter((k) => k.startsWith('supplierDelivErr')))
    assert.ok(Object.values(lib.SUPPLIER_DELIVERED_ERROR_MESSAGES).includes(key), key)
})

// --- Full width without a sideways scroll (owner 2026-12-13, «في فواتير
// الموردين ابغى الجدول يكون كامل العرض بدون سكرول»). Measured in headless
// Chrome with the site's fonts and worst-case rows: the ten columns need
// 970 px against 976 at a 1280 window with the sidebar open (954 typical).
test('«بانتظار الفوترة» fits the content width: no fixed widths but the tick, wrapping cells, tight edge columns', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const columns: DataTableColumn'), screen.indexOf('const monthBar'))
  // Only the tick column has a width; none forces a minimum.
  assert.deepEqual([...columns.matchAll(/width: '([^']+)'/g)].map((m) => m[1]), ['2.5rem'])
  assert.doesNotMatch(columns, /min-w-|minWidth|truncate-safe|max-w-\[/)
  // The table keeps the shared wrapper: no min width, no own scroll box.
  const table = screen.slice(screen.indexOf('<DataTable\n          size="md"\n          columns={columns}'))
  const props = table.slice(0, table.indexOf('/>'))
  assert.doesNotMatch(props, /className=|min-w|overflow/)
  assert.match(props, /cellTextClassName="text-\[13px\]"\s+cellClassName="py-2"/)
  // Text that may be long wraps; amounts, the PO pill and the figures do not.
  assert.match(columns, /<span className="flex flex-col whitespace-normal text-start">\s+<UnitIdentityCell[\s\S]*?wrapType/)
  assert.match(columns, /key: 'project',[\s\S]*?className="flex flex-col whitespace-normal text-start"/)
  assert.match(columns, /canOpenPage=\{canOpenSalesInvoice\}\s+wrap\s+\/>/)
  assert.match(columns, /className="!whitespace-normal text-start"/)
  assert.match(screen, /<SupplierQuantity value=\{figures\.supplier\} days=\{figures\.days\} \/>\s+\{\(\(canManage && !row\.supplier_invoice_id\) \|\|/)
  // The edge columns: the tick without end padding, the mark and the dots tight.
  assert.match(columns, /width: '2\.5rem',[\s\S]*?className: 'pe-0',\s+headerClassName: 'pe-0',/)
  assert.match(columns, /key: 'delivered',[\s\S]*?className: 'pe-1',\s+headerClassName: 'pe-1',/)
  assert.match(columns, /key: 'actions',[\s\S]*?className: 'ps-1 pe-2',\s+headerClassName: 'ps-1 pe-2',/)
  // The shared parts wrap only where this table asks.
  const unit = read('src', 'components', 'sales', 'UnitIdentityCell.tsx')
  assert.match(unit, /wrapType\s+\? 'whitespace-normal text-xs text-muted'\s+: 'truncate-safe max-w-\[12rem\] text-xs text-muted'/)
  const badge = read('src', 'components', 'salesInvoices', 'SalesInvoiceNumberBadge.tsx')
  assert.match(badge, /className=\{wrap \? '!whitespace-normal text-start' : undefined\}/)
  assert.match(badge, /wrap = false/)
  const hours = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(hours, /<SalesInvoiceNumberBadge number=\{invoice\.number\} \/>/)
})

test('the «الفواتير» tab fits too: the supplier name and the months wrap instead of a 16rem cut', () => {
  const list = read('src', 'components', 'supplierInvoices', 'SupplierInvoicesList.tsx')
  const columns = list.slice(list.indexOf('const columns: DataTableColumn'), list.indexOf('const filtered'))
  assert.doesNotMatch(columns, /width: '|min-w-|truncate-safe|max-w-\[/)
  assert.match(columns, /<span className="whitespace-normal">\{partyNameOf\(row, t\)\}<\/span>/)
  assert.match(columns, /<span className="whitespace-normal">\s+\{invoiceMonthsRange\(row\.month_from, row\.month_to, lang\)\}/)
})
