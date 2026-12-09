const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0233 (owner 2026-12-09, «ابغاك تلغي الي سويته بالكامل»): the
// Takween account of 0226 is undone in full — the scope `takween`, its two
// readers and the role — and the screens no longer know the scope.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const migration = (name) => read('supabase', 'migrations', name)
const MIGRATION = migration('20261209100000_0233_undo_takween_scope.sql')
const M0126 = migration('20261011130000_0126_roles_and_permissions.sql')
const M0127 = migration('20261011140000_0127_permission_keys_in_policies.sql')
const M0145 = migration('20261022140000_0145_undo_company_scope.sql')

/** The SQL without its `--` comment lines. */
const code = (sql) =>
  sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
const squash = (sql) => sql.replace(/\s+/g, ' ').trim()
const slice = (sql, from, to) => {
  const start = sql.indexOf(from)
  assert.notEqual(start, -1, from)
  return sql.slice(start, sql.indexOf(to, start) + to.length)
}

test('0233: the policy is the 0145 policy again, with its comment', () => {
  const policy = (sql) =>
    squash(slice(code(sql), 'CREATE POLICY select_entry_exit_logs', ';'))
  const comment = (sql) =>
    squash(slice(code(sql), 'COMMENT ON POLICY select_entry_exit_logs', ';'))
  assert.equal(policy(MIGRATION), policy(M0145))
  assert.equal(comment(MIGRATION), comment(M0145))
})

test('0233: can_access_movement is the 0127 function again, same grants', () => {
  const fn = (sql) =>
    squash(
      slice(
        code(sql),
        'CREATE OR REPLACE FUNCTION public.can_access_movement(',
        '$$;',
      ),
    )
  assert.equal(fn(MIGRATION), fn(M0127))
  assert.match(
    code(MIGRATION),
    /REVOKE ALL ON FUNCTION public\.can_access_movement\(uuid\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.can_access_movement\(uuid\) TO authenticated;/,
  )
  assert.equal(/GRANT[^;]*\banon\b/.test(code(MIGRATION)), false)
})

test('0233: the catalogue row and the two scope checks are the 0126 ones', () => {
  const sql = code(MIGRATION)
  const shape = (text) =>
    squash(slice(code(text), 'CONSTRAINT permissions_scopes_shape CHECK (', "IS NULL)\n  )"))
  assert.equal(shape(MIGRATION), shape(M0126))
  assert.match(
    sql,
    /CHECK \(scope IN \('all', 'site', 'workshop', 'companies', 'own'\)\);/,
  )
  assert.match(
    sql,
    /SET scopes = ARRAY\['own', 'site', 'workshop', 'companies', 'all'\],/,
  )
  // The two descriptions of 0126, letter for letter.
  for (const line of [
    "'قراءة الحركات والزيارات وصورها وتغييرات السائق. الحركات التي سجلها المستخدم تظهر له دائما.'",
    "'Read movements, visits, their photos and driver changes. A user always sees the movements he recorded.'",
  ]) {
    assert.ok(M0126.includes(line), line)
    assert.ok(sql.includes(line), line)
  }
  assert.match(sql, /WHERE key = 'movements\.read';/)
})

test('0233: the role goes only when nobody holds it and no other role has the scope', () => {
  const sql = code(MIGRATION)
  const guard = sql.indexOf("RAISE EXCEPTION 'takween_role_assigned'")
  const inUse = sql.indexOf("RAISE EXCEPTION 'takween_scope_in_use'")
  const deleteGrants = sql.indexOf(
    "DELETE FROM public.role_permissions WHERE role_key = 'takween';",
  )
  const deleteRole = sql.indexOf(
    "DELETE FROM public.roles WHERE key = 'takween' AND NOT is_system;",
  )
  for (const at of [guard, inUse, deleteGrants, deleteRole])
    assert.notEqual(at, -1)
  assert.ok(guard < inUse && inUse < deleteGrants && deleteGrants < deleteRole)
  // The grants go before the check that would refuse their scope.
  assert.ok(deleteGrants < sql.indexOf('ADD CONSTRAINT role_permissions_scope_check'))
  // No user row is touched.
  assert.equal(/(DELETE FROM|UPDATE) public\.profile_roles/.test(sql), false)
  assert.equal(/(DELETE FROM|UPDATE) public\.profiles/.test(sql), false)
})

test('0233: the screens no longer know the scope', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'src', 'lib', 'ownerScope.ts')), false)
  for (const file of [
    ['src', 'lib', 'types.ts'],
    ['src', 'lib', 'permissions.ts'],
    ['src', 'lib', 'rolesAdmin.ts'],
    ['src', 'lib', 'navPermissions.ts'],
    ['src', 'lib', 'logsTabs.ts'],
    ['src', 'lib', 'globalSearch.ts'],
    ['src', 'lib', 'globalSearchData.ts'],
    ['src', 'components', 'GlobalSearch.tsx'],
    ['src', 'components', 'equipment', 'list', 'EquipmentListFilters.tsx'],
    ['src', 'screens', 'EquipmentDetail.tsx'],
    ['src', 'screens', 'equipment', 'EquipmentListScreen.tsx'],
    ['src', 'screens', 'inquiry', 'EquipmentInquiryScreen.tsx'],
  ]) {
    const source = read(...file)
    assert.equal(/ownerLock|equipmentOwnerLock|ownerScope/.test(source), false, file.join('/'))
  }
  assert.doesNotMatch(read('src', 'lib', 'types.ts'), /'companies' \| 'takween'/)
  assert.doesNotMatch(read('src', 'lib', 'permissions.ts'), /'takween'/)
  assert.doesNotMatch(read('src', 'lib', 'navPermissions.ts'), /'takween'/)
  assert.doesNotMatch(read('src', 'i18n', 'translations.ts'), /permissionScopeTakween/)
})
