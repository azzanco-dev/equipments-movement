// «مطابقة الارصدة» (owner 2026-12-31): the accounting program's balances
// file against the receivables, by «رقم العميل», else the company name. The rules run on
// rows shaped like that file; every company name here is invented.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const XLSX = require('xlsx')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name, modules = {}) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInThisContext(`(function (exports, require) {${output}\n})`, { filename: file })(
    exports,
    (requested) => {
      if (requested in modules) return modules[requested]
      throw new Error(`Unexpected module: ${requested}`)
    },
  )
  return exports
}
const lib = load('receivableMatch')

const HEADER = [
  ['الرقم', 'رقم العميل /  رقم الحساب /   /  ', null, 'العملة', 'الرصيد الحالي', 'الرصيد الحالي'],
  [' ', ' ', ' ', ' ', 'مدين', 'دائن'],
  [null, null, null, null, null, null],
]
const client = (number, name, debit = null, credit = null) => [number, name, 0, 'SAR', debit, credit]
const ACCOUNT = [122201005, 'عملاء فرع الاختبار', null, null, null, null]
const OTHER_ACCOUNT = [122201009, 'عملاء فرع اخر', null, null, null, null]
const FILE = [
  ...HEADER,
  client(9001, 'شركة الافق التجريبي', 24000),
  ACCOUNT,
  client(9002, 'مؤسسة النموذج الاول', null, 0.032),
  ACCOUNT,
  client(9003, 'شركة  المثال الثاني', 1500.5, null),
  ACCOUNT,
  client(9004, 'شركة بلا رصيد'),
  ACCOUNT,
  client(9105, 'شركة المثال الثانى', '1,000.250', null),
  OTHER_ACCOUNT,
  [null, 'الاجمالي', null, 'SAR', 26500.75, 0.032],
]
const plain = (value) => JSON.parse(JSON.stringify(value))
const balancesOf = (rows) =>
  Object.fromEntries(lib.parseBalanceRows(rows).map((entry) => [entry.name, entry.balance]))

test('the file: client rows read, account, blank and total rows skipped, each with its number', () => {
  assert.deepEqual(
    plain(lib.parseBalanceRows(FILE).map(({ number, name, balance }) => [number, name, balance])),
    [
      ['9001', 'شركة الافق التجريبي', 24000],
      ['9002', 'مؤسسة النموذج الاول', -0.032],
      ['9003', 'شركة المثال الثاني', 1500.5],
      ['9004', 'شركة بلا رصيد', 0],
      ['9105', 'شركة المثال الثانى', 1000.25],
    ],
  )
  // One number and one name under two accounts are one entry.
  const twice = lib.parseBalanceRows([...HEADER, client(7, 'شركة س', 5), ACCOUNT, client('007', 'شركة س', null, 2)])
  assert.deepEqual(plain(twice), [{ key: 'شركه س', number: '7', name: 'شركة س', balance: 3 }])
  // The two spellings of a client without a number are added by the name.
  const [row] = lib.matchBalances(lib.parseBalanceRows(FILE), [ours('1', 'شركة المثال الثاني', 0)])
  assert.equal(row.accounting, 2500.75)
})

test('the columns follow the header, a repeated header included; without one, the currency', () => {
  const moved = [
    ['الرقم', 'رقم العميل', 'العملة', 'الرصيد', 'الرصيد'],
    [null, null, null, 'دائن', 'مدين'],
    [1, 'ABC', 'SAR', 10, null],
    ...FILE,
  ]
  assert.equal(balancesOf(moved).ABC, -10)
  assert.equal(balancesOf(moved)['شركة الافق التجريبي'], 24000)
  assert.deepEqual(balancesOf(FILE.slice(3)), balancesOf(FILE))
  // An amount without a currency is still a client; a number alone is not.
  assert.deepEqual(balancesOf([...HEADER, [7, 'شركة س', 0, null, 5, null], [8, null, 0, 'SAR', 5, null]]), {
    'شركة س': 5,
  })
  // A numbered company whose name starts like a total is a client.
  assert.deepEqual(balancesOf([...HEADER, client(5, 'Total Sample Co', 3), [null, 'Total', null, null, 3, null]]), {
    'Total Sample Co': 3,
  })
  assert.deepEqual(plain(lib.parseBalanceRows([...HEADER, ACCOUNT, ['نص', 'اخر']])), [])
  assert.deepEqual(plain(lib.parseBalanceRows([])), [])
})

