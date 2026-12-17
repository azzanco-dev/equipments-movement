// «فاتورة جديدة», owner 2026-12-17: «في صفحة انشاء فاتورة المبيعات في صف
// المعدة اعرض الوحدة وسعر الوحدة». The pure rule (`invoiceUnitPrice`) and the
// read of the divisor; the screen's columns are pinned in
// tests/operationsCopyButtons.test.cjs.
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
  vm.runInNewContext(code, {
    exports,
    require: () => new Proxy({}, { get: () => () => undefined }),
    console,
  })
  return exports
}

const lib = loadLib('salesInvoices')
const row = (price, unit, std) => ({
  effective_client_price: price,
  effective_client_price_unit: unit,
  due_standard_hours: std,
})
const plain = (value) => JSON.parse(JSON.stringify(value))

test('the unit: the hour for an hour or month price, the day for a day or week price', () => {
  assert.equal(lib.invoiceUnitPrice(row(95, 'hour', 260)).unit, 'hour')
  assert.equal(lib.invoiceUnitPrice(row(12000, 'month', 260)).unit, 'hour')
  assert.equal(lib.invoiceUnitPrice(row(450, 'day', null)).unit, 'day')
  assert.equal(lib.invoiceUnitPrice(row(3000, 'week', null)).unit, 'day')
  assert.equal(lib.invoiceUnitPrice(row(1000, null, 260)).unit, null)
})

test('the unit price: as is, a month ÷ the standard hours, a week ÷ 7, two decimals', () => {
  assert.deepEqual(plain(lib.invoiceUnitPrice(row('95', 'hour', 260))), { unit: 'hour', price: 95 })
  assert.deepEqual(plain(lib.invoiceUnitPrice(row(450, 'day', null))), { unit: 'day', price: 450 })
  assert.deepEqual(plain(lib.invoiceUnitPrice(row(12000, 'month', '260'))), { unit: 'hour', price: 46.15 })
  assert.deepEqual(plain(lib.invoiceUnitPrice(row(12000, 'month', 312))), { unit: 'hour', price: 38.46 })
  assert.deepEqual(plain(lib.invoiceUnitPrice(row(3000, 'week', null))), { unit: 'day', price: 428.57 })
})

test('no unit price without a price, or a month price without standard hours', () => {
  assert.equal(lib.invoiceUnitPrice(row(null, 'month', 260)).price, null)
  assert.equal(lib.invoiceUnitPrice(row('', 'hour', 260)).price, null)
  assert.equal(lib.invoiceUnitPrice(row(12000, 'month', null)).price, null)
  assert.equal(lib.invoiceUnitPrice(row(12000, 'month', 0)).price, null)
})

test('a copy button beside the unit price copies the figure with two decimals', () => {
  const card = read('src', 'components', 'salesInvoices', 'InvoiceableMonthsCard.tsx')
  assert.match(card, /<Price value=\{unitPrice\.price\} \/>\s+<CopyButton\s+value=\{unitPrice\.price\.toFixed\(2\)\}\s+what=\{t\('copyWhatUnitPrice'\)\}/)
  const tr = read('src', 'i18n', 'translations.ts')
  assert.ok(tr.includes("copyWhatUnitPrice: 'سعر الوحدة',"))
  assert.ok(tr.includes("copyWhatUnitPrice: 'unit price',"))
})

test('the page reads the divisor of the client due and the words exist in both languages', () => {
  assert.match(read('src', 'lib', 'salesInvoicesData.ts'), /,client_due_total,due_standard_hours,/)
  const tr = read('src', 'i18n', 'translations.ts')
  for (const line of [
    "salesInvoiceRateUnit: 'الوحدة',",
    "salesInvoiceUnitPrice: 'سعر الوحدة',",
    "salesInvoiceUnitHour: 'ساعة',",
    "salesInvoiceUnitDay: 'يوم',",
    "salesInvoiceRateUnit: 'Unit',",
    "salesInvoiceUnitPrice: 'Unit price',",
  ])
    assert.ok(tr.includes(line), line)
})
