const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')

/** Loads a source module with `@/...` and relative imports resolved; anything
 *  outside `src` is stubbed, because these tests only call pure helpers. */
function loadModule(file, cache = new Map()) {
  const resolved = resolveFile(file)
  if (cache.has(resolved)) return cache.get(resolved)
  const code = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  cache.set(resolved, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      React: { createElement: () => null },
      require(request) {
        const target = request.startsWith('@/')
          ? path.join(ROOT, 'src', request.slice(2))
          : request.startsWith('.')
            ? path.join(path.dirname(resolved), request)
            : null
        // A barrel (`@/components/ui`) or an outside package is stubbed: the
        // helpers under test never touch the components themselves.
        if (!target || !fileExists(target)) return stub()
        return loadModule(target, cache)
      },
    },
    { filename: resolved },
  )
  return exports
}

function candidates(file) {
  return [file, `${file}.ts`, `${file}.tsx`]
}

function fileExists(file) {
  return candidates(file).some(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  )
}

function resolveFile(file) {
  for (const candidate of candidates(file))
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      return candidate
  throw new Error(`Unresolved module: ${file}`)
}

function stub() {
  return new Proxy({}, { get: () => () => null })
}

const {
  filterBarOperator,
  dateRangeFilter,
  dateRangeKeys,
  countActiveFilters,
  splitFilterValues,
  inferDatePreset,
} = loadModule(
  path.join(ROOT, 'src', 'components', 'data-list', 'FilterBar.tsx'),
)
const configs = loadModule(path.join(ROOT, 'src', 'lib', 'listConfigs.ts'))

test('the bar only ever uses an operator the field allows', () => {
  // The allowlist is what keeps an arbitrary comparison out of PostgREST.
  for (const config of Object.values(configs))
    for (const field of config.filterFields) {
      const operator = filterBarOperator(field)
      assert.ok(
        field.operators.includes(operator),
        `${config.id}.${field.key}: ${operator} is not allowlisted`,
      )
    }
})

test('each field type maps to the comparison a user expects', () => {
  const date = {
    key: 'recorded_at',
    label: 'x',
    type: 'date',
    operators: ['eq', 'gt', 'between'],
  }
  const text = {
    key: 'name',
    label: 'x',
    type: 'text',
    operators: ['eq', 'like'],
  }
  const choice = {
    key: 'role',
    label: 'x',
    type: 'select',
    operators: ['eq', 'in'],
  }
  assert.equal(filterBarOperator(date), 'between')
  assert.equal(filterBarOperator(text), 'like')
  assert.equal(filterBarOperator(choice), 'eq')
})

test('a field that does not allow the preferred operator falls back', () => {
  // `/logs` allows only eq/neq on the movement type, and some date fields are
  // range-less; the bar must not invent an operator.
  assert.equal(
    filterBarOperator({
      key: 'movement_type',
      label: 'x',
      type: 'select',
      operators: ['neq'],
    }),
    'neq',
  )
  assert.equal(
    filterBarOperator({
      key: 'recorded_at',
      label: 'x',
      type: 'date',
      operators: ['gte', 'lte'],
    }),
    'gte',
  )
})

test('every filter field of every config can be rendered by the bar', () => {
  // The bar draws one control per field: options → select, date → range,
  // everything else → text box. A field with no usable type would render an
  // empty cell, so guard the shapes the configs actually ship.
  const types = new Set(['text', 'number', 'date', 'boolean', 'select'])
  for (const config of Object.values(configs))
    for (const field of config.filterFields) {
      assert.ok(
        types.has(field.type),
        `${config.id}.${field.key}: ${field.type}`,
      )
      assert.ok(field.operators.length > 0, `${config.id}.${field.key}`)
      if (field.type === 'select' || field.type === 'boolean')
        assert.ok(
          Array.isArray(field.options),
          `${config.id}.${field.key} needs options or an async search`,
        )
    }
})

/** Values built inside the vm context have their own prototypes. */
const plain = (value) => JSON.parse(JSON.stringify(value))

test('a multi-select field emits in', () => {
  assert.equal(
    filterBarOperator({
      key: 'company_id',
      label: 'x',
      type: 'select',
      operators: ['in'],
      options: [],
      multiple: true,
    }),
    'in',
  )
  assert.deepEqual(plain(splitFilterValues('a, b,,c')), ['a', 'b', 'c'])
  assert.deepEqual(plain(splitFilterValues('')), [])
})

