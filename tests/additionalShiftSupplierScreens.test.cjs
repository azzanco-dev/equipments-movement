// «ايجار الدوام الاضافي» of the supplier, PER UNIT (owner 2026-12-09,
// «خلي ايجار الاضافي حق الموردين على مستوى المعدة», approved in Figma): one
// optional amount on each line of the supplier PO, in that line's own price
// unit. Source and logic checks of the data layer, the schemas, the token
// mapping, «امر شراء جديد», «اضافة معدة», «تعديل المعدة» and the PO page;
// the PO itself carries no amount any more.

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
const EDIT_PO = read('src', 'components', 'purchasing', 'EditSupplierPoDialog.tsx')
const EDIT_LINE = read('src', 'components', 'purchasing', 'EditLineDialog.tsx')
const ADD = read('src', 'components', 'purchasing', 'AddEquipmentDialog.tsx')
const LINE = read('src', 'components', 'purchasing', 'SupplierPoAdditionalLine.tsx')
const DETAIL = read('src', 'screens', 'purchasing', 'SupplierPoDetail.tsx')
const DATA = read('src', 'lib', 'purchasingData.ts')

const LINE_BASE = { equipment_id: 'e1', price: '1000', note: '' }

test('the line schemas: blank, missing or a price-like amount from 0 to 9999999999.99', () => {
  for (const amount of ['', '  ', '0', '150', '1250.5', '9999999999.99']) {
    assert.deepEqual(
      errors(v.supplierPoLineFormSchema, { ...LINE_BASE, additional_shift_amount: amount }),
      {},
      amount,
    )
    assert.deepEqual(
      errors(v.supplierPoLineEditFormSchema, {
        price: '',
        additional_shift_amount: amount,
        note: '',
      }),
      {},
      amount,
    )
  }
  assert.deepEqual(errors(v.supplierPoLineFormSchema, LINE_BASE), {})
  for (const amount of ['-1', 'abc', '1.234', '99999999999', '1,000']) {
    assert.deepEqual(
      errors(v.supplierPoLineFormSchema, { ...LINE_BASE, additional_shift_amount: amount }),
      { additional_shift_amount: 'supplierPoAdditionalAmountInvalid' },
      amount,
    )
    assert.deepEqual(
      errors(v.supplierPoLineEditFormSchema, {
        price: '',
        additional_shift_amount: amount,
        note: '',
      }),
      { additional_shift_amount: 'supplierPoAdditionalAmountInvalid' },
      amount,
    )
  }
})

test('the PO itself has no amount any more', () => {
  const schema = read('src', 'lib', 'formValidation.ts')
  const po = schema.slice(
    schema.indexOf('export const supplierPoFormSchema'),
    schema.indexOf('export function supplierPoPrice'),
  )
  assert.doesNotMatch(po, /additional_shift_amount/)
  assert.ok(!purchasing.SUPPLIER_PO_FIELD_ORDER.includes('additional_shift_amount'))
  assert.ok(!purchasing.SUPPLIER_PO_EDIT_FIELD_ORDER.includes('additional_shift_amount'))
  assert.doesNotMatch(DATA, /SUPPLIER_PO_SELECT = `[^`]*additional_shift_amount/)
  assert.doesNotMatch(EDIT_PO, /additional_shift_amount|supplierPoAdditionalAmount/)
  assert.doesNotMatch(DETAIL, /po\.additional_shift_amount|Wallet|sharedSupplierPoRateUnit/)
  assert.equal(purchasing.sharedSupplierPoRateUnit, undefined)
  const update = DATA.slice(DATA.indexOf('export async function updateSupplierPo('))
  assert.doesNotMatch(
    update.slice(0, update.indexOf('\n}\n')),
    /additional/i,
  )
})

