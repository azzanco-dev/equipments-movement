// «عقود التاجير» › «حسب المعدات» shows the Al-Azani cards (owner 2026-12-19,
// «ايوه مفروض تظهر في العقود عشان يقدر يسوي لها مباشرة»). Since 0252 an
// Al-Azani card is made at the entry with NO supplier PO line, and it is
// approved on its client price alone; the list needed a supplier line, so it
// hid them. The base condition is now «a supplier line OR an Al-Azani card»,
// the chips never wait for an Al-Azani card's supplier price, migration 0259
// (0257's chip reader replaced; 0257 itself is applied and untouched) counts
// exactly the screen's conditions, and the wide card shows no supplier
// price, margin or supplier PO for such a card.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261219140000_0259_rental_units_chip_counts_alazani.sql'
const FILE_0257 = '20261219100000_0257_rental_units_chip_counts.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const SQL = squash(RAW)
const SQL_0257 = squash(fs.readFileSync(path.join(DIR, FILE_0257), 'utf8'))
const SIG = 'text, text, text[], uuid[], uuid[], uuid[]'
const LIST = read('src', 'components', 'sales', 'RentalUnitsList.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')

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
const lib = loadLibModule('rentalContracts')

// --- The screen's conditions, evaluated on rows ------------------------------------------

const passes = (row, t) => {
  if (t.test === 'any') return t.of.some((one) => passes(row, one))
  const value = row[t.column] ?? null
  if (t.test === 'null') return value === null
  if (t.test === 'not_null') return value !== null
  // PostgREST: NULL is neither eq nor neq anything.
  if (t.test === 'neq') return value !== null && value !== t.value
  return value === t.value
}
const count = (rows, chip, noContract = false) =>
  rows.filter((row) =>
    lib.rentalUnitsConditions(chip, noContract).every((t) => passes(row, t)),
  ).length

const card = (overrides) => ({
  pricing_status: 'draft',
  supplier_line_id: 's1',
  supplier_price: 1000,
  effective_client_price: null,
  equipment_ownership_status: 'takween',
  has_client_po: false,
  ...overrides,
})
const AZ = { equipment_ownership_status: 'alazani', supplier_line_id: null, supplier_price: null }
const ROWS = [
  card({ ...AZ }), // Al-Azani, no price yet → «ناقص ايجار العميل»
  card({ ...AZ, effective_client_price: 900 }), // → «بانتظار اعتماد الاسعار»
  card({ ...AZ, pricing_status: 'approved', effective_client_price: 900, has_client_po: true }),
  // An old Al-Azani card on a supplier PO (kept since 0252), unpriced on the
  // supplier side: never «ناقص سعر المورد».
  card({ equipment_ownership_status: 'alazani', supplier_price: null }),
  card({ supplier_price: null }), // supplier card → «ناقص سعر المورد»
  card({ supplier_price: null, equipment_ownership_status: null }), // no owner class too
  card({}), // supplier card, client price missing
  card({ effective_client_price: 1500, has_client_po: true }),
  // 0267: a supplier card made at the entry, before its PO (no supplier
  // line, not Al-Azani) is in the list too, waiting for its supplier price.
  card({ supplier_line_id: null, supplier_price: null }),
  card({ supplier_line_id: null, supplier_price: null, equipment_ownership_status: null }),
]

test('the list holds every card (0267), an Al-Azani card never waits for a supplier price', () => {
  assert.equal(count(ROWS, 'all'), 10)
  assert.equal(count(ROWS, 'no_client_price'), 3)
  assert.equal(count(ROWS, 'no_supplier_price'), 4)
  assert.equal(count(ROWS, 'pending'), 2)
  assert.equal(count(ROWS, 'approved'), 1)
  // The four chips split «الكل» exactly, with or without the toggle.
  for (const noContract of [false, true])
    assert.equal(
      count(ROWS, 'all', noContract),
      ['no_client_price', 'no_supplier_price', 'pending', 'approved']
        .map((chip) => count(ROWS, chip, noContract))
        .reduce((a, b) => a + b),
    )
  // Under the owner filter «العزاني» alone, nothing waits for a supplier price.
  const alazani = ROWS.filter((r) => r.equipment_ownership_status === 'alazani')
  assert.equal(count(alazani, 'all'), 4)
  assert.equal(count(alazani, 'no_supplier_price'), 0)
})

