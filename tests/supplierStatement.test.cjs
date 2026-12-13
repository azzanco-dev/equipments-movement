// «بانتظار الفوترة», owner 2026-12-13: the column «فاتورة المبيعات» (the
// client's invoice number, a link to its page for whoever opens it) and
// «طباعة مستخلص» (the ticked units of ONE supplier on a PDF). The pure rules
// (which rows tick, the two actions, the statement's rows and totals, the
// file name), the read-only data layer, the sheet's content (nothing of the
// client on it), the screen's wiring and the copy.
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
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      Map,
      Set,
      Array,
      Object,
      JSON,
      Math,
      Number,
      String,
      Date,
      Intl,
      URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLib('supplierInvoices')

/** A waiting row: an hourly unit of one supplier, ready, 200 h + 10 h. */
function row(overrides = {}) {
  return {
    card_month_id: 'm1',
    lessor_id: 'L1',
    owner_class: null,
    party_name: 'مورد',
    equipment_code: 'S101',
    equipment_type: 'حفار',
    equipment_plate_number: '1128-XVV',
    equipment_chassis_number: 'CH-9',
    status: 'invoiced',
    supplier_invoice_id: null,
    blocked_reason: null,
    supplier_rate_unit: 'month',
    hours: '230',
    additional_hours: '12',
    days: null,
    additional_days: null,
    supplier_hours: '200',
    supplier_additional_hours: '10',
    supplier_days: null,
    supplier_additional_days: null,
    supplier_received_hours: null,
    supplier_received_additional_hours: null,
    supplier_due_basic: '10000.00',
    supplier_due_additional: '500.00',
    supplier_due_total: '10500.00',
    ...overrides,
  }
}

// --- Which rows tick --------------------------------------------------------------------

test('a row ticks when ready or waiting only for the additional amount', () => {
  assert.equal(lib.canSelect(row()), true)
  assert.equal(lib.canSelect(row({ blocked_reason: 'additional_missing' })), true)
  for (const reason of ['not_approved', 'po_not_approved', 'no_timesheet', 'no_supplier_price'])
    assert.equal(lib.canSelect(row({ blocked_reason: reason })), false, reason)
  assert.equal(lib.canSelect(row({ supplier_invoice_id: 'si1' })), false)
  // «تسجيل فاتورة المورد» still takes the ready ones only.
  assert.equal(lib.canTick(row({ blocked_reason: 'additional_missing' })), false)
  assert.equal(lib.canTick(row()), true)
})

test('the two actions: one supplier prints; registering also needs every row ready', () => {
  const missing = row({ card_month_id: 'm2', blocked_reason: 'additional_missing' })
  assert.deepEqual(plain(lib.selectionActions([row()])), { register: 'ok', print: 'ok' })
  assert.deepEqual(plain(lib.selectionActions([row(), missing])), {
    register: 'not_ready',
    print: 'ok',
  })
  assert.deepEqual(
    plain(lib.selectionActions([row(), row({ card_month_id: 'm3', lessor_id: 'L2' })])),
    { register: 'mixed', print: 'mixed' },
  )
  assert.deepEqual(
    plain(lib.selectionActions([row(), row({ card_month_id: 'm4', lessor_id: null, owner_class: 'takween' })])),
    { register: 'mixed', print: 'mixed' },
  )
})

test('the selection total counts the basic due of a row waiting for its additional amount', () => {
  const missing = row({
    card_month_id: 'm2',
    blocked_reason: 'additional_missing',
    supplier_due_total: null,
    supplier_due_additional: null,
  })
  assert.equal(lib.selectionSummary([row(), missing]).total, 20500)
})

// --- The statement ----------------------------------------------------------------------

