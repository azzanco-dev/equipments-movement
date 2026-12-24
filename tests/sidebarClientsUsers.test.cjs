// Owner 2026-12-05: «خلي الشركات والمشاريع submenu للعملاء، والمستخدمون داخل
// صفحة الاعدادات».
// - «الشركات» and «المشاريع» are the two pages of ONE parent «العملاء» under
//   «البيانات» (the tree of «المشتريات» / «المبيعات»), «الشركات» first; their
//   URLs /companies and /projects and their gate do not change.
// - «المستخدمون» left the sidebar for a card of the Settings hub (the
//   precedent of «سجل النشاط»: a hidden entry + a hub card); /users and
//   /users/:id keep their URLs and their gate users.manage.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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
const trail = loadLib('pageTrail')
const titles = loadLib('pageTitle')
const ready = (entries) => ({
  status: 'ready',
  permissions: entries instanceof Map ? entries : new Map(entries),
})
const t = (key) => `<${key}>`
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

// --- «العملاء» -----------------------------------------------------------------------------

test('«العملاء» is a parent under «البيانات» with «الشركات» then «المشاريع»', () => {
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'clients')
  assert.deepEqual(plain(entry), {
    key: 'clients',
    requires: [{ key: 'companies_projects.read' }],
    children: [
      { key: 'companies', requires: [{ key: 'companies_projects.read' }] },
      { key: 'projects', requires: [{ key: 'companies_projects.read' }] },
    ],
  })
  // Where the two stood: after «المعدات», before «الموردون»; and they are no
  // top-level entries any more.
  const keys = nav.NAV_ENTRIES.map((item) => item.key)
  assert.equal(keys[keys.indexOf('fleet') + 1], 'clients')
  assert.equal(keys[keys.indexOf('clients') + 1], 'lessors')
  assert.ok(!keys.includes('companies'))
  assert.ok(!keys.includes('projects'))
  assert.deepEqual(
    plain(groups.NAV_GROUPS.find((group) => group.key === 'data').items),
    ['fleet', 'clients', 'lessors', 'drivers'],
  )
  const state = ready([
    ['equipment.read', 'all'],
    ['companies_projects.read', 'all'],
    ['lessors.read', 'all'],
  ])
  const menu = nav.visibleNavItems(state, nav.planShell(state).pages)
  assert.deepEqual(plain(menu), [
    { key: 'fleet', children: ['equipment'] },
    { key: 'clients', children: ['companies', 'projects'] },
    { key: 'lessors' },
  ])
  assert.deepEqual(
    plain(
      groups
        .groupNavItems(menu)
        .map((group) => [group.key, group.items.map((item) => item.key)]),
    ),
    [['data', ['fleet', 'clients', 'lessors']]],
  )
  // Nothing without the key.
  const none = ready([['equipment.read', 'all']])
  assert.ok(!nav.visibleNavItems(none).some((item) => item.key === 'clients'))
  assert.ok(!nav.planShell(none).pages.has('companies'))
})

