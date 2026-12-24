// wave 23 (routing by permissions, step 2) — the shell / home a signed-in user
// gets and the pages that render in it follow the permissions
// (src/lib/navPermissions.ts: planShell, pageGate, routePageOf), not
// profiles.role.
//
// With the roles system OFF, current_permissions() answers from the frozen
// legacy_role_permissions(profiles.role) mapping, so for each of the six roles
// the shell and every rendered screen must be IDENTICAL to the role-based
// router of src/App.tsx at 8f17f53 (transcribed below as `before`).
//
// Roles stage 4a (2026-10-27): no role-based fallback router any more. While
// the permissions load the shell is 'pending' (the bootstrap spinner); after a
// failed load it is 'unavailable' (the load-error page with a retry).
//
// 2026-10-28 (owner: «نبغى نضيف السايد بار للجميع، بس التابات الي فيه بحسب
// صلاحيات كل مستخدم»): every shell has the sidebar, and a field home opens
// every admin-shell page its permissions pass (its home stays its own). For
// the six roles the only new pages are the log for the three workshop roles
// (KNOWN_DIFFERENCES below); the admin and the monitor are unchanged.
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
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const sorted = (set) => [...set].sort()

const nav = loadLib('navPermissions')
const homeScope = loadLib('homeScope')

// --- The frozen legacy mapping (latest body, 0126 recreated by 0128) ----------

const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const migrationTexts = fs
  .readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => read('supabase', 'migrations', name))

