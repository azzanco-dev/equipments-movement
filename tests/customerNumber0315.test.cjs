// «رقم العميل» (migration 0315), owner 2026-12-31: a client's one number in
// the accounting program. The migration and the screens are read as source;
// the form rules and the read before and after 0315 run. The matching itself
// is in receivableMatch.test.cjs. Every number here is invented.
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
const FILE = '20261231130000_0315_company_customer_number.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const FLAT = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join(' ')
  .replace(/\s+/g, ' ')

function load(name, modules = {}, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInThisContext(`(function (exports, require) {${output}\n})`, { filename: file })(
    exports,
    (requested) => {
      if (requested in modules) return modules[requested]
      if (requested === 'zod') return require('zod')
      if (requested.startsWith('@/lib/')) return load(requested.slice(6), modules, cache)
      throw new Error(`Unexpected module: ${requested}`)
    },
  )
  return exports
}
const form = load('companyForm')
const party = load('partyFields')
const MISSING = { code: '42703', message: 'column companies.customer_number does not exist' }

test('0315 sorts right after 0314, is LF only and ends with the schema reload', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261231120000_0314_receivable_court_companies.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW, /\nNOTIFY pgrst, 'reload schema';\n$/)
})

test('the column, its CHECK, the normalising trigger and the unique index', () => {
  assert.match(FLAT, /ALTER TABLE public\.companies ADD COLUMN customer_number text;/)
  assert.match(FLAT, /CONSTRAINT companies_customer_number_check CHECK \( customer_number IS NULL OR char_length\(btrim\(customer_number\)\) BETWEEN 1 AND 30 \)/)
  assert.match(FLAT, /CREATE UNIQUE INDEX companies_customer_number_unique ON public\.companies \(upper\(btrim\(customer_number\)\)\) WHERE customer_number IS NOT NULL;/)
  assert.match(FLAT, /SET search_path = public, pg_temp AS \$\$ BEGIN NEW\.customer_number := nullif\(btrim\(NEW\.customer_number\), ''\); RETURN NEW; END; \$\$;/)
  assert.match(FLAT, /REVOKE ALL ON FUNCTION public\.normalise_company_customer_number\(\) FROM PUBLIC, anon, authenticated;/)
  assert.match(FLAT, /CREATE TRIGGER normalise_company_customer_number BEFORE INSERT OR UPDATE ON public\.companies FOR EACH ROW/)
})

test('no policy, grant, key, other object or row is touched', () => {
  assert.doesNotMatch(FLAT, /POLICY|\bGRANT\b|\bDROP\b|REPLACE|SECURITY DEFINER|DISABLE|permissions|\bVIEW\b/)
  assert.doesNotMatch(FLAT, /UPDATE public\.|INSERT INTO|DELETE FROM/)
})

test('the form: optional, at most 30 characters, sent trimmed only where the column exists', () => {
  const values = (customer_number) => ({
    ...form.EMPTY_COMPANY_FORM, name_ar: 'شركة تجريبية', name_en: 'Sample Co', customer_number,
  })
  assert.deepEqual({ ...form.validateCompanyForm(values('')) }, {})
  assert.deepEqual({ ...form.validateCompanyForm(values(` ${'7'.repeat(30)} `)) }, {})
  assert.deepEqual({ ...form.validateCompanyForm(values('7'.repeat(31))) }, {
    customer_number: 'customerNumberTooLong',
  })
  assert.equal(form.buildCompanyPayload(values(' 9001 '), true).customer_number, '9001')
  assert.equal(form.buildCompanyPayload(values('٩٠٠١'), true).customer_number, '9001')
  assert.equal(form.buildCompanyPayload(values('  '), true).customer_number, null)
  assert.ok(!('customer_number' in form.buildCompanyPayload(values('9001'), false)))
  assert.equal(form.companyFormValues({ customer_number: '9001' }).customer_number, '9001')
  assert.ok(form.COMPANY_FIELD_ORDER.includes('customer_number'))
})