test('the statement: a basic row, a second row for the additional, totals with 15% VAT', () => {
  const days = row({
    card_month_id: 'm2',
    equipment_code: 'S102',
    equipment_plate_number: null,
    supplier_rate_unit: 'day',
    supplier_hours: null,
    supplier_additional_hours: null,
    supplier_days: '26',
    supplier_additional_days: '0',
    days: '28',
    supplier_due_basic: '2600.50',
    supplier_due_additional: '0',
    supplier_due_total: '2600.50',
  })
  const missing = row({
    card_month_id: 'm3',
    equipment_code: 'S103',
    blocked_reason: 'additional_missing',
    supplier_due_additional: null,
    supplier_due_total: null,
    supplier_due_basic: '9000',
  })
  const held = row({ card_month_id: 'm4', blocked_reason: 'no_timesheet' })
  const statement = plain(lib.statementOf([row(), days, missing, held]))
  assert.deepEqual(
    statement.units.map((unit) => [unit.code, unit.days, unit.quantity, unit.due, unit.additional]),
    [
      ['S101', false, 200, 10000, { quantity: 10, due: 500 }],
      ['S102', true, 26, 2600.5, null],
      // «مايظهر الاضافي اذا مافيه»: the basic row only.
      ['S103', false, 200, 9000, null],
    ],
  )
  assert.equal(statement.units[0].plate, '1128-XVV')
  assert.equal(statement.units[1].plate, null)
  assert.equal(statement.units[1].chassis, 'CH-9')
  assert.deepEqual(
    [statement.subtotal, statement.vat, statement.total],
    [22100.5, 3315.08, 25415.58],
  )
})

test('the statement keeps none of the client side', () => {
  const statement = plain(lib.statementOf([row()]))
  const keys = Object.keys(statement.units[0]).sort()
  assert.deepEqual(keys, [
    'additional',
    'chassis',
    'code',
    'days',
    'due',
    'key',
    'plate',
    'quantity',
    'type',
  ])
})

test('the file name and the sales invoice page', () => {
  assert.equal(lib.statementFileName(' مورد الشرق ', '2026-11'), 'مستخلص مورد الشرق 2026-11')
  assert.equal(lib.salesInvoicePagePath('abc'), '/sales/invoices/abc')
})

// --- Data layer ------------------------------------------------------------------------

