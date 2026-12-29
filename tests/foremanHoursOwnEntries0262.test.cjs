const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0262 (owner 2026-12-20, «ايوه اعتمدها، اللي سجل دخولها بس» and
// «فنبغى فرز للاعمدة»): the foremen's hours read and write only the units
// whose site entry the foreman recorded, and the units list sorts on the
// server. Static checks on the migration text, no database.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')
const FILE = '20261220120000_0262_foreman_hours_own_entries.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)

function fn(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${name} is there`)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
function latestBefore(name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`)
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < FILE).sort()
  const file = files.filter((f) => re.test(strip(read(f)))).pop()
  assert.ok(file, `an earlier ${name}`)
  return { file, def: fn(strip(read(file)), name) }
}
// Every line of `before` but the dropped ones is in `after`, in order.
function keepsInOrder(before, after, dropped, label) {
  const a = L(after)
  let i = 0
  for (const line of L(before)) {
    if (dropped.some((re) => re.test(line))) continue
    while (i < a.length && a[i] !== line) i++
    assert.ok(i < a.length, `${label}: lost «${line}»`)
    i++
  }
}

const OWN_ENTRY = (card, uid) =>
  new RegExp(
    String.raw`EXISTS \(\s*SELECT 1\s*FROM public\.equipment_card_visits ov\s*` +
      String.raw`JOIN public\.entry_exit_logs oe ON oe\.id = ov\.entry_log_id\s*` +
      String.raw`WHERE ov\.equipment_card_id = ${card}\s*` +
      String.raw`AND oe\.supervisor_id = ${uid}\s*` +
      String.raw`AND oe\.movement_type = 'entry'\s*` +
      String.raw`AND oe\.movement_context = 'site'\s*\)`,
  )

test('the file: after 0261, a version of its own, LF only, ends with NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(FILE > '20261220100000_0261_supplier_month_additional_price.sql')
  assert.equal(files.filter((f) => f.startsWith('20261220120000')).length, 1)
  assert.ok(!SQL.includes('\r'), 'LF only')
  assert.match(SQL.trimEnd(), /DROP FUNCTION public\.foreman_card_allowed\(uuid, uuid, uuid\);\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.ok(SQL.includes('«اللي سجل دخولها بس»'))
  assert.ok(SQL.includes('فنبغى فرز للاعمدة'))
})

test('the latest definitions copied: slots of 0252, units and the writer of 0251', () => {
  assert.equal(latestBefore('foreman_hours_slots').file, '20261216150000_0252_alazani_card_rule.sql')
  assert.equal(latestBefore('foreman_hours_units').file, '20261216140000_0251_foreman_hours_entry.sql')
  assert.equal(latestBefore('foreman_record_card_months').file, '20261216140000_0251_foreman_hours_entry.sql')
  assert.equal(latestBefore('foreman_hours_counts').file, '20261216140000_0251_foreman_hours_entry.sql')
  assert.equal(latestBefore('foreman_hours_options').file, '20261216140000_0251_foreman_hours_entry.sql')
})

test('the slots: verbatim but the card rule, now the own-entry rule', () => {
  // The assignment filter of the cards (three lines) is gone.
  const before = latestBefore('foreman_hours_slots').def.replace(
    /\n\s*WHERE c\.company_id IN \(\n[^\n]*profile_companies[^\n]*\n\s*\)/,
    '',
  )
  const after = fn(CODE, 'foreman_hours_slots')
  keepsInOrder(before, after, [/foreman_card_allowed/], 'slots')
  assert.ok(!before.includes('profile_companies'))
  assert.match(after, /JOIN public\.equipment_cards c\s*ON EXISTS/)
  assert.match(after, OWN_ENTRY('c\\.id', 'pr\\.uid'))
  assert.ok(!after.includes('foreman_card_allowed'))
  assert.ok(!after.includes('profile_companies'))
  assert.ok(!after.includes('profile_projects'))
  assert.match(after, /LANGUAGE sql\s*STABLE\s*SECURITY DEFINER\s*SET search_path = public, pg_temp/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.foreman_hours_slots\(date\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT [^;]*foreman_hours_slots/.test(CODE), 'the slots stay internal')
})

test('the writer: verbatim but the card check, token card_not_assigned kept', () => {
  const before = latestBefore('foreman_record_card_months').def.replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION')
  const after = fn(CODE, 'foreman_record_card_months')
  keepsInOrder(before, after, [/foreman_card_allowed/], 'writer')
  assert.match(after, /^CREATE OR REPLACE FUNCTION public\.foreman_record_card_months\(\s*p_month date,\s*p_items jsonb\s*\)/)
  assert.match(after, new RegExp(String.raw`IF NOT ` + OWN_ENTRY('v_card_id', 'v_uid').source + String.raw` THEN\s*RAISE EXCEPTION 'card_not_assigned'`))
  assert.ok(!after.includes('foreman_card_allowed'))
  assert.match(after, /PERFORM public\.assert_foreman_hours\(\);/)
  assert.match(after, /SECURITY DEFINER\s*SET search_path = public, pg_temp/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.foreman_record_card_months\(date, jsonb\) FROM PUBLIC, anon;/)
  assert.match(CODE, /GRANT EXECUTE ON FUNCTION public\.foreman_record_card_months\(date, jsonb\) TO authenticated;/)
})

test('counts and options follow through the slots (not re-created)', () => {
  for (const name of ['foreman_hours_counts', 'foreman_hours_options']) {
    assert.ok(!new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`).test(CODE), name)
    const def = latestBefore(name).def
    assert.match(def, /FROM public\.foreman_hours_slots\(p_month\) s/, name)
    assert.ok(!def.includes('foreman_card_allowed'), name)
    assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${name}\\(`), name)
  }
})

