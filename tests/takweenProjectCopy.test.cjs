// The project copy (supabase/takween/t0003_project_copy.sql, owner
// 2026-12-30): the project movements the other company recorded for our units
// are copied into this database, beside the workshop ones of t0002.
// Source checks only: the SQL itself is rehearsed on this site's project.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const SQL = read('supabase', 'takween', 't0003_project_copy.sql')
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')

function body(name) {
  const start = CODE.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return CODE.slice(start, CODE.indexOf('\n$$;', start))
}
const NAMES = [...CODE.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
const APPLY = body('project_copy_apply_unit')

test('t0003 stays out of the migrations chain and touches only its own objects', () => {
  assert.match(SQL, /^-- TAKWEEN'S DATABASE ONLY\. Never run on the first company's database\./)
  assert.ok(
    !fs
      .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
      .some((file) => /t0003|project_copy/.test(file)),
  )
  for (const name of NAMES) assert.match(name, /^project_copy_/, name)
  assert.deepEqual(
    [...CODE.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]),
    ['project_copy_config', 'project_copy_units', 'project_copy_movements'],
  )
  for (const [, table] of CODE.matchAll(/ALTER TABLE public\.(\w+)/g))
    assert.match(table, /^project_copy_/)
  // The only triggers are the updated_at ones of its own tables.
  for (const [, trigger] of CODE.matchAll(/(?:CREATE|DROP) TRIGGER (?:IF EXISTS )?(\w+)/g))
    assert.match(trigger, /^project_copy_\w+_updated_at$/)
  assert.ok(!/(DISABLE|ENABLE) TRIGGER|session_replication_role|POLICY/.test(CODE))
  // Without t0002 (the first company's database) it stops at once.
  assert.match(CODE, /RAISE EXCEPTION 't0003: t0002 is not on this database'/)
})

test('its own mapping, never the one t0002 deletes from', () => {
  assert.ok(!/workshop_copy_(units|movements)\b/.test(CODE))
  assert.ok(!/workshop_copy_apply_unit/.test(CODE))
})

