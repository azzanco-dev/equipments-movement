// The screens of migration 0227 (owner 2026-12-07): the rental contract's
// internal number (`client_pos.contract_number`) beside an OPTIONAL
// reference («نوع المستند والرقم خليهم اختياري, كذا بيكون فيه رقم داخلي لكل
// عقد صادر»), and «ترقيم الشركة» (`contractor_equipment_code`) on every
// operations page and in their searches («اظهار ترقيم الشركات في جميع
// صفحات التشغيل»). Static checks of the selects, the search fields, the
// optional schema, the update / create params and the display helpers.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

/** Loads a src/lib module with its `@/lib/...` imports and the real Zod. */
function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      Date,
      Math,
      Number,
      Intl,
      URLSearchParams,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

const lib = loadLibModule('rentalContracts')
const v = loadLibModule('formValidation')
const configs = loadLibModule('listConfigs')
const hours = loadLibModule('operationsHours')

const SALES_DATA = read('src', 'lib', 'salesData.ts')
const HOURS_DATA = read('src', 'lib', 'operationsHoursData.ts')
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261207120000_0227_contract_number_company_code.sql',
)
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')
const HAMZA_ALIF = /[أإآ]/

/** The columns of a select constant (a plain string or a template). */
function selectOf(name) {
  const match = new RegExp(
    `export const ${name} =\\s+['\`]([^'\`]+)['\`]`,
  ).exec(SALES_DATA)
  assert.ok(match, name)
  return match[1].split(',')
}

const FORM = {
  reference_type: 'po',
  reference_number: 'PO-77',
  start_date: '2026-12-01',
  additional_shift_pct: '',
  notes: '',
}

// --- A. The contract number ----------------------------------------------------------

