// «ايجار الدوام الاضافي» on the supplier PO (owner 2026-12-09, migration
// 0235, approved in Figma): ONE fixed amount on the PO for every unit, read
// in each unit's own price unit. Source and logic checks of the data layer,
// the schemas, the token mapping, «امر شراء جديد», «تعديل الامر» and the PO
// page.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        throw new Error(`Unexpected module: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const v = loadLibModule('formValidation')
const purchasing = loadLibModule('purchasing')
const errors = (schema, values) => plain(v.validateWithSchema(schema, values))

const CREATE = read('src', 'components', 'purchasing', 'CreateSupplierPoDialog.tsx')
const EDIT = read('src', 'components', 'purchasing', 'EditSupplierPoDialog.tsx')
const DETAIL = read('src', 'screens', 'purchasing', 'SupplierPoDetail.tsx')
const DATA = read('src', 'lib', 'purchasingData.ts')

const BASE = {
  lessor_id: 'l1',
  owner_class: '',
  company_id: 'c1',
  project_id: 'p1',
  start_date: '2026-12-09',
  notes: '',
}

test('the schemas: blank or a price-like amount from 0 to 9999999999.99', () => {
  for (const amount of ['', '  ', '0', '150', '1250.5', '9999999999.99']) {
    assert.deepEqual(
      errors(v.supplierPoFormSchema, { ...BASE, additional_shift_amount: amount }),
      {},
      amount,
    )
    assert.deepEqual(
      errors(v.supplierPoEditFormSchema, {
        start_date: '2026-12-09',
        additional_shift_amount: amount,
        notes: '',
      }),
      {},
      amount,
    )
  }
  for (const amount of ['-1', 'abc', '1.234', '99999999999', '1,000'])
    assert.deepEqual(
      errors(v.supplierPoFormSchema, { ...BASE, additional_shift_amount: amount }),
      { additional_shift_amount: 'supplierPoAdditionalAmountInvalid' },
      amount,
    )
})

test('the token maps to the field in the create and edit dialogs', () => {
  const error = { code: '22023', message: 'invalid_additional_shift_amount' }
  for (const rules of [
    purchasing.SUPPLIER_PO_CREATE_FIELD_RULES,
    purchasing.SUPPLIER_PO_EDIT_FIELD_RULES,
  ])
    assert.deepEqual(plain(v.mapDatabaseErrorToField(error, rules)), {
      additional_shift_amount: 'supplierPoAdditionalAmountInvalid',
    })
  assert.ok(purchasing.SUPPLIER_PO_FIELD_ORDER.includes('additional_shift_amount'))
  assert.ok(purchasing.SUPPLIER_PO_EDIT_FIELD_ORDER.includes('additional_shift_amount'))
})

test('the update sends the amount only when it changed, the clear flag only when emptied', () => {
  const patch = (value, current) =>
    plain(purchasing.supplierPoAdditionalAmountPatch(value, current))
  assert.deepEqual(patch('', null), {})
  assert.deepEqual(patch('150', 150), {})
  assert.deepEqual(patch('150.00', '150'), {})
  assert.deepEqual(patch('200', 150), { p_additional_shift_amount: 200 })
  assert.deepEqual(patch('0', null), { p_additional_shift_amount: 0 })
  assert.deepEqual(patch(' ', 150), { p_clear_additional_shift_amount: true })
  assert.equal(purchasing.supplierPoAdditionalAmountValue(''), null)
  assert.equal(purchasing.supplierPoAdditionalAmountValue(' 75.5 '), 75.5)
  assert.match(
    DATA,
    /\.\.\.supplierPoAdditionalAmountPatch\(\s*input\.additionalShiftAmount,\s*input\.currentAdditionalShiftAmount,\s*\)/,
  )
  assert.match(
    DATA,
    /p_additional_shift_amount: supplierPoAdditionalAmountValue\(\s*values\.additional_shift_amount,\s*\)/,
  )
  assert.match(DATA, /SUPPLIER_PO_SELECT = `[^`]*,additional_shift_amount,/)
  assert.match(DATA, /additional_shift_amount: number \| null/)
})

test('the unit follows the amount only when every unit shares one', () => {
  const shared = (units) => purchasing.sharedSupplierPoRateUnit(units)
  assert.equal(shared([]), null)
  assert.equal(shared(['month', 'month']), 'month')
  assert.equal(shared(['day']), 'day')
  assert.equal(shared(['month', 'day']), null)
  assert.equal(shared([null]), null)
})

test('«امر شراء جديد»: the amount beside the start date, with its preview and hint', () => {
  const row = CREATE.slice(
    CREATE.indexOf('<div className="grid gap-4 sm:grid-cols-2">', CREATE.indexOf('supplierPoPickProjectFirst')),
  )
  const start = row.indexOf("label={t('supplierPoStartDate')}")
  const amount = row.indexOf("label={t('supplierPoAdditionalAmount')}")
  assert.ok(start > 0 && amount > start, 'start date first, then the amount')
  assert.match(CREATE, /additional_shift_amount: '',/)
  assert.match(CREATE, /hint=\{t\('supplierPoAdditionalAmountHint'\)\}/)
  assert.match(CREATE, /inputMode="decimal"[\s\S]*?className="text-end"[\s\S]*?value=\{form\.additional_shift_amount\}/)
  assert.match(CREATE, /sharedSupplierPoRateUnit\(Object\.values\(picked\)\.map\(\(line\) => line\.rate_unit\)\)/)
  assert.match(CREATE, /unit=\{additionalUnit \?\? undefined\}/)
})

test('«تعديل الامر»: the amount between the start date and the notes, open on an approved PO', () => {
  const start = EDIT.indexOf("label={t('supplierPoStartDate')}")
  const amount = EDIT.indexOf("label={t('supplierPoAdditionalAmount')}")
  const notes = EDIT.indexOf("label={t('notes')}")
  assert.ok(start > 0 && amount > start && notes > amount)
  assert.match(EDIT, /hint=\{t\('supplierPoAdditionalAmountEditHint'\)\}/)
  // Only the start date is locked on an approved PO.
  assert.equal((EDIT.match(/disabled=\{approved\}/g) ?? []).length, 1)
  assert.match(EDIT, /currentAdditionalShiftAmount: poAdditionalAmount/)
  assert.match(DETAIL, /rateUnit=\{sharedUnit\}/)
})

test('the PO page: a fact right after the start date, «—» without an amount', () => {
  const start = DETAIL.indexOf("label: t('supplierPoStartDate')")
  const amount = DETAIL.indexOf("label: t('supplierPoAdditionalAmount')")
  const createdBy = DETAIL.indexOf("label: t('supplierPoCreatedBy')")
  assert.ok(start > 0 && amount > start && createdBy > amount)
  assert.match(DETAIL, /icon: <Wallet size=\{16\} \/>/)
  assert.match(DETAIL, /po\.additional_shift_amount === undefined \? null : \(/)
  assert.match(DETAIL, /sharedSupplierPoRateUnit\(lines\.map\(\(line\) => line\.rate_unit\)\)/)
})