test('the data layer only reads: the sales invoice numbers and the supplier identity', () => {
  const source = read('src', 'lib', 'supplierInvoicesData.ts')
  const attach = source.slice(
    source.indexOf('export async function attachSalesInvoices'),
    source.indexOf('export interface StatementSupplier'),
  )
  assert.match(attach, /\.from\('sales_invoice_lines'\)/)
  assert.match(attach, /invoice:invoice_id\(id,invoice_number\)/)
  assert.match(attach, /\.in\('card_month_id', ids\)/)
  // Only the months invoiced to the client are asked for.
  assert.match(attach, /row\.status === 'invoiced'/)
  const supplier = source.slice(
    source.indexOf('export async function fetchStatementSupplier'),
    source.indexOf('/** The units the dialog offers'),
  )
  assert.match(supplier, /\.from\('lessors'\)\s*\.select\('name,tax_number,commercial_register'\)/)
  for (const part of [attach, supplier])
    assert.doesNotMatch(part, /\.(insert|update|upsert|delete|rpc)\(/)
  // A failed number read does not fail the list; the column marks it.
  const page = source.slice(
    source.indexOf('export async function fetchSupplierWaitingPage'),
    source.indexOf('export async function attachSalesInvoices'),
  )
  assert.match(page, /salesInvoicesFailed = true/)
})

test('the 0236 policies let purchasing.view read the sales invoices', () => {
  const migration = read('supabase', 'migrations', '20261209140000_0236_sales_invoices.sql')
  for (const table of ['sales_invoices', 'sales_invoice_lines'])
    assert.match(
      migration,
      new RegExp(
        `CREATE POLICY select_${table} ON public\\.${table}\\s+FOR SELECT TO authenticated\\s+USING \\(\\(SELECT public\\.has_permission\\('sales\\.view'\\)\\) OR \\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\);`,
      ),
    )
})

// --- The sheet -------------------------------------------------------------------------

test('the sheet prints through the browser like the PO PDF, with nothing of the client', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  assert.match(sheet, /className="po-print-sheet print-export hidden/)
  assert.match(sheet, /createPortal\(/)
  assert.match(sheet, /window\.print\(\)/)
  assert.match(sheet, /addEventListener\('afterprint', finish\)/)
  assert.match(sheet, /@page \{ size: A4 portrait; margin: 0; \}/)
  assert.match(sheet, /statementOf\(rows\)/)
  assert.match(sheet, /<Price value=\{statement\.subtotal\} \/>/)
  assert.match(sheet, /<Price value=\{statement\.vat\} \/>/)
  assert.match(sheet, /<Price value=\{statement\.total\} \/>/)
  // The supplier's VAT and CR numbers only when present.
  assert.match(sheet, /value\?\.trim\(\) \?/)
  // Never the client, the project, prices, reasons or notes.
  for (const forbidden of [
    /company_name/,
    /project_name/,
    /supplier_price/,
    /supplier_figures_reason/,
    /supplier_figures_note/,
    /hold_note/,
    /row\.hours\b/,
    /\.client\b/,
    /supabase/,
  ])
    assert.doesNotMatch(sheet, forbidden, String(forbidden))
})

// --- The screen ------------------------------------------------------------------------

test('the column links to the sales invoice only for whoever opens it', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /key: 'sales_invoice',\s+header: t\('supplierWaitSalesInvoice'\)/)
  assert.match(
    screen,
    /canOpenSalesInvoice \? \(\s+<AppLink\s+href=\{salesInvoicePagePath\(row\.sales_invoice_id\)\}/,
  )
  assert.match(screen, /canOpenSalesInvoice = false,/)
  const app = read('src', 'App.tsx')
  assert.match(app, /canOpenSalesInvoice=\{shell\.pages\.has\('sales\/invoices\/:id'\)\}/)
})

test('the selection bar: «طباعة مستخلص» for one supplier, registering only when every row is ready', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /disabled=\{!canSelect\(row\)\}/)
  assert.doesNotMatch(screen, /\bcanTick\b/)
  assert.match(screen, /const actions = selectionActions\(/)
  assert.match(screen, /disabled=\{actions\.print !== 'ok' \|\| preparing\}/)
  assert.match(screen, /\{t\('supplierStmtPrint'\)\}/)
  assert.match(screen, /actions\.register !== 'ok' \?/)
  assert.match(screen, /t\('supplierWaitRegisterNotReady'\)/)
  // The rows are read again before printing, the ready-to-print ones kept.
  assert.match(screen, /fetchPartyWaitingRows\(summary\.parties\[0\], monthStartOf\(month\)\)/)
  assert.match(screen, /selected\.has\(row\.card_month_id\) && canSelect\(row\)/)
  assert.match(screen, /<SupplierStatementPrintSheet/)
})

// --- Copy ------------------------------------------------------------------------------

test('the copy: both languages, his words, no hamza-alif', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = [
    ...source.matchAll(
      /\/\/ «فاتورة المبيعات» column and «مستخلص» \(owner 2026-12-13\)\n([\s\S]*?)\/\/ end supplier invoices \(0239\)/g,
    ),
  ].map((match) => match[1])
  assert.equal(blocks.length, 2)
  const entries = (block) =>
    new Map([...block.matchAll(/^\s+(\w+): '((?:[^'\\]|\\.)*)',$/gm)].map((m) => [m[1], m[2]]))
  const ar = entries(blocks[0])
  const en = entries(blocks[1])
  assert.deepEqual([...ar.keys()], [...en.keys()])
  for (const [key, value] of ar) assert.doesNotMatch(value, /[أإآ]/, key)
  assert.equal(ar.get('supplierStmtPrint'), 'طباعة مستخلص')
  assert.equal(ar.get('supplierStmtTitle'), 'مستخلص')
  assert.equal(ar.get('supplierWaitSalesInvoice'), 'فاتورة المبيعات')
  for (const parts of [
    ['src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx'],
    ['src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx'],
  ])
    for (const match of read(...parts).matchAll(/'(supplier(?:Stmt|WaitSales|WaitRegister)\w*)'/g))
      assert.ok(ar.has(match[1]), `${parts.join('/')}: ${match[1]}`)
})

