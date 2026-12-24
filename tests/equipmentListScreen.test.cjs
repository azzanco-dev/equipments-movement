// The equipment list as approved on 2026-11-28 (Figma «نموذج 4 صف كامل»,
// built first on the local preview): full rows from 1360 px and cards below
// it, the filters beside the search, the documents ring (0216). Pure and
// source checks only, like the rest of the suite: no database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const plain = (value) => JSON.parse(JSON.stringify(value))

const STATE_FILE = 'src/components/equipment/list/equipmentListState.ts'
const ROWS = 'src/components/equipment/list/EquipmentListRows.tsx'
const FILTERS = 'src/components/equipment/list/EquipmentListFilters.tsx'
const DOCS = 'src/components/equipment/list/useEquipmentListDocs.ts'
const SCREEN = 'src/screens/equipment/EquipmentListScreen.tsx'
const TABLE = 'src/screens/equipment/EquipmentTable.tsx'

/** The pure mapping module (its imports are types only). */
function loadState() {
  const code = ts.transpileModule(read(STATE_FILE), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    Object,
    Array,
    require: () => ({}),
  })
  return exports
}
const state = loadState()

test('the controls map onto the unified list filters and back', () => {
  const values = {
    owners: ['alazani', 'external_supplier'],
    suppliers: ['l1', 'l2'],
    status: 'all',
    state: 'maintenance',
    isNew: true,
  }
  const filters = plain(state.writeEquipmentListFilters(values))
  assert.deepEqual(
    filters.map((f) => [f.field, f.operator, f.value]),
    [
      ['ownership_status', 'in', 'alazani,external_supplier'],
      ['equipment_state', 'in', 'maintenance,unclassified'],
      ['lessor_id', 'in', 'l1,l2'],
      ['equipment_is_new', 'eq', 'true'],
    ],
  )
  // «الكل» of the asset status is no filter; the read gives the same values.
  assert.deepEqual(plain(state.readEquipmentListFilters(filters)), values)
  // The supplier is dropped once «مالك اخر» is not picked.
  assert.ok(
    !state
      .writeEquipmentListFilters({ ...values, owners: ['alazani'] })
      .some((f) => f.field === 'lessor_id'),
  )
})

test('a fresh visit is the active units, and nothing else counts as a filter', () => {
  const fresh = state.readEquipmentListFilters([state.DEFAULT_STATUS_FILTER])
  assert.equal(fresh.status, 'active')
  assert.equal(state.equipmentListFiltersActive(fresh), false)
  assert.equal(
    state.equipmentListFiltersActive({ ...fresh, status: 'all' }),
    true,
  )
  assert.equal(
    state.equipmentListFiltersActive({ ...fresh, state: 'site' }),
    true,
  )
  // A state filter of another shape (an old link) reads as no choice.
  assert.equal(
    state.stateChoiceOf({
      id: 'x',
      field: 'equipment_state',
      operator: 'eq',
      value: 'unclassified',
    }),
    null,
  )
  assert.equal(
    state.stateChoiceOf({
      id: 'x',
      field: 'equipment_state',
      operator: 'in',
      value: 'unclassified,maintenance',
    }),
    'maintenance',
  )
  // The counts drop the state filter only.
  assert.deepEqual(
    plain(
      state
        .withoutStateFilter(
          state.writeEquipmentListFilters({ ...fresh, state: 'site' }),
        )
        .map((f) => f.field),
    ),
    ['status'],
  )
})

test('the sort: the site menu, four fields, ascending or descending (owner 2026-11-29)', () => {
  assert.deepEqual(plain(state.EQUIPMENT_SORT_FIELDS), ['code', 'type', 'created_at', 'updated_at'])
  const listSource = read('src/lib/listConfigs.ts')
  const block = listSource.slice(
    listSource.indexOf('export const equipmentListConfig'),
    listSource.indexOf('export const companiesListConfig'),
  )
  for (const field of state.EQUIPMENT_SORT_FIELDS)
    assert.match(block, new RegExp(`\{ key: '${field}'`), field)
  const filters = read('src/components/equipment/list/EquipmentListFilters.tsx')
  assert.match(filters, /import \{ SortMenu \} from '@\/components\/data-list\/SortMenu'/)
  assert.match(filters, /<SortMenu[\s\S]*direction=\{direction\}[\s\S]*onSort=\{onSort\}/)
  const screen = read('src/screens/equipment/EquipmentListScreen.tsx')
  assert.match(screen, /direction=\{list\.direction\}\s*onSort=\{list\.setSort\}/)
  const toolbar = read('src/components/data-list/DataListToolbar.tsx')
  assert.match(toolbar, /<SortMenu/)
  const menu = read('src/components/data-list/SortMenu.tsx')
  assert.match(menu, /t\('ascending'\)/)
  assert.match(menu, /t\('descending'\)/)
  assert.equal(state.equipmentEditHref('a b'), '/equipment/a%20b/edit')
})