test('amounts written as text', () => {
  assert.equal(lib.cellNumber('24,000.00'), 24000)
  assert.equal(lib.cellNumber('(500.5)'), -500.5)
  assert.equal(lib.cellNumber('١٬٢٥٠٫٥'), 1250.5)
  for (const none of ['', '  ', null, undefined, 'SAR', '12a', NaN]) assert.equal(lib.cellNumber(none), null)
})

test('two spellings of one name', () => {
  for (const [one, other] of [
    ['  شركة   النور ', 'شركة النور'],
    ['أحمد إبراهيم آل', 'احمد ابراهيم ال'],
    ['مؤسسة', 'مؤسسه'],
    ['مصطفى', 'مصطفي'],
    ['شـــركة', 'شركة'],
    ['شَرِكَةٌ', 'شركة'],
    ['Sample TRADING Co', 'sample trading co'],
    ['شركة\u00a0النور\u200f', 'شركة النور'],
  ])
    assert.equal(lib.normalizeCompanyName(one), lib.normalizeCompanyName(other), one)
  assert.notEqual(lib.normalizeCompanyName('شركة النور'), lib.normalizeCompanyName('النور'))
  assert.equal(lib.normalizeCompanyName(null), '')
})

const ours = (company_id, company_name_ar, remaining, company_name_en = null) => ({
  company_id, company_name_ar, company_name_en, remaining,
})
const fileOf = (...pairs) =>
  pairs.map(([name, balance]) => ({ key: lib.normalizeCompanyName(name), name, balance }))
const stateOf = (rows, id) => rows.find((row) => row.key === id)

test('under one riyal is «مطابق», one riyal is a difference', () => {
  const state = (accounting, remaining) =>
    lib.matchBalances(fileOf(['ا', accounting]), [ours('a', 'ا', remaining)])[0].state
  assert.equal(state(100.999, 100), 'same')
  assert.equal(state(100, '100.99'), 'same')
  assert.equal(state(101, 100), 'different')
  assert.equal(state(99, 100), 'different')
  // No float dust at the edge.
  assert.equal(state(1.1, 0.1), 'different')
})

const ROWS = lib.matchBalances(
  fileOf(
    ['شركة أ', 500], ['شركة ب', 200.4], ['Gamma Sample', 70],
    ['شركة فرع اخر', 9000], ['شركة بقايا', 0.005],
  ),
  [
    ours('a', 'شركة ا', '300'), ours('b', 'شركة ب', 200),
    ours('c', 'شركة ج', 70, 'GAMMA sample'), ours('d', 'شركة د', 40),
  ],
)

test('each chip holds its rows; the file’s other companies only under their own', () => {
  const keys = (chip) => plain(lib.rowsOfChip(ROWS, chip).map((row) => row.key))
  assert.deepEqual(keys('all'), ['a', 'd', 'b', 'c'])
  assert.deepEqual(keys('different'), ['a'])
  assert.deepEqual(keys('same'), ['b', 'c'])
  assert.deepEqual(keys('missing'), ['d'])
  assert.deepEqual(keys('file_only'), [`file:${lib.normalizeCompanyName('شركة فرع اخر')}`])
  assert.deepEqual(plain(lib.matchChipCounts(ROWS)), { all: 4, different: 1, same: 2, missing: 1, file_only: 1 })
  assert.equal(lib.defaultMatchChip(ROWS), 'different')
  assert.equal(lib.defaultMatchChip(lib.rowsOfChip(ROWS, 'same')), 'all')
  assert.equal(stateOf(ROWS, 'd').accounting, null)
  assert.equal(stateOf(ROWS, 'd').difference, -40)
})

test('the figures are the sums of «الكل»', () => {
  assert.deepEqual(plain(lib.matchTotals(ROWS)), {
    accounting: 770.4, ours: 610, difference: 160.4, different: 1,
  })
})

