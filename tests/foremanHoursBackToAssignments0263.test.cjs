const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0263 (owner 2026-12-20, «رجعها بالاسناد»): the foremen's hours go
// back to the assignment rule of 0251 (profile_companies / profile_projects,
// the 0176 rule) after 0262's own-entry rule; the sort of 0262 stays. Static
// checks on the migration text, no database.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')
const FILE = '20261220140000_0263_foreman_hours_back_to_assignments.sql'
const F0251 = '20261216140000_0251_foreman_hours_entry.sql'
const F0252 = '20261216150000_0252_alazani_card_rule.sql'
const F0262 = '20261220120000_0262_foreman_hours_own_entries.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)

// The last definition of a function in a text, from CREATE to its closing $$;
function fn(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${name} is there`)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
// The statement that starts with `head` (a COMMENT / REVOKE / GRANT), to its ';'
// at the end of a line.
function stmt(code, head) {
  const i = code.lastIndexOf(head)
  assert.ok(i >= 0, head)
  return code.slice(i, code.indexOf(';\n', i) + 1)
}

test('the file: after 0262, a version of its own, LF only, ends with NOTIFY, quotes the owner', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(FILE > F0262)
  assert.equal(files.filter((f) => f.startsWith('20261220140000')).length, 1)
  assert.ok(!SQL.includes('\r'), 'LF only')
  assert.match(SQL.trimEnd(), /TO authenticated;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.ok(SQL.includes('«رجعها بالاسناد»'))
  // No data written outside the function bodies, nothing dropped.
  assert.ok(!/^(UPDATE|INSERT|DELETE|DROP)\b/m.test(CODE))
  assert.ok(!CODE.includes('DROP '))
})

test('foreman_card_allowed: verbatim from 0251, with its comment and revoke', () => {
  const src = read(F0251)
  assert.equal(fn(SQL, 'foreman_card_allowed'), fn(src, 'foreman_card_allowed'))
  const COMMENT = 'COMMENT ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) IS'
  assert.equal(stmt(SQL, COMMENT), stmt(src, COMMENT))
  const REVOKE = 'REVOKE ALL ON FUNCTION public.foreman_card_allowed(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;'
  assert.ok(SQL.includes(REVOKE))
  assert.ok(!/GRANT [^;]*foreman_card_allowed/.test(CODE), 'stays internal')
})

test('the slots: verbatim the 0252 (H4) assignment version', () => {
  assert.equal(fn(SQL, 'foreman_hours_slots'), fn(read(F0252), 'foreman_hours_slots'))
  const after = fn(CODE, 'foreman_hours_slots')
  assert.match(after, /JOIN public\.equipment_cards c\s*ON public\.foreman_card_allowed\(pr\.uid, c\.company_id, c\.project_id\)/)
  assert.match(after, /WHERE c\.company_id IN \(\s*SELECT pc\.company_id FROM public\.profile_companies pc WHERE pc\.profile_id = pr\.uid\s*\)/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.foreman_hours_slots\(date\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT [^;]*foreman_hours_slots/.test(CODE), 'the slots stay internal')
})

test('the writer: verbatim 0251 (OR REPLACE), the assignment check, token card_not_assigned', () => {
  const before = fn(read(F0251), 'foreman_record_card_months').replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION')
  const after = fn(SQL, 'foreman_record_card_months')
  assert.equal(after, before)
  assert.match(
    after,
    /IF NOT public\.foreman_card_allowed\(v_uid, v_card\.company_id, v_card\.project_id\) THEN\s*RAISE EXCEPTION 'card_not_assigned'/,
  )
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.foreman_record_card_months\(date, jsonb\) FROM PUBLIC, anon;/)
  assert.match(CODE, /GRANT EXECUTE ON FUNCTION public\.foreman_record_card_months\(date, jsonb\) TO authenticated;/)
})

test('no own-entry predicate left in the re-created functions', () => {
  for (const name of ['foreman_card_allowed', 'foreman_hours_slots', 'foreman_record_card_months']) {
    const def = fn(CODE, name)
    assert.ok(!/supervisor_id\s*=/.test(def), name)
    assert.ok(!def.includes('oe.movement_type'), name)
  }
})

test('the units: not re-created, the sort of 0262 untouched, reads the slots', () => {
  assert.ok(!/CREATE (?:OR REPLACE )?FUNCTION public\.foreman_hours_units\(/.test(CODE))
  const units = fn(strip(read(F0262)), 'foreman_hours_units')
  assert.match(units, /FROM public\.foreman_hours_slots\(p_month\) s/)
  assert.match(units, /p_sort text DEFAULT 'company_number',\s*p_direction text DEFAULT 'asc'/)
  assert.ok(!units.includes('supervisor_id'), 'the rule lives in the slots only')
  // No migration after 0262 but this one touches the units.
  const later = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql') && f > F0262 && f !== FILE)
  for (const f of later) assert.ok(!read(f).includes('foreman_hours_units'), f)
  const SIG = 'date, uuid, uuid, text, text, integer, integer, text, text'
  assert.ok(CODE.includes(`COMMENT ON FUNCTION public.foreman_hours_units(${SIG}) IS`))
  assert.ok(!CODE.includes(`GRANT EXECUTE ON FUNCTION public.foreman_hours_units(`), 'grants of 0262 stand')
})

test('counts and options: not re-created, their comments say the assignments are back', () => {
  for (const [name, sig] of [
    ['foreman_hours_counts', 'date, uuid, uuid, text'],
    ['foreman_hours_options', 'date'],
  ]) {
    assert.ok(!new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`).test(CODE), name)
    const c = stmt(SQL, `COMMENT ON FUNCTION public.${name}(${sig}) IS`)
    assert.match(c, /0263/, name)
    assert.match(c, /assignments/, name)
  }
  for (const name of ['foreman_hours_units', 'foreman_hours_slots', 'foreman_record_card_months']) {
    assert.match(stmt(SQL, `COMMENT ON FUNCTION public.${name}(`), /0263/, name)
  }
})
