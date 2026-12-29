// The admin home's heavy reads (owner 2026-12-23, «ابدأ بالرئيسية»; side
// note db-speed-plan-2026-12-23.md items 4, 5, 6 and 3). Speed only: every
// number and row the user sees stays the same.
//   * 0280: «يحتاج انتباهك» › «بانتظار الاعتماد» in one pass
//     (supplier_pos_awaiting_approval_count) instead of the computed column
//     unpriced_count once per draft PO.
//   * Afaqy: the stats route no longer reads the state (no figure uses it)
//     and keeps each caller's figures five minutes.
//   * «الورشة حسب الغرض» narrows the page's ONE owner-state snapshot instead
//     of a second request.
//   * 0281: the equipment list filters and sorts by state through the view
//     equipment_state_rows (computed relationship equipment_state_row).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const stripTs = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      Date,
      Math,
      Number,
      Intl,
      URLSearchParams,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

/** Shape checks shared by the two new readers. */
function checkMigration(file, before, signature, head) {
  const raw = fs.readFileSync(path.join(DIR, file), 'utf8')
  const code = squash(raw)
  const files = fs.readdirSync(DIR).sort()
  assert.ok(files.indexOf(file) > files.indexOf(before), file)
  assert.ok(!raw.includes('\r'))
  assert.ok(code.endsWith("NOTIFY pgrst, 'reload schema';"))
  assert.equal((code.match(/\bCREATE\b/g) || []).length, 1)
  assert.ok(
    !/\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|SECURITY DEFINER|STRICT)\b/.test(code),
  )
  const from = code.indexOf(`CREATE FUNCTION public.${signature.split('(')[0]}(`)
  const header = code.slice(from, code.indexOf(' AS $$', from))
  assert.match(header, head)
  // 0247: a sql function with a SET clause is never inlined.
  assert.doesNotMatch(header, /\bSET\b/)
  assert.ok(
    code.includes(
      `REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.${signature} TO authenticated;`,
    ),
  )
  assert.ok(code.includes(`COMMENT ON FUNCTION public.${signature} IS`))
  return code
}

test('0280: one pass, the same rule as unpriced_count = 0, as the caller', () => {
  const code = checkMigration(
    '20261223140000_0280_supplier_pos_awaiting_approval_count.sql',
    '20261223130000_0279_receivables_month_columns.sql',
    'supplier_pos_awaiting_approval_count()',
    /RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER$/,
  )
  assert.match(
    code,
    /SELECT count\(\*\)::integer FROM public\.supplier_pos p WHERE p\.approval_status = 'draft' AND NOT EXISTS \( SELECT 1 FROM public\.supplier_po_equipment l WHERE l\.supplier_po_id = p\.id AND l\.price IS NULL \)/,
  )
  // No gate of its own: RLS decides, as for the head count it replaces.
  assert.doesNotMatch(code, /has_permission/)
})

test('0281: a to-one computed relationship over equipment_state_rows, inlinable', () => {
  const code = checkMigration(
    '20261223150000_0281_equipment_state_row.sql',
    '20261223140000_0280_supplier_pos_awaiting_approval_count.sql',
    'equipment_state_row(public.equipment)',
    /RETURNS SETOF public\.equipment_state_rows ROWS 1 LANGUAGE sql STABLE SECURITY INVOKER$/,
  )
  assert.match(
    code,
    /CREATE FUNCTION public\.equipment_state_row\(p_equipment public\.equipment\)/,
  )
  assert.match(
    code,
    /SELECT r\.\* FROM public\.equipment_state_rows r WHERE r\.id = p_equipment\.id \$\$;/,
  )
})

test('the attention block reads the one-pass count, the old head count only as a fallback', () => {
  const section = stripTs(read('src', 'components', 'admin-home', 'AttentionSection.tsx'))
  assert.match(section, /canPurchasing\s*\?\s*await fetchAwaitingApprovalCount\(signal\)\s*:\s*0/)
  assert.doesNotMatch(section, /supabase/)
  const data = stripTs(read('src', 'lib', 'adminHomeData.ts'))
  const from = data.indexOf('export async function fetchAwaitingApprovalCount(')
  const body = data.slice(from, data.indexOf('\n}\n', from))
  assert.match(body, /\.rpc\('supplier_pos_awaiting_approval_count'\)\s*\.abortSignal\(signal\)/)
  // Any other failure is a failure, never a zero.
  assert.match(body, /if \(\(error as \{ code\?: string \}\)\.code !== 'PGRST202'\)\s*fail\('awaitingApproval', error\)/)
  assert.match(body, /if \(countError\) fail\('awaitingApproval', countError\)/)
})

