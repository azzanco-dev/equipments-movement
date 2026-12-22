// «التوفر حسب التصنيف» on the admin home (owner 2026-12-22: «بالنسبة لانواع
// المعدات في الرئيسية, ابغاه يكون حسب التصنيف الرئيسية, والصف قابل للتوسع
// بحيث يعطيني كامل المعدات, واضف للفلتر تكوين والملاك الاخرين»; his go
// «التوفر حسب النوع ابنيه مباشرة»): migration 0274, the expandable rows and
// the five-owner filter.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261222110000_0274_admin_availability_by_category.sql'
const SQL = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')

function fnBlock(name) {
  const start = CODE.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  const end = CODE.indexOf('$$;', start)
  return CODE.slice(start, end)
}

const home = (...parts) => read('src', 'components', 'admin-home', ...parts)

test('0274: two new readers, the old by-type function kept, LF only', () => {
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // The live home keeps working until the new screen is deployed.
  assert.doesNotMatch(CODE, /get_admin_availability_by_type/)
  assert.doesNotMatch(CODE, /\bDROP\b/)
  assert.ok(
    !/^\s*(UPDATE|INSERT|DELETE|ALTER|CREATE TABLE|CREATE POLICY)\b/m.test(
      CODE,
    ),
  )
  const created = [
    ...CODE.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g),
  ].map((match) => match[1])
  assert.deepEqual(created, [
    'get_admin_availability_by_category',
    'get_admin_category_units',
  ])
  // The highest number in the folder is this file's or a later one's.
  const numbers = fs
    .readdirSync(MIGRATIONS)
    .map((f) => /_(\d{4})_/.exec(f)?.[1])
    .filter(Boolean)
  assert.ok(numbers.includes('0274'))
})

test('0274: each reader is invoker, gated by home.admin, the home population', () => {
  for (const [name, signature] of [
    ['get_admin_availability_by_category', '(text[], text, int, int)'],
    ['get_admin_category_units', '(uuid, text[], text, int)'],
  ]) {
    const body = fnBlock(name)
    assert.match(
      body,
      /LANGUAGE plpgsql\s+STABLE\s+SECURITY INVOKER\s+SET search_path = public, pg_temp/,
      name,
    )
    assert.match(
      body,
      /IF NOT public\.has_permission\('home\.admin'\) THEN\s+RAISE EXCEPTION 'admin or monitor role required'\s+USING ERRCODE = '42501';/,
      name,
    )
    assert.match(
      body,
      /v_owners := public\.admin_home_owner_filter\(p_owners\);/,
      name,
    )
    assert.match(body, /WHERE s\.is_active AND s\.status = 'active'/, name)
    assert.match(
      body,
      /\(v_owners IS NULL OR s\.ownership_status = ANY\(v_owners\)\)/,
      name,
    )
    assert.match(
      body,
      /LEFT JOIN public\.equipment_types t ON t\.name = s\.type/,
      name,
    )
    assert.match(
      body,
      /LEFT JOIN public\.equipment_categories c ON c\.id = t\.category_id/,
      name,
    )
    // The search: the type and the category names, normalised on both sides.
    for (const field of ['s.type', 'c.name_ar', 'c.name_en'])
      assert.ok(
        body.includes(
          `public.normalize_search_text(${field}) LIKE '%' || v_term || '%'`,
        ),
        `${name} ${field}`,
      )
    assert.match(
      body,
      /public\.normalize_search_text\(left\(COALESCE\(p_search, ''\), 80\)\)/,
      name,
    )
    const grants = `${name}${signature}`
    assert.ok(
      CODE.includes(
        `REVOKE ALL ON FUNCTION public.${grants} FROM PUBLIC, anon;`,
      ),
      name,
    )
    assert.ok(
      CODE.includes(
        `GRANT EXECUTE ON FUNCTION public.${grants} TO authenticated;`,
      ),
      name,
    )
    assert.ok(CODE.includes(`COMMENT ON FUNCTION public.${grants} IS`), name)
  }
})

test('0274: the counts by category and the units of one category agree', () => {
  const counts = fnBlock('get_admin_availability_by_category')
  assert.match(
    counts,
    /GROUP BY c\.id, c\.key, c\.name_ar, c\.name_en, c\.position/,
  )
  assert.match(
    counts,
    /count\(\*\) FILTER \(WHERE s\.state = 'inside_site'\)::int AS inside_sites/,
  )
  assert.match(
    counts,
    /'workshop_maintenance', 'workshop_parking', 'workshop_out_of_service',\s+'workshop_unclassified'/,
  )
  assert.match(
    counts,
    /count\(\*\) FILTER \(WHERE s\.state = 'available'\)::int AS available/,
  )
  assert.match(
    counts,
    /ORDER BY grouped\.total DESC, grouped\.position NULLS LAST, grouped\.name_ar/,
  )
  assert.match(counts, /count\(\*\) OVER \(\)::int AS total_count/)

  const units = fnBlock('get_admin_category_units')
  // NULL is «بدون تصنيف»: the units whose type has no category.
  assert.match(
    units,
    /\(p_category_id IS NULL AND t\.category_id IS NULL\)\s+OR t\.category_id = p_category_id/,
  )
  assert.match(units, /ORDER BY s\.type, s\.code, s\.id\s+LIMIT v_limit;/)
  assert.match(
    units,
    /v_limit int := LEAST\(GREATEST\(COALESCE\(p_limit, 500\), 1\), 500\);/,
  )
  assert.match(units, /s\.equipment_state,/)
  assert.match(
    units,
    /LEFT JOIN public\.projects sp ON sp\.id = s\.site_project_id/,
  )
})

