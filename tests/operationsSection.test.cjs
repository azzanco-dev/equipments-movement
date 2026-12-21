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

test('the section «التشغيل» sits between «البيانات» and «المالية» with one parent and three pages', () => {
  assert.deepEqual(
    plain(groups.NAV_GROUPS.map((group) => group.key)),
    ['home', 'data', 'operations', 'finance', 'admin'],
  )
  const group = groups.NAV_GROUPS.find((item) => item.key === 'operations')
  assert.deepEqual(plain(group), {
    key: 'operations',
    labelKey: 'navGroupOperations',
    // 0266 «استخراج كروت الساعات» was an item after it for a day; since
    // 2026-12-21 (owner «خليه تحت بند العمليات والتشغيل») a page of the tree.
    items: ['operations'],
  })
  // Since 2026-12-06 (owner «خليها صفحتين, الكروت والساعات, كلها تحت
  // العمليات والتشغيل») a tree of listed pages under the parent; 2026-12-07
  // (owner «خل عقود التاجير تحت العمليات والتشغيل») «عقود التاجير» between
  // the two; 2026-12-21 (owner «واستخراج كروت الساعات خليه تحت بند
  // العمليات والتشغيل») «استخراج كروت الساعات» last, on its own key, which
  // opens the parent too.
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'operations')
  assert.deepEqual(plain(entry), {
    key: 'operations',
    requires: [{ key: 'sales.view' }, { key: 'timesheets.extract' }],
    children: [
      { key: 'operations/cards', requires: [{ key: 'sales.view' }] },
      { key: 'operations/contracts', requires: [{ key: 'sales.view' }] },
      { key: 'operations/hours', requires: [{ key: 'sales.view' }] },
      { key: 'timesheet-extract', requires: [{ key: 'timesheets.extract' }] },
    ],
  })
  // Its label and icon; the icon is used by no other sidebar entry.
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /operations: \{ label: 'navOperations', icon: <Gauge size=\{18\} \/> \}/,
  )
  assert.equal((app.match(/<Gauge size=\{18\} \/>/g) ?? []).length, 1)
  // Owner 2026-12-12: the heartbeat line is gone from the sidebar.
  assert.doesNotMatch(app, /<Activity size=/)
  // The two pages' labels in the sidebar tree.
  assert.match(app, /'operations\/cards': 'operationsTabCards',/)
  assert.match(app, /'operations\/contracts': 'clientPos',/)
  assert.match(app, /'operations\/hours': 'operationsTabHours',/)
  assert.match(app, /'timesheet-extract': 'timesheetExtractTitle',/)
})

