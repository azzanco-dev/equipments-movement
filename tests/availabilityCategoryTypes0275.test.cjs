// An open row of «التوفر حسب التصنيف» lists the TYPES of its category with
// their counts (owner 2026-12-22: «لا يا ابني, مش تعرض كل المعدات, اقصد
// تعرض التصانيف الفرعية فقط», then «باعدادها»): migration 0275 and the
// open row.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const SQL = fs.readFileSync(
  path.join(MIGRATIONS, '20261222130000_0275_admin_category_types.sql'),
  'utf8',
)
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const home = (...parts) => read('src', 'components', 'admin-home', ...parts)

test('0275: one new reader, nothing else, LF only', () => {
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.deepEqual(
    [...CODE.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g)].map(
      (match) => match[1],
    ),
    ['get_admin_category_types'],
  )
  // 0274 is applied and kept: its units reader stays in the database.
  assert.doesNotMatch(CODE, /\bDROP\b|get_admin_category_units/)
  assert.ok(
    !/^\s*(UPDATE|INSERT|DELETE|ALTER|CREATE TABLE|CREATE POLICY)\b/m.test(
      CODE,
    ),
  )
  // The rehearsal checks are written in the header.
  assert.match(SQL, /sum to 77 =\n--\s+73 inside \/ 3 workshop \/ 1 available/)
  assert.match(SQL, /as a role without home\.admin: 42501/)
})

test('0275: built like the readers of 0274, grouped by type', () => {
  const start = CODE.indexOf(
    'CREATE OR REPLACE FUNCTION public.get_admin_category_types(',
  )
  const body = CODE.slice(start, CODE.indexOf('$$;', start))
  assert.match(
    body,
    /p_category_id uuid DEFAULT NULL,\s+p_owners text\[\] DEFAULT NULL,\s+p_search text DEFAULT NULL/,
  )
  assert.match(
    body,
    /LANGUAGE plpgsql\s+STABLE\s+SECURITY INVOKER\s+SET search_path = public, pg_temp/,
  )
  assert.match(
    body,
    /IF NOT public\.has_permission\('home\.admin'\) THEN\s+RAISE EXCEPTION 'admin or monitor role required'\s+USING ERRCODE = '42501';/,
  )
  assert.match(body, /v_owners := public\.admin_home_owner_filter\(p_owners\);/)
  assert.match(body, /WHERE s\.is_active AND s\.status = 'active'/)
  assert.match(
    body,
    /\(p_category_id IS NULL AND t\.category_id IS NULL\)\s+OR t\.category_id = p_category_id/,
  )
  for (const field of ['s.type', 'c.name_ar', 'c.name_en'])
    assert.ok(
      body.includes(
        `public.normalize_search_text(${field}) LIKE '%' || v_term || '%'`,
      ),
      field,
    )
  assert.match(
    body,
    /GROUP BY s\.type\s+\) grouped\s+ORDER BY grouped\.total DESC, grouped\.type;/,
  )
  assert.match(
    body,
    /'workshop_maintenance', 'workshop_parking', 'workshop_out_of_service',\s+'workshop_unclassified'/,
  )
  const signature = 'get_admin_category_types(uuid, text[], text)'
  assert.ok(
    CODE.includes(
      `REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon;`,
    ),
  )
  assert.ok(
    CODE.includes(
      `GRANT EXECUTE ON FUNCTION public.${signature} TO authenticated;`,
    ),
  )
})

test('an open row lists the types under the parent columns, read when it opens', () => {
  const section = home('AvailabilitySection.tsx')
  assert.match(
    section,
    /render: \(row\) => \(\s*<CategoryTypesPanel\s+categoryId=\{row\.categoryId\}[\s\S]*?owners=\{owners\}\s+search=\{search\}/,
  )
  // The parent's figure columns and the type lines share one width.
  assert.match(section, /width: METRIC_WIDTH,/)
  assert.doesNotMatch(section, /CategoryUnitsPanel|onSelectEquipment/)

  const panel = home('CategoryTypesPanel.tsx')
  assert.match(panel, /export const METRIC_WIDTH = '7.5rem'/)
  assert.match(panel, /fetchCategoryTypes\(/)
  // The plus / minus cell, then the name, then the four figures in order.
  assert.match(panel, /<td className="w-8 pe-0 ps-3" \/>/)
  assert.match(
    panel,
    /\{ field: 'insideSites' \},\s+\{ field: 'inWorkshop', hideBelowSm: true \},\s+\{ field: 'available' \},\s+\{ field: 'total', strong: true \},/,
  )
  assert.match(panel, /style=\{\{ width: METRIC_WIDTH \}\}/)
  assert.match(panel, /<bdi dir="ltr">\{row\.type\}<\/bdi>/)
  // Loading, error with retry, empty; no units, links or partial notice.
  assert.match(
    panel,
    /t\('adminHomeCategoryTypesError'\)[\s\S]*onClick=\{retry\}/,
  )
  assert.match(panel, /t\('adminHomeCategoryTypesEmpty'\)/)
  assert.match(panel, /<Skeleton/)
  assert.doesNotMatch(panel, /homeV2Capped|rowHref|equipment\/|since/)
  assert.ok(
    !fs.existsSync(
      path.join(
        ROOT,
        'src',
        'components',
        'admin-home',
        'CategoryUnitsPanel.tsx',
      ),
    ),
  )
  const data = read('src', 'lib', 'adminHomeData.ts')
  assert.match(data, /\.rpc\('get_admin_category_types', \{/)
  assert.doesNotMatch(data, /fetchCategoryUnits|p_limit: CATEGORY_UNITS_CAP/)
})
