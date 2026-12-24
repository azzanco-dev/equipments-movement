const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// «مديونيات العملاء», owner 2026-12-24 after he looked at the build:
// (a) «بدال عليه متاخر خليه نشط غير نشط … نشط ازرق غير نشط رمادي, واسم
//     الشركة خلي له عرض معين اذا زاد ينزل الباقي»;
// (b) «في صفحة الشركة اجمالي الفواتير المتبقية, المسدد هذا الشهر, عدد
//     المشاريع, المتاخر»;
// (c) «الحين فيه مشكلة في الصفحة كلها حدود, بدون خلفيات».

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const AR = TRANSLATIONS.slice(0, TRANSLATIONS.indexOf('\n  en: {'))
const EN = TRANSLATIONS.slice(TRANSLATIONS.indexOf('\n  en: {'))
const ar = (key) => {
  const match = AR.match(new RegExp(`\\n    ${key}: '([^']*)',`))
  assert.ok(match, key)
  return match[1]
}
const from = (source, start) => {
  const at = source.indexOf(start)
  assert.ok(at >= 0, start)
  const rest = source.slice(at)
  const end = rest.indexOf('\n}\n')
  return end > 0 ? rest.slice(0, end) : rest
}

const DATA = read('src', 'lib', 'receivablesData.ts')
const STATUS = read('src', 'components', 'receivables', 'companyStatus.tsx')
const PARTS = read('src', 'components', 'receivables', 'overviewParts.tsx')
const OVERVIEW = read('src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx')
const CLIENTS = read('src', 'components', 'receivables', 'ReceivablesClientsTab.tsx')
const FIGURES = read('src', 'components', 'receivables', 'ReceivableFigureCards.tsx')
const PAGE = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')

