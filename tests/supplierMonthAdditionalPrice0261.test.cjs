// Migration 0261 and its screens (owner 2026-12-20, on «فواتير الموردين» ›
// «خيارات» › «تعديل»: «واضف حقل ايجار الاضافي, بيصير حقلين, ايجار الشهر
// وايجار الشهر للاضافي وينعكس على الشهر نفسه لا على الPO»; his answers: the
// month's additional rent only goes DOWN, strictly below the PO line's
// additional amount and above 0, and ONE reason and note for both fields).
// Static checks of the migration, then the pure rules and the wiring.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const FILE = '20261220100000_0261_supplier_month_additional_price.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const SQL = RAW
const M0244 = read('supabase', 'migrations', '20261213120000_0244_supplier_month_price.sql')
const M0252 = read('supabase', 'migrations', '20261216150000_0252_alazani_card_rule.sql')
const M0256 = read('supabase', 'migrations', '20261217130000_0256_supplier_cash_entries.sql')

/** The text from `start` to the first `end` after it. */
function between(text, start, end) {
  const from = text.indexOf(start)
  assert.ok(from >= 0, start)
  const to = text.indexOf(end, from + start.length)
  assert.ok(to >= 0, end)
  return text.slice(from, to + end.length)
}

/** Every line of `older` but the `changed` ones appears in `newer`, in order:
 *  the copy is the older definition verbatim but for the change. */
function keepsLines(older, newer, changed) {
  const lines = newer.split('\n')
  let at = 0
  for (const line of older.split('\n')) {
    if (changed.some((part) => line.includes(part))) continue
    const found = lines.indexOf(line, at)
    assert.ok(found >= 0, `missing or out of order: ${line}`)
    at = found + 1
  }
}

const NEW_COLUMNS = [
  'supplier_po_additional_amount',
  'supplier_month_additional_price',
  'supplier_month_additional_applied',
  'supplier_due_additional_at_po_price',
  'supplier_month_additional_discount',
]

// --- The file ------------------------------------------------------------------------------

test('0261: its own version after 0260, LF only, plain $$ and the closing NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.includes(FILE))
  assert.ok(files.indexOf(FILE) > files.indexOf('20261219160000_0260_merge_split_visits_owner_picks.sql'))
  const versions = files.map((f) => f.split('_')[0])
  assert.equal(versions.filter((v) => v === '20261220100000').length, 1)
  assert.ok(!RAW.includes('\r'), 'LF only')
  assert.ok(!/\$[a-z_]+\$/i.test(SQL.replace(/\$\$/g, '')))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  for (const quote of ['بيصير حقلين', 'وينعكس على', 'الشهر نفسه لا على الPO'])
    assert.ok(SQL.includes(quote), quote)
})

test('A: the table keeps one row per month with either price and one reason', () => {
  assert.match(SQL, /ALTER COLUMN price DROP NOT NULL/)
  assert.match(SQL, /ALTER COLUMN po_price DROP NOT NULL/)
  assert.match(SQL, /ADD COLUMN additional_price numeric\(12, 2\)/)
  assert.match(SQL, /ADD COLUMN po_additional_amount numeric\(12, 2\)/)
  assert.match(SQL, /CHECK \(price IS NULL OR \(po_price IS NOT NULL AND price < po_price\)\)/)
  assert.match(SQL, /CHECK \(additional_price IS NULL OR \(po_additional_amount IS NOT NULL AND additional_price < po_additional_amount\)\)/)
  assert.match(SQL, /CHECK \(price IS NOT NULL OR additional_price IS NOT NULL\)/)
  // The reason and the note stay shared and required as 0244 made them.
  assert.doesNotMatch(SQL, /ALTER COLUMN reason DROP NOT NULL/)
  // No row of an existing table is written: no UPDATE, no INSERT outside the
  // function bodies, no trigger disabled.
  const outside = SQL.replace(/\$\$[\s\S]*?\$\$/g, '')
  assert.doesNotMatch(outside, /^\s*(UPDATE|INSERT|DELETE)\b/m)
  assert.doesNotMatch(outside, /DISABLE TRIGGER/)
})

