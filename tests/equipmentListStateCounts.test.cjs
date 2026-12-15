const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// The numbers beside the choices of the equipment list's «الحالة» select
// (owner 2026-12-15, «ليش صفحة المعدات تثقل على الكل؟»): head counts on the
// view equipment_state_rows (migration 0248), never again on `equipment`
// filtered by the computed field, which ran the state once per unit for each
// of the five counts. Static checks on the sources.
const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const SCREEN = read('src', 'screens', 'equipment', 'EquipmentListScreen.tsx')
const CONFIGS = read('src', 'lib', 'listConfigs.ts')
const STATE = read('src', 'components', 'equipment', 'list', 'equipmentListState.ts')
const VIEW = read('supabase', 'migrations', '20261215160000_0248_equipment_state_rows.sql')

const effect = SCREEN.slice(
  SCREEN.indexOf("// The state select's counts"),
  SCREEN.indexOf('const docs = useEquipmentListDocs('),
)

test('the state counts read the view, «الكل» reads the table', () => {
  assert.ok(effect.length > 0)
  assert.match(effect, /const base = \(table: 'equipment' \| 'equipment_state_rows'\) =>/)
  assert.match(effect, /supabase\.from\(table\)\.select\('id', \{ count: 'exact', head: true \}\)/)
  assert.match(effect, /choice === 'all'\s+\? base\('equipment'\)\s+: base\('equipment_state_rows'\)\.in\('equipment_state', \[/)
  // The computed field is no longer counted on the table.
  assert.doesNotMatch(effect, /base\('equipment'\)\.in\('equipment_state'/)
  // The other filters of the list still apply, the state filter itself left out.
  assert.match(effect, /applyListFilters\(/)
  assert.match(effect, /countFilters,\s+ALLOWED_FILTERS,/)
  assert.match(SCREEN, /const countFilters = useMemo\(\s*\(\) => withoutStateFilter\(list\.filters\)/)
  // A failed count shows no number, never 0.
  assert.match(effect, /if \(controller\.signal\.aborted \|\| error \|\| count === null\) return/)
})

test('every filter of the list is a column of the view, under the same name', () => {
  const config = CONFIGS.slice(
    CONFIGS.indexOf('export const equipmentListConfig'),
    CONFIGS.indexOf('\n}\n', CONFIGS.indexOf('export const equipmentListConfig')),
  )
  const filters = config.slice(config.indexOf('filterFields: ['), config.indexOf('sortableFields: ['))
  const keys = [...filters.matchAll(/^ {6}key: '([a-z_]+)'/gm)].map((m) => m[1])
  assert.deepEqual(keys, ['equipment_state', 'equipment_is_new', 'ownership_status', 'lessor_id', 'status'])
  const code = VIEW.replace(/--[^\n]*/g, '')
  const select = code.slice(code.indexOf('SELECT'), code.indexOf('FROM public.equipment e'))
  for (const key of keys)
    assert.match(select, new RegExp(`(?:\\be\\.${key},|\\bAS ${key}\\b)`), key)
})

test('the state values the choices ask for are the values the 0195 rule gives', () => {
  const values = [...STATE.slice(STATE.indexOf('export const STATE_CHOICE_VALUES'), STATE.indexOf('export const STATE_CHOICES')).matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  assert.deepEqual(values.sort(), ['available', 'maintenance', 'out_of_service', 'parking', 'unclassified', 'working'])
})