// --- Owner 2026-12-13: «ناقص مبلغ الاضافي» and the unit beside the figures --------------

test('the unit word follows what the supplier price counts, in the «few» form of countForm', () => {
  const cases = [
    [1, false, 'ساعة'],
    [2, false, 'ساعة'],
    [3, false, 'ساعات'],
    [10, false, 'ساعات'],
    [11, false, 'ساعة'],
    [103, false, 'ساعات'],
    [190, false, 'ساعة'],
    [12.5, false, 'ساعة'],
    [5, true, 'ايام'],
    [26, true, 'يوم'],
  ]
  for (const [value, days, word] of cases)
    assert.equal(lib.quantityUnit(value, days, 'ar'), word, `${value} ${days}`)
  assert.equal(lib.quantityUnit(1, false, 'en'), 'hour')
  assert.equal(lib.quantityUnit(26, true, 'en'), 'days')
  assert.equal(lib.quantityWords(190, false, 'ar'), '190 ساعة')
})

test('every supplier-figure column shows the number in its own node and the unit after it', () => {
  const piece = read('src', 'components', 'supplierInvoices', 'SupplierQuantity.tsx')
  assert.match(
    piece,
    /<bdi dir="ltr" className="tabular-nums">\s+\{formatFigure\(value\)\}\s+<\/bdi>\s+<span className=\{unitClassName\}>\{quantityUnit\(value, days, lang\)\}<\/span>/,
  )
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /<SupplierQuantity value=\{figures\.supplier\} days=\{figures\.days\} \/>/)
  assert.match(screen, /template=\{t\('supplierWaitAdditional'\)\}/)
  assert.match(screen, /template=\{t\('supplierFigClientShort'\)\}/)
  assert.doesNotMatch(screen, /supplierWaitAdditionalDays/)
  const picker = read('src', 'components', 'supplierInvoices', 'SupplierUnitsPicker.tsx')
  assert.match(picker, /<SupplierQuantity value=\{figures\.supplier\} days=\{figures\.days\} \/>/)
  const lines = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceLinesCard.tsx')
  assert.match(lines, /<SupplierQuantity value=\{quantity\.basic\} days=\{quantity\.inDays\} \/>/)
  for (const source of [picker, lines]) {
    assert.match(source, /template=\{t\('supplierInvLineAdditional'\)\}\s+placeholder="\{count\}"/)
    assert.doesNotMatch(source, /quantityWords/)
  }
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  assert.match(sheet, /<bdi dir="ltr" className="tabular-nums">\s+\{formatFigure\(value\)\}\s+<\/bdi>\s+<span>\{quantityUnit\(value, days, 'ar'\)\}<\/span>/)
})

test('«ناقص مبلغ الاضافي» is the one wording of the missing additional amount', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const ar = source.slice(0, source.indexOf('\n  en: {'))
  assert.match(ar, /supplierWaitStatusAdditionalMissing: 'ناقص مبلغ الاضافي',/)
  assert.match(ar, /supplierInvErrAdditionalMissing: 'ناقص مبلغ الاضافي: /)
  assert.match(ar, /supplierWaitRegisterNotReady: '[^']*«ناقص مبلغ الاضافي»/)
  assert.doesNotMatch(ar, /ينتظر مبلغ الاضافي/)
  assert.equal(lib.SUPPLIER_STATUS_LABEL_KEYS.additional_missing, 'supplierWaitStatusAdditionalMissing')
})
