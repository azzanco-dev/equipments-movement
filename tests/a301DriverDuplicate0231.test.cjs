const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0231 (owner 2026-12-08, «هذي الدخولية شيل حسين النعمي من سجل
// تغييرات السائقين حقها»): the duplicate driver leaves the open visit of
// A301, the way admin_correct_visit_driver (0166) corrects an entry driver.
// Static checks on the migration text, no database.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261208150000_0231_a301_entry_driver_duplicate_removed.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
// The code without its comments.
const CODE = SQL.split('\n')
  .map((line) => {
    const at = line.indexOf('--')
    return at >= 0 ? line.slice(0, at) : line
  })
  .join('\n')

test('0231 is one migration after 0230, LF only, one DO block', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0231_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0230_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  assert.equal((CODE.match(/DO \$fix\$/g) ?? []).length, 1)
  // A data fix only: no schema or function statement.
  assert.doesNotMatch(CODE, /CREATE |ALTER |DROP |GRANT |REVOKE /)
})

test('it names one entry, one change and the two driver records', () => {
  const ids = CODE.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g)
  assert.equal(ids.length, 4)
  assert.equal(new Set(ids).size, 4)
  assert.ok(CODE.includes("c_entry constant uuid := '23aad7f9-1380-4863-a037-b6ebac34e270'"))
  // The real driver is checked by id AND by name.
  assert.match(CODE, /IS DISTINCT FROM 'حسين سالم عبدالله النعمي'/)
})

test('it locks the entry row, then the key of the sequence trigger', () => {
  const row = CODE.indexOf('FOR UPDATE;')
  const key = CODE.indexOf(
    'pg_advisory_xact_lock(hashtextextended(v_entry.equipment_id::text, 0))',
  )
  const write = CODE.indexOf('UPDATE public.entry_exit_logs l')
  assert.ok(row > 0 && key > row && write > key)
})

test('it writes the entry driver and deletes the one change, nothing else', () => {
  assert.equal((CODE.match(/UPDATE /g) ?? []).length, 1)
  assert.equal((CODE.match(/DELETE FROM /g) ?? []).length, 1)
  assert.match(
    CODE,
    /UPDATE public\.entry_exit_logs l\s+SET driver_id = c_driver,\s+driver_name = v_driver_name\s+WHERE l\.id = c_entry;/,
  )
  assert.match(
    CODE,
    /DELETE FROM public\.movement_driver_changes c\s+WHERE c\.id = c_change;/,
  )
  // The duplicate driver record itself stays.
  assert.doesNotMatch(CODE, /DELETE FROM public\.drivers|UPDATE public\.drivers/)
  assert.doesNotMatch(CODE, /INSERT INTO/)
})

test('every trigger stays on: the audit records the entry update', () => {
  assert.doesNotMatch(CODE, /session_replication_role/)
  assert.doesNotMatch(CODE, /DISABLE TRIGGER/i)
})

test('a correction already made by hand is a no-op, any other state refuses', () => {
  assert.match(
    CODE,
    /IF v_entry\.driver_id = c_driver AND v_changes = 0 THEN\s+RAISE NOTICE [^;]+;\s+RETURN;/,
  )
  for (const refusal of [
    'the entry is not found',
    'the real driver record is not as read',
    'the entry driver is not the duplicate',
    'the driver changes of the entry are not as read',
    'the visit is no longer open',
    'self-check failed',
  ])
    assert.ok(CODE.includes(`fix_0231: ${refusal}`), refusal)
  // An open visit: no later project movement by (recorded_at, id).
  assert.match(CODE, /\(n\.recorded_at, n\.id\) > \(v_entry\.recorded_at, v_entry\.id\)/)
})