test('B: the five-argument writer, its refusals and the kept 4-argument call', () => {
  const writer = between(
    SQL,
    'CREATE FUNCTION public.set_card_month_supplier_price(',
    '$$;',
  )
  assert.match(writer, /p_additional_price numeric,/)
  assert.match(writer, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(writer, /PERFORM public\.assert_purchasing_manage\(\);/)
  for (const token of [
    'supplier_month_additional_invalid',
    'supplier_month_additional_no_amount',
    'supplier_month_additional_not_lower',
    'supplier_month_price_not_lower',
    'supplier_month_price_reason_required',
    'supplier_month_price_invoiced',
    'supplier_month_price_busy',
  ])
    assert.match(writer, new RegExp(`RAISE EXCEPTION '${token}'`), token)
  assert.match(writer, /v_clear boolean := p_price IS NULL AND p_additional_price IS NULL/)
  assert.match(writer, /IF v_additional >= v_line\.additional_shift_amount THEN/)
  // The lock order of 0244: the line, the card, the month, the row.
  const order = ['FOR SHARE', 'equipment_cards c WHERE c.id = v_card_id FOR UPDATE', 'equipment_card_months m', 'card_month_supplier_prices p']
  let at = 0
  for (const part of order) {
    const found = writer.indexOf(part, at)
    assert.ok(found >= at, part)
    at = found
  }
  for (const field of ["'additional_price'", "'old_additional_price'", "'po_additional_amount'"])
    assert.ok(writer.includes(field), field)
  // No new token is a substring of another (the screens match with includes()).
  const tokens = Object.keys(lib.SUPPLIER_MONTH_PRICE_ERROR_MESSAGES)
  for (const a of tokens)
    for (const b of tokens) if (a !== b) assert.ok(!b.includes(a) || a === 'invalid_note', `${a} in ${b}`)
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.set_card_month_supplier_price\(uuid, numeric, numeric, text, text\) TO authenticated;/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.set_card_month_supplier_price\(uuid, numeric, numeric, text, text\) FROM PUBLIC, anon;/)
  // The live screen's call keeps working and keeps the stored additional.
  const wrapper = between(SQL, 'CREATE OR REPLACE FUNCTION public.set_card_month_supplier_price(', '$$;')
  assert.doesNotMatch(wrapper, /p_additional_price/)
  assert.match(wrapper, /v_old\.additional_price/)
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.set_card_month_supplier_price\(uuid, numeric, text, text\) TO authenticated;/)
})

test('D: the PO line guard watches the additional amount too', () => {
  const guard = between(SQL, 'CREATE OR REPLACE FUNCTION public.guard_supplier_line_month_price()', '$$;')
  assert.match(guard, /NEW\.additional_shift_amount IS NOT DISTINCT FROM OLD\.additional_shift_amount/)
  assert.match(guard, /p\.additional_price < OLD\.additional_shift_amount/)
  assert.match(guard, /RAISE EXCEPTION 'supplier_month_price_conflict'/)
  assert.match(SQL, /DROP TRIGGER supplier_po_equipment_month_price_guard ON public\.supplier_po_equipment;/)
  assert.match(SQL, /BEFORE UPDATE OF price, rate_unit, additional_shift_amount ON public\.supplier_po_equipment/)
})

