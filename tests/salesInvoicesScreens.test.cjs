// «فواتير المبيعات» (migration 0236), stage 2: the screens — the list, «فاتورة
// جديدة» and the invoice page. The pure rules (the preview totals with the
// VAT rounded as the database does, what the save sends, the Arabic counts,
// the URLs, the token map against every token 0236 raises), the routes and
// the navigation, and the copy (the name «فاتورة المبيعات», no hamza-alif).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const exists = (...parts) => fs.existsSync(path.join(ROOT, ...parts))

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
const lib = loadLib('salesInvoices')
const nav = loadLib('navPermissions')
const titles = loadLib('pageTitle')
const trail = loadLib('pageTrail')
const back = loadLib('backNavigation')
const ready = (entries) => ({
  status: 'ready',
  permissions: new Map(entries),
})

const MIGRATION = read(
  'supabase',
  'migrations',
  '20261209140000_0236_sales_invoices.sql',
)

const NEW_FILES = [
  ['src', 'lib', 'salesInvoices.ts'],
  ['src', 'lib', 'salesInvoicesData.ts'],
  ['src', 'screens', 'sales', 'SalesInvoicesListScreen.tsx'],
  ['src', 'screens', 'sales', 'SalesInvoiceNewScreen.tsx'],
  ['src', 'screens', 'sales', 'SalesInvoiceDetail.tsx'],
  ['src', 'components', 'salesInvoices', 'InvoiceLineParts.tsx'],
  ['src', 'components', 'salesInvoices', 'InvoiceableMonthsCard.tsx'],
  ['src', 'components', 'salesInvoices', 'SalesInvoiceDialogs.tsx'],
  ['src', 'components', 'salesInvoices', 'SalesInvoiceFileButton.tsx'],
  ['src', 'components', 'salesInvoices', 'SalesInvoiceFormParts.tsx'],
  ['src', 'components', 'salesInvoices', 'SalesInvoiceLinesCard.tsx'],
]

/** The `// sales invoices (0236)` … `// end sales invoices (0236)` block of
 *  each language. */
function translationBlocks() {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = []
  const pattern =
    /\/\/ sales invoices \(0236\)\n([\s\S]*?)\/\/ end sales invoices \(0236\)/g
  let match
  while ((match = pattern.exec(source))) blocks.push(match[1])
  return blocks
}

function blockEntries(block) {
  const entries = new Map()
  const pattern = /^\s+(\w+): '((?:[^'\\]|\\.)*)',$/gm
  let match
  while ((match = pattern.exec(block))) entries.set(match[1], match[2])
  return entries
}

// --- Totals ----------------------------------------------------------------------------

test('the totals mirror sales_invoice_refresh_totals (VAT 15%, rounded to halalas)', () => {
  assert.deepEqual(plain(lib.salesInvoiceTotals([])), {
    subtotal: 0,
    vat: 0,
    total: 0,
  })
  // The drawing's invoice: 196,515.37 → 29,477.31 (29,477.3055 rounded) → 225,992.68.
  assert.deepEqual(plain(lib.salesInvoiceTotals(['196515.37'])), {
    subtotal: 196515.37,
    vat: 29477.31,
    total: 225992.68,
  })
  // Two-decimal amounts never drift in the sum (0.1 + 0.2).
  assert.equal(lib.salesInvoiceTotals([0.1, 0.2]).subtotal, 0.3)
  // Half a halala goes up (round half away from zero): 0.10 × 15% = 0.015.
  assert.equal(lib.salesInvoiceTotals(['0.10']).vat, 0.02)
  assert.equal(lib.salesInvoiceTotals(['0.30']).vat, 0.05)
  // Null and empty amounts count as nothing.
  assert.equal(lib.salesInvoiceTotals([null, '', '10']).subtotal, 10)
  assert.equal(lib.SALES_INVOICE_VAT_RATE, 15)
  assert.match(MIGRATION, /vat_rate numeric\(5, 2\) NOT NULL DEFAULT 15/)
  assert.match(MIGRATION, /round\(v_subtotal \* i\.vat_rate \/ 100, 2\)/)
})