test('Afaqy: no state read, the figures kept five minutes per caller, only a good answer', () => {
  const route = stripTs(read('app', 'api', 'afaqy', 'stats', 'route.ts'))
  assert.doesNotMatch(route, /equipment_state/)
  assert.match(route, /\.select\('id,code,type,tracker_unit_id'\)/)
  assert.match(route, /const STATS_CACHE_MS = 5 \* 60 \* 1000/)
  // The permission is checked before the cache answers.
  const permission = route.indexOf("requirePermission(request, 'equipment.location.view')")
  const cached = route.indexOf('cachedStats(access.userId, Date.now())')
  assert.ok(permission > 0 && cached > permission)
  // Stored only after a successful build, keyed by the caller.
  const stored = route.indexOf('statsCache.set(access.userId, { stats, at: Date.now() })')
  assert.ok(stored > route.indexOf('if (!links.ok)'))
  assert.equal((route.match(/statsCache\.set\(/g) || []).length, 1)
  // An expired entry is dropped before it could answer.
  assert.match(route, /if \(now - entry\.at >= STATS_CACHE_MS\) statsCache\.delete\(key\)/)
  // The caller's id comes from the verified token.
  const access = read('src', 'lib', 'server', 'adminRequest.ts')
  assert.match(access, /return \{ ok: true, supabase, userId: claimsData\.claims\.sub \}/)
})

test('the workshop card narrows the page snapshot: the same cells as the function with p_owners', () => {
  const stats = loadLibModule('adminHomeStats')
  const matrix = stats.parseOwnerStateMatrix({
    total: 10,
    cells: [
      { owner: 'takween', state: 'inside_site', count: 4 },
      { owner: 'takween', state: 'workshop_parking', count: 2 },
      { owner: 'external_supplier', state: 'workshop_parking', count: 3 },
      { owner: 'external_supplier', state: 'available', count: 1 },
    ],
  })
  const own = stats.ownerStateMatrixFor(matrix, ['takween'])
  assert.equal(own.total, 6)
  assert.equal(own.count('takween', 'workshop_parking'), 2)
  assert.equal(own.count('external_supplier', 'workshop_parking'), 0)
  assert.deepEqual(plain(own.owners), ['takween'])
  const suppliers = stats.ownerStateMatrixFor(matrix, ['external_supplier'])
  assert.equal(suppliers.total, 4)
  assert.equal(
    stats.ownerTotals(suppliers, ['workshop_parking']).total,
    3,
  )
  // Empty = every owner, as admin_home_owner_filter reads it.
  assert.equal(stats.ownerStateMatrixFor(matrix, []), matrix)

  const card = stripTs(read('src', 'components', 'admin-home', 'WorkshopPurposeCard.tsx'))
  assert.doesNotMatch(card, /useAdminHomeSection\(|fetchAllOwnersStateMatrix/)
  const screen = read('src', 'screens', 'admin-home', 'AdminHomeScreen.tsx')
  assert.equal((screen.match(/fetchAllOwnersStateMatrix\(/g) || []).length, 1)
})

test('the equipment list: the state through the embed only when it filters or sorts by it', () => {
  const lib = loadLibModule('equipmentStateRow')
  const allowed = new Set(['equipment_state', 'status', 'ownership_status'])
  const f = (field, operator, value) => ({ id: field, field, operator, value })
  const status = f('status', 'eq', 'active')
  const none = lib.equipmentStatePlan([status], 'updated_at', allowed)
  assert.equal(none.viaStateRow, false)
  assert.deepEqual(plain(none.otherFilters), [plain(status)])
  const state = f('equipment_state', 'in', 'out_of_service,unclassified')
  const filtered = lib.equipmentStatePlan([state, status], 'updated_at', allowed)
  assert.equal(filtered.viaStateRow, true)
  assert.deepEqual(plain(filtered.stateFilters), [plain(state)])
  assert.deepEqual(plain(filtered.otherFilters), [plain(status)])
  assert.equal(lib.equipmentStatePlan([status], 'equipment_state', allowed).viaStateRow, true)
  // An empty state value applies nothing, as in applyListFilters.
  assert.equal(
    lib.equipmentStatePlan([f('equipment_state', 'in', '')], 'code', allowed).viaStateRow,
    false,
  )
  // An operator the select does not offer keeps the computed field.
  const odd = lib.equipmentStatePlan([f('equipment_state', 'like', 'work')], 'code', allowed)
  assert.equal(odd.viaStateRow, false)
  assert.equal(odd.otherFilters.length, 1)

  const calls = []
  const recorder = new Proxy(
    {},
    { get: (_, name) => (...args) => (calls.push([name, ...args]), recorder) },
  )
  lib.applyStateRowFilters(recorder, [
    f('equipment_state', 'eq', 'working'),
    f('equipment_state', 'neq', 'available'),
    f('equipment_state', 'in', 'maintenance, __empty__'),
    f('equipment_state', 'not_in', 'parking,out_of_service'),
    f('equipment_state', 'in', ''),
  ])
  assert.deepEqual(plain(calls), [
    ['eq', 'equipment_state_row.equipment_state', 'working'],
    ['neq', 'equipment_state_row.equipment_state', 'available'],
    ['in', 'equipment_state_row.equipment_state', ['maintenance', '__empty__']],
    ['not', 'equipment_state_row.equipment_state', 'in', '(parking,out_of_service)'],
  ])
  assert.equal(lib.STATE_ROW_EMBED, 'equipment_state_row!inner(equipment_state)')
  assert.equal(lib.STATE_ROW_ORDER, 'equipment_state_row(equipment_state)')
  assert.equal(lib.isMissingStateRow({ code: 'PGRST200' }), true)
  assert.equal(lib.isMissingStateRow({ code: '57014' }), false)

  const screen = stripTs(read('src', 'screens', 'equipment', 'EquipmentListScreen.tsx'))
  assert.match(screen, /equipmentStatePlan\(list\.filters, list\.sort, ALLOWED_FILTERS\)/)
  assert.match(screen, /viaStateRow \? `\$\{LIST_SELECT\},\$\{STATE_ROW_EMBED\}` : LIST_SELECT/)
  assert.match(screen, /viaStateRow && list\.sort === 'equipment_state'\s*\?\s*STATE_ROW_ORDER\s*:\s*list\.sort/)
  assert.match(screen, /applyStateRowFilters\(query, plan\.stateFilters\)/)
  // Before the apply the computed field answers, never an error.
  assert.match(
    screen,
    /if \(plan\.viaStateRow && result\.error && isMissingStateRow\(result\.error\)\) \{\s*result = await buildQuery\(false\)\.abortSignal\(signal\)/,
  )
})
