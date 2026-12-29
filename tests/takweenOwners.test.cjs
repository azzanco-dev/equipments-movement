// The takween branch (owner 2026-12-29, «شيل اي ارتباط بالعزاني او F او B
// ماعدا الي في الشركات»): a unit here is Takween's own or a supplier's, and
// nothing a user can reach offers another owner. A merge from main that brings
// one back fails here. See docs/features/takween-branch.md.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const XLSX = require('xlsx')

const ROOT = path.join(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8')
// The history in the comments may name the other owners.
const code = (file) =>
  read(file)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

/** Loads a source module with its real `@/` imports; other packages but zod
 *  and xlsx are stubbed. */
function load(file, cache = new Map()) {
  const resolved = [file, `${file}.ts`, `${file}.tsx`].find(
    (name) => fs.existsSync(name) && fs.statSync(name).isFile(),
  )
  assert.ok(resolved, file)
  if (cache.has(resolved)) return cache.get(resolved)
  const exports = {}
  cache.set(resolved, exports)
  const code = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  vm.runInNewContext(
    code,
    {
      exports,
      React: { createElement: () => null },
      require(request) {
        if (request.startsWith('@/'))
          return load(path.join(SRC, request.slice(2)), cache)
        if (request.startsWith('.'))
          return load(path.join(path.dirname(resolved), request), cache)
        if (request === 'zod') return require('zod')
        if (request === 'xlsx') return XLSX
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: resolved },
  )
  return exports
}
const lib = (name) => load(path.join(SRC, 'lib', name))

const TWO = ['takween', 'external_supplier']
const OWN = ['takween']

test('the option lists hold the two owners only', () => {
  const stats = lib('adminHomeStats')
  assert.deepEqual(plain(stats.ALL_OWNERS), TWO)
  const list = load(
    path.join(SRC, 'components', 'equipment', 'list', 'equipmentListState'),
  )
  assert.deepEqual(plain(list.LIST_OWNERS), TWO)
  // «مالك اخر» has no documents.
  assert.deepEqual(plain(lib('equipmentDocumentList').DOCUMENT_OWNERS), OWN)

  const configs = lib('listConfigs')
  const owners = (config, key) => {
    const field = config.filterFields.find((item) => item.key === key)
    return plain(field.options.map((option) => [option.value, option.labelI18n]))
  }
  for (const options of [
    owners(configs.equipmentListConfig, 'ownership_status'),
    owners(configs.logsListConfig, 'equipment_ownership_status'),
    owners(
      lib('visitsList').adminVisitsListConfig,
      'equipment_ownership_status',
    ),
  ]) {
    assert.deepEqual(
      options.map(([value]) => value),
      TWO,
    )
    assert.equal(options[0][1], 'adminHomeOwnerTakween')
  }
})

test('the forms and the home blocks name no other owner', () => {
  for (const file of [
    'components/equipment/form/EquipmentFormCards.tsx',
    'components/movement/EquipmentStep.tsx',
    'components/admin-home/KpiStrip.tsx',
    'components/admin-home/AvailableCard.tsx',
    'components/admin-home/WorkshopCard.tsx',
    'components/admin-home/WorkshopPurposeCard.tsx',
    'components/admin-home/AttentionSection.tsx',
  ])
    assert.doesNotMatch(
      code(file),
      /'(alazani|third_party_f|third_party_partnership_b)'|t\('ownership(Alazani|ThirdParty)|t\('homeV2AlazaniOnly/,
      file,
    )
  for (const file of [
    'components/equipment/form/EquipmentFormCards.tsx',
    'components/movement/EquipmentStep.tsx',
  ])
    assert.match(
      read(file),
      /value: 'takween', label: t\('adminHomeOwnerTakween'\) \},\s*\{\s*value: 'external_supplier',/,
      file,
    )
})

test('takween is owned, and only TK suggests it', () => {
  const ownership = lib('equipmentOwnership')
  assert.equal(ownership.isOwnedEquipment('takween'), true)
  assert.equal(ownership.isOwnedEquipment('external_supplier'), false)
  assert.equal(lib('adminHomeStats').isOwnedOwner('takween'), true)
  assert.equal(ownership.inferOwnershipFromCode('tk12'), 'takween')
  for (const code of ['A1', 'F1', 'B1', 'U001', 'T1'])
    assert.equal(ownership.inferOwnershipFromCode(code), 'external_supplier')
})

test('the defaults are takween', () => {
  assert.equal(
    lib('equipmentForm').EMPTY_EQUIPMENT_FORM.ownership_status,
    'takween',
  )
  const stats = lib('adminHomeStats')
  for (const name of [
    'DEFAULT_HOME_OWNERS',
    'ADMIN_HOME_OWNERS',
    'FLEET_FILTER_OWNERS',
  ])
    assert.deepEqual(plain(stats[name]), OWN, name)
  assert.deepEqual(plain(stats.homeOwnerArgument([])), OWN)
  assert.deepEqual(plain(stats.fleetOwnerArgument([])), OWN)
  const list = load(
    path.join(SRC, 'components', 'equipment', 'list', 'equipmentListState'),
  )
  assert.equal(list.DEFAULT_OFFICER_OWNER_FILTER.value, 'takween')
})

test('the import: a blank owner is takween, the removed owners are refused', () => {
  const excel = lib('excel')
  const t = (key) => key
  const sheet = (owner) => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.json_to_sheet([
        { equipmentCode: 'TK1', equipmentType: 'Crane', ownershipStatus: owner },
      ]),
      'Sheet1',
    )
    return XLSX.write(book, { type: 'array', bookType: 'xlsx' })
  }
  const row = (owner) => plain(excel.parseEquipmentExcel(sheet(owner), t))[0]
  for (const [owner, value] of [
    ['', 'takween'],
    ['تكوين', 'takween'],
    ['Takween', 'takween'],
    ['مالك اخر', 'external_supplier'],
    ['مالك آخر', 'external_supplier'],
  ]) {
    assert.equal(row(owner).ownership_status, value, owner)
    assert.deepEqual(row(owner)._errors, [], owner)
  }
  for (const owner of ['العزاني', 'alazani', 'third_party_f', 'شراكة B'])
    assert.equal(row(owner)._errors.length, 1, owner)
  assert.match(
    read('lib/excel.ts'),
    /\[t\('ownershipStatus'\)\]: t\('adminHomeOwnerTakween'\)/,
  )
})