// --- The months of «فاتورة جديدة» ----------------------------------------------------

const month = (id, extra = {}) => ({
  id,
  month: '2026-10-01',
  card_id: `card-${id}`,
  company_id: 'c1',
  display_status: 'ready',
  client_due_basic: '100.00',
  client_due_total: '100.00',
  additional_pct_missing: false,
  ...extra,
})

test('the first choices tick every invoiceable month, not a held or blocked one', () => {
  const rows = [
    month('a'),
    month('b', { display_status: 'held' }),
    month('c', { client_due_basic: null, client_due_total: null }),
    month('d', { additional_pct_missing: true }),
  ]
  const choices = lib.initialInvoiceChoices(rows)
  assert.equal(choices.a.ticked, true)
  assert.equal(choices.b.ticked, false)
  assert.equal(choices.c.ticked, false)
  assert.equal(choices.d.ticked, false)
  assert.equal(lib.invoiceMonthBlock(rows[2]), 'unpriced')
  assert.equal(lib.invoiceMonthBlock(rows[3]), 'additional_missing')
  assert.equal(lib.invoiceMonthBlock(rows[0]), null)
})

test('the save sends the ticked months and holds only a newly unticked ready one', () => {
  const rows = [
    month('a'),
    month('b'),
    month('h', { display_status: 'held' }),
    month('h2', { display_status: 'held' }),
    month('x', { client_due_basic: null }),
  ]
  const choices = {
    a: { ticked: true, reasonId: '', note: '' },
    b: { ticked: false, reasonId: 'r-other', note: '  خلاف على الساعات ' },
    h: { ticked: true, reasonId: '', note: '' },
    h2: { ticked: false, reasonId: '', note: '' },
    // A blocked month is never sent, even if ticked by mistake.
    x: { ticked: true, reasonId: '', note: '' },
  }
  const payload = plain(lib.salesInvoiceSavePayload(rows, choices))
  assert.deepEqual(payload.monthIds, ['a', 'h'])
  assert.deepEqual(payload.holds, [
    {
      card_id: 'card-b',
      month: '2026-10-01',
      reason_id: 'r-other',
      note: 'خلاف على الساعات',
    },
  ])
  assert.equal(lib.needsHoldReason(rows[1], choices.b), true)
  assert.equal(lib.needsHoldReason(rows[3], choices.h2), false)
  assert.equal(lib.needsHoldReason(rows[4], choices.x), false)

  const preview = plain(lib.salesInvoicePreview(rows, choices))
  assert.equal(preview.count, 2)
  assert.equal(preview.subtotal, 200)
  assert.equal(preview.vat, 30)
  assert.equal(preview.total, 230)
  assert.equal(preview.outside, 3)
})

// --- Counts and months ------------------------------------------------------------------

test('Arabic counts agree with the number', () => {
  const forms = [1, 2, 3, 10, 11, 99, 100, 101, 102, 103, 110, 111].map(
    lib.countForm,
  )
  assert.deepEqual(forms, [
    'one',
    'two',
    'few',
    'few',
    'many',
    'many',
    'many',
    'many',
    'many',
    'few',
    'few',
    'many',
  ])
  const ar = blockEntries(translationBlocks()[0])
  const t = (key) => ar.get(key) ?? key
  assert.equal(lib.unitsCountText(1, t), 'معدة واحدة')
  assert.equal(lib.unitsCountText(2, t), 'معدتان')
  assert.equal(lib.unitsCountText(3, t), '3 معدات')
  assert.equal(lib.unitsCountText(11, t), '11 معدة')
  assert.equal(lib.projectsCountText(7, t), '7 مشاريع')
  assert.equal(lib.invoicesCountText(2, t), 'فاتورتان')
})