test('the readers send the five owners, empty = every owner', () => {
  const data = read('src', 'lib', 'adminHomeData.ts')
  for (const rpc of [
    'get_admin_availability_by_category',
    'get_admin_category_units',
  ]) {
    const at = data.indexOf(`.rpc('${rpc}', {`)
    assert.ok(at > 0, rpc)
    assert.match(
      data.slice(at, at + 200),
      /p_owners: ownerFilterArgument\(params\.owners\),/,
      rpc,
    )
  }
  assert.doesNotMatch(data, /get_admin_availability_by_type/)
  assert.match(data, /p_limit: CATEGORY_UNITS_CAP,/)
  // The card and the table offer every owner, Al-Azani by default.
  for (const file of ['AvailabilityCard.tsx', 'AvailabilitySection.tsx']) {
    const source = home(file)
    assert.match(source, /<OwnerFilter\s+size="sm"/, file)
    assert.doesNotMatch(source, /HomeOwnerFilter|options=\{/, file)
    assert.match(source, /DEFAULT_HOME_OWNERS/, file)
  }
})

test('a row of the table expands on its units, read when it opens', () => {
  const table = read('src', 'components', 'ui', 'DataTable.tsx')
  assert.match(table, /defaultOpenKey\?: string \| number \| null/)
  assert.match(
    table,
    /useState<string \| number \| null>\(\s*expandable\?\.defaultOpenKey \?\? null,\s*\)/,
  )

  const section = home('AvailabilitySection.tsx')
  assert.match(
    section,
    /expandable=\{\{\s*defaultOpenKey: openKey,\s*render: \(row\) => \(\s*<CategoryUnitsPanel\s+categoryId=\{row\.categoryId\}\s+owners=\{owners\}\s+search=\{search\}/,
  )
  assert.match(section, /rowKey=\{availabilityCategoryKey\}/)
  assert.match(section, /placeholder=\{t\('adminHomeSearchCategory'\)\}/)
  assert.match(section, /t\('adminHomeNoCategory'\)/)

  const panel = home('CategoryUnitsPanel.tsx')
  assert.match(panel, /fetchCategoryUnits\(/)
  // Loading, error with retry, empty, and the partial notice.
  assert.match(panel, /loading=\{loading && !data\}/)
  assert.match(
    panel,
    /t\('adminHomeCategoryUnitsError'\)[\s\S]*onClick=\{retry\}/,
  )
  assert.match(panel, /empty=\{t\('adminHomeCategoryUnitsEmpty'\)\}/)
  assert.match(
    panel,
    /data\.total > data\.rows\.length && \([\s\S]*t\('homeV2Capped'\)/,
  )
  assert.match(
    panel,
    /<EquipmentStateBadge state=\{row\.equipmentState\} size="sm" \/>/,
  )
  assert.match(panel, /rowHref=\{\(row\) => `\/equipment\/\$\{row\.id\}`\}/)

  // The card: a press on a category opens the table with that row open.
  const card = home('AvailabilityCard.tsx')
  assert.match(
    card,
    /onClick=\{\(\) => onOpen\(owners, availabilityCategoryKey\(row\)\)\}/,
  )
  assert.match(
    card,
    /<ViewAllAction onClick=\{\(\) => onOpen\(owners, null\)\} \/>/,
  )
  const screen = read('src', 'screens', 'admin-home', 'AdminHomeScreen.tsx')
  assert.match(
    screen,
    /<AvailabilitySection\s+key=\{availability\.opened\}\s+initialOwners=\{availability\.owners\}\s+openKey=\{availability\.openKey\}/,
  )
})

// Owner 2026-12-22, «خلي التصنيفات الاساسية تكون بالانقليزي»: the English
// name in both interface languages, isolated in its line, as stored.
test('the card and the table show the English category names', () => {
  for (const file of ['AvailabilityCard.tsx', 'AvailabilitySection.tsx']) {
    const source = home(file)
    assert.match(
      source,
      /const category = availabilityCategoryName\(row\)/,
      file,
    )
    assert.match(source, /category \? <bdi>\{category\}<\/bdi> :/, file)
    assert.doesNotMatch(source, /localizedName|uppercase|tracking-/, file)
  }
})

test('the new keys exist in both languages, the Arabic without hamza forms', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const keys = [
    'adminHomeSearchCategory',
    'adminHomeNoCategoryMatch',
    'adminHomeColCategory',
    'adminHomeNoCategory',
    'adminHomeColState',
    'adminHomeColWhere',
    'adminHomeCategoryUnitsEmpty',
    'adminHomeCategoryUnitsError',
    'adminHomeCategoryOpen',
    'adminHomeNoCategories',
  ]
  for (const key of keys) {
    const found = [
      ...source.matchAll(new RegExp(`\\n    ${key}: ('[^']*'|"[^"]*")`, 'g')),
    ]
    assert.equal(found.length, 2, key)
    assert.doesNotMatch(found[0][1], /[أإآ]|يرجى|بنجاح/, key)
  }
  for (const gone of [
    'adminHomeSearchType',
    'adminHomeNoTypeMatch',
    'adminHomeNoTypes',
  ])
    assert.ok(!source.includes(`    ${gone}:`), gone)
  assert.match(source, /homeV2Availability: 'التوفر حسب التصنيف',/)
  assert.match(
    source,
    /homeV2AvailabilityOthers: 'باقي التصنيفات \(\{count\}\)',/,
  )
})
