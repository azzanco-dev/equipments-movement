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
    vm.createContext({}),
    { filename: file },
  )(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const lib = load('receivables')

const SCREEN_FILES = [
  ['src', 'components', 'receivables', 'parts.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesBoardTab.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesInvoicesTab.tsx'],
  ['src', 'components', 'receivables', 'ReceivablesClientsTab.tsx'],
  ['src', 'components', 'receivables', 'useReceivablesUrl.ts'],
  ['src', 'screens', 'receivables', 'ReceivablesScreen.tsx'],
  ['src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx'],
]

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
  assert.equal(lib.readReceivablesTab(null), 'board')
  assert.equal(lib.readReceivablesTab('clients'), 'clients')
  assert.equal(lib.readReceivablesTab('x'), 'board')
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
  ]) {
    const fields = [
      ...block(config).matchAll(/key: '(\w+)'/g),
      ...block(config).matchAll(/searchFields: \['(\w+)'\]/g),
    ].map((m) => m[1])
    assert.ok(fields.length >= 4, config)
    const body = viewBody(view)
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

test('the look: tokens without opacity, logical sides, real links, no write buttons yet', () => {
  for (const parts of SCREEN_FILES) {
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
  // Stage 2 is read only: the dialogs and the statement come in stages 3-4.
  const all = SCREEN_FILES.map((parts) => read(...parts)).join('\n')
  for (const writer of [
    'record_receivable_payment',
    'save_receivable_invoice',
    'save_receivable_opening_balance',
    'void_receivable_payment',
  ])
    assert.ok(!all.includes(writer), writer)
})

test('the copy: Arabic and English together, plain alif, his words', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const start = source.indexOf('    receivables: ')
  const second = source.indexOf('    receivables: ', start + 1)
  assert.ok(start > 0 && second > start)
  const keysOf = (from) => {
    const end = source.indexOf("    rcvOnInvoices: ", from)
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
    assert.doesNotMatch(value, /بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر|^تم /, key)
  }
  assert.equal(ar.get('receivables'), 'مديونيات العملاء')
  assert.equal(ar.get('rcvTabBoard'), 'لوحة')
  assert.equal(ar.get('rcvKindOld'), 'سابقة')
  assert.equal(ar.get('rcvStatusLate'), 'متاخرة')
  assert.equal(ar.get('rcvHasOverdue'), 'عليه متاخر')
  assert.equal(ar.get('rcvNoProject'), 'بدون مشروع')
  // Every rcv key the screens use is in the block.
  const used = new Set()
  for (const parts of [...SCREEN_FILES, ['src', 'lib', 'receivables.ts']])
    for (const match of read(...parts).matchAll(/'(rcv\w+)'/g)) used.add(match[1])
  for (const key of used) assert.ok(ar.has(key), key)
})
