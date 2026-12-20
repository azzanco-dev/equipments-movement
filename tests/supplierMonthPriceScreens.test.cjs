// Stage 2 of the supplier dues screens (lead's step 4, 2026-12-15): the
// one-month supplier price of 0244 («ايجار هذا الشهر») in «تعديل ساعات
// المورد» (`490:48031` / `490:48101` / `490:48199`), the price in the table
// (U097 of `498:53359`), the statement's discount row (`491:48834`), the
// export's «سعر الشهر» and the invoice page's frozen price. The pure rules,
// the wiring and the copy.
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
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports, Map, Set, Array, Object, JSON, Math, Number, String, Date, Intl, URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLib('supplierInvoices')
const MIGRATION = read('supabase', 'migrations', '20261213120000_0244_supplier_month_price.sql')
const WAITING = MIGRATION.slice(MIGRATION.indexOf('CREATE FUNCTION public.supplier_invoice_waiting_units'))
const DUES = read('supabase', 'migrations', '20261214100000_0245_supplier_dues_readers.sql')

/** The drawing's unit: 14,500 a month, 240 of 260 hours (13,384.62). */
function row(overrides = {}) {
  return {
    card_month_id: 'm1',
    lessor_id: 'L1',
    owner_class: null,
    party_name: 'مورد',
    equipment_code: 'TK-TH-03',
    equipment_type: 'TRUCK HEAD',
    equipment_plate_number: '7187 JXA',
    equipment_chassis_number: null,
    status: 'invoiced',
    supplier_invoice_id: null,
    blocked_reason: null,
    supplier_rate_unit: 'month',
    hours: '240',
    additional_hours: null,
    days: null,
    additional_days: null,
    supplier_hours: '240',
    supplier_additional_hours: null,
    supplier_days: null,
    supplier_additional_days: null,
    supplier_received_hours: null,
    supplier_received_additional_hours: null,
    supplier_price: '14500',
    supplier_po_price: '14500',
    supplier_month_price: null,
    supplier_month_price_reason: null,
    supplier_month_price_note: null,
    supplier_month_price_applied: false,
    standard_hours: 260,
    supplier_additional_amount: null,
    supplier_due_basic: '13384.62',
    supplier_due_basic_at_po_price: '13384.62',
    supplier_month_discount: '0.00',
    supplier_due_additional: null,
    supplier_due_total: '13384.62',
    ...overrides,
  }
}

const discounted = (overrides = {}) =>
  row({
    supplier_price: '13500',
    supplier_month_price: '13500',
    supplier_month_price_reason: 'early_payment',
    supplier_month_price_note: 'سداد خلال اسبوع',
    supplier_month_price_applied: true,
    supplier_due_basic: '12461.54',
    supplier_month_discount: '923.08',
    supplier_due_total: '12461.54',
    ...overrides,
  })

// --- The dialog's rules -------------------------------------------------------------------

test('the field starts from the stored month price, else empty on the PO price', () => {
  // 0261 added the month additional price and the line's additional amount.
  assert.deepEqual(plain(lib.initialMonthPrice(row())), {
    price: '', additional_price: '', reason: '', note: '', po_price: 14500, po_additional_amount: null,
  })
  assert.deepEqual(plain(lib.initialMonthPrice(discounted())), {
    price: '13500', additional_price: '', reason: 'early_payment', note: 'سداد خلال اسبوع',
    po_price: 14500, po_additional_amount: null,
  })
})

test('the call: a price with its reason and trimmed note; empty clears with nothing else', () => {
  const values = {
    price: '13,500', additional_price: '', reason: 'early_payment', note: '  مبكر  ',
    po_price: 14500, po_additional_amount: null,
  }
  // 0261: the five-argument writer.
  assert.deepEqual(plain(lib.supplierMonthPriceCall('m1', values)), {
    p_month_id: 'm1', p_price: 13500, p_additional_price: null, p_reason: 'early_payment', p_note: 'مبكر',
  })
  assert.deepEqual(plain(lib.supplierMonthPriceCall('m1', { ...values, price: ' ' })), {
    p_month_id: 'm1', p_price: null, p_additional_price: null, p_reason: null, p_note: null,
  })
  assert.equal(lib.supplierMonthPriceCall('m1', { ...values, reason: 'x' }).p_reason, null)
  assert.equal(lib.parseMonthPrice('١٣٥٠٠.٥'), 13500.5)
  assert.ok(Number.isNaN(lib.parseMonthPrice('13500.555')))
})

