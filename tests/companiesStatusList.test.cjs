const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The clients list shows the status «الحالة» نشط / غير نشط (owner 2026-12-23,
// «وهذي لازم تكون عمود في العملاء»; migration 0289's stored
// `companies.has_units_inside`): a column with the shared badge and one
// server-side filter. Before 0289 is applied the list reads again without
// the column and hides both.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const HAMZA_ALIF = /[أإآ]/

function resolveFile(file) {
  for (const candidate of [file, `${file}.ts`, `${file}.tsx`])
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      return candidate
  throw new Error(`Unresolved module: ${file}`)
}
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
        if (request.startsWith('@/'))
          return loadModule(path.join(ROOT, 'src', request.slice(2)), cache)
        if (request.startsWith('.'))
          return loadModule(path.join(path.dirname(resolved), request), cache)
        return new Proxy({}, { get: () => () => null, apply: () => null })
      },
    },
    { filename: resolved },
  )
  return exports
}

const { companiesListConfig, projectsListConfig } = loadModule(
  path.join(ROOT, 'src', 'lib', 'listConfigs.ts'),
)
const status = loadModule(path.join(ROOT, 'src', 'lib', 'companyStatus.ts'))
const SCREEN = read('src', 'screens', 'companies', 'CompaniesListScreen.tsx')
const TABLE = read('src', 'screens', 'companies', 'CompaniesTable.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')

test('the clients config has ONE filter, the status, a yes / no over eq; projects has none', () => {
  assert.equal(companiesListConfig.filterFields.length, 1)
  const [field] = companiesListConfig.filterFields
  assert.equal(field.key, 'has_units_inside')
  assert.equal(field.key, status.COMPANY_STATUS_COLUMN)
  assert.equal(field.label, 'companyStatus')
  assert.equal(field.type, 'boolean')
  assert.deepEqual([...field.operators], ['eq'])
  assert.deepEqual(
    // Arrays from the vm context: compared by value through JSON.
    JSON.parse(JSON.stringify(field.options.map((o) => [o.value, o.label, o.labelI18n]))),
    [
      ['true', 'نشط', 'companyStatusActive'],
      ['false', 'غير نشط', 'companyStatusInactive'],
    ],
  )
  // projects spreads the clients' config: the filter must not leak there.
  assert.deepEqual([...projectsListConfig.filterFields], [])
  // Not sortable (a column that is missing before 0289 must never be the
  // sort of a URL).
  assert.ok(!companiesListConfig.sortableFields.some((f) => f.key === 'has_units_inside'))
})

test('the labels and the missing-column check', () => {
  assert.equal(status.companyStatusLabelKey(true), 'companyStatusActive')
  assert.equal(status.companyStatusLabelKey(false), 'companyStatusInactive')
  assert.equal(status.companyStatusHintKey(true), 'companyStatusActiveHint')
  assert.equal(status.companyStatusHintKey(false), 'companyStatusInactiveHint')
  const missing = status.companyStatusColumnMissing
  assert.equal(missing({ code: '42703', message: 'column companies.has_units_inside does not exist' }), true)
  assert.equal(missing({ code: 'PGRST204', message: "Could not find the 'has_units_inside' column" }), true)
  // Another missing column, another error, no error: the normal load error.
  assert.equal(missing({ code: '42703', message: 'column companies.city does not exist' }), false)
  assert.equal(missing({ code: '42501', message: 'has_units_inside' }), false)
  assert.equal(missing(null), false)
  assert.equal(missing(undefined), false)
})

test('the screen reads the status server-side and falls back without it before 0289', () => {
  assert.match(SCREEN, /const STATUS_LIST_SELECT = `\$\{LIST_SELECT\},\$\{COMPANY_STATUS_COLUMN\}`/)
  assert.match(SCREEN, /const baseSelect: string = statusReady \? STATUS_LIST_SELECT : LIST_SELECT/)
  assert.match(SCREEN, /\.select\(select, \{ count: 'exact' \}\)/)
  // The filter goes to the server through the allowlist of the visible fields.
  assert.match(SCREEN, /new Set\(filterFields\.map\(\(field\) => field\.key\)\)/)
  assert.match(SCREEN, /const filterFields = statusReady \? companiesListConfig\.filterFields : NO_FILTERS/)
  assert.match(
    SCREEN,
    /if \(statusReady && companyStatusColumnMissing\(error\)\) \{\s+\/\/ [^\n]*\n\s+setStatusReady\(false\)\s+return\s+\}/,
  )
  assert.match(SCREEN, /filterFields=\{filterFields\}/)
  assert.match(SCREEN, /showStatus=\{statusReady\}/)
  // The base select keeps every field the form saves.
  assert.match(SCREEN, /const LIST_SELECT =\s+'id,name_ar,name_en,tax_number,commercial_register,address,short_address,email,contact_person,contact_number,created_at,updated_at'/)
})

test('the column: the shared badge, small, info (blue, owner 2026-12-24) / neutral, after the name; «اخر تعديل» before the ring', () => {
  assert.match(TABLE, /<Badge tone=\{active \? 'info' : 'neutral'\} size="sm">/)
  assert.match(TABLE, /const active = row\.has_units_inside === true/)
  assert.match(TABLE, /header: t\('companyStatus'\)/)
  const order = ["key: 'name_ar'", "key: 'has_units_inside'", "key: 'actions'", "key: 'updated_at'", "key: 'completeness'"]
  const at = order.map((k) => TABLE.indexOf(k))
  assert.ok(at.every((i) => i > 0), 'every column is there')
  assert.deepEqual([...at].sort((a, b) => a - b), at, order.join(' < '))
  // No palette colours.
  assert.ok(!/(gray|emerald|green|slate|zinc)-\d/.test(TABLE))
})

test('nobody writes the status: the form and the import never send it', () => {
  for (const file of [
    ['src', 'lib', 'companyForm.ts'],
    ['src', 'screens', 'companies', 'CompanyFormDialog.tsx'],
    ['src', 'screens', 'companies', 'CompanyImportDialog.tsx'],
  ])
    assert.ok(!read(...file).includes('has_units_inside'), file.join('/'))
})

test('Arabic and English keys together; the new Arabic has no hamza on alif', () => {
  const keys = [
    'companyStatus',
    'companyStatusActive',
    'companyStatusInactive',
    'companyStatusActiveHint',
    'companyStatusInactiveHint',
  ]
  const enStart = TRANSLATIONS.indexOf('\n  en: {')
  assert.ok(enStart > 0)
  const ar = TRANSLATIONS.slice(0, enStart)
  const en = TRANSLATIONS.slice(enStart)
  for (const key of keys) {
    const arLine = ar.match(new RegExp(`\\n    ${key}: '([^']*)',`))
    const enLine = en.match(new RegExp(`\\n    ${key}: '([^']*)',`))
    assert.ok(arLine && enLine, key)
    assert.ok(!HAMZA_ALIF.test(arLine[1]), key)
    assert.ok(!/يرجى|بنجاح|تم /.test(arLine[1]), key)
  }
})
