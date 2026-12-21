// «مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني», then
// `528:75470` as he edited it, «خذه نفس ماهو»; `529:76402`, the button
// `527:74805`): the rows from the frozen lines, the layout rule (full rows
// while the picture keeps 35% of the page, compact while 25%, else its own
// page), the file name, the data layer (the payment state, the file and the
// stored totals read on their own, the voucher number only while it is shown,
// PDF.js loaded only on press), the sheet's content (the picture beside the
// totals box, no company footer, no payment block, no signatures), the
// button's wiring and the copy.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name, deps = {}) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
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
        if (deps[request]) return deps[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const invoices = loadLib('supplierInvoices')
const lib = loadLib('supplierPaymentVoucher', { '@/lib/supplierInvoices': invoices })

/** A frozen line: an hourly unit, 208 h at 95. */
function line(overrides = {}) {
  return {
    id: 'l1',
    month: '2026-11-01',
    equipment_code: 'RW-EX-12',
    rate_unit: 'hour',
    price: '95',
    standard_hours: null,
    hours: '208',
    days: null,
    additional_hours: null,
    additional_days: null,
    additional_amount: null,
    amount_basic: '19760.00',
    amount_additional: null,
    amount: '19760.00',
    po_price: null,
    month_price: null,
    month_price_reason: null,
    amount_basic_at_po_price: null,
    equipment: { type: 'حفار', plate_number: '4521 RSA', chassis_number: null },
    project: { name_ar: 'مركز التنس القدية', name_en: null },
    company: { name_ar: 'شركة القدية للاستثمار' },
    ...overrides,
  }
}

test('one row per frozen line: the unit, its project and company, the hours, the price, the due', () => {
  const rows = plain(lib.voucherRows([line()]))
  assert.equal(rows.length, 1)
  assert.deepEqual(
    {
      number: rows[0].number,
      code: rows[0].code,
      type: rows[0].type,
      plate: rows[0].plate,
      project: rows[0].project,
      company: rows[0].company,
      days: rows[0].days,
      quantity: rows[0].quantity,
      unitPrice: rows[0].unitPrice,
      amount: rows[0].amount,
      discount: rows[0].discount,
    },
    {
      number: 1,
      code: 'RW-EX-12',
      type: 'حفار',
      plate: '4521 RSA',
      project: 'مركز التنس القدية',
      company: 'شركة القدية للاستثمار',
      days: false,
      quantity: 208,
      unitPrice: 95,
      amount: 19760,
      discount: null,
    },
  )
})

test('a day price shows days; a month price shows the price of one hour', () => {
  const day = plain(lib.voucherRows([line({ rate_unit: 'day', price: '1150', hours: null, days: '26', amount_basic: '29900', amount: '29900' })]))[0]
  assert.equal(day.days, true)
  assert.equal(day.quantity, 26)
  assert.equal(day.unitPrice, 1150)
  const month = plain(lib.voucherRows([line({ rate_unit: 'month', price: '26000', standard_hours: 260, hours: '200', amount_basic: '20000', amount: '20000' })]))[0]
  assert.equal(month.unitPrice, 100)
  assert.equal(month.amount, 20000)
})

test('additional work and a month price get numbered rows of their own; the rows add up to the lines', () => {
  const lines = [
    line({ id: 'a', additional_hours: '10', additional_amount: '95', amount_additional: '950', amount: '20710.00' }),
    line({
      id: 'b',
      equipment_code: 'RW-BT-04',
      price: '85',
      po_price: '90',
      month_price: '85',
      month_price_reason: 'other',
      hours: '176',
      amount_basic: '14960.00',
      amount_basic_at_po_price: '15840.00',
      amount: '14960.00',
    }),
  ]
  const rows = plain(lib.voucherRows(lines))
  assert.deepEqual(rows.map((r) => [r.number, r.group, r.amount, r.discount, r.quantity, r.unitPrice]), [
    [1, 'a', 19760, null, 208, 95],
    [2, 'a', 950, null, 10, 95],
    [3, 'b', 15840, null, 176, 90],
    [4, 'b', -880, 'other', null, null],
  ])
  assert.equal(lib.voucherRowsTotal(lib.voucherRows(lines)), 20710 + 14960)
})

test('the file name: the invoice number alone (owner 2026-12-17, «لاتخليه اسم وصفي»)', () => {
  assert.equal(lib.voucherFileName, undefined)
})

test('the work months: the first and the last', () => {
  assert.deepEqual(plain(lib.voucherMonths([{ month: '2026-12-01' }, { month: '2026-11-01' }])), {
    from: '2026-11-01',
    to: '2026-12-01',
  })
})

// The drawing's measures (`528:75470` as the owner edited it, 2026-12-16):
// 1023 px of room on the page, header + parties 201, head 42, a full row
// 42–55, a compact row 26, the gap 16, the totals box 302 × 135, 44 between
// it and the picture (so 370 beside it of the 716), the heading «فاتورة
// المورد» over the picture with its gap 18; an A4 picture.
const base = {
  page: 1023,
  top: 201,
  head: 42,
  gap: 16,
  totals: 135,
  beside: 370,
  width: 716,
  caption: 18,
  pageWidth: 793.7,
  aspect: 1 / 1.414,
}

test('3 units: full rows, one page, the picture beside the totals at its widest (370 of 716)', () => {
  const layout = plain(lib.voucherLayout({ ...base, full: [42, 55, 42], compact: [26, 26, 26] }))
  assert.equal(layout.look, 'full')
  assert.deepEqual(layout.pages, [[0, 1, 2]])
  assert.equal(layout.pictureOwnPage, false)
  assert.equal(layout.picture.width, 370)
  const share = layout.picture.width / base.pageWidth
  assert.ok(share > 0.46 && share < 0.47, String(share))
  assert.ok(Math.abs(layout.picture.width / layout.picture.height - base.aspect) < 0.01)
})

test('8 units with long names: compact rows keep the picture over 25%', () => {
  // `528:75901`: the full rows leave 28%; `529:76402`: the compact 45%.
  const layout = plain(lib.voucherLayout({ ...base, top: 235, full: Array(8).fill(50), compact: Array(8).fill(26) }))
  assert.equal(layout.look, 'compact')
  assert.deepEqual(layout.pages, [[0, 1, 2, 3, 4, 5, 6, 7]])
  const share = layout.picture.width / base.pageWidth
  assert.ok(share > 0.44 && share < 0.46, String(share))
})

test('the switch points measured on the real sheet: full to 8 units, compact to 17, then a page of its own', () => {
  // The real sheet (2026-12-16): 1018 px of room, the table 204 down, its
  // head 41, a unit 41 (full) or 26 (compact), 372 beside the totals box,
  // the heading over the picture 18 with its gap.
  const real = { ...base, page: 1018.2, top: 203.6, head: 41, beside: 372, width: 718 }
  const at = (n) => plain(lib.voucherLayout({ ...real, full: Array(n).fill(41), compact: Array(n).fill(26) }))
  assert.equal(at(8).look, 'full')
  assert.equal(at(9).look, 'compact')
  assert.equal(at(17).look, 'compact')
  assert.equal(at(17).pictureOwnPage, false)
  assert.equal(at(18).pictureOwnPage, true)
})

test('too many units: the table over its pages with the totals under it, the picture alone on the next one at full size', () => {
  const layout = plain(lib.voucherLayout({ ...base, full: Array(30).fill(42), compact: Array(30).fill(26) }))
  assert.equal(layout.look, 'full')
  assert.equal(layout.pictureOwnPage, true)
  assert.ok(layout.pages.length >= 2)
  assert.deepEqual(layout.pages.flat(), Array.from({ length: 30 }, (_, i) => i))
  // The content's width, the page's height less the heading allowing.
  const width = Math.min(716, Math.floor((1023 - 18) * base.aspect))
  assert.deepEqual(layout.picture, { width, height: Math.floor(width / base.aspect) })
})

test('a landscape picture is never wider than the room beside the totals box', () => {
  const layout = plain(lib.voucherLayout({ ...base, aspect: 1.5, full: [42], compact: [26] }))
  assert.equal(layout.picture.width, 370)
  assert.equal(layout.picture.height, 246)
})

test('the totals box keeps its room: rows that leave less than its height move the last unit on', () => {
  // 18 rows of 42 leave 1023 - 201 - 42 - 756 = 24 for the gap and the box.
  const layout = plain(lib.voucherLayout({ ...base, aspect: null, full: Array(18).fill(42), compact: Array(18).fill(26) }))
  assert.equal(layout.pages.length, 2)
  assert.deepEqual(layout.pages[1], [17])
})

test('no file: no picture, the full rows over as many pages as they need', () => {
  const layout = plain(lib.voucherLayout({ ...base, aspect: null, full: Array(40).fill(42), compact: Array(40).fill(26) }))
  assert.equal(layout.picture, null)
  assert.equal(layout.look, 'full')
  assert.equal(layout.pictureOwnPage, false)
  assert.ok(layout.pages.length >= 2)
})

test('the data layer: the number only while shown, 42703 = no number, the file through a five-minute link', () => {
  const data = read('src', 'lib', 'supplierPaymentVoucherData.ts')
  assert.match(data, /const VOUCHER_HEAD_SELECT: string = 'payment_status,file_path,file_type,subtotal,vat_rate,vat_amount,total'/)
  assert.match(data, /'payment_status,voucher_number,file_path,file_type,subtotal,vat_rate,vat_amount,total'/)
  // The totals are the invoice's own stored figures, read with the state.
  assert.match(data, /subtotal: toNumber\(row\.subtotal\) \?\? 0,\s+vatRate: toNumber\(row\.vat_rate\),\s+vat: toNumber\(row\.vat_amount\) \?\? 0,\s+total: toNumber\(row\.total\) \?\? 0,/)
  assert.match(data, /withNumber: boolean = SHOW_VOUCHER_NUMBER/)
  assert.match(data, /\.select\(withNumber \? VOUCHER_HEAD_WITH_NUMBER : VOUCHER_HEAD_SELECT\)/)
  assert.match(data, /if \(withNumber && \(error as \{ code\?: string \}\)\.code === '42703'\) return \{ kind: 'no_number' \}/)
  assert.match(data, /if \(withNumber && !row\.voucher_number\) return \{ kind: 'no_number' \}/)
  assert.match(data, /createSignedUrl\(path, 300\)/)
  assert.match(data, /await import\('@\/lib\/pdfFirstPage'\)/)
  assert.doesNotMatch(data, /from '@\/lib\/pdfFirstPage'/)
  // The invoice page's own read does not ask for the number.
  assert.doesNotMatch(read('src', 'lib', 'supplierInvoicesData.ts'), /voucher_number/)
})

test('PDF.js: a dependency loaded only by pdfFirstPage, through a dynamic import, worker included', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.dependencies['pdfjs-dist'])
  const pdf = read('src', 'lib', 'pdfFirstPage.ts')
  assert.match(pdf, /await import\('pdfjs-dist\/legacy\/build\/pdf\.mjs'\)/)
  assert.match(pdf, /new URL\(\s*'pdfjs-dist\/legacy\/build\/pdf\.worker\.min\.mjs',\s*import\.meta\.url,?\s*\)/)
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
    }
  }
  walk(path.join(ROOT, 'src'))
  walk(path.join(ROOT, 'app'))
  const users = files.filter((f) => /pdfjs-dist/.test(fs.readFileSync(f, 'utf8')))
  // 0266 (2026-12-21): «استخراج كروت الساعات» renders a timesheet's pages
  // with it too, through the same dynamic import and worker.
  assert.deepEqual(users.map((f) => path.relative(ROOT, f).replace(/\\/g, '/')), [
    'src/lib/pdfFirstPage.ts',
    'src/lib/timesheetExtractRun.ts',
  ])
  const timesheet = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'timesheetExtractRun.ts'), 'utf8')
  assert.match(timesheet, /await import\('pdfjs-dist\/legacy\/build\/pdf\.mjs'\)/)
  assert.match(timesheet, /new URL\(\s*'pdfjs-dist\/legacy\/build\/pdf\.worker\.min\.mjs',\s*import\.meta\.url,?\s*\)/)
  assert.ok(!/^import .*pdfjs-dist/m.test(timesheet))
})