// --- 0259 replaces 0257's reader and counts exactly the screen's conditions -------------

test('0259: after 0257, LF only, one CREATE OR REPLACE with 0257\'s head, grants repeated', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf(FILE_0257))
  assert.ok(!RAW.includes('\r'))
  assert.ok(SQL.endsWith("NOTIFY pgrst, 'reload schema';"))
  assert.equal((SQL.match(/\bCREATE\b/g) || []).length, 1)
  assert.ok(!/\b(DROP|ALTER|TRIGGER|POLICY|INSERT|UPDATE|DELETE|SECURITY DEFINER)\b/.test(SQL))
  // The head (signature, defaults, return type, language, volatility,
  // security, no SET clause) is 0257's word for word.
  const head = (code, create) => {
    const from = code.indexOf(create)
    return code.slice(from + create.length, code.indexOf(' AS $$', from))
  }
  const head0259 = head(SQL, 'CREATE OR REPLACE FUNCTION public.rental_units_chip_counts(')
  assert.equal(head0259, head(SQL_0257, 'CREATE FUNCTION public.rental_units_chip_counts('))
  assert.match(head0259, /LANGUAGE sql STABLE SECURITY INVOKER$/)
  assert.doesNotMatch(head0259, /\bSET\b/)
  assert.ok(
    SQL.includes(
      `REVOKE ALL ON FUNCTION public.rental_units_chip_counts(${SIG}) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.rental_units_chip_counts(${SIG}) TO authenticated;`,
    ),
  )
  assert.ok(SQL.includes(`COMMENT ON FUNCTION public.rental_units_chip_counts(${SIG}) IS '0257 / 0259:`))
  // The search and the four filters are 0257's, word for word.
  const tail = (code) => {
    const body = code.slice(code.indexOf('AS $$'), code.lastIndexOf('$$;'))
    return body.slice(body.indexOf(' AND ( p_search IS NULL'))
  }
  assert.ok(tail(SQL).length > 200)
  assert.equal(tail(SQL), tail(SQL_0257))
})

const sqlOf = (t) => {
  if (t.test === 'any') {
    // «not Al-Azani» (NULL or neq) is IS DISTINCT FROM in SQL.
    const [a, b] = t.of
    if (a.test === 'null' && b.test === 'neq' && a.column === b.column)
      return `c.${a.column} IS DISTINCT FROM '${b.value}'`
    return `(${t.of.map(sqlOf).join(' OR ')})`
  }
  if (t.test === 'null') return `c.${t.column} IS NULL`
  if (t.test === 'not_null') return `c.${t.column} IS NOT NULL`
  if (t.test === 'neq') return `c.${t.column} <> '${t.value}'`
  return typeof t.value === 'boolean'
    ? `c.${t.column} = ${t.value}`
    : `c.${t.column} = '${t.value}'`
}

test('0259: the WHERE is its base condition and every FILTER is a chip of the screen', () => {
  // 0259's base («a supplier line or an Al-Azani card»); since 0267 the
  // screen has none (tests/supplierCardAtEntry0267.test.cjs).
  const base = "(c.supplier_line_id IS NOT NULL OR c.equipment_ownership_status = 'alazani')"
  assert.ok(SQL.includes(`FROM public.sales_equipment_cards c WHERE ${base} AND`), base)
  const n = lib.RENTAL_UNITS_BASE_CONDITIONS.length
  for (const chip of ['no_client_price', 'no_supplier_price', 'pending', 'approved'])
    for (const noContract of [false, true]) {
      const all = lib.rentalUnitsConditions(chip, noContract).slice(n)
      // The toggle comes last on the screen and first in the SQL.
      const ordered = noContract ? [all[all.length - 1], ...all.slice(0, -1)] : all
      const filter = `count(*) FILTER (WHERE ${ordered.map(sqlOf).join(' AND ')})`
      assert.ok(SQL.includes(filter), filter)
    }
  assert.ok(SQL.includes('count(*) FILTER (WHERE c.has_client_po = false)'))
})

