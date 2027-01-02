// «المتبقي فقط» of «كشف حساب» (owner 2026-12-29, «المتبقي فقط (بحيث تشيل
// السداد والفاتورة حقه)، والكل»): the lines are made from the whole ledger and
// close on its balance. The builders run; the values are made up.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const code = ts.transpileModule(read('src', `${file}.ts`), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  cache.set(file, exports)
  vm.runInThisContext(`(function (exports, require) {${code}\n})`, { filename: file })(exports, (request) =>
    request.startsWith('@/') ? load(request.slice(2)) : require(request),
  )
  return exports
}
const lib = load('lib/receivables')
const { buildStatementSheet } = load('lib/receivableStatementExcel')
const { translations } = load('i18n/translations')

/** A ledger as the readers return it: the running balance counted here. */
function ledger(moves) {
  let balance = 0
  return [
    { seq: 0, row_kind: 'opening', row_date: null, debit: 0, credit: 0, balance: 0 },
    ...moves.map((move, index) => {
      balance = Math.round((balance + Number(move.debit ?? 0) - Number(move.credit ?? 0)) * 100) / 100
      return { seq: index + 1, item_id: null, payment_id: null, item_kind: 'sales', reference: null, method: null, debit: 0, credit: 0, ...move, balance }
    }),
  ]
}
const invoice = (item_id, row_date, debit, more = {}) => ({ row_kind: 'invoice', item_id, row_date, debit, reference: item_id, ...more })
const payment = (payment_id, row_date, credit, item_id = null, more = {}) => ({ row_kind: 'payment', payment_id, item_id, row_date, credit, method: 'transfer', ...more })
const note = (item_id, row_date, credit) => ({ row_kind: 'credit_note', item_id, row_date, credit, credit_note_number: 'CN-1' })
const share = (payment_id, item_id, amount) => ({ payment_id, item_id, amount })
const lines = (rows) => rows.map((row) => [row.item_id, Number(row.debit), Number(row.credit), Number(row.balance)])

test('a settled invoice leaves with its payments; a part paid one shows what remains', () => {
  const rows = ledger([
    invoice('a', '2026-01-10', '1000.00'),
    invoice('b', '2026-02-10', '500.50'),
    invoice('c', '2026-03-10', '200.00'),
    invoice('d', '2026-04-10', '300.00'),
    payment('p1', '2026-05-01', '1000.00', 'a'),
    payment('p2', '2026-05-02', '120.25', 'b'),
    note('c', '2026-05-03', '50.00'),
    note('d', '2026-05-04', '300.00'),
  ])
  const open = lib.openStatementRows(rows, lib.statementShares(rows))
  assert.deepEqual(lines(open), [
    ['b', 500.5, 120.25, 380.25],
    ['c', 200, 50, 150],
  ])
  assert.deepEqual([...open].map((row) => row.row_kind), ['invoice', 'invoice'])
  assert.deepEqual([...open].map((row) => row.seq), [1, 2])
  // The same closing balance in both modes.
  assert.equal(lib.statementTotals(open, 'open').closing, lib.statementTotals(rows).closing)
  assert.equal(lib.statementTotals(open, 'open').closing, 530.25)
})

test('the company ledger: one row per payment, its shares over several invoices', () => {
  const rows = ledger([
    invoice('a', '2026-01-10', 400, { project_id: 'x' }),
    invoice('b', '2026-02-10', 600, { project_id: 'y' }),
    payment('p1', '2026-03-01', 700, null, { payment_lines: 2, reference: 'a، b' }),
  ])
  const open = lib.openStatementRows(rows, [
    share('p1', 'a', '400.00'),
    share('p1', 'b', '300.00'),
    // A payment the ledger does not hold (after its end date) settles nothing.
    share('later', 'b', '300.00'),
  ])
  assert.deepEqual(lines(open), [['b', 600, 300, 300]])
  assert.equal(open[0].project_id, 'y')
  assert.equal(lib.statementTotals(open, 'open').closing, lib.statementTotals(rows).closing)
})

test('paid up to the day on an invoice issued after it: a line in the client’s favour', () => {
  // The ledger up to 2026-03-31 holds the payment but not the invoice of May.
  const rows = ledger([invoice('a', '2026-01-10', 400), payment('p1', '2026-03-01', 90, 'later')])
  const open = lib.openStatementRows(rows, lib.statementShares(rows))
  assert.deepEqual(lines(open), [
    ['a', 400, 0, 400],
    ['later', 0, 90, -90],
  ])
  assert.equal(open[1].advance, true)
  assert.equal(lib.statementRowLabel(open[1], (key) => key), 'rcvStatementRowAdvance')
  assert.equal(lib.statementTotals(open, 'open').closing, 310)
  assert.equal(lib.statementTotals(rows).closing, 310)
  // Nothing open at all.
  const settled = ledger([invoice('a', '2026-01-10', 400), payment('p1', '2026-03-01', 400, 'a')])
  assert.equal(lib.openStatementRows(settled, lib.statementShares(settled)).length, 0)
})

