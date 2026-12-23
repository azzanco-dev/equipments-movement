const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0279: the month columns of «نظرة عامة» (owner 2026-12-23).
// Source checks only: one SECURITY INVOKER reader over 0277's item list,
// «اقدم» first with the opening balances, twelve months up to the Saudi
// current month, «متاخرة» taken from 0277's status, no data written.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223130000_0279_receivables_month_columns.sql'
const SQL = fs
  .readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
  .replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')

test('0279 sorts after 0278, writes no data, ends with the schema reload', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261223120000_0278_supplier_additional_split.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(!/\b(INSERT INTO|UPDATE public\.|DELETE FROM|ALTER |DROP )\b/.test(CODE))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.ok(SQL.includes('ابنها على اللوكل'))
})

test('0279 reader: invoker over the 0277 item list, granted to authenticated', () => {
  assert.ok(FLAT.includes('CREATE FUNCTION public.receivable_month_columns() RETURNS TABLE ( seq integer, month date, total numeric, paid numeric, remaining numeric, overdue numeric, items integer ) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp'))
  assert.ok(!FLAT.includes('SECURITY DEFINER'))
  assert.ok(FLAT.includes('FROM public.receivable_item_list i'))
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.receivable_month_columns() FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.receivable_month_columns() TO authenticated;'))
})

test('0279 columns: «اقدم» with the balances, twelve Saudi months, late from 0277', () => {
  assert.ok(FLAT.includes("(date_trunc('month', public.saudi_today()) - interval '11 months')::date AS first_month"))
  assert.ok(FLAT.includes('SELECT 0 AS seq, NULL::date AS month'))
  assert.ok(FLAT.includes('generate_series(1, 12)'))
  assert.ok(FLAT.includes("WHEN i.kind = 'balance' OR i.issue_date < b.first_month THEN 0"))
  // A day ahead counts in the current month; an empty month stays at zero.
  assert.ok(FLAT.includes(', 12 ) END AS seq'))
  assert.ok(FLAT.includes('FROM columns c LEFT JOIN tagged t ON t.seq = c.seq'))
  assert.ok(FLAT.includes("sum(t.remaining) FILTER (WHERE t.status = 'late')"))
  assert.ok(FLAT.includes('ORDER BY c.seq;'))
})