// --- The badge and the approval --------------------------------------------------------

test('an Al-Azani card is never «ناقص سعر المورد» and is approved on its client price', () => {
  const az = {
    pricing_status: 'draft',
    card_rate_unit: 'day',
    effective_client_price: null,
    effective_client_price_unit: null,
    client_price_source: null,
    client_line_id: null,
    has_client_po: false,
    supplier_line_id: null,
    supplier_price: null,
    supplier_rate_unit: null,
    equipment_ownership_status: 'alazani',
  }
  assert.equal(lib.isAlazaniUnit(az), true)
  assert.equal(lib.isAlazaniUnit({ equipment_ownership_status: 'takween' }), false)
  assert.equal(lib.isAlazaniUnit({}), false)
  assert.equal(lib.rentalUnitPriceState(az), 'no_client_price')
  assert.equal(
    lib.rentalUnitPriceState({ ...az, supplier_line_id: 's1' }),
    'no_client_price',
  )
  const priced = { ...az, effective_client_price: 900, effective_client_price_unit: 'day', client_price_source: 'card' }
  assert.equal(lib.rentalUnitPriceState(priced), 'pending')
  assert.equal(lib.rentalUnitApprovalBlocker(priced), null)
  assert.equal(
    lib.rentalUnitApprovalBlocker(az),
    'cardPricingBlockedNoClientPrice',
  )
  // A supplier card with the same holes still waits for its supplier price.
  const supplier = { ...priced, equipment_ownership_status: 'takween', supplier_line_id: 's1' }
  assert.equal(lib.rentalUnitPriceState(supplier), 'no_supplier_price')
  assert.equal(
    lib.rentalUnitApprovalBlocker(supplier),
    'cardPricingBlockedNoSupplierPrice',
  )
})

// --- The wide card -----------------------------------------------------------------------

test('the wide card: no supplier price, margin or supplier PO for an Al-Azani card', () => {
  assert.match(LIST, /const alazani = isAlazaniUnit\(row\)/)
  assert.match(LIST, /if \(alazani\) \{\s*margin = null\s*pct = null\s*\} else if \(changed \|\| supplierChanged\)/)
  assert.match(LIST, /row\.supplier_po_number && !alazani\s*\?/)
  assert.match(LIST, /owned=\{alazani\}/)
  // The rent value stays; the two other columns stay empty from lg so the
  // amounts line up with the other cards.
  const from = LIST.indexOf("<MoneyCell label={t('opsCardsRentValue')}>")
  const block = LIST.slice(from, LIST.indexOf('{/* The status column', from))
  assert.match(block, /\{alazani \? \(/)
  assert.equal(
    (block.match(/aria-hidden="true"\s+className="hidden lg:block lg:min-w-0 lg:flex-1"/g) || []).length,
    2,
  )
  assert.ok(
    block.indexOf("label={t('cardPriceSupplier')}") > block.indexOf(') : ('),
    'the supplier price only in the non-Al-Azani branch',
  )
})

test('the copy: the notice and the empty state name both kinds of unit, no hamza', () => {
  const ar = [
    "rentalUnitsEmpty: 'لا توجد كروت معدات بعد.'",
    "'معدات الموردين تحتاج صلاحية عرض المشتريات، فتظهر لك هنا معدات العزاني فقط. اطلبها من مدير النظام.'",
  ]
  for (const line of ar) {
    assert.ok(TRANSLATIONS.includes(line), line)
    assert.doesNotMatch(line, /[أإآ]|يرجى|بنجاح/)
  }
  assert.ok(TRANSLATIONS.includes("rentalUnitsEmpty: 'No equipment cards yet.'"))
  assert.ok(
    TRANSLATIONS.includes(
      "'Supplier units need the purchasing view permission, so only Al-Azani units show here. Ask the system admin for it.'",
    ),
  )
})