test('the contract selects read the internal number; the option label falls back to it', () => {
  assert.match(
    SALES_DATA,
    /export const CLIENT_PO_SELECT = `id,po_number,contract_number,/,
  )
  // RENTAL_CONTRACT_SELECT and the list select build on CLIENT_PO_SELECT.
  assert.match(SALES_DATA, /RENTAL_CONTRACT_SELECT = `\$\{CLIENT_PO_SELECT\}/)
  assert.match(SALES_DATA, /CLIENT_PO_LIST_SELECT = `\$\{CLIENT_PO_SELECT\}/)
  const start = SALES_DATA.indexOf('export function openRentalContractsOptionLoader')
  const body = SALES_DATA.slice(start, SALES_DATA.indexOf('\n}\n', start))
  // 0235: the way and the fixed amount ride with the percentage.
  assert.match(
    body,
    /\.select\(\s*'id,po_number,contract_number,issue_date,additional_shift_pct,additional_shift_mode,additional_shift_amount',?\s*\)/,
  )
  assert.match(
    body,
    /buildSearchFilter\(\s*\['po_number', 'contract_number'\],\s*query,?\s*\)/,
  )
  assert.match(body, /label: rentalContractDisplayNumber\(row\)/)
  // The table's columns exist in 0227.
  assert.match(MIGRATION, /ADD COLUMN contract_number text/)
  assert.match(MIGRATION, /ALTER COLUMN po_number DROP NOT NULL/)
  // The types: the reference may be NULL.
  assert.match(SALES_DATA, /\n  po_number: string \| null\n  \/\*\* 0227: the internal number/)
})

test('the display number: the reference, else the internal number; the internal one under a reference', () => {
  const both = { po_number: 'PO-77', contract_number: 'RC260001' }
  const none = { po_number: null, contract_number: 'RC260002' }
  const blank = { po_number: '  ', contract_number: 'RC260003' }
  assert.equal(lib.rentalContractDisplayNumber(both), 'PO-77')
  assert.equal(lib.rentalContractDisplayNumber(none), 'RC260002')
  assert.equal(lib.rentalContractDisplayNumber(blank), 'RC260003')
  assert.equal(lib.rentalContractSecondaryNumber(both), 'RC260001')
  assert.equal(lib.rentalContractSecondaryNumber(none), null)
  assert.equal(lib.rentalContractSecondaryNumber(blank), null)
})

test('the contract form: a blank type and number validate; a typed number keeps its limit', () => {
  const check = (values) =>
    plain(v.validateWithSchema(v.rentalContractFormSchema, values))
  assert.deepEqual(check(FORM), {})
  assert.deepEqual(
    check({ ...FORM, reference_type: '', reference_number: '' }),
    {},
  )
  assert.deepEqual(check({ ...FORM, reference_type: 'invoice' }), {
    reference_type: 'rentalErrorReferenceType',
  })
  assert.deepEqual(check({ ...FORM, reference_number: 'x'.repeat(61) }), {
    reference_number: 'clientPoNumberInvalid',
  })
  assert.equal(v.rentalContractEditFormSchema, v.rentalContractFormSchema)
  // No required mark on the two fields; the hint names the internal number.
  const fields = read('src', 'components', 'sales', 'RentalContractFields.tsx')
  const refBlock = fields.slice(
    fields.indexOf('name="reference_type"'),
    fields.indexOf('name="start_date"'),
  )
  assert.doesNotMatch(refBlock, /\brequired\b/)
  assert.match(refBlock, /hint=\{t\('rentalReferenceNumberOptionalHint'\)\}/)
  // A chosen type can be cleared (Radix reserves '').
  assert.match(fields, /const NO_REFERENCE_TYPE = '__none'/)
})

test('update: an emptied number or type sends blank to clear; an untouched one is the stored value', () => {
  const stored = {
    id: 'c1',
    issue_date: '2026-12-01',
    expiry_date: null,
    additional_shift_pct: null,
  }
  const cleared = plain(
    lib.rentalContractUpdateParams(stored, {
      ...FORM,
      reference_type: '',
      reference_number: '  ',
    }),
  )
  assert.equal(cleared.p_po_number, '')
  assert.equal(cleared.p_reference_type, '')
  const kept = plain(
    lib.rentalContractUpdateParams(
      stored,
      lib.rentalContractFormValuesOf({
        reference_type: 'po',
        po_number: 'PO-77',
        issue_date: '2026-12-01',
        additional_shift_pct: null,
        notes: null,
      }),
    ),
  )
  assert.equal(kept.p_po_number, 'PO-77')
  assert.equal(kept.p_reference_type, 'po')
  // A stored contract without a reference opens with blank fields.
  assert.deepEqual(
    plain(
      lib.rentalContractFormValuesOf({
        reference_type: null,
        po_number: null,
        issue_date: '2026-12-01',
        additional_shift_pct: null,
        notes: null,
      }),
    ),
    {
      reference_type: '',
      reference_number: '',
      start_date: '2026-12-01',
      additional_shift_mode: 'pct',
      additional_shift_pct: '',
      additional_shift_amount: '',
      notes: '',
    },
  )
})

test('create: a blank number is NULL and a lone type is not sent', () => {
  const params = plain(
    lib.rentalContractCreateParams({
      companyId: 'co',
      projectId: 'pr',
      values: { ...FORM, reference_number: ' ', reference_type: 'po' },
    }),
  )
  assert.equal(params.p_po_number, null)
  assert.equal(params.p_reference_type, null)
  const typed = plain(
    lib.rentalContractCreateParams({
      companyId: 'co',
      projectId: 'pr',
      values: FORM,
    }),
  )
  assert.equal(typed.p_po_number, 'PO-77')
  assert.equal(typed.p_reference_type, 'po')
})

test('the contracts list and page show the display number with the internal one under it', () => {
  const list = read('src', 'screens', 'sales', 'RentalContractsView.tsx')
  assert.match(list, /rentalContractDisplayNumber\(row\)/)
  assert.match(list, /rentalContractSecondaryNumber\(row\)/)
  assert.match(list, /className="text-xs text-muted"/)
  const page = read('src', 'screens', 'sales', 'ClientPoDetail.tsx')
  assert.match(page, /identifier=\{rentalContractDisplayNumber\(po\)\}/)
  assert.match(page, /rentalContractSecondaryNumber\(po\)/)
  assert.match(page, /useTabTitle\(po \? rentalContractDisplayNumber\(po\) : undefined\)/)
  const edit = read('src', 'components', 'sales', 'EditClientPoDialog.tsx')
  assert.match(edit, /label=\{t\('rentalInternalNumber'\)\}/)
  assert.match(edit, /readOnly/)
})

// --- B. «ترقيم الشركة» and the searches ---------------------------------------------------

test('the operations selects carry the 0227 columns', () => {
  for (const name of [
    'EQUIPMENT_CARDS_SELECT',
    'OPERATIONS_CARDS_SELECT',
    'RENTAL_UNITS_SELECT',
    'CARD_MONTH_SLOTS_SELECT',
  ]) {
    const columns = selectOf(name)
    assert.ok(columns.includes('contractor_equipment_code'), name)
    assert.ok(columns.includes('client_po_internal_number'), name)
  }
  assert.match(
    SALES_DATA,
    /entry:entry_exit_logs\(contractor_equipment_code\)/,
  )
  assert.match(
    HOURS_DATA,
    /HOURS_UNIT_SEARCH_SELECT =\s+'card_id,equipment_code,company_id,project_id,contractor_equipment_code'/,
  )
  // The views and the rpc serve them (0227).
  assert.match(MIGRATION, /AS client_po_internal_number/)
  assert.match(MIGRATION, /\n  contractor_equipment_code text\n/)
})

test('the searches match «ترقيم الشركة» and the internal number', () => {
  const cards = configs.equipmentCardsListConfig.searchFields
  const units = configs.rentalUnitsListConfig.searchFields
  for (const fields of [cards, units]) {
    assert.ok(fields.includes('contractor_equipment_code'))
    assert.ok(fields.includes('client_po_internal_number'))
    assert.ok(fields.includes('client_po_number'))
  }
  assert.ok(
    configs.cardMonthsListConfig.searchFields.includes(
      'contractor_equipment_code',
    ),
  )
  assert.deepEqual(plain(configs.rentalContractsListConfig.searchFields), [
    'po_number',
    'contract_number',
  ])
  assert.match(
    HOURS_DATA,
    /HOURS_UNIT_SEARCH_FIELDS = \[\s+'equipment_code',\s+'equipment_plate_number',\s+'contractor_equipment_code',\s+\] as const/,
  )
})

test('a unit found by its «ترقيم الشركة» shows that number, only then', () => {
  const unit = { equipment_code: 'A101', contractor_equipment_code: 'R16513' }
  assert.equal(hours.matchedCompanyNumber(unit, 'r165'), 'R16513')
  assert.equal(hours.matchedCompanyNumber(unit, 'A10'), null)
  assert.equal(hours.matchedCompanyNumber(unit, 'zzz'), null)
  assert.equal(hours.matchedCompanyNumber(unit, ' '), null)
  assert.equal(
    hours.matchedCompanyNumber(
      { equipment_code: 'A101', contractor_equipment_code: null },
      'R1',
    ),
    null,
  )
})

test('the chip is shared and shown on every operations page', () => {
  const cell = read('src', 'components', 'sales', 'UnitIdentityCell.tsx')
  assert.match(cell, /export function CompanyNumberChip/)
  assert.match(cell, /t\('contractorEquipmentCode'\)/)
  assert.match(cell, /<bdi dir="ltr"/)
  assert.match(cell, /if \(!text\) return null/)
  assert.match(cell, /max-w-\[6rem\]/)
  for (const [file, pattern] of [
    [['src', 'components', 'sales', 'UnitWideCard.tsx'], /<CompanyNumberChip value=\{unit\.companyNumber\} \/>/],
    [['src', 'components', 'sales', 'OperationsCardsList.tsx'], /companyNumber: row\.contractor_equipment_code/],
    [['src', 'components', 'sales', 'RentalUnitsList.tsx'], /companyNumber: row\.contractor_equipment_code/],
    [['src', 'components', 'operations', 'HoursUnitsList.tsx'], /companyNumber: row\.contractor_equipment_code/],
    [['src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx'], /<CompanyNumberCopyChip value=\{row\.contractor_equipment_code\} \/>/],
    [['src', 'components', 'operations', 'hours', 'HoursProjectsList.tsx'], /matchedCompanyNumber\(unit, query\)/],
    [['src', 'screens', 'sales', 'EquipmentCardDetail.tsx'], /<CompanyNumberChip value=\{card\.contractor_equipment_code\} \/>/],
    [['src', 'screens', 'sales', 'ClientPoDetail.tsx'], /<CompanyNumberChip/],
  ])
    assert.match(read(...file), pattern, file.join('/'))
})

test('the new keys exist in both languages, plain alif in Arabic', () => {
  const ar = TRANSLATIONS.slice(0, EN_AT)
  const en = TRANSLATIONS.slice(EN_AT)
  for (const key of [
    'rentalReferenceNumberOptionalHint',
    'rentalReferenceTypeNone',
    'rentalInternalNumber',
    'rentalContractNumber',
  ]) {
    const pattern = new RegExp(`\\n    ${key}:\\s+'([^']+)'`)
    const arValue = pattern.exec(ar)
    assert.ok(arValue, `ar ${key}`)
    assert.ok(pattern.exec(en), `en ${key}`)
    assert.doesNotMatch(arValue[1], HAMZA_ALIF, key)
  }
})