test('the month labels', () => {
  assert.equal(lib.invoiceMonthLabel('2026-10-01', 'ar'), 'اكتوبر 2026')
  assert.equal(lib.invoiceMonthShort('2026-10-01', 'ar'), 'اكتوبر (10)')
  assert.equal(lib.invoiceMonthLabel('2026-04-01', 'en'), 'April 2026')
  assert.equal(
    lib.invoiceMonthsRange('2026-09-01', '2026-10-01', 'ar'),
    'سبتمبر 2026 – اكتوبر 2026',
  )
  assert.equal(lib.invoiceMonthsRange('2026-10-01', '2026-10-01', 'ar'), 'اكتوبر 2026')
  assert.deepEqual(plain(lib.recentMonthStarts('2026-01-15', 3)), [
    '2026-01-01',
    '2025-12-01',
    '2025-11-01',
  ])
})

// --- URLs ------------------------------------------------------------------------------

test('the URLs of the three pages, and the context of «فاتورة جديدة»', () => {
  const id = '6f1b2a34-1111-4222-8333-944455556666'
  const m1 = '0a1b2c3d-1111-4222-8333-944455556666'
  const m2 = '1a1b2c3d-1111-4222-8333-944455556666'
  assert.equal(lib.SALES_INVOICES_PATH, '/sales/invoices')
  assert.equal(lib.salesInvoicePath(id), `/sales/invoices/${id}`)
  assert.equal(lib.newSalesInvoiceHref(), '/sales/invoices/new')
  const href = lib.newSalesInvoiceHref({
    companyId: id,
    monthIds: [m1, m2],
    back: '/operations/hours?month=2026-10',
  })
  assert.ok(href.startsWith('/sales/invoices/new?'))
  const parsed = plain(lib.parseNewSalesInvoiceQuery(href.split('?')[1]))
  assert.deepEqual(parsed, {
    companyId: id,
    monthIds: [m1, m2],
    back: '/operations/hours?month=2026-10',
  })
  // Not an id, not an in-app path: dropped.
  assert.deepEqual(
    plain(
      lib.parseNewSalesInvoiceQuery(
        `company=x&months=${m1},nope,${m1}&back=https://evil.example`,
      ),
    ),
    { companyId: null, monthIds: [m1], back: null },
  )
  assert.equal(lib.safeBackPath('//evil.example'), null)
  assert.equal(lib.safeBackPath('/\\evil'), null)
  assert.equal(lib.safeBackPath('/operations/hours'), '/operations/hours')
})

test('the file path has the shape the 0236 policies accept', () => {
  const id = '6f1b2a34-1111-4222-8333-944455556666'
  const filePath = lib.salesInvoiceFilePath(
    id,
    { name: 'فاتورة INV 1042.pdf', type: 'application/pdf' },
    'abc',
  )
  const parts = filePath.split('/')
  assert.equal(parts.length, 2)
  assert.equal(parts[0], id)
  assert.match(parts[1], /^abc-[A-Za-z0-9._-]+\.pdf$/)
  assert.equal(
    lib.salesInvoiceFileError({ type: 'image/gif', size: 10 }),
    'salesInvoiceErrFileType',
  )
  // 0241 (owner 2026-12-12): no size limit of ours.
  assert.equal(
    lib.salesInvoiceFileError({ type: 'application/pdf', size: 500 * 1024 * 1024 }),
    null,
  )
  assert.equal(lib.salesInvoiceFileError({ type: 'application/pdf', size: 0 }), 'salesInvoiceErrFileEmpty')
  assert.equal(lib.isStorageSizeRefusal({ statusCode: '413', message: 'x' }), true)
  assert.equal(lib.isStorageSizeRefusal({ message: 'The object exceeded the maximum allowed size' }), true)
  assert.equal(lib.isStorageSizeRefusal({ message: 'new row violates row-level security policy' }), false)
  assert.equal(lib.isStorageSizeRefusal(null), false)
  assert.equal(lib.salesInvoiceFileError({ type: 'image/png', size: 1 }), null)
  assert.match(MIGRATION, /5242880,\n  ARRAY\['application\/pdf', 'image\/jpeg', 'image\/png', 'image\/webp'\]/)
})