test('only a changed price is written', () => {
  const stored = lib.initialMonthPrice(discounted())
  assert.equal(lib.monthPriceChanged(stored, { ...stored }), false)
  assert.equal(lib.monthPriceChanged(stored, { ...stored, price: '13000' }), true)
  assert.equal(lib.monthPriceChanged(stored, { ...stored, note: 'اخرى' }), true)
  assert.equal(lib.monthPriceChanged(stored, { ...stored, price: '' }), true)
  const none = lib.initialMonthPrice(row())
  assert.equal(lib.monthPriceChanged(none, { ...none, reason: 'other' }), false)
})

test('the line under the field is the drawing\'s: 12,461.54 instead of 13,384.62, discount 923.08', () => {
  const values = {
    price: '13500', additional_price: '', reason: '', note: '', po_price: 14500, po_additional_amount: null,
  }
  assert.deepEqual(plain(lib.monthPricePreview(row(), values, '')), {
    due: 12461.54, poDue: 13384.62, discount: 923.08,
  })
  // The supplier's figure typed in the same dialog counts.
  assert.equal(lib.monthPricePreview(row(), values, '130').due, 6750)
  // No line for a price that is not lower, or not a number.
  for (const price of ['14500', '15000', '0', 'abc', ''])
    assert.equal(lib.monthPricePreview(row(), { ...values, price }, ''), null, price)
  // Each unit as card_month_due (0172 / 0185).
  assert.equal(lib.supplierDueAt(100, 'hour', 12.5, null), 1250)
  assert.equal(lib.supplierDueAt(100, 'day', 3, null), 300)
  assert.equal(lib.supplierDueAt(700, 'week', 3, null), 300)
  assert.equal(lib.supplierDueAt(14500, 'month', 240, 0), null)
})

test('the list shows the struck PO price only while a lower month price applies', () => {
  assert.equal(lib.shownMonthPrice(row()), null)
  assert.deepEqual(plain(lib.shownMonthPrice(discounted())), { price: 13500, poPrice: 14500 })
  assert.equal(lib.shownMonthPrice(discounted({ supplier_month_price_applied: false })), null)
  assert.equal(lib.formatPriceShort(14500), '14,500')
  assert.equal(lib.formatPriceShort(13384.615), '13,384.62')
})

test('every refusal of set_card_month_supplier_price has a safe message; four land on a field', () => {
  const writer = MIGRATION.slice(
    MIGRATION.indexOf('CREATE FUNCTION public.set_card_month_supplier_price'),
  )
  const body = writer.slice(0, writer.indexOf('$$;'))
  const raised = [...new Set([...body.matchAll(/RAISE EXCEPTION '(\w+)'/g)].map((m) => m[1]))]
  assert.ok(raised.length >= 10, raised.join())
  for (const token of raised)
    assert.ok(token in lib.SUPPLIER_MONTH_PRICE_ERROR_MESSAGES, token)
  const message = (text, code) => lib.supplierMonthPriceErrorMessage({ message: text, code })
  assert.equal(message('supplier_month_price_not_lower'), 'supplierPriceErrNotLower')
  assert.equal(message('supplier_month_price_invoiced'), 'supplierPriceErrInvoiced')
  assert.equal(message('boom', '42501'), 'supplierFigErrManage')
  assert.equal(message('boom'), 'supplierPriceSaveFailed')
  assert.deepEqual(
    plain(lib.SUPPLIER_MONTH_PRICE_FIELD_RULES.map((rule) => [rule.match, rule.field])),
    [
      ['supplier_month_price_reason_required', 'reason'],
      ['supplier_month_price_reason_invalid', 'reason'],
      ['supplier_month_price_not_lower', 'price'],
      ['supplier_month_price_invalid', 'price'],
      ['invalid_note', 'note'],
      // 0261 «ايجار الشهر للاضافي».
      ['supplier_month_additional_not_lower', 'additional_price'],
      ['supplier_month_additional_invalid', 'additional_price'],
      ['supplier_month_additional_no_amount', 'additional_price'],
    ],
  )
  // The PO line guard's refusal is shown on the PO screen.
  assert.match(read('src', 'lib', 'purchasing.ts'), /supplier_month_price_conflict: 'supplierPoErrorMonthPriceConflict'/)
})

test('the form schema checks what the database checks', () => {
  const validation = read('src', 'lib', 'formValidation.ts')
  const schema = validation.slice(
    validation.indexOf('export const supplierMonthPriceFormSchema'),
    validation.indexOf('/** The supplier\'s own amount'),
  )
  assert.match(schema, /issue\('note', 'supplierPriceErrNoteTooLong'\)/)
  assert.match(schema, /price <= 0 \|\| price > SUPPLIER_MONTH_PRICE_MAX\)\s+issue\('price', 'supplierPriceErrNumber'\)/)
  assert.match(schema, /price >= form\.po_price\)\s+issue\('price', 'supplierPriceErrNotLower'\)/)
  assert.match(schema, /issue\('reason', 'supplierPriceErrReasonRequired'\)/)
  // Empty is the PO price: no reason asked (0261: both empty).
  assert.match(schema, /if \(price === null && additional === null\) return/)
})

