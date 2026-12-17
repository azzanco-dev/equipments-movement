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
    supplier_price: '13000',
    standard_hours: 260,
    supplier_additional_amount: '13000',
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

test('the actions: one supplier prints; registering and cash (0256, one entry) also need every row ready', () => {
  const missing = row({ card_month_id: 'm2', blocked_reason: 'additional_missing' })
  assert.deepEqual(plain(lib.selectionActions([row()])), { register: 'ok', print: 'ok', cash: 'ok' })
  assert.deepEqual(plain(lib.selectionActions([row(), missing])), {
    register: 'not_ready',
    print: 'ok',
    cash: 'not_ready',
  })
  assert.deepEqual(
    plain(lib.selectionActions([row(), row({ card_month_id: 'm3', lessor_id: 'L2' })])),
    { register: 'mixed', print: 'mixed', cash: 'mixed' },
  )
  assert.deepEqual(
    plain(lib.selectionActions([row(), row({ card_month_id: 'm4', lessor_id: null, owner_class: 'takween' })])),
    { register: 'mixed', print: 'mixed', cash: 'mixed' },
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

test('the statement: numbered rows, the additional on a row of its own, the basic row alone while its amount is missing', () => {
  const days = row({
    card_month_id: 'm2',
    equipment_code: 'S102',
    equipment_plate_number: null,
    supplier_rate_unit: 'day',
    supplier_price: '100.02',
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
    statement.lines.map((line) => [
      line.number,
      line.code,
      line.group,
      line.additional,
      line.days,
      line.quantity,
      line.amount,
    ]),
    [
      [1, 'S101', 'm1', false, false, 200, 10000],
      // «في الاضافي كمل الترقيم»: the same unit, the next number.
      [2, 'S101', 'm1', true, false, 10, 500],
      [3, 'S102', 'm2', false, true, 26, 2600.5],
      // «مايظهر الاضافي اذا مافيه»: the basic row only.
      [4, 'S103', 'm3', false, false, 200, 9000],
    ],
  )
  // The additional row carries the same unit data.
  for (const key of ['type', 'plate', 'chassis'])
    assert.equal(statement.lines[1][key], statement.lines[0][key], key)
  assert.equal(statement.lines[0].plate, '1128-XVV')
  assert.equal(statement.lines[2].plate, null)
  assert.equal(statement.lines[2].chassis, 'CH-9')
})

test('«سعر الوحدة»: an hour or a day price as is, a month price ÷ the standard hours, a week price ÷ 7', () => {
  assert.equal(lib.statementUnitPrice(85, 'hour', 260), 85)
  assert.equal(lib.statementUnitPrice(450, 'day', null), 450)
  assert.equal(lib.statementUnitPrice(12000, 'month', 260), 46.15)
  assert.equal(lib.statementUnitPrice(12000, 'month', 312), 38.46)
  assert.equal(lib.statementUnitPrice(3000, 'week', null), 428.57)
  // No price, or a month price without standard hours: a dash.
  assert.equal(lib.statementUnitPrice(null, 'hour', 260), null)
  assert.equal(lib.statementUnitPrice(12000, 'month', null), null)
  assert.equal(lib.statementUnitPrice(12000, 'month', 0), null)
  assert.equal(lib.statementUnitPrice(12000, null, 260), null)
  // The additional row reads the supplier line's additional amount.
  const statement = plain(
    lib.statementOf([row({ supplier_price: '12000', supplier_additional_amount: '7000' })]),
  )
  assert.deepEqual(
    statement.lines.map((line) => line.unitPrice),
    [46.15, 26.92],
  )
  // A day and a week price.
  const day = (unit, price) =>
    plain(
      lib.statementOf([
        row({
          supplier_rate_unit: unit,
          supplier_price: price,
          supplier_days: '26',
          supplier_additional_days: '0',
          supplier_due_additional: '0',
        }),
      ]),
    ).lines[0]
  assert.deepEqual([day('day', '450').unitPrice, day('day', '450').days], [450, true])
  assert.equal(day('week', '3000').unitPrice, 428.57)
})

test('the row amount is the stored due; VAT per row; the box is the sums of the columns', () => {
  // The تكوين example of the approved drawing: three month prices over 260
  // standard hours and an additional amount of 7,000.
  const unit = (id, code, price, hours, due, extra = {}) =>
    row({
      card_month_id: id,
      equipment_code: code,
      supplier_price: String(price),
      supplier_hours: String(hours),
      supplier_additional_hours: '0',
      supplier_due_basic: due,
      supplier_due_additional: '0',
      ...extra,
    })
  const statement = plain(
    lib.statementOf([
      unit('a', 'TK-BL-03', 12000, 90, '4153.85'),
      unit('b', 'TK-BL-21', 11000, 266, '11253.85'),
      unit('c', 'TK-TH-03', 10000, 105, '4038.46', {
        supplier_additional_hours: '100',
        supplier_additional_amount: '7000',
        supplier_due_additional: '2692.31',
      }),
    ]),
  )
  assert.deepEqual(
    statement.lines.map((line) => [line.quantity, line.unitPrice, line.amount, line.vat, line.total]),
    [
      [90, 46.15, 4153.85, 623.08, 4776.93],
      [266, 42.31, 11253.85, 1688.08, 12941.93],
      [105, 38.46, 4038.46, 605.77, 4644.23],
      [100, 26.92, 2692.31, 403.85, 3096.16],
    ],
  )
  // Never unit price × quantity: 46.15 × 90 would be 4,153.50.
  assert.notEqual(statement.lines[0].amount, 46.15 * 90)
  // The box adds the table's columns (VAT on the subtotal would say
  // 3,320.77 and 25,459.24).
  assert.deepEqual(
    [statement.subtotal, statement.vat, statement.total],
    [22138.47, 3320.78, 25459.25],
  )
  assert.equal(lib.statementRowVat(4153.85), 623.08)
  assert.equal(lib.statementRowVat(0.1), 0.02)
})

test('the statement keeps none of the client side', () => {
  const statement = plain(lib.statementOf([row()]))
  const keys = Object.keys(statement.lines[0]).sort()
  assert.deepEqual(keys, [
    'additional',
    'amount',
    'chassis',
    'code',
    'days',
    'discount',
    'group',
    'key',
    'number',
    'plate',
    'quantity',
    'total',
    'type',
    'unitPrice',
    'vat',
  ])
})

// --- The pages ----------------------------------------------------------------------------

test('a short table: one page, the company block at its bottom', () => {
  const pages = plain(
    lib.paginateStatement({ page: 1020, top: 182, head: 57, groups: [42, 84, 42], closing: 210 }),
  )
  assert.deepEqual(pages, [[0, 1, 2]])
})

test('a long table breaks over pages without parting a unit, the closing part on the last page', () => {
  const page = 1020
  const top = 182
  const head = 57
  const closing = 210
  // 40 units, every fifth with an additional row.
  const groups = Array.from({ length: 40 }, (_, index) => (index % 5 === 0 ? 84 : 42))
  const pages = plain(lib.paginateStatement({ page, top, head, groups, closing }))
  assert.ok(pages.length >= 2, `pages: ${pages.length}`)
  // Every unit once, in order.
  assert.deepEqual(pages.flat(), groups.map((_, index) => index))
  pages.forEach((indexes, number) => {
    const rows = indexes.reduce((sum, index) => sum + groups[index], 0)
    const used = (number === 0 ? top : 0) + head + rows
    const last = number === pages.length - 1
    assert.ok(used + (last ? closing : 0) <= page, `page ${number + 1}: ${used}`)
    assert.ok(indexes.length > 0, `page ${number + 1} is empty`)
  })
})

test('when the totals and the footer do not fit under the last rows, the last unit moves with them', () => {
  // Page 1 holds four units; the closing part needs more than what is left.
  const pages = plain(
    lib.paginateStatement({ page: 400, top: 100, head: 50, groups: [50, 50, 50, 50], closing: 120 }),
  )
  assert.deepEqual(pages, [[0, 1, 2], [3]])
  // Exactly full is still one page.
  assert.deepEqual(
    plain(lib.paginateStatement({ page: 400, top: 100, head: 50, groups: [50, 50], closing: 150 })),
    [[0, 1]],
  )
})

test('the file name and the sales invoice page', () => {
  // The file is named by the work month alone (owner 2026-12-17).
  assert.equal(lib.statementFileName, undefined)
  assert.match(read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx'), /document\.title = sheetDocName\(monthKey\)/)
  assert.equal(lib.salesInvoicePagePath('abc'), '/sales/invoices/abc')
})

// --- Data layer ------------------------------------------------------------------------

test('the data layer only reads: the sales invoice with the row, and the supplier identity', () => {
  const source = read('src', 'lib', 'supplierInvoicesData.ts')
  // Stage 3 (0245): the client's invoice the month is on comes with the row
  // of supplier_dues_units (the number and the file, owner 2026-12-13, «واذا
  // ضغط عليها يعرض الملف»), so no read beside the list and no «؟».
  assert.doesNotMatch(source, /attachSalesInvoices|salesInvoicesFailed/)
  const select = source.slice(source.indexOf('const DUES_SELECT'), source.indexOf("].join(',')", source.indexOf('const DUES_SELECT')))
  for (const column of ['sales_invoice_id', 'sales_invoice_number', 'sales_invoice_file_path'])
    assert.match(select, new RegExp(`'${column}'`), column)
  const supplier = source.slice(
    source.indexOf('export async function fetchStatementSupplier'),
    source.indexOf('/** The units the dialog offers'),
  )
  // The name and the bank account (owner 2026-12-13, «اسحب الايبان حق المورد»).
  assert.match(supplier, /\.from\('lessors'\)\s*\.select\('name,bank_name,iban'\)/)
  // The month's effective standard hours, for a month price's «سعر الوحدة».
  assert.match(source, /'supplier_rate_unit',\n  'standard_hours',\n/)
  assert.doesNotMatch(supplier, /\.(insert|update|upsert|delete|rpc)\(/)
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
  // The file too: the bucket's read rule names purchasing.view, so the
  // five-minute link works for a purchasing user without sales.view.
  assert.match(
    migration,
    /CREATE FUNCTION public\.can_read_sales_invoice_object\(p_name text\)[\s\S]*?\(public\.has_permission\('sales\.view'\) OR public\.has_permission\('purchasing\.view'\)\)\s+AND EXISTS \(SELECT 1 FROM public\.sales_invoices i WHERE i\.file_path = p_name\)/,
  )
  assert.match(migration, /bucket_id = 'sales-invoices'\s+AND public\.can_read_sales_invoice_object\(name\)/)
})

// --- The sheet -------------------------------------------------------------------------

test('the sheet prints through the browser like the PO PDF, with nothing of the client', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  // «مشاركة عبر الواتس» (2026-12-17) lays the same sheet out for a file.
  assert.match(sheet, /: 'po-print-sheet print-export hidden /)
  assert.match(sheet, /createPortal\(/)
  assert.match(sheet, /window\.print\(\)/)
  assert.match(sheet, /addEventListener\('afterprint', finish\)/)
  // The page line of the quotations on every page.
  assert.match(sheet, /\{!forFile && <style>\{quotationPageCss\(issuedAt, 'both'\)\}<\/style>\}/)
  assert.match(sheet, /statementOf\(rows\)/)
  // Never the client, the project, reasons or notes.
  for (const forbidden of [
    /company_name/,
    /project_name/,
    /supplier_figures_reason/,
    /supplier_figures_note/,
    /hold_note/,
    /row\.hours\b/,
    /\.client\b/,
    /supabase/,
  ])
    assert.doesNotMatch(sheet, forbidden, String(forbidden))
  // Tokens only: no hex colour.
  assert.doesNotMatch(sheet, /#[0-9a-fA-F]{3,6}\b/)
})

test('the eight columns, the numbered additional row and the riyal in «الاجمالي» only', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  const head = sheet.slice(sheet.indexOf('<thead'), sheet.indexOf('</thead>'))
  assert.deepEqual(
    [...head.matchAll(/<HeadCell\s+(?:k="(\w+)"|text=\{\[ar\('(\w+)'\))/g)].map((m) => m[1] ?? m[2]),
    [
      'supplierStmtDescription',
      'supplierStmtUnit',
      'supplierStmtQuantity',
      'supplierStmtUnitPrice',
      'supplierStmtBeforeVat',
      'supplierStmtVat',
      'supplierPoPrintTotal',
    ],
  )
  assert.match(head, />\s+#\s+<\/th>/)
  assert.match(sheet, /const COLUMN_WIDTHS = \[24, 198, 52, 60, 96, 96, 96, 96\] as const/)
  // The additional row carries no mark («شيل كلمة دوام اضافي»): the same
  // unit data, its own figures.
  assert.doesNotMatch(sheet, /supplierStmtExtraShift|line\.additional/)
  assert.match(sheet, /<td className=\{`\$\{cell\} px-1\.5 tabular-nums text-muted`\}>\{line\.number\}<\/td>/)
  // The riyal: in the table only the «الاجمالي» column (the row total); in
  // the box on all three lines (owner 2026-12-13, «اضفت رمز الريال في مربع
  // الاجمالي برضه اضفه»), no line hides it.
  assert.equal((sheet.match(/<WithRiyal\b/g) ?? []).length, 2)
  assert.match(sheet, /<WithRiyal value=\{line\.total\} className="font-semibold" \/>/)
  assert.match(sheet, /<WithRiyal value=\{value\} className=\{final \? 'font-bold' : 'font-semibold'\} \/>/)
  const totals = sheet.slice(sheet.indexOf('function Totals'), sheet.indexOf('function FooterFact'))
  assert.equal((totals.match(/\{row\(/g) ?? []).length, 3)
  assert.doesNotMatch(sheet, /[^-]hidden=|invisible/)
  assert.equal((sheet.match(/<RiyalSign\b/g) ?? []).length, 1)
  // Cells centred both ways.
  assert.match(sheet, /const cell = 'border px-2 py-1\.5 text-center align-middle'/)
})

test('the bank box only for a stored IBAN, its logo loaded before printing', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  assert.match(sheet, /const iban = supplier\?\.iban\?\.replace\(\/\\s\+\/g, ''\) \|\| null/)
  assert.match(sheet, /\$\{iban \? 'grid-cols-2' : 'grid-cols-1'\}/)
  assert.match(sheet, /\{iban && \(\s+<section/)
  assert.match(sheet, /const bankLogo = iban \? bankLogoOf\(bankName\) : null/)
  assert.match(sheet, /\{formatIban\(iban\)\}/)
  assert.match(sheet, /loading="eager"/)
  assert.match(sheet, /if \(bankLogo && !bankLogoSettled && !bankLogoRef\.current\?\.complete\) return/)
})

test('the footer: the company name and numbers from the profile, no phone, email or electronic line', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  const facts = sheet.slice(sheet.indexOf('const FOOTER_FACTS'), sheet.indexOf('const FACT_ICONS'))
  assert.match(facts, /'vatNumber',\s+'unifiedNumber',\s+'address',/)
  assert.doesNotMatch(facts, /phone|email/)
  assert.match(sheet, /companyProfileFacts\(company\)/)
  assert.match(sheet, /\{company\.nameAr\}/)
  assert.match(sheet, /\{company\.nameEn\}/)
  assert.doesNotMatch(sheet, /quotationPrintElectronic|quotationPrintPhone|quotationPrintEmail/)
  // The gold rule and the charcoal of the brand tokens.
  assert.match(sheet, /bg-\[var\(--brand-amber\)\]/)
  assert.match(sheet, /text-\[var\(--brand-charcoal\)\]/)
  // The order of the frame 483:45248 (reading from the start; owner
  // 2026-12-13, «فيه خط فاليسار اخر شي مفروض يكون قبل العنوان»): the name, a
  // rule, the two numbers, a rule, the address, nothing at the left edge.
  const footer = sheet.slice(sheet.indexOf('function CompanyFooter'), sheet.indexOf('</footer>'))
  const order = ['{company.nameAr}', '{separator}', '<FooterFact key={item.key}', '{separator}', '{address && <FooterFact']
  let at = -1
  for (const part of order) {
    const next = footer.indexOf(part, at + 1)
    assert.ok(next > at, `footer order: ${part}`)
    at = next
  }
  assert.equal(footer.split('{separator}').length - 1, 2)
  assert.match(footer, /\{address && <FooterFact fact=\{address\} \/>\}\s+<\/div>/)
  // The address in Arabic, right to left (owner 2026-12-13, «خلي العنوان
  // بالعربي»): the profile's Arabic value, never valueEn; the numbers stay LTR.
  const fact = sheet.slice(sheet.indexOf('function FooterFact'), sheet.indexOf('function CompanyFooter'))
  assert.match(fact, /<bdi dir=\{fact\.key === 'address' \? 'rtl' : 'ltr'\} className="text-\[8\.5px\] font-medium">\s+\{fact\.value\}\s+<\/bdi>/)
  assert.doesNotMatch(sheet, /valueEn/)
  // The label keeps both languages and its icon.
  assert.match(fact, /\{ar\(fact\.label\)\}/)
  assert.match(fact, /\{en\(fact\.label\)\}/)
  assert.match(sheet, /address: MapPin,/)
  // Pinned: the last page box ends with a filler, then the footer.
  assert.match(
    sheet,
    /<Totals statement=\{statement\} \/>\s+<div className="flex-1" style=\{\{ minHeight: FOOTER_GAP_PX \}\} \/>\s+<CompanyFooter company=\{company\} \/>/,
  )
  assert.match(sheet, /setPages\(measurePages\(measureRef\.current\)\)/)
  assert.match(sheet, /style=\{\{ height: `\$\{PAGE_BOX_MM\}mm` \}\}/)
})

// --- The screen ------------------------------------------------------------------------

test('the column: the hours page\'s green box; a press opens the file, else the page for whoever opens it', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /key: 'sales_invoice',\s+header: t\('supplierWaitSalesInvoice'\)/)
  assert.match(
    screen,
    /<WaitingSalesInvoiceCell\s+id=\{row\.sales_invoice_id\}\s+number=\{row\.sales_invoice_number\}\s+filePath=\{row\.sales_invoice_file_path \?\? null\}\s+canOpenPage=\{canOpenSalesInvoice\}/,
  )
  assert.match(screen, /canOpenSalesInvoice = false,/)
  // One box for both pages («نفس الي في ساعاات التشغيل»).
  const badge = read('src', 'components', 'salesInvoices', 'SalesInvoiceNumberBadge.tsx')
  assert.match(badge, /<Badge\s+size="sm"\s+tone="success"\s+icon=\{<Receipt size=\{12\} aria-hidden="true" \/>\}/)
  assert.match(badge, /<bdi dir="ltr" className=\{wrap \? '\[overflow-wrap:anywhere\]' : undefined\}>\s+\{number\}\s+<\/bdi>/)
  const hours = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(hours, /<SalesInvoiceNumberBadge number=\{invoice\.number\} \/>/)
  const cell = read('src', 'components', 'supplierInvoices', 'WaitingSalesInvoiceCell.tsx')
  assert.match(cell, /<SalesInvoiceNumberBadge number=\{number\} wrap=\{wrap\} \/>/)
  // The file in a new tab through the five-minute link, as «عرض الملف»; a
  // failed link in a Toast.
  assert.match(cell, /if \(filePath\) \{/)
  assert.match(cell, /await openSalesInvoiceFile\(filePath\)/)
  assert.match(cell, /t\('salesInvoiceFileOpenFailed'\)/)
  assert.match(cell, /t\('salesInvoiceOpenFileOf'\)/)
  // No file: the invoice page for whoever opens it, else the box alone.
  assert.match(cell, /if \(canOpenPage\)\s+return \(\s+<AppLink\s+href=\{salesInvoicePagePath\(id\)\}/)
  assert.match(cell, /return badge\n\}/)
  assert.doesNotMatch(cell, /\.(insert|update|upsert|delete|rpc)\(/)
  const app = read('src', 'App.tsx')
  assert.match(app, /canOpenSalesInvoice=\{shell\.pages\.has\('sales\/invoices\/:id'\)\}/)
})

test('the selection bar: «طباعة مستخلص» for one supplier, registering only when every row is ready', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  // A month with no hours record is never ticked (0245 `can_select`).
  assert.match(screen, /disabled=\{!canSelectDue\(row\)\}/)
  assert.doesNotMatch(screen, /\bcanTick\b/)
  assert.match(screen, /const actions = selectionActions\(picked\)/)
  assert.match(screen, /disabled=\{actions\.print !== 'ok' \|\| preparing === 'share'\}/)
  assert.match(screen, /\{t\('supplierStmtPrint'\)\}/)
  assert.match(screen, /actions\.register === 'mixed' \?/)
  assert.match(screen, /actions\.register === 'not_ready' \?/)
  assert.match(screen, /t\('supplierWaitRegisterNotReady'\)/)
  // The ticked rows are read again by their ids before printing, the
  // ready-to-print ones kept.
  assert.match(screen, /fetchSupplierDuesByMonthIds\(monthStart, \[\.\.\.selected\.keys\(\)\]\)/)
  assert.match(screen, /const printable = fresh\.filter\(canSelectDue\)/)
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
  // No «تم», «بنجاح», «يرجى», «حدث خطا», «لم يتم» or «اضغط / انقر».
  // «تم التسليم» became «تسليم الكرت» / «سُلم في {date}» (owner 2026-12-14),
  // so no key starts with «تم» any more.
  for (const [key, value] of ar)
    assert.doesNotMatch(value, /(^|\s)تم(\s|$)|بنجاح|يرجى|حدث خط|لم يتم|اضغط|انقر/, key)
  assert.equal(ar.get('supplierStmtDescription'), 'البيان')
  assert.equal(ar.has('supplierStmtExtraShift'), false)
  assert.equal(ar.get('supplierStmtIban'), 'الايبان')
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
  // The client's figure lives in the adjusted-hours mark since 2026-12-14.
  const mark = read('src', 'components', 'supplierInvoices', 'AdjustedHoursMark.tsx')
  assert.match(mark, /template=\{t\('supplierFigClientShort'\)\}/)
  assert.doesNotMatch(screen, /supplierWaitAdditionalDays/)
  const picker = read('src', 'components', 'supplierInvoices', 'SupplierUnitsPicker.tsx')
  assert.match(picker, /<SupplierQuantity value=\{figures\.supplier\} days=\{figures\.days\} \/>/)
  const lines = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceLinesCard.tsx')
  assert.match(lines, /<SupplierQuantity value=\{quantity\.basic\} days=\{quantity\.inDays\} \/>/)
  for (const source of [picker, lines]) {
    assert.match(source, /template=\{t\('supplierInvLineAdditional'\)\}\s+placeholder="\{count\}"/)
    assert.doesNotMatch(source, /quantityWords/)
  }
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