// --- Tokens ----------------------------------------------------------------------------

test('the token map covers every token 0236 raises, and the hold tokens', () => {
  const raised = new Set()
  for (const match of MIGRATION.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g))
    raised.add(match[1])
  // assert_sales_manage (sales_manage_required) and the hold functions.
  for (const token of [
    'sales_manage_required',
    'sales_approve_required',
    'invalid_hold_reason',
    'hold_note_required',
    'invalid_note',
    'card_month_invoiced_locked',
  ])
    raised.add(token)
  assert.ok(raised.size >= 20)
  const mapped = new Set(lib.SALES_INVOICE_ERROR_TOKENS)
  for (const token of raised) assert.ok(mapped.has(token), token)

  const ar = blockEntries(translationBlocks()[0])
  for (const key of Object.values(lib.SALES_INVOICE_ERROR_MESSAGES))
    assert.ok(ar.has(key), key)

  const message = (text, code) =>
    lib.salesInvoiceErrorMessage({ message: text, code })
  assert.equal(message('sales_invoice_number_taken', '23505'), 'salesInvoiceErrNumberTaken')
  assert.equal(message('card_month_not_found'), 'salesInvoiceErrMonthGone')
  assert.equal(message('sales_invoice_not_found'), 'salesInvoiceErrNotFound')
  assert.equal(message('something else'), 'salesInvoiceSaveFailed')
  assert.equal(lib.salesInvoiceErrorMessage(null), 'salesInvoiceSaveFailed')
})

// --- Routes and navigation --------------------------------------------------------------

test('the routes resolve, before the client PO id fallback', () => {
  assert.equal(nav.routePageOf(['sales', 'invoices']), 'sales/invoices')
  assert.equal(nav.routePageOf(['sales', 'invoices', 'new']), 'sales/invoices/new')
  assert.equal(nav.routePageOf(['sales', 'invoices', 'abc']), 'sales/invoices/:id')
  assert.equal(nav.routePageOf(['sales', 'quotations']), 'sales/quotations')
  assert.equal(nav.routePageOf(['sales', 'abc']), 'sales/:id')
  // 2026-12-13: the pages hang under «الفواتير»; /invoices opens this list.
  assert.equal(nav.navKeyOfPage('sales/invoices'), 'invoices')
  assert.equal(nav.navKeyOfPage('sales/invoices/new'), 'invoices')
  assert.equal(nav.navKeyOfPage('sales/invoices/:id'), 'invoices')
  assert.equal(nav.routePageOf(['invoices']), 'sales/invoices')
})