test('functions: a fixed path, closed to anon, the writer answers the link caller only', () => {
  assert.equal(NAMES.length, 4)
  for (const name of NAMES) {
    assert.match(body(name), /SET search_path = public, pg_temp/, name)
    assert.match(
      CODE,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon`),
      name,
    )
  }
  assert.deepEqual(
    [...CODE.matchAll(/GRANT EXECUTE ON FUNCTION public\.(\w+)\(/g)].map((m) => m[1]),
    ['project_copy_apply_unit'],
  )
  assert.match(
    APPLY.slice(APPLY.indexOf('BEGIN')),
    /^BEGIN\n  IF NOT public\.is_workshop_copy_caller\(\) THEN\n    RAISE EXCEPTION 'workshop_copy_forbidden' USING ERRCODE = '42501';/,
  )
  assert.match(
    CODE,
    /REVOKE ALL ON FUNCTION public\.project_copy_set_company\(text\)\n  FROM PUBLIC, anon, authenticated;/,
  )
})

test('the tables: RLS on, no client grant', () => {
  for (const table of ['config', 'units', 'movements']) {
    assert.ok(CODE.includes(`ALTER TABLE public.project_copy_${table} ENABLE ROW LEVEL SECURITY;`))
    assert.ok(
      CODE.includes(`REVOKE ALL ON TABLE public.project_copy_${table} FROM PUBLIC, anon, authenticated;`),
    )
  }
  assert.ok(!/GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/.test(CODE))
})

test('the payload: kind project only, checked before anything is written, every field read', () => {
  const fixture = JSON.parse(read('tests', 'fixtures', 'projectCopyPayload.json'))
  assert.equal(fixture.contract, 1)
  assert.equal(fixture.kind, 'project')
  assert.match(APPLY, /p_payload -> 'contract' IS DISTINCT FROM '1'::jsonb/)
  assert.match(APPLY, /p_payload -> 'kind' IS NOT DISTINCT FROM '"project"'::jsonb/)
  const invalid = APPLY.indexOf("'payload_invalid'")
  assert.ok(invalid > 0 && invalid < APPLY.indexOf('INSERT INTO'))
  assert.ok(invalid < APPLY.indexOf('DELETE FROM'))

  // The unit's code, previous codes and plate are read by t0002's function.
  const find = read('supabase', 'takween', 't0002_workshop_link.sql')
  const readers = APPLY + body('project_copy_find_project') + find
  const movement = fixture.movements[0]
  for (const key of [
    ...Object.keys(fixture),
    ...Object.keys(fixture.unit),
  ])
    // «unnumbered» decides nothing since t0002.
    if (key !== 'unnumbered')
      assert.match(readers, new RegExp(`'${key}'|[{,]${key}[,}]`), key)
  for (const key of [
    ...Object.keys(movement),
    ...Object.keys(movement.driver),
    ...Object.keys(movement.photos[0]),
  ])
    assert.match(APPLY, new RegExp(`'${key}'|[{,]${key}[,}]`), key)
  for (const key of Object.keys(movement.project))
    assert.match(body('project_copy_find_project'), new RegExp(`'${key}'`), key)
  // The header names every field too.
  for (const key of Object.keys(movement)) assert.ok(SQL.includes(`"${key}":`), key)
})

test('the company is the set-up one, the project is matched by name', () => {
  assert.match(APPLY, /SELECT c\.company_id INTO v_company_id FROM public\.project_copy_config c/)
  assert.match(APPLY, /'company_not_set'/)
  assert.equal((APPLY.match(/v_new\.company_id := v_company_id;/g) ?? []).length, 2)
  const find = body('project_copy_find_project')
  assert.ok(find.indexOf('p.name_ar') < find.indexOf('p.name_en'))
  for (const code of ['project_not_found', 'project_ambiguous'])
    assert.ok(find.includes(`'${code}'`), code)
})

test('nothing but movements is created', () => {
  assert.ok(!/INSERT INTO public\.(drivers|companies|projects|equipment|profiles)\b/.test(CODE))
  assert.ok(!/UPDATE public\.(drivers|companies|projects|equipment|profiles)\b/.test(CODE))
  assert.equal((CODE.match(/INSERT INTO public\.entry_exit_logs/g) ?? []).length, 1)
  assert.match(APPLY, /d\.id_number = v_item\.driver_id_number/)
})

test('the copy: site rows, (recorded_at, id) order, the lock order, a stop at the first refusal', () => {
  assert.match(APPLY, /v_item\.movement_type, 'site',\n/)
  assert.match(APPLY, /ORDER BY s\.recorded_at, s\.source_id\n    LOOP/)
  assert.match(APPLY, /ORDER BY l\.recorded_at DESC, l\.id DESC\n    LOOP/)
  assert.match(APPLY, /EXIT WHEN v_code IS NOT NULL/)
  const copy = APPLY.indexOf("hashtextextended('workshop_copy', 0)")
  const rows = APPLY.indexOf('FOR UPDATE OF l')
  const key = APPLY.indexOf('hashtextextended(v_equipment_id::text, 0)')
  assert.ok(copy > 0 && copy < rows && rows < key)
  assert.ok(key < APPLY.indexOf('DELETE FROM public.entry_exit_logs'))
  assert.match(APPLY, /movement_sequence_violations\(v_equipment_id\) > v_before/)
  assert.match(APPLY, /v_unit\.last_version > v_version/)
})

test('the import exemption: one row at a time, only for the missing fact, cleared after it', () => {
  assert.match(
    APPLY,
    /v_import := \(v_item\.movement_type = 'entry' AND v_new\.driver_id IS NULL\)\n\s+OR \(v_item\.movement_type = 'exit' AND v_item\.exit_purpose IS NULL\);/,
  )
  const set = APPLY.indexOf("set_config('app.movement_excel_import', 'true', true)")
  const insert = APPLY.indexOf('INSERT INTO public.entry_exit_logs')
  const clear = APPLY.indexOf("set_config('app.movement_excel_import', '', true)")
  assert.ok(set > 0 && set < insert && insert < clear)
  // No other marker of the migrations is borrowed, no permission is given.
  assert.equal((CODE.match(/set_config\(/g) ?? []).length, 2)
  assert.ok(!/role_permissions|profile_roles/.test(CODE))
})

test('a corrected exit takes the facts of the entry it closes, after the entries', () => {
  assert.match(APPLY, /ORDER BY \(s\.movement_type = 'exit'\), s\.recorded_at, s\.source_id/)
  for (const field of ['company_id', 'project_id', 'contractor_equipment_code', 'driver_id', 'driver_name'])
    assert.ok(APPLY.includes(`v_new.${field} := v_entry.${field};`), field)
  assert.match(APPLY, /FROM public\.movement_driver_changes c\n\s+WHERE c\.entry_log_id = v_entry\.id/)
})

test('photos: the table of t0002, reached through the project mapping only', () => {
  assert.match(APPLY, /INSERT INTO public\.workshop_copy_photos/)
  assert.match(
    APPLY,
    /SET stale = true\n  FROM public\.project_copy_movements m\n  WHERE m\.source_equipment_id = v_source\n    AND c\.movement_id = m\.movement_id/,
  )
  assert.ok(!/DELETE FROM public\.workshop_copy_photos c\n  WHERE/.test(APPLY))
})

test('a refusal is one safe word', () => {
  const codes = body('project_copy_error_code')
  for (const code of ['recorder_not_found', 'project_not_found', 'project_ambiguous',
    'sequence_conflict', 'unit_in_workshop', 'future_time', 'link_role_missing', 'movement_in_use'])
    assert.ok(codes.includes(`'${code}'`), code)
  // «equipment_in_workshop» is part of «exit_equipment_in_workshop».
  assert.ok(codes.indexOf('%exit_equipment_in_workshop%') < codes.indexOf("'%equipment_in_workshop%"))
  assert.match(codes, /ELSE 'apply_failed'/)
  assert.ok(!/RETURN[^;]*SQLERRM/.test(APPLY))
})
