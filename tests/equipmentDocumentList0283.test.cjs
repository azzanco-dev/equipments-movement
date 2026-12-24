// Migration 0283 and the pure rules of «قائمة المستندات» (/equipment/documents,
// owner 2026-12-23, «صفحة مستندات المعدات حلوة»): the view of the rows, the
// counts of its rows, «لا يوجد» by type, and one query shared by all.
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
const FILE = '20261223170000_0283_equipment_document_rows.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const CODE = squash(RAW)
const stripTs = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
const COUNTS = 'text, text, uuid[], text[], uuid[], date, date'
const MISSING = 'text, text, uuid[], text[], uuid[]'

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(code, {
    exports, Date, Math, Number, Intl, URLSearchParams, parseInt,
    require(request) {
      const match = /^@\/lib\/(.+)$/.exec(request)
      if (match) return loadLibModule(match[1], cache)
      return new Proxy({}, { get: () => () => null })
    },
  }, { filename: file })
  return exports
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLibModule('equipmentDocumentList')
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const TODAY = '2026-12-23'
const ALL = { typeIds: [], owners: [], period: { kind: 'all' } }

test('0283 sorts after 0282, readers only, LF, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf('20261223160000_0282_receivable_company_balances.sql'))
  assert.ok(!RAW.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 3)
  const outsideText = CODE.replace(/'(?:[^']|'')*'/g, "''")
  assert.ok(!/\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|TRUNCATE|SECURITY DEFINER)\b/.test(outsideText))
})

test('the view: security_invoker, the documents key, the active fleet without «مالك اخر»', () => {
  assert.ok(CODE.includes('CREATE VIEW public.equipment_document_rows WITH (security_invoker = true) AS'))
  assert.ok(CODE.includes(
    "WHERE e.is_active AND e.status = 'active' AND e.ownership_status <> 'external_supplier' AND (SELECT public.has_permission('equipment.documents.view'))",
  ))
  assert.ok(CODE.includes('REVOKE ALL ON public.equipment_document_rows FROM PUBLIC, anon; GRANT SELECT ON public.equipment_document_rows TO authenticated;'))
})

test('the rows: needed, plus a stored file of a type not needed, plus the named ones', () => {
  // The rules of the types stay in 0216; the requirements are read once.
  assert.equal((CODE.match(/FROM public\.equipment_document_requirements /g) || []).length, 1)
  assert.ok(CODE.includes('FULL JOIN current_files c ON c.equipment_id = r.equipment_id AND c.document_type_id = r.document_type_id'))
  assert.ok(CODE.includes('r.equipment_id IS NOT NULL AS needed'))
  assert.ok(CODE.includes('FROM public.equipment_documents d WHERE d.document_type_id IS NULL'))
  // The current file is 0216's: the newest by created_at, then id.
  assert.ok(CODE.includes('ORDER BY d.equipment_id, d.document_type_id, d.created_at DESC, d.id DESC'))
  // The state is 0216's.
  assert.ok(CODE.includes(
    "WHEN f.document_id IS NULL THEN 'missing' WHEN f.expires_on IS NULL THEN 'valid' WHEN f.expires_on < (SELECT public.saudi_today()) THEN 'expired' WHEN f.expires_on <= (SELECT public.saudi_today() + public.equipment_document_expiring_days()) THEN 'expiring' ELSE 'valid' END AS state",
  ))
})

