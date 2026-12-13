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

test('the cell: the mark with the Saudi date and a menu, the button for purchasing.manage, else a dash', () => {
  const cell = read('src', 'components', 'supplierInvoices', 'DeliveredCell.tsx')
  assert.match(cell, /if \(row\.delivered_at\) \{/)
  assert.match(cell, /formatDate\(saudiDateKey\(row\.delivered_at\)\)/)
  assert.match(cell, /<Badge size="sm" tone="success" icon=\{<Check size=\{12\} aria-hidden="true" \/>\}>/)
  assert.match(cell, /t\('supplierDelivBy'\)\.replace\('\{name\}', row\.delivered_by_name\)/)
  // The undo only for purchasing.manage, through the screen's confirm.
  assert.match(cell, /\{canManage && \(\s+<>[\s\S]*?onSelect=\{\(\) => onUndo\(row\)\}/)
  assert.match(cell, /if \(canManage && canDeliver\(row\)\)/)
  assert.match(cell, /onClick=\{\(\) => onDeliver\(row\)\}/)
  assert.match(cell, /\{failed \? '؟' : '—'\}/)
})

test('the screen: the last column, the bar button before «طباعة مستخلص», the confirm, a reload after each write', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const columns: DataTableColumn'), screen.indexOf('const monthBar'))
  const keys = [...columns.matchAll(/key: '([a-z_]+)'/g)].map((m) => m[1])
  assert.equal(keys[keys.length - 1], 'delivered')
  assert.match(columns, /<DeliveredCell\s+row=\{row\}\s+canManage=\{canManage\}\s+failed=\{deliveriesFailed\}/)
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
    'supplierWaitDelivered', 'supplierDelivPressFor', 'supplierDelivMarkOf', 'supplierDelivBy',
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