const recordedAt = {
  key: 'recorded_at',
  label: 'x',
  type: 'date',
  operators: ['eq', 'gte', 'lte', 'between'],
}

test('the date range covers whole Saudi days', () => {
  // "today .. today" must be the whole Saudi day, not the instant at
  // midnight UTC that a bare date key compares as on a timestamp column.
  assert.deepEqual(
    plain(dateRangeFilter(recordedAt, '2026-09-01', '2026-09-01')),
    {
      operator: 'between',
      value: '2026-08-31T21:00:00.000Z',
      valueTo: '2026-09-01T20:59:59.999Z',
    },
  )
  assert.deepEqual(plain(dateRangeFilter(recordedAt, '2026-09-01', '')), {
    operator: 'gte',
    value: '2026-08-31T21:00:00.000Z',
  })
  assert.deepEqual(plain(dateRangeFilter(recordedAt, '', '2026-09-30')), {
    operator: 'lte',
    value: '2026-09-30T20:59:59.999Z',
  })
  assert.equal(dateRangeFilter(recordedAt, '', ''), null)
  // Never an operator the field does not allow.
  assert.equal(
    dateRangeFilter({ ...recordedAt, operators: ['eq'] }, '2026-09-01', ''),
    null,
  )
})

test('a stored range reads back as the same Saudi dates', () => {
  for (const [from, to] of [
    ['2026-09-01', '2026-09-15'],
    ['2026-09-01', ''],
    ['', '2026-09-15'],
  ]) {
    const stored = {
      id: '1',
      field: 'recorded_at',
      ...dateRangeFilter(recordedAt, from, to),
    }
    assert.deepEqual(plain(dateRangeKeys(stored)), { from, to })
  }
  // Links made before the range stored instants still show their dates.
  assert.deepEqual(
    plain(
      dateRangeKeys({
        id: '1',
        field: 'recorded_at',
        operator: 'between',
        value: '2026-09-01',
        valueTo: '2026-09-02',
      }),
    ),
    { from: '2026-09-01', to: '2026-09-02' },
  )
  assert.deepEqual(plain(dateRangeKeys(undefined)), { from: '', to: '' })
  assert.equal(inferDatePreset('2020-01-01', '2020-01-02'), 'custom')
})

test('a stored range shows its month preset tab', () => {
  const today = '2026-10-31'
  assert.equal(inferDatePreset('2026-10-01', '2026-10-31', today), 'month')
  assert.equal(inferDatePreset('2026-09-01', '2026-09-30', today), 'last_month')
  assert.equal(
    inferDatePreset('2026-08-01', '2026-08-31', today),
    'month_before_last',
  )
  // Part of a month, or a month further back, is a custom range.
  assert.equal(inferDatePreset('2026-09-01', '2026-09-29', today), 'custom')
  assert.equal(inferDatePreset('2026-07-01', '2026-07-31', today), 'custom')
  assert.equal(inferDatePreset('2026-10-31', '2026-10-31', today), 'custom')
  // Across the year: in January the presets are Jan, Dec and Nov.
  assert.equal(
    inferDatePreset('2026-12-01', '2026-12-31', '2027-01-05'),
    'last_month',
  )
  assert.equal(
    inferDatePreset('2026-11-01', '2026-11-30', '2027-01-05'),
    'month_before_last',
  )
})

test('the active count ignores empty filters', () => {
  assert.equal(
    countActiveFilters([
      { id: '1', field: 'a', operator: 'eq', value: 'x' },
      { id: '2', field: 'b', operator: 'eq', value: '' },
      { id: '3', field: 'c', operator: 'is_set', value: '' },
    ]),
    2,
  )
})

// Owner review 2026-09-29: filters live behind the toolbar's button, in a
// dialog; no list renders FilterBar inline any more.
// The equipment list puts its few filters beside the search since 2026-11-28
// (owner); tests/equipmentListScreen.test.cjs covers it.
const SCREENS = {
  'src/screens/drivers/DriversListScreen.tsx': 'driversListConfig',
  'src/screens/companies/CompaniesListScreen.tsx': 'companiesListConfig',
  'src/screens/projects/ProjectsListScreen.tsx': 'projectsListConfig',
  'src/screens/lessors/LessorsListScreen.tsx': 'lessorsListConfig',
  'src/screens/AdminUsers.tsx': 'usersListConfig',
  'src/screens/admin-home/LogsScreen.tsx': 'logsListConfig',
}

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

