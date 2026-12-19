// Migration 0257 (owner 2026-12-19, «ابدا في بطء حسب المعدات»):
// rental_units_chip_counts returns every chip number of «عقود التاجير» ›
// «حسب المعدات» — the five chips, then the same five with the toggle
// «بدون عقد تاجير» — in ONE read, instead of ten exact head counts over
// sales_equipment_cards per opening, search or filter change. Speed only:
// each number equals the separate count of before. Static checks on the
// migration, the pure argument builder, and the screen's wiring.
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
const FILE = '20261219100000_0257_rental_units_chip_counts.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const CODE = squash(RAW)
const SIG = 'text, text, text[], uuid[], uuid[], uuid[]'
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
        if (request === 'zod') return require('zod')
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

test('0257 sorts after 0256, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0257_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261217130000_0256_supplier_cash_entries.sql'))
  assert.ok(!RAW.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
})

test('one new sql function: STABLE, SECURITY INVOKER, no SET clause, authenticated only', () => {
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 1)
  assert.ok(!/\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|SECURITY DEFINER)\b/.test(CODE))
  const from = CODE.indexOf('CREATE FUNCTION public.rental_units_chip_counts(')
  const head = CODE.slice(from, CODE.indexOf(' AS $$', from))
  assert.match(head, /LANGUAGE sql STABLE SECURITY INVOKER$/)
  // 0247: a sql function with a SET clause is never inlined.
  assert.doesNotMatch(head, /\bSET\b/)
  assert.ok(
    CODE.includes(
      `REVOKE ALL ON FUNCTION public.rental_units_chip_counts(${SIG}) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.rental_units_chip_counts(${SIG}) TO authenticated;`,
    ),
  )
  assert.ok(CODE.includes(`COMMENT ON FUNCTION public.rental_units_chip_counts(${SIG}) IS`))
})

test('the row: five chips then the same five with has_client_po = false, one pass over the view', () => {
  const body = CODE.slice(CODE.indexOf('AS $$'), CODE.lastIndexOf('$$;'))
  // One FROM (the IS DISTINCT FROM of no_supplier_price aside).
  assert.equal((body.match(/(?<!DISTINCT )\bFROM\b/g) || []).length, 1)
  // The base: a supplier PO line or an Al-Azani card (0252, owner 2026-12-19).
  assert.match(
    body,
    /FROM public\.sales_equipment_cards c WHERE \(c\.supplier_line_id IS NOT NULL OR c\.equipment_ownership_status = 'alazani'\) AND/,
  )
  const fill = (rest) => `count(*) FILTER (WHERE ${rest})`
  const chips = [
    "c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL",
    "c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'",
    "c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL",
    "c.pricing_status = 'approved'",
  ]
  for (const chip of chips) {
    assert.ok(body.includes(fill(chip)), chip)
    assert.ok(body.includes(fill(`c.has_client_po = false AND ${chip}`)), chip)
  }
  assert.ok(body.includes(fill('c.has_client_po = false')))
  assert.match(
    CODE,
    /RETURNS TABLE \( all_count integer, no_client_price integer, no_supplier_price integer, pending integer, approved integer, no_contract_all_count integer, no_contract_no_client_price integer, no_contract_no_supplier_price integer, no_contract_pending integer, no_contract_approved integer \)/,
  )
})

test('the search is the list config\'s fields; the four filters take a NULL element as «no value»', () => {
  const configs = loadLibModule('listConfigs')
  const fields = configs.rentalUnitsListConfig.searchFields
  for (const field of fields) {
    if (field === 'equipment_plate_digits')
      assert.ok(CODE.includes("(p_plate_digits IS NOT NULL AND c.equipment_plate_digits ILIKE '%' || p_plate_digits || '%')"))
    else assert.ok(CODE.includes(`c.${field} ILIKE '%' || p_search || '%'`), field)
  }
  const filterKeys = configs.rentalUnitsListConfig.filterFields.map((f) => f.key)
  assert.deepEqual(plain(filterKeys), ['equipment_ownership_status', 'equipment_lessor_id', 'company_id', 'project_id'])
  for (const [column, arg] of [
    ['equipment_ownership_status', 'p_owner_classes'],
    ['equipment_lessor_id', 'p_lessor_ids'],
    ['company_id', 'p_company_ids'],
    ['project_id', 'p_project_ids'],
  ])
    assert.ok(
      CODE.includes(
        `${arg} IS NULL OR c.${column} = ANY (${arg}) OR (c.${column} IS NULL AND array_position(${arg}, NULL) IS NOT NULL)`,
      ),
      column,
    )
})

