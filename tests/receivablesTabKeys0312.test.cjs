const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Migration 0312: one permission per tab of «مديونيات العملاء» (owner
// 2026-12-31). The migration and the screens are read as source; the rule
// that decides the tabs runs.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261231100000_0312_receivables_tab_permissions.sql'
const RAW = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
const CODE = RAW.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')

function load(name) {
  const output = ts.transpileModule(read('src', 'lib', `${name}.ts`), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(output, { exports, URLSearchParams })
  return exports
}
const lib = load('receivables')
const plain = (value) => JSON.parse(JSON.stringify(value))
const canWith = (...keys) => (key) => keys.includes(key)

// In the order of the tabs: the tab, its key, the translation of its name.
const TABS = [
  ['board', 'receivables.tab.overview', 'rcvTabBoard', 'database'],
  ['clients', 'receivables.tab.clients', 'rcvTabClients', 'interface'],
  ['invoices', 'receivables.tab.invoices', 'rcvTabInvoices', 'interface'],
  ['payments', 'receivables.tab.payments', 'rcvTabPayments', 'interface'],
]
const KEYS = TABS.map(([, key]) => key)

/** The Arabic and the English text of a translation key. */
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
function texts(key) {
  return [
    ...TRANSLATIONS.matchAll(new RegExp(`\\n    ${key}:\\s*'([^']*)'`, 'g')),
  ].map((m) => m[1])
}

/** The catalogue rows of the migration. */
const ROWS = [
  ...FLAT.matchAll(
    /\( '([a-z_.]+)', '(\w+)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', false, NULL, ARRAY\['([a-z_.]+)'\], false, '(\w+)', (\d+) \)/g,
  ),
].map(([, key, group, ar, en, descAr, descEn, requires, enforced, sort]) => ({
  key, group, ar, en, descAr, descEn, requires, enforced, sort: Number(sort),
}))

test('0312 sorts after 0311 and ends with the schema reload', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261229160000_0311_workshop_link_outbox.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /RAISE EXCEPTION '0312: apply 0276 first'/)
  assert.match(CODE, /RAISE EXCEPTION '0312: apply 0279 first'/)
})

test('0312 adds one key per tab, in tab order right after «عرض», each needing it', () => {
  assert.deepEqual(ROWS.map((row) => row.key), KEYS)
  for (const [index, row] of ROWS.entries()) {
    assert.equal(row.group, 'receivables', row.key)
    assert.equal(row.requires, 'receivables.view', row.key)
    assert.equal(row.enforced, TABS[index][3], row.key)
    // Between 0276's view (1300) and payments (1310), ascending.
    assert.ok(row.sort > (ROWS[index - 1]?.sort ?? 1300) && row.sort < 1310, row.key)
  }
})

test('0312 labels: the name of the tab itself, in both languages, plain alif', () => {
  for (const [index, [, , label]] of TABS.entries()) {
    const [ar, en] = texts(label)
    assert.ok(ar && en, label)
    assert.ok(ROWS[index].ar.includes(`«${ar}»`), ROWS[index].ar)
    assert.ok(ROWS[index].en.includes(en), ROWS[index].en)
    assert.ok(ROWS[index].descAr.includes(`«${ar}»`))
    assert.ok(ROWS[index].descEn.length > 0)
    assert.doesNotMatch(ROWS[index].ar + ROWS[index].descAr, /[أإآ]/)
  }
  for (const key of ['rcvNoTabs', 'rcvNoTabsHint']) {
    const found = texts(key)
    assert.equal(found.length, 2, key)
    assert.doesNotMatch(found[0], /[أإآ]/, key)
  }
})

test('0312 grants the four keys to admin and to every holder of receivables.view', () => {
  for (const key of KEYS) assert.ok(FLAT.includes(`('admin', '${key}', NULL)`), key)
  const copy = FLAT.slice(FLAT.indexOf('SELECT rp.role_key, k.key, NULL'))
  const values = copy.slice(0, copy.indexOf('AS k(key)'))
  assert.deepEqual([...values.matchAll(/\('([a-z_.]+)'\)/g)].map((m) => m[1]), KEYS)
  assert.match(copy, /AS k\(key\) WHERE rp\.permission_key = 'receivables\.view' ON CONFLICT \(role_key, permission_key\) DO NOTHING;/)
  // Grants only: nothing is taken away, no audit row written by hand (the
  // 0126 trigger on role_permissions writes role_changes).
  assert.doesNotMatch(CODE, /\b(DELETE|UPDATE|DROP|ALTER|CREATE POLICY|CREATE VIEW)\b/)
  assert.doesNotMatch(CODE, /role_changes/)
  assert.match(CODE, /a role that sees the receivables lost a tab/)
})

