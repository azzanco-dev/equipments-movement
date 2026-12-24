const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// «مديونيات العملاء», owner 2026-12-24: «المسدد هذا الشهر» with the change
// against last month, and ages in months and years instead of days.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports, require) {${output}\n})`, vm.createContext({ URLSearchParams }), {
    filename: file,
  })(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}
const lib = load('receivables')

/** The Arabic strings of the translations file, by key. */
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const AR = TRANSLATIONS.slice(0, TRANSLATIONS.indexOf('\n  en: {'))
function ar(key) {
  const match = AR.match(new RegExp(`\\n    ${key}: '([^']*)',`))
  assert.ok(match, key)
  return match[1]
}

test('ageWords: days under 60, months to a year, then years and months', () => {
  const words = (days) => lib.ageWords(days, ar)
  assert.equal(words(0), '0 يوم')
  assert.equal(words(45), '45 يوم')
  assert.equal(words(59), '59 يوم')
  assert.equal(words(60), 'شهرين')
  assert.equal(words(95), '3 اشهر')
  assert.equal(words(330), '11 شهر')
  assert.equal(words(364), '11 شهر')
  assert.equal(words(365), 'سنة')
  assert.equal(words(430), 'سنة وشهرين')
  assert.equal(words(730), 'سنتين')
  assert.equal(words(365 * 3 + 125), '3 سنوات و4 اشهر')
  assert.equal(words(365 * 11 + 31), '11 سنة وشهر')
  assert.equal(lib.AGE_DAYS_UNTIL, 60)
  assert.equal(lib.AGE_YEARS_FROM, 365)
  for (const key of ['rcvAgeMonthOne', 'rcvAgeMonthTwo', 'rcvAgeMonthFew', 'rcvAgeMonthMany', 'rcvAgeYearOne', 'rcvAgeYearTwo', 'rcvAgeYearFew', 'rcvAgeYearMany', 'rcvAgeYearsMonths'])
    assert.doesNotMatch(ar(key), /[أإآ]/)
})

test('every age on the receivables screens goes through ageWords; sorting keeps the days', () => {
  for (const [file, pattern] of [
    [['src', 'components', 'receivables', 'ReceivableFigureCards.tsx'], /ageWords\(board\.oldest_late_age, t\)/],
    [['src', 'components', 'receivables', 'overviewParts.tsx'], /ageWords\(line\.oldest_open_age, t\)/],
    [['src', 'components', 'receivables', 'ReceivablesClientsTab.tsx'], /ageWords\(project\.oldest_open_age, t\)/],
    [['src', 'components', 'receivables', 'ReceivablesInvoicesTab.tsx'], /ageWords\(row\.age_days, t\)/],
    [['src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx'], /ageWords\(item\.age_days, t\)/],
  ]) {
    const source = read(...file)
    assert.match(source, pattern, file.at(-1))
    assert.doesNotMatch(source, /String\((?:row|item|line|project|board)\.(?:age_days|oldest_open_age|oldest_late_age)\)/, file.at(-1))
  }
  for (const key of ['rcvOldestAge', 'rcvAgeWords', 'rcvOldestOpenInvoice', 'rcvOldestOpenBalance'])
    assert.ok(ar(key).includes('{age}') && !ar(key).includes('{days}'), key)
  // The list still sorts by the real days.
  const configs = read('src', 'lib', 'listConfigs.ts')
  assert.match(configs, /\{ key: 'age_days', label: 'rcvAgeDays' \}/)
  assert.equal(ar('rcvAgeDays'), 'العمر')
})

