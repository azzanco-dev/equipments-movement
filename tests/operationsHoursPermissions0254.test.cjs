// 0254 (owner 2026-12-17, «نقدر نخلي التشغيل والعمليات لها صلاحية مستقلة؟
// وتحتها ادخال الساعات اعتماد الساعات», then «نعم الابسط»): the hours keys
// hours.manage / hours.approve in the roles group «التشغيل», the eleven
// writers switched with nothing else changed, the screens on the new keys.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261217100000_0254_operations_hours_permissions.sql'
const SQL = read('supabase', 'migrations', FILE)

const MANAGE = [
  'record_equipment_card_month',
  'record_equipment_card_months',
  'delete_equipment_card_month',
  'set_project_month_standard_hours',
  'set_card_month_note',
  'submit_card_months',
]
const APPROVE = [
  'approve_card_months',
  'return_card_months',
  'hold_card_month',
  'release_card_month_hold',
  'return_card_months_to_foreman',
]

/** The text of the last CREATE of a function in a SQL source. */
function lastCreate(source, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let index = -1
  for (const match of source.matchAll(re)) index = match.index
  if (index < 0) return null
  const as = source.indexOf('AS $', index)
  const tagEnd = source.indexOf('$', as + 4)
  const tag = source.slice(as + 3, tagEnd + 1)
  const end = source.indexOf(tag, tagEnd + 1)
  return source
    .slice(index, source.indexOf(';', end) + 1)
    .replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION')
}

