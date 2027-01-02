const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// The company page of «مديونيات العملاء», owner 2026-12-24:
// (1) «ليش التحميل في صفحة الشركة بهذا الطريقة؟ مفروض الي فوق تبقى بس الي
//     تحت يتغير بانيميشن وskeleton»;
// (2) «لالا, عادي تكون حدود, بس المربعات كلها بحدود وخلفية وحدة, اقلها غير
//     الخلفية, طريقة توزيعهم خليها ابسط»;
// (3) «كشف الحساب خليه متاح للشركة والمشروع» (0293, written, not applied).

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

const PAGE = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
const CACHE = read('src', 'components', 'receivables', 'useCachedLoad.ts')
const STATUS = read('src', 'components', 'receivables', 'companyStatus.tsx')
const FIGURES = read('src', 'components', 'receivables', 'ReceivableFigureCards.tsx')
const DIALOG = read('src', 'components', 'receivables', 'ReceivableStatementDialog.tsx')
const SHEET = read('src', 'components', 'receivables', 'ReceivableStatementSheet.tsx')
const DATA = read('src', 'lib', 'receivablesData.ts')
const TYPES = read('src', 'lib', 'receivables.ts')
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261224140000_0293_receivable_company_statement.sql',
)

test('(1) the kept answer: shown at once for its key, read again, a failure keeps the screen', () => {
  // The module keeps at most 30 answers, each at most five minutes old.
  assert.match(CACHE, /const KEEP_MS = 5 \* 60_000/)
  assert.match(CACHE, /const KEEP_COUNT = 30/)
  assert.match(CACHE, /if \(Date\.now\(\) - entry\.at > KEEP_MS\)/)
  // The first render takes the kept answer; the read always runs again.
  assert.match(CACHE, /useState<[\s\S]*?>\(\(\) => \(\{ key, status: 'loading', data: keptData<T>\(key\) \}\)\)/)
  assert.match(CACHE, /keep\(key, data\)\s+setState\(\{ key, status: 'ready', data \}\)/)
  // A failed read keeps what is on screen (only nothing kept shows an error).
  assert.match(CACHE, /status: 'failed',\s+data: current\.key === key \? current\.data : null/)
  assert.match(CACHE, /\}, \[key, loader, version, retry\]\)/)
})

