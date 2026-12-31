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

test('ageWords: days under 60, months to a year, then whole years alone', () => {
  const words = (days) => lib.ageWords(days, ar)
  assert.equal(words(0), '0 يوم')
  assert.equal(words(45), '45 يوم')
  assert.equal(words(59), '59 يوم')
  assert.equal(words(60), 'شهرين')
  assert.equal(words(95), '3 اشهر')
  assert.equal(words(330), '11 شهر')
  assert.equal(words(364), '11 شهر')
  assert.equal(words(365), 'سنة')
  // From a year up the years alone, rounded down (2026-12-24, «في
  // المديونيات مش مهم الاشهر اذا كان سنة وفوق»).
  assert.equal(words(430), 'سنة')
  assert.equal(words(729), 'سنة')
  assert.equal(words(730), 'سنتين')
  assert.equal(words(365 * 3 + 125), '3 سنوات')
  assert.equal(words(365 * 10 + 364), '10 سنوات')
  assert.equal(words(365 * 11 + 31), '11 سنة')
  assert.equal(words(365 * 25), '25 سنة')
  for (const days of [365, 500, 800, 365 * 4 + 200, 365 * 11 + 31])
    assert.doesNotMatch(words(days), /شهر|اشهر| و/)
  assert.equal(lib.AGE_DAYS_UNTIL, 60)
  assert.equal(lib.AGE_YEARS_FROM, 365)
  for (const key of ['rcvAgeMonthOne', 'rcvAgeMonthTwo', 'rcvAgeMonthFew', 'rcvAgeMonthMany', 'rcvAgeYearOne', 'rcvAgeYearTwo', 'rcvAgeYearFew', 'rcvAgeYearMany'])
    assert.doesNotMatch(ar(key), /[أإآ]/)
  // The years-and-months joiner is gone.
  assert.doesNotMatch(TRANSLATIONS, /rcvAgeYearsMonths/)
})

test('every age on the receivables screens goes through ageWords; sorting keeps the days', () => {
  for (const [file, pattern] of [
    [['src', 'components', 'receivables', 'ReceivableFigureCards.tsx'], /ageWords\(board\.oldest_late_age, t\)/],
    [['src', 'components', 'receivables', 'overviewParts.tsx'], /ageWords\(client\.oldest_open_age, t\)/],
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
  // Of every client, or of one company on its page (2026-12-24).
  assert.match(tab, /fetchReceivablePaidDays\(previousMonthStart\(today\), signal, companyId\)/)
  assert.match(reader, /if \(companyId\) request = request\.eq\('company_id', companyId\)/)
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

test('the company level: one card per company, the company page with its projects (owner 2026-12-24)', () => {
  // «شفت الكروت الي مسويها انا ابغاها على مستوى الشركات».
  const data = read('src', 'lib', 'receivablesData.ts')
  assert.doesNotMatch(data, /fetchReceivableOldestAccounts/)
  const oldest = data.slice(data.indexOf('export async function fetchReceivableOldestClients'))
  assert.match(oldest.slice(0, oldest.indexOf('\n}\n')), /\.from\('receivable_client_list'\)[\s\S]*\.gt\('open_items', 0\)[\s\S]*\.order\('oldest_open_age', \{ ascending: false, nullsFirst: false \}\)[\s\S]*\.limit\(limit\)/)
  const one = data.slice(data.indexOf('export async function fetchReceivableClient('))
  assert.match(one.slice(0, one.indexOf('\n}\n')), /\.from\('receivable_client_list'\)[\s\S]*\.eq\('company_id', companyId\)[\s\S]*maybeSingle\(\)/)

  const overview = read('src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx')
  assert.match(overview, /fetchReceivableOldestClients\(OLDEST_ACCOUNTS, signal\)/)
  assert.match(overview, /<ReceivableCompanyCard\s+key=\{client\.company_id\}/)
  const parts = read('src', 'components', 'receivables', 'overviewParts.tsx')
  assert.doesNotMatch(parts, /ReceivableAccountCard/)
  const card = parts.slice(parts.indexOf('export function ReceivableCompanyCard('))
  // The card opens the company page, not a project.
  assert.match(card, /const href = receivableAccountPath\(client\.company_id\)/)
  assert.match(card, /ageWords\(client\.oldest_open_age, t\)/)
  // «تسديد» of a card starts the payment on that company; since 0302 the
  // dialog lists all his lines' open items (no line to pick).
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  assert.match(screen, /startClient=\{\s*payFor\s*\? \{ value: payFor\.company_id, label: clientName\(lang, payFor\) \}/)
  const dialog = read('src', 'components', 'receivables', 'ReceivablePaymentDialog.tsx')
  assert.match(dialog, /else if \(startClient\) void loadItems\(startClient\.value, null, null\)/)

  // The company page: the company card over the chosen project; the URL's
  // project, else the largest remaining; a write reads the company again.
  const page = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  assert.doesNotMatch(page, /ReceivableTopProject|router\.replace/)
  // Since 2026-12-24 the read lives beside the press that may start it.
  assert.match(page, /\(signal: AbortSignal\) => loadReceivableCompany\(companyId, signal\)/)
  const opening = read('src', 'components', 'receivables', 'openingAccount.tsx')
  assert.match(opening, /fetchReceivableClient\(companyId, signal\),\s*fetchReceivableProjects\(\[companyId\], signal\)/)
  assert.match(page, /const chosen = project === undefined \? lines\[0\]\.project_id : project/)
  assert.match(page, /<CompanyCard\s+client=\{client\}\s+lines=\{lines\}\s+chosen=\{chosen\}\s+version=\{version\}\s+court=\{courtMark\}\s+onCourt=\{[\s\S]*?\}\s+onStatement=\{\(\) => setStatementOpen\(true\)\}\s+onConfirm=\{\(\) => setConfirmOpen\(true\)\}\s+\/>\s*<ReceivableAccount\s+key=\{chosen \?\? 'none'\}/)
  assert.match(page, /onChanged=\{\(\) => setVersion\(\(current\) => current \+ 1\)\}/)
  assert.match(page, /load\.reload\(\)\s*onChanged\(\)/)
  // Each project is a real link, the open one marked.
  const company = page.slice(page.indexOf('export function CompanyCard('))
  assert.match(company, /<AppLink\s+href=\{receivableAccountPath\(line\.company_id, line\.project_id\)\}\s+keepScroll\s+aria-current=\{current \? 'page' : undefined\}/)
  // One h1 (the company); the project's card is an h2.
  assert.equal((page.match(/<h1\b/g) ?? []).length, 1)
  // Everything of the project page stays: the person, the balance, the
  // payments, the statement.
  for (const part of ['<ReceivableAccountsPerson', '<ReceivableBalanceDialog', '<ReceivablePaymentDialog', '<ReceivableStatementDialog', '<ReceivableVoidDialog'])
    assert.ok(page.includes(part), part)
})