test('the two pages keep their URLs and gates; /clients opens the first', () => {
  assert.equal(nav.routePageOf(['companies']), 'companies')
  assert.equal(nav.routePageOf(['projects']), 'projects')
  assert.equal(nav.routePageOf(['clients']), 'companies')
  // As every top-level list did: a deeper path is still the list.
  assert.equal(nav.routePageOf(['companies', 'x']), 'companies')
  assert.equal(nav.routePageOf(['projects', 'x']), 'projects')
  for (const page of ['companies', 'projects', 'clients'])
    assert.deepEqual(
      plain(nav.pageGate(page)),
      [{ key: 'companies_projects.read' }],
      page,
    )
  const plan = nav.planShell(ready([['companies_projects.read', 'all']]))
  for (const page of ['clients', 'companies', 'projects'])
    assert.ok(plan.pages.has(page), page)
  // The sidebar marks the parent on either page.
  assert.equal(nav.navKeyOfPage('companies'), 'clients')
  assert.equal(nav.navKeyOfPage('projects'), 'clients')
  // A child key IS its path: the tree links to /companies and /projects, and
  // the parent shows open and selected while one of them is open.
  const layout = read('src', 'components', 'Layout.tsx')
  assert.match(layout, /href=\{`\/\$\{child\.key\}`\}/)
  assert.match(layout, /const activeChild = activeNavChild\(item\.children, pathname\)/)
  assert.equal(
    groups.activeNavChild([{ key: 'companies' }, { key: 'projects' }], '/projects'),
    'projects',
  )
  assert.match(layout, /const open = expanded\[item\.key\] \?\? hasActiveChild/)
  assert.match(layout, /const selected = active \|\| hasActiveChild/)
  // The app still renders the same two screens, and the general search still
  // opens the lists with `?q=`.
  const app = read('src', 'App.tsx')
  assert.match(app, /\{page === 'projects' && <AdminProjects \/>\}/)
  assert.match(app, /\{page === 'companies' && <AdminCompanies \/>\}/)
  assert.match(
    app,
    /clients: \{ label: 'navClients', icon: <Briefcase size=\{18\} \/> \}/,
  )
  assert.equal((app.match(/<Briefcase size=\{18\} \/>/g) ?? []).length, 1)
  assert.match(app, /\n {2}companies: 'companies',\n {2}projects: 'projects',/)
  assert.doesNotMatch(app, /FolderKanban/)
  // (its two groups still ask for the pages `companies` and `projects`, and
  // build their links from the group's own name.)
  const search = read('src', 'lib', 'globalSearch.ts')
  assert.match(search, /id: 'companies',\s+pages: \['companies'\],/)
  assert.match(search, /id: 'projects',\s+pages: \['projects'\],/)
  assert.match(search, /href: listHref\(group, arabic \|\| english\),/)
})

test('the tab titles of the two pages: «الشركات · العملاء»', () => {
  assert.equal(
    titles.tabTitle('companies', t, null),
    '<companies> · <navClients>',
  )
  assert.equal(titles.tabTitle('projects', t, null), '<projects> · <navClients>')
  // The lists stay lists: no trail above them.
  assert.equal(trail.pageTrail('companies', t, null), null)
  assert.equal(trail.pageTrail('projects', t, null), null)
})

// --- «المستخدمون» --------------------------------------------------------------------------

test('«المستخدمون» is a hidden entry: off the sidebar, still open on users.manage', () => {
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'users')
  assert.deepEqual(plain(entry), {
    key: 'users',
    requires: [{ key: 'users.manage' }],
    hidden: true,
  })
  const state = ready([['users.manage', 'all']])
  const plan = nav.planShell(state)
  // The sidebar lists «الاعدادات» alone, under «الادارة».
  const menu = nav.visibleNavItems(state, plan.pages)
  assert.deepEqual(plain(menu), [{ key: 'settings' }])
  assert.deepEqual(
    plain(
      groups
        .groupNavItems(menu)
        .map((group) => [group.key, group.items.map((item) => item.key)]),
    ),
    [['admin', ['settings']]],
  )
  // The pages still open, on the same gate and the same URLs.
  for (const page of ['users', 'users/:id', 'settings'])
    assert.ok(plan.pages.has(page), page)
  assert.equal(nav.routePageOf(['users']), 'users')
  assert.equal(nav.routePageOf(['users', 'u1']), 'users/:id')
  assert.deepEqual(plain(nav.pageGate('users')), [{ key: 'users.manage' }])
  assert.deepEqual(plain(nav.pageGate('users/:id')), [{ key: 'users.manage' }])
  // The sidebar marks «الاعدادات» on both.
  assert.equal(nav.navKeyOfPage('users'), 'settings')
  assert.equal(nav.navKeyOfPage('users/:id'), 'settings')
  // Without the key: neither the pages nor (by this key) the hub.
  const none = nav.planShell(ready([['equipment.read', 'all']]))
  assert.ok(!none.pages.has('users'))
  assert.ok(!none.pages.has('users/:id'))
})

