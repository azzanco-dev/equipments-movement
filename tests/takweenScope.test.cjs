// Migration 0226 (owner 2026-12-07): an account of the equipment owner «تكوين»
// sees only the movements of Takween-owned equipment. A new scope `takween`
// of `movements.read` (RLS limits the rows); the role holds movements.read
// = takween, movements.export, inquiry.view and equipment.read, no home key.
// The equipment list, the unit page, the inquiry and the general search show
// Takween units only — a SCREEN restriction decided by the scope
// (`equipmentOwnerLock`), never by a role name.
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

const nav = loadLib('navPermissions')
const ownerScope = loadLib('ownerScope')
const permissions = loadLib('permissions')
const logsTabs = loadLib('logsTabs')

const ready = (entries) => ({ status: 'ready', permissions: new Map(entries) })
const sorted = (set) => [...set].sort()

const TAKWEEN_ROLE = [
  ['movements.read', 'takween'],
  ['movements.export', 'all'],
  ['inquiry.view', 'all'],
  ['equipment.read', 'all'],
]

test('the scope is known to the client', () => {
  assert.ok(permissions.PERMISSION_SCOPES.includes('takween'))
  assert.equal(permissions.isPermissionScope('takween'), true)
  // A `current_permissions()` row with it is kept, not dropped.
  const map = permissions.toPermissionMap([
    { permission_key: 'movements.read', scope: 'takween' },
  ])
  assert.equal(map.get('movements.read'), 'takween')
})

test('equipmentOwnerLock follows the movements.read scope only', () => {
  const lock = (entries) => ownerScope.equipmentOwnerLock(new Map(entries))
  assert.equal(lock(TAKWEEN_ROLE), 'takween')
  assert.equal(lock([['movements.read', 'takween']]), 'takween')
  for (const scope of ['all', 'site', 'workshop', 'companies', 'own'])
    assert.equal(lock([['movements.read', scope]]), null, scope)
  // Another key with that value never locks; no permissions, no lock.
  assert.equal(lock([['equipment.read', 'takween']]), null)
  assert.equal(lock([]), null)
})

test('the Takween role gets the admin shell without a home, landing on the log', () => {
  const plan = nav.planShell(ready(TAKWEEN_ROLE))
  assert.equal(plan.kind, 'admin')
  assert.equal(plan.landing, 'logs')
  assert.equal(plan.externalLanding, undefined)
  assert.deepEqual(sorted(plan.pages), [
    'equipment',
    'equipment/:id',
    'inquiry',
    'logs',
    'movements/:id',
    'print/export',
  ])
  assert.equal(plan.pages.has('dashboard'), false)
  // The sidebar lists the log, the inquiry and the equipment, nothing else.
  assert.deepEqual(
    [
      ...nav
        .visibleNavItems(ready(TAKWEEN_ROLE), plan.pages)
        .map((item) => item.key),
    ],
    ['logs', 'inquiry', 'equipment'],
  )
})

test('the log gate accepts takween; the movement page accepts any read scope', () => {
  const perms = new Map([['movements.read', 'takween']])
  assert.equal(nav.canOpenPage(perms, 'logs'), true)
  assert.equal(nav.canOpenPage(perms, 'movements/:id'), true)
  // `own` still does not open the log.
  assert.equal(
    nav.canOpenPage(new Map([['movements.read', 'own']]), 'logs'),
    false,
  )
})

test('the log offers the three tabs to takween', () => {
  assert.deepEqual(
    [...logsTabs.logsTabsForScope('takween')],
    ['site', 'workshop', 'all'],
  )
})

test('the scope label exists in both languages', () => {
  assert.match(
    read('src', 'lib', 'rolesAdmin.ts'),
    /takween: 'permissionScopeTakween'/,
  )
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /permissionScopeTakween: 'معدات تكوين'/)
  assert.match(translations, /permissionScopeTakween: 'Takween equipment'/)
  assert.doesNotMatch('معدات تكوين', /[أإآ]/)
})

test('the equipment screens apply the lock server-side', () => {
  const LOCK = /\.eq\('ownership_status', ownerLock\)/g
  const count = (source) => (source.match(LOCK) ?? []).length

  const list = read('src', 'screens', 'equipment', 'EquipmentListScreen.tsx')
  assert.match(list, /equipmentOwnerLock\(permissions\.permissions\)/)
  // The rows (with their total) and the state counts.
  assert.ok(count(list) >= 2, 'list and counts')
  assert.match(list, /ownerLocked=\{ownerLock !== null\}/)
  const filters = read(
    'src',
    'components',
    'equipment',
    'list',
    'EquipmentListFilters.tsx',
  )
  assert.match(filters, /\{!ownerLocked && \(/)
  assert.match(
    filters,
    /!ownerLocked && value\.owners\.includes\(EXTERNAL_OWNER\)/,
  )

  const detail = read('src', 'screens', 'EquipmentDetail.tsx')
  assert.match(detail, /equipmentOwnerLock\(permissions\.permissions\)/)
  assert.match(detail, /equipmentQuery\.eq\('ownership_status', ownerLock\)/)

  const inquiry = read(
    'src',
    'screens',
    'inquiry',
    'EquipmentInquiryScreen.tsx',
  )
  assert.match(inquiry, /equipmentOwnerLock\(permissions\.permissions\)/)
  // The recent units, the direct and extra suggestions, the detail.
  assert.ok(count(inquiry) >= 4, 'inquiry reads')
  assert.match(inquiry, /shownRecent\.map/)

  const groups = loadLibWithStubs('globalSearch').GLOBAL_SEARCH_GROUPS
  const equipment = groups.find((group) => group.id === 'equipment')
  assert.equal(equipment.ownerColumn, 'ownership_status')
  for (const group of groups)
    if (group.id !== 'equipment') assert.equal(group.ownerColumn, undefined)
  const data = read('src', 'lib', 'globalSearchData.ts')
  assert.match(
    data,
    /if \(ownerLock && group\.ownerColumn\)\s+query = query\.eq\(group\.ownerColumn, ownerLock\)/,
  )
  const search = read('src', 'components', 'GlobalSearch.tsx')
  assert.match(search, /equipmentOwnerLock\(usePermissions\(\)\.permissions\)/)
  assert.match(search, /controller\.signal,\s+ownerLock,/)
})

/** globalSearch.ts imports the search helpers at runtime: stub them. */
function loadLibWithStubs(name) {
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
        if (request === '@/lib/search')
          return {
            COMPANY_PROJECT_SEARCH_FIELDS: [],
            DRIVER_SEARCH_FIELDS: [],
            EQUIPMENT_SEARCH_FIELDS: [],
            sanitizeSearchTerm: (value) => value,
          }
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}
