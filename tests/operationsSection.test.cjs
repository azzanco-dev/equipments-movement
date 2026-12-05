// «التشغيل» › «العمليات والتشغيل» (owner 2026-12-05: «نبغى نضيف قسم جديد
// "التشغيل" وتحته العمليات والتشغيل»; his choices «صفحة وحدة», «ساعات التشغيل +
// كروت المعدات», «في الموقع مباشرة»): a fifth sidebar section between
// «البيانات» and «المالية» with ONE plain item, the page /operations with the
// tabs «كروت المعدات» (default) and «ساعات التشغيل» (an empty state for now).
// Gate sales.view, no new key; /sales/cards stays an alias of the page; no
// landing page changes.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const exists = (...parts) => fs.existsSync(path.join(ROOT, ...parts))

function loadLib(name) {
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
      URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const nav = loadLib('navPermissions')
const groups = loadLib('navGroups')
const ops = loadLib('operations')
const trail = loadLib('pageTrail')
const titles = loadLib('pageTitle')
const ready = (entries) => ({
  status: 'ready',
  permissions: entries instanceof Map ? entries : new Map(entries),
})
const HAMZA_ALIF = /[أإآ]/

// --- The six roles of the frozen legacy mapping (as tests/wave23Shell) -----------------

const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
function legacyMapping() {
  let body = null
  for (const name of fs.readdirSync(MIGRATIONS).sort()) {
    if (!name.endsWith('.sql')) continue
    const re =
      /CREATE OR REPLACE FUNCTION public\.legacy_role_permissions\(p_role text\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/g
    for (const match of read('supabase', 'migrations', name).matchAll(re))
      body = match[1]
  }
  assert.ok(body, 'legacy_role_permissions is defined')
  const mapping = new Map()
  for (const [, role, key, , scope] of body.matchAll(
    /\('(\w+)', '([\w.]+)', (NULL|'(\w+)')\)/g,
  )) {
    if (!mapping.has(role)) mapping.set(role, new Map())
    mapping.get(role).set(key, scope ?? 'all')
  }
  return mapping
}
const LEGACY = legacyMapping()
const ROLES = [
  'admin',
  'supervisor',
  'workshop',
  'assistant_workshop_manager',
  'workshop_manager',
  'monitor',
]

// --- The sidebar ---------------------------------------------------------------------------

test('the section «التشغيل» sits between «البيانات» and «المالية» with one plain item', () => {
  assert.deepEqual(
    plain(groups.NAV_GROUPS.map((group) => group.key)),
    ['home', 'data', 'operations', 'finance', 'admin'],
  )
  const group = groups.NAV_GROUPS.find((item) => item.key === 'operations')
  assert.deepEqual(plain(group), {
    key: 'operations',
    labelKey: 'navGroupOperations',
    items: ['operations'],
  })
  // No tree: the entry has no children, and it is listed (not hidden).
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'operations')
  assert.deepEqual(plain(entry), {
    key: 'operations',
    requires: [{ key: 'sales.view' }],
  })
  // Its label and icon; the icon is used by no other sidebar entry.
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /operations: \{ label: 'navOperations', icon: <Activity size=\{18\} \/> \}/,
  )
  assert.equal((app.match(/<Activity size=\{18\} \/>/g) ?? []).length, 1)
})

test('the menu of a sales.view reader: «العمليات والتشغيل» listed, «كروت المعدات» gone from «المبيعات»', () => {
  const state = ready([['sales.view', 'all']])
  assert.deepEqual(plain(nav.visibleNavItems(state)), [
    {
      key: 'sales',
      children: ['sales/orders', 'sales/prices', 'sales/quotations'],
    },
    { key: 'operations' },
  ])
  // Shown under its own heading, before «المالية».
  assert.deepEqual(
    plain(
      groups
        .groupNavItems(nav.visibleNavItems(state))
        .map((group) => [group.key, group.items.map((item) => item.key)]),
    ),
    [
      ['operations', ['operations']],
      ['finance', ['sales']],
    ],
  )
  const sales = nav.NAV_ENTRIES.find((item) => item.key === 'sales')
  assert.deepEqual(
    plain(sales.children.map((child) => [child.key, Boolean(child.hidden)])),
    [
      ['sales/orders', false],
      ['sales/prices', false],
      ['sales/quotations', false],
      // The old hours screens stay hidden, URL only.
      ['sales/timesheets', true],
      ['sales/months', true],
    ],
  )
  // Nothing without the key (no new permission, no other gate).
  const other = ready([
    ['purchasing.view', 'all'],
    ['equipment.read', 'all'],
  ])
  assert.ok(
    !nav.visibleNavItems(other).some((item) => item.key === 'operations'),
  )
  assert.ok(!nav.planShell(other).pages.has('operations'))
  assert.equal(nav.canOpenPage(other.permissions, 'operations'), false)
})