test('a refused save lands under the field', () => {
  assert.deepEqual(
    { ...form.companySaveFieldErrors({
      code: '23505',
      message: 'duplicate key value violates unique constraint "companies_customer_number_unique"',
    }) },
    { customer_number: 'customerNumberExists' },
  )
  assert.deepEqual(
    { ...form.companySaveFieldErrors({
      code: '23514',
      message: 'new row for relation "companies" violates check constraint "companies_customer_number_check"',
    }) },
    { customer_number: 'customerNumberTooLong' },
  )
})

test('only the missing column counts as «0315 not applied»', () => {
  const missing = party.customerNumberColumnMissing
  assert.equal(missing(MISSING), true)
  assert.equal(missing({ code: 'PGRST204', message: "Could not find the 'customer_number' column" }), true)
  assert.equal(missing({ code: '42703', message: 'column companies.has_units_inside does not exist' }), false)
  assert.equal(missing({ code: '42501', message: 'customer_number' }), false)
  assert.equal(missing(null), false)
})

test('the screens: the field in the form and the details, none before 0315', () => {
  const dir = ['src', 'screens', 'companies']
  const list = read(...dir, 'CompaniesListScreen.tsx')
  assert.match(list, /const select: string = numberReady\s*\? `\$\{baseSelect\},\$\{CUSTOMER_NUMBER_COLUMN\}`\s*: baseSelect/)
  assert.match(list, /if \(numberReady && customerNumberColumnMissing\(error\)\) \{\s*setNumberReady\(false\)\s*return/)
  assert.equal((list.match(/showCustomerNumber=\{numberReady\}/g) ?? []).length, 2)
  const dialog = read(...dir, 'CompanyFormDialog.tsx')
  assert.match(dialog, /field: 'customer_number',\s*label: 'customerNumber',\s*ltr: true/)
  assert.match(dialog, /showCustomerNumber \? OFFICIAL_FIELDS_WITH_NUMBER : OFFICIAL_FIELDS/)
  assert.match(dialog, /buildCompanyPayload\(form, showCustomerNumber\)/)
  const details = read(...dir, 'CompanyDetailsDialog.tsx')
  assert.match(details, /showCustomerNumber\s*\? \[\s*\{\s*label: t\('customerNumber'\),\s*value: company\?\.customer_number,\s*ltr: true/)
})

test('the matching reads the numbers page after page; none before 0315, any other failure throws', async () => {
  const loadData = (answer) => {
    const calls = []
    const query = {
      select: () => query, not: (...args) => (calls.push(args), query), order: () => query,
      range: (from, to) => Promise.resolve(answer(from, to)),
    }
    const data = load('partyData', { '@/lib/supabase': { supabase: { from: () => query } } })
    return { data, calls }
  }
  const all = Array.from({ length: 501 }, (_, i) => ({ id: String(i), customer_number: String(9000 + i) }))
  const after = loadData((from, to) => ({ data: all.slice(from, to + 1), error: null }))
  const numbers = await after.data.fetchCustomerNumbers()
  assert.equal(numbers.size, 501)
  assert.equal(numbers.get('500'), '9500')
  assert.deepEqual(after.calls[0], ['customer_number', 'is', null])
  assert.equal((await loadData(() => ({ data: null, error: MISSING })).data.fetchCustomerNumbers()).size, 0)
  await assert.rejects(
    loadData(() => ({ data: null, error: { code: '42501', message: 'no' } })).data.fetchCustomerNumbers(),
  )
  const screen = read('src', 'screens', 'receivables', 'ReceivableMatchScreen.tsx')
  assert.match(screen, /customer_number: numbers\.get\(row\.company_id\) \?\? null/)
})

test('the texts: the fixed Arabic, both languages', () => {
  const source = read('src', 'i18n', 'translations.ts')
  for (const [key, text] of [
    ['customerNumber', 'رقم العميل'],
    ['customerNumberExists', 'رقم العميل مستخدم لعميل اخر'],
    ['customerNumberTooLong', 'رقم العميل طويل'],
  ]) {
    const found = [...source.matchAll(new RegExp(`\\n    ${key}: '([^']*)',`, 'g'))].map((m) => m[1])
    assert.equal(found.length, 2, key)
    assert.equal(found[0], text)
    assert.match(found[1], /^[A-Z][A-Za-z .]+$/)
  }
})