test('(1) the top part keeps its answers through a press on another project', () => {
  // The app remounts on every path change: the company read, its status
  // badge and its month card are kept by the module.
  const company = from(PAGE, 'function ReceivableCompany(')
  assert.match(company, /useCachedLoad\(receivableCompanyKey\(companyId\), loader, version\)/)
  assert.match(read('src', 'components', 'receivables', 'openingAccount.tsx'), /export const receivableCompanyKey = \(companyId: string\) =>\s+`receivable-company:\$\{companyId\}`/)
  assert.doesNotMatch(PAGE, /\buseLoad\(/)
  assert.match(STATUS, /`company-status:\$\{key\}`/)
  assert.match(FIGURES, /useCachedLoad\(\s+`paid-days:\$\{companyId \?\? 'all'\}:\$\{today\}`/)
  assert.doesNotMatch(FIGURES, /\buseLoad\(/)
  // The first load of the page skeletons everything; the project part alone
  // otherwise, and it fades in (still under reduced motion).
  assert.match(company, /if \(!load\.data\) return <PageSkeleton \/>/)
  assert.match(from(PAGE, 'function PageSkeleton('), /<ProjectSkeletonBody \/>/)
  const account = from(PAGE, 'function ReceivableAccount(')
  assert.match(account, /`receivable-account:\$\{companyId\}:\$\{projectId \?\? 'none'\}`/)
  assert.match(account, /if \(!data\) return <ProjectSkeleton \/>/)
  assert.doesNotMatch(from(PAGE, 'function ProjectSkeleton('), /h-44|ProjectSkeletonBody \/>[\s\S]*h-7 w-64/)
  const view = from(PAGE, 'export function ReceivableAccountView(')
  assert.match(view, /<div className="space-y-4 motion-safe:animate-\[fade-in-opacity_240ms_ease-out\]">/)
  // The keyframes come from the theme (tailwind.config.js), not a new rule.
  assert.match(read('tailwind.config.js'), /'fade-in-opacity': \{ from: \{ opacity: '0' \}, to: \{ opacity: '1' \} \}/)
})

test('(2) borders again, each kind of box with its own fill, fewer boxes', () => {
  const view = from(PAGE, 'export function ReceivableAccountView(')
  // The project: ONE grey box with its title, actions and four figures (no
  // StatCard boxes inside it).
  assert.doesNotMatch(PAGE, /<StatCard\b|StatCard,/)
  assert.match(view, /<section className="space-y-4 rounded-xl border bg-surface p-4">/)
  assert.equal((view.match(/<ProjectFigure\b/g) ?? []).length, 4)
  assert.match(view, /<dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 lg:grid-cols-4">/)
  // ONE grey side box: the facts and the ages together, the log under it.
  assert.match(view, /<aside className="space-y-4 rounded-xl border bg-surface p-4">\s+<section className="space-y-2">\s+<h2 className="text-sm font-semibold">\{t\('rcvAccountFacts'\)\}<\/h2>/)
  assert.match(view, /<section className="space-y-3 border-t pt-4">\s+<h2 className="text-sm font-semibold">\{t\('rcvAccountAges'\)\}<\/h2>/)
  // The log: under the side box from xl, after the invoices below it.
  assert.match(view, /className="hidden space-y-3 rounded-xl border bg-surface p-4 xl:block"/)
  assert.match(view, /className="space-y-3 rounded-xl border bg-surface p-4 xl:hidden"/)
  assert.ok(
    view.indexOf("{t('rcvTabInvoices')}") < view.lastIndexOf("{t('rcvAccountLog')}"),
  )
  // The invoices straight on the page (no box around them), each card white
  // with a border.
  assert.match(view, /<section className="space-y-3 xl:col-span-2">\s+<div className="flex flex-wrap items-center justify-between gap-3">/)
  assert.match(from(PAGE, 'function ItemCard('), /<div className="space-y-3 rounded-xl border bg-bg p-4">/)
  assert.doesNotMatch(PAGE, /\bPANEL\b/)
  // The projects of the company: white tiles with a border, the open one on
  // the info tint with an info border.
  const company = from(PAGE, 'export function CompanyCard(')
  assert.match(company, /'flex items-center justify-between gap-3 rounded-lg border px-3 py-2 transition-colors',\s+current\s+\? 'border-info bg-info-soft'\s+: 'bg-bg hover:bg-surface-hover'/)
  // Light colours only: tokens, no opacity modifiers, no palette classes.
  assert.doesNotMatch(PAGE, /\b(?:bg|text|border)-(?:gray|slate|zinc|red|green|amber|blue|emerald)-\d/)
  assert.doesNotMatch(PAGE, /\b(?:bg|text|border)-(?:fg|muted|surface|danger|warning|success|info|primary)(?:-soft)?\/\d/)
})

test('(3) the statement of a whole company: 0293, a sibling of receivable_statement', () => {
  assert.match(MIGRATION, /^-- 0293: «كشف حساب» of a whole company/)
  assert.match(MIGRATION, /CREATE FUNCTION public\.receivable_company_statement\(\s+p_company_id uuid,\s+p_from date DEFAULT NULL,\s+p_to date DEFAULT NULL\s+\)/)
  assert.doesNotMatch(MIGRATION, /DROP FUNCTION|CREATE OR REPLACE FUNCTION public\.receivable_statement|INSERT|UPDATE|DELETE/)
  // No project filter: every line of the company, each row with its project.
  assert.doesNotMatch(MIGRATION, /p_project_id/)
  assert.match(MIGRATION, /credit_note_number text,\s+project_id uuid\s+\)/)
  assert.equal((MIGRATION.match(/^\s+r\.project_id$/gm) ?? []).length, 3)
  // The same order and running balance as its sibling.
  assert.match(MIGRATION, /WINDOW w AS \(ORDER BY i\.row_date, i\.ord, i\.created_at, i\.tie\)/)
  assert.match(MIGRATION, /SECURITY INVOKER\nSET search_path = public, pg_temp/)
  assert.match(MIGRATION, /REVOKE ALL ON FUNCTION public\.receivable_company_statement\(uuid, date, date\) FROM PUBLIC, anon;/)
  assert.match(MIGRATION, /GRANT EXECUTE ON FUNCTION public\.receivable_company_statement\(uuid, date, date\) TO authenticated;/)
  assert.match(MIGRATION.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.ok(!MIGRATION.includes('\r'))
  assert.doesNotMatch(MIGRATION, /[أإآ]/)
})

test('(3) both levels on the page: the company header and the project box', () => {
  assert.match(DATA, /supabase\.rpc\('receivable_company_statement', \{\s+p_company_id: companyId,\s+p_from: from,\s+p_to: to,\s+\}\)/)
  assert.match(from(DATA, 'export async function fetchReceivableCompanyOpenAges('), /\.select\('age_days, remaining, is_open'\)\s+\.eq\('company_id', companyId\)\s+\.eq\('is_open', true\)/)
  assert.match(TYPES, /project_id\?: string \| null\n\}/)
  // The company header: «كشف حساب الشركة»; the project box: «كشف حساب المشروع».
  const company = from(PAGE, 'export function CompanyCard(')
  assert.match(company, /onClick=\{onStatement\}\s+>\s+\{t\('rcvCompanyStatement'\)\}/)
  assert.match(from(PAGE, 'function ReceivableCompany('), /<ReceivableStatementDialog\s+open=\{statementOpen\}[\s\S]*wholeCompany=\{\{/)
  assert.match(from(PAGE, 'export function ReceivableAccountView('), /onAction\(\{ kind: 'statement' \}\)\}\s+>\s+\{t\('rcvProjectStatement'\)\}/)
  // The dialog reads the company's ledger and its ages together.
  assert.match(DIALOG, /wholeCompany\s+\? fetchReceivableCompanyStatement\(companyId, start, end\)/)
  assert.match(DIALOG, /Promise\.all\(\[readRows\(period\.from, period\.to\), readBands\(\)\]\)/)
  assert.match(DIALOG, /if \(wholeCompany\)\s+return fetchReceivableCompanyOpenAges\(companyId\)\.then\(bandsOfItems\)/)
  assert.match(DIALOG, /t\(wholeCompany \? 'rcvCompanyStatement' : 'rcvStatementTitle'\)/)
  // The sheet: «كل المشاريع» in its facts and a project column.
  assert.match(DIALOG, /project: wholeCompany\s+\? translations\[language\]\.rcvAllProjects\s+: own\.project/)
  assert.match(SHEET, /\.\.\.\(projectOf \? \(\['rcvProject'\] as const\) : \[\]\)/)
  assert.match(SHEET, /colSpan=\{projectOf \? 5 : 4\}/)
  assert.match(
    SHEET,
    /\{opening\s*\? ''\s*: statementProject\(row, t, projectOf\)\}/,
  )
})

test('the new copy: no hamza, both languages', () => {
  assert.equal(ar('rcvCompanyStatement'), 'كشف حساب الشركة')
  assert.equal(ar('rcvProjectStatement'), 'كشف حساب المشروع')
  assert.equal(ar('rcvAllProjects'), 'كل المشاريع')
  for (const key of ['rcvCompanyStatement', 'rcvProjectStatement', 'rcvAllProjects']) {
    assert.doesNotMatch(ar(key), /[أإآ]/, key)
    assert.match(EN, new RegExp(`\\n    ${key}: '[^']*',`), key)
  }
})
