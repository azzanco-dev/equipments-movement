// «استحقاقات وفواتير الموردين», stage 3 of the screens (owner 2026-12-14;
// the approved frames `498:53359` / `498:54198` «بانتظار الفوترة»,
// `498:54956` / `498:55463` «المفوتر», `501:58886` the filter dialog) over
// migration 0245: the pure rules of `src/lib/supplierDues.ts` (the tabs, the
// chips, the filters as the readers' arrays, the badge, the ticking, the
// invoice bands), the three readers and their arguments against 0245, the
// screen's wiring (three reads side by side, what each one follows, the
// chips, the filters, the strip, the error state, «المفوتر» as unit rows),
// and the copy.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name, modules = {}) {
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
        if (modules[request]) return modules[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const invoices = loadLib('supplierInvoices')
const lib = loadLib('supplierDues', { '@/lib/supplierInvoices': invoices })
const params = (entries) => new URLSearchParams(entries)
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261214100000_0245_supplier_dues_readers.sql',
)
const screen = () =>
  read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')

const L1 = '11111111-1111-4111-8111-111111111111'
const L2 = '22222222-2222-4222-8222-222222222222'
const C1 = '33333333-3333-4333-8333-333333333333'
const P1 = '44444444-4444-4444-8444-444444444444'

// --- The tabs and the chips -------------------------------------------------------------

test('the tabs: «المفوتر» only for ?tab=invoices (the old invoices tab\'s value, so links keep working)', () => {
  assert.equal(lib.parseSupplierDuesTab(params({ tab: 'invoices' })), 'invoiced')
  assert.equal(lib.parseSupplierDuesTab(params({ tab: 'invoiced' })), 'waiting')
  assert.equal(lib.parseSupplierDuesTab(params({})), 'waiting')
  // App.tsx sends the user back here after deleting an invoice.
  assert.match(read('src', 'App.tsx'), /\/purchasing\/invoices\?tab=invoices/)
})

test('the chips: the drawing\'s order, «الكل» by default, each a server filter of 0245', () => {
  assert.deepEqual(plain(lib.SUPPLIER_DUES_CHIPS), [
    'all',
    'no_hours',
    'awaiting_approval',
    'ready',
    'not_delivered',
    'held',
  ])
  const chip = (value) =>
    lib.readSupplierDuesChip((name) => (name === 'state' ? value : null))
  assert.equal(chip(null), 'all')
  assert.equal(chip('ready'), 'ready')
  assert.equal(chip('invoiced'), 'all')
  assert.equal(chip('drop table'), 'all')
  assert.equal(lib.chipFilter('all'), null)
  assert.deepEqual(plain(lib.chipFilter('not_delivered')), {
    column: 'not_delivered',
    value: true,
  })
  for (const state of ['no_hours', 'awaiting_approval', 'ready', 'held']) {
    assert.deepEqual(plain(lib.chipFilter(state)), { column: 'due_state', value: state })
    // Every state is one the view writes.
    assert.match(MIGRATION, new RegExp(`'${state}'`), state)
  }
  // The dots as drawn: grey, grey, green, blue, amber.
  assert.deepEqual(plain(lib.SUPPLIER_DUES_CHIP_TONE), {
    all: 'neutral',
    no_hours: 'neutral',
    awaiting_approval: 'neutral',
    ready: 'success',
    not_delivered: 'info',
    held: 'warning',
  })
  // The counts: «الكل» reads all_count, the others their own column; none
  // before the read.
  const counts = {
    all_count: 28,
    no_hours: 11,
    awaiting_approval: 4,
    ready: 10,
    held: 3,
    not_delivered: 6,
    invoiced: 7,
  }
  assert.equal(lib.chipCount(null, 'ready'), null)
  assert.equal(lib.chipCount(counts, 'all'), 28)
  assert.equal(lib.chipCount(counts, 'not_delivered'), 6)
  for (const column of Object.keys(counts))
    assert.match(
      MIGRATION.slice(MIGRATION.indexOf('CREATE FUNCTION public.supplier_dues_counts(')),
      new RegExp(`\\b${column} integer`),
      column,
    )
})

// --- The filters ------------------------------------------------------------------------

