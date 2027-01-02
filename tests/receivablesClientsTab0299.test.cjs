// «مديونيات العملاء» › «العملاء», owner 2026-12-26:
//   «اخر سداد بس مش تاريخ, يكون بالايام, اخر سدد قبل كذا, يكون في دائرة خضراء
//    اذا اقل من 30 واذا من 31 الى 60 برتقالي واذا فوق ال90 يكون احمر»
//   «فلتر باسم العميل, والحالة»
//   «ما ابغى عليه متاخر ولا نسبة التحصيل»
// The days helper runs; the migration 0299, the config and the tab are read
// as source.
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
const FILE = '20261226130000_0299_receivable_client_status.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ').trim()

function load(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports, require) {${output}\n})`, vm.createContext({}), {
    filename: file,
  })(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const lib = load('receivables')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const AR = TRANSLATIONS.slice(0, TRANSLATIONS.indexOf('\n  en: {'))
const EN = TRANSLATIONS.slice(TRANSLATIONS.indexOf('\n  en: {'))
const pick = (block, key) => {
  const match = block.match(new RegExp(`\\n    ${key}: '([^']*)',`))
  assert.ok(match, key)
  return match[1]
}
const t = (key) => pick(AR, key)
const tEn = (key) => pick(EN, key)

const TAB = read('src', 'components', 'receivables', 'ReceivablesClientsTab.tsx')
const DATA = read('src', 'lib', 'receivablesData.ts')
const CONFIGS = read('src', 'lib', 'listConfigs.ts')

// --- «اخر سداد» ------------------------------------------------------------------

test('the days since the last payment, against the Saudi today', () => {
  const today = '2026-12-26'
  assert.equal(lib.daysSincePaid(null, today), null)
  assert.equal(lib.daysSincePaid('', today), null)
  assert.equal(lib.daysSincePaid('not a date', today), null)
  assert.equal(lib.daysSincePaid('2026-12-26', today), 0)
  assert.equal(lib.daysSincePaid('2026-12-25', today), 1)
  assert.equal(lib.daysSincePaid('2026-12-14', today), 12)
  assert.equal(lib.daysSincePaid('2025-12-26', today), 365)
  // Across the end of February and a year.
  assert.equal(lib.daysSincePaid('2024-02-28', '2024-03-01'), 2)
  assert.equal(lib.daysSincePaid('2026-12-31', '2027-01-01'), 1)
  // A timestamp reads as its date; a day after today counts as today.
  assert.equal(lib.daysSincePaid('2026-12-20T23:00:00+03:00', today), 6)
  assert.equal(lib.daysSincePaid('2026-12-27', today), 0)
})

test('the colour: up to 30 green, 31 to 90 orange (61 to 90 is the lead\'s reading), above 90 red, never paid grey', () => {
  assert.equal(lib.LAST_PAID_GREEN_UNTIL, 30)
  assert.equal(lib.LAST_PAID_RED_AFTER, 90)
  const cases = [
    [null, 'neutral'],
    [0, 'success'],
    [1, 'success'],
    [30, 'success'],
    [31, 'warning'],
    [60, 'warning'],
    [61, 'warning'],
    [90, 'warning'],
    [91, 'danger'],
    [400, 'danger'],
  ]
  for (const [days, tone] of cases) assert.equal(lib.lastPaidTone(days), tone, String(days))
})

test('the words: always days, Arabic number agreement, «اليوم», «ما سدد»', () => {
  const cases = [
    [null, 'ما سدد'],
    [0, 'اليوم'],
    [1, 'قبل يوم'],
    [2, 'قبل يومين'],
    [3, 'قبل 3 ايام'],
    [10, 'قبل 10 ايام'],
    [11, 'قبل 11 يوم'],
    [12, 'قبل 12 يوم'],
    // Never months or years: «بالايام».
    [75, 'قبل 75 يوم'],
    [400, 'قبل 400 يوم'],
  ]
  for (const [days, words] of cases) assert.equal(lib.lastPaidWords(days, t), words, String(days))
  assert.equal(lib.lastPaidWords(12, tEn), '12 days ago')
  assert.equal(lib.lastPaidWords(null, tEn), 'Never paid')
})