test('paidMonthTrend: this month so far against the same days of last month', () => {
  const pay = (paid_on, amount) => ({ paid_on, amount })
  const rows = [
    pay('2026-11-01', 100),
    pay('2026-11-20', 300),
    pay('2026-11-28', 999), // after the same day of last month: left out
    pay('2026-12-02', 250),
    pay('2026-12-24', '250.50'),
  ]
  assert.deepEqual({ ...lib.paidMonthTrend(rows, '2026-12-24') }, {
    thisMonth: 500.5,
    lastMonth: 400,
    percent: 25,
    direction: 'up',
  })
  assert.deepEqual({ ...lib.paidMonthTrend([pay('2026-11-03', 200), pay('2026-12-01', 50)], '2026-12-05') }, {
    thisMonth: 50,
    lastMonth: 200,
    percent: 75,
    direction: 'down',
  })
  assert.equal(lib.paidMonthTrend([pay('2026-11-03', 50), pay('2026-12-01', 50)], '2026-12-05').direction, 'same')
  // Last month zero: no percent, whatever this month holds.
  assert.deepEqual({ ...lib.paidMonthTrend([pay('2026-12-01', 50)], '2026-12-05') }, {
    thisMonth: 50,
    lastMonth: 0,
    percent: null,
    direction: 'none',
  })
  // January against December; 31 March against the end of February.
  assert.equal(lib.previousMonthStart('2027-01-10'), '2026-12-01')
  assert.equal(lib.paidMonthTrend([pay('2026-12-09', 80), pay('2027-01-02', 40)], '2027-01-10').percent, 50)
  assert.equal(lib.paidMonthTrend([pay('2027-02-28', 10), pay('2027-03-31', 20)], '2027-03-31').lastMonth, 10)
})

test('the card: «المسدد هذا الشهر» from the posted payments of two months', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  const reader = data.slice(data.indexOf('export async function fetchReceivablePaidDays'))
  assert.match(reader, /\.from\('receivable_payment_list'\)\s+\.select\('amount,paid_on'\)\s+\.eq\('status', 'posted'\)\s+\.gte\('paid_on', from\)/)
  assert.match(reader, /if \(rows\.length >= PAID_DAYS_LIMIT\) throw/)
  const tab = read('src', 'components', 'receivables', 'ReceivableFigureCards.tsx')
  assert.match(tab, /fetchReceivablePaidDays\(previousMonthStart\(today\), signal\)/)
  assert.match(tab, /const today = saudiDateKey\(\)/)
  assert.match(tab, /title=\{t\('rcvPaidThisMonth'\)\}/)
  assert.match(tab, /<Price value=\{trend\?\.thisMonth \?\? 0\} \/>/)
  assert.match(tab, /t\('rcvPaidMonthLoadError'\)/)
  // Up in the success ink, down in the warning ink, on a white chip.
  const line = tab.slice(tab.indexOf('function PaidTrendLine'))
  assert.match(line, /rounded bg-bg px-1\.5/)
  assert.match(line, /'up'\n\s+\? 'text-success'\n\s+: trend\.direction === 'down'\n\s+\? 'text-warning'/)
  assert.match(line, /if \(trend\.direction === 'none'\)\s+return <>\{t\('rcvPaidTrendNone'\)\}<\/>/)
  assert.equal(ar('rcvPaidThisMonth'), 'المسدد هذا الشهر')
})

test('the tabs: «نظرة عامة», «العملاء», «الفواتير», «السدادات»; the cards over «العملاء»', () => {
  // Owner 2026-12-24, «تاب العملاء ممكن تخليه بعد كروت نفس نظرة عامة,
  // وخليه ثاني تاب والفواتير الثالث».
  assert.deepEqual([...lib.RECEIVABLES_TABS], ['board', 'clients', 'invoices', 'payments'])
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  const triggers = [...screen.matchAll(/<TabsTrigger value="(\w+)">/g)].map((m) => m[1])
  assert.deepEqual(triggers, ['board', 'clients', 'invoices', 'payments'])
  // One component for the cards, on both tabs.
  const overview = read('src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx')
  const clients = read('src', 'components', 'receivables', 'ReceivablesClientsTab.tsx')
  for (const tab of [overview, clients]) {
    assert.match(tab, /<ReceivableFigureCards board=\{board\} version=\{version\} \/>/)
    assert.doesNotMatch(tab, /<FigureCard\b/)
  }
  assert.ok(clients.indexOf('<ReceivableFigureCards') < clients.indexOf('<DataListToolbar'))
})