test('a name of the file goes to one client; both names of a client are added', () => {
  const rows = lib.matchBalances(fileOf(['شركة س', 10], ['Sample X', 5]), [
    ours('1', 'شركة س', 15, 'Sample X'), ours('2', 'شركة س', 0),
  ])
  assert.equal(stateOf(rows, '1').accounting, 15)
  assert.equal(stateOf(rows, '2').state, 'missing')
})

const numbered = (company_id, customer_number, name, remaining = 0) => ({
  ...ours(company_id, name, remaining), customer_number,
})
const numberedFile = (...rows) =>
  rows.map(([number, name, balance]) => ({
    key: lib.normalizeCompanyName(name), number: lib.normalizeCustomerNumber(number), name, balance,
  }))

test('one client number written several ways', () => {
  for (const written of ['3001', ' 3001 ', '0003001', 3001, '٣٠٠١', '3001\u200f'])
    assert.equal(lib.normalizeCustomerNumber(written), '3001')
  assert.equal(lib.normalizeCustomerNumber('ab-07'), 'AB-07')
  assert.equal(lib.normalizeCustomerNumber('000'), '0')
  for (const none of ['', '  ', null, undefined]) assert.equal(lib.normalizeCustomerNumber(none), null)
})

test('the number wins over the name, leading zeros ignored on both sides', () => {
  const rows = lib.matchBalances(
    numberedFile(['0501', 'شركة ب', 100], [502, 'اسم مختلف', 40]),
    [numbered('a', '501', 'شركة ا', 100), ours('b', 'شركة ب', 9), numbered('c', ' 00502 ', 'شركة ج', 40)],
  )
  assert.equal(stateOf(rows, 'a').state, 'same')
  assert.equal(stateOf(rows, 'a').fileName, 'شركة ب')
  assert.equal(stateOf(rows, 'b').state, 'missing')
  assert.equal(stateOf(rows, 'c').accounting, 40)
  assert.equal(rows.length, 3)
})

test('a numbered client never takes by name a row with another number', () => {
  const file = numberedFile([777, 'شركة ا', 60])
  const alone = lib.matchBalances(file, [numbered('a', '501', 'شركة ا', 60)])
  assert.equal(stateOf(alone, 'a').state, 'missing')
  assert.equal(alone.filter((row) => row.state === 'file_only').length, 1)
  // Its namesake without a number takes it, whichever is listed first.
  const both = lib.matchBalances(file, [numbered('a', '501', 'شركة ا'), ours('b', 'شركة ا', 60)])
  assert.equal(stateOf(both, 'b').state, 'same')
  // A row that carries no number still finds a numbered client by the name.
  const bare = lib.matchBalances(numberedFile([null, 'شركة ا', 60]), [numbered('a', '501', 'شركة ا', 60)])
  assert.equal(stateOf(bare, 'a').state, 'same')
})

test('rows of one number are added, for a client of ours and for the file alone', () => {
  const rows = lib.matchBalances(
    numberedFile([501, 'شركة ا', 60], ['0501', 'شركة ا فرع', 15], [900, 'شركة س', 4], [900, 'شركة س فرع', 5], [901, 'شركة س', 6]),
    [numbered('a', '501', 'شركة ا')],
  )
  assert.equal(stateOf(rows, 'a').accounting, 75)
  const others = rows.filter((row) => row.state === 'file_only')
  assert.deepEqual(plain(others.map((row) => [row.fileName, row.accounting])), [['شركة س', 15]])
})

test('the workbook: read safely in the browser, the first sheet with clients', () => {
  const reader = load('receivableMatchWorkbook', {
    xlsx: XLSX,
    '@/lib/receivableMatch': lib,
    '@/lib/safeWorkbook': load('safeWorkbook'),
  })
  for (const bookType of ['xlsx', 'biff8']) {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['غلاف']]), 'A')
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(FILE), 'B')
    const data = XLSX.write(book, { type: 'array', bookType })
    assert.deepEqual(plain(reader.readBalancesWorkbook(data)), plain(lib.parseBalanceRows(FILE)), bookType)
  }
})

test('the export: the table’s four columns, an absent side empty', () => {
  const columns = lib.matchExcelColumns((key) => key, (row) => row.key)
  assert.deepEqual(plain(columns.map((column) => column.header)), [
    'rcvMatchClient', 'rcvMatchAccounting', 'rcvMatchOurs', 'rcvMatchDifference',
  ])
  assert.deepEqual(plain(columns.map((column) => column.value(stateOf(ROWS, 'd')))), ['d', null, 40, -40])
})