test('the units: the old signature dropped, sort parameters with defaults', () => {
  assert.match(CODE, /DROP FUNCTION public\.foreman_hours_units\(date, uuid, uuid, text, text, integer, integer\);/)
  const after = fn(CODE, 'foreman_hours_units')
  assert.ok(CODE.indexOf('DROP FUNCTION public.foreman_hours_units(') < CODE.indexOf('CREATE FUNCTION public.foreman_hours_units('))
  assert.match(after, /p_offset integer DEFAULT 0,\s*p_sort text DEFAULT 'company_number',\s*p_direction text DEFAULT 'asc'\s*\)/)
  const before = latestBefore('foreman_hours_units').def
  keepsInOrder(before, after, [/^p_offset integer DEFAULT 0$/, /^ORDER BY s\.status_rank, s\.equipment_code, s\.card_id$/], 'units')
  assert.match(after, /p_sort NOT IN \('company_number', 'code', 'plate', 'state'\)/)
  assert.match(after, /p_direction NOT IN \('asc', 'desc'\)/)
  assert.match(after, /RAISE EXCEPTION 'invalid_sort' USING ERRCODE = '22023'/)
  assert.ok(!after.includes('foreman_card_allowed'))
  assert.match(after, /FROM public\.foreman_hours_slots\(p_month\) s/)
  const SIG = 'date, uuid, uuid, text, text, integer, integer, text, text'
  assert.ok(CODE.includes(`REVOKE ALL ON FUNCTION public.foreman_hours_units(${SIG}) FROM PUBLIC, anon;`))
  assert.ok(CODE.includes(`GRANT EXECUTE ON FUNCTION public.foreman_hours_units(${SIG}) TO authenticated;`))
  assert.ok(CODE.includes(`COMMENT ON FUNCTION public.foreman_hours_units(${SIG}) IS`))
})

test('the units: the natural order, blanks last, the stable tie-break', () => {
  const after = fn(CODE, 'foreman_hours_units')
  assert.match(after, /WHEN 'company_number' THEN NULLIF\(btrim\(s\.contractor_equipment_code\), ''\)/)
  assert.match(after, /WHEN 'code' THEN NULLIF\(btrim\(s\.equipment_code\), ''\)/)
  assert.match(after, /WHEN 'plate' THEN COALESCE\(\s*NULLIF\(btrim\(s\.equipment_plate_number\), ''\),\s*NULLIF\(btrim\(s\.equipment_chassis_number\), ''\)\s*\)/)
  assert.match(after, /lower\(substring\(sk\.txt FROM '\^\[\^0-9\]\*'\)\) AS prefix/)
  assert.match(after, /substring\(sk\.txt FROM '\[0-9\]\+'\)::numeric AS num/)
  const order = after.slice(after.indexOf('ORDER BY'), after.indexOf('LIMIT p_limit'))
  const lines = L(order).slice(1)
  assert.deepEqual(lines, [
    "sk.txt IS NULL AND p_sort <> 'state',",
    "CASE WHEN p_sort = 'state' AND NOT v_desc THEN s.status_rank END ASC,",
    "CASE WHEN p_sort = 'state' AND v_desc THEN s.status_rank END DESC,",
    'CASE WHEN NOT v_desc THEN nk.prefix END ASC,',
    'CASE WHEN v_desc THEN nk.prefix END DESC,',
    'CASE WHEN NOT v_desc THEN nk.num END ASC NULLS FIRST,',
    'CASE WHEN v_desc THEN nk.num END DESC NULLS LAST,',
    'CASE WHEN NOT v_desc THEN sk.txt END ASC,',
    'CASE WHEN v_desc THEN sk.txt END DESC,',
    's.equipment_code, s.card_id',
  ])
  assert.match(after, /v_desc boolean := p_direction = 'desc';/)
  // The state order is the slots' status_rank: returned, pending, review, approved.
  assert.match(fn(CODE, 'foreman_hours_slots'), /WHEN 'returned' THEN 1\s*WHEN 'pending' THEN 2\s*WHEN 'review' THEN 3\s*ELSE 4/)
})

// 0263 (owner «رجعها بالاسناد», the same day) re-creates it and calls it
// again: tests/foremanHoursBackToAssignments0263.test.cjs.
const BACK_0263 = '20261220140000_0263_foreman_hours_back_to_assignments.sql'

test('foreman_card_allowed: dropped, and no later migration calls it (but 0263, which brings it back)', () => {
  const files = fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.sql') && f > '20261216150000_0252_alazani_card_rule.sql' && f !== FILE && f !== BACK_0263)
  // 0305 copies 0263's foreman_hours_slots verbatim (the card's own company
  // number), so it calls the function 0263 brought back.
  const COPIES_0263 = ['20261229100000_0305_second_card_company_number.sql']
  for (const f of files.filter((x) => !COPIES_0263.includes(x)))
    assert.ok(!strip(read(f)).includes('foreman_card_allowed('), f)
  assert.equal((CODE.match(/foreman_card_allowed\(/g) || []).length, 1, 'only the DROP')
})