// --- Routing ---------------------------------------------------------------------------------

test('/operations is the page, /sales/cards its alias, the card page keeps its URL', () => {
  assert.equal(nav.routePageOf(['operations']), 'operations')
  assert.equal(nav.routePageOf(['sales', 'cards']), 'operations')
  assert.equal(nav.routePageOf(['sales', 'cards', 'c1']), 'sales/cards/:id')
  assert.equal(nav.routePageOf(['sales']), 'sales/orders')
  // The old hidden screens are untouched.
  assert.equal(nav.routePageOf(['sales', 'timesheets']), 'sales/timesheets')
  assert.equal(nav.routePageOf(['sales', 'months']), 'sales/months')
  assert.deepEqual(plain(nav.pageGate('operations')), [{ key: 'sales.view' }])
  assert.deepEqual(plain(nav.pageGate('sales/cards/:id')), [
    { key: 'sales.view' },
  ])
  // `sales/cards` is no page of its own any more: fail closed.
  assert.deepEqual(plain(nav.pageGate('sales/cards')), [{ key: '' }])
  const plan = nav.planShell(ready([['sales.view', 'all']]))
  assert.ok(plan.pages.has('operations'))
  assert.ok(plan.pages.has('sales/cards/:id'))
  assert.ok(!plan.pages.has('sales/cards'))
  // The sidebar marks «العمليات والتشغيل» on the page and on a card.
  assert.equal(nav.navKeyOfPage('operations'), 'operations')
  assert.equal(nav.navKeyOfPage('sales/cards/:id'), 'operations')
  assert.equal(nav.navKeyOfPage('sales/:id'), 'sales')
  // Nothing in the app builds the old list URL (a card URL has an id).
  const withoutId = /\/sales\/cards(?![/\w])/
  for (const file of [
    ['src', 'App.tsx'],
    ['src', 'components', 'Layout.tsx'],
    ['src', 'lib', 'pageTrail.ts'],
    ['src', 'lib', 'adminHomeLinks.ts'],
    ['src', 'lib', 'adminAttention.ts'],
    ['src', 'lib', 'globalSearch.ts'],
    ['src', 'screens', 'sales', 'EquipmentCardDetail.tsx'],
    ['src', 'screens', 'sales', 'CardPricesScreen.tsx'],
  ]) {
    const code = read(...file).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(code, withoutId, file.join('/'))
  }
})

// --- No landing page changes -----------------------------------------------------------------

/** `firstOpenSection` of navPermissions.ts, over a given list of entries. */
function landingOver(entries, permissions) {
  const passes = (gate) => {
    const scope = permissions.get(gate.key)
    if (!scope) return false
    if (gate.scopes && !gate.scopes.includes(scope)) return false
    return (gate.with ?? []).every(passes)
  }
  const allowed = (entry) =>
    entry.requires.length === 0 || entry.requires.some(passes)
  for (const hidden of [false, true])
    for (const entry of entries) {
      if (
        entry.key === 'dashboard' ||
        Boolean(entry.hidden) !== hidden ||
        !allowed(entry)
      )
        continue
      if (!entry.children) return entry.key
      const child =
        entry.children.find((item) => !item.hidden && allowed(item)) ??
        entry.children.find((item) => allowed(item))
      if (child) return child.key
    }
  return undefined
}

