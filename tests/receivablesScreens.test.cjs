// «مديونيات العملاء», stage 2 (2026-12-22): the page with its three tabs and
// the client + project page, over the 0277 readers. The lib's rules run;
// the screens and the wiring are read as source.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInContext(
    `(function (exports, require) {${output}\n})`,
    vm.createContext({ URLSearchParams }),
    { filename: file },
  )(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const lib = load('receivables')

/** The Arabic block of translations.ts, from a key of it to its end. */
function blockOf(source, from) {
  const blockStart = source.lastIndexOf('\n  ar: {', from)
  return source.slice(blockStart, source.indexOf('\n  },', from))
}

const SCREEN_FILES = [
  ['src', 'components', 'receivables', 'parts.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesInvoicesTab.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesClientsTab.tsx'],
  ['src', 'components', 'receivables', 'useReceivablesUrl.ts'],
  ['src', 'screens', 'receivables', 'ReceivablesScreen.tsx'],
  ['src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx'],
  // «نظرة عامة» (2026-12-23).
  ['src', 'components', 'receivables', 'overviewParts.tsx'],
  // «السدادات» (2026-12-23).
  ['src', 'components', 'receivables', 'ReceivablesPaymentsTab.tsx'],
]

/** Stage 3: the dialogs of the writes. */
const DIALOG_FILES = [
  ['src', 'components', 'receivables', 'dialogParts.tsx'],
  ['src', 'components', 'receivables', 'ReceivableInvoiceDialog.tsx'],
  ['src', 'components', 'receivables', 'ReceivableBalanceDialog.tsx'],
  ['src', 'components', 'receivables', 'ReceivablePaymentDialog.tsx'],
  ['src', 'components', 'receivables', 'ReceivableVoidDialog.tsx'],
  // Stage 4: «كشف حساب».
  ['src', 'components', 'receivables', 'ReceivableStatementDialog.tsx'],
  ['src', 'components', 'receivables', 'ReceivableStatementSheet.tsx'],
  ['src', 'components', 'receivables', 'ReceivableFigureCards.tsx'],
  // 0290: «اشعار دائن».
  ['src', 'components', 'receivables', 'ReceivableCreditNoteDialog.tsx'],
]
const MIGRATION_0276 = read(
  'supabase',
  'migrations',
  fs
    .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
    .find((name) => name.includes('_0276_')),
)

function item(fields) {
  return {
    id: fields.id,
    kind: 'old',
    issue_date: '2026-12-01',
    total: 100,
    paid: 0,
    remaining: 100,
    age_days: 10,
    status: 'unpaid',
    is_open: true,
    ...fields,
  }
}

test('the routes: tabs in the URL, the client + project page, «بدون مشروع»', () => {
  assert.equal(lib.openReceivablesTab(null, lib.RECEIVABLES_TABS), 'board')
  assert.equal(lib.openReceivablesTab('clients', lib.RECEIVABLES_TABS), 'clients')
  assert.equal(lib.openReceivablesTab('x', lib.RECEIVABLES_TABS), 'board')
  assert.equal(lib.readInvoiceChip('late'), 'late')
  assert.equal(lib.readInvoiceChip('open'), 'all')
  assert.equal(lib.receivableAccountPath('c1'), '/receivables/c1')
  assert.equal(lib.receivableAccountPath('c1', 'p1'), '/receivables/c1/p1')
  assert.equal(lib.receivableAccountPath('c1', null), '/receivables/c1/none')
  assert.equal(lib.projectOfSegment(undefined), undefined)
  assert.equal(lib.projectOfSegment('none'), null)
  assert.equal(lib.projectOfSegment('p1'), 'p1')
})

test('the status mirrors 0277: «متاخرة» past 30 days wins over «مسددة جزئيا»', () => {
  assert.equal(lib.RECEIVABLE_LATE_DAYS, 30)
  assert.equal(lib.receivableStatus(100, 100, 200), 'paid')
  assert.equal(lib.receivableStatus(100, 40, 31), 'late')
  assert.equal(lib.receivableStatus(100, 40, 30), 'partial')
  assert.equal(lib.receivableStatus(100, 0, 5), 'unpaid')
  const sql = read(
    'supabase',
    'migrations',
    '20261223110000_0277_receivables_readers.sql',
  )
  assert.match(sql, /receivable_late_days\(\)[\s\S]*?30/)
})

test('the age bands: 0-30, 31-60, 61-90, over 90; only what is open counts', () => {
  assert.equal(lib.ageBandOf(0), '0_30')
  assert.equal(lib.ageBandOf(30), '0_30')
  assert.equal(lib.ageBandOf(31), '31_60')
  assert.equal(lib.ageBandOf(90), '61_90')
  assert.equal(lib.ageBandOf(91), '90_plus')
  const bands = lib.bandsOfItems([
    item({ id: 'a', age_days: 5, remaining: '10.50' }),
    item({ id: 'b', age_days: 45, remaining: 20 }),
    item({ id: 'c', age_days: 120, remaining: 0, is_open: false }),
    item({ id: 'd', age_days: 95, remaining: 7 }),
  ])
  assert.deepEqual({ ...bands }, {
    '0_30': 10.5,
    '31_60': 20,
    '61_90': 0,
    '90_plus': 7,
  })
})

test('the account list: «المفتوحة» folds the paid ones, oldest first by default', () => {
  // The lib runs in its own realm: copy its arrays before comparing.
  const ids = (rows) => Array.from(rows, (row) => row.id)
  const items = [
    item({ id: 'new', issue_date: '2026-12-10', remaining: 50 }),
    item({ id: 'old', issue_date: '2026-09-01', remaining: 10, status: 'late' }),
    item({
      id: 'paid',
      issue_date: '2026-08-01',
      remaining: 0,
      is_open: false,
      status: 'paid',
    }),
  ]
  const open = lib.accountItems(items, 'open', 'oldest')
  assert.deepEqual(ids(open.shown), ['old', 'new'])
  assert.deepEqual(ids(open.folded), ['paid'])
  assert.deepEqual(
    ids(lib.accountItems(items, 'all', 'newest').shown),
    ['new', 'old', 'paid'],
  )
  assert.deepEqual(
    ids(lib.accountItems(items, 'open', 'remaining').shown),
    ['new', 'old'],
  )
  assert.deepEqual(
    ids(lib.accountItems(items, 'late', 'oldest').shown),
    ['old'],
  )
  assert.deepEqual({ ...lib.accountChipCounts(items) }, {
    open: 2,
    late: 1,
    paid: 1,
    all: 3,
  })
})

test('the Arabic counts: one, two, three to ten, eleven and more', () => {
  const words = {
    rcvInvoicesOne: 'فاتورة واحدة',
    rcvInvoicesTwo: 'فاتورتان',
    rcvInvoicesFew: '{count} فواتير',
    rcvInvoicesMany: '{count} فاتورة',
  }
  const t = (key) => words[key]
  const say = (count) => lib.countWords(count, lib.INVOICE_COUNT_KEYS, t)
  assert.equal(say(1), 'فاتورة واحدة')
  assert.equal(say(2), 'فاتورتان')
  assert.equal(say(3), '3 فواتير')
  assert.equal(say(10), '10 فواتير')
  assert.equal(say(11), '11 فاتورة')
  assert.equal(say(0), '0 فاتورة')
})

test('the reads: the 0277 readers, server-side lists, bounded, failing loudly', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  for (const reader of [
    "rpc('receivables_board'",
    "from('receivable_item_list')",
    "from('receivable_client_list')",
    "from('receivable_project_list')",
    "from('receivable_allocation_list')",
    "from('receivable_event_list')",
    "from('receivable_payment_list')",
  ])
    assert.ok(data.includes(reader), reader)
  assert.ok(!data.includes("select('*')"))
  // Deterministic paging: a unique last order.
  assert.match(data, /order\('id'/)
  assert.match(data, /order\('company_id'/)
  assert.match(data, /ACCOUNT_ITEMS_LIMIT = 500/)
  assert.match(data, /ACCOUNT_EVENTS_LIMIT = 15/)
  assert.ok((data.match(/throw /g) ?? []).length >= 6)
  // The lists keep their state in the URL with their own prefixes.
  const invoices = read(...SCREEN_FILES[2])
  const clients = read(...SCREEN_FILES[3])
  assert.match(
    invoices,
    /useDataListState\(\s*receivableInvoicesListConfig,\s*RECEIVABLE_INVOICES_PREFIX/,
  )
  assert.match(
    clients,
    /useDataListState\(\s*receivableClientsListConfig,\s*RECEIVABLE_CLIENTS_PREFIX/,
  )
  assert.equal(lib.RECEIVABLE_INVOICES_PREFIX, 'i')
  assert.equal(lib.RECEIVABLE_CLIENTS_PREFIX, 'c')
  for (const source of [invoices, clients]) {
    assert.match(source, /<ErrorState/)
    assert.match(source, /cellTextClassName="text-\[13px\]"/)
    assert.match(source, /rowHref=/)
  }
})

test('the list configs name only columns of the 0277 views', () => {
  const sql = read(
    'supabase',
    'migrations',
    '20261223110000_0277_receivables_readers.sql',
  )
  const configs = read('src', 'lib', 'listConfigs.ts')
  const block = (name) => {
    const start = configs.indexOf(`export const ${name}`)
    const end = configs.indexOf('\n}\n', start)
    return configs.slice(start, end)
  }
  const viewBody = (name) => {
    const start = sql.indexOf(`CREATE VIEW public.${name}\n`)
    assert.ok(start > 0, name)
    return sql.slice(start, sql.indexOf('COMMENT ON VIEW', start))
  }
  for (const [config, view] of [
    ['receivableInvoicesListConfig', 'receivable_item_list'],
    ['receivableClientsListConfig', 'receivable_client_list'],
    ['receivablePaymentsListConfig', 'receivable_payment_list'],
  ]) {
    const searchBlock = /searchFields: \[([^\]]*)\]/.exec(block(config))[1]
    const fields = [
      ...block(config).matchAll(/key: '(\w+)'/g),
      ...searchBlock.matchAll(/'(\w+)'/g),
    ].map((m) => m[1])
    assert.ok(fields.length >= 4, config)
    // 0299 appends the client's status to receivable_client_list, 0314 «في
    // المحكمة».
    const body =
      view === 'receivable_client_list'
        ? viewBody(view) +
          read('supabase', 'migrations', '20261226130000_0299_receivable_client_status.sql') +
          read('supabase', 'migrations', '20261231120000_0314_receivable_court_companies.sql')
        : viewBody(view)
    for (const field of fields)
      assert.match(body, new RegExp(`\\b${field}\\b`), `${view}.${field}`)
  }
})

test('the wiring: sidebar under «المالية», gates on receivables.view, title, trail', () => {
  const nav = read('src', 'lib', 'navPermissions.ts')
  assert.match(
    nav,
    /key: 'receivables',\s+requires: \[\{ key: 'receivables\.view' \}\]/,
  )
  assert.match(nav, /'receivables\/:id': \[\{ key: 'receivables\.view' \}\]/)
  assert.match(
    nav,
    /if \(first === 'receivables' && second\) return 'receivables\/:id'/,
  )
  assert.match(nav, /'receivables',\n  'receivables\/:id',\n\]/)
  assert.match(
    read('src', 'lib', 'navGroups.ts'),
    /items: \['purchasing', 'sales', 'invoices', 'installments', 'receivables'\]/,
  )
  const title = read('src', 'lib', 'pageTitle.ts')
  assert.match(title, /receivables: \{ kind: 'top', name: 'receivables' \}/)
  assert.match(
    title,
    /'receivables\/:id': \{ kind: 'detail', section: 'receivables' \}/,
  )
  const trail = read('src', 'lib', 'pageTrail.ts')
  assert.match(trail, /const RECEIVABLES: Parent = \['receivables', '\/receivables'\]/)
  assert.match(trail, /'receivables\/:id': \{ parents: \[RECEIVABLES\] \}/)
  const app = read('src', 'App.tsx')
  assert.match(app, /import\('@\/screens\/receivables\/ReceivablesScreen'\)/)
  assert.match(app, /import\('@\/screens\/receivables\/ReceivableAccountScreen'\)/)
  assert.match(app, /receivables: \{ label: 'receivables', icon: <Wallet size=\{18\} \/> \}/)
  assert.match(app, /page === 'receivables\/:id' \? \(\s+<ReceivableAccountScreen/)
  assert.match(app, /\{page === 'receivables' && <ReceivablesScreen \/>\}/)
  const account = read(...SCREEN_FILES[6])
  assert.match(account, /useTabTitle\(/)
  // A sales invoice opens its own page only for a sales reader.
  assert.match(account, /can\('sales\.view'\)/)
  assert.match(account, /href=\{`\/sales\/invoices\/\$\{item\.sales_invoice_id\}`\}/)
})

test('the look: tokens without opacity, logical sides, real links', () => {
  for (const parts of [...SCREEN_FILES, ...DIALOG_FILES]) {
    const source = read(...parts)
    const name = parts.at(-1)
    assert.doesNotMatch(
      source,
      /\b(?:bg|text|border)-(?:gray|slate|zinc|red|green|amber|blue|emerald)-\d/,
      name,
    )
    assert.doesNotMatch(source, /#[0-9a-fA-F]{6}\b/, name)
    // The colour tokens take no opacity modifier (tailwind.config.js).
    assert.doesNotMatch(
      source,
      /\b(?:bg|text|border)-(?:fg|muted|surface(?:-hover)?|danger|warning|success|info|primary)(?:-soft)?\/\d/,
      name,
    )
    assert.doesNotMatch(source, /\b(?:ml|mr|pl|pr|left|right)-\d/, name)
    assert.doesNotMatch(source, /\b(?:text-left|text-right)\b/, name)
    assert.doesNotMatch(source, /\btracking-|\buppercase\b/, name)
    assert.doesNotMatch(source, /window\.location\.href\s*=/, name)
  }
  // The writers are called from the data layer only, never from a screen.
  const all = [...SCREEN_FILES, ...DIALOG_FILES]
    .map((parts) => read(...parts))
    .join('\n')
  assert.doesNotMatch(all, /\bsupabase\b/)
  assert.doesNotMatch(all, /\.rpc\(/)
})

test('the writes: amounts, the spread oldest first, the months, the files', () => {
  assert.equal(lib.parseReceivableAmount(''), null)
  assert.equal(lib.parseReceivableAmount('1,250.50'), 1250.5)
  assert.equal(lib.parseReceivableAmount('١٢٥٠'), 1250)
  assert.ok(Number.isNaN(lib.parseReceivableAmount('12.345')))
  assert.ok(Number.isNaN(lib.parseReceivableAmount('-5')))
  assert.equal(lib.amountText(1250.5), '1250.50')

  // «يتوزع»: oldest first, each takes what remains until the amount ends.
  const items = [
    { id: 'a', remaining: 300 },
    { id: 'b', remaining: 500 },
    { id: 'c', remaining: 200 },
  ]
  assert.deepEqual({ ...lib.distributePayment(600, items) }, { a: 300, b: 300, c: 0 })
  assert.deepEqual({ ...lib.distributePayment(2000, items) }, { a: 300, b: 500, c: 200 })
  assert.deepEqual(
    { ...lib.paymentBalance(1000, [300, 500, 200]) },
    { received: 1000, spread: 1000, difference: 0 },
  )
  assert.equal(lib.paymentBalance(1000, [300, 500]).difference, 200)

  assert.deepEqual(Array.from(lib.recentWorkMonths('2026-02-15', 3)), [
    '2026-02-01',
    '2026-01-01',
    '2025-12-01',
  ])

  // The one path shape 0276 accepts: <kind>/<row id>/<file>.
  const pdf = { name: 'حوالة يناير.PDF', type: 'application/pdf', size: 10 }
  const filePath = lib.receivableFilePath('payment', 'id-1', pdf, 'x1')
  assert.match(filePath, /^payment\/id-1\/x1-[^/]+\.pdf$/)
  assert.equal(filePath.split('/').length, 3)
  assert.equal(lib.receivableFileError(pdf), null)
  assert.equal(lib.receivableFileError({ type: 'text/plain', size: 10 }), 'rcvErrFileType')
  assert.equal(lib.receivableFileError({ type: 'image/png', size: 0 }), 'rcvErrFileEmpty')
  assert.equal(
    lib.receivableFileError({ type: 'image/png', size: 20 * 1024 * 1024 + 1 }),
    'rcvErrFileSize',
  )
  assert.match(MIGRATION_0276, /cardinality\(v_parts\) <> 3 OR v_parts\[1\] <> p_prefix/)
})

test('the refusals: every 0276 token has its message, none is shown raw', () => {
  const mapped = new Set(lib.RECEIVABLE_ERROR_MESSAGES.map(([token]) => token))
  const raised = new Set(
    [...MIGRATION_0276.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1]),
  )
  assert.ok(raised.size > 15)
  for (const token of raised) assert.ok(mapped.has(token), token)
  assert.equal(
    lib.receivableErrorMessage({ message: 'receivable_invoice_number_taken' }),
    'rcvErrNumberTaken',
  )
  assert.equal(lib.receivableErrorMessage({ message: 'boom' }), 'rcvErrSaveFailed')
  assert.equal(
    lib.receivableErrorField({ message: 'invalid_issue_date' }, { invalid_issue_date: 'issue_date' }),
    'issue_date',
  )

  // The sales invoice screens name a payment of the receivables.
  const sales = read('src', 'lib', 'salesInvoices.ts')
  assert.match(sales, /receivable_item_has_payments: 'salesInvoiceErrHasReceivablePayments'/)
  assert.match(sales, /receivable_below_paid: 'salesInvoiceErrBelowReceivablePaid'/)
})

test('the data layer: the 0276 writers with their own parameter names', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  for (const [writer, params] of [
    ['record_receivable_payment', ['p_company_id', 'p_project_id', 'p_amount', 'p_paid_on', 'p_method', 'p_reference', 'p_note', 'p_allocations']],
    ['void_receivable_payment', ['p_payment_id', 'p_reason']],
    ['delete_receivable_invoice', ['p_id']],
  ]) {
    const call = data.indexOf(`rpc('${writer}'`)
    assert.ok(call > 0, writer)
    const body = data.slice(call, data.indexOf('})', call))
    const signature = MIGRATION_0276.slice(
      MIGRATION_0276.indexOf(`CREATE FUNCTION public.${writer}(`),
      MIGRATION_0276.indexOf('RETURNS', MIGRATION_0276.indexOf(`CREATE FUNCTION public.${writer}(`)),
    )
    for (const param of params) {
      assert.ok(body.includes(`${param}:`), `${writer} ${param}`)
      assert.ok(signature.includes(param), `${writer} signature ${param}`)
    }
  }
  // The three file writers, the private bucket and the signed link.
  for (const writer of [
    'set_receivable_invoice_file',
    'set_receivable_balance_file',
    'set_receivable_payment_file',
  ])
    assert.ok(data.includes(`${writer}'`), writer)
  assert.match(data, /upsert: false/)
  assert.match(data, /createSignedUrl\(path, 300\)/)
  // A refused record removes its upload; a replaced file goes after.
  assert.match(data, /if \(result\.error\) \{\n\s+await removeReceivableObject\(path\)/)
})

test('the dialogs: his rules — keys, stars, no hints, one balance, the shares', () => {
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  const account = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  for (const source of [screen, account]) {
    assert.match(source, /can\('receivables\.manage'\)/)
    assert.match(source, /can\('receivables\.payments'\)/)
    assert.match(source, /<ToastProvider>/)
  }
  // The collector («مسؤول التحصيل») pays only: the payment and void under
  // the payments key, invoices and balances under manage.
  assert.match(account, /\{canPay && \(\n\s+<ReceivablePaymentDialog/)
  assert.match(account, /\{canPay && \(\n\s+<ReceivableVoidDialog/)
  assert.match(account, /\{canManage && \(\n\s+<ReceivableBalanceDialog/)

  const dialogs = DIALOG_FILES.map((parts) => read(...parts)).join('\n')
  // «شيل الاوصاف اللي تحت الحقول», «شيل كلمة اختياري».
  assert.doesNotMatch(dialogs, /\bhint=/)
  assert.doesNotMatch(dialogs, /t\('\w*Optional\w*'\)/)
  const invoice = read(...DIALOG_FILES[1])
  assert.match(invoice, /label=\{t\('rcvProject'\)\} required/)
  assert.match(invoice, /<WorkMonthSelect/)
  const balance = read(...DIALOG_FILES[2])
  // A new project line is starred; «بدون مشروع» and an existing balance are
  // fixed (no star); the client's balances open as lines.
  assert.match(balance, /required=\{!line\.noProject && !line\.id\}/)
  assert.match(balance, /fetchReceivableCompanyBalances/)
  const payment = read(...DIALOG_FILES[3])
  assert.match(payment, /distributePayment/)
  assert.match(payment, /totals\.difference !== 0/)
  assert.match(payment, /rcvFromBalanceChoice/)
  const voiding = read(...DIALOG_FILES[4])
  assert.match(voiding, /receivableVoidSchema/)

  const schemas = read('src', 'lib', 'formValidation.ts')
  for (const name of [
    'receivableInvoiceSchema',
    'receivableCompanyBalanceSchema',
    'receivableCompanyTotalSchema',
    'receivableCompanyBalanceLineSchema',
    'receivableBalanceLineSchema',
    'receivablePaymentSchema',
    'receivableVoidSchema',
  ])
    assert.match(schemas, new RegExp(`export const ${name} =`), name)
})

test('the statement: the 0277 rows, «رصيد اول الفترة», the totals, the sheet', () => {
  const t = (key) => key
  const rows = [
    { seq: 0, row_kind: 'opening', balance: '1000.00', debit: 0, credit: 0 },
    { seq: 1, row_kind: 'invoice', item_kind: 'old', from_balance: true, reference: 'INV-1', debit: '500', credit: 0, balance: '1500' },
    { seq: 2, row_kind: 'invoice', item_kind: 'balance', from_balance: true, reference: null, debit: '200', credit: 0, balance: '1700' },
    { seq: 3, row_kind: 'payment', item_kind: 'balance', method: 'cheque', reference: null, debit: 0, credit: '200', balance: '1500' },
    { seq: 4, row_kind: 'payment', item_kind: 'sales', method: 'transfer', reference: 'SI-9', debit: 0, credit: '300.50', balance: '1199.50' },
  ]
  assert.deepEqual({ ...lib.statementTotals(rows) }, {
    opening: 1000,
    debit: 700,
    credit: 500.5,
    closing: 1199.5,
  })
  assert.equal(lib.statementRowLabel(rows[0], t), 'rcvStatementOpening')
  // Owner 2026-12-27: every invoice row reads «فاتورة مبيعات»
  // (tests/receivableStatementPrint.test.cjs).
  assert.equal(lib.statementRowLabel(rows[1], t), 'rcvStatementRowSales')
  assert.equal(lib.statementRowLabel(rows[2], t), 'rcvStatementRowSales')
  assert.equal(lib.statementRowLabel(rows[3], t), 'rcvStatementRowPayment')
  assert.equal(lib.statementReference(rows[3], t), 'rcvFromBalanceChoice')
  assert.equal(lib.statementReference(rows[4], t), 'SI-9')
  assert.equal(
    lib.statementFileName('كشف حساب', 'شركة / الخليج', 'مشروع', '22/12/2026'),
    'كشف حساب - شركة الخليج - مشروع - 22 12 2026',
  )

  // The read passes the 0277 parameters; the rows carry its columns.
  const migration0277 = read(
    'supabase',
    'migrations',
    fs
      .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
      .find((name) => name.includes('_0277_')),
  )
  const data = read('src', 'lib', 'receivablesData.ts')
  for (const param of ['p_company_id', 'p_project_id', 'p_from', 'p_to'])
    assert.match(data, new RegExp(`${param}:`), param)
  const lib0 = read('src', 'lib', 'receivables.ts')
  const fields = lib0.slice(lib0.indexOf('export interface ReceivableStatementRow'))
  for (const column of ['seq', 'row_kind', 'row_date', 'item_kind', 'from_balance', 'reference', 'work_month_from', 'method', 'debit', 'credit', 'balance']) {
    assert.match(migration0277, new RegExp(`\\n  ${column} [a-z]`), column)
    assert.match(fields, new RegExp(`\\n  ${column}: `), column)
  }

  // Printed like the installments sheet: portaled, hidden on screen, the
  // only thing printed, in its own language; the button on the account page.
  const sheet = read('src', 'components', 'receivables', 'ReceivableStatementSheet.tsx')
  assert.match(sheet, /createPortal\(/)
  assert.match(sheet, /receivable-statement-sheet print-export hidden/)
  assert.match(sheet, /translations\[lang\]\[key\]/)
  assert.match(sheet, /addEventListener\('afterprint', finish\)/)
  const css = read('src', 'index.css')
  assert.match(css, /html:has\(\.receivable-statement-sheet\) body > :not\(\.receivable-statement-sheet\)/)
  const account = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  assert.match(account, /onAction\(\{ kind: 'statement' \}\)/)
  assert.match(account, /<ReceivableStatementDialog/)
})

test('«نظرة عامة»: the month columns, the links, the oldest cards, the clients', () => {
  // The columns: «اقدم» first, the late part never above the remaining.
  const cols = lib.monthColumns([
    { seq: 2, month: '2026-02-01', total: '100', paid: '40', remaining: '60', overdue: '60', items: 1 },
    { seq: 0, month: null, total: '500', paid: '0', remaining: '500', overdue: '450', items: 3 },
    { seq: 12, month: '2026-12-01', total: '80', paid: '0', remaining: '80', overdue: '0', items: 1 },
  ])
  assert.deepEqual([...cols].map((c) => c.seq), [0, 2, 12])
  assert.deepEqual(
    { paid: cols[0].paid, notLate: cols[0].notLate, late: cols[0].late },
    { paid: 0, notLate: 50, late: 450 },
  )
  assert.equal(cols[2].notLate, 80)
  assert.deepEqual({ ...lib.monthColumnLabel('2026-01-01', false) }, { label: 'Jan', year: '2026' })
  assert.deepEqual({ ...lib.monthColumnLabel('2026-05-01', false) }, { label: 'May', year: null })
  assert.deepEqual({ ...lib.monthColumnLabel('2026-05-01', true) }, { label: 'May', year: '2026' })
  assert.deepEqual({ ...lib.monthBounds('2026-02-01') }, { from: '2026-02-01', to: '2026-02-28' })
  assert.deepEqual({ ...lib.monthBounds('2024-02-01') }, { from: '2024-02-01', to: '2024-02-29' })
  // A column opens «الفواتير» on the list's own issue-date filter.
  const href = new URL(lib.receivableInvoicesMonthHref('2026-11-01'), 'http://x')
  assert.equal(href.pathname, '/receivables')
  assert.equal(href.searchParams.get('tab'), 'invoices')
  assert.deepEqual(JSON.parse(href.searchParams.get('ifilters')), [
    { id: 'issue-month', field: 'issue_date', operator: 'between', value: '2026-11-01', valueTo: '2026-11-30' },
  ])
  const oldest = new URL(lib.receivableOldestClientsHref(), 'http://x')
  assert.equal(oldest.searchParams.get('tab'), 'clients')
  assert.equal(oldest.searchParams.get('csort'), 'oldest_open_age')
  assert.equal(oldest.searchParams.get('cdir'), 'desc')
  const tone = lib.clientTone('3f0c8d1e-0000-4000-8000-000000000001')
  assert.ok(tone >= 1 && tone <= 6)
  assert.equal(lib.clientTone('3f0c8d1e-0000-4000-8000-000000000001'), tone)

  // The list configs allow those links.
  const configs = read('src', 'lib', 'listConfigs.ts')
  const invoicesConfig = configs.slice(configs.indexOf('export const receivableInvoicesListConfig'))
  assert.match(invoicesConfig.slice(0, invoicesConfig.indexOf('\n}\n')), /key: 'issue_date',\s*label: 'rcvIssueDate',\s*type: 'date',\s*operators: dateOps/)
  const clientsConfig = configs.slice(configs.indexOf('export const receivableClientsListConfig'))
  assert.match(clientsConfig.slice(0, clientsConfig.indexOf('\n}\n')), /key: 'oldest_open_age'/)

  // The reads: 0279 for the months, the 0277 views for the rest, bounded,
  // sorted in the database, a client without an open item last.
  const data = read('src', 'lib', 'receivablesData.ts')
  assert.match(data, /rpc\('receivable_month_columns'\)/)
  // Since 2026-12-24 one card per company («ابغاها على مستوى الشركات»).
  const oldestRead = data.slice(data.indexOf('export async function fetchReceivableOldestClients'))
  assert.match(oldestRead, /\.from\('receivable_client_list'\)\s*\.select\(CLIENT_SELECT\)\s*\.gt\('open_items', 0\)\s*\.order\('oldest_open_age', \{ ascending: false, nullsFirst: false \}\)/)
  assert.match(oldestRead, /\.limit\(limit\)/)
  assert.match(data, /\.gt\('remaining', 0\)[\s\S]*?\.limit\(OVERVIEW_CLIENTS_LIMIT\)/)
  // Since 2026-12-26 «اخر سداد» sorts by days: the date order turns round.
  assert.match(data, /\.order\(query\.sort, \{ ascending: dateAscending, nullsFirst: false \}\)\s*\.order\('company_id'/)

  // The tab: each part with its own error state; six cards; no Recharts;
  // the installments' ring and tile shared, not copied.
  const tab = read('src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx')
  for (const key of ['rcvOldestLoadError', 'rcvMonthsLoadError', 'rcvClientsLoadError'])
    assert.match(tab, new RegExp(`<ErrorState\\s*description=\\{t\\('${key}'\\)\\}`), key)
  assert.match(tab, /OLDEST_ACCOUNTS = 6/)
  const parts = read('src', 'components', 'receivables', 'overviewParts.tsx')
  assert.match(parts, /import \{\s*FinancierTile,\s*ProgressRing,\s*\} from '@\/components\/installments\/boardParts'/)
  assert.doesNotMatch(parts + tab, /recharts/)
  assert.doesNotMatch(parts, /function ProgressRing|function FinancierTile/)
  assert.match(parts, /rcvProjectsLoadError/)
  // A small month keeps a visible bar beside a large one.
  assert.match(parts, /`max\(\$\{\(column\.total \/ largest\) \* 100\}%, 3px\)`/)
  // «تسديد» of a card opens the page's payment on that account.
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  assert.match(screen, /setPayFor\(line\)/)
  assert.match(screen, /startClient=\{\s*payFor/)
  // The receivables pages sit on the white page, as the installments.
  const layout = read('src', 'components', 'Layout.tsx')
  assert.match(layout, /activePage\.startsWith\('installments'\) \|\|\s*activePage\.startsWith\('receivables'\)/)
})

test('«رصيد افتتاحي»: ONE dialog per company, one call, lines with their invoices', () => {
  // The live sums: what the lines add up to and what is left to split.
  assert.deepEqual({ ...lib.companySplitSums('1,200,000', ['700000', '500,000']) }, { lines: 1200000, left: 0 })
  assert.deepEqual({ ...lib.companySplitSums('1000', ['300.10', '', 'x']) }, { lines: 300.1, left: 699.9 })
  assert.deepEqual({ ...lib.companySplitSums('', ['5']) }, { lines: 5, left: null })
  assert.equal(lib.companySplitSums('100', ['60', '50']).left, -10)
  // A line's refusal carries its place.
  assert.equal(lib.receivableErrorLine({ details: 'line=2' }), 2)
  assert.equal(lib.receivableErrorLine({ details: 'remove=0' }), null)
  assert.equal(lib.receivableErrorLine({ details: null }), null)
  assert.equal(lib.receivableErrorMessage({ message: 'split_total_mismatch' }), 'rcvErrSplitMismatch')
  assert.equal(lib.receivableErrorMessage({ message: 'duplicate_project' }), 'rcvErrDuplicateProject')
  const migration = read(
    'supabase',
    'migrations',
    fs.readdirSync(path.join(ROOT, 'supabase', 'migrations')).find((name) => name.includes('_0282_')),
  )
  const mapped = new Set(lib.RECEIVABLE_ERROR_MESSAGES.map(([token]) => token))
  for (const [, token] of migration.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g))
    assert.ok(mapped.has(token), token)

  // The data layer: the 0282 reader and writer with their parameter names;
  // no screen calls 0276's balance writers any more.
  const data = read('src', 'lib', 'receivablesData.ts')
  assert.match(data, /rpc\('receivable_company_balances', \{\n\s+p_company_id: companyId,/)
  assert.doesNotMatch(data, /rpc\('save_receivable_opening_balance'/)
  assert.doesNotMatch(data, /rpc\('delete_receivable_opening_balance'/)
  const call = data.indexOf("rpc('save_receivable_company_balances'")
  assert.ok(call > 0)
  const body = data.slice(call, data.indexOf('p_remove', call) + 40)
  const signature = migration.slice(
    migration.indexOf('CREATE FUNCTION public.save_receivable_company_balances('),
    migration.indexOf('RETURNS', migration.indexOf('CREATE FUNCTION public.save_receivable_company_balances(')),
  )
  for (const param of ['p_company_id', 'p_total', 'p_lines', 'p_remove']) {
    assert.ok(body.includes(`${param}:`), param)
    assert.ok(signature.includes(param), `signature ${param}`)
  }
  // Each line carries its invoices in 0276's keys; the removed files go.
  for (const key of ['balance_date:', 'amount:', 'note:', 'invoices:', 'invoice_number:', 'issue_date:', 'work_month:', 'total:'])
    assert.ok(body.includes(key), key)
  assert.match(data, /for \(const path of result\.data\.removed_files \?\? \[\]\) await removeReceivableObject\(path\)/)

  // The dialog: one call, the lines add up when there are two or more,
  // removals with a confirm, a balance with a payment kept, the files after.
  const dialog = read(...DIALOG_FILES[2])
  assert.match(dialog, /saveReceivableCompanyBalances\(/)
  assert.match(dialog, /total: many \? totalValue : null/)
  assert.match(dialog, /found\.total = 'rcvErrSplitMismatch'/)
  assert.match(dialog, /rcvErrDuplicateProject/)
  assert.match(dialog, /next\.amount = 'rcvErrBreakdownAbove'/)
  assert.match(dialog, /next\.amount = 'rcvErrBelowPaid'/)
  assert.match(dialog, /disabled=\{busy \|\| line\.paid > 0\}/)
  assert.match(dialog, /setRemoved\(\(current\) => \[\.\.\.current, line\]\)/)
  assert.match(dialog, /receivableErrorLine\(result\.error\)/)
  assert.match(dialog, /uploadReceivableFile\('balance', id, line\.file\)/)
  // A failed read (0282 not applied included) is a visible error, not an
  // empty list, and the save stays off.
  assert.match(dialog, /rcvErrCompanyBalancesLoad/)
  assert.match(dialog, /const ready = Boolean\(client\) && !looking && !lookError/)
  // One dialog, one button: no second balance dialog anywhere.
  assert.ok(!fs.existsSync(path.join(ROOT, 'src', 'components', 'receivables', 'ReceivableCompanyBalanceDialog.tsx')))
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  const account = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  for (const source of [screen, account]) {
    assert.doesNotMatch(source, /CompanyBalance/)
    assert.equal(source.match(/<ReceivableBalanceDialog/g).length, 1)
  }
  // From the client + project page: that client, that project's line first.
  assert.match(account, /fixed=\{\{ client: fixedClient, project: fixedProject \}\}/)
  assert.match(dialog, /void look\(fixed\.client\.value, fixed\.project\)/)
})

test('«السدادات»: every payment, voided ones marked, the client page on a press', () => {
  assert.deepEqual([...lib.RECEIVABLES_TABS], ['board', 'clients', 'invoices', 'payments'])
  assert.equal(lib.openReceivablesTab('payments', lib.RECEIVABLES_TABS), 'payments')
  assert.equal(lib.RECEIVABLE_PAYMENTS_PREFIX, 'p')
  const share = (kind, number) => ({ item_id: number ?? 'b', kind, number, issue_date: null, amount: 1 })
  assert.deepEqual(JSON.parse(JSON.stringify(lib.paymentShareSummary(null))), {
    invoices: 0,
    numbers: null,
    fromBalance: false,
  })
  assert.deepEqual(
    JSON.parse(JSON.stringify(lib.paymentShareSummary([share('old', 'A1'), share('sales', 'S2'), share('balance', null)]))),
    { invoices: 2, numbers: ['A1', 'S2'], fromBalance: true },
  )
  // More than three: the count alone.
  assert.equal(
    lib.paymentShareSummary(['1', '2', '3', '4'].map((n) => share('old', n))).numbers,
    null,
  )
  const data = read('src', 'lib', 'receivablesData.ts')
  const reader = data.slice(
    data.indexOf('export async function fetchReceivablePaymentPage'),
    data.indexOf('/** The counts of the chips of «الفواتير»'),
  )
  assert.match(reader, /\{ count: 'exact' \}/)
  assert.match(reader, /\.range\(/)
  assert.match(reader, /order\('id'/)
  assert.match(reader, /applyListFilters\(/)
  // Voided payments are not hidden.
  assert.doesNotMatch(reader, /status/)
  const tab = read('src', 'components', 'receivables', 'ReceivablesPaymentsTab.tsx')
  assert.match(tab, /useDataListState\(\s*receivablePaymentsListConfig,\s*RECEIVABLE_PAYMENTS_PREFIX/)
  assert.match(tab, /rowHref=\{paymentPath\}/)
  assert.match(tab, /receivableAccountPath\(row\.company_id, row\.project_id\)/)
  assert.match(tab, /cellClassName="py-2"/)
  assert.match(tab, /line-through/)
  assert.match(tab, /<StoredFileButton/)
  assert.match(tab, /t\('rcvFromBalance'\)/)
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  assert.match(screen, /<TabsTrigger value="payments">/)
  assert.match(screen, /<ReceivablesPaymentsTab\s+version=\{version\}\s+canPay=\{canPay\}\s+onSaved=\{saved\}/)
})

test('«تعديل السداد» (0284): the same dialog on both pages, the void beside it, no deletion', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  const sql = read(
    'supabase',
    'migrations',
    '20261223180000_0284_receivable_payment_edit.sql',
  )
  const call = data.indexOf("rpc('update_receivable_payment'")
  assert.ok(call > 0)
  const body = data.slice(call, data.indexOf('})', call))
  const at = sql.indexOf('CREATE FUNCTION public.update_receivable_payment(')
  const signature = sql.slice(at, sql.indexOf('RETURNS', at))
  for (const param of ['p_payment_id', 'p_amount', 'p_paid_on', 'p_method', 'p_reference', 'p_note', 'p_allocations']) {
    assert.ok(body.includes(`${param}:`), param)
    assert.ok(signature.includes(param), `signature ${param}`)
  }
  // The owner: a payment is voided, never deleted («لا صح ينلغي قصدي»).
  for (const file of [
    data,
    read('src', 'components', 'receivables', 'ReceivableVoidDialog.tsx'),
    read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx'),
    read('src', 'components', 'receivables', 'ReceivablesPaymentsTab.tsx'),
  ])
    assert.ok(!/delete_receivable_payment|deleteReceivablePayment|DeleteReceivablePayment|payment_deleted/.test(file))
  // The item a refusal names, and the own shares given back.
  assert.equal(lib.receivableErrorItem({ details: 'item=0f8fad5b-d9cb-469f-a165-70867728950e' }), '0f8fad5b-d9cb-469f-a165-70867728950e')
  assert.equal(lib.receivableErrorItem({ details: 'line=2' }), null)
  const items = lib.withOwnShares(
    [{ id: 'a', remaining: 100 }, { id: 'b', remaining: '0' }, { id: 'c', remaining: 5 }],
    [{ item_id: 'b', amount: '250.5' }, { item_id: 'a', amount: 50 }],
  )
  assert.deepEqual(Array.from(items, (item) => Number(item.remaining)), [150, 250.5, 5])
  // Every 0284 token has its message.
  const known = new Set(lib.RECEIVABLE_ERROR_MESSAGES.map(([token]) => token))
  for (const token of sql.matchAll(/RAISE EXCEPTION '(\w+)'/g))
    assert.ok(known.has(token[1]), token[1])
  // The edit is the payment dialog, not a second form.
  const dialog = read('src', 'components', 'receivables', 'ReceivablePaymentDialog.tsx')
  assert.match(dialog, /paymentId\?: string \| null/)
  assert.match(dialog, /t\('rcvEditPaymentTitle'\)/)
  assert.match(dialog, /fetchReceivablePayment\(id\)/)
  assert.match(dialog, /withOwnShares\(/)
  assert.match(dialog, /updateReceivablePayment\(\{/)
  assert.match(dialog, /receivableErrorItem\(updated\.error\)/)
  assert.match(dialog, /clearReceivableFile\('payment', editing\.id\)/)
  assert.match(dialog, /onSaved\('rcvPaymentSaved'\)/)
  // The client + project page: the pencil beside the void, the log line.
  const account = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  assert.match(account, /kind: 'editPayment'; paymentId: string/)
  assert.match(account, /label=\{t\('rcvEditPaymentTitle'\)\}/)
  assert.match(account, /label=\{t\('rcvVoidTitle'\)\}/)
  assert.match(account, /payment_updated: 'rcvEventPaymentUpdated'/)
  // «السدادات»: edit and void on a posted row, the row link left alone.
  const tab = read('src', 'components', 'receivables', 'ReceivablesPaymentsTab.tsx')
  assert.match(tab, /voided\(row\) \? null : \(/)
  assert.match(tab, /label=\{t\('rcvEditPaymentTitle'\)\}/)
  assert.match(tab, /label=\{t\('rcvVoidTitle'\)\}/)
  assert.match(tab, /<ReceivablePaymentDialog[\s\S]*paymentId=\{editId\}/)
  assert.match(tab, /<ReceivableVoidDialog[\s\S]*onVoided=\{\(\) => after\('rcvPaymentVoidedDone'\)\}/)
  assert.equal((tab.match(/event\.stopPropagation\(\)/g) || []).length, 2)
})

test('the project search finds every project, the client\'s own first', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  const search = data.slice(
    data.indexOf('export async function searchReceivableProjects'),
    data.indexOf('/** The open items of one client + project'),
  )
  // The client's links and every project, both searched by the same filter.
  assert.match(search, /company_projects!inner\(company_id\)/)
  assert.match(search, /own = own\.or\(filter\)/)
  assert.match(search, /every = every\.or\(filter\)/)
  assert.doesNotMatch(search, /rows\.length > 0 \|\| filter/)
  // The merge (pure): own first, each once, 20 at most.
  const merge = search.slice(search.indexOf('export function mergeProjectMatches'))
  const js = ts.transpileModule(merge, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports) {const NAMED_LIMIT = 20;\n${js}\n})`, vm.createContext({}))(exports)
  const row = (id) => ({ id, name_ar: id, name_en: null })
  const merged = exports.mergeProjectMatches([row('p2')], [row('p1'), row('p2'), row('p3')])
  assert.deepEqual(Array.from(merged, (r) => r.id), ['p2', 'p1', 'p3'])
  const many = Array.from({ length: 30 }, (_, i) => row(`x${i}`))
  assert.equal(exports.mergeProjectMatches([], many).length, 20)
})

test('the copy: Arabic and English together, plain alif, his words', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const start = source.indexOf('    receivables: ')
  const second = source.indexOf('    receivables: ', start + 1)
  assert.ok(start > 0 && second > start)
  const keysOf = (from) => {
    const end = source.indexOf('    rcvErrItemsLoad: ', from)
    const block = source.slice(from, source.indexOf('\n', end))
    return new Map(
      [...block.matchAll(/^ {4}(\w+): '([^']*)',$/gm)].map((m) => [m[1], m[2]]),
    )
  }
  const ar = keysOf(start)
  const en = keysOf(second)
  assert.ok(ar.size > 100)
  assert.deepEqual([...ar.keys()], [...en.keys()])
  for (const [key, value] of ar) {
    assert.doesNotMatch(value, /[أإآ]/, key)
    assert.doesNotMatch(value, /اختياري/, key)
    assert.doesNotMatch(value, /بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر|^تم /, key)
  }
  assert.equal(ar.get('receivables'), 'مديونيات العملاء')
  assert.equal(ar.get('rcvTabBoard'), 'نظرة عامة')
  assert.equal(ar.get('rcvKindOld'), 'سابقة')
  assert.equal(ar.get('rcvStatusLate'), 'متاخرة')
  assert.equal(ar.get('rcvHasOverdue'), 'عليه متاخر')
  assert.equal(ar.get('rcvNoProject'), 'بدون مشروع')
  assert.equal(ar.get('rcvTabPayments'), 'السدادات')
  // Every rcv key the screens use is in the block.
  const used = new Set()
  for (const parts of [
    ...SCREEN_FILES,
    ...DIALOG_FILES,
    ['src', 'lib', 'receivables.ts'],
    ['src', 'lib', 'receivablesData.ts'],
    ['src', 'lib', 'formValidation.ts'],
  ])
    for (const match of read(...parts).matchAll(/'(rcv\w+)'/g)) used.add(match[1])
  const all = blockOf(source, start)
  for (const key of ['salesInvoiceErrHasReceivablePayments', 'salesInvoiceErrBelowReceivablePaid'])
    assert.ok(all.includes(`    ${key}:`), key)
  for (const key of used) assert.ok(ar.has(key), key)
})

test('«رصيد افتتاحي»: each project line on a light fill, its fields on bg', () => {
  // Owner 2026-12-23, «مربع المشروع في رصيد افتتاحي ميزة بلون خلفية خفيف».
  const dialog = read('src', 'components', 'receivables', 'ReceivableBalanceDialog.tsx')
  assert.match(dialog, /<li className="space-y-3 rounded-lg border bg-surface p-3 \[&_\.input\]:bg-bg">/)
  assert.match(dialog, /<ReceivableProjectSelect\s+className="rounded-lg bg-bg"/)
  const parts = read('src', 'components', 'receivables', 'dialogParts.tsx')
  assert.match(parts, /className=\{className\}\s+invalid=\{invalid\}/)
})

test('«نظرة عامة»: the first card is what remains on the invoices, «المتبقي» everywhere', () => {
  // Owner 2026-12-24, «خلي اجمالي الفواتير ينقص, مايكون ثابت, يعني اجمالي
  // المتبقي» (it replaced the card's «اجمالي الفواتير» of 2026-12-23).
  const tab = read('src', 'components', 'receivables', 'ReceivableFigureCards.tsx')
  const first = tab.slice(tab.indexOf('<FigureCard'), tab.indexOf('<FigureCard', tab.indexOf('<FigureCard') + 1))
  assert.match(first, /title=\{t\('rcvRemainingInvoicesTotal'\)\}/)
  assert.match(first, /value=\{<Price value=\{remaining\} \/>\}/)
  assert.match(first, /foot=\{t\('rcvOfInvoicesTotal'\)\.replace\('\{amount\}', formatAmount\(total\)\)\}/)
  assert.ok(!first.includes('sub='))
  const ar = read('src', 'i18n', 'translations.ts')
  const block = ar.slice(ar.indexOf("    receivables: 'مديونيات العملاء'"), ar.indexOf('    rcvErrItemsLoad:'))
  assert.ok(!/الباقي|مبلغ باقي/.test(block))
  assert.match(block, /rcvRemaining: 'المتبقي',/)
  assert.match(ar, /rcvRemainingInvoicesTotal: 'اجمالي الفواتير المتبقية',/)
})

test('the client + project page: the shared trail and the ONE back rule', () => {
  // Owner 2026-12-23, «ونسيت زر الرجوع كنك؟».
  const screen = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  const outer = screen.slice(
    screen.indexOf('export function ReceivableAccountScreen('),
    screen.indexOf('function ReceivableCompany('),
  )
  assert.match(outer, /onBack: \(\) => void|onBack,/)
  // Above every state of the company page.
  assert.ok(outer.indexOf('<PageTrailBar onBack={onBack} fallbackLabel={t(\'receivables\')} />') < outer.indexOf('<ReceivableCompany'))
  assert.ok(!/BackButton/.test(screen))
  // The record's crumb is the tab title.
  assert.match(screen, /useTabTitle\(client && project \? `\$\{client\} · \$\{project\}` : null\)/)
  const app = read('src', 'App.tsx')
  const branch = app.slice(app.indexOf("page === 'receivables/:id' ?"), app.indexOf("page === 'installments/:id' ?"))
  assert.match(branch, /onBack=\{goBackTo\('\/receivables'\)\}/)
  const trail = read('src', 'lib', 'pageTrail.ts')
  assert.match(trail, /'receivables\/:id': \{ parents: \[RECEIVABLES\] \}/)
})

test('«شهر الاعمال» is searched: a year, a month, both in any order (owner 2026-12-23)', () => {
  // «شهر الاعمال خلي فيه بحث, لو دخلت 2018 يعطيني كل الاشهر حقها وهكذا».
  const today = '2026-12-23'
  const match = (query) => Array.from(lib.matchWorkMonths(query, today))
  const months = (year) =>
    Array.from({ length: 12 }, (_, i) => `${year}-${String(12 - i).padStart(2, '0')}-01`)

  // Nothing typed: the recent months, as the list was.
  assert.deepEqual(match(''), Array.from(lib.recentWorkMonths(today, 24)))
  assert.deepEqual(match('   '), match(''))
  // A year: its twelve months, newest first; Arabic-Indic digits too.
  assert.deepEqual(match('2018'), months(2018))
  assert.deepEqual(match('٢٠١٨'), months(2018))
  // A year and a month, in each order and form.
  for (const query of [
    '2018-11',
    '11/2018',
    '11 2018',
    '2018 11',
    '١١/٢٠١٨',
    '201811',
    'نوفمبر 2018',
    '2018 نوفمبر',
    'November 2018',
    'nov2018',
  ])
    assert.deepEqual(match(query), ['2018-11-01'], query)
  // A month alone: that month across the years, newest first, 24 at most.
  const november = match('نوفمبر')
  assert.equal(november.length, lib.WORK_MONTH_SHOWN)
  assert.deepEqual(november.slice(0, 3), ['2026-11-01', '2025-11-01', '2024-11-01'])
  assert.deepEqual(match('11'), november)
  assert.deepEqual(match('nov'), november)
  // Written with hamza or without it.
  assert.deepEqual(match('أبريل 2020'), ['2020-04-01'])
  assert.deepEqual(match('اغسطس 2019'), ['2019-08-01'])
  // The current year stops at the current month; a later month is never offered.
  assert.deepEqual(match('2026').slice(0, 2), ['2026-12-01', '2026-11-01'])
  assert.deepEqual(match('2027'), [])
  assert.deepEqual(match('1 2027'), [])
  assert.deepEqual(match('12 2026'), ['2026-12-01'])
  // The first year reached for old invoices, and nothing before it.
  assert.equal(lib.WORK_MONTH_FIRST_YEAR, 2000)
  assert.deepEqual(match('2000').at(-1), '2000-01-01')
  assert.deepEqual(match('1999'), [])
  // A part that names nothing, or two that disagree, find nothing.
  assert.deepEqual(match('xyz'), [])
  assert.deepEqual(match('2018 2019'), [])
  assert.deepEqual(match('13 2018'), [])

  // The field: the shared search select in its local mode (no server call),
  // «بدون شهر» as the empty field with the X to clear, the same stored value.
  const parts = read('src', 'components', 'receivables', 'dialogParts.tsx')
  const field = parts.slice(parts.indexOf('export function WorkMonthSelect'))
  assert.match(field, /<AsyncSearchSelect/)
  assert.match(field, /matchOptions=\{match\}/)
  assert.doesNotMatch(field.slice(0, field.indexOf('/** An amount field')), /loadOptions/)
  assert.match(field, /matchWorkMonths\(query, saudiDateKey\(\)\)/)
  assert.match(field, /onChange=\{\(next\) => onChange\(next \|\| NO_WORK_MONTH\)\}/)
  assert.match(field, /placeholder=\{t\('rcvNoWorkMonth'\)\}/)
  assert.match(field, /searchPlaceholder=\{t\('rcvWorkMonthSearch'\)\}/)
  assert.match(field, /label: invoiceMonthLabel\(month, lang\)/)
  // Both dialogs use it; the balance lines give it the white fill.
  assert.match(read(...DIALOG_FILES[1]), /<WorkMonthSelect/)
  assert.match(
    read(...DIALOG_FILES[2]),
    /<WorkMonthSelect[\s\S]{0,200}className="rounded-lg bg-bg"/,
  )

  // The shared control: the local mode skips the server search and its
  // states, the server mode is unchanged.
  const select = read('src', 'components', 'AsyncSearchSelect.tsx')
  assert.match(select, /matchOptions\?: \(query: string\) => AsyncSearchSelectOption\[\]/)
  assert.match(select, /if \(!open \|\| !loadOptions\) return/)
  assert.match(select, /setOptions\(next\.slice\(0, 20\)\)/)
  assert.match(select, /query \? 300 : 0/)
  assert.match(select, /const shownLoading = matched \? false : loading/)

  const source = read('src', 'i18n', 'translations.ts')
  const ar = blockOf(source, source.indexOf("rcvWorkMonthSearch: 'اكتب"))
  assert.match(ar, /rcvWorkMonthSearch: 'اكتب سنة او شهر، مثل 2018'/)
  assert.match(source, /rcvWorkMonthSearch: 'Type a year or a month, e\.g\. 2018'/)
  assert.doesNotMatch("اكتب سنة او شهر، مثل 2018", /[أإآ]/)
})

test('arrows move between the fields of the receivables dialogs (owner 2026-12-23)', () => {
  // «خلي التنقل بين الحقول في اضافة الارصدة والمبالغ بالاسهم يمين يسار فوق تحت».
  const grid = load('gridNav')
  const go = (rows, from, key, rtl = true) => {
    const to = grid.gridTarget(rows, from, key, rtl)
    return to ? { row: to.row, index: to.index } : null
  }
  // A balance line, two of its invoices, its note, the next line.
  const rows = [
    ['name', 'date', 'amount'],
    ['name', 'date', 'month', 'amount'],
    ['name', 'date', 'month', 'amount'],
    ['note'],
    ['date', 'amount'], // an existing balance: its project is fixed text
  ]
  // RTL: Left = the next field of the row, Right = the one before.
  assert.deepEqual(go(rows, { row: 1, index: 0 }, 'ArrowLeft'), { row: 1, index: 1 })
  assert.deepEqual(go(rows, { row: 1, index: 1 }, 'ArrowRight'), { row: 1, index: 0 })
  // LTR the other way round.
  assert.deepEqual(go(rows, { row: 1, index: 0 }, 'ArrowRight', false), { row: 1, index: 1 })
  // Nothing past the ends of a row, the first row or the last.
  assert.equal(go(rows, { row: 1, index: 0 }, 'ArrowRight'), null)
  assert.equal(go(rows, { row: 1, index: 3 }, 'ArrowLeft'), null)
  assert.equal(go(rows, { row: 0, index: 1 }, 'ArrowUp'), null)
  assert.equal(go(rows, { row: 4, index: 1 }, 'ArrowDown'), null)
  // Up / Down keep the column: the line's amount over the invoices' amount.
  assert.deepEqual(go(rows, { row: 0, index: 2 }, 'ArrowDown'), { row: 1, index: 3 })
  assert.deepEqual(go(rows, { row: 2, index: 3 }, 'ArrowUp'), { row: 1, index: 3 })
  assert.deepEqual(go(rows, { row: 1, index: 3 }, 'ArrowUp'), { row: 0, index: 2 })
  assert.deepEqual(go(rows, { row: 1, index: 1 }, 'ArrowUp'), { row: 0, index: 1 })
  // A row without the column: the nearest place.
  assert.deepEqual(go(rows, { row: 0, index: 2 }, 'ArrowUp'), null)
  assert.deepEqual(go(rows, { row: 2, index: 2 }, 'ArrowDown'), { row: 3, index: 0 })
  assert.deepEqual(go(rows, { row: 3, index: 0 }, 'ArrowDown'), { row: 4, index: 0 })
  assert.deepEqual(go(rows, { row: 1, index: 2 }, 'ArrowUp'), { row: 0, index: 2 })
  // From the last invoice row to the next line: the same column.
  assert.deepEqual(go([...rows.slice(0, 3), rows[4]], { row: 2, index: 3 }, 'ArrowDown'), {
    row: 3,
    index: 1,
  })

  // The caret: an arrow that still moves it stays in the field.
  const caret = (value, start, end = start, extra = {}) => ({
    value,
    start,
    end,
    multiline: false,
    rtl: false,
    ...extra,
  })
  const leaves = (key, state) => grid.caretLeaves(key, state)
  // An amount (LTR): Left leaves from the start, Right from the end.
  assert.equal(leaves('ArrowLeft', caret('1500', 0)), true)
  assert.equal(leaves('ArrowLeft', caret('1500', 2)), false)
  assert.equal(leaves('ArrowRight', caret('1500', 4)), true)
  assert.equal(leaves('ArrowRight', caret('1500', 2)), false)
  // Arabic text (RTL): Left leaves from the end, Right from the start.
  assert.equal(leaves('ArrowLeft', caret('دفعة', 4, 4, { rtl: true })), true)
  assert.equal(leaves('ArrowLeft', caret('دفعة', 0, 0, { rtl: true })), false)
  assert.equal(leaves('ArrowRight', caret('دفعة', 0, 0, { rtl: true })), true)
  // Empty or all selected: leaves; part selected: stays.
  assert.equal(leaves('ArrowLeft', caret('', 0)), true)
  assert.equal(leaves('ArrowRight', caret('1500', 0, 4)), true)
  assert.equal(leaves('ArrowRight', caret('1500', 1, 3)), false)
  // One line: Up / Down leave at once; a note's lines first.
  assert.equal(leaves('ArrowUp', caret('1500', 2)), true)
  assert.equal(leaves('ArrowDown', caret('1500', 2)), true)
  const note = (start) => caret('سطر\nسطر', start, start, { multiline: true, rtl: true })
  assert.equal(leaves('ArrowUp', note(1)), true)
  assert.equal(leaves('ArrowUp', note(6)), false)
  assert.equal(leaves('ArrowDown', note(1)), false)
  assert.equal(leaves('ArrowDown', note(6)), true)

  // The handler: capture on the container, an open list or calendar left
  // alone, no phones, modifiers left alone, the landed text selected.
  const nav = read('src', 'lib', 'gridNav.ts')
  assert.match(nav, /if \(!container\.contains\(target\)\) return/)
  assert.match(nav, /getAttribute\('aria-expanded'\) === 'true' && !isTypedDateField\(target\)\) return/)
  assert.match(nav, /\(max-width: 767px\)/)
  assert.match(nav, /event\.shiftKey \|\| event\.ctrlKey \|\| event\.altKey \|\| event\.metaKey/)
  assert.match(nav, /control\.select\(\)/)
  assert.match(nav, /event\.preventDefault\(\)\n\s+event\.stopPropagation\(\)/)

  // The three dialogs and their marked fields.
  const marks = (source) => [...source.matchAll(/data-grid-col="(\w+)"/g)].map((m) => m[1])
  const balance = read(...DIALOG_FILES[2])
  assert.match(balance, /onKeyDownCapture=\{gridKeyDownCapture\}/)
  assert.deepEqual(marks(balance), ['name', 'amount', 'name', 'date', 'amount', 'name', 'date', 'month', 'amount', 'note'])
  assert.equal((balance.match(/data-grid-row/g) || []).length, 4)
  const invoice = read(...DIALOG_FILES[1])
  assert.match(invoice, /onKeyDownCapture=\{gridKeyDownCapture\}/)
  assert.deepEqual(marks(invoice), ['name', 'project', 'name', 'date', 'month', 'amount'])
  const payment = read(...DIALOG_FILES[3])
  assert.match(payment, /onKeyDownCapture=\{gridKeyDownCapture\}/)
  assert.deepEqual(marks(payment), ['amount', 'method', 'date', 'amount'])
  assert.match(payment, /<tr key=\{item\.id\} data-grid-row/)
  // No shared control changed for it.
  for (const file of ['Input.tsx', 'Field.tsx', 'DatePicker.tsx', 'Select.tsx'])
    assert.doesNotMatch(read('src', 'components', 'ui', file), /gridNav|data-grid/)
  assert.doesNotMatch(read('src', 'components', 'AsyncSearchSelect.tsx'), /gridNav|data-grid/)
})

test('typed dates in every receivables date field; in a grid the typed date is a cell (owner 2026-12-24)', () => {
  // «اكتب التاريخ بصيغة يوم/شهر/سنة»: the shared field's opt-in mode
  // (572c0a00), switched on for each date field of the receivables dialogs.
  const fields = {
    ReceivableBalanceDialog: 2,
    ReceivableInvoiceDialog: 1,
    ReceivablePaymentDialog: 1,
    ReceivableCreditNoteDialog: 1,
    ReceivableStatementDialog: 2,
  }
  for (const [file, count] of Object.entries(fields)) {
    const source = read('src', 'components', 'receivables', `${file}.tsx`)
    const pickers = source.match(/<DatePicker\b[\s\S]*?\/>/g) || []
    assert.equal(pickers.length, count, file)
    for (const picker of pickers) assert.match(picker, /\n\s+allowTyping\n/, file)
  }
  // No other date control in the receivables screens.
  for (const dir of [['src', 'components', 'receivables'], ['src', 'screens', 'receivables']])
    for (const file of fs.readdirSync(path.join(ROOT, ...dir)))
      assert.doesNotMatch(read(...dir, file), /type="date"/, file)
  // The grid: the typed date's calendar opens on focus, so its aria-expanded
  // does not stop the move; Alt (its way into the calendar) is left alone.
  const nav = read('src', 'lib', 'gridNav.ts')
  const typed = nav.slice(nav.indexOf('export function isTypedDateField('))
  assert.match(typed, /element instanceof HTMLInputElement &&\s+element\.type === 'text' &&\s+element\.getAttribute\('aria-haspopup'\) === 'dialog'/)
  assert.match(nav, /Alt\+ArrowDown/)
  // The field itself is the shared one, unchanged by this.
  const picker = read('src', 'components', 'ui', 'DatePicker.tsx')
  assert.match(picker, /aria-haspopup="dialog"/)
  assert.match(picker, /type="text"/)
})

test('«رصيد افتتاحي» is wider: the shared Dialog size xl, the room to the names (owner 2026-12-23)', () => {
  // «زيد العرض حق رصيد افتتاحي».
  const dialog = read('src', 'components', 'ui', 'Dialog.tsx')
  assert.match(dialog, /sm: 'max-w-sm',\n\s+md: 'max-w-lg',\n\s+lg: 'max-w-3xl',\n\s+xl: 'max-w-5xl',/)
  const balance = read(...DIALOG_FILES[2])
  assert.match(balance, /size="xl"/)
  assert.doesNotMatch(balance, /size="lg"/)
  assert.match(balance, /sm:grid-cols-\[minmax\(0,1fr\)_minmax\(10rem,14rem\)\]/)
  assert.match(balance, /sm:grid-cols-\[minmax\(0,1fr\)_minmax\(9rem,11rem\)_minmax\(9rem,11rem\)_auto\]/)
  assert.match(
    balance,
    /sm:grid-cols-\[minmax\(0,1fr\)_minmax\(8\.5rem,10rem\)_minmax\(9rem,11rem\)_minmax\(8rem,11rem\)_auto\]/,
  )
  // The other receivables dialogs keep their sizes.
  for (const parts of [DIALOG_FILES[1], DIALOG_FILES[3], DIALOG_FILES[4]])
    assert.doesNotMatch(read(...parts), /size="xl"/)
})