test('the menu of a sales.view reader: «العمليات والتشغيل» listed, «كروت المعدات» gone from «المبيعات»', () => {
  const state = ready([['sales.view', 'all']])
  assert.deepEqual(plain(nav.visibleNavItems(state)), [
    // 2026-12-13: «فواتير المبيعات» left «المبيعات» for «الفواتير».
    { key: 'invoices', children: ['sales/invoices'] },
    { key: 'sales', children: ['sales/quotations'] },
    {
      key: 'operations',
      children: ['operations/cards', 'operations/contracts', 'operations/hours'],
    },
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
      ['finance', ['sales', 'invoices']],
    ],
  )
  const sales = nav.NAV_ENTRIES.find((item) => item.key === 'sales')
  assert.deepEqual(
    plain(sales.children.map((child) => [child.key, Boolean(child.hidden)])),
    [
      // 0236 put «فواتير المبيعات» first; it moved to «الفواتير» on
      // 2026-12-13.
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

test('/operations/cards and /operations/hours; /operations and /sales/cards open the cards', () => {
  assert.equal(nav.routePageOf(['operations']), 'operations/cards')
  assert.equal(nav.routePageOf(['operations', 'cards']), 'operations/cards')
  assert.equal(nav.routePageOf(['operations', 'hours']), 'operations/hours')
  assert.equal(
    nav.routePageOf(['operations', 'contracts']),
    'operations/contracts',
  )
  assert.equal(nav.routePageOf(['operations', 'other']), 'operations/cards')
  assert.equal(nav.routePageOf(['sales', 'cards']), 'operations/cards')
  assert.equal(nav.routePageOf(['sales', 'cards', 'c1']), 'sales/cards/:id')
  // 2026-12-07: /sales opens the section's listed page, «عروض الاسعار».
  assert.equal(nav.routePageOf(['sales']), 'sales/quotations')
  // The old hidden screens are untouched.
  assert.equal(nav.routePageOf(['sales', 'timesheets']), 'sales/timesheets')
  assert.equal(nav.routePageOf(['sales', 'months']), 'sales/months')
  // The parent passes on timesheets.extract too since 2026-12-21 (its page
  // «استخراج كروت الساعات»); no URL routes to the parent itself, and
  // /operations opens the cards, still on sales.view alone.
  assert.deepEqual(plain(nav.pageGate('operations')), [
    { key: 'sales.view' },
    { key: 'timesheets.extract' },
  ])
  for (const page of [
    'operations/cards',
    'operations/contracts',
    'operations/hours',
  ])
    assert.deepEqual(plain(nav.pageGate(page)), [{ key: 'sales.view' }], page)
  assert.deepEqual(plain(nav.pageGate('sales/cards/:id')), [
    { key: 'sales.view' },
  ])
  // `sales/cards` is no page of its own any more: fail closed.
  assert.deepEqual(plain(nav.pageGate('sales/cards')), [{ key: '' }])
  const plan = nav.planShell(ready([['sales.view', 'all']]))
  assert.ok(plan.pages.has('operations'))
  assert.ok(plan.pages.has('operations/cards'))
  assert.ok(plan.pages.has('operations/contracts'))
  assert.ok(plan.pages.has('operations/hours'))
  assert.ok(plan.pages.has('sales/cards/:id'))
  assert.ok(!plan.pages.has('sales/cards'))
  // The sidebar marks «العمليات والتشغيل» on the page and on a card.
  assert.equal(nav.navKeyOfPage('operations/cards'), 'operations')
  assert.equal(nav.navKeyOfPage('operations/hours'), 'operations')
  assert.equal(nav.navKeyOfPage('sales/cards/:id'), 'operations')
  assert.equal(nav.navKeyOfPage('operations/contracts'), 'operations')
  // 2026-12-07: a rental contract hangs under the section too.
  assert.equal(nav.navKeyOfPage('sales/:id'), 'operations')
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
    ['src', 'screens', 'sales', 'RentalUnitsView.tsx'],
    ['src', 'components', 'sales', 'RentalUnitsList.tsx'],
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

/** The Settings hub passes on extracting.view and no other of its gates. */
function settingsOnlyByExtracting(permissions) {
  const settings = nav.NAV_ENTRIES.find((entry) => entry.key === 'settings')
  return settings.requires.every(
    (gate) => gate.key === 'extracting.view' || !permissions.has(gate.key),
  )
}

test('the entry sits right after `sales`, and no landing page changes', () => {
  const keys = nav.NAV_ENTRIES.map((item) => item.key)
  assert.equal(keys[keys.indexOf('sales') + 1], 'operations')
  assert.equal(keys[keys.indexOf('operations') + 1], 'drivers')
  // The menu without «العمليات والتشغيل»: its pages on sales.view gone,
  // «استخراج كروت الساعات» (0266) as the plain item it was in its place
  // until 2026-12-21, so its move under the parent is checked too.
  const WITHOUT = nav.NAV_ENTRIES.flatMap((item) =>
    item.key === 'operations'
      ? [{ key: 'timesheet-extract', requires: [{ key: 'timesheets.extract' }] }]
      : [item],
  )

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
    for (const page of [
      'operations',
      'operations/cards',
      'operations/contracts',
      'operations/hours',
    ])
      assert.notEqual(plan.landing, page, name)
    // With a home the landing is the home; without one, the first open
    // section — the same one the menu had before the new entry.
    const home = ['home.admin', 'home.foreman', 'home.workshop'].some((key) =>
      permissions.has(key),
    )
    const first = home ? 'dashboard' : landingOver(WITHOUT, permissions)
    // 2026-12-10: a hub opened by extracting.view alone lands on that page.
    const before =
      first === 'settings' && settingsOnlyByExtracting(permissions)
        ? 'settings/extracting'
        : first
    assert.equal(plan.landing, before ?? 'dashboard', name)
  }
  // The six roles land on their home, as always.
  for (const role of ROLES)
    assert.equal(nav.planShell(ready(LEGACY.get(role))).landing, 'dashboard', role)
  // The sales reader lands on the first listed page of «المبيعات»: «عروض
  // الاسعار» since «عقود التاجير» left it (2026-12-07), «فواتير المبيعات»
  // since 0236 put it first (2026-12-09).
  assert.equal(
    nav.planShell(ready([['sales.view', 'all']])).landing,
    'sales/invoices',
  )
})

// --- The two pages --------------------------------------------------------------------------

test('the section\'s paths: /operations opens the cards', () => {
  assert.equal(ops.OPERATIONS_PATH, '/operations')
  assert.deepEqual(plain(ops.OPERATIONS_PAGES), ['cards', 'hours'])
  assert.equal(ops.operationsHref(), '/operations/cards')
  assert.equal(ops.operationsHref('hours'), '/operations/hours')
  for (const page of ops.OPERATIONS_PAGES)
    assert.equal(
      nav.routePageOf(ops.operationsHref(page).split('/').filter(Boolean)),
      `operations/${page}`,
    )
})

test('the two screens: each its own header; the cards list here, the hours in its own file', () => {
  const screen = read('src', 'screens', 'operations', 'OperationsScreen.tsx')
  // No tabs any more: two pages.
  assert.doesNotMatch(screen, /<Tabs|TabsList|TabsTrigger|readOperationsTab/)
  assert.match(
    screen,
    /export function OperationsCardsScreen[\s\S]*?<PageHeader\s+title=\{t\('operationsTabCards'\)\}\s+description=\{t\('opsCardsPageDesc'\)\}\s+\/>\s+<EquipmentCardsScreen\s+onSelectCard=\{onSelectCard\}\s+onOpenSupplierPo=\{onOpenSupplierPo\}\s+onOpenContract=\{onOpenContract\}\s+\/>/,
  )
  assert.doesNotMatch(screen, /OperationsHoursScreen/)
  // The old hidden screens are not embedded or linked.
  assert.doesNotMatch(
    screen.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''),
    /CardMonths|timesheets|sales\/months/,
  )
  assert.doesNotMatch(screen, /router\.(push|replace)/)
  assert.doesNotMatch(
    screen,
    /\b(?:bg|text|border)-(?:gray|zinc|slate|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{6}\b/,
  )
  // The list gives no page header of its own.
  const cards = read('src', 'screens', 'sales', 'EquipmentCardsScreen.tsx')
  assert.doesNotMatch(cards, /PageHeader/)
  assert.match(cards, /useDataListState\(equipmentCardsListConfig\)/)
  // The cards are wide cards whose identity is the real link to the card
  // page (tests/operationsCardsTab.test.cjs).
  assert.match(
    read('src', 'components', 'sales', 'OperationsCardsList.tsx'),
    /href=\{`\/sales\/cards\/\$\{row\.card_id\}`\}/,
  )
  // App renders each page; /operations and the alias give the cards page.
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /page === 'operations\/cards' && \(\s+<OperationsCardsScreen\s+onSelectCard=\{\(id\) => router\.push\(`\/sales\/cards\/\$\{id\}`\)\}/,
  )
  assert.match(
    app,
    /\{page === 'operations\/hours' && <OperationsHoursScreen \/>\}/,
  )
  assert.doesNotMatch(app, /page === 'operations' &&/)
  assert.doesNotMatch(app, /page === 'sales\/cards' &&/)
  assert.ok(exists('src', 'screens', 'operations', 'OperationsScreen.tsx'))
})

// --- The card page: trail, back, tab title ---------------------------------------------------

test('the card page hangs under «العمليات والتشغيل › كروت المعدات»: trail, back and tab title', () => {
  const t = (key) => `<${key}>`
  const card = trail.pageTrail('sales/cards/:id', t, 'A291')
  assert.deepEqual(plain(card.crumbs), [
    { label: '<navOperations>', href: '/operations' },
    { label: '<operationsTabCards>', href: '/operations/cards' },
    { label: 'A291' },
  ])
  assert.equal(card.parentPath, '/operations/cards')
  assert.equal(card.parentLabel, '<operationsTabCards>')
  // A reader whose shell does not open the page sees the parent as text.
  assert.deepEqual(
    plain(
      trail.pageTrail('sales/cards/:id', t, 'A291', { opens: () => false })
        .crumbs[0],
    ),
    { label: '<navOperations>' },
  )
  // The two pages are lists of the sidebar: no trail.
  assert.equal(trail.pageTrail('operations/cards', t, null), null)
  assert.equal(trail.pageTrail('operations/hours', t, null), null)
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /<EquipmentCardDetail\s+cardId=\{segments\[2\] \?\? ''\}\s+onBack=\{goBackTo\('\/operations\/cards'\)\}/,
  )
  assert.equal(
    titles.tabTitle('operations/cards', t, null),
    '<operationsTabCards> · <navOperations>',
  )
  assert.equal(
    titles.tabTitle('operations/hours', t, null),
    '<operationsTabHours> · <navOperations>',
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
