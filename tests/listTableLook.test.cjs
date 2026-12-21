const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Owner 2026-10-29: «ستايل الجدول في الدخوليات واوامر الشراء … ابغاها تكون
// معتمدة في باقي الجداول: المعدات، المشاريع، الشركات، الموردون، السائقون».
// 13 px rows with 8 px above and below, the secondary fact as a muted line
// under the identity, small status badges; the row icons stay.

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

const TABLES = [
  'src/screens/admin-home/LogsScreen.tsx',
  'src/screens/purchasing/SupplierPosListScreen.tsx',
  // The equipment list left this table look on 2026-11-28 for the approved
  // rows and cards (tests/equipmentListScreen.test.cjs).
  'src/screens/projects/ProjectsTable.tsx',
  'src/screens/companies/CompaniesTable.tsx',
  'src/screens/lessors/LessorsTable.tsx',
  'src/screens/drivers/DriversTable.tsx',
]

test('every main list table has the log / PO list row look', () => {
  for (const file of TABLES) {
    const source = read(file)
    assert.match(source, /cellTextClassName="text-\[13px\]"/, file)
    assert.match(source, /cellClassName="py-2"/, file)
  }
})

test('the secondary facts are muted lines under the identity', () => {
  const equipment = read('src/components/equipment/list/EquipmentListRows.tsx')
  assert.match(equipment, /\{row\.type\}/)
  assert.match(
    equipment,
    /<EquipmentStateBadge\s+size="sm"\s+state=\{row\.equipment_state\}\s+assetStatus=\{row\.status\}\s+className=\{className\}\s*\/>/,
  )
  // A long state wraps inside its column of the full row, never over the
  // owner beside it (owner 2026-12-21, a screenshot of the overlap).
  assert.match(
    equipment,
    /const STATE_WRAP = 'max-w-full !shrink !whitespace-normal'/,
  )
  assert.match(
    equipment,
    /<span className="min-w-0">\s*<StateCell row=\{row\} wrap \/>/,
  )
  assert.doesNotMatch(equipment, /` - \$\{row\.lessor\.name\}`/)

  const drivers = read('src/screens/drivers/DriversTable.tsx')
  assert.doesNotMatch(drivers, /key: 'name_en',/)
  assert.match(drivers, /\{row\.name_en\}/)

  const lessors = read('src/screens/lessors/LessorsTable.tsx')
  // Owner 2026-10-31: the contact person is a column of its own again, right
  // after the name, not sortable.
  assert.match(lessors, /key: 'contact_person',/)
  assert.match(lessors, /header: t\('contactPerson'\)/)
  assert.doesNotMatch(
    lessors,
    /<span className="text-xs text-muted">\{row\.contact_person\}/,
  )

  // The row actions stay icon buttons (owner: «الازرار تبقى ايقونات»).
  for (const file of TABLES.slice(2))
    assert.match(read(file), /<IconButton/, file)
})