test('«فواتير المبيعات» is the first child of «الفواتير», gated on sales.view', () => {
  // 2026-12-13 (owner «سوي تاب جديدة, الفواتير, وتحتها فواتير المبيعات
  // وفواتير الموردين»): it left «المبيعات», where 0236 had listed it first.
  const invoices = nav.NAV_ENTRIES.find((entry) => entry.key === 'invoices')
  assert.equal(invoices.children[0].key, 'sales/invoices')
  const sales = nav.NAV_ENTRIES.find((entry) => entry.key === 'sales')
  assert.ok(!sales.children.some((child) => child.key === 'sales/invoices'))
  assert.deepEqual(plain(nav.pageGate('sales/invoices')), [{ key: 'sales.view' }])
  assert.deepEqual(plain(nav.pageGate('sales/invoices/:id')), [{ key: 'sales.view' }])

  const reader = nav.planShell(ready([['sales.view', 'all']]))
  assert.ok(reader.pages.has('sales/invoices'))
  assert.ok(reader.pages.has('sales/invoices/:id'))
  assert.ok(!reader.pages.has('sales/invoices/new'))
  const manager = nav.planShell(
    ready([
      ['sales.view', 'all'],
      ['sales.manage', 'all'],
    ]),
  )
  assert.ok(manager.pages.has('sales/invoices/new'))
  // sales.manage alone opens nothing of it.
  const writerOnly = nav.planShell(ready([['sales.manage', 'all']]))
  assert.ok(!writerOnly.pages.has('sales/invoices/new'))

  const app = read('src', 'App.tsx')
  assert.match(app, /'sales\/invoices': 'salesInvoices',/)
  assert.match(app, /import\('@\/screens\/sales\/SalesInvoicesListScreen'\)/)
  assert.match(app, /import\('@\/screens\/sales\/SalesInvoiceNewScreen'\)/)
  assert.match(app, /import\('@\/screens\/sales\/SalesInvoiceDetail'\)/)
})

test('the tab titles and the trail', () => {
  const t = (key) => `[${key}]`
  assert.equal(
    titles.tabTitle('sales/invoices', t, null),
    '[salesInvoices] · [navInvoices]',
  )
  assert.equal(
    titles.tabTitle('sales/invoices/:id', t, 'INV-1042'),
    'INV-1042 · [salesInvoices]',
  )
  const pageTrail = plain(trail.pageTrail('sales/invoices/:id', t, 'INV-1042'))
  assert.deepEqual(
    pageTrail.crumbs.map((crumb) => crumb.label),
    ['[navInvoices]', '[salesInvoices]', 'INV-1042'],
  )
  assert.equal(pageTrail.parentPath, '/sales/invoices')
  const formTrail = plain(trail.pageTrail('sales/invoices/new', t, null))
  assert.deepEqual(
    formTrail.crumbs.map((crumb) => crumb.label),
    ['[navInvoices]', '[salesInvoices]', '[salesInvoiceNew]'],
  )
  assert.equal(back.isTransientPath('/sales/invoices/new'), true)
})

// --- Copy ------------------------------------------------------------------------------

test('the new files exist and never say «فاتورة العميل» / «فواتير العملاء»', () => {
  for (const parts of NEW_FILES) {
    assert.ok(exists(...parts), parts.join('/'))
    const source = read(...parts)
    assert.doesNotMatch(source, /فاتورة العميل|فواتير العملاء/, parts.join('/'))
  }
  for (const block of translationBlocks())
    assert.doesNotMatch(block, /فاتورة العميل|فواتير العملاء/)
})

test('one Arabic and one English block, the same keys, no hamza-alif', () => {
  const blocks = translationBlocks()
  assert.equal(blocks.length, 2)
  const ar = blockEntries(blocks[0])
  const en = blockEntries(blocks[1])
  assert.ok(ar.size > 100)
  assert.deepEqual([...ar.keys()], [...en.keys()])
  for (const [key, value] of ar) {
    assert.ok(key.startsWith('salesInvoice'), key)
    assert.doesNotMatch(value, /[أإآ]/, key)
    // The wording rules of 2026-12-03.
    assert.doesNotMatch(value, /بنجاح|يرجى|حدث خطأ|لم يتم|اضغط|انقر/, key)
  }
})

