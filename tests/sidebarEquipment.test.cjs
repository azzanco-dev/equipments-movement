// «المعدات» is a parent with «قائمة المعدات» and «قائمة المستندات» (owner
// 2026-12-23, «بيصير تاب المعدات تحته اثنين, قائمة المعدات, قائمة
// المستندات»): the routes, the gates, one marked page at a time, the titles.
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
const nav = load('navPermissions')
const groups = load('navGroups')
const ready = (...keys) => ({
  status: 'ready',
  permissions: new Map(keys.map((key) => [key, 'all'])),
})
const menu = (state) => plain(nav.visibleNavItems(state, nav.planShell(state).pages))

test('the two pages under «المعدات», the documents on the documents key', () => {
  assert.deepEqual(menu(ready('equipment.read', 'equipment.documents.view')), [
    { key: 'fleet', children: ['equipment', 'equipment/documents'] },
  ])
  const without = ready('equipment.read')
  assert.deepEqual(menu(without), [{ key: 'fleet', children: ['equipment'] }])
  assert.ok(!nav.planShell(without).pages.has('equipment/documents'))
  // The documents key alone opens nothing, as on the unit page.
  assert.equal(nav.planShell(ready('equipment.documents.view')).kind, 'none')
  // The landing of equipment.read stays the list.
  assert.equal(nav.planShell(ready('equipment.read', 'equipment.documents.view')).landing, 'equipment')
})

test('/equipment/documents is the page, never a unit id', () => {
  assert.equal(nav.routePageOf(['equipment', 'documents']), 'equipment/documents')
  assert.equal(nav.routePageOf(['equipment']), 'equipment')
  assert.equal(nav.routePageOf(['fleet']), 'equipment')
  assert.equal(nav.routePageOf(['equipment', 'e1']), 'equipment/:id')
  assert.equal(nav.routePageOf(['equipment', 'e1', 'edit']), 'equipment/:id/edit')
  for (const page of ['equipment', 'equipment/documents', 'equipment/:id', 'equipment/new', 'equipment/:id/edit'])
    assert.equal(nav.navKeyOfPage(page), 'fleet', page)
})

test('one page of the tree is marked at a time', () => {
  const children = [{ key: 'equipment' }, { key: 'equipment/documents' }]
  const active = (pathname) => groups.activeNavChild(children, pathname)
  assert.equal(active('/equipment'), 'equipment')
  assert.equal(active('/equipment/e1'), 'equipment')
  assert.equal(active('/equipment/new'), 'equipment')
  assert.equal(active('/equipment/documents'), 'equipment/documents')
  assert.equal(active('/equipment-types'), null)
  assert.equal(active('/drivers'), null)
  assert.equal(groups.activeNavChild(undefined, '/equipment'), null)
})

test('the app: the owner’s names, the screen, the tab title', () => {
  const app = read('src', 'App.tsx')
  assert.match(app, /fleet: \{ label: 'equipment', icon: <Truck size=\{18\} \/> \}/)
  assert.match(app, /equipment: 'navEquipmentList',\n\s+'equipment\/documents': 'navEquipmentDocuments',/)
  assert.match(app, /\{page === 'equipment\/documents' && <EquipmentDocumentsScreen \/>\}/)
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /navEquipmentList: 'قائمة المعدات'/)
  assert.match(translations, /navEquipmentDocuments: 'قائمة المستندات'/)
  assert.match(
    read('src', 'lib', 'pageTitle.ts'),
    /'equipment\/documents': \{\n\s+kind: 'sub',\n\s+name: 'navEquipmentDocuments',\n\s+section: 'equipment',/,
  )
})