test('the dialog: the field after the figures, reason and note once typed, two writes at most', () => {
  const dialog = read('src', 'components', 'supplierInvoices', 'SupplierFiguresDialog.tsx')
  const field = dialog.indexOf('data-field="month_price"')
  assert.ok(field > dialog.indexOf('data-field="additional"'))
  assert.ok(field < dialog.indexOf('<div data-field="reason">'))
  assert.match(dialog, /label=\{optionalLabel\('supplierPriceLabel'\)\}/)
  assert.match(dialog, /\{priceTyped && \(\s+<div className="grid grid-cols-2 gap-3">\s+<div data-field="month_reason">/)
  assert.match(dialog, /label=\{optionalLabel\('supplierPriceNote'\)\}/)
  // Only on a priced PO line.
  assert.match(dialog, /const showBasicPrice = poPrice !== null && priceUnit !== null/)
  // 0261: either field shows the part.
  assert.match(dialog, /const showPrice = showBasicPrice \|\| showAdditionalPrice/)
  // The figures first, then the price, each only when it changed.
  const submit = dialog.slice(dialog.indexOf('const submit'))
  assert.ok(submit.indexOf('setCardMonthSupplierFigures(') < submit.indexOf('setCardMonthSupplierPrice('))
  assert.match(submit, /if \(figuresChanged\)/)
  assert.match(submit, /if \(priceChanged\)/)
  assert.match(submit, /mapDatabaseErrorToField\(\s+result\.error,\s+SUPPLIER_MONTH_PRICE_FIELD_RULES,/)
  // A closing after a partial save still reloads.
  assert.match(dialog, /if \(savedSomethingRef\.current\) onSaved\(true\)/)
  assert.match(read('src', 'lib', 'supplierInvoicesData.ts'), /supabase\.rpc\(\s+'set_card_month_supplier_price',/)
})

// --- The list, the statement, the export, the invoice ---------------------------------------

test('both readers select the nine 0244 columns, the invoice lines the frozen ones', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  for (const column of [
    'supplier_po_price', 'supplier_month_price', 'supplier_month_price_reason',
    'supplier_month_price_note', 'supplier_month_price_applied', 'supplier_month_price_updated_at',
    'supplier_month_price_updated_by_name', 'supplier_due_basic_at_po_price', 'supplier_month_discount',
  ]) {
    assert.match(data, new RegExp(`'${column}',`), column)
    // Both readers return it: 0244's supplier_invoice_waiting_units and
    // 0245's supplier_dues_unit_months.
    assert.match(WAITING, new RegExp(`\\b${column}\\b`), `0244 ${column}`)
    assert.match(DUES, new RegExp(`\\b${column}\\b`), `0245 ${column}`)
  }
  const lines = data.slice(data.indexOf('const LINE_SELECT'), data.indexOf("].join(',')", data.indexOf('const LINE_SELECT')))
  for (const column of ['po_price', 'month_price', 'month_price_reason', 'amount_basic_at_po_price'])
    assert.match(lines, new RegExp(`'${column}',`), column)
})

test('the statement: the unit at the PO price, then a numbered negative discount row', () => {
  const statement = plain(lib.statementOf([discounted(), row({ card_month_id: 'm2', equipment_code: 'U2' })]))
  assert.deepEqual(
    statement.lines.map((line) => [line.number, line.code, line.discount, line.quantity, line.amount]),
    [
      [1, 'TK-TH-03', null, 240, 13384.62],
      [2, 'TK-TH-03', 'early_payment', null, -923.08],
      [3, 'U2', null, 240, 13384.62],
    ],
  )
  const [unit, discount] = statement.lines
  assert.equal(unit.unitPrice, lib.statementUnitPrice(14500, 'month', 260))
  assert.equal(discount.unitPrice, null)
  assert.equal(discount.vat, -138.46)
  assert.equal(discount.total, -1061.54)
  assert.equal(discount.group, unit.group)
  // The two rows add up to the stored due.
  assert.equal(Math.round((unit.amount + discount.amount) * 100) / 100, 12461.54)
  // «اخرى» reads «خصم على الايجار» (the drawing's proposal).
  const other = plain(lib.statementOf([discounted({ supplier_month_price_reason: 'other' })]))
  assert.equal(other.lines[1].discount, 'other')
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  assert.match(sheet, /early_payment: 'supplierStmtEarlyDiscount',\s+other: 'supplierStmtRentDiscount',/)
  assert.match(sheet, /\{line\.discount \? <span>—<\/span> : <Money value=\{line\.unitPrice\} \/>\}/)
})

test('the table and the invoice page show the month price over the struck PO price', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /<SupplierPrice\s+price=\{row\.supplier_price\}\s+unit=\{row\.supplier_rate_unit\}\s+poPrice=\{shownMonthPrice\(row\)\?\.poPrice \?\? null\}/)
  const card = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceLinesCard.tsx')
  assert.match(card, /<SupplierPrice\s+price=\{row\.price\}\s+unit=\{row\.rate_unit\}/)
  assert.match(card, /toNumber\(row\.month_price\) !== null\s+\? toNumber\(row\.po_price\)/)
  const price = read('src', 'components', 'supplierInvoices', 'SupplierPrice.tsx')
  assert.match(price, /<Badge tone="info" size="sm">\s+\{t\('supplierMonthPriceBadge'\)\}/)
  assert.match(price, /<s aria-hidden="true" className="text-xs tabular-nums text-muted">/)
  assert.match(price, /t\('supplierMonthPricePoWas'\)/)
  assert.doesNotMatch(price, /\b(gray|slate|zinc|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{3,6}\b/)
})

// --- The copy -----------------------------------------------------------------------------

test('the copy: both languages, the drawing\'s words, no hamza-alif', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierPriceLabel', 'supplierPriceHint', 'supplierPricePlaceholder', 'supplierPricePreview',
    'supplierPriceReason', 'supplierPriceReasonPlaceholder', 'supplierPriceReasonEarly',
    'supplierPriceReasonOther', 'supplierPriceNote', 'supplierPriceErrNumber',
    'supplierPriceErrNotLower', 'supplierPriceErrReasonRequired', 'supplierPriceErrNoteTooLong',
    'supplierPriceErrOwned', 'supplierPriceErrNoPo', 'supplierPriceErrUnpriced',
    'supplierPriceErrInvoiced', 'supplierPriceErrBusy', 'supplierPriceSaveFailed',
    'supplierPriceFiguresSaved', 'supplierMonthPriceBadge', 'supplierMonthPricePoWas',
    'supplierStmtEarlyDiscount', 'supplierStmtRentDiscount', 'supplierExportMonthPrice',
    'supplierPoErrorMonthPriceConflict',
  ]
  const values = (key) =>
    [...source.matchAll(new RegExp(`^    ${key}: '((?:[^'\\\\]|\\\\.)*)',$`, 'gm'))].map((m) => m[1])
  const ar = new Map()
  for (const key of keys) {
    const found = values(key)
    assert.equal(found.length, 2, key)
    ar.set(key, found[0])
    assert.doesNotMatch(found[0], /[أإآ]/, key)
    assert.doesNotMatch(found[0], /(^|\s)تم(\s|$)|بنجاح|يرجى|حدث خط|لم يتم|اضغط|انقر/, key)
  }
  // 0261 (owner 2026-12-20): «ايجار هذا الشهر» became «ايجار الشهر».
  assert.equal(ar.get('supplierPriceLabel'), 'ايجار الشهر')
  assert.equal(ar.get('supplierPriceHint'), 'لهذا الشهر فقط، واقل من سعر امر الشراء. الشهر القادم يرجع على امر الشراء')
  assert.equal(ar.get('supplierPricePlaceholder').replace('{price}', '14,500 / شهر'), 'حسب امر الشراء (14,500 / شهر)')
  assert.equal(
    ar.get('supplierPricePreview').replace('{due}', '12,461.54').replace('{po}', '13,384.62').replace('{discount}', '923.08'),
    'المستحق 12,461.54 بدل 13,384.62 والخصم 923.08',
  )
  assert.equal(ar.get('supplierPriceReason'), 'سبب التخفيض')
  assert.equal(ar.get('supplierPriceReasonEarly'), 'سداد مبكر')
  assert.equal(ar.get('supplierPriceReasonOther'), 'اخرى')
  assert.equal(ar.get('supplierPriceNote'), 'ملاحظة السعر')
  assert.equal(ar.get('supplierPriceErrNotLower').replace('{price}', '14,500'), 'اكتب سعرا اقل من سعر امر الشراء (14,500)')
  assert.equal(ar.get('supplierMonthPriceBadge'), 'سعر الشهر')
  assert.equal(ar.get('supplierStmtEarlyDiscount'), 'خصم سداد مبكر')
  assert.equal(ar.get('supplierStmtRentDiscount'), 'خصم على الايجار')
  assert.equal(values('supplierStmtEarlyDiscount')[1], 'Early payment discount')
  assert.equal(ar.get('supplierExportMonthPrice'), 'سعر الشهر')
})