test('the screens use the shared pieces: AppLink, RiyalSign through Price, the Zod schema', () => {
  const list = read('src', 'screens', 'sales', 'SalesInvoicesListScreen.tsx')
  assert.match(list, /rowHref=\{\(row\) => salesInvoicePath\(row\.id\)\}/)
  assert.match(list, /cellTextClassName="text-\[13px\]"/)
  assert.match(list, /<AppLink href=\{SALES_INVOICE_NEW_PATH\}>/)
  const form = read('src', 'screens', 'sales', 'SalesInvoiceNewScreen.tsx')
  assert.match(form, /salesInvoiceFormErrors\(values\)/)
  assert.match(form, /mapDatabaseErrorToField\(/)
  // 0253: a hold inside the invoice needs «التشغيل: اعتماد الساعات».
  assert.match(form, /can\('hours\.approve'\)/)
  assert.match(form, /\?upload=failed/)
  const validation = read('src', 'lib', 'formValidation.ts')
  assert.match(validation, /export const salesInvoiceFormSchema = z/)
  for (const parts of NEW_FILES) {
    const source = read(...parts)
    // Tokens only: no palette colours, no hex, no left / right utilities.
    assert.doesNotMatch(
      source,
      /\b(?:text|bg|border)-(?:gray|red|green|amber|emerald|slate|zinc)-\d/,
      parts.join('/'),
    )
    assert.doesNotMatch(source, /#[0-9a-fA-F]{6}\b/, parts.join('/'))
    assert.doesNotMatch(source, /\b(?:ml|mr|pl|pr|left|right)-\d/, parts.join('/'))
  }
})

// --- The hours page (owner 2026-12-09): «اصدار فاتورة» in the row menu and on
// the selection, and the invoice number in place of the status word.

test('the hours page issues an invoice for ready months and links invoiced ones', () => {
  const lib = read('src', 'lib', 'operationsHours.ts')
  assert.match(
    lib,
    /export function slotInvoiceable\([\s\S]*?canManage && row\.display_status === 'ready' && Boolean\(row\.month_id\)/,
  )
  assert.match(lib, /export function bulkInvoiceIds\([\s\S]*?slotInvoiceable\(row, canManage\)/)

  const data = read('src', 'lib', 'operationsHoursData.ts')
  assert.match(
    data,
    /from\('sales_invoice_lines'\)\s*\.select\('card_month_id,invoice:sales_invoices\(id,invoice_number\)'\)\s*\.in\('card_month_id'/,
  )

  const row = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(row, /status === 'invoiced' && invoice \? \(\s*<AppLink\s+href=\{salesInvoicePath\(invoice\.id\)\}/)
  assert.match(row, /<AppLink\s+href=\{invoiceHref\}/)
  assert.ok(row.includes("t('salesInvoiceIssue')"))

  const panel = read('src', 'components', 'operations', 'hours', 'HoursProjectPanel.tsx')
  assert.match(panel, /<AppLink href=\{selection\.invoiceHref\}>/)

  const screen = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(screen, /newSalesInvoiceHref\(\{ companyId, monthIds, back: backHere \}\)/)
  assert.match(screen, /invoiceCount: canInvoice \? invoiceIds\.length : null/)
  assert.match(screen, /fetchHoursMonthInvoices\(ids, controller\.signal\)/)

  const tr = read('src', 'i18n', 'translations.ts')
  assert.ok(tr.includes("salesInvoiceIssue: 'اصدار فاتورة',"))
  assert.ok(tr.includes("salesInvoiceIssue: 'Issue invoice',"))
})

test('the list shows no figure by invoice date (owner 2026-12-10); the invoice-date column stays', () => {
  const screen = read('src', 'screens', 'sales', 'SalesInvoicesListScreen.tsx')
  assert.ok(!screen.includes('invoiced_month_subtotal'))
  assert.ok(!screen.includes('invoiced_month_invoices'))
  assert.ok(!screen.includes('salesInvoiceInvoicedMonth'))
  assert.equal((screen.match(/<StatCard\b/g) || []).length, 2)
  assert.ok(screen.includes('salesInvoiceReadyTitle'))
  assert.ok(screen.includes('salesInvoiceHeldTitle'))
  assert.ok(screen.includes('invoice_date'))
  const tr = read('src', 'i18n', 'translations.ts')
  assert.ok(!tr.includes('salesInvoiceInvoicedMonth'))
})
