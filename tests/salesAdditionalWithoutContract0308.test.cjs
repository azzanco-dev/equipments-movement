// Migration 0308 (owner 2026-12-29, «طالما هي تقدر تدخل ساعات الاساسي بدون PO
// خليها تدخل الاضافي بدون PO بس مع ظهور التنبيه تحت»): the sales writer of a
// month is 0254 verbatim without the refusal of an additional figure whose
// contract has no additional rent; the invoice still refuses such a month.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261229130000_0308_sales_additional_without_contract.sql'
const SOURCE = '20261217100000_0254_operations_hours_permissions.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const SQL = RAW.replace(/--[^\n]*/g, '')
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()

const HEAD = 'CREATE OR REPLACE FUNCTION public.record_equipment_card_month('
function bodyOf(sql, head = HEAD) {
  const start = sql.indexOf(head)
  assert.ok(start >= 0, head)
  return sql.slice(start, sql.indexOf('\n$$;\n', start) + 5)
}

test('0308: forward only, LF, reloads the schema last', () => {
  assert.equal(files[files.indexOf(FILE) - 1], '20261229120000_0307_home_document_completeness.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.doesNotMatch(SQL, /\b(DROP|DELETE FROM public|ALTER TABLE|GRANT|REVOKE)\b/)
})

test('0308: 0254 is the latest definition before it', () => {
  const define = /FUNCTION public\.record_equipment_card_month\(\s*p_card_id/
  const writers = files.filter((f) =>
    define.test(fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n')),
  )
  assert.equal(writers[writers.indexOf(FILE) - 1], SOURCE)
})

test('0308: the writer is 0254 verbatim but the refusal and its variable', () => {
  const old = bodyOf(fs.readFileSync(path.join(DIR, SOURCE), 'utf8').replace(/\r\n/g, '\n'))
  const from = old.indexOf('  -- A NEW or CHANGED additional figure needs')
  const to = old.indexOf("  -- The standard hours of the month: the record's own")
  assert.ok(from > 0 && to > from)
  const removed = old.slice(from, to)
  assert.equal((removed.match(/RAISE EXCEPTION/g) ?? []).length, 1)
  assert.match(removed, /RAISE EXCEPTION 'additional_shift_pct_missing'/)
  const expected = (old.slice(0, from) + old.slice(to)).replace('  v_pct record;\n', '')
  assert.equal(bodyOf(RAW), expected)
  assert.equal((SQL.match(/CREATE (OR REPLACE )?(FUNCTION|VIEW)/g) ?? []).length, 1)
})

test('0308: the invoice still refuses a month without its additional rent', () => {
  const attach = 'FUNCTION public.sales_invoice_attach_months('
  const latest = files
    .filter((f) => fs.readFileSync(path.join(DIR, f), 'utf8').includes(`CREATE OR REPLACE ${attach}`))
    .pop()
  const body = bodyOf(
    fs.readFileSync(path.join(DIR, latest), 'utf8').replace(/\r\n/g, '\n'),
    `CREATE OR REPLACE ${attach}`,
  )
  assert.match(body, /IF v_row\.additional_pct_missing THEN\s+RAISE EXCEPTION 'additional_shift_pct_missing'/)
  assert.match(SQL, /'public\.sales_invoice_attach_months\(uuid, uuid\[\]\)'::regprocedure\)\) = 0 THEN/)
})