// wave 23 (step 3): the users list derives its filter fields from the config
// (the role options follow the roles system while it is ON) and passes the
// derived list under the same name.
const DERIVED_FILTER_FIELDS = new Set(['src/screens/AdminUsers.tsx'])
// 0289: the clients list offers its status filter only once the column is in
// the database (before the apply it reads again without it).
const STATUS_GATED_FILTER_FIELDS = new Set([
  'src/screens/companies/CompaniesListScreen.tsx',
])

test('each list hands its own allowlist to the toolbar filter dialog', () => {
  for (const [file, config] of Object.entries(SCREENS)) {
    const source = read(file)
    if (DERIVED_FILTER_FIELDS.has(file)) {
      assert.match(
        source,
        new RegExp(
          String.raw`const filterFields = useMemo<FilterField\[\]>\([\s\S]*?${config}\.filterFields`,
        ),
        `${file} should derive filterFields from ${config}.filterFields`,
      )
      assert.match(source, /filterFields=\{filterFields\}/, file)
    } else if (STATUS_GATED_FILTER_FIELDS.has(file)) {
      assert.match(
        source,
        new RegExp(
          String.raw`const filterFields = statusReady \? ${config}\.filterFields : NO_FILTERS`,
        ),
        file,
      )
      assert.match(source, /filterFields=\{filterFields\}/, file)
    } else
      assert.match(
        source,
        new RegExp(String.raw`filterFields=\{${config}\.filterFields\}`),
        `${file} should pass ${config}.filterFields to the toolbar`,
      )
    assert.match(source, /filters=\{list\.filters\}/, file)
    assert.match(source, /onFilters=\{list\.setFilters\}/, file)
    assert.doesNotMatch(source, /<FilterBar\b/, `${file} renders FilterBar`)
  }
})

test('the toolbar opens the filter dialog only when there are fields', () => {
  const source = read('src/components/data-list/DataListToolbar.tsx')
  assert.doesNotMatch(source, /FilterBuilder/)
  // The unreferenced legacy builder was deleted (wave 8 cleanup).
  assert.equal(
    fs.existsSync(
      path.join(ROOT, 'src/components/data-list/FilterBuilder.tsx'),
    ),
    false,
  )
  assert.doesNotMatch(source, /createPortal/)
  // The button follows the fields that stay in the dialog (see the next test).
  assert.match(source, /hasFilters = !!dialogFields\.length && !!onFilters/)
  assert.match(source, /<FilterDialog\b/)
  assert.match(source, /t\('filters'\)/)
  assert.match(source, /countActiveFilters\(dialogFilters\)/)
})

// Owner 2026-12-27, «الحالة في الشركات تكون في select برا مو داخل dialog»,
// then «وفي تاب العملاء برضه».
test('an inline filter is a select in the toolbar row and leaves the dialog', () => {
  const source = read('src/components/data-list/DataListToolbar.tsx')
  assert.match(source, /inlineFilters\?: readonly string\[\]/)
  // Only a field with fixed options, and only with a writer.
  assert.match(
    source,
    /const inlineFields = onFilters\s*\? \(filterFields \?\? \[\]\)\.filter\(\s*\(field\) => inlineFilters\?\.includes\(field\.key\) && !!field\.options\?\.length,\s*\)\s*: \[\]/,
  )
  // The dialog gets the other fields and their filters only ...
  assert.match(source, /const dialogFields = \(filterFields \?\? \[\]\)\.filter\(\s*\(field\) => !inlineKeys\.has\(field\.key\),\s*\)/)
  assert.match(source, /fields=\{dialogFields\}\s*filters=\{dialogFilters\}/)
  // ... and its «تم» (and «مسح الكل») keeps the row's selects.
  assert.match(
    source,
    /onChange=\{\(next\) =>\s*onFilters\(\[\s*\.\.\.filters\.filter\(\(filter\) => inlineKeys\.has\(filter\.field\)\),\s*\.\.\.next,\s*\]\)\s*\}/,
  )
  // The select: «<label>: الكل» removes the filter, a value writes `eq`
  // through the same filters (URL state, server-side read).
  assert.match(source, /<Select\s+key=\{field\.key\}/)
  assert.match(source, /label: `\$\{listLabel\(field\.label\)\}: \$\{t\('all'\)\}`/)
  assert.match(source, /value === INLINE_ALL\s*\? rest\s*:/)
  assert.match(source, /operator: 'eq',\s*value,/)
  assert.match(source, /label: optionLabel\(option\)/)
  // The two screens that use it.
  const companies = read('src/screens/companies/CompaniesListScreen.tsx')
  assert.match(companies, /const INLINE_FILTERS = \[COMPANY_STATUS_COLUMN\] as const/)
  assert.match(companies, /inlineFilters=\{INLINE_FILTERS\}/)
  const clients = read('src/components/receivables/ReceivablesClientsTab.tsx')
  assert.match(clients, /const INLINE_FILTERS = \[STATUS_FILTER, COURT_FILTER\] as const/)
  assert.match(clients, /inlineFilters=\{INLINE_FILTERS\}/)
})