test('the Settings hub opens «المستخدمون» with its first card, a real link', () => {
  const hub = read('src', 'screens', 'AdminSettings.tsx')
  assert.match(
    hub,
    /\{opens\('users'\) && \(\s+<AppLink\s+href="\/users"\s+className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"/,
  )
  assert.match(hub, /<Users size=\{18\} \/>/)
  assert.match(hub, /<h2 className="font-semibold">\{t\('users'\)\}<\/h2>/)
  assert.match(hub, /\{t\('usersCardDesc'\)\}/)
  // First among the hub's cards.
  const grid = hub.indexOf('grid gap-4 sm:grid-cols-2 lg:grid-cols-3')
  assert.ok(grid > 0)
  assert.equal(hub.indexOf("opens('", grid), hub.indexOf("opens('users')"))
  assert.ok(hub.indexOf("opens('users')") < hub.indexOf('canSeeActivity && ('))
  // The `settings` entry passes on users.manage, so a holder reaches the hub.
  const settings = nav.NAV_ENTRIES.find((item) => item.key === 'settings')
  assert.ok(settings.requires.some((gate) => gate.key === 'users.manage'))
})

test('the users pages hang under «الاعدادات»: trail, back, tab titles', () => {
  const list = trail.pageTrail('users', t, null)
  assert.deepEqual(plain(list.crumbs), [
    { label: '<settings>', href: '/settings' },
    { label: '<users>' },
  ])
  assert.equal(list.parentPath, '/settings')
  const user = trail.pageTrail('users/:id', t, 'خالد')
  assert.deepEqual(plain(user.crumbs), [
    { label: '<settings>', href: '/settings' },
    { label: '<users>', href: '/users' },
    { label: 'خالد' },
  ])
  assert.equal(user.parentPath, '/users')
  assert.equal(user.parentLabel, '<users>')
  assert.equal(titles.tabTitle('users', t, null), '<users> · <settings>')
  assert.equal(titles.tabTitle('users/:id', t, 'خالد'), 'خالد · <users>')
  // The list renders the trail through the shared header and goes back by
  // the one back rule.
  const screen = read('src', 'screens', 'AdminUsers.tsx')
  assert.match(
    screen,
    /export function AdminUsers\(\{ onSelectUser, onBack \}: AdminUsersProps\)/,
  )
  assert.match(
    screen,
    /description=\{t\('usersDesc'\)\}\s+onBack=\{onBack\}\s+backLabel=\{t\('backToSettings'\)\}/,
  )
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /<AdminUsers\s+onSelectUser=\{\(id\) => router\.push\(`\/users\/\$\{id\}`\)\}[\s\S]{0,120}?onBack=\{goBackTo\('\/settings'\)\}/,
  )
  assert.match(
    app,
    /<UserDetail userId=\{detailId\} onBack=\{goBackTo\('\/users'\)\} \/>/,
  )
})

// --- The landing pages -----------------------------------------------------------------------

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

/** The menu as it was before this change: «المشاريع» then «الشركات» as
 *  top-level entries, «المستخدمون» listed. */
const OLD_ENTRIES = nav.NAV_ENTRIES.flatMap((entry) => {
  if (entry.key === 'clients')
    return [
      { key: 'projects', requires: entry.requires },
      { key: 'companies', requires: entry.requires },
    ]
  if (entry.key === 'users') return [{ key: 'users', requires: entry.requires }]
  return [entry]
})

test('the landing pages: only «المشاريع» → «الشركات» and «المستخدمون» → the next listed section', () => {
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
  const single = []
  for (const entry of nav.NAV_ENTRIES)
    for (const item of [entry, ...(entry.children ?? [])])
      for (const gate of item.requires)
        for (const scope of gate.scopes ?? ['all']) single.push([gate.key, scope])
  for (const [key, scope] of single)
    sets.push([`${key}=${scope}`, new Map([[key, scope]])])
  // Every pair of keys too (a role is rarely one key).
  for (const [a, scopeA] of single)
    for (const [b, scopeB] of single)
      if (a < b)
        sets.push([
          `${a}+${b}`,
          new Map([
            [a, scopeA],
            [b, scopeB],
          ]),
        ])

  const changed = new Set()
  for (const [name, permissions] of sets) {
    const plan = nav.planShell(ready(permissions))
    const home = ['home.admin', 'home.foreman', 'home.workshop'].some((key) =>
      permissions.has(key),
    )
    const first = home
      ? 'dashboard'
      : (landingOver(OLD_ENTRIES, permissions) ?? 'dashboard')
    // 2026-12-10: a hub opened by extracting.view alone lands on the
    // extraction page (tests/extractingSettings.test.cjs).
    const settings = nav.NAV_ENTRIES.find((entry) => entry.key === 'settings')
    const before =
      first === 'settings' &&
      settings.requires.every(
        (gate) => gate.key === 'extracting.view' || !permissions.has(gate.key),
      )
        ? 'settings/extracting'
        : first
    if (plan.landing === before) continue
    changed.add(`${before} -> ${plan.landing}`)
    // The page the role used to land on still opens.
    assert.ok(plan.pages.has(before), name)
  }
  assert.deepEqual([...changed].sort(), [
    // First open section was «المشاريع»: now the first page of «العملاء».
    'projects -> companies',
    // First open section was «المستخدمون»: «الاقساط» when the role reads
    // them, else the Settings hub (its first card is «المستخدمون»).
    'users -> installments',
    // 0276: «مديونيات العملاء» is listed after «الاقساط», before the hub.
    'users -> receivables',
    'users -> settings',
  ])
  // The six roles have a home: nothing changes for them.
  for (const role of ROLES)
    assert.equal(nav.planShell(ready(LEGACY.get(role))).landing, 'dashboard', role)
  // Named cases.
  const landing = (entries) => nav.planShell(ready(entries)).landing
  assert.equal(landing([['companies_projects.read', 'all']]), 'companies')
  assert.equal(landing([['users.manage', 'all']]), 'settings')
  assert.equal(
    landing([
      ['users.manage', 'all'],
      ['installments.view', 'all'],
    ]),
    'installments',
  )
  // Anything listed before them still wins, as before.
  assert.equal(
    landing([
      ['equipment.read', 'all'],
      ['companies_projects.read', 'all'],
      ['users.manage', 'all'],
    ]),
    'equipment',
  )
  assert.equal(
    landing([
      ['drivers.read', 'all'],
      ['users.manage', 'all'],
    ]),
    'drivers',
  )
})

// --- Translations ----------------------------------------------------------------------------

test('the sidebar-clients-users keys: one block per language, Arabic without hamza', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  assert.equal(
    (
      translations.match(
        /\n {4}\/\/ sidebar-clients-users \(2026-12-05\)\n/g,
      ) ?? []
    ).length,
    2,
  )
  const expected = {
    navClients: ['العملاء', 'Clients'],
    usersCardDesc: [
      'حسابات المستخدمين وادوارهم.',
      'User accounts and their roles.',
    ],
  }
  for (const [key, pair] of Object.entries(expected)) {
    const found = [
      ...translations.matchAll(new RegExp(`\\n {4}${key}: '([^']*)'`, 'g')),
    ]
    assert.equal(found.length, 2, key)
    assert.deepEqual(
      found.map((match) => match[1]),
      pair,
      key,
    )
    assert.doesNotMatch(found[0][1], HAMZA_ALIF, key)
  }
})