test('the two functions: invoker, STABLE, no SET, authenticated only, over the view once', () => {
  for (const [name, args] of [
    ['equipment_document_counts', COUNTS],
    ['equipment_document_missing_by_type', MISSING],
  ]) {
    const from = CODE.indexOf(`CREATE FUNCTION public.${name}(`)
    const end = CODE.indexOf('$$;', from)
    const head = CODE.slice(from, CODE.indexOf(' AS $$', from))
    const body = CODE.slice(from + head.length, end)
    assert.match(head, /LANGUAGE sql STABLE SECURITY INVOKER$/)
    assert.doesNotMatch(head, /\bSET\b/)
    assert.equal((body.match(/\bFROM\b/g) || []).length, 1, name)
    assert.ok(body.includes('FROM public.equipment_document_rows r'))
    assert.ok(body.includes("r.equipment_code ILIKE '%' || p_search || '%'"))
    assert.ok(body.includes("r.document_name_search ILIKE '%' || p_search_text || '%'"))
    assert.ok(body.includes('r.equipment_id = ANY (p_equipment_ids)'))
    assert.ok(body.includes('p_owners IS NULL OR r.ownership_status = ANY (p_owners)'))
    assert.ok(CODE.includes(
      `REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`,
    ))
  }
  // The period never binds a missing document; an optional type is never missing.
  assert.match(CODE, /r\.state = 'missing' OR \( \(p_expires_from IS NULL OR r\.expires_on >= p_expires_from\) AND \(p_expires_to IS NULL OR r\.expires_on <= p_expires_to\) \)/)
  assert.ok(CODE.includes('WHERE r.needed AND'))
  assert.ok(CODE.includes("HAVING count(*) FILTER (WHERE r.state = 'missing') > 0"))
})

test('every selected column is in the view, every argument in its function', () => {
  const view = CODE.slice(CODE.indexOf('SELECT f.equipment_id::text'), CODE.indexOf('FROM followed f'))
  for (const column of lib.EQUIPMENT_DOCUMENT_ROW_SELECT.split(','))
    assert.match(view, new RegExp(`(\\.|AS )${column}\\b`), column)
  const args = lib.documentCountArgs(lib.documentListQuery('', [], ALL, TODAY))
  const signature = CODE.slice(CODE.indexOf('CREATE FUNCTION public.equipment_document_counts('), CODE.indexOf('RETURNS TABLE'))
  assert.deepEqual([...signature.matchAll(/\b(p_\w+) /g)].map((m) => m[1]), Object.keys(args))
  assert.ok(Object.values(args).every((value) => value === null))
})

test('the view in the URL: one card, and the opened type under «ناقصة» only', () => {
  const readView = (query) => plain(lib.readDocumentsView((name) => new URLSearchParams(query).get(name)))
  assert.deepEqual(readView(''), { card: null, typeId: null })
  assert.deepEqual(readView('state=valid'), { card: null, typeId: null })
  assert.deepEqual(readView('state=expired'), { card: 'expired', typeId: null })
  assert.deepEqual(readView(`state=complete&type=${A}`), { card: 'complete', typeId: null })
  assert.deepEqual(readView(`state=missing&type=${A}`), { card: 'missing', typeId: A })
  assert.deepEqual(readView('state=missing&type=1,or'), { card: 'missing', typeId: null })
  // The filters stay, the page goes back to the first.
  assert.equal(
    lib.withDocumentsView('q=A2&page=3&state=expired', { card: 'missing', typeId: A }),
    `q=A2&state=missing&type=${A}`,
  )
  assert.equal(lib.withDocumentsView(`state=missing&type=${A}`, { card: null, typeId: null }), '')
  // Without a card: the documents that have a file.
  assert.deepEqual(plain(lib.viewStates({ card: null, typeId: null })), ['expired', 'expiring', 'valid'])
  assert.deepEqual(plain(lib.viewStates({ card: 'missing', typeId: null })), ['missing'])
})

test('the numbers: units on the cards, their rows for the paging', () => {
  const row = {
    expired_units: 25, expiring_units: 43, missing_units: 535, complete_units: 2,
    expired_documents: 26, expiring_documents: 62, valid_documents: 1251, complete_documents: 14,
  }
  const counts = plain(lib.documentCountsOf(row))
  assert.deepEqual(counts.units, { expired: 25, expiring: 43, missing: 535, complete: 2 })
  const total = (card) => lib.viewTotal(counts, { card, typeId: null })
  assert.equal(total(null), 1339)
  assert.equal(total('expired'), 26)
  assert.equal(total('complete'), 14)
  assert.equal(total('missing'), null)
  assert.equal(lib.documentCountsOf(null), null)
  assert.equal(lib.documentCountsOf({ ...row, complete_units: undefined }), null)
})