test('the filter dialog has a title, a description and footer actions', () => {
  const source = read('src/components/data-list/FilterDialog.tsx')
  assert.match(source, /title=\{t\('filters'\)\}/)
  assert.match(source, /description=\{t\('filterDialogDesc'\)\}/)
  assert.match(source, /t\('clearAll'\)/)
  assert.match(source, /t\('filterDialogDone'\)/)
  assert.match(source, /<FilterBar\b/)
})

test('name text filters are gone; the search box covers them', () => {
  for (const name of ['projectsListConfig', 'lessorsListConfig'])
    assert.deepEqual(Array.from(configs[name].filterFields), [], name)
  // 0289: the clients' one filter is their status, never a name.
  assert.deepEqual(
    Array.from(configs.companiesListConfig.filterFields, (field) => field.key),
    ['has_units_inside'],
  )
})

test('/logs filters company and project by id, several at once', () => {
  const keys = configs.logsListConfig.filterFields.map((field) => field.key)
  assert.ok(!keys.includes('company_name_ar'))
  assert.ok(!keys.includes('project_name_ar'))
  for (const key of ['company_id', 'project_id']) {
    const field = configs.logsListConfig.filterFields.find(
      (item) => item.key === key,
    )
    assert.ok(field, key)
    assert.equal(field.multiple, true)
    assert.deepEqual(Array.from(field.operators), ['in'])
    assert.equal(filterBarOperator(field), 'in')
  }
  const recorded = configs.logsListConfig.filterFields.find(
    (item) => item.key === 'recorded_at',
  )
  for (const operator of ['between', 'gte', 'lte'])
    assert.ok(recorded.operators.includes(operator), operator)
})