test('E: the two hours views are 0252 verbatim but for the effective additional', () => {
  for (const view of ['sales_card_months', 'sales_card_month_slots']) {
    const start = `CREATE OR REPLACE VIEW public.${view}\n`
    const end = `GRANT SELECT ON public.${view} TO authenticated;`
    const older = between(M0252, start, end)
    const newer = between(SQL, start, end)
    assert.match(newer, /WITH \(security_invoker = true\)/)
    keepsLines(older, newer, [
      'sc.supplier_additional_shift_amount AS supplier_additional_amount,',
      'END AS supplier_month_discount',
      'sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,',
      'END AS supplier_due_basic_at_po_price',
      ') mp',
      "COMMENT ON VIEW",
      "'0172/0185/0189",
    ])
    assert.match(newer, /  ma\.amount AS supplier_additional_amount,/)
    assert.match(newer, /public\.card_month_additional_amount_due\(\n        ma\.amount, sc\.supplier_rate_unit/)
    assert.match(newer, /AND cmp\.additional_price < sc\.supplier_additional_shift_amount/)
    assert.match(newer, /COALESCE\(sil\.month_additional_price, cmp\.additional_price\)/)
    // The five columns at the very END, in this order.
    const select = newer.slice(0, newer.indexOf('\nFROM public.'))
    const tail = select.split('\n').filter((line) => /^\s+(END AS |[a-z_.]+ AS |nd\.)/.test(line)).slice(-5)
    assert.deepEqual(
      tail.map((line) => line.trim().replace(/,$/, '').split(/ AS |\./).pop()),
      NEW_COLUMNS,
    )
    assert.match(newer, new RegExp(`REVOKE ALL ON public\\.${view} FROM PUBLIC, anon;`))
  }
})

test('F: the readers pass the five through; the line freezes the additional', () => {
  // supplier_dues_unit_months: 0256 verbatim plus the columns.
  const start = 'CREATE OR REPLACE VIEW public.supplier_dues_unit_months\n'
  const end = 'AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);'
  const older = between(M0256, start, end)
  const newer = between(SQL, start, end)
  keepsLines(older, newer, ['si.kind AS supplier_invoice_kind'])
  for (const column of NEW_COLUMNS) {
    assert.match(newer, new RegExp(`    s\\.${column},`), column)
    assert.match(newer, new RegExp(`    sl\\.${column},`), column)
  }
  assert.match(newer, /  b\.supplier_month_additional_discount\nFROM base b/)
  // supplier_invoice_waiting_units: dropped and created again, grants kept.
  assert.match(SQL, /DROP FUNCTION public\.supplier_invoice_waiting_units\(date, uuid, text, uuid, uuid\);/)
  const waiting = between(SQL, 'CREATE FUNCTION public.supplier_invoice_waiting_units(', '$$;')
  assert.match(waiting, /  supplier_month_discount numeric,\n[\s\S]*  supplier_month_additional_discount numeric\n\)/)
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.supplier_invoice_waiting_units\(date, uuid, text, uuid, uuid\) TO authenticated;/)
  // supplier_invoice_attach_months: 0244 plus the three frozen columns.
  const attach = between(SQL, 'CREATE OR REPLACE FUNCTION public.supplier_invoice_attach_months(', '$$;')
  const attachOld = between(M0244, 'CREATE OR REPLACE FUNCTION public.supplier_invoice_attach_months(', '$$;')
  keepsLines(attachOld, attach, [
    'po_price, month_price, month_price_reason, amount_basic_at_po_price',
    'CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_month_price_reason END,',
    'v_row.supplier_due_basic_at_po_price',
    "'month_price', CASE WHEN v_row.supplier_month_price_applied THEN v_row.supplier_price END",
  ])
  assert.match(attach, /po_additional_amount, month_additional_price, amount_additional_at_po_price/)
  assert.match(attach, /v_row\.supplier_due_additional_at_po_price\n    \);/)
  // The invoice line's columns and its widened check.
  assert.match(SQL, /ADD COLUMN month_additional_price numeric\(12, 2\)/)
  assert.match(SQL, /ADD COLUMN amount_additional_at_po_price numeric\(14, 2\)/)
  assert.match(SQL, /month_additional_price < po_additional_amount/)
})

// --- The screens -----------------------------------------------------------------------------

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
const lib = loadLib('supplierInvoices')
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

/** A month unit at 14,500 with a 2,600 additional amount, 240 of 260 hours
 *  and 26 additional hours (2,600 × 26 / 260 = 260 at the PO amount). */
