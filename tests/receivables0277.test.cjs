const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0277: the «مديونيات العملاء» readers. Source checks only: every
// view security_invoker, the readers SECURITY INVOKER (the 0276 RLS decides
// the rows), the 30 days in one place, «متاخرة» winning over a partial
// payment, the age from the Saudi today, the statement's opening line.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223110000_0277_receivables_readers.sql'
const SQL = fs
  .readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
  .replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')

const VIEWS = [
  'receivable_item_list',
  'receivable_project_list',
  'receivable_client_list',
  'receivable_allocation_list',
  'receivable_payment_list',
  'receivable_event_list',
]

test('0277 sorts right after 0276 and writes no data', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261223100000_0276_receivables.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(!/\b(INSERT INTO|UPDATE public\.|DELETE FROM)\b/.test(CODE))
})

test('0277 views are security_invoker and read by authenticated only', () => {
  for (const view of VIEWS) {
    assert.ok(FLAT.includes(`CREATE VIEW public.${view} WITH (security_invoker = true) AS`), view)
    assert.ok(FLAT.includes(`REVOKE ALL ON public.${view} FROM PUBLIC, anon;`), `${view} revoke`)
    assert.ok(FLAT.includes(`GRANT SELECT ON public.${view} TO authenticated;`), `${view} grant`)
  }
  assert.ok(!FLAT.includes('SECURITY DEFINER'))
})

test('0277 status: late wins over partial, from the issue date and the Saudi today', () => {
  assert.match(FLAT, /CREATE FUNCTION public\.receivable_late_days\(\) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS \$\$ SELECT 30; \$\$/)
  assert.ok(FLAT.includes('(public.saudi_today() - r.issue_date) AS age_days'))
  const status = FLAT.slice(FLAT.indexOf('CASE WHEN r.total - pa.paid <= 0'), FLAT.indexOf('AS status'))
  assert.ok(status.indexOf("'paid'") < status.indexOf("'late'"))
  assert.ok(status.indexOf("'late'") < status.indexOf("'partial'"))
  assert.ok(status.includes('public.saudi_today() - r.issue_date > public.receivable_late_days()'))
  // Only posted payments count; a balance listed in full is left out.
  assert.ok(FLAT.includes("AND p.status = 'posted' ) pa ON true"))
  assert.ok(FLAT.includes("WHERE NOT (r.kind = 'balance' AND r.total = 0);"))
})

test('0277 readers: invoker, granted to authenticated', () => {
  for (const [name, args] of [
    ['receivables_board', ''],
    ['receivable_statement', 'uuid, uuid, date, date'],
    ['receivable_late_days', ''],
  ]) {
    assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon;`), name)
    assert.ok(FLAT.includes(`GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`), name)
  }
  assert.match(FLAT, /CREATE FUNCTION public\.receivables_board\(\) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp/)
  assert.match(FLAT, /RETURNS TABLE \( seq integer, row_kind text,[^)]*\) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp/)
  // The four age bands of the board.
  for (const band of ["'0_30'", "'31_60'", "'61_90'", "'90_plus'"]) assert.ok(FLAT.includes(band), band)
})

test('0277 statement: the opening line, the project optional, posted payments only, a stable order', () => {
  const body = FLAT.slice(FLAT.indexOf('CREATE FUNCTION public.receivable_statement('))
  assert.ok(body.includes("'opening'::text AS row_kind"))
  assert.ok(body.includes('WHERE p_from IS NOT NULL AND m.row_date < p_from'))
  assert.ok(body.includes('r.project_id IS NOT DISTINCT FROM p_project_id'))
  assert.ok(body.includes('p.project_id IS NOT DISTINCT FROM p_project_id'))
  assert.ok(body.includes("AND p.status = 'posted'"))
  assert.ok(body.includes('WINDOW w AS (ORDER BY i.row_date, i.ord, i.created_at, i.tie)'))
  assert.ok(body.includes('ORDER BY x.seq;'))
})
