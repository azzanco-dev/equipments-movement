// A site can hide sections (owner 2026-12-28, «المفتاح»): the Takween site
// sets NEXT_PUBLIC_HIDDEN_SECTIONS in its own Vercel project; ours sets
// nothing. A hidden section's keys are dropped for everyone, the admin too,
// so the menu, the page guards and the in-page pieces follow on their own.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
function load(name) {
  const code = ts.transpileModule(read('src', 'lib', `${name}.ts`), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, Map, Set, Array, Object })
  return exports
}
const plain = (value) => JSON.parse(JSON.stringify(value))
const sections = load('siteSections')
const nav = load('navPermissions')

// The 69 keys of the permissions catalogue (all of them, as the admin holds).
const ALL_KEYS = [
  'companies_projects.edit', 'companies_projects.read', 'drivers.create',
  'drivers.delete', 'drivers.edit', 'drivers.import', 'drivers.quick_create',
  'drivers.read', 'equipment.change_code', 'equipment.create',
  'equipment.delete', 'equipment.documents.manage', 'equipment.documents.view',
  'equipment.edit', 'equipment.import', 'equipment.location.view',
  'equipment.photos.manage', 'equipment.quick_create', 'equipment.read',
  'equipment.tracker_link', 'extracting.view', 'home.admin', 'home.foreman',
  'home.workshop', 'hours.approve', 'hours.foreman_entry', 'hours.manage',
  'inquiry.view', 'installments.manage', 'installments.view', 'lessors.edit',
  'lessors.quick_create', 'lessors.read', 'movements.activity',
  'movements.edit_delete', 'movements.exit_cross_context', 'movements.export',
  'movements.import', 'movements.notify_foreman', 'movements.photos.delete_any',
  'movements.photos.manage', 'movements.read', 'movements.site.add_past_visit',
  'movements.site.contractor_code', 'movements.site.create',
  'movements.site.driver_change', 'movements.workshop.classify',
  'movements.workshop.create', 'purchasing.approve', 'purchasing.manage',
  'purchasing.view', 'receivables.manage', 'receivables.payments',
  'receivables.tab.clients', 'receivables.tab.invoices',
  'receivables.tab.overview', 'receivables.tab.payments',
  'receivables.view', 'sales.approve', 'sales.manage',
  'sales.quotations.approve', 'sales.view', 'settings.equipment_types',
  'settings.integrations', 'settings.roles', 'timesheets.extract',
  'users.assignments', 'users.manage', 'users.read',
]
// The list the owner confirmed for Takween on 2026-12-28; the equipment
// documents came back the next day (he wants the documents list there).
const TAKWEEN =
  'purchasing,sales,hours,receivables,installments,extracting,activity'

const adminMap = () => new Map(ALL_KEYS.map((key) => [key, 'all']))
const stateOf = (raw) => ({
  status: 'ready',
  permissions: sections.withoutHiddenKeys(
    adminMap(),
    sections.hiddenPermissionKeys(raw),
  ),
})
const menu = (state) =>
  plain(nav.visibleNavItems(state, nav.planShell(state).pages))

test('every key a section names is a key of the catalogue', () => {
  for (const [name, keys] of Object.entries(sections.SITE_SECTIONS))
    for (const key of keys)
      assert.ok(ALL_KEYS.includes(key), `${name}: ${key}`)
})

test('the setting: known names only, any case and spacing, never a grant', () => {
  assert.deepEqual(plain(sections.hiddenSectionsOf(undefined)), [])
  assert.deepEqual(plain(sections.hiddenSectionsOf('')), [])
  assert.deepEqual(
    plain(sections.hiddenSectionsOf(' Sales , nonsense,,purchasing,sales ')),
    ['sales', 'purchasing'],
  )
  // A misspelt name hides nothing and shows nothing extra.
  assert.equal(sections.hiddenPermissionKeys('purchase,toString,__proto__').size, 0)
  // Only keys the user holds can come out; nothing is ever added.
  const map = new Map([['equipment.read', 'all']])
  const out = sections.withoutHiddenKeys(map, sections.hiddenPermissionKeys(TAKWEEN))
  assert.deepEqual([...out], [['equipment.read', 'all']])
})

test('our site (no setting) keeps the admin menu exactly as it is', () => {
  const full = { status: 'ready', permissions: adminMap() }
  assert.equal(sections.withoutHiddenKeys(full.permissions, new Set()), full.permissions)
  assert.deepEqual(menu(stateOf(undefined)), menu(full))
})

test('Takween: the admin sees the kept sections only', () => {
  const state = stateOf(TAKWEEN)
  assert.deepEqual(
    menu(state).map((item) => item.key),
    ['dashboard', 'logs', 'inquiry', 'fleet', 'clients', 'lessors', 'drivers', 'settings'],
  )
  const fleet = menu(state).find((item) => item.key === 'fleet')
  assert.deepEqual(fleet.children, ['equipment', 'equipment/documents'])
  const pages = nav.planShell(state).pages
  assert.equal(nav.planShell(state).kind, 'admin')
  for (const page of [
    'purchasing/orders', 'purchasing/:id', 'purchasing/invoices',
    'sales/quotations', 'sales/:id', 'sales/cards/:id', 'sales/invoices',
    'operations/cards', 'operations/contracts', 'operations/hours',
    'timesheet-extract', 'hours', 'receivables', 'receivables/:id',
    'installments', 'installments/:id', 'settings/quotation-terms',
    'settings/extracting', 'activity',
  ])
    assert.ok(!pages.has(page), page)
  for (const page of [
    'dashboard', 'logs', 'inquiry', 'equipment', 'equipment/:id',
    'equipment/documents', 'settings/document-types', 'companies',
    'projects', 'lessors', 'drivers', 'drivers/:id', 'users', 'settings',
    'settings/roles', 'settings/equipment-types', 'movements/new', 'movements/:id',
  ])
    assert.ok(pages.has(page), page)
})

test('the provider drops the hidden keys from the loaded map', () => {
  const source = read('src', 'auth', 'PermissionsContext.tsx')
  assert.match(source, /hiddenPermissionKeys\(\s*process\.env\.NEXT_PUBLIC_HIDDEN_SECTIONS,?\s*\)/)
  assert.match(
    source,
    /map: withoutHiddenKeys\(\s*toPermissionMap\(data as CurrentPermission\[\] \| null\),\s*HIDDEN_PERMISSION_KEYS,?\s*\)/,
  )
})

test('the movement edit asks about a PO only for its readers', () => {
  const source = read('src', 'screens', 'MovementDetail.tsx')
  assert.match(
    source,
    /seesVisitOrders =\s*permissionState\.can\('purchasing\.view'\) \|\| permissionState\.can\('sales\.view'\)/,
  )
  assert.match(source, /poEntryId=\{seesVisitOrders \? movementPoEntryId\(/)
})