test('the new Arabic copy: no hamza on alif, no coined passive', () => {
  for (const key of [
    'rcvLastPaidColumn',
    'rcvPaidToday',
    'rcvPaidAgo',
    'rcvNeverPaid',
    'rcvDaysOne',
    'rcvDaysTwo',
    'rcvDaysFew',
    'rcvDaysMany',
  ]) {
    assert.doesNotMatch(t(key), /[أإآ]/, key)
    assert.ok(tEn(key), key)
  }
  assert.equal(t('rcvLastPaidColumn'), 'اخر سداد')
  assert.equal(t('rcvNeverPaid'), 'ما سدد')
})

test('the column: first after the client, client and project rows, none on the totals row, sortable, hidden on a phone', () => {
  // Owner 2026-12-27: «اخر سداد خليه اول عمود بعد العميل».
  const keys = [...TAB.slice(TAB.indexOf('const columns: DataTableColumn<Row>[]')).matchAll(/\n      key: '([a-z_]+)',/g)].map((m) => m[1])
  assert.deepEqual(keys.slice(0, 3), ['client', 'last_paid_on', 'invoices'])
  const column = TAB.slice(TAB.indexOf("key: 'last_paid_on'"), TAB.indexOf("key: 'invoices'"))
  assert.match(column, /header: t\('rcvLastPaidColumn'\)/)
  assert.match(column, /sortable: true/)
  assert.match(column, /hideBelow: 'md'/)
  assert.match(column, /row\.kind === 'total' \? null/)
  assert.match(column, /row\.client\.last_paid_on : row\.project\.last_paid_on/)
  assert.match(TAB, /const today = saudiDateKey\(\)/)
  // The shared badge (owner 2026-12-27, «ماينفع الدايرة خليها بادج») with the
  // words, in the tone of the days; no round mark of its own.
  assert.match(TAB, /<Badge tone=\{lastPaidTone\(days\)\} size="sm">\s+\{lastPaidWords\(days, t\)\}\s+<\/Badge>/)
  // Never paid: the table's muted dash, no badge («ماسدد خليها -»).
  assert.match(TAB, /if \(days === null\) \{\s+return \(\s+<span className="text-muted" title=\{lastPaidWords\(days, t\)\}>\s+—\s+<\/span>/)
  assert.doesNotMatch(TAB, /rounded-full|LAST_PAID_TONE_CLASS/)
  assert.doesNotMatch(TAB, /(gray|emerald|amber|red|green|orange)-\d/)
  // Sorted by days: the date order turns round; never paid last both ways.
  assert.match(DATA, /const dateAscending = query\.sort === 'last_paid_on' \? !ascending : ascending/)
  assert.match(DATA, /\.order\(query\.sort, \{ ascending: dateAscending, nullsFirst: false \}\)/)
  const config = CONFIGS.slice(CONFIGS.indexOf('export const receivableClientsListConfig'))
  const sortable = config.slice(config.indexOf('sortableFields'), config.indexOf('\n}\n'))
  assert.match(sortable, /\{ key: 'last_paid_on', label: 'rcvLastPaidColumn' \}/)
})

test('not built: the «عليه متاخر» chip and a collection rate', () => {
  assert.doesNotMatch(TAB, /rcvHasOverdue|collection|rcvCollect/i)
})

// --- «الحالة» ----------------------------------------------------------------------

test('the filters «العميل» and «الحالة», server side, the status only once 0299 is in', () => {
  const config = CONFIGS.slice(CONFIGS.indexOf('export const receivableClientsListConfig'))
  const filters = config.slice(config.indexOf('filterFields'), config.indexOf('sortableFields'))
  assert.match(filters, /key: 'company_id'/)
  assert.match(flat(filters), /key: 'has_units_inside', label: 'companyStatus', type: 'boolean', operators: \['eq'\]/)
  assert.match(filters, /value: 'true', label: 'نشط', labelI18n: 'companyStatusActive'/)
  assert.match(filters, /value: 'false', label: 'غير نشط', labelI18n: 'companyStatusInactive'/)
  // The toolbar now shows the filter button.
  assert.match(TAB, /\(statusReady \|\| field\.key !== STATUS_FILTER\)/)
  assert.match(TAB, /filterFields=\{filterFields\}/)
  assert.match(TAB, /allowedFilterFields: new Set\(filterFields\.map\(\(field\) => field\.key\)\)/)
  // The page read asks for the column only while it is there.
  assert.match(DATA, /withStatus \? `\$\{CLIENT_SELECT\}, \$\{COMPANY_STATUS_COLUMN\}` : CLIENT_SELECT/)
  assert.match(TAB, /signal,\s*statusReady,\s*courtReady,\s*\)/)
})

test('before 0299: the missing column reads again without it, the badge from the companies', () => {
  assert.match(TAB, /statusReady &&\s*companyStatusColumnMissing\(error as \{ code\?: string; message\?: string \}\)/)
  assert.match(TAB, /setStatusReady\(false\)\s*return/)
  assert.match(TAB, /useCompanyStatuses\(\s*statusReady \? \[\] : clients\.map/)
  assert.match(TAB, /typeof client\.has_units_inside === 'boolean'\s*\? client\.has_units_inside\s*: statuses\.get\(client\.company_id\)/)
})

// --- 0299 ---------------------------------------------------------------------------

test('0299 sorts after 0297 (0298 is not on main yet), LF only, forward only, ends with its check and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  // Only 0301 (a photo slot of a unit)
  // and 0302 (the client payment, which leaves receivable_client_list as it
  // is) sort after it.
  assert.deepEqual(files.slice(files.indexOf(FILE) + 1), [
    '20261227120000_0301_equipment_photo_chassis_frame.sql',
    // 0302: a client payment over several projects (the shares decide the line).
    '20261227130000_0302_receivable_client_payment.sql',
    '20261228100000_0303_company_stamp_bucket.sql',
    '20261228110000_0304_company_signatures.sql',
    '20261229100000_0305_second_card_company_number.sql',
    '20261229110000_0306_confirmation_future_balance_date.sql',
    '20261229120000_0307_home_document_completeness.sql',
    '20261229130000_0308_sales_additional_without_contract.sql',
    '20261229140000_0309_driver_documents.sql',
    '20261229150000_0310_supplier_price_on_rental_contracts.sql',
    '20261229160000_0311_workshop_link_outbox.sql',
    '20261231100000_0312_receivables_tab_permissions.sql',
    '20261231110000_0313_document_file_limits.sql',
    '20261231120000_0314_receivable_court_companies.sql',
    '20261231130000_0315_company_customer_number.sql',
  ])
  assert.equal(files[files.indexOf(FILE) - 1], '20261226110000_0297_receivable_account_confirmations.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /RAISE EXCEPTION '0299: apply 0289 first'/)
  assert.doesNotMatch(CODE, /\b(DROP|ALTER|INSERT|UPDATE|DELETE)\b/)
  assert.doesNotMatch(CODE, /role_permissions|public\.permissions/)
})

test('0299 keeps every 0277 column in place and adds the status at the end', () => {
  const O277 = fs.readFileSync(path.join(DIR, '20261223110000_0277_receivables_readers.sql'), 'utf8')
  const old = O277.slice(O277.indexOf('CREATE VIEW public.receivable_client_list'))
  const oldBody = old.slice(old.indexOf('SELECT'), old.indexOf('FROM public.receivable_project_list p'))
  const view = CODE.slice(CODE.indexOf('CREATE OR REPLACE VIEW public.receivable_client_list'))
  assert.match(view, /^CREATE OR REPLACE VIEW public\.receivable_client_list\nWITH \(security_invoker = true\)\nAS\n/)
  const body = view.slice(view.indexOf('SELECT'), view.indexOf('FROM public.receivable_project_list p'))
  const added =
    ',\n  (SELECT c.has_units_inside FROM public.companies c WHERE c.id = p.company_id) AS has_units_inside\n'
  assert.equal(body, oldBody.replace(/\n$/, '') + added)
  assert.match(view, /FROM public\.receivable_project_list p\nGROUP BY p\.company_id;/)
  assert.match(CODE, /REVOKE ALL ON public\.receivable_client_list FROM PUBLIC, anon;\nGRANT SELECT ON public\.receivable_client_list TO authenticated;/)
  assert.match(CODE, /COMMENT ON VIEW public\.receivable_client_list IS\n  '0277: one row per client/)
  // The self-check: last column, 16 columns, security_invoker, grants.
  for (const message of [
    '0299: has_units_inside is not the last column of receivable_client_list',
    '0299: receivable_client_list does not have its 16 columns',
    '0299: receivable_client_list lost security_invoker',
    '0299: the grants of receivable_client_list are wrong',
  ])
    assert.ok(CODE.includes(`RAISE EXCEPTION '${message}'`), message)
})