test('the token maps to the field of the add and edit-unit dialogs, and is a form message', () => {
  const error = { code: '22023', message: 'invalid_additional_shift_amount' }
  for (const rules of [
    purchasing.SUPPLIER_PO_LINE_FIELD_RULES,
    purchasing.SUPPLIER_PO_LINE_EDIT_FIELD_RULES,
  ])
    assert.deepEqual(plain(v.mapDatabaseErrorToField(error, rules)), {
      additional_shift_amount: 'supplierPoAdditionalAmountInvalid',
    })
  assert.equal(
    plain(v.mapDatabaseErrorToField(error, purchasing.SUPPLIER_PO_CREATE_FIELD_RULES)),
    null,
  )
  assert.equal(
    purchasing.SUPPLIER_PO_FORM_MESSAGES.invalid_additional_shift_amount,
    'supplierPoAdditionalAmountInvalid',
  )
  assert.ok(purchasing.SUPPLIER_PO_LINE_FIELD_ORDER.includes('additional_shift_amount'))
  assert.deepEqual(plain(purchasing.SUPPLIER_PO_LINE_EDIT_FIELD_ORDER), [
    'price',
    'rate_unit',
    'additional_shift_amount',
    'note',
  ])
})

test('create: each item carries its amount as a number, only when it has one', () => {
  const items = plain(
    purchasing.supplierPoEquipmentPayload([
      { equipment_id: 'a', entry_log_id: 'x', price: '100', rate_unit: 'month', additional_shift_amount: ' 75.5 ', note: '' },
      { equipment_id: 'b', entry_log_id: null, price: '', rate_unit: 'day', additional_shift_amount: '', note: 'n' },
      { equipment_id: 'c', entry_log_id: null, price: '', rate_unit: 'hour', additional_shift_amount: '0', note: '' },
    ]),
  )
  assert.equal(items[0].additional_shift_amount, 75.5)
  assert.equal(typeof items[0].additional_shift_amount, 'number')
  assert.ok(!('additional_shift_amount' in items[1]))
  assert.equal(items[2].additional_shift_amount, 0)
  const create = DATA.slice(DATA.indexOf('export async function createSupplierPo('))
  assert.doesNotMatch(
    create.slice(0, create.indexOf('\n}\n')),
    /p_additional_shift_amount/,
  )
})

test('add and edit a unit: the amount, the clear flag, and the approved PO\'s own call', () => {
  const patch = (value, current) =>
    plain(purchasing.supplierPoAdditionalAmountPatch(value, current))
  assert.deepEqual(patch('', null), {})
  assert.deepEqual(patch('150', 150), {})
  assert.deepEqual(patch('150.00', '150'), {})
  assert.deepEqual(patch('200', 150), { p_additional_shift_amount: 200 })
  assert.deepEqual(patch('0', null), { p_additional_shift_amount: 0 })
  assert.deepEqual(patch(' ', 150), { p_clear_additional_shift_amount: true })
  assert.equal(purchasing.supplierPoAdditionalAmountChanged('', null), false)
  assert.equal(purchasing.supplierPoAdditionalAmountChanged('150.0', 150), false)
  assert.equal(purchasing.supplierPoAdditionalAmountChanged('', 150), true)
  assert.equal(purchasing.supplierPoAdditionalAmountChanged('20', null), true)
  assert.match(
    DATA,
    /\.\.\.\(additional !== null \? \{ p_additional_shift_amount: additional \} : \{\}\)/,
  )
  const update = DATA.slice(DATA.indexOf('export async function updateSupplierPoEquipment('))
  assert.match(
    update.slice(0, update.indexOf('\n}\n')),
    /\.\.\.supplierPoAdditionalAmountPatch\(\s*input\.additionalShiftAmount,\s*input\.currentAdditionalShiftAmount,\s*\)/,
  )
  assert.match(
    DATA,
    /rpc\('set_supplier_po_line_additional_amount', \{\s*p_line_id: input\.lineId,\s*p_amount: supplierPoAdditionalAmountValue\(input\.additionalShiftAmount\),/,
  )
  assert.match(DATA, /SUPPLIER_PO_LINE_SELECT = `[^`]*,rate_unit,additional_shift_amount,/)
  assert.match(DATA, /additional_shift_amount: number \| null/)
})

test('«امر شراء جديد»: the start date on its own row, the amount in each unit card', () => {
  assert.doesNotMatch(CREATE, /sharedSupplierPoRateUnit|additionalUnit/)
  const startField = CREATE.indexOf("label={t('supplierPoStartDate')}")
  assert.ok(startField > 0)
  assert.doesNotMatch(
    CREATE.slice(CREATE.lastIndexOf('<', startField - 20), startField),
    /grid/,
  )
  // In the price block: the preview line, then the amount and its line, then the note.
  const preview = CREATE.indexOf("t('supplierPoNoPrice')")
  const input = CREATE.indexOf("placeholder={t('supplierPoAdditionalAmountPlaceholder')}")
  const note = CREATE.indexOf("placeholder={t('supplierPoLineNoteOptional')}")
  assert.ok(preview > 0 && input > preview && note > input)
  const field = CREATE.slice(CREATE.lastIndexOf('<Input', input), note)
  assert.match(field, /dir="ltr"/)
  assert.match(field, /inputMode="decimal"/)
  assert.match(field, /className="mt-1 text-end"/)
  assert.match(field, /<p dir="ltr" className="mt-1 min-h-4 text-start text-xs text-muted">/)
  assert.match(field, /<SupplierPoAdditionalLine\s+value=\{line\.additional_shift_amount\}\s+unit=\{line\.rate_unit\}\s+showEmpty/)
  assert.match(CREATE, /badAdditional\[equipmentId\] = 'supplierPoAdditionalAmountInvalid'/)
  assert.match(CREATE, /additional_shift_amount:\s*picked\[visit\.equipment_id\]\.additional_shift_amount/)
  // The total stays the prices only.
  assert.match(CREATE, /price: isValidSupplierPoPrice\(line\.price\) \? Number\(line\.price\) : null,\s*rate_unit: line\.rate_unit,\s*\}\)/)
})