test('the entry sits right after `sales`, and no landing page changes', () => {
  const keys = nav.NAV_ENTRIES.map((item) => item.key)
  assert.equal(keys[keys.indexOf('sales') + 1], 'operations')
  assert.equal(keys[keys.indexOf('operations') + 1], 'drivers')
  const WITHOUT = nav.NAV_ENTRIES.filter((item) => item.key !== 'operations')

  // The permission sets: the six roles as they are, the six without their
  // home (so a section decides), every single key any gate names in each of
  // its scopes, and the custom sales / purchasing roles.
  const sets = []
  for (const role of ROLES) {
    const permissions = LEGACY.get(role)
    assert.ok(permissions, role)
    sets.push([role, permissions])
    sets.push([
      `${role} without a home`,
      new Map([...permissions].filter(([key]) => !key.startsWith('home.'))),
    ])
  }
  for (const entry of nav.NAV_ENTRIES)
    for (const item of [entry, ...(entry.children ?? [])])
      for (const gate of item.requires)
        for (const scope of gate.scopes ?? ['all'])
          sets.push([`${gate.key}=${scope}`, new Map([[gate.key, scope]])])
  sets.push(['sales', new Map([['sales.view', 'all'], ['sales.manage', 'all']])])
  sets.push([
    'purchasing',
    new Map([['purchasing.view', 'all'], ['sales.view', 'all']]),
  ])
  sets.push([
    'sales and drivers',
    new Map([['sales.view', 'all'], ['drivers.read', 'all']]),
  ])

  for (const [name, permissions] of sets) {
    const plan = nav.planShell(ready(permissions))
    assert.notEqual(plan.landing, 'operations', name)
    // With a home the landing is the home; without one, the first open
    // section — the same one the menu had before the new entry.
    const home = ['home.admin', 'home.foreman', 'home.workshop'].some((key) =>
      permissions.has(key),
    )
    const before = home ? 'dashboard' : landingOver(WITHOUT, permissions)
    assert.equal(plan.landing, before ?? 'dashboard', name)
  }
  // The six roles land on their home, as always.
  for (const role of ROLES)
    assert.equal(nav.planShell(ready(LEGACY.get(role))).landing, 'dashboard', role)
  // The sales reader still lands on «PO العملاء».
  assert.equal(
    nav.planShell(ready([['sales.view', 'all']])).landing,
    'sales/orders',
  )
})

// --- The page and its tabs -------------------------------------------------------------------

test('the two tabs and the `tab` URL key', () => {
  assert.equal(ops.OPERATIONS_PATH, '/operations')
  assert.deepEqual(plain(ops.OPERATIONS_TABS), ['cards', 'hours'])
  assert.equal(ops.DEFAULT_OPERATIONS_TAB, 'cards')
  assert.equal(ops.OPERATIONS_TAB_KEY, 'tab')
  const from = (query) => {
    const params = new URLSearchParams(query)
    return ops.readOperationsTab((name) => params.get(name))
  }
  assert.equal(from(''), 'cards')
  assert.equal(from('tab=hours'), 'hours')
  assert.equal(from('tab=cards'), 'cards')
  // An unknown value never breaks the page; the list's keys are not the tab.
  assert.equal(from('tab=months'), 'cards')
  assert.equal(from('q=A2&page=3&filters=x'), 'cards')
  assert.equal(ops.operationsTabParam('cards'), null)
  assert.equal(ops.operationsTabParam('hours'), 'hours')
  assert.equal(ops.operationsHref(), '/operations')
  assert.equal(ops.operationsHref('hours'), '/operations?tab=hours')
  // The cards list keeps its own unprefixed keys: none of them is `tab`.
  const list = read('src', 'components', 'data-list', 'useDataListState.ts')
  assert.match(list, /\['q', 'page', 'size', 'sort', 'dir', 'filters'\]/)
})

