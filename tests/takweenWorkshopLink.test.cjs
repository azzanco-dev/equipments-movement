// The workshop link, the receiving side (supabase/takween/
// t0002_workshop_link.sql, owner 2026-12-29): the other company's server
// copies the workshop movements it records for our units into this database.
// Source checks only: the SQL itself is rehearsed on this site's project.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const SQL = read('supabase', 'takween', 't0002_workshop_link.sql')
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const FIXTURE = read('tests', 'fixtures', 'workshopLinkPayload.json')

function body(name) {
  const start = CODE.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return CODE.slice(start, CODE.indexOf('\n$$;', start))
}
const NAMES = [...CODE.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map(
  (m) => m[1],
)

test('t0002 stays out of the migrations chain and touches only its own objects', () => {
  assert.match(SQL, /^-- TAKWEEN'S DATABASE ONLY\./)
  assert.ok(
    !fs
      .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
      .some((file) => /t0002|workshop_copy/.test(file)),
  )
  // Its functions are its own: nothing of the migrations is re-created, so
  // an update from main cannot undo it.
  for (const name of NAMES) assert.match(name, /workshop_copy/, name)
  for (const [, table] of CODE.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g))
    assert.match(table, /^workshop_copy_/)
  for (const [, table] of CODE.matchAll(/ALTER TABLE public\.(\w+)/g))
    assert.match(table, /^workshop_copy_/)
  for (const [, policy] of CODE.matchAll(/(?:CREATE|DROP) POLICY (?:IF EXISTS )?(\w+)/g))
    assert.equal(policy, 'insert_log_photos_workshop_copy')
  assert.ok(!/DISABLE TRIGGER|session_replication_role/.test(CODE))
})

test('every function has a fixed path, is closed to anon, and the writers answer the link account only', () => {
  assert.equal(NAMES.length, 8)
  for (const name of NAMES) {
    assert.match(body(name), /SET search_path = public, pg_temp/, name)
    assert.match(
      CODE,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon`),
      name,
    )
  }
  const granted = [...CODE.matchAll(/GRANT EXECUTE ON FUNCTION public\.(\w+)\(/g)]
    .map((m) => m[1])
    .sort()
  assert.deepEqual(granted, [
    'is_workshop_copy_caller',
    'workshop_copy_apply_unit',
    'workshop_copy_confirm_photo',
    'workshop_copy_expects_photo',
  ])
  for (const name of ['workshop_copy_apply_unit', 'workshop_copy_confirm_photo']) {
    const text = body(name)
    assert.match(
      text.slice(text.indexOf('BEGIN')),
      /^BEGIN\n  IF NOT public\.is_workshop_copy_caller\(\) THEN\n    RAISE EXCEPTION 'workshop_copy_forbidden' USING ERRCODE = '42501';/,
      name,
    )
  }
  assert.match(body('is_workshop_copy_caller'), /c\.link_user_id = auth\.uid\(\)/)
})

test('the payload contract: the same fixture as the sender, and every field of it is read', () => {
  // The sender's test pins the same hash: change both together, with a new
  // contract number.
  assert.equal(
    crypto.createHash('sha256').update(FIXTURE).digest('hex'),
    'c81162e51de255f3e841f6264ba11f579ade0b10c9516d91431e6b694961e1a5',
  )
  const fixture = JSON.parse(FIXTURE)
  const readers = body('workshop_copy_apply_unit') + body('workshop_copy_find_unit')
  for (const key of [
    ...Object.keys(fixture),
    ...Object.keys(fixture.unit),
    ...Object.keys(fixture.movements[0]),
    ...Object.keys(fixture.movements[0].photos[0]),
  ])
    // «unnumbered» stays in contract 1 but decides nothing here since
    // 2026-12-30: a unit with its own code and no plate is matched by the code.
    if (key !== 'unnumbered')
      assert.match(readers, new RegExp(`'${key}'|[{,]${key}[,}]`), key)
  assert.match(readers, /p_payload -> 'contract' IS DISTINCT FROM '1'::jsonb/)
  assert.equal(fixture.contract, 1)
})

test('the copy: workshop rows only, the sender order, the unit key, a stop at the first refusal', () => {
  const apply = body('workshop_copy_apply_unit')
  assert.equal((apply.match(/INSERT INTO public\.entry_exit_logs/g) ?? []).length, 1)
  assert.match(apply, /'workshop', 'manual'/)
  assert.match(apply, /ORDER BY s\.pos/)
  assert.match(apply, /EXIT WHEN v_code IS NOT NULL/)
  // Row locks first, then the sequence trigger's own key.
  const rows = apply.indexOf('FOR UPDATE OF l')
  const key = apply.indexOf('hashtextextended(v_equipment_id::text, 0)')
  assert.ok(rows > 0 && rows < key && key < apply.indexOf('DELETE FROM public.entry_exit_logs'))
  assert.match(apply, /movement_sequence_violations\(v_equipment_id\) > v_before/)
  // An older snapshot is ignored.
  assert.match(apply, /v_unit\.last_version > v_version/)
  // A copy is never marked in a field a user sees.
  assert.ok(!/notes = '|notes \|\|/.test(apply))
})

test('the unit: a generated number needs the same plate, and the unit must be ours', () => {
  const find = body('workshop_copy_find_unit')
  assert.match(find, /ownership_status IS DISTINCT FROM 'takween'/)
  assert.match(find, /v_code ~ '\^U\[0-9A-F\]\+\$'/)
  // A unit with its own code and no plate is matched by the code.
  assert.ok(!/numbering_status|'unnumbered'/.test(find), 'no plate is not a generated number')
  for (const code of ['unit_not_found', 'unit_ambiguous', 'unit_other_owner', 'unit_not_confirmed'])
    assert.ok(find.includes(`'${code}'`), code)
  assert.ok(!/INSERT INTO public\.equipment\b/.test(CODE), 'a unit is never created')
})

test('photos: only an announced name can be uploaded, and nothing can be read or removed', () => {
  assert.equal((CODE.match(/CREATE POLICY/g) ?? []).length, 1)
  assert.match(
    CODE,
    /CREATE POLICY insert_log_photos_workshop_copy ON storage\.objects\nFOR INSERT TO authenticated\nWITH CHECK \(\n  bucket_id = 'log-photos'/,
  )
  assert.match(body('workshop_copy_expects_photo'), /c\.photo_id IS NULL\s+AND NOT c\.stale/)
  const confirm = body('workshop_copy_confirm_photo')
  assert.match(confirm, /NOT BETWEEN 1 AND 10485760/)
  assert.match(confirm, /NOT IN \('image\/jpeg', 'image\/png', 'image\/webp'\)/)
})

test('the account: one key, never an admin, SQL editor only', () => {
  const setup = body('workshop_copy_set_account')
  assert.equal((setup.match(/'movements\.\w+\.\w+'/g) ?? []).length, 1)
  assert.match(setup, /'workshop_copy', 'movements\.workshop\.create', NULL/)
  assert.match(setup, /pr\.role_key = 'admin'/)
  assert.match(
    CODE,
    /REVOKE ALL ON FUNCTION public\.workshop_copy_set_account\(text\)\n  FROM PUBLIC, anon, authenticated;/,
  )
})

test('the tables: RLS on, no client grant', () => {
  for (const table of ['config', 'units', 'movements', 'photos']) {
    assert.ok(CODE.includes(`ALTER TABLE public.workshop_copy_${table} ENABLE ROW LEVEL SECURITY;`))
    assert.ok(
      CODE.includes(`REVOKE ALL ON TABLE public.workshop_copy_${table} FROM PUBLIC, anon, authenticated;`),
    )
  }
  assert.ok(!/GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/.test(CODE))
})