test('the line: «الاضافي» + the amount and its unit, «بدون دوام اضافي» when asked', () => {
  assert.match(LINE, /t\('supplierPoLineAdditional'\)/)
  assert.match(LINE, /t\('supplierPoNoAdditional'\)/)
  assert.match(LINE, /<Price value=\{Number\(text\)\} unit=\{unit\}/)
  assert.match(LINE, /dir=\{dir\}/)
})

test('«تعديل المعدة»: the amount after the unit, the approved PO saves it alone', () => {
  const unit = EDIT_LINE.indexOf("label={t('supplierPoRateUnit')}")
  const amount = EDIT_LINE.indexOf("label={t('supplierPoAdditionalAmount')}")
  const note = EDIT_LINE.indexOf("label={t('supplierPoLineNote')}")
  assert.ok(unit > 0 && amount > unit && note > amount)
  assert.match(EDIT_LINE, /t\('supplierPoAdditionalAmountHint'\)/)
  assert.match(EDIT_LINE, /unit=\{form\.rate_unit\}/)
  assert.match(EDIT_LINE, /\{approved && \(\s*<Notice tone="info" size="compact">\s*\{t\('supplierPoLineApprovedAdditionalOnly'\)\}/)
  // The price, the unit and the note are locked on an approved PO.
  assert.equal((EDIT_LINE.match(/disabled=\{approved\}/g) ?? []).length, 3)
  assert.match(EDIT_LINE, /const result = approved\s*\? await setSupplierPoLineAdditionalAmount\(/)
  assert.match(EDIT_LINE, /!supplierPoAdditionalAmountChanged\(form\.additional_shift_amount, current\)/)
  assert.match(EDIT_LINE, /currentAdditionalShiftAmount: current,/)
})

test('«اضافة معدة»: the amount under the unit, with its line and hint', () => {
  const unit = ADD.indexOf("label={t('supplierPoRateUnit')}")
  const amount = ADD.indexOf("label={t('supplierPoAdditionalAmount')}")
  const note = ADD.indexOf("label={t('supplierPoLineNote')}")
  assert.ok(unit > 0 && amount > unit && note > amount)
  assert.match(ADD, /t\('supplierPoAdditionalAmountHint'\)/)
  assert.match(ADD, /additionalShiftAmount: form\.additional_shift_amount,/)
  assert.match(ADD, /additional_shift_amount: '',/)
})

test('the PO page: the unit\'s amount under its price, «تعديل» on an approved PO too', () => {
  const price = DETAIL.indexOf('value={line.price}')
  const additional = DETAIL.indexOf('<SupplierPoAdditionalLine')
  assert.ok(price > 0 && additional > price)
  assert.match(DETAIL, /line\.additional_shift_amount !== null &&/)
  assert.match(DETAIL, /amountClassName="text-fg"/)
  assert.match(DETAIL, /const lineEditable = showActions\n/)
  assert.match(DETAIL, /<EditLineDialog\s+line=\{editing\}\s+approved=\{approved\}/)
})