test('the filters become the readers\' arrays: lessors and owner classes apart, anything malformed dropped', () => {
  const args = plain(
    lib.supplierDuesArgs([
      { field: 'party', operator: 'in', value: `${L1},class:takween,${L2},class:alazani,junk` },
      { field: 'company_id', operator: 'in', value: `${C1},nope` },
      { field: 'project_id', operator: 'eq', value: P1 },
      { field: 'other', operator: 'in', value: L1 },
    ]),
  )
  assert.deepEqual(args, {
    p_lessor_ids: [L1, L2],
    // «العزاني» never comes here.
    p_owner_classes: ['takween'],
    p_company_ids: [C1],
    p_project_ids: [P1],
  })
  // No filter: every array NULL (all).
  assert.deepEqual(plain(lib.supplierDuesArgs([])), {
    p_lessor_ids: null,
    p_owner_classes: null,
    p_company_ids: null,
    p_project_ids: null,
  })
  // A repeated value counts once.
  assert.deepEqual(
    plain(lib.supplierDuesArgs([{ field: 'party', operator: 'in', value: `${L1},${L1}` }])).p_lessor_ids,
    [L1],
  )
  // The argument names are 0245's.
  for (const name of ['p_lessor_ids uuid[]', 'p_owner_classes text[]', 'p_company_ids uuid[]', 'p_project_ids uuid[]', 'p_search text'])
    assert.ok(MIGRATION.includes(`  ${name} DEFAULT NULL`), name)
  // The dialog's three fields are multi-selects of these keys.
  const configs = read('src', 'lib', 'listConfigs.ts')
  const fields = configs.slice(configs.indexOf('const SUPPLIER_DUES_FILTER_FIELDS'), configs.indexOf('export const supplierDuesWaitingListConfig'))
  assert.deepEqual(
    [...fields.matchAll(/key: '(\w+)'/g)].map((m) => m[1]),
    ['party', 'company_id', 'project_id'],
  )
  assert.equal((fields.match(/multiple: true/g) ?? []).length, 3)
})

// --- The rows ---------------------------------------------------------------------------

const row = (overrides = {}) => ({
  row_id: 'm1',
  card_month_id: 'm1',
  recorded: true,
  can_select: true,
  has_supplier_po: true,
  blocked_reason: null,
  display_status: 'ready',
  status: 'approved',
  supplier_invoice_id: null,
  ...overrides,
})

test('a month with no hours record is shown, never ticked; its badge reads «بدون امر شراء» without a PO', () => {
  const empty = row({
    row_id: 'card1:2026-11',
    card_month_id: null,
    recorded: false,
    can_select: false,
    blocked_reason: 'no_hours',
  })
  assert.equal(lib.isRecordedRow(empty), false)
  assert.equal(lib.canSelectDue(empty), false)
  assert.equal(lib.canSelectDue(row()), true)
  assert.equal(lib.canSelectDue(row({ can_select: false })), false)
  assert.equal(lib.duesBadgeStatus({ ...empty, has_supplier_po: false }), 'no_supplier_po')
  assert.equal(lib.duesBadgeStatus(empty), 'no_hours')
  // Both have their label and a grey badge.
  for (const status of ['no_hours', 'no_supplier_po']) {
    assert.ok(invoices.SUPPLIER_STATUS_LABEL_KEYS[status], status)
    assert.equal(invoices.SUPPLIER_STATUS_TONES[status], 'neutral')
  }
})

test('«المفوتر»: every second supplier invoice on the page gets the light band', () => {
  const rows = [
    row({ row_id: 'a', supplier_invoice_id: 'i1' }),
    row({ row_id: 'b', supplier_invoice_id: 'i1' }),
    row({ row_id: 'c', supplier_invoice_id: 'i2' }),
    row({ row_id: 'd', supplier_invoice_id: 'i3' }),
    row({ row_id: 'e', supplier_invoice_id: 'i3' }),
    row({ row_id: 'f', supplier_invoice_id: 'i4' }),
  ]
  assert.deepEqual([...lib.bandedInvoiceRows(rows)], ['c', 'f'])
  assert.deepEqual([...lib.bandedInvoiceRows([])], [])
})

// --- The readers ------------------------------------------------------------------------

