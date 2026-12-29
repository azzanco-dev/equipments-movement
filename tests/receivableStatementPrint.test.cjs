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
    /<bdi dir="ltr">\s*\{statementWorkMonth\(\s*row\.work_month_from,\s*row\.work_month_to,?\s*\)\}\s*<\/bdi>/,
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
  const due = SHEET.slice(SHEET.indexOf("t('rcvStatementDue')"))
  assert.match(due, /^[^]*?<Amount value=\{totals\.closing\} sign \/>/)
})

test('smaller text: one step down', () => {
  assert.match(SHEET, /text-\[10px\] leading-\[14px\]/)
  assert.match(SHEET, /gap-y-0\.5 text-\[9\.5px\] leading-\[13px\]/)
  assert.match(SHEET, /\$\{TABLE\} text-\[9\.5px\] leading-\[12\.5px\]/)
  assert.match(SHEET, /<dt className="text-\[9\.5px\] text-muted">/)
  assert.match(SHEET, /m-0 text-\[10\.5px\] font-bold/)
  assert.match(SHEET, /text-\[17px\] font-bold leading-\[24px\]/)
  // Owner 2026-12-29, «شيل هذي من الكشف»: no electronic-issue line.
  assert.doesNotMatch(SHEET, /quotationPrintElectronic/)
  assert.doesNotMatch(read('src', 'lib', 'receivableStatementExcel.ts'), /quotationPrintElectronic/)
  // Nothing of the old sizes left.
  assert.doesNotMatch(SHEET, /text-\[(11\.5|11|12|19)px\]/)
})

// Owner 2026-12-29: «اعتمد القالب الرسمي حق الPDF».
test('the sheet is on the company letterhead', () => {
  assert.match(SHEET, /<LetterheadPages\s+\{\.\.\.\(lang === 'ar'\s+\? \{\s+title: \{\s+ar: title,\s+en: translations\.en\.rcvStatementSheetTitle\.toUpperCase\(\),/)
  assert.match(SHEET, /: \{ titleEn: title \}\)\}/)
  assert.match(SHEET, /letterheadPagedCss\(\{/)
  assert.doesNotMatch(SHEET, /quotationPageCss|printIssuedAtLabel/)
  assert.equal(ar('rcvStatementSheetTitle'), 'كشف حساب')
  assert.equal(en('rcvStatementSheetTitle'), 'Statement of Account')
  // A Latin name keeps its full stop on its own side.
  assert.match(SHEET, /<bdi>\{client\}<\/bdi>/)
  assert.match(SHEET, /<bdi>\{project\}<\/bdi>/)
})

// Owner 2026-12-29: «كشف PDF عربي انقليزي وكشف EXCEL عربي وانقليزي», «ابنها».
test('the sheet in its own language, whatever the site is in', () => {
  assert.match(SHEET, /const t = \(key: TranslationKey\) => translations\[lang\]\[key\]/)
  assert.match(SHEET, /dir=\{lang === 'ar' \? 'rtl' : 'ltr'\}\s+lang=\{lang\}/)
  assert.doesNotMatch(SHEET, /translations\.ar\b/)
  const css = read('src', 'index.css')
  assert.match(css, /\.receivable-statement-sheet\[lang='en'\] \* \{\s+font-family: var\(--font-latin\)/)
  // The numbers of a payment over several invoices.
  const payment = row({ row_kind: 'payment', reference: '101، 102' })
  assert.equal(lib.statementReference(payment, ar), '101، 102')
  assert.equal(lib.statementReference(payment, en, 'en'), '101, 102')
  const projectOf = (id) => id ?? '-'
  assert.equal(lib.statementProject(row({ project_id: 'p1' }), en, projectOf), 'p1')
  assert.equal(lib.statementProject(row({ payment_lines: 2 }), en, projectOf), 'Several projects')
})

test('the dialog: the language and the file type, Arabic and PDF each time', () => {
  const dialog = read('src', 'components', 'receivables', 'ReceivableStatementDialog.tsx')
  assert.match(dialog, /setSheetLang\('ar'\)\s+setFileType\('pdf'\)\s+\}, \[open\]\)/)
  for (const value of ['ar', 'en', 'pdf', 'xlsx'])
    assert.match(dialog, new RegExp(`<RadioGroupItem value="${value}"`), value)
  // The Excel code loads on the press only.
  assert.match(dialog, /await import\('@\/lib\/receivableStatementWorkbook'\)/)
  // With an end date the ages are that day's.
  assert.match(dialog, /if \(to\)\s+return fetchReceivableAgesOnDay\(companyId, projectId, !!wholeCompany, to\)/)
  for (const key of ['rcvStatementIssue', 'rcvStatementLanguage', 'rcvErrStatementExcel']) {
    assert.doesNotMatch(ar(key), /[أإآ]/, key)
    assert.ok(en(key), key)
  }
})

test('the ages on a day add up to the balance of that day', () => {
  const items = [
    { id: 'a', issue_date: '2026-08-06', remaining: '100.00' },
    { id: 'b', issue_date: '2026-10-06', remaining: 0 },
    { id: 'c', issue_date: '2026-11-25', remaining: '40.50' },
    { id: 'd', issue_date: '2026-12-26', remaining: 999 },
  ]
  // b was paid after the day; the share of an item outside is not counted.
  const later = [
    { item_id: 'b', amount: '200.25' },
    { item_id: 'b', amount: 50 },
    { item_id: 'z', amount: 7 },
  ]
  const bands = lib.bandsOnDay(items, later, '2026-12-25')
  assert.equal(bands['0_30'], 40.5) // 30 days on the day itself
  assert.equal(bands['31_60'], 0)
  assert.equal(bands['61_90'], 250.25)
  assert.equal(bands['90_plus'], 100)
  // Settled before the day: nothing left of it.
  assert.equal(lib.bandsOnDay([items[1]], [], '2026-12-25')['61_90'], 0)
  const data = read('src', 'lib', 'receivablesData.ts')
  const reader = data.slice(data.indexOf('export async function fetchReceivableAgesOnDay('))
  assert.match(reader, /\.lte\('issue_date', day\)/)
  assert.match(reader, /\.eq\('status', 'posted'\)\s+\.gt\('paid_on', day\)/)
  assert.match(reader, /\.eq\('status', 'posted'\)\s+\.gt\('issued_on', day\)/)
})