test('reads that disagree stop the statement instead of printing it', () => {
  const rows = ledger([invoice('a', '2026-01-10', 400), payment('p1', '2026-03-01', 90, null)])
  assert.throws(() => lib.openStatementRows(rows, []), /receivable_statement_open_mismatch/)
})

test('the ages of the open lines add up to what remains', () => {
  const rows = ledger([
    invoice('a', '2026-01-10', 1000),
    invoice('b', '2026-12-20', 75.5),
    payment('p1', '2026-12-21', 250, 'a'),
  ])
  const open = lib.openStatementRows(rows, lib.statementShares(rows))
  const bands = lib.openStatementBands(open, '2026-12-29')
  assert.equal(bands['0_30'], 75.5)
  assert.equal(bands['90_plus'], 750)
})

test('the Excel file: its columns, each line less what was settled, the sum as the total', () => {
  const rows = ledger([
    invoice('a', '2026-01-10', 400),
    invoice('b', '2026-02-10', 600),
    payment('p1', '2026-03-01', 100, 'b'),
  ])
  for (const lang of ['ar', 'en']) {
    const word = (key) => translations[lang][key]
    const sheet = buildStatementSheet({
      lang, mode: 'open', t: word, client: 'Sample client', project: 'Sample project',
      from: null, to: null, today: '2026-12-29',
      rows: lib.openStatementRows(rows, lib.statementShares(rows)),
      bands: { '0_30': 0, '31_60': 0, '61_90': 0, '90_plus': 900 },
    })
    const cells = sheet.rows.flatMap((row, r) => row.map((cell, c) => cell && { ...cell, at: `${'ABCDEFGH'[c]}${r + 1}` })).filter(Boolean)
    const at = (value) => cells.find((cell) => cell.value === value)?.at
    assert.ok(at(word('rcvStatementModeOpen')), lang)
    const head = Number(at(word('rcvStatementItemAmount')).slice(1))
    assert.equal(at(word('rcvPaid')), `F${head}`)
    assert.equal(at(word('rcvRemaining')), `G${head}`)
    const formula = (cell) => cells.find((item) => item.at === cell).formula
    assert.equal(formula(`G${head + 1}`), `E${head + 1}-F${head + 1}`)
    assert.equal(formula(`G${head + 2}`), `E${head + 2}-F${head + 2}`)
    assert.equal(formula(`G${head + 3}`), `SUM(G${head + 1}:G${head + 2})`)
    assert.equal(cells.find((item) => item.at === `G${head + 3}`).value, 900)
  }
})

test('the dialog, the sheet and the copy', () => {
  const dialog = read('src', 'components', 'receivables', 'ReceivableStatementDialog.tsx')
  // «الكل» each time it opens; its own row above «اللغة».
  assert.match(dialog, /setMode\('all'\)\s+setSheetLang\('ar'\)/)
  assert.ok(dialog.indexOf('name="rcv-statement-mode"') < dialog.indexOf('name="rcv-statement-lang"'))
  // The whole ledger up to the end date, and the company's shares beside it.
  assert.match(dialog, /readRows\(null, end\),\s+wholeCompany \? fetchReceivableCompanyShares\(companyId, end\) : null/)
  assert.match(dialog, /disabled=\{loading \|\| mode === 'open'\}/)
  const data = read('src', 'lib', 'receivablesData.ts')
  const reader = data.slice(data.indexOf('export async function fetchReceivableCompanyShares('))
  assert.match(reader, /\.eq\('status', 'posted'\)\s+if \(to\) request = request\.lte\('paid_on', to\)/)
  const sheet = read('src', 'components', 'receivables', 'ReceivableStatementSheet.tsx')
  assert.match(sheet, /statementTotals\(rows, mode\)/)
  // Owner 2026-12-30 («شيل كلمة محتوى الكشف من الPDF»): the PDF carries no
  // «محتوى الكشف» fact; the columns and the file name tell the two apart.
  assert.doesNotMatch(sheet, /rcvStatementMode'/)
  assert.match(sheet, /\['rcvStatementItemAmount', 'rcvPaid', 'rcvRemaining'\]/)
  for (const key of ['rcvStatementMode', 'rcvStatementModeAll', 'rcvStatementModeOpen', 'rcvStatementItemAmount', 'rcvStatementRowAdvance']) {
    assert.doesNotMatch(translations.ar[key], /[أإآ]/, key)
    assert.ok(translations.en[key], key)
  }
})
