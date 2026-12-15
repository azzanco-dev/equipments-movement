const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0248 (owner 2026-12-15, «ليش صفحة المعدات تثقل على الكل؟», then
// «ايوه، ابدا فيه»): the view equipment_state_rows computes every unit's
// state in one plan, for the state counts of the equipment list. The rule is
// 0195's equipment_state(equipment), word for word; that function and every
// other 0195 object stay untouched. Static checks on the migration text.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261215160000_0248_equipment_state_rows.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => strip(s).replace(/\s+/g, ' ').trim()
const CODE = squash(SQL)
const M0195 = fs.readFileSync(
  path.join(DIR, '20261114120000_0195_nested_workshop_visits.sql'),
  'utf8',
)

test('0248 sorts after 0247, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0248_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261215140000_0247_readers_inlined.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
})

test('it creates one read-only security_invoker view and nothing else', () => {
  assert.match(CODE, /^CREATE VIEW public\.equipment_state_rows WITH \(security_invoker = true\) AS SELECT /)
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 1)
  assert.ok(!/\b(FUNCTION|TRIGGER|TABLE|POLICY|INSERT|UPDATE|DELETE|DROP|ALTER|SECURITY DEFINER)\b/.test(CODE))
  // The project's default privileges give authenticated every right on a new
  // relation: that role is revoked too before SELECT is granted back.
  assert.match(
    CODE,
    /REVOKE ALL ON public\.equipment_state_rows FROM PUBLIC, anon, authenticated; GRANT SELECT ON public\.equipment_state_rows TO authenticated;/,
  )
  assert.equal((CODE.match(/\bGRANT\b/g) || []).length, 1)
})

test('the columns are the id, the list\'s filter columns, «جديدة» and the state', () => {
  const select = CODE.slice(CODE.indexOf('AS SELECT ') + 10, CODE.indexOf(' FROM public.equipment e '))
  const names = select
    .replace(/\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '()')
    .split(',')
    .map((part) => part.trim().split(/\s+AS\s+/).pop().replace(/^e\./, ''))
  assert.deepEqual(names, [
    'id',
    'status',
    'is_active',
    'ownership_status',
    'lessor_id',
    'equipment_is_new',
    'equipment_state',
  ])
  // «جديدة» is the 0129 rule, the window written once.
  assert.ok(CODE.includes('(e.created_at >= now() - public.equipment_new_window()) AS equipment_is_new'))
})

test('the state is the 0195 rule of equipment_state(equipment), word for word', () => {
  const head = 'CREATE OR REPLACE FUNCTION public.equipment_state(p_equipment public.equipment)'
  const from = M0195.indexOf(head)
  assert.ok(from >= 0)
  const body = M0195.slice(M0195.indexOf('AS $$', from) + 5, M0195.indexOf('$$;', from))
  // The function reads one unit (p_equipment.id, FROM (SELECT 1)); the view
  // reads them all (e.id, FROM public.equipment e). Nothing else differs.
  const expected = squash(body)
    .replace(/^SELECT /, '')
    .replace(' FROM (SELECT 1) AS one ', ' AS equipment_state FROM public.equipment e ')
    .replaceAll('p_equipment.id', 'e.id')
  const got = CODE.slice(
    CODE.indexOf('public.equipment_state_from_presence('),
    CODE.indexOf('; COMMENT ON VIEW'),
  )
  assert.equal(got, expected)
})

test('the header says why and what was measured', () => {
  assert.ok(SQL.includes('ليش صفحة المعدات تثقل على الكل؟'))
  assert.ok(SQL.includes('ايوه، ابدا فيه'))
  assert.match(SQL, /mean 6\.8 s over 2,344 calls/)
  assert.match(SQL, /Not changed: equipment_state\(equipment\)/)
})