/** The previous definition: the latest migration before 0254 that has it. */
function previousCreate(name) {
  const files = fs
    .readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql') && file < FILE)
    .sort()
  let found = null
  for (const file of files) {
    const text = lastCreate(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'), name)
    if (text) found = text
  }
  return found
}

test('0254 sorts right after 0252 (the link-less 0253 of 2026-12-16 was dropped)', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((file) => file.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261216150000_0252_alazani_card_rule.sql')
  assert.ok(!files.some((file) => file.includes('foreman_hours_no_links_all')))
  // A later migration (0255 installment files, ...) never re-creates an
  // hours writer or the two asserts of this file, but 0308: the month's
  // writer without the refusal of an unpriced additional figure (its own
  // test compares the two bodies), still behind hours.manage.
  const RECREATED = {
    '20261229130000_0308_sales_additional_without_contract.sql': 'record_equipment_card_month',
  }
  for (const file of files.filter((name) => name > FILE)) {
    const text = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8')
    for (const name of [...MANAGE, ...APPROVE, 'assert_hours_manage', 'assert_hours_approve'])
      if (RECREATED[file] === name)
        assert.match(lastCreate(text, name), /PERFORM public\.assert_hours_manage\(\);/)
      else assert.equal(lastCreate(text, name), null, `${file} re-creates ${name}`)
  }
})

test('the keys: group operations, require sales.view, the foreman key moved', () => {
  assert.match(SQL, /'hours\.manage', 'operations',\s*'التشغيل: ادخال الساعات'/)
  assert.match(SQL, /'hours\.approve', 'operations',\s*'التشغيل: اعتماد الساعات'/)
  assert.equal((SQL.match(/ARRAY\['sales\.view'\], false, 'database'/g) || []).length, 2)
  assert.match(
    SQL,
    /UPDATE public\.permissions\s+SET group_key = 'operations',\s+name_ar = 'التشغيل: ادخال ساعات الفورمان'[\s\S]*?WHERE key = 'hours\.foreman_entry';/,
  )
  // No alif with hamza or madda in the new copy.
  assert.doesNotMatch(SQL.slice(0, SQL.indexOf('-- D. The eleven writers')), /[أإآ]/)
})

test('the grants copy the parent keys; users.assignments leaves the sales role', () => {
  assert.match(
    SQL,
    /SELECT rp\.role_key, 'hours\.manage', NULL\s+FROM public\.role_permissions rp\s+WHERE rp\.permission_key = 'sales\.manage'/,
  )
  assert.match(
    SQL,
    /SELECT rp\.role_key, 'hours\.approve', NULL\s+FROM public\.role_permissions rp\s+WHERE rp\.permission_key = 'sales\.approve'/,
  )
  assert.match(
    SQL,
    /DELETE FROM public\.role_permissions\s+WHERE role_key = 'sales'\s+AND permission_key = 'users\.assignments';/,
  )
})

test('the asserts are internal and raise their tokens', () => {
  for (const [name, key, token] of [
    ['assert_hours_manage', 'hours.manage', 'hours_manage_required'],
    ['assert_hours_approve', 'hours.approve', 'hours_approve_required'],
  ]) {
    const body = lastCreate(SQL, name)
    assert.ok(body, name)
    assert.ok(body.includes(`has_permission('${key}')`), name)
    assert.ok(body.includes(`RAISE EXCEPTION '${token}'`), name)
    assert.match(body, /SET search_path = public, pg_temp/)
    assert.ok(
      SQL.includes(`REVOKE ALL ON FUNCTION public.${name}() FROM PUBLIC, anon, authenticated;`),
      name,
    )
  }
})

test('the eleven writers differ from their previous body by the assert call only', () => {
  for (const [names, from, to] of [
    [MANAGE, 'assert_sales_manage()', 'assert_hours_manage()'],
    [APPROVE, 'assert_sales_approve()', 'assert_hours_approve()'],
  ]) {
    for (const name of names) {
      const next = lastCreate(SQL, name)
      const before = previousCreate(name)
      assert.ok(next && before, name)
      assert.ok(before.includes(from), `${name} called ${from}`)
      assert.equal(next, before.split(from).join(to), name)
    }
  }
  assert.equal(
    (SQL.match(/^CREATE OR REPLACE FUNCTION public\./gm) || []).length,
    MANAGE.length + APPROVE.length + 2,
  )
  // The foremen's own functions are not touched here.
  for (const name of ['foreman_record_card_months', 'foreman_card_allowed', 'foreman_hours_slots'])
    assert.equal(lastCreate(SQL, name), null, name)
})

test('the screens follow the new keys', () => {
  const hub = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(hub, /const canManage = can\('hours\.manage'\)/)
  assert.match(hub, /const canApprove = can\('hours\.approve'\)/)
  assert.match(hub, /const canInvoice = can\('sales\.manage'\)/)
  assert.match(hub, /bulkInvoiceIds\(rows, selection, canInvoice\)/)
  assert.match(hub, /slotInvoiceable\(row, canInvoice\)/)
  assert.match(
    read('src', 'screens', 'sales', 'CardMonthsBatchScreen.tsx'),
    /const canManage = can\('hours\.manage'\)/,
  )
  assert.match(
    read('src', 'screens', 'sales', 'SalesInvoiceNewScreen.tsx'),
    /const canApprove = can\('hours\.approve'\)/,
  )
  const card = read('src', 'screens', 'sales', 'EquipmentCardDetail.tsx')
  assert.match(card, /const canRecordHours = can\('hours\.manage'\)/)
  assert.doesNotMatch(card, /canManage && SHOW_CARD_MONTHS/)
})

test('the tokens map to messages; the roles page labels the group', () => {
  const hours = read('src', 'lib', 'operationsHours.ts')
  assert.match(hours, /hours_manage_required: 'opsHubErrManageRequired'/)
  assert.match(hours, /hours_approve_required: 'opsHubErrApproveRequired'/)
  assert.match(read('src', 'lib', 'sales.ts'), /hours_manage_required: 'opsHubErrManageRequired'/)
  assert.match(
    read('src', 'lib', 'salesInvoices.ts'),
    /hours_approve_required: 'salesInvoiceErrApproveRequired'/,
  )
  assert.match(read('src', 'lib', 'rolesAdmin.ts'), /operations: 'permissionGroupOperations'/)
  const tr = read('src', 'i18n', 'translations.ts')
  assert.match(tr, /permissionGroupOperations: 'التشغيل'/)
  assert.match(tr, /permissionGroupOperations: 'Operations'/)
  assert.equal((tr.match(/^ {4}opsHubErrManageRequired:/gm) || []).length, 2)
})