test('rentalUnitsChipCountArgs reads the search and the filters as the separate counts did', () => {
  const lib = loadLibModule('rentalUnitsChipCounts')
  const none = plain(lib.rentalUnitsChipCountArgs('', []))
  assert.deepEqual(none, {
    p_search: null,
    p_plate_digits: null,
    p_owner_classes: null,
    p_lessor_ids: null,
    p_company_ids: null,
    p_project_ids: null,
  })
  // Sanitised as buildSearchFilter: wildcards and structure gone, Arabic digits ASCII.
  assert.equal(lib.rentalUnitsChipCountArgs(' A1%_, ', []).p_search, 'A1')
  const digits = lib.rentalUnitsChipCountArgs('١٢-٣', [])
  assert.equal(digits.p_search, '12-3')
  assert.equal(digits.p_plate_digits, '123')
  assert.equal(lib.rentalUnitsChipCountArgs('A12', []).p_plate_digits, null)
  const args = plain(
    lib.rentalUnitsChipCountArgs('', [
      { id: '1', field: 'equipment_ownership_status', operator: 'in', value: 'alazani, external_supplier' },
      { id: '2', field: 'equipment_lessor_id', operator: 'in', value: '__empty__,b' },
      { id: '3', field: 'company_id', operator: 'in', value: 'c' },
      { id: '4', field: 'other_field', operator: 'eq', value: 'x' },
      { id: '5', field: 'project_id', operator: 'in', value: '' },
    ]),
  )
  assert.deepEqual(args.p_owner_classes, ['alazani', 'external_supplier'])
  assert.deepEqual(args.p_lessor_ids, [null, 'b'])
  assert.deepEqual(args.p_company_ids, ['c'])
  assert.equal(args.p_project_ids, null)
  // A shape the function does not take keeps the separate counts.
  assert.equal(lib.rentalUnitsChipCountArgs('', [{ id: '1', field: 'company_id', operator: 'not_in', value: 'c' }]), null)
  assert.equal(
    lib.rentalUnitsChipCountArgs('', [
      { id: '1', field: 'company_id', operator: 'in', value: 'c' },
      { id: '2', field: 'company_id', operator: 'in', value: 'd' },
    ]),
    null,
  )
})

test('the row splits into both sets; a missing row or value is no number, never 0', () => {
  const lib = loadLibModule('rentalUnitsChipCounts')
  const split = plain(
    lib.splitRentalUnitsChipSummary({
      all_count: 846,
      no_client_price: 118,
      no_supplier_price: 41,
      pending: 15,
      approved: 672,
      no_contract_all_count: 725,
      no_contract_no_client_price: 118,
      no_contract_no_supplier_price: 35,
      no_contract_pending: 6,
      no_contract_approved: 566,
    }),
  )
  assert.deepEqual(split.all, { all: 846, no_client_price: 118, no_supplier_price: 41, pending: 15, approved: 672 })
  assert.deepEqual(split.noContract, { all: 725, no_client_price: 118, no_supplier_price: 35, pending: 6, approved: 566 })
  const empty = plain(lib.splitRentalUnitsChipSummary(null))
  assert.deepEqual(Object.values(empty.all), [null, null, null, null, null])
  assert.equal(plain(lib.splitRentalUnitsChipSummary({ all_count: null })).all.all, null)
})

test('the screen: one read for the chips, keyed by search, filters and writes; the rows ask no count', () => {
  const view = stripTs(read('src', 'screens', 'sales', 'RentalUnitsView.tsx'))
  const data = stripTs(read('src', 'lib', 'salesData.ts'))
  assert.match(data, /supabase\.rpc\('rental_units_chip_counts', \{ \.\.\.args \}\)/)
  assert.match(data, /const args = rentalUnitsChipCountArgs\(input\.search, input\.filters\)/)
  // The chips' effect does not re-run on a page, sort, chip or toggle change.
  assert.match(view, /fetchRentalUnitsChipSummary\(\{/)
  assert.match(view, /\}, \[canView, list\.filters, list\.search, reloadKey\]\)/)
  assert.doesNotMatch(view, /fetchRentalUnitsChipCounts/)
  // A failed read: chips without numbers, never zeros; the previous numbers
  // stay while the next load.
  assert.match(view, /const shown = summaryError \? null : summary/)
  assert.match(view, /: NO_RENTAL_UNITS_CHIP_COUNTS/)
  // The page's read asks no count; «تحديد الكل» still does.
  assert.match(view, /signal: controller\.signal,\s*count: false,/)
  assert.match(view, /pageSize: SELECT_ALL_LIMIT,\s*count: true,/)
  // The pager: the chosen chip's fresh number, else the fallback count after a failure.
  assert.match(view, /\(noContract \? fresh\.noContract : fresh\.all\)\[chip\]/)
  assert.match(view, /countRentalUnits\(\{/)
  assert.match(view, /total !== null && total > 0/)
})
