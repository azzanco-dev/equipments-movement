// «كشف حساب» of «مديونيات العملاء», the printed sheet, owner 2026-12-27:
//   «بالنسبة لكشف الحساب نبغى نصغر الخط اكثر
//    البيان بيكون فاتورة مبيعات في كل الاحوال
//    والسداد بيكون سداد - خيار السداد
//    رمز الريال شيله, خليه فقط في الرصيد الاجمالي المستحق تحت
//    شهر الاعمال, خليه 01/2026, 12/2026»
// The labels and the month run; the sheet is read as source.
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
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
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

const lib = load('receivables')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const AR = TRANSLATIONS.slice(0, TRANSLATIONS.indexOf('\n  en: {'))
const EN = TRANSLATIONS.slice(TRANSLATIONS.indexOf('\n  en: {'))
const pick = (block, key) => {
  const match = block.match(new RegExp(`\\n    ${key}: '([^']*)',`))
  assert.ok(match, key)
  return match[1]
}
const ar = (key) => pick(AR, key)
const en = (key) => pick(EN, key)
const SHEET = read('src', 'components', 'receivables', 'ReceivableStatementSheet.tsx')

const row = (fields) => ({
  seq: 1,
  row_kind: 'invoice',
  item_kind: 'sales',
  from_balance: false,
  method: null,
  reference: null,
  debit: 0,
  credit: 0,
  balance: 0,
  ...fields,
})

test('«البيان»: every invoice row is «فاتورة مبيعات»', () => {
  for (const [item_kind, from_balance] of [
    ['sales', false],
    ['old', false],
    ['old', true],
    ['balance', true],
    ['balance', false],
  ])
    assert.equal(lib.statementRowLabel(row({ item_kind, from_balance }), ar), 'فاتورة مبيعات')
  assert.equal(lib.statementRowLabel(row({ item_kind: 'old' }), en), 'Sales invoice')
  // The opening row and a credit note keep their words.
  assert.equal(lib.statementRowLabel(row({ row_kind: 'opening' }), ar), 'رصيد اول الفترة')
  assert.equal(
    lib.statementRowLabel(row({ row_kind: 'credit_note', credit_note_number: 'CN-4' }), ar),
    'اشعار دائن CN-4',
  )
})

test('«البيان»: a payment is «سداد - <its method>», «سداد» alone without one', () => {
  const payment = (method, item_kind = 'sales') =>
    lib.statementRowLabel(row({ row_kind: 'payment', item_kind, method }), ar)
  assert.equal(payment('transfer'), 'سداد - تحويل بنكي')
  assert.equal(payment('cheque'), 'سداد - شيك')
  assert.equal(payment('cash'), 'سداد - نقدي')
  assert.equal(payment('cheque', 'balance'), 'سداد - شيك')
  assert.equal(payment(null), 'سداد')
  assert.equal(
    lib.statementRowLabel(row({ row_kind: 'payment', method: 'cash' }), en),
    'Payment - Cash',
  )
  // The old words are gone.
  for (const key of ['rcvStatementRowOld', 'rcvStatementRowListed', 'rcvStatementRowBalance'])
    assert.ok(!TRANSLATIONS.includes(`${key}:`), key)
  assert.doesNotMatch(ar('rcvStatementRowPayment'), /[أإآ·]/)
})

// Owner 2026-12-27, second word the same day: «خليه اختصار الشهر OCT NOV 2026».
test('«شهر الاعمال»: the short English month and the year, a range with a dash', () => {
  assert.equal(lib.statementWorkMonth('2026-01-01', null), 'JAN 2026')
  assert.equal(lib.statementWorkMonth('2026-10-01', '2026-10-01'), 'OCT 2026')
  assert.equal(lib.statementWorkMonth('2026-12-01', '2026-12-31'), 'DEC 2026')
  assert.equal(lib.statementWorkMonth('2026-10-01', '2026-11-01'), 'OCT - NOV 2026')
  assert.equal(lib.statementWorkMonth('2025-11-01', '2026-02-01'), 'NOV 2025 - FEB 2026')
  assert.equal(lib.statementWorkMonth(null, null), '')
  assert.equal(lib.statementWorkMonth('', '2026-01-01'), '')
  assert.equal(lib.statementWorkMonth('2026-13-01', null), '')
  assert.match(
    SHEET,
    /<bdi dir="ltr">\s*\{statementWorkMonth\(row\.work_month_from, row\.work_month_to\)\}\s*<\/bdi>/,
  )
  assert.doesNotMatch(SHEET, /invoiceMonthsRange/)
})

test('the final box reads «اجمالي الرصيد» and «من تاريخ» starts on the year', () => {
  assert.equal(ar('rcvStatementDue'), 'اجمالي الرصيد')
  const dialog = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'receivables', 'ReceivableStatementDialog.tsx'),
    'utf8',
  )
  assert.match(
    dialog,
    /const \[from, setFrom\] = useState\(\(\) => `\$\{saudiDateKey\(\)\.slice\(0, 4\)\}-01-01`\)/,
  )
  // «الى تاريخ» stays empty: up to today.
  assert.match(dialog, /const \[to, setTo\] = useState\(''\)/)
})

test('the riyal sign on the final amount only', () => {
  // One <Price>: inside Amount, behind `sign`.
  assert.equal(SHEET.match(/<Price /g).length, 1)
  assert.match(SHEET, /\{sign \? \(\s*<Price value=\{value\} \/>\s*\) : \(\s*<bdi dir="ltr" className="tabular-nums">\s*\{formatSupplierPoPrice\(value\)\}/)
  assert.equal(SHEET.match(/<Amount [^>]*\bsign\b[^>]*\/>/g).length, 1)
  const due = SHEET.slice(SHEET.indexOf("ar('rcvStatementDue')"))
  assert.match(due, /^[^]*?<Amount value=\{totals\.closing\} sign \/>/)
})

test('smaller text: one step down, the title kept', () => {
  assert.match(SHEET, /pt-\[10mm\] text-\[10px\] leading-\[14px\]/)
  assert.match(SHEET, /gap-y-0\.5 text-\[9\.5px\] leading-\[13px\]/)
  assert.match(SHEET, /\$\{TABLE\} text-\[9\.5px\] leading-\[12\.5px\]/)
  assert.match(SHEET, /<dt className="text-\[9\.5px\] text-muted">/)
  assert.match(SHEET, /m-0 text-\[10\.5px\] font-bold/)
  assert.match(SHEET, /text-\[17px\] font-bold leading-\[24px\]/)
  assert.match(SHEET, /text-\[8\.5px\] leading-\[12px\] text-muted/)
  assert.match(SHEET, /text-\[27px\] font-bold leading-\[34px\]/)
  // Nothing of the old sizes left.
  assert.doesNotMatch(SHEET, /text-\[(11\.5|11|12|19)px\]/)
})
