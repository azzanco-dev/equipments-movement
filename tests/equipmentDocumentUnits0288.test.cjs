// Migration 0288 (owner 2026-12-23, «قائمة المستندات خلي الفلاتر العامة زي
// الصورة»): the four cards count units, «مكتملة» lists the documents of units
// whose every followed document is valid. Readers only, over 0283's view.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223220000_0288_equipment_document_units.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const CODE = squash(RAW)
const CODE_0283 = squash(
  fs.readFileSync(path.join(DIR, '20261223170000_0283_equipment_document_rows.sql'), 'utf8'),
)
const ARGS = 'text, text, uuid[], text[], uuid[], date, date'
const NAMES = ['equipment_document_unit_counts', 'equipment_document_complete_rows']

const between = (text, from, to) => {
  const start = text.indexOf(from)
  assert.ok(start >= 0, from)
  const end = text.indexOf(to, start)
  assert.ok(end > start, to)
  return text.slice(start, end)
}
const fn = (code, name) => {
  const all = between(code, `CREATE FUNCTION public.${name}(`, '$$;')
  const [head, body] = all.split('AS $$')
  return { head: head.trim(), body: body.trim() }
}
const params = (head) => head.slice(head.indexOf('(') + 1, head.indexOf(') RETURNS')).trim()

test('0288 sorts after 0287, two readers only, LF, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf('20261223210000_0287_installment_fixed_amounts.sql'))
  assert.ok(!RAW.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 2)
  const outsideText = CODE.replace(/'(?:[^']|'')*'/g, "''")
  assert.ok(!/\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|TRUNCATE|SECURITY DEFINER)\b/.test(outsideText))
})

test('both: the arguments of 0283, invoker, STABLE, no SET, authenticated only, the view once', () => {
  const old = params(fn(CODE_0283, 'equipment_document_counts').head)
  for (const name of NAMES) {
    const { head, body } = fn(CODE, name)
    assert.equal(params(head), old, name)
    assert.match(head, /LANGUAGE sql STABLE SECURITY INVOKER$/)
    assert.doesNotMatch(head, /\bSET\b/)
    assert.equal((body.match(/FROM public\./g) || []).length, 1, name)
    assert.ok(body.includes('FROM public.equipment_document_rows d WHERE p_owners IS NULL OR d.ownership_status = ANY (p_owners)'))
    assert.ok(CODE.includes(
      `REVOKE ALL ON FUNCTION public.${name}(${ARGS}) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.${name}(${ARGS}) TO authenticated;`,
    ))
  }
  assert.ok(fn(CODE, NAMES[1]).head.includes('RETURNS SETOF public.equipment_document_rows'))
})

test('the search, the type and the period are 0283 word for word in both', () => {
  const old = fn(CODE_0283, 'equipment_document_counts').body
  const search = between(old, '( p_search IS NULL', ' AND (p_owners')
  const rest = old.slice(old.indexOf('AND ( p_type_ids IS NULL'))
  for (const name of NAMES) {
    const { body } = fn(CODE, name)
    assert.ok(body.includes(search), name)
    assert.ok(body.endsWith(rest), name)
  }
})

test('complete: every document of the unit valid, before the filters, in both', () => {
  const counts = fn(CODE, NAMES[0]).body
  const rows = fn(CODE, NAMES[1]).body
  const whole = counts.indexOf("bool_and(d.state = 'valid') OVER (PARTITION BY d.equipment_id) AS complete")
  assert.ok(whole > 0 && whole < counts.indexOf('p_search IS NULL'))
  assert.ok(rows.includes("SELECT u.equipment_id FROM docs u GROUP BY u.equipment_id HAVING bool_and(u.state = 'valid')"))
  assert.ok(counts.includes('count(DISTINCT r.equipment_id) FILTER (WHERE r.complete)'))
  for (const state of ['expired', 'expiring', 'missing'])
    assert.ok(counts.includes(`count(DISTINCT r.equipment_id) FILTER (WHERE r.state = '${state}')`), state)
})

test('the page reads every returned number and both functions', () => {
  const list = read('src/lib/equipmentDocumentList.ts')
  const data = read('src/lib/equipmentDocumentListData.ts')
  const returned = [...between(fn(CODE, NAMES[0]).head, 'RETURNS TABLE', ' LANGUAGE').matchAll(/(\w+) integer/g)].map((m) => m[1])
  assert.equal(returned.length, 8)
  for (const column of returned) assert.ok(list.includes(`source.${column}`), column)
  for (const name of NAMES) assert.ok(data.includes(`'${name}'`), name)
  assert.doesNotMatch(data, /'equipment_document_counts'/)
})