test('0312: the overview reader needs both keys; its body is 0279 with nothing else changed', () => {
  const body = (sql) => {
    const at = sql.indexOf('FUNCTION public.receivable_month_columns()\nRETURNS')
    return sql.slice(at, sql.indexOf('\n$$;', at))
  }
  const before = body(read('supabase', 'migrations', '20261223130000_0279_receivables_month_columns.sql'))
  const after = body(RAW)
  const gate = `  -- 0312: the tab's own key beside the section's; without both, no row.
  WHERE (SELECT public.has_permission('receivables.view'))
    AND (SELECT public.has_permission('receivables.tab.overview'))
`
  assert.ok(after.includes(gate))
  assert.equal(after.replace(gate, ''), before)
  assert.match(after, /SECURITY INVOKER\nSET search_path = public, pg_temp/)
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.receivable_month_columns() FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.receivable_month_columns() TO authenticated;'))
  // The shared readers and the writers are not re-created.
  assert.equal(CODE.match(/CREATE (OR REPLACE )?FUNCTION/g).length, 1)
})

test('the reader of «نظرة عامة» is read by that tab alone', () => {
  const users = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/\.tsx?$/.test(entry.name) && /fetchReceivableMonthColumns|receivable_month_columns'/.test(fs.readFileSync(file, 'utf8')))
        users.push(entry.name)
    }
  }
  walk(path.join(ROOT, 'src'))
  walk(path.join(ROOT, 'app'))
  assert.deepEqual(users.sort(), ['ReceivablesOverviewTab.tsx', 'receivablesData.ts'])
})

test('the tabs a user sees: the section key AND the tab key, in order, fail closed', () => {
  assert.deepEqual(plain(lib.RECEIVABLES_TAB_KEYS), Object.fromEntries(TABS.map(([tab, key]) => [tab, key])))
  const allowed = (...keys) => plain(lib.allowedReceivablesTabs(canWith(...keys)))
  assert.deepEqual(allowed('receivables.view', ...KEYS), ['board', 'clients', 'invoices', 'payments'])
  assert.deepEqual(allowed('receivables.view', 'receivables.tab.payments', 'receivables.tab.clients'), ['clients', 'payments'])
  // A tab key without the section's opens nothing; the write keys open no tab.
  assert.deepEqual(allowed(...KEYS), [])
  assert.deepEqual(allowed('receivables.view', 'receivables.manage', 'receivables.payments'), [])
  // Loading or failed: `can` answers false to everything.
  assert.deepEqual(plain(lib.allowedReceivablesTabs(() => false)), [])
})

test('the open tab: the URL when held, else the first held, else none', () => {
  const held = ['clients', 'payments']
  assert.equal(lib.openReceivablesTab('payments', held), 'payments')
  assert.equal(lib.openReceivablesTab(null, held), 'clients')
  assert.equal(lib.openReceivablesTab('invoices', held), 'clients')
  assert.equal(lib.openReceivablesTab('board', held), 'clients')
  assert.equal(lib.openReceivablesTab('x', held), 'clients')
  assert.equal(lib.openReceivablesTab('clients', []), null)
})

test('the screen: each tab behind its key, an empty state with none, no dead link', () => {
  const screen = read('src', 'screens', 'receivables', 'ReceivablesScreen.tsx')
  assert.match(screen, /const tabs = allowedReceivablesTabs\(can\)\n\s+const tab = openReceivablesTab\(url\.get\(RECEIVABLES_URL_KEYS\.tab\), tabs\)/)
  for (const [tab] of TABS)
    assert.match(screen, new RegExp(`\\{tabs\\.includes\\('${tab}'\\) && \\(\\s*<TabsTrigger value="${tab}">`), tab)
  assert.match(screen, /tab === null \? \(\s*<EmptyState[\s\S]*?t\('rcvNoTabs'\)[\s\S]*?t\('rcvNoTabsHint'\)[\s\S]*?\) : \(\s*<Tabs\s+value=\{tab\}/)
  // The board is read only for the tabs that show it.
  assert.match(screen, /const needsBoard = tabs\.includes\('board'\) \|\| tabs\.includes\('clients'\)/)
  assert.match(screen, /needsBoard \? fetchReceivablesBoard\(signal\) : null/)

  const overview = read('src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx')
  assert.match(overview, /tabs\.includes\('clients'\) && \(\s*<Button[\s\S]*?receivableOldestClientsHref\(\)/)
  assert.match(overview, /opensInvoices=\{tabs\.includes\('invoices'\)\}/)
  const parts = read('src', 'components', 'receivables', 'overviewParts.tsx')
  assert.match(parts, /\{opensInvoices && column\.month !== null && column\.total > 0 \? \(\s*<AppLink/)
})

test('the section keeps its gate and a site that hides it drops the tab keys too', () => {
  const nav = read('src', 'lib', 'navPermissions.ts')
  assert.match(nav, /key: 'receivables',\n\s+requires: \[\{ key: 'receivables\.view' \}\]/)
  assert.match(nav, /'receivables\/:id': \[\{ key: 'receivables\.view' \}\]/)
  assert.doesNotMatch(nav, /receivables\.tab\./)
  const sections = load('siteSections')
  for (const key of KEYS) assert.ok(sections.SITE_SECTIONS.receivables.includes(key), key)
})