function row(overrides = {}) {
  return {
    card_month_id: 'm1', lessor_id: 'L1', owner_class: null, party_name: 'مورد',
    equipment_code: 'TK-TH-03', equipment_type: 'TRUCK HEAD', equipment_plate_number: '7187 JXA',
    equipment_chassis_number: null, status: 'invoiced', supplier_invoice_id: null, blocked_reason: null,
    supplier_rate_unit: 'month', hours: '240', additional_hours: '26', days: null, additional_days: null,
    supplier_hours: '240', supplier_additional_hours: '26', supplier_days: null,
    supplier_additional_days: null, supplier_received_hours: null,
    supplier_received_additional_hours: null, standard_hours: 260,
    supplier_price: '14500', supplier_po_price: '14500', supplier_month_price: null,
    supplier_month_price_reason: null, supplier_month_price_note: null,
    supplier_month_price_applied: false, supplier_due_basic: '13384.62',
    supplier_due_basic_at_po_price: '13384.62', supplier_month_discount: '0.00',
    supplier_additional_amount: '2600', supplier_po_additional_amount: '2600',
    supplier_month_additional_price: null, supplier_month_additional_applied: false,
    supplier_due_additional: '260.00', supplier_due_additional_at_po_price: '260.00',
    supplier_month_additional_discount: '0.00', supplier_due_total: '13644.62',
    ...overrides,
  }
}
const lowered = (overrides = {}) =>
  row({
    supplier_additional_amount: '2000',
    supplier_month_additional_price: '2000',
    supplier_month_additional_applied: true,
    supplier_month_price_reason: 'other',
    supplier_month_price_note: 'اتفاق',
    supplier_due_additional: '200.00',
    supplier_month_additional_discount: '60.00',
    ...overrides,
  })

test('the form starts from the stored additional price and shares one reason', () => {
  assert.deepEqual(plain(lib.initialMonthPrice(lowered())), {
    price: '', additional_price: '2000', reason: 'other', note: 'اتفاق',
    po_price: 14500, po_additional_amount: 2600,
  })
  const values = lib.initialMonthPrice(lowered())
  assert.deepEqual(plain(lib.supplierMonthPriceCall('m1', values)), {
    p_month_id: 'm1', p_price: null, p_additional_price: 2000, p_reason: 'other', p_note: 'اتفاق',
  })
  // Either alone; both empty clears.
  assert.deepEqual(plain(lib.supplierMonthPriceCall('m1', { ...values, additional_price: '' })), {
    p_month_id: 'm1', p_price: null, p_additional_price: null, p_reason: null, p_note: null,
  })
  assert.equal(lib.monthPriceChanged(values, { ...values }), false)
  assert.equal(lib.monthPriceChanged(values, { ...values, additional_price: '1500' }), true)
  assert.equal(lib.monthPriceChanged(values, { ...values, additional_price: '' }), true)
})

test('the line under the field and the struck PO amount in the list', () => {
  const values = lib.initialMonthPrice(lowered())
  assert.deepEqual(plain(lib.monthAdditionalPricePreview(row(), values, '')), {
    due: 200, poDue: 260, discount: 60,
  })
  // The supplier's additional figure typed in the same dialog counts.
  assert.equal(lib.monthAdditionalPricePreview(row(), values, '13').due, 100)
  for (const additional_price of ['2600', '3000', '0', 'abc', ''])
    assert.equal(lib.monthAdditionalPricePreview(row(), { ...values, additional_price }, ''), null)
  assert.equal(lib.shownMonthAdditionalPrice(row()), null)
  assert.deepEqual(plain(lib.shownMonthAdditionalPrice(lowered())), { price: 2000, poPrice: 2600 })
})

test('the statement: the additional row at the PO amount, then its discount row', () => {
  const statement = lib.statementOf([lowered()])
  const lines = statement.lines.map((line) => [line.key, line.additional, line.discount, line.amount])
  assert.deepEqual(plain(lines), [
    ['m1', false, null, 13384.62],
    ['m1:additional', true, null, 260],
    ['m1:additional-discount', true, 'other', -60],
  ])
  assert.equal(statement.subtotal, 13584.62)
})

