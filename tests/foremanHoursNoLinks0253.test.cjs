const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0253 (owner 2026-12-16, «مو اتفقنا انه اذا كان بدون اسناد معناها
// تظهر له كل الشركات»): a foreman with NO company link sees and writes every
// unit's hours, as the movement form gives such a user every company and
// project; a linked foreman keeps the 0251 rule exactly.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261216170000_0253_foreman_hours_no_links_all.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const M0251 = fs.readFileSync(path.join(DIR, '20261216140000_0251_foreman_hours_entry.sql'), 'utf8')
const M0252 = fs.readFileSync(path.join(DIR, '20261216150000_0252_alazani_card_rule.sql'), 'utf8')

const slotsOf = (sql) =>
  sql.slice(
    sql.indexOf('CREATE OR REPLACE FUNCTION public.foreman_hours_slots('),
    sql.indexOf('REVOKE ALL ON FUNCTION public.foreman_hours_slots(date)'),
  )

test('0253 sorts after 0252, LF only, two functions, no data', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0253_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0252_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  assert.equal((SQL.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 2)
  assert.doesNotMatch(SQL, /DROP |GRANT |ALTER TABLE|INSERT INTO|UPDATE public|DELETE FROM/)
  assert.ok(SQL.includes('مو اتفقنا انه اذا كان بدون اسناد معناها تظهر له كل'))
})

test('foreman_card_allowed: no link = everything, a linked profile keeps the 0251 rule', () => {
  const body = SQL.slice(
    SQL.indexOf('CREATE OR REPLACE FUNCTION public.foreman_card_allowed('),
    SQL.indexOf('\n$$;', SQL.indexOf('CREATE OR REPLACE FUNCTION public.foreman_card_allowed(')),
  )
  assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(body, /SELECT p_profile_id IS NOT NULL/)
  assert.match(body, /NOT EXISTS \(\s+SELECT 1\s+FROM public\.profile_companies pc0\s+WHERE pc0\.profile_id = p_profile_id\s+\)/)
  // The linked rule is the 0251 one: the same company test and the same two
  // project branches.
  for (const piece of [
    'AND pc.company_id = p_company_id',
    'AND pp.project_id = p_project_id',
    'ON cp.project_id = pp.project_id',
  ]) {
    assert.ok(body.includes(piece), piece)
    assert.ok(M0251.includes(piece), piece)
  }
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.foreman_card_allowed\(uuid, uuid, uuid\) FROM PUBLIC, anon, authenticated;/)
})

test('foreman_hours_slots: the 0252 body with only the card pre-filter widened', () => {
  const before = slotsOf(M0252)
  const after = slotsOf(SQL)
  const oldFilter = `    WHERE c.company_id IN (
      SELECT pc.company_id FROM public.profile_companies pc WHERE pc.profile_id = pr.uid
    )
`
  assert.ok(before.includes(oldFilter))
  const cut = (text) => {
    const at = text.indexOf('    -- 0253:') >= 0 ? text.indexOf('    -- 0253:') : text.indexOf(oldFilter)
    const end = text.indexOf('  )\n  SELECT', at)
    return text.slice(0, at) + text.slice(end)
  }
  // Everything around the filter is identical (columns, the visits logic of
  // 0252, the security clauses); the comment only gains a 0253 sentence.
  const strip = (text) => text.replace(/COMMENT ON FUNCTION[\s\S]*$/, '')
  assert.equal(strip(cut(after)), strip(cut(before)))
  assert.match(after, /WHERE NOT EXISTS \(\s+SELECT 1 FROM public\.profile_companies pc0 WHERE pc0\.profile_id = pr\.uid\s+\)\s+OR c\.company_id IN \(/)
  assert.match(after, /card_month_in_visits/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.foreman_hours_slots\(date\) FROM PUBLIC, anon, authenticated;/)
})

test('the readers and the writer reach the new rule without being recreated', () => {
  // Outside the comments the migration names none of them.
  const code = SQL.split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .replace(/COMMENT ON FUNCTION[\s\S]*?';\n/g, '')
  assert.doesNotMatch(code, /foreman_record_card_months|foreman_hours_units|foreman_hours_counts|foreman_hours_options/)
  // 0251's writer checks every card through foreman_card_allowed, and no
  // later migration recreated it.
  assert.match(M0251, /NOT public\.foreman_card_allowed\(v_uid, v_card\.company_id, v_card\.project_id\)/)
  assert.doesNotMatch(M0252, /FUNCTION public\.foreman_record_card_months/)
})

test('the empty state no longer sends him to ask for an assignment', () => {
  const tr = fs.readFileSync(path.join(ROOT, 'src', 'i18n', 'translations.ts'), 'utf8')
  assert.doesNotMatch(tr, /foremanHoursNoUnitsHint: '[^']*كلم الادارة/)
  assert.match(tr, /foremanHoursNoUnitsHint: '[^']*او كل المعدات اذا ما عندك اسناد/)
  const screen = fs.readFileSync(path.join(ROOT, 'src', 'screens', 'operations', 'ForemanHoursScreen.tsx'), 'utf8')
  // Shown only when the month truly has no unit for him (no filter, no search).
  assert.match(screen, /counts\?\.total === 0 && !search && !companyId && !projectId/)
})