test('(a) the status: 0289 column for the ids on screen, no badge on a failed read', () => {
  const reader = from(DATA, 'export async function fetchCompanyStatuses(')
  assert.match(reader, /\.from\('companies'\)\s+\.select\(`id, \$\{COMPANY_STATUS_COLUMN\}`\)\s+\.in\('id', ids\)/)
  assert.match(reader, /if \(error\) throw error/)
  // The hook swallows the failure: an empty map, never an error state.
  assert.match(STATUS, /\(\) => \{\s+if \(!controller\.signal\.aborted\) setStatuses\(new Map\(\)\)/)
  assert.doesNotMatch(STATUS, /ErrorState|Notice/)
  // Blue for «نشط», grey for «غير نشط», nothing while unknown; the clients
  // list's own words.
  assert.match(STATUS, /tone=\{active \? 'info' : 'neutral'\}/)
  assert.match(STATUS, /if \(active === undefined\) return null/)
  assert.match(STATUS, /companyStatusLabelKey\(active\)/)
  assert.equal(ar('companyStatusActive'), 'نشط')
  assert.equal(ar('companyStatusInactive'), 'غير نشط')
})

test('(a) the badge replaces «عليه متاخر» on the company card; the name wraps in its own box', () => {
  const card = from(PARTS, 'export function ReceivableCompanyCard(')
  assert.doesNotMatch(card, /rcvHasOverdue|rcvWithinLimit/)
  assert.match(card, /<CompanyStatusBadge active=\{active\} \/>/)
  assert.match(card, /className="min-w-0 flex-1 text-\[13px\] font-bold leading-snug \[overflow-wrap:anywhere\] hover:underline"/)
  const head = card.slice(card.indexOf('<FinancierTile'), card.indexOf('<CompanyStatusBadge'))
  assert.doesNotMatch(head, /truncate|title=\{name\}/)
  // The late amount stays lower in the card.
  assert.match(card, /t\('rcvLateAmount'\)/)
  assert.match(OVERVIEW, /useCompanyStatuses\(\s*\(oldest\.data \?\? \[\]\)\.map\(\(client\) => client\.company_id\),\s*version,\s*\)/)
  assert.match(OVERVIEW, /active=\{statuses\.get\(client\.company_id\)\}/)
  assert.doesNotMatch(TRANSLATIONS, /rcvWithinLimit/)
})

test('(a) the status in the «العملاء» table and the company page header', () => {
  assert.match(CLIENTS, /useCompanyStatuses\(\s*clients\.map\(\(client\) => client\.company_id\),\s*version,\s*\)/)
  assert.match(CLIENTS, /<CompanyStatusBadge active=\{statuses\.get\(client\.company_id\)\} \/>/)
  const company = from(PAGE, 'export function CompanyCard(')
  assert.match(company, /useCompanyStatuses\(\[client\.company_id\], version\)/)
  assert.match(company, /<h1 className="min-w-0 text-xl font-bold \[overflow-wrap:anywhere\]">[\s\S]*<CompanyStatusBadge active=\{statuses\.get\(client\.company_id\)\} \/>/)
  const header = company.slice(0, company.indexOf('<ReceivableCompanyFigureCards'))
  assert.doesNotMatch(header, /rcvHasOverdue/)
})

test('(b) the company strip: his four cards in his order, the month card of that company', () => {
  const strip = from(FIGURES, 'export function ReceivableCompanyFigureCards(')
  const order = ['rcvRemainingInvoicesTotal', '<PaidThisMonthCard', 'rcvProjectsCount', 'rcvOverdue']
  const at = order.map((part) => strip.indexOf(part))
  assert.ok(at.every((index) => index > 0), String(at))
  assert.deepEqual([...at].sort((a, b) => a - b), at)
  assert.match(strip, /companyId=\{client\.company_id\}/)
  assert.match(FIGURES, /fetchReceivablePaidDays\(previousMonthStart\(today\), signal, companyId\)/)
  // The overview keeps its three cards through the same month card.
  const board = from(FIGURES, 'export function ReceivableFigureCards(')
  assert.match(board, /<PaidThisMonthCard paid=\{board\.paid\} version=\{version\} \/>/)
  assert.equal((board.match(/<FigureCard\b/g) ?? []).length, 2)
  assert.equal(ar('rcvProjectsCount'), 'عدد المشاريع')
  assert.equal(ar('rcvLateProjects'), 'منها {count} عليها متاخر')
  assert.match(EN, /\n    rcvProjectsCount: 'Projects',/)
  assert.match(PAGE, /<ReceivableCompanyFigureCards\s+client=\{client\}\s+projects=\{lines\.length\}\s+lateProjects=\{lateProjects\}\s+version=\{version\}/)
})

test('(c) the company page: no outlined boxes, tinted figures, soft panels, white invoice cards', () => {
  assert.doesNotMatch(PAGE, /<Card\b/)
  assert.match(PAGE, /const PANEL = 'rounded-xl bg-surface p-4'/)
  assert.equal((PAGE.match(/className=\{cn\(PANEL, /g) ?? []).length, 4)
  // Every figure card of the project is tinted.
  const stats = PAGE.match(/<StatCard\b[\s\S]*?\/>/g) ?? []
  assert.equal(stats.length, 4)
  for (const card of stats) assert.match(card, /\btinted=/)
  const item = from(PAGE, 'function ItemCard(')
  assert.match(item, /<div className="space-y-3 rounded-xl bg-bg p-4">/)
  assert.doesNotMatch(item, /rounded-xl border p-4/)
  // The projects of the company on soft tiles, the open one on the info tint.
  const company = from(PAGE, 'export function CompanyCard(')
  assert.match(company, /'bg-info-soft'\s+: 'bg-surface hover:bg-surface-hover'/)
  assert.doesNotMatch(company, /rounded-lg border px-3/)
})

test('the new copy: no hamza, both languages', () => {
  for (const key of ['rcvProjectsCount', 'rcvLateProjects']) {
    assert.doesNotMatch(ar(key), /[أإآ]/, key)
    assert.match(EN, new RegExp(`\\n    ${key}: '[^']*',`), key)
  }
})