test('the filters go to the URL and back; other shapes read empty', () => {
  for (const values of [
    ALL,
    { typeIds: [A, lib.OTHER_DOCUMENTS], owners: ['alazani', 'third_party_f'], period: { kind: 'days', days: 7 } },
    { typeIds: [], owners: [], period: { kind: 'custom', from: '2026-12-01', to: '2026-12-31' } },
    { typeIds: [], owners: [], period: { kind: 'custom', from: '2026-12-01', to: '' } },
    { typeIds: [], owners: [], period: { kind: 'custom', from: '', to: '2026-12-31' } },
  ])
    assert.deepEqual(plain(lib.readDocumentFilters(lib.writeDocumentFilters(values))), values)
  assert.deepEqual(
    plain(lib.readDocumentFilters([
      { id: '1', field: 'ownership_status', operator: 'in', value: 'external_supplier,alazani' },
      { id: '2', field: 'document_type_id', operator: 'in', value: 'x),or(' },
      { id: '3', field: 'days_left', operator: 'lte', value: '-4' },
      { id: '4', field: 'expires_on', operator: 'gte', value: 'soon' },
    ])),
    { typeIds: [], owners: ['alazani'], period: { kind: 'all' } },
  )
})

test('the X: off on a fresh visit, the role default included', () => {
  const officer = ['alazani', 'third_party_f', 'third_party_partnership_b']
  assert.equal(lib.documentFiltersActive(ALL), false)
  assert.equal(lib.documentFiltersActive({ ...ALL, owners: officer }, officer), false)
  assert.equal(lib.documentFiltersActive(ALL, officer), true)
  assert.equal(lib.documentFiltersActive({ ...ALL, typeIds: [A] }), true)
  assert.equal(lib.documentFiltersActive({ ...ALL, period: { kind: 'days', days: 7 } }), true)
})

test('one query: «خلال 7 ايام» starts today, the search has the same parts on both sides', () => {
  const values = { typeIds: [A, lib.OTHER_DOCUMENTS], owners: ['alazani'], period: { kind: 'days', days: 14 } }
  const query = lib.documentListQuery(' تأمين%, ', [B], values, TODAY)
  assert.deepEqual(plain(lib.documentCountArgs(query)), {
    p_search: 'تأمين',
    p_search_text: 'تامين',
    p_equipment_ids: [B],
    p_owners: ['alazani'],
    p_type_ids: [A, null],
    p_expires_from: '2026-12-23',
    p_expires_to: '2027-01-06',
  })
  assert.ok(!('p_expires_from' in lib.missingByTypeArgs(query)))
  assert.equal(
    lib.documentSearchOr(query),
    `equipment_code.ilike.%تأمين%,document_name_search.ilike.%تامين%,equipment_id.in.(${B})`,
  )
  // Without a search nothing of it is sent, ids included.
  const none = lib.documentListQuery('', [B], ALL, TODAY)
  assert.equal(lib.documentSearchOr(none), null)
  assert.equal(lib.documentCountArgs(none).p_equipment_ids, null)
})

test('the words of the expiry are the drawing\'s', () => {
  const ar = (days) => lib.expiryWords(days, 'ar')
  assert.equal(ar(-5 * 366), 'من 5 سنوات')
  assert.equal(ar(-740), 'من سنتين')
  assert.equal(ar(-365), 'من سنة')
  assert.equal(ar(-335), 'من 11 شهر')
  assert.equal(ar(-155), 'من 5 اشهر')
  assert.equal(ar(-1), 'من يوم')
  assert.equal(ar(0), 'ينتهي اليوم')
  assert.equal(ar(2), 'باقي يومين')
  assert.equal(ar(3), 'باقي 3 ايام')
  assert.equal(ar(26), 'باقي 26 يوم')
  assert.equal(ar(null), null)
  assert.equal(lib.expiryWords(-1, 'en'), '1 day ago')
})

test('the data layer: no exact count, a failed read throws, the period never binds «لا يوجد»', () => {
  const data = stripTs(read('src', 'lib', 'equipmentDocumentListData.ts'))
  assert.doesNotMatch(data, /count: 'exact'/)
  assert.match(data, /\.from\('equipment_document_rows'\)/)
  assert.match(data, /nullsFirst: false \}\)\s*\.order\('row_key'/)
  assert.match(data, /if \(view\.card !== 'missing'\) \{\s*if \(query\.from\)/)
  assert.match(data, /if \(!counts\) throw new SupabaseLoadError\(\)/)
  assert.match(data, /if \(error\) throw new SupabaseLoadError\(\)/)
})
