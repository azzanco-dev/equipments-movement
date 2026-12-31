// «في المحكمة» (migration 0314), owner 2026-12-31: «بعض الشركات رافعين عليها
// في المحكمة, نبغى نميزها في المديونيات عشان المحصلين مايتشتتون».
// The migration, the config and the screens are read as source; the reads
// and their fall-back before 0314 run against a fake client.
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
const FILE = '20261231120000_0314_receivable_court_companies.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ').trim()
const FLAT = flat(CODE)
const between = (text, start, end) => {
  const at = text.indexOf(start)
  assert.ok(at >= 0, start)
  return text.slice(at, text.indexOf(end, at))
}

const COMPONENTS = ['src', 'components', 'receivables']
const DATA = read('src', 'lib', 'receivablesData.ts')
const COURT = read(...COMPONENTS, 'courtStatus.tsx')
const DIALOG = read(...COMPONENTS, 'ReceivableCourtDialog.tsx')
const PAGE = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')

function load(name, modules = {}) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInThisContext(`(function (exports, require) {${output}\n})`, { filename: file })(
    exports,
    (requested) => {
      if (requested in modules) return modules[requested]
      throw new Error(`Unexpected module: ${requested}`)
    },
  )
  return exports
}
const lib = load('receivables')

/** `receivablesData` over a fake client: `answer(call)` gives each result. */
function loadData(answer) {
  const calls = []
  const start = (call) => {
    calls.push(call)
    const query = new Proxy(
      {},
      {
        get: (_, name) =>
          name === 'then'
            ? (resolve, reject) => Promise.resolve(answer(call)).then(resolve, reject)
            : (...args) => {
                call.steps.push([name, ...args])
                return query
              },
      },
    )
    return query
  }
  const data = load('receivablesData', {
    '@/lib/receivables': lib,
    '@/lib/applyListFilters': {
      EMPTY_FILTER_VALUE: '__empty__',
      applyListFilters: (request, filters, allowed) =>
        filters
          .filter((filter) => allowed.has(filter.field))
          .reduce((next, filter) => next.eq(filter.field, filter.value === 'true'), request),
    },
    '@/lib/companyStatus': { COMPANY_STATUS_COLUMN: 'has_units_inside' },
    '@/lib/search': { buildSearchFilter: () => null, COMPANY_PROJECT_SEARCH_FIELDS: [] },
    '@/lib/supabase': {
      supabase: {
        from: (table) => start({ table, steps: [] }),
        rpc: (name, args) => start({ rpc: name, args, steps: [] }),
      },
    },
  })
  return { data, calls }
}
const MISSING = {
  code: '42703',
  message: 'column receivable_client_list.in_court does not exist',
}
const has = (call, ...step) =>
  call.steps.some((entry) => JSON.stringify(entry) === JSON.stringify(step))

// --- 0314 -------------------------------------------------------------------

test('0314 sorts right after 0313, is LF only and ends with the schema reload', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261231110000_0313_document_file_limits.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  for (const number of ['0276', '0290', '0299'])
    assert.ok(CODE.includes(`RAISE EXCEPTION '0314: apply ${number} first'`), number)
  // No new key, and no stored row changes.
  assert.doesNotMatch(FLAT, /public\.permissions|role_permissions/)
  assert.doesNotMatch(FLAT, /UPDATE public\./)
})