test('the config: the supplier filter follows «مالك اخر», «نشطة» by default', () => {
  const source = read('src/lib/listConfigs.ts')
  const block = source.slice(
    source.indexOf('export const equipmentListConfig'),
    source.indexOf('export const companiesListConfig'),
  )
  assert.match(
    block,
    /key: 'lessor_id',[\s\S]*?operators: \['in'\],[\s\S]*?multiple: true,\s*visibleWhen: \{ field: 'ownership_status', includes: 'external_supplier' \}/,
  )
  assert.match(
    block,
    /defaultFilters: \[\s*\{\s*id: 'default-status-active',\s*field: 'status',\s*operator: 'eq',\s*value: 'active',/,
  )
  assert.match(block, /defaultSort: 'updated_at',\s*defaultDirection: 'desc'/)
})

test('the screen keeps the server-side list, the imports and the gates', () => {
  const screen = read(SCREEN)
  // the shared list state over the config, its defaults keyed to the role (2026-12-21)
  assert.match(screen, /\.\.\.equipmentListConfig,\s+defaultFilters: equipmentListDefaultFilters\(roleKey\)/)
  assert.match(screen, /useDataListState\(listConfig\)/)
  assert.match(
    screen,
    /buildSearchFilter\(\s*equipmentListConfig\.searchFields,\s*list\.search,?\s*\)/,
  )
  assert.match(screen, /fetchPreviousCodeMatchIds\(supabase, term, signal\)/)
  assert.match(
    screen,
    /applyListFilters\(query, list\.filters, ALLOWED_FILTERS\)/,
  )
  assert.match(screen, /\.range\(\(list\.page - 1\) \* list\.pageSize/)
  assert.match(
    screen,
    /<DataListPagination[\s\S]*?onPageSize=\{list\.setPageSize\}/,
  )
  // Add is a real link to the page; the dialog is no longer used here.
  assert.match(screen, /<AppLink href="\/equipment\/new">/)
  assert.ok(!/EquipmentFormDialog/.test(screen))
  // The old ?edit=<id> opens the edit page.
  assert.match(
    screen,
    /if \(editId\) router\.replace\(equipmentEditHref\(editId\)\)/,
  )
  // «خيارات» keeps the two Excel items behind equipment.import.
  assert.match(screen, /actions\.importRows \?/)
  assert.match(screen, /t\('updateEquipmentExcel'\)/)
  assert.match(screen, /t\('importExcel'\)/)
  assert.match(screen, /<EquipmentImportDialog/)
  assert.match(screen, /<EquipmentExcelUpdate/)
  assert.match(screen, /actions\.create \?/)
  // The documents column only for equipment.documents.view.
  assert.match(screen, /permissions\.can\('equipment\.documents\.view'\)/)
  assert.match(screen, /useEquipmentListDocs\(\s*canViewDocs,/)
})

test('the documents: one summary read a page, a unit’s rows on hover', () => {
  const docs = read(DOCS)
  assert.match(docs, /fetchSummaries\(key\.split\(','\), controller\.signal\)/)
  assert.match(docs, /fetchRequirements\(\[id\]\)/)
  // A failed read never breaks the list.
  assert.match(docs, /\.catch\(\(\) => \{[\s\S]*?setSummaries\(null\)/)
  assert.match(docs, /enabled\s*\?[\s\S]*?: null/)
  const rows = read(ROWS)
  assert.match(rows, /<DocsRing[\s\S]*?required=\{summary\.required_count\}/)
  assert.match(rows, /<DocsTip rows=\{entry\} \/>/)
  assert.match(rows, /t\('eqListSupplierUnit'\)[\s\S]*?t\('eqListNoDocs'\)/)
  assert.match(rows, /return <span className="text-muted">—<\/span>/)
  assert.match(rows, /summary\.expired_count > 0/)
})

test('rows from 1360 px with a black open link, cards below as links', () => {
  const rows = read(ROWS)
  assert.match(rows, /hidden space-y-2 min-\[1360px\]:block/)
  assert.match(rows, /min-\[1360px\]:hidden/)
  // The row is a list item, not a link; its open button is the link.
  assert.match(
    rows,
    /<li className="flex min-h-16[\s\S]*?<AppLink\s+href=\{equipmentHref\(row\.id\)\}[\s\S]*?variant: 'primary',\s*size: 'sm',\s*iconOnly: true,/,
  )
  // The card is a link as a whole, without a focusable tooltip inside.
  assert.match(
    rows,
    /<li className="min-w-0">\s*<AppLink\s+href=\{equipmentHref\(row\.id\)\}/,
  )
  assert.match(rows, /withTip=\{false\}/)
  // The code on the light colour of the unit's state, 15 px bold.
  assert.match(rows, /style=\{\{ backgroundColor: colors\.fill \}\}/)
  assert.match(rows, /text-\[15px\] font-bold/)
  assert.match(rows, /<EquipmentNewBadge isNew=\{row\.equipment_is_new\} \/>/)
  assert.match(rows, /t\('previousCodeBadge'\)/)
  // Tokens only, logical directions.
  for (const file of [ROWS, FILTERS, SCREEN, TABLE]) {
    const source = read(file)
    assert.ok(
      !/(gray|emerald|blue|sky|amber|red|green)-\d{2,3}|#[0-9a-fA-F]{3,6}\b/.test(
        source,
      ),
      file,
    )
    assert.ok(!/\b(ml|mr|pl|pr)-\d|\btext-(left|right)\b/.test(source), file)
  }
})

test('the filters beside the search, in the owner order', () => {
  const source = read(FILTERS)
  const order = [
    // the search first again since 2026-12-24 («رجع البحث يمين»)
    '{search}',
    '<MultiSelect',
    "t('eqListFilterState')",
    '<AsyncMultiSelect',
    "t('eqListFilterStatus')",
    '<Checkbox',
    "clear('hidden md:inline-flex')",
    '<SortMenu',
    "clear('md:hidden', !active)",
  ].map((needle) => source.indexOf(needle))
  assert.ok(
    order.every((index) => index >= 0),
    String(order),
  )
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
  )
  assert.match(source, /rowToggle/)
  assert.match(source, /heading=\{t\('ownershipStatus'\)\}/)
  assert.match(source, /contentClassName="!w-\[280px\]"/)
  assert.match(
    source,
    /value\.owners\.includes\(EXTERNAL_OWNER\) && \(\s*<WithIcon icon=\{Building2\}/,
  )
  assert.match(source, /<div className="shrink-0">\s*<SortMenu/)
})

test('the copy lives in its own block, Arabic without hamza forms', () => {
  const source = read('src/i18n/translations.ts')
  const blocks = source.split('// equipment-list (2026-11-28)')
  assert.equal(blocks.length, 3)
  const ar = blocks[1].slice(0, blocks[1].indexOf('// equipment-list — end'))
  const en = blocks[2].slice(0, blocks[2].indexOf('// equipment-list — end'))
  assert.ok(!/[أإآ]/.test(ar))
  const keys = (block) =>
    [...block.matchAll(/^\s+(eqList\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keys(ar), keys(en))
  assert.ok(keys(ar).length > 20)
})

test('«مسؤول المعدات» opens on العزاني, F and B; other roles as before (owner 2026-12-21)', () => {
  // «اضف فلتر افتراضي لصفحة المعدات لدور مسؤول المعدات ويكون على العزاني F B فقط»
  const officer = plain(state.equipmentListDefaultFilters('equipment_officer'))
  assert.deepEqual(officer, [
    {
      id: 'default-owner-equipment-officer',
      field: 'ownership_status',
      operator: 'in',
      value: 'alazani,third_party_f,third_party_partnership_b',
    },
    plain(state.DEFAULT_STATUS_FILTER),
  ])
  // every other role, an unknown or a missing one: the active status only
  for (const role of ['admin', 'monitor', 'takween_company', 'EQUIPMENT_OFFICER', '', null, undefined])
    assert.deepEqual(plain(state.equipmentListDefaultFilters(role)), [plain(state.DEFAULT_STATUS_FILTER)], String(role))

  // the default reads as three ticked owners; at it the clear button hides,
  // a changed owner set (or none) shows it
  const fresh = state.readEquipmentListFilters(officer)
  assert.deepEqual(plain(fresh.owners), ['alazani', 'third_party_f', 'third_party_partnership_b'])
  assert.equal(fresh.status, 'active')
  const owners = state.EQUIPMENT_OFFICER_OWNERS
  assert.equal(state.equipmentListFiltersActive(fresh, owners), false)
  assert.equal(state.equipmentListFiltersActive({ ...fresh, owners: ['third_party_f', 'alazani', 'third_party_partnership_b'] }, owners), false)
  assert.equal(state.equipmentListFiltersActive({ ...fresh, owners: ['alazani'] }, owners), true)
  assert.equal(state.equipmentListFiltersActive({ ...fresh, owners: [] }, owners), true)
  assert.equal(state.equipmentListFiltersActive({ ...fresh, owners: [...owners, 'takween'] }, owners), true)
  // a user without the default: no owner = nothing to clear, as before
  assert.equal(state.equipmentListFiltersActive({ ...fresh, owners: [] }), false)

  // the screen keys the defaults to the assigned role and clears back to them
  const screen = read(SCREEN)
  assert.match(screen, /const roleKey = permissions\.assignedRole\?\.key \?\? null/)
  assert.match(screen, /defaultFilters: equipmentListDefaultFilters\(roleKey\)/)
  assert.match(screen, /const list = useDataListState\(listConfig\)/)
  assert.match(screen, /list\.setFilters\(\[\.\.\.listConfig\.defaultFilters\]\)/)
  assert.match(screen, /freshOwners=\{freshOwners\}/)
  assert.match(read(FILTERS), /equipmentListFiltersActive\(value, freshOwners\)/)
})

test('no documents figure or filter above the list, no state boxes (owner 2026-12-23)', () => {
  const screen = read('src/screens/equipment/EquipmentListScreen.tsx')
  assert.match(screen, /\/>\s*<EquipmentListFilters/)
  assert.doesNotMatch(screen, /EquipmentDocsFigures|DocumentFigure|equipmentDocumentList/)
  assert.doesNotMatch(read('src/i18n/translations.ts'), /eqListFigure/)
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'src/components/equipment/list/EquipmentDocsFigures.tsx')))
})

test('the documents cell shows the expiring ones in amber beside the expired', () => {
  const rows = read('src/components/equipment/list/EquipmentListRows.tsx')
  assert.match(
    rows,
    /summary\.expiring_count > 0 && \(\s*<span className="text-warning">\s*\{t\('eqListDocsExpiring'\)/,
  )
  assert.match(rows, /expiring=\{summary\.expiring_count\}/)
})

test('a multi-select filter reloads the list on «تم» only (owner 2026-12-24)', () => {
  const filters = read(FILTERS)
  assert.match(filters, /<MultiSelect[^>]*?rowToggle\s+applyOnDone/)
  assert.match(filters, /<AsyncMultiSelect[^>]*?applyOnDone/)
  const multi = read('src/components/ui/MultiSelect.tsx')
  // the ticks go to a draft, «تم» gives it to the caller, a closing drops it
  assert.match(multi, /if \(applyOnDone\) setDraft\(next\)\s+else onValueChange\(next\)/)
  assert.match(multi, /if \(applyOnDone && dirty\) onValueChange\(shown\)/)
  assert.match(multi, /setDraft\(next && applyOnDone \? selected : null\)/)
  // the trigger and the chips keep showing the applied value
  assert.match(multi, /selected\.length === 0\s+\? emptyLabel/)
  assert.match(multi, /applyOnDone = false/)
  const search = read('src/components/data-list/AsyncMultiSelect.tsx')
  assert.match(search, /if \(applyOnDone\) setDraft\(\{ ids, options: picked \}\)\s+else onValueChange\(ids, picked\)/)
  assert.match(search, /onValueChange\(draft\.ids, draft\.options\)/)
  assert.match(search, /applyOnDone = false/)
})
