// 0270 (owner 2026-12-21, «ليش ماقدر اعطيها للادمن؟» then «اضفها وطبق»):
// the admin role is locked on «الادوار والصلاحيات» (its permissions page is
// read-only), so the key 0266 added reaches it through a migration, as every
// earlier key did. The other roles still get it from the page.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const migration = read(
  'supabase',
  'migrations',
  '20261221170000_0270_timesheet_extract_admin_grant.sql',
)
const sql = migration
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')

test('0270 grants the key to the admin role only, without a scope', () => {
  assert.match(
    sql,
    /INSERT INTO public\.role_permissions \(role_key, permission_key, scope\)\s+VALUES \('admin', 'timesheets\.extract', NULL\)\s+ON CONFLICT \(role_key, permission_key\) DO NOTHING;/,
  )
  // One grant, nothing removed, no other table written.
  assert.equal(sql.match(/INSERT INTO/g).length, 1)
  assert.doesNotMatch(sql, /\b(DELETE|UPDATE|ALTER|DROP|CREATE)\b/)
  assert.match(sql, /RAISE EXCEPTION '0270: the admin role does not hold/)
})

test('0266 still grants the key to nobody: 0270 is where the admin gets it', () => {
  const first = read(
    'supabase',
    'migrations',
    '20261221100000_0266_timesheet_extract_permission.sql',
  )
  assert.doesNotMatch(first, /INSERT INTO public\.role_permissions/)
  assert.match(first, /'timesheets\.extract', 'operations'/)
})

test('the admin role is the one whose permissions page is read-only', () => {
  const tab = read('src', 'components', 'roles', 'RolePermissionsTab.tsx')
  assert.match(tab, /locked=\{roleKey === 'admin'\}/)
})