test('the sheet: the header, the parties, the table, then the picture beside the totals box; no footer, no payment, no signatures', () => {
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierPaymentVoucherPrintSheet.tsx')
  for (const key of ['supplierVoucherTitle', 'supplierVoucherIssueDate', 'supplierStmtMonth', 'supplierPoSupplier', 'supplierVoucherCr', 'supplierVoucherVatNumber', 'supplierStmtIban', 'supplierVoucherEquipment', 'supplierVoucherProject', 'supplierStmtUnit', 'supplierStmtQuantity', 'supplierStmtUnitPrice', 'supplierVoucherDue', 'supplierVoucherInvoiceHeading'])
    assert.ok(sheet.includes(`'${key}'`) || sheet.includes(`"${key}"`), key)
  // The owner's edited frame (2026-12-16): no box «صورة فاتورة المورد», no
  // company footer; no payment block and no signatures.
  for (const gone of ['supplierVoucherImage', 'CompanyFooter', 'COMPANY_PROFILE', 'supplierPayDate', 'supplierPayRecordedBy', 'Prepared', 'اعده', 'اعتمده'])
    assert.ok(!new RegExp(`\\b${gone}\\b`).test(sheet), gone)
  // The statement's totals box, page CSS and constants are shared; its
  // figures are the invoice's stored totals.
  assert.match(sheet, /TotalsBox,[\s\S]*from '\.\/SupplierStatementPrintSheet'/)
  assert.match(sheet, /<TotalsBox\s+subtotal=\{totals\.subtotal\}\s+vat=\{totals\.vat\}\s+total=\{totals\.total\}\s+rate=\{totals\.vatRate \?\? undefined\}\s+\/>/)
  // The last line reads «الاجمالي / Total», the box's own default (owner
  // 2026-12-16, on his frame 528:75901; it read «المبلغ المسدد» for a day).
  assert.doesNotMatch(sheet, /totalKey=/)
  assert.match(sheet, /quotationPageCss\(issuedAt, 'both'\)/)
  // One row under the table: the picture first (the start, the right),
  // the totals box last, both from the top; 44 between them.
  assert.match(sheet, /const PICTURE_GAP_PX = 44/)
  assert.match(sheet, /beside: width - totalsWidth - PICTURE_GAP_PX/)
  const row = sheet.slice(sheet.indexOf('{page === tableLast && ('), sheet.indexOf('{pictureLast && page === last'))
  assert.match(row, /className="flex break-inside-avoid items-start justify-between"/)
  assert.ok(row.indexOf('<VoucherPictureImage') < row.indexOf('<VoucherTotalsBox'))
  // Print waits for the picture to load and decode.
  assert.match(sheet, /if \(picture && !pictureSettled && !pictureRef\.current\?\.complete\) return/)
  assert.match(sheet, /pictureRef\.current\.decode\(\)/)
  // The number line only when a number is given; the file name falls back
  // to the supplier's invoice number while the voucher number is hidden.
  assert.match(sheet, /\{number && \(\s*<p className="mt-0\.5 text-\[12px\] tabular-nums" dir="ltr">\s*\{number\}/)
  assert.match(sheet, /document\.title = sheetDocName\(invoiceNumber\)/)
  assert.match(sheet, /title: sheetDocName\(invoiceNumber\),/)
  // The columns of the two drawings.
  assert.match(sheet, /full: \[24, 180, 180, 52, 60, 100, 120\]/)
  assert.match(sheet, /compact: \[24, 120, 240, 52, 60, 100, 120\]/)
  // object-contain: the picture is never cropped or stretched.
  assert.match(sheet, /className="block border object-contain"/)
  // «فاتورة المورد» over the picture (owner 2026-12-16, on `528:75901`):
  // regular 8.3 px on a 10 px line, centred, 8 px above it; measured and
  // taken from the picture's room; only with a picture.
  assert.match(sheet, /<div data-voucher=\{measuring \? 'caption' : undefined\} className="pb-2">\s*<p className="text-center text-\[8\.3px\] font-normal leading-\[10px\] text-fg">\s*\{ar\('supplierVoucherInvoiceHeading'\)\}/)
  assert.match(sheet, /<div className="shrink-0" style=\{\{ width: size\.width \}\}>\s*<VoucherPictureHeading \/>\s*<img/)
  assert.match(sheet, /caption: height\(root\.querySelector\('\[data-voucher="caption"\]'\)\)/)
  // The statement keeps its footer.
  const statement = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  assert.match(statement, /<CompanyFooter company=\{company\} \/>/)
})

test('the button: in the payment card of a paid invoice, for purchasing.view; refusals are toasts', () => {
  const page = read('src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx')
  assert.match(page, /const canPrintVoucher = can\('purchasing\.view'\)/)
  assert.match(page, /<SupplierPaymentVoucherButton invoice=\{invoice\} onStale=\{\(\) => void reload\(\)\} \/>/)
  const card = read('src', 'components', 'supplierInvoices', 'SupplierInvoicePayment.tsx')
  assert.match(card, /\{status !== 'held' && voucherAction\}/)
  assert.match(card, /\{canManage && actions\.undo && \(/)
  const button = read('src', 'components', 'supplierInvoices', 'SupplierPaymentVoucherButton.tsx')
  assert.match(button, /const outcome = await voucher\.print\(invoice\)/)
  assert.match(button, /toast\(\{ title: t\(VOUCHER_FAILURE_KEYS\[reason\]\), tone: 'danger' \}\)/)
  assert.match(button, /if \(reason === 'stale'\) onStale\(\)/)
  assert.match(button, /if \(!outcome\.ok\) failed\(outcome\.reason\)/)
  // The preparation is shared with «مستخلص السداد» of an unpaid invoice.
  const hook = read('src', 'components', 'supplierInvoices', 'useSupplierVoucher.tsx')
  assert.match(hook, /if \(SHOW_VOUCHER_NUMBER && head\.kind === 'no_number'\) return 'no_number'/)
  assert.match(hook, /invoiceNumber=\{prepared\.invoiceNumber\}/)
  assert.match(hook, /return error instanceof VoucherFileError \? 'file' : 'other'/)
  assert.match(hook, /if \(head\.filePath\) picture = await loadVoucherPicture/)
  assert.match(hook, /no_number: 'supplierVoucherNoNumber'/)
  assert.match(hook, /file: 'supplierVoucherFileFailed'/)
  assert.match(hook, /other: 'supplierVoucherFailed'/)
})

test('the copy: Arabic and English together, no hamza on alif, no banned phrases', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const keys = ['supplierVoucherPrint', 'supplierVoucherTitle', 'supplierVoucherIssueDate', 'supplierVoucherEquipment', 'supplierVoucherProject', 'supplierVoucherDue', 'supplierVoucherCr', 'supplierVoucherVatNumber', 'supplierVoucherAmountPaid', 'supplierVoucherInvoiceHeading', 'supplierVoucherNoNumber', 'supplierVoucherHeld', 'supplierVoucherFileFailed', 'supplierVoucherFailed']
  for (const key of keys) {
    const lines = tr.split('\n').filter((l) => l.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]|يرجى|بنجاح|تم /, key)
  }
  assert.ok(tr.includes("supplierVoucherPrint: 'طباعة مستخلص السداد'"))
})

// The owner 2026-12-16 («طيب طبق المايقراشن, بس مبدئيا بيكون مخفي لين نحتاج
// نظهره»): 0250 is applied and keeps numbering paid invoices, but the number
// is hidden — one switch, off, and nothing asks the database for it.
test('the voucher number is hidden: the switch is off and the press reads no number', async () => {
  assert.equal(lib.SHOW_VOUCHER_NUMBER, false)
  assert.match(read('src', 'lib', 'supplierPaymentVoucher.ts'), /^export const SHOW_VOUCHER_NUMBER: boolean = false$/m)
  const asked = []
  const answer = (row, error = null) => ({
    from(table) {
      assert.equal(table, 'supplier_invoice_list')
      return {
        select(columns) {
          asked.push(columns)
          return { eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }
        },
      }
    },
  })
  const load = (client) =>
    loadLib('supplierPaymentVoucherData', {
      '@/lib/supabase': { supabase: client },
      '@/lib/supabaseResult': { unwrapRows: (r) => r.data },
      '@/lib/supplierInvoices': invoices,
      '@/lib/supplierInvoicesData': { SUPPLIER_INVOICE_BUCKET: 'supplier-invoices' },
      '@/lib/supplierPaymentVoucher': lib,
    })
  // A paid invoice without a number still prints (no refusal), and the
  // number is neither asked for nor passed on.
  const paid = load(
    answer({
      payment_status: 'paid',
      file_path: 'a/b.pdf',
      file_type: 'application/pdf',
      subtotal: '64620.00',
      vat_rate: '15.00',
      vat_amount: '9693.00',
      total: '74313.00',
    }),
  )
  assert.deepEqual(JSON.parse(JSON.stringify(await paid.fetchVoucherHead('inv'))), {
    kind: 'ok',
    number: null,
    status: 'paid',
    filePath: 'a/b.pdf',
    fileType: 'application/pdf',
    // The invoice's own stored totals.
    totals: { subtotal: 64620, vatRate: 15, vat: 9693, total: 74313 },
  })
  // A database answering 42703 is an error, not «no number», while hidden.
  const broken = load(answer(null, { code: '42703', message: 'x' }))
  await assert.rejects(() => broken.fetchVoucherHead('inv'))
  assert.ok(asked.length === 2 && asked.every((c) => !c.includes('voucher_number')), String(asked))
  // Turned on, the same reader asks for it and refuses a missing one.
  const shown = load(answer({ payment_status: 'paid', voucher_number: null, file_path: null, file_type: null }))
  assert.equal((await shown.fetchVoucherHead('inv', true)).kind, 'no_number')
  assert.ok(asked[2].includes('voucher_number'))
})