test('the mark: one row per client, read by receivables.view, written by no client', () => {
  const table = flat(between(CODE, 'CREATE TABLE public.receivable_court_companies', '\n);'))
  assert.match(table, /company_id uuid PRIMARY KEY REFERENCES public\.companies\(id\) ON DELETE CASCADE/)
  assert.match(table, /note IS NULL OR char_length\(note\) BETWEEN 1 AND 500/)
  assert.match(table, /marked_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL/)
  assert.match(table, /marked_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(table, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(FLAT, /BEFORE UPDATE ON public\.receivable_court_companies FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\)/)
  assert.match(FLAT, /ALTER TABLE public\.receivable_court_companies ENABLE ROW LEVEL SECURITY/)
  assert.match(FLAT, /FOR SELECT TO authenticated USING \(\(SELECT public\.has_permission\('receivables\.view'\)\)\)/)
  assert.equal((CODE.match(/CREATE POLICY/g) ?? []).length, 1)
  assert.match(FLAT, /REVOKE ALL ON public\.receivable_court_companies FROM PUBLIC, anon, authenticated; GRANT SELECT ON public\.receivable_court_companies TO authenticated;/)
  assert.match(FLAT, /CREATE VIEW public\.receivable_court_list WITH \(security_invoker = true\)/)
})

test('both writers: SECURITY DEFINER, receivables.manage first, one event each', () => {
  for (const [name, args, event] of [
    ['mark_receivable_company_court', 'uuid, text', 'court_marked'],
    ['clear_receivable_company_court', 'uuid', 'court_cleared'],
  ]) {
    const body = flat(between(CODE, `CREATE FUNCTION public.${name}(`, '\n$$;'))
    assert.match(body, /SECURITY DEFINER SET search_path = public, pg_temp/, name)
    assert.match(body, /BEGIN PERFORM public\.assert_receivables_manage\(\);/, name)
    assert.equal((body.match(/INSERT INTO public\.receivable_events/g) ?? []).length, 1, name)
    assert.ok(body.includes(`NULL, '${event}'`), name)
    assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon;`), name)
    assert.ok(FLAT.includes(`GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`), name)
  }
  assert.match(FLAT, /ON CONFLICT \(company_id\) DO NOTHING; IF NOT FOUND THEN RAISE EXCEPTION 'company_already_in_court'/)
  // The row goes, so nothing stale is left; the event keeps what it was.
  assert.match(FLAT, /DELETE FROM public\.receivable_court_companies k WHERE k\.company_id = p_company_id RETURNING k\.\* INTO v_old; IF NOT FOUND THEN RAISE EXCEPTION 'company_not_in_court'/)
  assert.match(FLAT, /jsonb_build_object\('note', v_old\.note, 'marked_at', v_old\.marked_at\)/)
})

test('the log keeps every event type of 0290 and gains two', () => {
  const types = (sql) =>
    [...between(sql, 'ADD CONSTRAINT receivable_events_type_check', ');').matchAll(/'(\w+)'/g)].map((m) => m[1])
  const before = types(read('supabase', 'migrations', '20261224110000_0290_receivable_credit_notes.sql'))
  assert.deepEqual(types(CODE), [...before, 'court_marked', 'court_cleared'])
})

test('receivable_client_list: 0299 column for column, then in_court', () => {
  const body = (sql) =>
    between(sql, 'CREATE OR REPLACE VIEW public.receivable_client_list', 'COMMENT ON VIEW')
  const old = body(read('supabase', 'migrations', '20261226130000_0299_receivable_client_status.sql'))
  assert.equal(
    body(CODE),
    old.replace(
      ' AS has_units_inside\n',
      ' AS has_units_inside,\n  EXISTS (SELECT 1 FROM public.receivable_court_companies k WHERE k.company_id = p.company_id) AS in_court\n',
    ),
  )
  // The totals: no other reader is touched.
  assert.doesNotMatch(FLAT, /receivables_board\(|receivable_month_columns|receivable_item_list|receivable_statement/)
})

// --- The reads ----------------------------------------------------------------

test('«اقدم المديونيات» leaves the clients in court out; before 0314 it reads every client', async () => {
  const rows = [{ company_id: 'a' }]
  const after = loadData(() => ({ data: rows, error: null }))
  assert.deepEqual(await after.data.fetchReceivableOldestClients(6), rows)
  assert.equal(after.calls.length, 1)
  assert.ok(has(after.calls[0], 'eq', 'in_court', false))

  const before = loadData((call) =>
    has(call, 'eq', 'in_court', false) ? { data: null, error: MISSING } : { data: rows, error: null },
  )
  assert.deepEqual(await before.data.fetchReceivableOldestClients(6), rows)
  assert.equal(before.calls.length, 2)

  // Any other failure is still an error.
  const failed = loadData(() => ({ data: null, error: { code: '42501', message: 'no' } }))
  await assert.rejects(failed.data.fetchReceivableOldestClients(6))
  assert.equal(failed.calls.length, 1)
})

test('only the missing in_court column counts as «0314 not applied»', () => {
  assert.equal(lib.courtColumnMissing(MISSING), true)
  assert.equal(lib.courtColumnMissing(null), false)
  assert.equal(lib.courtColumnMissing({ code: '42501', message: 'in_court' }), false)
  assert.equal(
    lib.courtColumnMissing({ code: '42703', message: 'column x.has_units_inside does not exist' }),
    false,
  )
})

test('the «العملاء» page asks for the column and filters it in the database', async () => {
  const { data, calls } = loadData(() => ({ data: [], error: null, count: 0 }))
  const query = {
    search: '',
    searchFields: [],
    filters: [{ id: '1', field: 'in_court', operator: 'eq', value: 'true' }],
    allowedFilterFields: new Set(['in_court']),
    sort: 'remaining',
    direction: 'desc',
    page: 1,
    pageSize: 20,
  }
  await data.fetchReceivableClientPage(query, undefined, true, true)
  const select = (call) => call.steps.find(([name]) => name === 'select')[1]
  assert.match(select(calls[0]), /has_units_inside, in_court$/)
  assert.ok(has(calls[0], 'eq', 'in_court', true))
  await data.fetchReceivableClientPage({ ...query, allowedFilterFields: new Set() }, undefined, true, false)
  assert.doesNotMatch(select(calls[1]), /in_court/)
  assert.ok(!has(calls[1], 'eq', 'in_court', true))
})

test('the writers send the parameters of 0314; the log of a project shows the client events', async () => {
  const { data, calls } = loadData(() => ({ data: null, error: null }))
  await data.markReceivableCompanyCourt('c1', 'قضية 1')
  await data.clearReceivableCompanyCourt('c1')
  assert.deepEqual(calls.map(({ rpc, args }) => [rpc, { ...args }]), [
    ['mark_receivable_company_court', { p_company_id: 'c1', p_note: 'قضية 1' }],
    ['clear_receivable_company_court', { p_company_id: 'c1' }],
  ])
  await data.fetchReceivableEvents('c1', 'p1')
  assert.ok(has(calls[2], 'or', 'project_id.eq.p1,event_type.in.(court_marked,court_cleared)'))
  await data.fetchReceivableEvents('c1', null)
  assert.ok(has(calls[3], 'is', 'project_id', null))
})

// --- The screens ----------------------------------------------------------------

test('the filter: الكل / بدون المحكمة / في المحكمة beside the search, hidden before 0314', () => {
  const config = between(read('src', 'lib', 'listConfigs.ts'), 'export const receivableClientsListConfig', '\n}\n')
  assert.match(
    flat(config),
    /key: 'in_court', label: 'rcvCourtFilter', type: 'boolean', operators: \['eq'\], options: \[ \{ value: 'false', label: 'بدون المحكمة', labelI18n: 'rcvNotInCourt' \}, \{ value: 'true', label: 'في المحكمة', labelI18n: 'rcvInCourt' \}, \]/,
  )
  assert.equal(lib.RECEIVABLE_COURT_COLUMN, 'in_court')
  const tab = read(...COMPONENTS, 'ReceivablesClientsTab.tsx')
  assert.match(tab, /const INLINE_FILTERS = \[STATUS_FILTER, COURT_FILTER\] as const/)
  assert.match(tab, /\(courtReady \|\| field\.key !== COURT_FILTER\)/)
  assert.match(tab, /if \(courtReady && courtColumnMissing\([^\n]+\)\) \{[^}]*setCourtReady\(false\)\s*return/)
})

test('the badge is beside the client on every tab, the cards and the company page', () => {
  assert.match(COURT, /if \(!mark && !inCourt\) return null/)
  assert.match(COURT, /<Badge size="sm" tone="warning">\s*\{t\('rcvInCourt'\)\}/)
  assert.match(COURT, /title=\{mark \? courtDetail\(mark, t\) : undefined\}/)
  assert.doesNotMatch(COURT, /ErrorState/)
  const count = (text) => (text.match(/<CourtBadge\b/g) ?? []).length
  assert.equal(count(read(...COMPONENTS, 'ReceivablesClientsTab.tsx')), 1)
  // The table and the phone cards.
  assert.equal(count(read(...COMPONENTS, 'ReceivablesInvoicesTab.tsx')), 2)
  assert.equal(count(read(...COMPONENTS, 'ReceivablesPaymentsTab.tsx')), 2)
  // The oldest-debt card and «حسب العميل».
  assert.equal(count(read(...COMPONENTS, 'overviewParts.tsx')), 2)
  assert.equal(count(PAGE), 1)
  assert.match(PAGE, /\{t\('rcvInCourt'\)\} \{courtDetail\(court, t\)\}/)
})

test('the actions: receivables.manage only, and none before 0314', () => {
  assert.match(PAGE, /const canCourt = court\.ready && can\('receivables\.manage'\)/)
  assert.match(COURT, /ready: data !== null/)
  assert.match(PAGE, /\{canCourt && \(\s*<ReceivableCourtDialog\b/)
  assert.match(PAGE, /\{canCourt && \(\s*<ReceivableCourtReturnDialog\b/)
  assert.match(PAGE, /onCourt=\{\s*canCourt\s*\? \(\) => setCourtDialog\(courtMark \? 'return' : 'send'\)\s*: undefined\s*\}/)
  assert.match(DIALOG, /validateWithSchema<\{ note: string \}>\(receivableCourtSchema/)
  assert.match(DIALOG, /receivableErrorMessage\(result\.error, 'rcvErrCourtSend'\)/)
  assert.match(DIALOG, /receivableErrorMessage\(result\.error, 'rcvErrCourtReturn'\)/)
  assert.equal(lib.receivableErrorMessage({ message: 'company_already_in_court' }), 'rcvErrAlreadyInCourt')
  assert.equal(lib.receivableErrorMessage({ message: 'company_not_in_court' }), 'rcvErrNotInCourt')
  // The log names both events.
  assert.match(PAGE, /court_marked: 'rcvCourtSend',\s*court_cleared: 'rcvCourtReturn'/)
  assert.match(DATA, /\.from\('receivable_court_list'\)/)
})

test('the copy: every key in both languages, plain alif', () => {
  const used = new Set(
    [COURT, DIALOG, PAGE, read('src', 'lib', 'receivables.ts'), read('src', 'lib', 'listConfigs.ts')]
      .flatMap((text) => [...text.matchAll(/'(rcv\w*Court\w*)'/g)])
      .map((m) => m[1]),
  )
  assert.ok(used.size >= 14, String(used.size))
  for (const key of used) {
    const texts = [...TRANSLATIONS.matchAll(new RegExp(`\\n    ${key}: '([^']*)',`, 'g'))].map((m) => m[1])
    assert.equal(texts.length, 2, key)
    assert.doesNotMatch(texts[0], /[أإآ]|يرجى|بنجاح|تم /, key)
  }
})