test('OperationsScreen: the shared header and tabs, the cards list embedded, the hours tab an empty state', () => {
  const screen = read('src', 'screens', 'operations', 'OperationsScreen.tsx')
  assert.match(
    screen,
    /<PageHeader title=\{t\('navOperations'\)\} description=\{t\('operationsDesc'\)\} \/>/,
  )
  // The default underline tabs of the shared component, in this order.
  assert.match(screen, /<TabsList aria-label=\{t\('operationsTabsLabel'\)\}>/)
  assert.ok(
    screen.indexOf('<TabsTrigger value="cards">') <
      screen.indexOf('<TabsTrigger value="hours">'),
  )
  assert.match(
    screen,
    /<TabsContent value="cards" className="mt-0">\s+<EquipmentCardsScreen onSelectCard=\{onSelectCard\} \/>/,
  )
  assert.match(
    screen,
    /<EmptyState\s+icon=\{<Clock size=\{28\} aria-hidden="true" \/>\}\s+title=\{t\('operationsTabHours'\)\}\s+description=\{t\('operationsHoursEmptyDesc'\)\}/,
  )
  // The old hidden screens are not embedded or linked.
  assert.doesNotMatch(
    screen.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''),
    /CardMonths|timesheets|sales\/months/,
  )
  // A tab switch replaces the URL (no history entry) and changes `tab` only.
  assert.match(screen, /window\.history\.replaceState\(/)
  assert.match(
    screen,
    /if \(value\) query\.set\(OPERATIONS_TAB_KEY, value\)\s+else query\.delete\(OPERATIONS_TAB_KEY\)/,
  )
  assert.doesNotMatch(screen, /router\.(push|replace)/)
  assert.doesNotMatch(
    screen,
    /\b(?:bg|text|border)-(?:gray|zinc|slate|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{6}\b/,
  )
  // The list gives no page header of its own any more.
  const cards = read('src', 'screens', 'sales', 'EquipmentCardsScreen.tsx')
  assert.doesNotMatch(cards, /PageHeader/)
  assert.match(cards, /useDataListState\(equipmentCardsListConfig\)/)
  assert.match(
    cards,
    /rowHref=\{\(row\) => `\/sales\/cards\/\$\{row\.card_id\}`\}/,
  )
  // App renders the page for /operations and for the alias.
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /page === 'operations' && \(\s+<OperationsScreen\s+onSelectCard=\{\(id\) => router\.push\(`\/sales\/cards\/\$\{id\}`\)\}/,
  )
  assert.doesNotMatch(app, /page === 'sales\/cards' &&/)
  assert.ok(exists('src', 'screens', 'operations', 'OperationsScreen.tsx'))
})

// --- The card page: trail, back, tab title ---------------------------------------------------

test('the card page hangs under «العمليات والتشغيل»: trail, back and tab title', () => {
  const t = (key) => `<${key}>`
  const card = trail.pageTrail('sales/cards/:id', t, 'A291')
  assert.deepEqual(plain(card.crumbs), [
    { label: '<navOperations>', href: '/operations' },
    { label: 'A291' },
  ])
  assert.equal(card.parentPath, '/operations')
  assert.equal(card.parentLabel, '<navOperations>')
  // A reader whose shell does not open the page sees the parent as text.
  assert.deepEqual(
    plain(
      trail.pageTrail('sales/cards/:id', t, 'A291', { opens: () => false })
        .crumbs[0],
    ),
    { label: '<navOperations>' },
  )
  // The page itself is a top-level page: no trail.
  assert.equal(trail.pageTrail('operations', t, null), null)
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /<EquipmentCardDetail\s+cardId=\{segments\[2\] \?\? ''\}\s+onBack=\{goBackTo\('\/operations'\)\}/,
  )
  assert.equal(
    titles.tabTitle('operations', t, null),
    '<navOperations> · <tabAppName>',
  )
  assert.equal(
    titles.tabTitle('sales/cards/:id', t, 'A291'),
    'A291 · <navOperations>',
  )
  assert.equal(
    titles.tabTitle('sales/cards/:id', t, null),
    '<navOperations> · <tabAppName>',
  )
})

// --- Translations ----------------------------------------------------------------------------

test('the operations-section keys: one block per language, Arabic without hamza', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  assert.equal(
    (translations.match(/\n {4}\/\/ operations-section \(2026-12-05\)\n/g) ?? [])
      .length,
    2,
  )
  const expected = {
    navGroupOperations: ['التشغيل', 'Operations'],
    navOperations: ['العمليات والتشغيل', 'Operations'],
    operationsTabCards: ['كروت المعدات', 'Equipment cards'],
    operationsTabHours: ['ساعات التشغيل', 'Operating hours'],
  }
  for (const key of [
    'navGroupOperations',
    'navOperations',
    'operationsDesc',
    'operationsTabsLabel',
    'operationsTabCards',
    'operationsTabHours',
    'operationsHoursEmptyDesc',
  ]) {
    const found = [
      ...translations.matchAll(
        new RegExp(`\\n {4}${key}:\\s+(?:'([^']*)'|"([^"]*)")`, 'g'),
      ),
    ]
    assert.equal(found.length, 2, key)
    const [arabic, english] = found.map((match) => match[1] ?? match[2])
    assert.match(arabic, /[؀-ۿ]/, key)
    assert.doesNotMatch(arabic, HAMZA_ALIF, key)
    assert.doesNotMatch(arabic, /تم |بنجاح|يرجى/, key)
    assert.doesNotMatch(english, /[؀-ۿ]/, key)
    if (expected[key]) assert.deepEqual([arabic, english], expected[key], key)
  }
})
