const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0230 (owner 2026-12-08, «هذي المعدات نبغى نعدل اسم الشركة تبعها
// الى تضامن مركز التنس القدية والمشاريع الى مركز التنس القدية»): a data
// move of 17 project visits, their cards and their supplier POs to another
// client record. Static checks on the migration text, no database.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261208140000_0230_move_qtc_visits_to_its_company.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
// The code without its comments.
const CODE = SQL.split('\n')
  .map((line) => {
    const at = line.indexOf('--')
    return at >= 0 ? line.slice(0, at) : line
  })
  .join('\n')

test('0230 is one migration after 0229, LF only, one DO block', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0230_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0229_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  assert.equal((CODE.match(/DO \$move\$/g) ?? []).length, 1)
  // A data move only: no schema or function statement.
  assert.doesNotMatch(CODE, /CREATE |ALTER |DROP |GRANT |REVOKE /)
})

test('it names the 17 entries of the owner’s file and the records he named', () => {
  const ids = CODE.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g)
  // 4 constants (old company, new company, new project, «موقع القدية») + 17.
  assert.equal(ids.length, 21)
  assert.equal(new Set(ids).size, 21)
  // The target is checked by id AND by name, and its project link exists.
  assert.match(CODE, /IS DISTINCT FROM 'تضامن مركز التنس القدية'/)
  assert.match(CODE, /IS DISTINCT FROM 'مركز التنس القدية'/)
  assert.match(CODE, /FROM public\.company_projects cp/)
  assert.match(CODE, /v_n <> cardinality\(v_entries\)/)
})

test('the order is PO, card, entry, exit, so the 0193 lock passes', () => {
  const po = CODE.indexOf('UPDATE public.supplier_pos sp')
  const card = CODE.indexOf('UPDATE public.equipment_cards c')
  const entry = CODE.indexOf('WHERE l.id = ANY (v_entries);')
  const exit = CODE.indexOf('WHERE l.id = ANY (v_exits);')
  assert.ok(po > 0 && card > po && entry > card && exit > entry)
  // Only the company and the project are written.
  for (const set of CODE.match(/\n\s+SET [^;]+?WHERE/g))
    assert.match(set, /^\n\s+SET company_id = c_new_company,\n\s+project_id = c_new_project\n\s+WHERE$/)
})

test('every trigger stays on: the lock and the audit run', () => {
  assert.doesNotMatch(CODE, /session_replication_role/)
  assert.doesNotMatch(CODE, /DISABLE TRIGGER/i)
})

test('the exit of an entry is its next project movement by (recorded_at, id)', () => {
  assert.match(CODE, /\(n\.recorded_at, n\.id\) > \(en\.recorded_at, en\.id\)/)
  assert.match(CODE, /ORDER BY n\.recorded_at, n\.id\s+LIMIT 1/)
  assert.match(CODE, /x\.movement_type = 'exit'/)
})

test('it refuses what would need a decision', () => {
  for (const refusal of [
    'a card is on a client contract',
    'a card has recorded hours',
    'a PO carries a unit outside this list',
    'a card does not match its entry',
    'a PO does not match its card',
    'an exit does not carry the old company',
    'self-check failed',
  ])
    assert.ok(CODE.includes(`move_0230: ${refusal}`), refusal)
})

test('each PO gets a timeline entry with the old and new names', () => {
  assert.match(CODE, /INSERT INTO public\.supplier_po_events \(supplier_po_id, event_type, payload, actor_id\)/)
  assert.match(CODE, /'reason', 'company_project_moved'/)
  for (const key of ['old_company', 'new_company', 'old_project', 'new_project', 'old_start_date', 'new_start_date'])
    assert.ok(CODE.includes(`'${key}'`), key)
  // The event is written before the PO changes, so it reads the old values.
  assert.ok(
    CODE.indexOf('INSERT INTO public.supplier_po_events') <
      CODE.indexOf('UPDATE public.supplier_pos sp'),
  )
})