test('company and project searches are narrow, bounded and server-side', () => {
  const source = read('src/components/data-list/relationFilters.ts')
  assert.match(source, /RELATION_FILTER_LIMIT = 20\b/)
  assert.match(source, /\.select\('id,name_ar,name_en'\)/)
  assert.match(source, /\.limit\(RELATION_FILTER_LIMIT\)/)
  // Sanitized and normalized through the shared builder (migration 0116).
  assert.match(
    source,
    /buildSearchFilter\(\s*COMPANY_PROJECT_SEARCH_FIELDS,\s*query,?\s*\)/,
  )
  assert.match(source, /\.in\('id', /)
})

test('the foreman scope limits the options to their own movements', () => {
  const source = read('src/components/data-list/relationFilters.ts')
  // One request: an inner embed of the movements through the named FK column,
  // filtered to the foreman and capped at one embedded row per option.
  assert.match(
    source,
    /`id,name_ar,name_en,entry_exit_logs!\$\{MOVEMENT_FK\[table\]\}!inner\(id\)`/,
  )
  assert.match(source, /companies: 'company_id',\s*projects: 'project_id',/)
  assert.match(source, /\.eq\('entry_exit_logs\.supervisor_id', supervisorId\)/)
  assert.match(source, /\.limit\(1, \{ foreignTable: 'entry_exit_logs' \}\)/)
  // The scoped and the unscoped search share the order, the 20-row cap, the
  // sanitized term and the rethrown error (a load error, never "no results").
  assert.match(source, /let request = source\(\)\s*\.order\(nameColumn\)/)
  assert.match(source, /if \(error\) throw error/)
  // Ids restored from the URL resolve through the same scoped source.
  assert.match(source, /await source\(\)\.in\('id', /)
  // No full table is ever loaded to filter in the browser.
  assert.doesNotMatch(source, /select\('\*'\)/)
  assert.match(
    source,
    /namedRelationFilter\('companies', lang, \{ supervisorId \}\)/,
  )
  assert.match(source, /\[lang, supervisorId\]/)
})

test('both /logs views search every company and project', () => {
  const source = read('src/screens/admin-home/LogsScreen.tsx')
  // Unscoped for admin and monitor, shared by the log and the visits view.
  assert.match(source, /const relationFilters = useCompanyProjectFilters\(\)/)
  assert.match(
    source,
    /\{ \.\.\.VISITS_ASYNC_FILTERS, \.\.\.relationFilters \}/,
  )
  assert.match(source, /asyncFields=\{visitsAsyncFilters\}/)
})

test('the foreman home filters company and project on both tabs', () => {
  const visits = read('src/components/home/HomeVisitsCard.tsx')
  assert.match(
    visits,
    /useCompanyProjectFilters\(\{ supervisorId: user\?\.id \}\)/,
  )
  // The workshop home gets no company / project filter.
  assert.match(
    visits,
    /asyncFields=\{workshopMode \? undefined : ownRelations\}/,
  )

  const table = read('src/components/visits/VisitsTable.tsx')
  assert.match(table, /<FilterButton\s+fields=\{config\.filterFields\}/)
  // The computed «الفترة» is pulled out first; the rest go column by column.
  assert.match(table, /visitPeriodOrFilter\(filters\)/)
  assert.match(
    table,
    /applyListFilters\(query, period\.rest, allowedFilterKeys\)/,
  )

  const log = read('src/components/home/HomeMovementsCard.tsx')
  assert.match(log, /useDataListState\(homeMovementsListConfig\)/)
  assert.match(
    log,
    /useCompanyProjectFilters\(\{ supervisorId: user\?\.id \}\)/,
  )
  assert.match(log, /\{!workshopMode && \(\s*<FilterButton/)
  assert.match(log, /applyListFilters\(query, filters, HOME_LOG_FILTER_KEYS\)/)
  const home = configs.homeMovementsListConfig.filterFields
  assert.deepEqual(
    Array.from(home, (field) => field.key),
    ['company_id', 'project_id'],
  )
  for (const field of home) {
    assert.equal(field.multiple, true)
    assert.equal(filterBarOperator(field), 'in')
  }
})

test('the filter button opens the shared dialog and hides without fields', () => {
  const source = read('src/components/data-list/FilterButton.tsx')
  assert.match(source, /if \(!fields\.length\) return null/)
  assert.match(source, /<FilterDialog\b/)
  assert.match(source, /countActiveFilters\(filters\)/)
  assert.match(source, /t\('filters'\)/)
  assert.doesNotMatch(source, /btn-outline/)
})

test('the /logs foreman filter is a bounded server-side search', () => {
  const source = read('src/screens/admin-home/LogsScreen.tsx')
  assert.match(source, /asyncFields=\{/)
  assert.match(source, /supervisor_id: foremanFilter/)
  assert.match(source, /from\('profile_names'\)/)
  assert.match(source, /FOREMAN_OPTION_LIMIT = 20\b/)
  // No preloaded foreman list is injected into the config any more.
  assert.doesNotMatch(source, /setForemen|\.limit\(200\)/)
})

test('the shared list pieces render the shared Button, not legacy classes', () => {
  for (const file of [
    'src/components/data-list/DataListToolbar.tsx',
    'src/components/data-list/SortMenu.tsx',
    'src/components/data-list/DataListPagination.tsx',
    'src/components/data-list/DataListActions.tsx',
    'src/components/AsyncSearchSelect.tsx',
    'src/components/AsyncMultiSelect.tsx',
  ]) {
    const source = read(file)
    assert.doesNotMatch(source, /btn-(outline|ghost|primary)/, file)
    assert.doesNotMatch(source, /\b(bg|text)-(gray|red)-\d/, file)
  }
  const toolbar = read('src/components/data-list/DataListToolbar.tsx')
  // Main-row controls follow the search field's size.
  assert.match(toolbar, /const controlSize = compact \? 'sm' : 'md'/)
  // The sort lives in SortMenu (2026-11-29), shared with the equipment list:
  // the direction is a pressed toggle on a token background.
  assert.match(toolbar, /<SortMenu[\s\S]*size=\{controlSize\}/)
  const sortMenu = read('src/components/data-list/SortMenu.tsx')
  assert.match(sortMenu, /aria-pressed=\{direction === 'asc'\}/)
  assert.match(sortMenu, /aria-pressed=\{direction === 'desc'\}/)
  assert.match(sortMenu, /bg-surface-hover/)
})
