const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// «ترقيم الشركة» (`contractor_equipment_code`) is READ in capitals
// everywhere, through ONE helper (owner 2026-12-08, «خلي عرض ترقيم الشركة في
// جميع انحاء الموقع toUpperCase()»). What is stored never changes. Static
// checks on the source text, no network.
const root = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name) {
  const file = path.join(root, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports, require) {${output}\n})`, vm.createContext({}), {
    filename: file,
  })(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const { displayCompanyNumber } = load('companyNumber')

test('the helper: trimmed, capitals, null for blank, Arabic unchanged', () => {
  assert.equal(displayCompanyNumber('cr-17'), 'CR-17')
  assert.equal(displayCompanyNumber('Nwh-12a'), 'NWH-12A')
  assert.equal(displayCompanyNumber('  k-12 '), 'K-12')
  assert.equal(displayCompanyNumber('CR-17'), 'CR-17')
  assert.equal(displayCompanyNumber(null), null)
  assert.equal(displayCompanyNumber(undefined), null)
  assert.equal(displayCompanyNumber(''), null)
  assert.equal(displayCompanyNumber('   '), null)
  assert.equal(displayCompanyNumber('ح-12'), 'ح-12')
  assert.equal(displayCompanyNumber('ح-12b'), 'ح-12B')
  assert.equal(displayCompanyNumber('١٢٣'), '١٢٣')
  // Plain toUpperCase, not the locale one (no Turkish dotted I).
  assert.equal(displayCompanyNumber('i-1'), 'I-1')
})

test('the helper has no runtime import and is plain toUpperCase', () => {
  const lib = read('src', 'lib', 'companyNumber.ts')
  assert.doesNotMatch(lib, /^import /m)
  assert.match(lib, /\.toUpperCase\(\)/)
  assert.doesNotMatch(lib, /toLocaleUpperCase/)
})

// Every place a person reads the number goes through the helper.
const DISPLAY_SITES = [
  ['src/components/sales/UnitIdentityCell.tsx', /const text = displayCompanyNumber\(value\)/],
  ['src/components/home/HomeMovementsCard.tsx', /displayCompanyNumber\(log\.contractor_equipment_code\) \?\? '—'/],
  ['src/components/inquiry/InquiryJourney.tsx', /displayCompanyNumber\(\(entry \?\? exit\)\?\.contractor_equipment_code\)/],
  ['src/components/inquiry/InquiryNow.tsx', /displayCompanyNumber\(\s*open\.entry\?\.contractor_equipment_code,?\s*\)/],
  ['src/components/inquiry/InquiryNow.tsx', /displayCompanyNumber\(\s*entry\?\.contractor_equipment_code,?\s*\)/],
  ['src/components/inquiry/InquirySearch.tsx', /displayCompanyNumber\(suggestion\.matched_company_number\)/],
  ['src/components/movement/LastEntrySummary.tsx', /displayCompanyNumber\(contractorCode\) \?\? '—'/],
  ['src/components/visits/VisitsTable.tsx', /displayCompanyNumber\(visit\.contractor_equipment_code\)/],
  ['src/components/equipment/detail/UnitOverview.tsx', /displayCompanyNumber\(move\.contractor_equipment_code\)/],
  ['src/components/equipment/detail/UnitOverview.tsx', /displayCompanyNumber\(presence\.siteContractorEquipmentCode\)/],
  ['src/screens/MovementDetail.tsx', /const companyNumber = displayCompanyNumber\(log\.contractor_equipment_code\)/],
  ['src/screens/MovementDetail.tsx', /displayCompanyNumber\(\s*linkedLog\.contractor_equipment_code,?\s*\)/],
  ['src/screens/purchasing/SiteUnitsScreen.tsx', /displayCompanyNumber\(row\.contractor_equipment_code\)/],
  ['src/lib/activityLog.ts', /field === 'contractor_equipment_code'\)\s+return displayCompanyNumber\(value\)/],
  ['src/lib/excel.ts', /displayCompanyNumber\(log\.contractor_equipment_code\)/],
  ['src/lib/excel.ts', /displayCompanyNumber\(v\.contractor_equipment_code\)/],
  ['src/lib/movementExcel.ts', /displayCompanyNumber\(row\.contractor_equipment_code\)/],
  ['src/lib/visitsList.ts', /displayCompanyNumber\(row\.contractor_equipment_code\)/],
]

test('the display sites read the number through displayCompanyNumber', () => {
  for (const [file, pattern] of DISPLAY_SITES) {
    const source = read(...file.split('/'))
    assert.match(source, /import \{ displayCompanyNumber \} from '@\/lib\/companyNumber'/, file)
    assert.match(source, pattern, file)
  }
})

// The places that pass the number on to the shared chip (which capitalises).
test('the lists pass the number to the shared chip', () => {
  const chipUsers = [
    'src/components/sales/UnitWideCard.tsx',
    'src/screens/sales/ClientPoDetail.tsx',
    'src/screens/sales/EquipmentCardDetail.tsx',
    'src/components/operations/hours/HoursUnitRow.tsx',
    'src/components/operations/hours/HoursProjectsList.tsx',
  ]
  // The hours row shows it as the press-to-copy chip (2026-12-22).
  for (const file of chipUsers)
    assert.match(read(...file.split('/')), /<CompanyNumber(Copy)?Chip/, file)
  const identityUsers = [
    'src/components/operations/HoursUnitsList.tsx',
    'src/components/sales/OperationsCardsList.tsx',
    'src/components/sales/RentalUnitsList.tsx',
    'src/screens/sales/CardMonthsBatchScreen.tsx',
    'src/screens/sales/CardMonthsListScreen.tsx',
  ]
  for (const file of identityUsers)
    assert.match(read(...file.split('/')), /companyNumber[=:]\{?\s*row\.contractor_equipment_code/, file)
})

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'ui-kit') continue
      walk(full, out)
    } else if (/\.tsx?$/.test(entry.name)) out.push(full)
  }
  return out
}

const RAW_RENDER =
  /(?<!=)\{[\w.?!() ]*\.(contractor_equipment_code|matched_company_number|siteContractorEquipmentCode)(\s*\?\?\s*'[^']*')?\}/

test('the raw-render check catches the renders this change replaced', () => {
  for (const old of [
    "<bdi dir=\"ltr\">{(entry ?? exit)!.contractor_equipment_code}</bdi>",
    "{log.contractor_equipment_code ?? '—'}",
    '<bdi dir="ltr">{suggestion.matched_company_number}</bdi>',
    '{row.contractor_equipment_code}',
  ])
    assert.match(old, RAW_RENDER, old)
  assert.doesNotMatch('<CompanyNumberChip value={row.contractor_equipment_code} />', RAW_RENDER)
})

test('no raw render of the number is left in the screens or the exports', () => {
  const offenders = []
  for (const file of walk(path.join(root, 'src'))) {
    const source = fs.readFileSync(file, 'utf8')
    const rel = path.relative(root, file).replace(/\\/g, '/')
    // A JSX child that prints the stored value as it is (a prop such as
    // `value={row.contractor_equipment_code}` hands it to the chip or an
    // input, so `={…}` is not a render).
    if (RAW_RENDER.test(source))
      offenders.push(`${rel}: JSX child`)
    // An Excel column that writes the stored value as it is.
    if (/value: \(\w+\) => \w+\.contractor_equipment_code \?\? ''/.test(source))
      offenders.push(`${rel}: export column`)
  }
  assert.deepEqual(offenders, [])
})

test('the stored value is untouched: the forms and the import keep the typed text', () => {
  const form = read('src', 'components', 'EntryExitForm.tsx')
  assert.match(form, /payload\.contractor_equipment_code = contractorCode\.trim\(\)/)
  assert.doesNotMatch(form, /displayCompanyNumber/)
  for (const file of [
    'src/components/movement/MovementEditDialog.tsx',
    'src/lib/contractorCodeEdit.ts',
    'src/lib/movementAdmin.ts',
    'src/screens/MovementImport.tsx',
    'src/lib/pastVisit.ts',
    'src/lib/companyNumberSearch.ts',
  ])
    assert.doesNotMatch(read(...file.split('/')), /displayCompanyNumber/, file)
  // The edit dialog of the movement page opens on the stored value.
  assert.match(
    read('src', 'screens', 'MovementDetail.tsx'),
    /setCodeEditValue\(log\?\.contractor_equipment_code \?\? ''\)/,
  )
})

test('no CSS uppercase on the number', () => {
  assert.doesNotMatch(read('src', 'components', 'sales', 'UnitIdentityCell.tsx'), /\buppercase\b/)
})