test('the data layer: the page reads 0245\'s three readers; every sort ends in row_id', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  const rpc = data.slice(data.indexOf('function duesRpc('), data.indexOf('function duesQuery('))
  assert.match(rpc, /'supplier_dues_units',\s+\{\s+p_month: scope\.monthStart,\s+\.\.\.scope\.args,\s+p_search: scope\.search\.trim\(\) \|\| null,/)
  // The tab is the reader's `supplier_invoiced`; a chip filters «بانتظار الفوترة» only.
  const query = data.slice(data.indexOf('function duesQuery('), data.indexOf('function ordered'))
  assert.match(query, /const filter = request\.tab === 'waiting' \? chipFilter\(request\.chip\) : null/)
  assert.match(query, /if \(filter\) query = query\.eq\(filter\.column, filter\.value\)/)
  const ordered = data.slice(data.indexOf('function ordered'), data.indexOf('export async function fetchSupplierDuesPage'))
  assert.match(ordered, /of supplierDuesOrder\(\s+sort,\s+direction,\s+\)\)\s+next = next\.order\(column, \{ ascending, nullsFirst \}\)/)
  const lib = read('src', 'lib', 'supplierDues.ts')
  assert.match(lib, /terms\.push\(term\('row_id', true\)\)\n  return terms/)
  // The counts and the figures: one read since 0249 (its own test below,
  // in tests/supplierPaymentScreens.test.cjs); the search goes with it and
  // the database keeps the figures off it.
  const summary = data.slice(data.indexOf('export async function fetchSupplierDuesSummary'))
  assert.match(summary.slice(0, summary.indexOf('\n}\n')), /p_search: scope\.search\.trim\(\) \|\| null/)
  // Every column the page selects is a column of the view (0245, and the
  // payment columns 0246 appends).
  const select = data.slice(data.indexOf('const DUES_SELECT'), data.indexOf("].join(',')", data.indexOf('const DUES_SELECT')))
  const M0246 = read('supabase', 'migrations', '20261215100000_0246_supplier_invoice_payment.sql')
  const M0256 = read('supabase', 'migrations', '20261217130000_0256_supplier_cash_entries.sql')
  const view =
    MIGRATION.slice(MIGRATION.indexOf('CREATE VIEW public.supplier_dues_unit_months'), MIGRATION.indexOf('COMMENT ON VIEW public.supplier_dues_unit_months')) +
    M0246.slice(M0246.indexOf('CREATE OR REPLACE VIEW public.supplier_dues_unit_months'), M0246.indexOf('COMMENT ON VIEW public.supplier_dues_unit_months')) +
    // 0256 appends the kind of the row's supplier invoice («نقدي»).
    M0256.slice(M0256.indexOf('CREATE OR REPLACE VIEW public.supplier_dues_unit_months'), M0256.indexOf('COMMENT ON COLUMN public.supplier_dues_unit_months.supplier_invoice_kind'))
  for (const [, column] of select.matchAll(/'(\w+)'/g))
    assert.match(view, new RegExp(`\\b${column}\\b`), column)
  // The old reader stays for the new-invoice page only.
  assert.doesNotMatch(data, /export async function fetchSupplierWaitingPage|attachDeliveries|attachSalesInvoices/)
  assert.match(read('src', 'screens', 'purchasing', 'SupplierInvoiceNewScreen.tsx'), /fetchPartyWaitingRows/)
})

// --- The screen -------------------------------------------------------------------------

