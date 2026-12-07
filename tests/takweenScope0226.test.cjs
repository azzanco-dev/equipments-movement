const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// The scope `takween` of movements.read and the role «تكوين» (migration
// 0226, owner 2026-12-07: «نبغى نسوي حساب لمستخدم تكوين, بحيث يشوف
// دخولياته»): the movements of Takween-owned units, projects and workshop,
// enforced by the policy of entry_exit_logs and by can_access_movement.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261207100000_0226_takween_movements_scope.sql',
)
const M0145 = read(
  'supabase',
  'migrations',
  '20261022140000_0145_undo_company_scope.sql',
)
const M0127 = read(
  'supabase',
  'migrations',
  '20261011140000_0127_permission_keys_in_policies.sql',
)

/** The SQL without its `--` comment lines. */
const code = (sql) =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
const squash = (sql) => sql.replace(/\s+/g, ' ').trim()

const policyOf = (sql) => {
  const start = sql.indexOf('CREATE POLICY select_entry_exit_logs')
  return sql.slice(start, sql.indexOf(';', start) + 1)
}
const functionOf = (sql, name) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  return sql.slice(start, sql.indexOf('$$;', start) + 3)
}

const TAKWEEN_BRANCH = `
    WHEN 'takween' THEN
      equipment_id IN (
        SELECT e.id
        FROM public.equipment e
        WHERE e.ownership_status = 'takween'
      )`

test('0226: both scope checks accept takween, and only movements.read offers it', () => {
  const sql = code(MIGRATION)
  assert.match(
    sql,
    /scopes <@ ARRAY\['all', 'site', 'workshop', 'companies', 'takween', 'own'\]::text\[\]/,
  )
  assert.match(
    sql,
    /CHECK \(scope IN \('all', 'site', 'workshop', 'companies', 'takween', 'own'\)\)/,
  )
  const updates = sql.match(/UPDATE public\.permissions[\s\S]*?;/g) ?? []
  assert.equal(updates.length, 1)
  assert.match(
    updates[0],
    /SET scopes = ARRAY\['own', 'site', 'workshop', 'companies', 'takween', 'all'\]/,
  )
  assert.match(updates[0], /WHERE key = 'movements\.read';$/)
  // No other key is given the scope anywhere in the file.
  assert.equal(sql.includes('INSERT INTO public.permissions'), false)
})

test('0226: the policy is the 0145 policy plus the takween branch', () => {
  const now = policyOf(code(MIGRATION))
  assert.ok(now.includes(TAKWEEN_BRANCH))
  assert.equal(
    squash(now.replace(TAKWEEN_BRANCH, '')),
    squash(policyOf(code(M0145))),
  )
  assert.match(now, /^CREATE POLICY select_entry_exit_logs ON public\.entry_exit_logs\s+FOR SELECT TO authenticated/)
  assert.match(now, /supervisor_id = auth\.uid\(\)/)
  assert.match(now, /ELSE false\s+END/)
})

test('0226: can_access_movement keeps the 0127 rule and adds the owner test', () => {
  const now = functionOf(code(MIGRATION), 'can_access_movement')
  const before = functionOf(code(M0127), 'can_access_movement')
  assert.match(now, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(now, /l\.supervisor_id = auth\.uid\(\)/)
  // The 0127 scope call, argument for argument.
  const call = /public\.movement_scope_allows\(\s*public\.permission_scope\('movements\.read'\),\s*l\.supervisor_id,\s*l\.movement_context,\s*l\.company_id\s*\)/
  assert.match(before, call)
  assert.match(now, call)
  assert.match(
    now,
    /OR \(\s*public\.permission_scope\('movements\.read'\) = 'takween'\s+AND EXISTS \(\s*SELECT 1\s+FROM public\.equipment e\s+WHERE e\.id = l\.equipment_id\s+AND e\.ownership_status = 'takween'\s*\)\s*\)/,
  )
  const sql = code(MIGRATION)
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.can_access_movement\(uuid\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.can_access_movement\(uuid\) TO authenticated;/,
  )
})

test('0226: movement_scope_allows and the scope-all tests are left alone', () => {
  const sql = code(MIGRATION)
  assert.equal(sql.includes('FUNCTION public.movement_scope_allows'), false)
  assert.equal(sql.includes('get_all_equipment_last_movement'), false)
  assert.equal(sql.includes('movement_audit_logs'), false)
  // Only one function is defined and nothing is granted to anon.
  assert.equal((sql.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 1)
  assert.equal(/GRANT[^;]*\banon\b/.test(sql), false)
})

test('0226: the role «تكوين» reads, exports, inquires and lists equipment, nothing else', () => {
  const sql = code(MIGRATION)
  assert.match(sql, /'takween', 'تكوين', 'Takween',/)
  assert.match(sql, /false, true\s*\);/)
  const grants = [...sql.matchAll(/\('takween', '([a-z_.]+)', ('takween'|NULL)\)/g)].map(
    (match) => `${match[1]}=${match[2]}`,
  )
  assert.deepEqual(grants, [
    "movements.read='takween'",
    'movements.export=NULL',
    'inquiry.view=NULL',
    'equipment.read=NULL',
  ])
  // Seeded only when neither the key nor the Arabic name is taken.
  assert.match(
    sql,
    /IF EXISTS \(\s*SELECT 1\s+FROM public\.roles r\s+WHERE r\.key = 'takween'\s+OR lower\(btrim\(r\.name_ar\)\) = 'تكوين'\s*\) THEN[\s\S]*?RETURN;/,
  )
})

test('0226: the new Arabic copy carries no hamza or madda on alif', () => {
  assert.equal(/[أإآ]/.test(code(MIGRATION)), false)
})