function legacyMapping() {
  let body = null
  for (const sql of migrationTexts) {
    const re =
      /CREATE OR REPLACE FUNCTION public\.legacy_role_permissions\(p_role text\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/g
    for (const match of sql.matchAll(re)) body = match[1]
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

function catalogueKeys() {
  const keys = new Set()
  for (const sql of migrationTexts)
    for (const insert of sql.matchAll(
      /INSERT INTO public\.permissions \([\s\S]*?\) VALUES([\s\S]*?);\n/g,
    ))
      // `\(\s*`: 0197 opens its row on the VALUES line and names the key on the next.
      for (const row of insert[1].matchAll(/^\s*\(\s*'([\w.]+)', '(\w+)',/gm))
        keys.add(row[1])
  return keys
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
const ready = (entries) => ({
  status: 'ready',
  permissions: entries instanceof Map ? entries : new Map(entries),
})
const LOADING = { status: 'loading', permissions: new Map() }
const FAILED = { status: 'error', permissions: new Map() }

// --- The router of src/App.tsx at 8f17f53, transcribed ------------------------

const ADMIN_PAGES_8F17F53 = new Set([
  'dashboard',
  'logs',
  'inquiry',
  'equipment',
  'projects',
  'companies',
  'lessors',
  'drivers',
  'users',
  'movement-import',
  'activity',
  'settings',
  'reports',
  'reports/entries',
  'reports/entries/all',
  'reports/equipment',
  'reports/workshop',
])
const WORKER_ROLES = new Set([
  'supervisor',
  'workshop',
  'assistant_workshop_manager',
  'workshop_manager',
])

/** What the 8f17f53 router rendered for `role` at `url`. */
function before(role, url) {
  const segments = url.split('/').filter(Boolean)
  const movementId = segments[0] === 'movements' ? segments[1] : null
  const isMovementCreate = segments[0] === 'movements' && segments[1] === 'new'
  const equipmentId = segments[0] === 'equipment' ? segments[1] : null
  const driverId = segments[0] === 'drivers' ? segments[1] : null
  const userId = segments[0] === 'users' ? segments[1] : null
  const page =
    segments[0] === 'reports'
      ? 'reports'
      : ADMIN_PAGES_8F17F53.has(segments[0] ?? '')
        ? segments[0]
        : 'dashboard'

  if (
    segments[0] === 'print' &&
    segments[1] === 'export' &&
    (role === 'admin' || role === 'monitor')
  )
    return { shell: 'print', screen: 'PrintExport' }

  if (role === 'monitor') {
    const monitorPage =
      page === 'logs' ? 'logs' : page === 'inquiry' ? 'inquiry' : 'dashboard'
    return {
      shell: 'admin',
      active: monitorPage,
      screen:
        movementId && movementId !== 'new'
          ? 'MovementDetail(back)'
          : monitorPage === 'logs'
            ? 'Logs'
            : monitorPage === 'inquiry'
              ? 'Inquiry'
              : 'AdminHome(-,-)',
    }
  }

  if (WORKER_ROLES.has(role))
    return {
      shell: role === 'supervisor' ? 'foreman' : 'workshop',
      active: segments[0] === 'inquiry' ? 'inquiry' : 'dashboard',
      screen: isMovementCreate
        ? 'MovementCreate(home)'
        : movementId
          ? 'MovementDetail(home)'
          : segments[0] === 'inquiry'
            ? 'Inquiry'
            : 'Home',
    }

  if (role !== 'admin') return { shell: 'unavailable' }

  let screen
  if (isMovementCreate) screen = 'MovementCreate(logs)'
  else if (movementId) screen = 'MovementDetail(back)'
  else if (equipmentId) screen = 'EquipmentDetail'
  else if (driverId) screen = 'DriverDetail'
  else if (userId) screen = 'UserDetail'
  else if (page === 'reports')
    screen =
      segments[1] === 'workshop'
        ? 'WorkshopReports'
        : segments[1] === 'equipment'
          ? 'EquipmentReports'
          : segments[1] === 'entries' && segments[2] === 'all'
            ? 'EntryReportsAll'
            : 'EntryReports'
  else if (page === 'settings')
    screen = segments[1] === 'roles' ? 'RolesSettings' : 'AdminSettings'
  else screen = ADMIN_SCREEN[page]
  return { shell: 'admin', active: page, screen }
}

const ADMIN_SCREEN = {
  dashboard: 'AdminHome(equipment,create)',
  logs: 'Logs',
  inquiry: 'Inquiry',
  equipment: 'AdminEquipment',
  projects: 'AdminProjects',
  companies: 'AdminCompanies',
  lessors: 'AdminLessors',
  drivers: 'AdminDrivers',
  users: 'AdminUsers',
  'movement-import': 'MovementImport',
  activity: 'MovementActivity',
}

// --- The new router, transcribed from src/App.tsx (checked below) ------------

const NEW_ADMIN_SCREEN = {
  'movements/new': 'MovementCreate(logs)',
  'movements/:id': 'MovementDetail(back)',
  'equipment/:id': 'EquipmentDetail',
  'drivers/:id': 'DriverDetail',
  'users/:id': 'UserDetail',
  logs: 'Logs',
  inquiry: 'Inquiry',
  equipment: 'AdminEquipment',
  projects: 'AdminProjects',
  companies: 'AdminCompanies',
  lessors: 'AdminLessors',
  drivers: 'AdminDrivers',
  users: 'AdminUsers',
  'movement-import': 'MovementImport',
  activity: 'MovementActivity',
  'settings/roles': 'RolesSettings',
  settings: 'AdminSettings',
  'settings/equipment-types': 'AdminSettings',
  'settings/workshop-opening-balance': 'AdminSettings',
  'settings/afaqy': 'AdminSettings',
  'settings/banks': 'AdminSettings',
}

function after(state, url) {
  const shell = nav.planShell(state)
  const segments = url.split('/').filter(Boolean)
  const requested = nav.routePageOf(segments)
  const page = shell.pages.has(requested) ? requested : shell.landing
  if (shell.kind === 'pending') return { shell: 'pending' }
  if (requested === 'print/export' && shell.pages.has('print/export'))
    return { shell: 'print', screen: 'PrintExport' }
  if (shell.kind === 'unavailable') return { shell: 'unavailable' }
  if (shell.kind === 'none') return { shell: 'none' }
  // The admin shell without a dashboard replaces a URL it does not open.
  if (shell.landing !== 'dashboard' && !shell.pages.has(requested))
    return { shell: shell.kind, redirect: `/${shell.landing}` }
  // 2026-10-28: one shell tree for every kind; a field home renders its own
  // home at 'dashboard' and keeps its way back from the movement pages.
  if (shell.kind === 'foreman' || shell.kind === 'workshop') {
    const screen =
      page === 'dashboard'
        ? 'Home'
        : page === 'movements/new'
          ? 'MovementCreate(home)'
          : page === 'movements/:id'
            ? 'MovementDetail(home)'
            : NEW_ADMIN_SCREEN[page]
    assert.ok(screen, `a screen for ${page}`)
    return { shell: shell.kind, active: nav.navKeyOfPage(page), screen }
  }
  assert.equal(shell.kind, 'admin')
  const screen =
    page === 'dashboard'
      ? `AdminHome(${shell.pages.has('equipment/:id') ? 'equipment' : '-'},${
          shell.pages.has('movements/new') ? 'create' : '-'
        })`
      : NEW_ADMIN_SCREEN[page]
  assert.ok(screen, `a screen for ${page}`)
  return { shell: 'admin', active: nav.navKeyOfPage(page), screen }
}

/** The sidebar App.tsx shows: built for every shell (2026-10-28). */
function menu(state) {
  const shell = nav.planShell(state)
  return ['admin', 'foreman', 'workshop'].includes(shell.kind)
    ? plain(nav.visibleNavItems(state, shell.pages))
    : []
}

/** The field home's list by role at 8f17f53 (wave-21 homeMovementsScope). */
function beforeHomeScope(role) {
  if (role === 'workshop_manager' || role === 'assistant_workshop_manager')
    return 'all_contexts'
  if (role === 'workshop') return 'workshop'
  return 'own_site'
}

const URLS = [
  '/',
  '/dashboard',
  '/dashboard/x',
  '/logs',
  '/logs/x',
  '/inquiry',
  '/inquiry/x',
  '/equipment',
  '/equipment/e1',
  '/equipment/e1/x',
  '/projects',
  '/companies',
  '/lessors',
  '/drivers',
  '/drivers/d1',
  '/users',
  '/users/u1',
  '/activity',
  '/movement-import',
  '/reports',
  '/reports/entries',
  '/reports/entries/all',
  '/reports/equipment',
  '/reports/workshop',
  '/reports/other',
  '/settings',
  '/settings/roles',
  '/settings/roles/x',
  '/settings/afaqy',
  '/settings/afaqy/x',
  '/settings/banks',
  '/settings/equipment-types',
  '/settings/workshop-opening-balance',
  '/settings/other',
  '/movements',
  '/movements/new',
  '/movements/m1',
  '/movements/m1/x',
  '/print',
  '/print/export',
  '/print/other',
  '/unknown',
  '/unknown/x',
]

// The intended differences with the roles system OFF:
// - the two workshop managers hold movements.export (wave 21 gave their
//   embedded log the export dialog, whose PDF option opens /print/export) but
//   the role-based router sent that tab to their home. The print page
//   fetches nothing.
// - 2026-10-28 (the sidebar for every user): the three workshop roles hold
//   movements.read scope all, which opens the log, so /logs renders the log
//   instead of their home.
const PRINT_DIFFERENCES = new Set([
  'assistant_workshop_manager /print/export',
  'workshop_manager /print/export',
])
const LOG_DIFFERENCES = new Set(
  ['workshop', 'assistant_workshop_manager', 'workshop_manager'].flatMap(
    (role) => [`${role} /logs`, `${role} /logs/x`],
  ),
)
// - 2026-11-07 (owner, «شيل صفحات التقارير كلها»): the report pages are gone,
//   so the admin's /reports URLs render his home like any unknown URL.
const REPORT_DIFFERENCES = new Set(
  URLS.filter((url) => url.startsWith('/reports')).map((url) => `admin ${url}`),
)
// - 2026-12-05 (owner «خلي الشركات والمشاريع submenu للعملاء، والمستخدمون
//   داخل صفحة الاعدادات»): the same screens render; only the sidebar entry
//   they mark changed — «العملاء» for the two lists, «الاعدادات» for the
//   users pages.
const ACTIVE_DIFFERENCES = new Map([
  ['admin /projects', 'clients'],
  ['admin /companies', 'clients'],
  ['admin /users', 'settings'],
  ['admin /users/u1', 'settings'],
])
// - 2026-12-23: the equipment pages mark the parent «المعدات» (`fleet`).
for (const url of URLS)
  if (/^\/equipment(\/|$)/.test(url)) ACTIVE_DIFFERENCES.set(`admin ${url}`, 'fleet')
const KNOWN_DIFFERENCES = new Set([
  ...PRINT_DIFFERENCES,
  ...LOG_DIFFERENCES,
  ...REPORT_DIFFERENCES,
])

// --- Equivalence with the roles system OFF ------------------------------------

test('the legacy mapping covers the six roles', () => {
  assert.deepEqual([...LEGACY.keys()].sort(), [...ROLES].sort())
})

for (const role of ROLES) {
  test(`roles OFF: ${role} gets today's shell and pages`, () => {
    const differences = []
    for (const url of URLS) {
      const now = after(ready(LEGACY.get(role)), url)
      const then = before(role, url)
      if (REPORT_DIFFERENCES.has(`${role} ${url}`)) {
        differences.push(`${role} ${url}`)
        assert.equal(then.active, 'reports')
        assert.deepEqual(now, {
          shell: 'admin',
          active: 'dashboard',
          screen: ADMIN_SCREEN.dashboard,
        })
        continue
      }
      if (KNOWN_DIFFERENCES.has(`${role} ${url}`)) {
        differences.push(`${role} ${url}`)
        assert.deepEqual(then.screen, 'Home')
        assert.deepEqual(
          now,
          PRINT_DIFFERENCES.has(`${role} ${url}`)
            ? { shell: 'print', screen: 'PrintExport' }
            : { shell: 'workshop', active: 'logs', screen: 'Logs' },
        )
        continue
      }
      const active = ACTIVE_DIFFERENCES.get(`${role} ${url}`)
      if (active) {
        assert.deepEqual(now, { ...then, active }, `${role} ${url}`)
        continue
      }
      assert.deepEqual(now, then, `${role} ${url}`)
    }
    for (const known of KNOWN_DIFFERENCES)
      if (known.startsWith(`${role} `)) assert.ok(differences.includes(known))
  })

  test(`loading / failed permissions: ${role} waits, then the load error`, () => {
    // Roles stage 4a: nothing is guessed from the role, every URL.
    for (const url of URLS) {
      assert.deepEqual(after(LOADING, url), { shell: 'pending' }, url)
      assert.deepEqual(after(FAILED, url), { shell: 'unavailable' }, url)
    }
  })

  test(`roles OFF: ${role} gets the same home variant`, () => {
    const plan = nav.planShell(ready(LEGACY.get(role)))
    if (plan.kind === 'foreman' || plan.kind === 'workshop')
      assert.equal(plan.homeScope, beforeHomeScope(role))
    else assert.equal(plan.homeScope, undefined)
    // The home resolves the same list from the same permissions.
    if (plan.homeScope)
      assert.equal(
        homeScope.resolveHomeMovementsScope(ready(LEGACY.get(role))),
        plan.homeScope,
      )
    // Not ready: no home at all.
    assert.equal(nav.planShell(LOADING).homeScope, undefined)
  })

  test(`roles OFF: ${role} lands on its home`, () => {
    // The six roles hold a home.* key, so the sections rule never applies.
    for (const state of [ready(LEGACY.get(role)), LOADING, FAILED])
      assert.equal(nav.planShell(state).landing, 'dashboard')
  })
}

test('roles stage 4a: no role fallback router is left', () => {
  assert.equal(nav.LEGACY_SHELL_BY_ROLE, undefined)
  assert.equal(nav.LEGACY_NAV_BY_ROLE, undefined)
  assert.equal(homeScope.homeMovementsScope, undefined)
  const source = read('src', 'lib', 'navPermissions.ts')
  assert.match(
    source,
    /export function planShell\(state: NavPermissionState\): ShellPlan/,
  )
  assert.doesNotMatch(source, /source: 'role'/)
})

// --- Custom roles and fail closed ---------------------------------------------

test('home.admin + movements.read: dashboard and logs only', () => {
  const state = ready([
    ['home.admin', 'all'],
    ['movements.read', 'all'],
  ])
  const plan = nav.planShell(state)
  assert.equal(plan.kind, 'admin')
  assert.equal(plan.landing, 'dashboard')
  assert.deepEqual(sorted(plan.pages), ['dashboard', 'logs', 'movements/:id'])
  assert.deepEqual(menu(state), [{ key: 'dashboard' }, { key: 'logs' }])
  assert.equal(after(state, '/logs').screen, 'Logs')
  assert.equal(after(state, '/movements/m1').screen, 'MovementDetail(back)')
  for (const url of [
    '/equipment',
    '/equipment/e1',
    '/settings',
    '/settings/roles',
    '/users/u1',
    '/movements/new',
    '/reports/workshop',
    '/inquiry',
  ])
    assert.deepEqual(after(state, url), {
      shell: 'admin',
      active: 'dashboard',
      screen: 'AdminHome(-,-)',
    })
  // The print page needs movements.export.
  assert.equal(after(state, '/print/export').screen, 'AdminHome(-,-)')
})

test('no permissions: the no-permissions page', () => {
  for (const url of URLS)
    assert.deepEqual(after(ready([]), url), { shell: 'none' })
})

test('everyone waits while loading and is unavailable after a failure', () => {
  // Even a state that (wrongly) carries the admin's map: only 'ready' counts.
  for (const permissions of [new Map(), LEGACY.get('admin')]) {
    const loading = nav.planShell({ status: 'loading', permissions })
    const failed = nav.planShell({ status: 'error', permissions })
    assert.equal(loading.kind, 'pending')
    assert.equal(failed.kind, 'unavailable')
    for (const plan of [loading, failed]) {
      assert.equal(plan.source, 'status')
      assert.equal(plan.pages.size, 0)
      assert.equal(plan.landing, 'dashboard')
      assert.equal(plan.homeScope, undefined)
    }
  }
})

test('precedence admin > foreman > workshop, and the home variants', () => {
  const kind = (entries) => nav.planShell(ready(entries))
  assert.equal(
    kind([
      ['home.admin', 'all'],
      ['home.foreman', 'own'],
      ['home.workshop', 'all'],
    ]).kind,
    'admin',
  )
  const foreman = kind([
    ['home.foreman', 'all'],
    ['home.workshop', 'all'],
  ])
  assert.equal(foreman.kind, 'foreman')
  for (const scope of ['own', 'companies', 'site', 'all'])
    assert.equal(kind([['home.foreman', scope]]).homeScope, 'own_site')
  assert.equal(kind([['home.workshop', 'all']]).homeScope, 'all_contexts')
  for (const scope of ['workshop', 'own', 'site', 'companies'])
    assert.equal(kind([['home.workshop', scope]]).homeScope, 'workshop')
  // A field home without the other keys: only its home renders.
  assert.deepEqual(sorted(kind([['home.workshop', 'all']]).pages), [
    'dashboard',
  ])
})

// --- The admin shell without a home (owner decision 2026-10-13) ---------------

test('the dashboard entry requires a home key', () => {
  // 2026-10-28: any home (home.admin alone from 2026-10-13 until then); the
  // admin shell without a home still has no dashboard.
  const dashboard = nav.NAV_ENTRIES.find((entry) => entry.key === 'dashboard')
  assert.deepEqual(plain(dashboard.requires), [
    { key: 'home.admin' },
    { key: 'home.foreman' },
    { key: 'home.workshop' },
  ])
  assert.equal(dashboard.children, undefined)
  assert.equal(nav.NAV_ENTRIES[0].key, 'dashboard')
})

test('equipment.read alone: the admin shell with «المعدات» only', () => {
  const state = ready([['equipment.read', 'all']])
  const plan = nav.planShell(state)
  assert.equal(plan.kind, 'admin')
  assert.equal(plan.source, 'permissions')
  assert.equal(plan.landing, 'equipment')
  assert.deepEqual(sorted(plan.pages), ['equipment', 'equipment/:id', 'fleet'])
  assert.deepEqual(menu(state), [
    { key: 'fleet', children: ['equipment'] },
  ])
  assert.deepEqual(after(state, '/equipment'), {
    shell: 'admin',
    active: 'fleet',
    screen: 'AdminEquipment',
  })
  assert.deepEqual(after(state, '/equipment/e1'), {
    shell: 'admin',
    active: 'fleet',
    screen: 'EquipmentDetail',
  })
  // Anything else, the dashboard and the print page included, is replaced
  // by the first section (the header logo links to /dashboard).
  for (const url of [
    '/',
    '/dashboard',
    '/logs',
    '/inquiry',
    '/settings',
    '/movements/m1',
    '/movements/new',
    '/print/export',
    '/unknown',
  ])
    assert.deepEqual(
      after(state, url),
      { shell: 'admin', redirect: '/equipment' },
      url,
    )
  // The admin home never renders without home.admin.
  assert.ok(!plan.pages.has('dashboard'))
})

test('movements.read scope all alone lands on the log', () => {
  const state = ready([['movements.read', 'all']])
  const plan = nav.planShell(state)
  assert.equal(plan.kind, 'admin')
  assert.equal(plan.landing, 'logs')
  assert.deepEqual(sorted(plan.pages), ['logs', 'movements/:id'])
  assert.deepEqual(menu(state), [{ key: 'logs' }])
  assert.equal(after(state, '/movements/m1').screen, 'MovementDetail(back)')
  assert.deepEqual(after(state, '/equipment'), {
    shell: 'admin',
    redirect: '/logs',
  })
  // With the export key the print page opens too.
  const exporting = ready([
    ['movements.read', 'all'],
    ['movements.export', 'all'],
  ])
  assert.deepEqual(sorted(nav.planShell(exporting).pages), [
    'logs',
    'movements/:id',
    'print/export',
  ])
  assert.deepEqual(after(exporting, '/print/export'), {
    shell: 'print',
    screen: 'PrintExport',
  })
})

test('reports.view alone opens no section since the reports are gone', () => {
  // 2026-11-07 (owner, «شيل صفحات التقارير كلها»).
  for (const scope of ['own', 'companies', 'site', 'workshop', 'all'])
    assert.equal(nav.planShell(ready([['reports.view', scope]])).kind, 'none')
})

test('the landing is the first passing section in menu order', () => {
  const state = ready([
    ['drivers.read', 'all'],
    ['inquiry.view', 'all'],
  ])
  const plan = nav.planShell(state)
  assert.equal(plan.kind, 'admin')
  assert.equal(plan.landing, 'inquiry')
  assert.deepEqual(menu(state), [{ key: 'inquiry' }, { key: 'drivers' }])
  assert.deepEqual(sorted(plan.pages), ['drivers', 'drivers/:id', 'inquiry'])
  assert.deepEqual(after(state, '/'), {
    shell: 'admin',
    redirect: '/inquiry',
  })
  assert.equal(after(state, '/drivers/d1').screen, 'DriverDetail')
  // Every section can be the landing, in NAV_ENTRIES order.
  const landings = []
  for (const entry of nav.NAV_ENTRIES) {
    // A hidden entry (URL only) is never a landing.
    if (entry.key === 'dashboard' || entry.hidden) continue
    const gate = (entry.children ?? [entry])[0].requires[0]
    const own = nav.planShell(ready([[gate.key, gate.scopes?.[0] ?? 'all']]))
    assert.equal(own.kind, 'admin', entry.key)
    landings.push(own.landing)
  }
  assert.deepEqual(landings, [
    'logs',
    'inquiry',
    // 0251: the foremen's «ساعات التشغيل» (/hours) on hours.foreman_entry.
    'hours',
    'equipment',
    // «العملاء» (2026-12-05): its key lands on its first page, «الشركات»
    // (the two were top-level entries, «المشاريع» first).
    'companies',
    'lessors',
    'purchasing/orders',
    // «الفواتير» (2026-12-13) sits between `purchasing` and `sales`: its
    // first child is on sales.view, so its key lands on «فواتير المبيعات»,
    // the landing of sales.view since 0236 (no landing changed).
    'sales/invoices',
    // Sales (0169; since 2026-12-07 «عروض الاسعار» is its one listed page
    // and the landing, «عقود التاجير» being under «العمليات والتشغيل»;
    // since 0236 «فواتير المبيعات» is listed first and lands).
    'sales/invoices',
    // «العمليات والتشغيل» (2026-12-05) is on sales.view too and sits after
    // `sales`, so its key lands there as well: never a landing itself.
    // 0266 «استخراج كروت الساعات» is its last page since 2026-12-21 (its
    // own key's landing is checked below).
    'sales/invoices',
    'drivers',
    // «المستخدمون» is a hidden entry since 2026-12-05 (skipped above): its
    // key lands on the Settings hub, checked below.
    // Listed since 2026-11-24 (owner «اضف ادارة الاقساط للسايدبار»).
    'installments',
    // 0276: «مديونيات العملاء» (/receivables) on receivables.view.
    'receivables',
    'settings',
  ])
  // timesheets.extract alone: «العمليات والتشغيل» opens with that one page,
  // and the user lands on it, as when it was an item of its own.
  const extractOnly = ready([['timesheets.extract', 'all']])
  assert.equal(nav.planShell(extractOnly).landing, 'timesheet-extract')
  assert.deepEqual(menu(extractOnly), [
    { key: 'operations', children: ['timesheet-extract'] },
  ])
  // users.manage alone: the Settings hub, whose first card is «المستخدمون»
  // (the `settings` entry passes on users.manage); the page still opens.
  const usersOnly = nav.planShell(ready([['users.manage', 'all']]))
  assert.equal(usersOnly.landing, 'settings')
  assert.ok(usersOnly.pages.has('users'))
  assert.ok(usersOnly.pages.has('users/:id'))
})

test('a key that opens no section is still the no-permissions page', () => {
  // The log needs a site / workshop / all / companies read scope, as in the
  // sidebar (`companies` opens it since 2026-10-28).
  for (const entries of [
    [['movements.read', 'own']],
    [['users.read', 'all']],
    [['movements.export', 'all']],
    [['movements.site.create', 'all']],
  ]) {
    const plan = nav.planShell(ready(entries))
    assert.equal(plan.kind, 'none', JSON.stringify(entries))
    assert.equal(plan.pages.size, 0)
    assert.deepEqual(after(ready(entries), '/logs'), { shell: 'none' })
  }
})

test('a field home keeps precedence and opens the sections it passes', () => {
  // 2026-10-28: the field shell has the sidebar and opens every admin-shell
  // page its permissions pass; its home stays the field home.
  const state = ready([
    ['home.foreman', 'own'],
    ['equipment.read', 'all'],
    ['inquiry.view', 'all'],
  ])
  const plan = nav.planShell(state)
  assert.equal(plan.kind, 'foreman')
  assert.equal(plan.landing, 'dashboard')
  assert.deepEqual(sorted(plan.pages), [
    'dashboard',
    'equipment',
    'equipment/:id',
    'fleet',
    'inquiry',
  ])
  assert.deepEqual(menu(state), [
    { key: 'dashboard' },
    { key: 'inquiry' },
    { key: 'fleet', children: ['equipment'] },
  ])
  assert.deepEqual(after(state, '/equipment'), {
    shell: 'foreman',
    active: 'fleet',
    screen: 'AdminEquipment',
  })
  assert.deepEqual(after(state, '/equipment/e1'), {
    shell: 'foreman',
    active: 'fleet',
    screen: 'EquipmentDetail',
  })
  // A page its permissions do not open still renders its home.
  for (const url of ['/', '/dashboard', '/logs', '/settings', '/unknown'])
    assert.deepEqual(
      after(state, url),
      { shell: 'foreman', active: 'dashboard', screen: 'Home' },
      url,
    )
  const workshop = ready([
    ['home.workshop', 'workshop'],
    ['drivers.read', 'all'],
  ])
  assert.equal(nav.planShell(workshop).kind, 'workshop')
  assert.deepEqual(menu(workshop), [{ key: 'dashboard' }, { key: 'drivers' }])
  assert.deepEqual(after(workshop, '/drivers'), {
    shell: 'workshop',
    active: 'drivers',
    screen: 'AdminDrivers',
  })
  // Every page a field shell opens is a page the admin shell renders, and
  // the sidebar never lists a page the shell refuses.
  for (const entries of [
    [['home.foreman', 'own']],
    [['home.workshop', 'all']],
    [...LEGACY.get('admin')].filter(([key]) => key !== 'home.admin'),
  ]) {
    const fieldState = ready(
      entries.some(([key]) => key.startsWith('home.'))
        ? entries
        : [['home.foreman', 'own'], ...entries],
    )
    const fieldPlan = nav.planShell(fieldState)
    assert.ok(['foreman', 'workshop'].includes(fieldPlan.kind))
    for (const page of fieldPlan.pages)
      assert.ok(
        nav.SHELL_PAGES.admin.includes(page) || page === 'print/export',
        page,
      )
    for (const item of menu(fieldState)) {
      assert.ok(fieldPlan.pages.has(item.key), item.key)
      for (const child of item.children ?? [])
        assert.ok(fieldPlan.pages.has(child), child)
    }
  }
  // With the admin's keys but a field home instead of home.admin: the same
  // pages and the same menu as the admin shell.
  const adminKeys = [...LEGACY.get('admin')].filter(
    ([key]) => key !== 'home.admin',
  )
  const fieldAdmin = ready([['home.workshop', 'all'], ...adminKeys])
  assert.deepEqual(
    sorted(nav.planShell(fieldAdmin).pages),
    sorted(nav.planShell(ready(LEGACY.get('admin'))).pages),
  )
  assert.deepEqual(menu(fieldAdmin), menu(ready(LEGACY.get('admin'))))
})

// --- The gate table -----------------------------------------------------------

const ALL_PAGES = [
  ...new Set([
    ...nav.SHELL_PAGES.admin,
    ...nav.SHELL_PAGES.foreman,
    ...nav.SHELL_PAGES.workshop,
    'print/export',
  ]),
]

test('every routable page has a gate made of catalogue keys', () => {
  const catalogue = catalogueKeys()
  for (const page of ALL_PAGES)
    for (const gate of nav.pageGate(page))
      assert.ok(catalogue.has(gate.key), `${page}: ${gate.key}`)
  assert.deepEqual(plain(nav.pageGate('dashboard')), [
    { key: 'home.admin' },
    { key: 'home.foreman' },
    { key: 'home.workshop' },
  ])
  assert.deepEqual(Object.keys(nav.SHELL_PAGES), [
    'admin',
    'foreman',
    'workshop',
  ])
  // An unknown page is closed.
  assert.equal(nav.pageGate('nowhere').length, 1)
  assert.equal(nav.pageGate('nowhere')[0].key, '')
})

test('sidebar entries are guarded by the sidebar table itself', () => {
  for (const entry of nav.NAV_ENTRIES) {
    assert.equal(nav.pageGate(entry.key), entry.requires, entry.key)
    for (const child of entry.children ?? [])
      assert.equal(nav.pageGate(child.key), child.requires, child.key)
  }
})

test('the gates of the pages outside the sidebar', () => {
  const gate = (page) => plain(nav.pageGate(page))
  assert.deepEqual(gate('movements/:id'), [{ key: 'movements.read' }])
  assert.deepEqual(gate('equipment/:id'), [{ key: 'equipment.read' }])
  assert.deepEqual(gate('drivers/:id'), [{ key: 'drivers.read' }])
  assert.deepEqual(gate('users/:id'), [{ key: 'users.manage' }])
  assert.deepEqual(gate('inquiry'), [{ key: 'inquiry.view' }])
  assert.deepEqual(gate('movements/new'), [
    { key: 'movements.site.create' },
    { key: 'movements.workshop.create' },
  ])
  assert.deepEqual(gate('print/export'), [{ key: 'movements.export' }])
  assert.deepEqual(gate('settings/afaqy'), [{ key: 'settings.integrations' }])
  assert.deepEqual(gate('settings/roles'), [{ key: 'settings.roles' }])
  // 0177: the banks list follows the suppliers' edit key.
  assert.deepEqual(gate('settings/banks'), [{ key: 'lessors.edit' }])
  assert.deepEqual(gate('settings/equipment-types'), [
    { key: 'settings.equipment_types' },
  ])
  assert.deepEqual(gate('settings/workshop-opening-balance'), [
    { key: 'movements.import' },
  ])
  assert.deepEqual(gate('settings'), [
    { key: 'settings.equipment_types' },
    { key: 'settings.integrations' },
    { key: 'settings.roles' },
    // 0197: «اضافة زيارة كاملة» is a card of the Settings hub.
    { key: 'movements.site.add_past_visit' },
    // 0212: «اسناد الشركات والمشاريع» is a card of the hub too.
    { key: 'users.manage' },
    { key: 'users.assignments' },
    // 2026-12-10: the extraction page is a card of the hub.
    { key: 'extracting.view' },
  ])
  assert.deepEqual(gate('settings/extracting'), [{ key: 'extracting.view' }])
  assert.deepEqual(gate('settings/assignments'), [
    { key: 'users.manage' },
    { key: 'users.assignments' },
  ])
  // A detail page with only the settings key it needs.
  const afaqy = nav.planShell(
    ready([
      ['home.admin', 'all'],
      ['settings.integrations', 'all'],
    ]),
  )
  assert.deepEqual(sorted(afaqy.pages), [
    'dashboard',
    'settings',
    'settings/afaqy',
  ])
})

test('routePageOf reads the URL as the old router did', () => {
  const page = (url) => nav.routePageOf(url.split('/').filter(Boolean))
  assert.equal(page('/'), 'dashboard')
  assert.equal(page('/movements'), 'dashboard')
  assert.equal(page('/movements/new'), 'movements/new')
  assert.equal(page('/movements/abc'), 'movements/:id')
  assert.equal(page('/equipment'), 'equipment')
  assert.equal(page('/equipment/abc'), 'equipment/:id')
  assert.equal(page('/reports'), 'dashboard')
  assert.equal(page('/reports/entries/all'), 'dashboard')
  assert.equal(page('/settings/roles/x'), 'settings/roles')
  assert.equal(page('/settings/afaqy'), 'settings/afaqy')
  assert.equal(page('/settings/afaqy/x'), 'settings')
  assert.equal(page('/settings/banks'), 'settings/banks')
  assert.equal(page('/print/export'), 'print/export')
  assert.equal(page('/print'), 'dashboard')
  assert.equal(page('/ui-kit'), 'dashboard')
  assert.equal(page('/toString'), 'dashboard')
})

// --- Wiring -------------------------------------------------------------------

const APP = read('src', 'App.tsx')
const content = APP.slice(APP.indexOf('function AppContent()'))

test('App.tsx picks the shell with planShell and guards with its pages', () => {
  assert.match(
    content,
    /planShell\(\{ status: permissionStatus, permissions \}\)/,
  )
  assert.match(content, /const requested = routePageOf\(segments\)/)
  assert.match(
    content,
    /const page: RoutePage = shell\.pages\.has\(requested\) \? requested : shell\.landing/,
  )
  // No shell branches on the role any more.
  assert.doesNotMatch(content, /profile\.role ===|profile\.role !==/)
  assert.doesNotMatch(content, /ADMIN_PAGES|MONITOR_NAV_PAGES|WORKER_NAV_PAGES/)
  assert.doesNotMatch(content, /minimal|MINIMAL/)
  // The shells, in order, and fail closed before the one shell tree (every
  // kind with a sidebar since 2026-10-28).
  const order = [
    "if (requested === 'print/export' && shell.pages.has('print/export'))",
    "if (shell.kind === 'unavailable' || shell.kind === 'pending')",
    "if (shell.kind === 'none')",
    "const shellKind: 'admin' | 'foreman' | 'workshop' = shell.kind",
    "const fieldHome = shellKind === 'foreman' || shellKind === 'workshop'",
  ].map((marker) => content.indexOf(marker))
  for (const index of order) assert.ok(index > 0)
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  )
  assert.match(
    content,
    /<NoPermissionsPage onSignOut=\{\(\) => void signOut\(\)\} \/>/,
  )
  // Roles stage 4a: the failed load shows the load error with a retry
  // (reload of the permissions) and sign-out, never a role-based guess.
  const unavailable = content.slice(
    content.indexOf(
      "if (shell.kind === 'unavailable' || shell.kind === 'pending')",
    ),
    content.indexOf("if (shell.kind === 'none')"),
  )
  assert.match(unavailable, /t\('permissionsLoadError'\)/)
  assert.match(unavailable, /onClick=\{\(\) => void reloadPermissions\(\)\}/)
  assert.match(unavailable, /onClick=\{\(\) => void signOut\(\)\}/)
  assert.match(content, /reload: reloadPermissions,/)
  // Every account waits for its permissions on the bootstrap spinner.
  assert.match(
    content,
    /const waitingForPermissions =\s*Boolean\(profile\) && !profileLoadError && shell\.kind === 'pending'/,
  )
  assert.doesNotMatch(content, /profile\??\.role/)
})

test('App.tsx replaces a URL the dashboard-less admin shell does not open', () => {
  assert.match(
    content,
    /const landingRedirect =\s*profile && !shell\.pages\.has\(requested\)\s*\? shell\.landing !== 'dashboard'\s*\? `\/\$\{shell\.landing\}`\s*: null\s*: null/,
  )
  assert.match(
    content,
    /useEffect\(\(\) => \{\s*if \(landingRedirect\) router\.replace\(landingRedirect\)\s*\}, \[landingRedirect, router\]\)/,
  )
  // The shell shows the route placeholder until the URL matches.
  const admin = content.slice(
    content.indexOf(
      "const shellKind: 'admin' | 'foreman' | 'workshop' = shell.kind",
    ),
  )
  assert.match(
    admin,
    /\{landingRedirect \? \(\s*<RouteFallback \/>\s*\) : page === 'movements\/new'/,
  )
  assert.equal(content.split('landingRedirect').length, 6)
  // The admin home chunk is warmed only for a shell that has it.
  assert.match(
    APP,
    /if \(kind === 'admin'\) return landing === 'dashboard' \? 'admin-home' : null/,
  )
})

test('App.tsx renders each screen behind its page', () => {
  const pairs = [
    [/page === 'movements\/new' \? \(\s*<MovementCreate/g, 1],
    [/page === 'movements\/:id' \? \(\s*<MovementDetail/g, 1],
    [/page === 'equipment\/:id' \? \(\s*<EquipmentDetail/g, 1],
    [/page === 'drivers\/:id' \? \(\s*<DriverDetail/g, 1],
    [/page === 'users\/:id' \? \(\s*<UserDetail/g, 1],
    [/page === 'settings\/roles' && <RolesSettings \/>/g, 1],
  ]
  for (const [re, count] of pairs)
    assert.equal(content.match(re)?.length, count, String(re))
  // The home: the field HomeScreen for a field shell, else the admin home.
  assert.match(
    content,
    /page === 'dashboard' && fieldHome && \(\s*<HomeScreen\b/,
  )
  assert.match(
    content,
    /page === 'dashboard' && !fieldHome && \(\s*<AdminHomeScreen\b/,
  )
  assert.equal(content.match(/<HomeScreen\b/g).length, 1)
  assert.equal(content.match(/<AdminHomeScreen\b/g).length, 1)
  // A field home keeps its way back from the movement pages: since
  // 2026-11-07 the one back rule, falling back to the home (the log for the
  // admin shell).
  assert.match(
    content,
    /onClose=\{goBackTo\(fieldHome \? '\/dashboard' : '\/logs'\)\}/,
  )
  assert.match(
    content,
    /onBack=\{goBackTo\(fieldHome \? '\/dashboard' : '\/logs'\)\}/,
  )
  const components = {
    logs: 'LogsScreen',
    inquiry: 'EquipmentInquiryScreen',
    equipment: 'AdminEquipment',
    projects: 'AdminProjects',
    companies: 'AdminCompanies',
    lessors: 'AdminLessors',
    drivers: 'AdminDrivers',
    users: 'AdminUsers',
    'movement-import': 'MovementImport',
    // The rebuilt activity page (2026-11-02) replaced MovementActivity.
    activity: 'ActivityScreen',
  }
  for (const [page, component] of Object.entries(components))
    assert.match(
      content,
      new RegExp(`page === '${page}' &&[\\s(]*<${component}\\b`),
      page,
    )
  assert.match(
    content,
    /\(page === 'settings' \|\|\s*page === 'settings\/equipment-types' \|\|\s*page === 'settings\/workshop-opening-balance' \|\|\s*page === 'settings\/afaqy' \|\|\s*page === 'settings\/banks' \|\|\s*page === 'settings\/quotation-terms' \|\|\s*page === 'settings\/assignments' \|\|\s*page === 'settings\/document-types'\) && <AdminSettings \/>/,
  )
  // The admin home's shortcuts follow the pages they open.
  assert.match(
    content,
    /const canOpenEquipment = shell\.pages\.has\('equipment\/:id'\)/,
  )
  assert.match(
    content,
    /const canCreateMovement = shell\.pages\.has\('movements\/new'\)/,
  )
  assert.match(content, /onSelectEquipment=\{\s*canOpenEquipment/)
  assert.match(content, /onCreateMovement=\{\s*canCreateMovement/)
})

test('the field home receives its variant from the permission scope', () => {
  assert.match(content, /<HomeScreen\s+movementsScope=\{shell\.homeScope\}/)
  const home = read('src', 'screens', 'HomeScreen.tsx')
  assert.match(home, /movementsScope\?: HomeMovementsScope/)
  // wave 24: without the prop the home resolves the scope itself (the
  // permissions once ready, the narrowest list meanwhile; stage 4a).
  assert.match(
    home,
    /const scope =\s*movementsScope \?\? resolveHomeMovementsScope\(permissionState\)/,
  )
  // The home's own type (site_all since 2026-10-28: a foreman home that may
  // read more than its own rows).
  const homeSource = read('src', 'lib', 'homeScope.ts')
  assert.match(
    homeSource,
    /export type HomeMovementsScope =\s+\| 'all_contexts'\s+\| 'site_all'\s+\| 'workshop_all'\s+\| 'workshop'\s+\| 'own_site'/,
  )
  assert.match(
    read('src', 'lib', 'navPermissions.ts'),
    /export type ShellHomeScope =\s+\| 'all_contexts'\s+\| 'site_all'\s+\| 'workshop_all'\s+\| 'workshop'\s+\| 'own_site'/,
  )
})

test('the no-permissions copy exists in Arabic and English, without hamza', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = [
    ...source.matchAll(
      /\/\/ wave-23-shell — start([\s\S]*?)\/\/ wave-23-shell — end/g,
    ),
  ]
  assert.equal(blocks.length, 2)
  for (const [, block] of blocks) {
    assert.match(block, /noPermissionsTitle:/)
    assert.match(block, /noPermissionsBody:/)
  }
  assert.match(blocks[0][1], /لا توجد صلاحيات/)
  assert.doesNotMatch(blocks[0][1], /[أإآ]/)
})