test('the screen: two reads side by side (the summary since 0249, the rows), each following only what changes it', () => {
  const source = screen()
  const effect = (from) => {
    const start = source.indexOf(from)
    return source.slice(start, source.indexOf('return () => controller.abort()', start) + 200)
  }
  // The chips and the strip: the month, the filters and the search.
  assert.match(effect('fetchSupplierDuesSummary('), /\}, \[monthStart, args, list\.search, reloadKey\]\)/)
  // The rows: plus the tab, the chip, the sort and the page.
  const rows = effect('fetchSupplierDuesPage(\n')
  for (const dep of ['tab', 'chip', 'list.sort', 'list.direction', 'list.page', 'list.pageSize'])
    assert.match(rows, new RegExp(`\\n    ${dep.replace('.', '\\.')},\\n`), dep)
  // A load failure is an error state, never an empty list.
  assert.match(source, /\{loadError \? \(\s+<ErrorState description=\{t\('supplierWaitLoadError'\)\} onRetry=\{reload\} \/>/)
  assert.match(source, /statsError \? \(\s+<ErrorState description=\{t\('supplierDuesStatsLoadError'\)\} onRetry=\{reload\} \/>/)
  // Rows keyed by row_id (a month with no record has no month id).
  assert.match(source, /rowKey=\{\(row\) => row\.row_id\}/)
})

test('the toolbar: the shared list state, the filter dialog, «تصدير» at the end; the chips and the tabs', () => {
  const source = screen()
  assert.match(source, /const list = useDataListState\(\s+payTab \? supplierDuesInvoicedListConfig : supplierDuesWaitingListConfig,\s+\)/)
  assert.match(source, /<DataListToolbar[\s\S]*?asyncFields=\{asyncFields\}[\s\S]*?actions=\{\s+<Button/)
  // A tab change drops the chip, the sort and the page; the month, the
  // search and the filters stay.
  const change = source.slice(source.indexOf('const changeTab'), source.indexOf('const changeChip'))
  assert.match(change, /tab: SUPPLIER_DUES_TAB_PARAM\[next as SupplierDuesTab\] \?\? null,\s+\[SUPPLIER_DUES_CHIP_KEY\]: null,\s+sort: null,\s+dir: null,\s+page: null,/)
  // The chips on both tabs (stage 4 gives «المفوتر» the payment's), as the
  // rental units' chips.
  assert.match(source, /\n      \{chips\}\n/)
  assert.match(source, /<TabsList variant="chips" aria-label=\{chipSet\.label\}>/)
  assert.match(source, /label: t\('supplierDuesChipsLabel'\)/)
  assert.match(source, /'bg-bg text-fg hover:bg-surface-hover data-\[state=active\]:font-semibold'/)
  // The tab counts.
  assert.match(source, /\{tabCount\(counts\?\.all_count\)\}/)
  assert.match(source, /\{tabCount\(counts\?\.invoiced\)\}/)
  // The strip: the drawn cards, the three payment ones from one map
  // (stage 4), as the installments' figure cards since 2026-12-15, and the
  // sixth «نقدي» (0256).
  const strip = source.slice(source.indexOf('const strip'), source.indexOf('const chipSet'))
  assert.equal((strip.match(/<FigureCard/g) ?? []).length, 4)
  assert.doesNotMatch(strip, /<StatCard/)
  assert.match(strip, /\(\['unpaid', 'paid', 'held'\] as const\)\.map\(\(status\) => \(\s+<FigureCard/)
  assert.match(strip, /xl:grid-cols-6/)
  assert.match(strip, /t\('supplierDuesStatUnitsHint'\)\s+\.replace\('\{count\}', String\(stats\.units_with_hours\)\)\s+\.replace\('\{total\}', String\(stats\.units_total\)\)/)
  // The total with VAT since 2026-12-15 («خليها كلها الاجمالي»).
  assert.match(strip, /<Price value=\{stripAmount\(stats\?\.waiting_amount\)\.total\} \/>/)
})

test('the operations note: an icon with its text in the tooltip, after the adjusted-hours mark', () => {
  const source = screen()
  const hours = source.slice(source.indexOf('const hoursCell'), source.indexOf('const unitColumn'))
  assert.match(hours, /const note = row\.operations_note\?\.trim\(\)/)
  assert.match(hours, /\{t\('supplierDuesOpsNote'\)\}\s+\{'\\n'\}\s+\{note\}/)
  assert.match(hours, /aria-label=\{t\('supplierDuesOpsNoteFor'\)\.replace\(/)
  assert.match(hours, /<MessageSquareText size=\{14\} aria-hidden="true" \/>/)
  // No PO: «بدون سعر» in place of the price.
  assert.match(hours, /row\.has_supplier_po \? '—' : t\('supplierDuesNoPrice'\)/)
})

test('«المفوتر»: unit rows, the supplier invoice pill opens its page, the sales invoice under it', () => {
  const source = screen()
  const columns = source.slice(source.indexOf('const invoicedColumns'), source.indexOf('const banded'))
  assert.match(columns, /key: 'supplier_invoice_number',\s+header: t\('supplierDuesInvoicesColumn'\),/)
  assert.match(columns, /<PoPill\s+neutral/)
  assert.match(columns, /href=\{supplierInvoicePath\(row\.supplier_invoice_id\)\}/)
  assert.match(columns, /salesInvoiceOf\(row\) \?\? \(\s+<span className="text-xs text-muted">\s+\{t\('supplierDuesNoSalesInvoice'\)\}/)
  // The band only while sorted by the invoice.
  assert.match(source, /payTab && list\.sort === 'supplier_invoice_number'\s+\? bandedInvoiceRows\(rows\)/)
  assert.match(source, /banded\.has\(row\.row_id\)\s+\? 'bg-surface'\s+: undefined/)
  // Owner 2026-12-22 («خلي الي عليه ملاحظة بلون نفس الساعات»): a row with
  // the operations note is tinted like the hours row with a note, and that
  // wins over the band.
  assert.match(
    source,
    /const NOTE_ROW = 'bg-info-soft outline outline-1 -outline-offset-1 outline-info'/,
  )
  assert.match(
    source,
    /rowClassName=\{\(row\) =>\s+row\.operations_note\?\.trim\(\)\s+\? NOTE_ROW\s+: banded\.has\(row\.row_id\)/,
  )
  const configs = read('src', 'lib', 'listConfigs.ts')
  const invoiced = configs.slice(configs.indexOf('export const supplierDuesInvoicedListConfig'))
  assert.match(invoiced, /defaultSort: 'supplier_invoice_number',\s+defaultDirection: 'asc',/)
})

// --- Copy -------------------------------------------------------------------------------

test('the stage-3 copy: both languages, his words, no hamza-alif in the new Arabic', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierExportOpsNote', 'supplierDuesInvoicedTab', 'supplierDuesChipsLabel', 'supplierDuesNoHours',
    'supplierDuesNoSupplierPo', 'supplierDuesNotDelivered', 'supplierDuesHeldChip', 'supplierDuesNoPrice',
    'supplierDuesStatUnits', 'supplierDuesStatUnitsHint', 'supplierDuesStatsLoadError', 'supplierDuesOpsNote',
    'supplierDuesOpsNoteFor', 'supplierDuesInvoicesColumn', 'supplierDuesNoSalesInvoice', 'supplierDuesOpenInvoice',
    'supplierDuesEmptyInvoiced',
  ]
  for (const key of keys) {
    const lines = tr.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]/, key)
    assert.doesNotMatch(lines[0], /بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر/, key)
  }
  for (const [key, ar] of [
    ['supplierDuesInvoicedTab', 'المفوتر'],
    ['supplierDuesNoHours', 'بدون ساعات'],
    ['supplierDuesNoSupplierPo', 'بدون امر شراء'],
    // His wording keeps its marks.
    // Owner 2026-12-15: «لم يسلم الكرت خليه جاهز للتسليم», «موقوفة خليها معلّقة».
    ['supplierDuesNotDelivered', 'جاهز للتسليم'],
    ['supplierDuesHeldChip', 'معلّقة'],
    ['supplierDuesStatUnits', 'معدات الموردين في الشهر'],
    // «انكتبت ساعاتها خليها ساعاتها مقيّدة».
    ['supplierDuesStatUnitsHint', 'ساعاتها مقيّدة {count} من {total}'],
    ['supplierExportOpsNote', 'ملاحظة التشغيل'],
  ])
    assert.ok(tr.includes(`${key}: '${ar}',`), key)
})

// The lead's review of stage 3 (2026-12-15): «تحديد الكل» read the first 500
// rows of the list and only then kept the tickable ones, so rows without
// hours (369 of 394 in November) could push tickable rows past the cap while
// the box looked complete. The read now asks the server for `can_select`
// rows only; the 500 cap and its toast count tickable rows.
test('«تحديد الكل» reads only the tickable rows on the server, up to 500', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  const query = data.slice(data.indexOf('function duesQuery'), data.indexOf('function ordered'))
  assert.match(query, /if \(request\.selectableOnly\) query = query\.eq\('can_select', true\)/)
  // The filter sits in the query that also carries the count (asked for by
  // «تحديد الكل» since 0249), so the cap's toast compares the tickable
  // count with the rows read.
  assert.match(data, /duesQuery\(request, options\.count \? \{ count: 'exact' \} : \{\}\)\.select\(\s+DUES_SELECT,\s+\)/)
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const selectAll = screen.slice(screen.indexOf('const selectAll = async'), screen.indexOf('const tickableOnPage'))
  assert.match(selectAll, /pageSize: SELECT_ALL_LIMIT,\s+selectableOnly: true,/)
  assert.match(selectAll, /selectableOnly: true,\s+\},\s+undefined,\s+\/\/ [^\n]+\n\s+\{ count: true \},/)
  assert.match(selectAll, /if \(\(page\.count \?\? 0\) > page\.rows\.length\)\s+toast\(/)
  assert.match(screen, /const SELECT_ALL_LIMIT = 500/)
  // The other reads of the list never filter on it.
  assert.equal([...screen.matchAll(/selectableOnly/g)].length, 1)
  // 0245 returns the column the filter reads.
  assert.match(
    read('supabase', 'migrations', '20261214100000_0245_supplier_dues_readers.sql'),
    /\bsel\.can_select,/,
  )
})
