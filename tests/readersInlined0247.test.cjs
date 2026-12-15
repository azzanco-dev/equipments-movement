const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0247 (owner 2026-12-15, the slow pages: «ايوه، اشتغل»): ten
// SECURITY INVOKER sql functions lose their SET search_path clause, so the
// planner folds them into the query that calls them. Speed only: no body,
// signature, privilege or result changes. Static checks on the migration
// text, no database.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261215140000_0247_readers_inlined.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')
const statements = CODE.split(';')
  .map((s) => s.replace(/\s+/g, ' ').trim())
  .filter(Boolean)

const TARGETS = [
  'supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text)',
  'supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text)',
  'supplier_dues_stats(date, uuid[], text[], uuid[], uuid[])',
  'sales_hours_rows(date)',
  'sales_hours_hub(date)',
  'sales_hours_attention(date)',
  'card_month_due(numeric, text, numeric, integer, numeric)',
  'card_month_additional_due(numeric, text, numeric, integer, numeric, numeric)',
  'card_month_additional_amount_due(numeric, text, numeric, integer, numeric)',
  'supplier_invoice_blocked_reason(text, text, text, numeric, numeric, boolean)',
]

test('0247 sorts after 0246, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0247_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261215100000_0246_supplier_invoice_payment.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.equal(statements.at(-1), "NOTIFY pgrst, 'reload schema'")
})

test('it only resets search_path, on exactly the ten functions', () => {
  const alters = statements.slice(0, -1)
  assert.deepEqual(
    alters,
    TARGETS.map((t) => `ALTER FUNCTION public.${t} RESET search_path`),
  )
  // Nothing is created, replaced, dropped, granted or written.
  assert.ok(!/\b(CREATE|REPLACE|DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE|SECURITY)\b/.test(CODE))
})

test('every target was created SECURITY INVOKER, in sql, by an earlier migration', () => {
  const earlier = fs
    .readdirSync(DIR)
    .sort()
    .filter((f) => f < FILE)
    .map((f) => fs.readFileSync(path.join(DIR, f), 'utf8'))
  for (const target of TARGETS) {
    const name = target.slice(0, target.indexOf('('))
    // The newest definition of the function before this migration.
    let head = null
    for (const sql of earlier) {
      const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
      let m
      while ((m = re.exec(sql))) head = sql.slice(m.index, sql.indexOf('AS $$', m.index))
    }
    assert.ok(head, name)
    assert.match(head, /LANGUAGE sql/, name)
    assert.doesNotMatch(head, /SECURITY DEFINER/, name)
    assert.match(head, /SET search_path = public, pg_temp/, name)
  }
})

test('no SECURITY DEFINER function is in the list', () => {
  // The project rule: a SECURITY DEFINER function keeps its fixed
  // search_path. These names are definers of the same area and must stay out.
  for (const name of [
    'has_permission',
    'set_supplier_invoice_paid',
    'record_supplier_invoice_event',
    'assert_purchasing_manage',
    'can_access_movement',
    // 0195's helpers: the movement area is left alone (its own test guards it).
    'equipment_state',
    'equipment_state_from_presence',
    'equipment_state_from_movement',
  ])
    assert.ok(!CODE.includes(`public.${name}(`), name)
})

test('the header says why, what was measured and how to undo it', () => {
  assert.ok(SQL.includes('فيه حاجة تحميل صفحات الكروت والعقود بطيئة'))
  assert.ok(SQL.includes('ايوه، اشتغل'))
  assert.match(SQL, /is never\n--     inlined by the planner/)
  assert.match(SQL, /To undo: ALTER FUNCTION … SET search_path = public, pg_temp/)
})