test('our balances: every client, page after page', async () => {
  const all = Array.from({ length: 1001 }, (_, index) => ({ company_id: String(index) }))
  const ranges = []
  const query = {
    select: () => query, order: () => query,
    range: (from, to) => {
      ranges.push([from, to])
      return Promise.resolve({ data: all.slice(from, to + 1), error: null })
    },
  }
  const data = load('receivablesData', {
    '@/lib/receivables': load('receivables'), '@/lib/applyListFilters': {},
    '@/lib/companyStatus': {}, '@/lib/search': {},
    '@/lib/supabase': { supabase: { from: () => query } },
  })
  assert.equal((await data.fetchReceivableBalances()).length, 1001)
  assert.deepEqual(ranges, [[0, 499], [500, 999], [1000, 1499]])
  query.range = () => Promise.resolve({ data: null, error: new Error('x') })
  await assert.rejects(data.fetchReceivableBalances())
})

test('the gate: receivables.manage with receivables.view, for the page and its button', () => {
  const nav = load('navPermissions')
  assert.equal(nav.routePageOf(['receivables', 'match']), 'receivables/match')
  assert.equal(nav.routePageOf(['receivables', 'c1']), 'receivables/:id')
  assert.equal(nav.navKeyOfPage('receivables/match'), 'receivables')
  const opens = (...keys) =>
    nav
      .planShell({ status: 'ready', permissions: new Map(keys.map((key) => [key, 'all'])) })
      .pages.has('receivables/match')
  assert.equal(opens('receivables.view', 'receivables.manage'), true)
  assert.equal(opens('receivables.view', 'receivables.payments'), false)
  assert.equal(opens('receivables.manage'), false)
  assert.equal(
    nav.planShell({ status: 'loading', permissions: new Map() }).pages.has('receivables/match'),
    false,
  )
  const screen = read('src', 'screens', 'receivables', 'ReceivableMatchScreen.tsx')
  assert.match(screen, /if \(!can\('receivables\.manage'\)\) return null/)
  // Nothing is stored or uploaded.
  assert.doesNotMatch(screen, /supabase|storage|localStorage|sessionStorage|fetch\(/i)
  const page = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  assert.match(page, /\{canManage && \(\s*<Button asChild variant="outline">\s*<AppLink href=\{RECEIVABLE_MATCH_PATH\}>/)
})

test('the texts: the fixed Arabic, plain alif, both languages', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const expected = {
    rcvMatchTitle: 'مطابقة الارصدة',
    rcvMatchUpload: 'رفع ملف الارصدة',
    rcvMatchUploadHint: 'ملف Excel من البرنامج المحاسبي',
    rcvMatchOtherFile: 'ملف اخر',
    rcvMatchClient: 'العميل',
    rcvMatchAccounting: 'رصيد المحاسبي',
    rcvMatchOurs: 'رصيدنا',
    rcvMatchDifference: 'الفرق',
    rcvMatchDifferentClients: 'عملاء فيهم فرق',
    rcvMatchAll: 'الكل',
    rcvMatchDifferent: 'فيه فرق',
    rcvMatchSame: 'مطابق',
    rcvMatchMissing: 'غير موجود في الملف',
    rcvMatchFileOnly: 'في الملف فقط',
    rcvMatchReadError: 'تعذر قراءة الملف، حاول مرة اخرى',
    rcvMatchNoClients: 'الملف لا يحتوي على ارصدة عملاء',
  }
  const found = [...source.matchAll(/^ {4}(rcvMatch[A-Z]\w+): '(.*)',$/gm)]
  const names = Object.keys(expected)
  assert.deepEqual(found.map((match) => match[1]), [...names, ...names])
  found.slice(0, names.length).forEach(([, key, text]) => {
    assert.equal(text, expected[key])
    assert.doesNotMatch(text, /[أإآ]/)
  })
  for (const [, key, text] of found.slice(names.length)) assert.match(text, /^[A-Z][A-Za-z ,]+$/, key)
  assert.match(source, /exportExcel: 'تصدير Excel'/)
})
