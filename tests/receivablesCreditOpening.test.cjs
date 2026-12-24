const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// «مديونيات العملاء», owner 2026-12-24:
// (1) «خلي زر اشعار دائن يكون في مكان اضافي ايضا, مثل النظرة العامة»;
// (2) «لما اضغط على الشركة يصير تحميل بس ماعرف انه يحمل».

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const from = (source, start) => {
  const at = source.indexOf(start)
  assert.ok(at >= 0, start)
  const rest = source.slice(at)
  const end = rest.indexOf('\n}\n')
  return end > 0 ? rest.slice(0, end) : rest
}

const DIALOG = read('src', 'components', 'receivables', 'ReceivableCreditNoteDialog.tsx')
const MAIN = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
const PAGE = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
const OPENING = read('src', 'components', 'receivables', 'openingAccount.tsx')
const CACHE = read('src', 'components', 'receivables', 'useCachedLoad.ts')
const PARTS = read('src', 'components', 'receivables', 'overviewParts.tsx')
const CLIENTS = read('src', 'components', 'receivables', 'ReceivablesClientsTab.tsx')

test('(1) «اشعار دائن» on the main page: the client, his line, then the invoice', () => {
  // The header button beside «تسجيل سداد», same key, the dialog without items.
  const header = MAIN.slice(MAIN.indexOf('<PageHeader'), MAIN.indexOf('<Tabs'))
  assert.ok(header.indexOf("t('rcvRecordPayment')") < header.indexOf("t('rcvCreditNote')"))
  assert.match(header, /\{canPay && \([\s\S]*?onClick=\{\(\) => setDialog\('credit'\)\}\s+>\s+\{t\('rcvCreditNote'\)\}/)
  assert.match(MAIN, /\{canPay && \(\s+<ReceivableCreditNoteDialog\s+open=\{dialog === 'credit'\}\s+onOpenChange=\{\(open\) => setDialog\(open \? 'credit' : null\)\}\s+preselect=\{null\}\s+onSaved=\{saved\}\s+\/>/)
  // Without items the dialog picks as «تسجيل سداد» does there.
  assert.match(DIALOG, /const picking = items === undefined/)
  assert.match(DIALOG, /<ReceivableClientSelect[\s\S]*?if \(next\) void loadAccounts\(next\.value\)/)
  assert.match(DIALOG, /\(await fetchReceivableProjects\(\[companyId\]\)\)\.filter\(\s+\(row\) => row\.open_items > 0,\s+\)/)
  assert.match(DIALOG, /if \(rows\.length === 1\) \{\s+setAccount\(rows\[0\]\.project_id \?\? NO_PROJECT_LINE\)\s+void loadItems\(companyId, rows\[0\]\.project_id\)/)
  assert.match(DIALOG, /const rows = await fetchReceivableOpenItems\(companyId, projectId\)/)
  // A stale answer is dropped; a failed read says so; no client is refused.
  assert.match(DIALOG, /if \(mine !== ticket\.current\) return/)
  assert.match(DIALOG, /\{picking && loadError && \(\s+<Notice tone="danger" size="compact">\s+\{t\('rcvErrItemsLoad'\)\}/)
  assert.match(DIALOG, /const noClient = picking && !pickedClient[\s\S]*?focusFieldControl\('rcv-credit-client'\)/)
  assert.match(DIALOG, /error=\{clientError \? t\('rcvErrClientRequired'\) : undefined\}/)
  // The same offer and refusals as from a card: open invoices, never a
  // balance's part, the same writer.
  assert.match(DIALOG, /\(items \?\? loadedItems \?\? \[\]\)\.filter\(\s+\(item\) => item\.is_open && item\.kind !== 'balance',\s+\)/)
  assert.equal((DIALOG.match(/recordReceivableCreditNote\(/g) ?? []).length, 1)
})

test('(1) «اشعار دائن» in the project box too; the card button stays', () => {
  const view = from(PAGE, 'export function ReceivableAccountView(')
  assert.match(view, /const creditableCount = openItems\.filter\(\(item\) => item\.kind !== 'balance'\)\.length/)
  assert.match(view, /\{canCredit && \([\s\S]*?disabled=\{creditableCount === 0\}\s+onClick=\{\(\) => onAction\(\{ kind: 'credit', itemId: null \}\)\}/)
  assert.ok(view.indexOf("kind: 'credit', itemId: null") < view.indexOf("t('rcvRecordPayment')"))
  assert.match(from(PAGE, 'function ItemCard('), /onClick=\{\(\) => onAction\(\{ kind: 'credit', itemId: item\.id \}\)\}/)
  assert.match(PAGE, /\| \{ kind: 'credit'; itemId: string \| null \}/)
})

test('(2) a press on a company lands on its page at once', () => {
  // Owner «بس هو ليه مايروح مباشرة ثم يحمل هناك؟»: no server round trip, the
  // page's own skeleton shows there; opt-in for these links only.
  const link = from(OPENING, 'export const ReceivableAccountLink')
  assert.match(link, /<AppLink\b/)
  assert.match(link, /onNavigate=\{\(\) => openReceivableAccount\(companyId, href\)\}/)
  assert.match(OPENING, /extends Omit<AppLinkProps, 'onNavigate' \| 'keepScroll'>/)
  const open = from(OPENING, 'export function openReceivableAccount(')
  assert.match(open, /import\('@\/screens\/receivables\/ReceivableAccountScreen'\)/)
  assert.match(open, /startCachedLoad\(receivableCompanyKey\(companyId\), \(\) =>\s+loadReceivableCompany\(companyId\),?\s+\)/)
  assert.match(open, /window\.history\.pushState\(null, '', href\)\s*$/)
  assert.doesNotMatch(open, /router\.push/)
  // The shared link and the rest of the site keep router.push.
  const appLink = read('src', 'components', 'ui', 'AppLink.tsx')
  assert.doesNotMatch(appLink, /pushState/)
  // The page takes the early read once (at most 30 s old), else reads.
  assert.match(CACHE, /const EARLY_MS = 30_000/)
  assert.match(CACHE, /const run = early\s+\? early\.catch\(\(\) => loader\(controller\.signal\)\)\s+: loader\(controller\.signal\)/)
  // No pressed mark on the card any more: the page itself loads.
  assert.doesNotMatch(OPENING, /aria-busy|animate-nav-progress/)
  assert.doesNotMatch(MAIN, /OpeningAccountBar|useFinishOpeningAccount/)
  assert.doesNotMatch(PAGE, /useFinishOpeningAccount/)
  // The company page skeletons its first load.
  assert.match(PAGE, /PageSkeleton/)
})

test('(2) the places: the overview card, its project lines, the clients table', () => {
  const card = from(PARTS, 'export function ReceivableCompanyCard(')
  assert.equal((card.match(/<ReceivableAccountLink\b/g) ?? []).length, 2)
  assert.doesNotMatch(card, /<AppLink\b/)
  assert.doesNotMatch(card, /bg-info-soft|<Spinner/)
  assert.match(PARTS, /<ReceivableAccountLink\s+href=\{receivableAccountPath\(\s+line\.company_id,\s+line\.project_id,\s+\)\}\s+companyId=\{line\.company_id\}/)
  // The clients table: the arrow link, and a project row's own click.
  assert.match(CLIENTS, /<ReceivableAccountLink\s+href=\{href\}/)
  assert.match(CLIENTS, /openReceivableAccount\(row\.project\.company_id, href\)/)
  assert.doesNotMatch(CLIENTS, /router\.push/)
  // The company page's own project links keep router.push with keepScroll.
  assert.match(PAGE, /keepScroll/)
})