test('the errors land on the field; the dialog, the screen and the sheets show it', () => {
  const message = (text) => lib.supplierMonthPriceErrorMessage({ message: text })
  assert.equal(message('supplier_month_additional_not_lower'), 'supplierPriceErrAdditionalNotLower')
  assert.equal(message('supplier_month_additional_no_amount'), 'supplierPriceErrAdditionalNoAmount')
  assert.equal(message('supplier_month_additional_invalid'), 'supplierPriceErrAdditionalNumber')
  const dialog = read('src', 'components', 'supplierInvoices', 'SupplierFiguresDialog.tsx')
  assert.ok(dialog.indexOf('data-field="month_price"') < dialog.indexOf('data-field="month_additional_price"'))
  assert.ok(dialog.indexOf('data-field="month_additional_price"') < dialog.indexOf('data-field="month_reason"'))
  // 0278: no «اختياري» word in the dialog.
  assert.match(dialog, /label=\{t\('supplierPriceAdditionalLabel'\)\}/)
  assert.doesNotMatch(dialog, /optionalLabel|t\('optional'\)/)
  assert.match(dialog, /const showAdditionalPrice = poAdditional !== null && priceUnit !== null/)
  assert.match(dialog, /price\.price\.trim\(\) !== '' \|\| price\.additional_price\.trim\(\) !== ''/)
  const schema = read('src', 'lib', 'formValidation.ts')
  assert.match(schema, /additional >= form\.po_additional_amount\)\s+issue\('additional_price', 'supplierPriceErrAdditionalNotLower'\)/)
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /const additionalWas = shownMonthAdditionalPrice\(row\)/)
  assert.match(screen, /<SupplierMonthPriceWas poPrice=\{additionalWas\.poPrice\} \/>/)
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  for (const column of NEW_COLUMNS) assert.match(data, new RegExp(`'${column}',`), column)
  for (const column of ['po_additional_amount', 'month_additional_price', 'amount_additional_at_po_price'])
    assert.match(data, new RegExp(`'${column}',`), column)
  const sheet = read('src', 'components', 'supplierInvoices', 'SupplierStatementPrintSheet.tsx')
  // «لاتضيف شي لسطر الخصم» (owner 2026-12-20): one wording for both.
  assert.match(sheet, /\{ar\(DISCOUNT_KEYS\[line\.discount\]\)\}/)
  assert.doesNotMatch(sheet, /ADDITIONAL_DISCOUNT_KEYS/)
  const exportLib = read('src', 'lib', 'supplierInvoicesExport.ts')
  assert.match(exportLib, /header: t\('supplierExportAdditionalPrice'\)/)
  assert.match(exportLib, /row\.supplier_month_additional_applied\s+\? amount\(row\.supplier_additional_amount\)/)
})

test('the copy: both languages, the owner\'s words, no hamza-alif', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierPriceLabel', 'supplierPriceAdditionalLabel', 'supplierPriceAdditionalHint',
    'supplierPriceErrAdditionalNumber', 'supplierPriceErrAdditionalNotLower',
    'supplierPriceErrAdditionalNoAmount', 'supplierExportAdditionalPrice',
    'supplierExportMonthAdditionalPrice',
  ]
  const values = (key) =>
    [...source.matchAll(new RegExp(`^    ${key}: '((?:[^'\\\\]|\\\\.)*)',$`, 'gm'))].map((m) => m[1])
  for (const key of keys) {
    const found = values(key)
    assert.equal(found.length, 2, key)
    assert.doesNotMatch(found[0], /[أإآ]/, key)
    assert.doesNotMatch(found[0], /(^|\s)تم(\s|$)|بنجاح|يرجى|حدث خط|لم يتم|اضغط|انقر/, key)
  }
  assert.equal(values('supplierPriceLabel')[0], 'ايجار الشهر')
  assert.equal(values('supplierPriceAdditionalLabel')[0], 'ايجار الشهر للاضافي')
})
