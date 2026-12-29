// Migration 0307 and the admin home's «نسبة اكتمال مستندات المعدات» (owner
// 2026-12-29), in place of «الدخول والخروج اليومي»: the units with every
// document they need entered, and the needed documents that are entered.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
const FILE = '20261229120000_0307_home_document_completeness.sql'
const RAW = fs.readFileSync(
  path.join(ROOT, 'supabase', 'migrations', FILE),
  'utf8',
)
const CODE = RAW.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()

function loadLib(rpc) {
  const file = path.join(ROOT, 'src', 'lib', 'adminHomeDocuments.ts')
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  class SupabaseLoadError extends Error {}
  vm.runInNewContext(
    code,
    {
      exports,
      require: (name) =>
        name === '@/lib/supabase' ? { supabase: { rpc } } : { SupabaseLoadError },
    },
    { filename: file },
  )
  return { ...exports, SupabaseLoadError }
}
const plain = (value) => JSON.parse(JSON.stringify(value))

test('0307: one reader, as the caller, for authenticated only', () => {
  assert.ok(!RAW.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 1)
  const outsideText = CODE.replace(/'(?:[^']|'')*'/g, "''")
  assert.doesNotMatch(
    outsideText,
    /\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|TRUNCATE|SECURITY DEFINER)\b/,
  )
  const head = CODE.slice(0, CODE.indexOf(' AS $$'))
  assert.match(head, /LANGUAGE sql STABLE SECURITY INVOKER$/)
  assert.doesNotMatch(head, /\bSET\b/)
  assert.ok(
    CODE.includes(
      'REVOKE ALL ON FUNCTION public.home_document_completeness() FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.home_document_completeness() TO authenticated;',
    ),
  )
})

test('0307: only the needed documents, entered = with a file, the view once', () => {
  const body = CODE.slice(CODE.indexOf('AS $$'), CODE.indexOf('$$;'))
  assert.equal((body.match(/FROM public\./g) || []).length, 1)
  assert.match(
    body,
    /FROM public\.equipment_document_rows r WHERE r\.needed GROUP BY r\.equipment_id/,
  )
  assert.match(
    body,
    /count\(\*\) FILTER \(WHERE r\.state <> 'missing'\) AS entered/,
  )
  assert.match(body, /count\(\*\) FILTER \(WHERE u\.entered = u\.required\)/)
  // Entry, not validity; the types' rules are never written again here.
  assert.doesNotMatch(body, /'(valid|expired|expiring)'|document_type/)
})

test('the share is 100 only when complete, 0 only when nothing is done', () => {
  const { completenessPercent } = loadLib()
  assert.equal(completenessPercent(0, 535), 0)
  assert.equal(completenessPercent(1, 535), 1)
  assert.equal(completenessPercent(534, 535), 99)
  assert.equal(completenessPercent(535, 535), 100)
  assert.equal(completenessPercent(120, 535), 22)
  assert.equal(completenessPercent(0, 0), null)
})

test('a failed or malformed read throws, never a zero', async () => {
  const answer = (result) =>
    loadLib((name) => {
      assert.equal(name, 'home_document_completeness')
      return { abortSignal: () => Promise.resolve(result) }
    })
  const row = {
    units: 4,
    complete_units: 1,
    required_documents: 20,
    entered_documents: 9,
  }
  const good = await answer({ data: [row] }).fetchDocumentCompleteness()
  assert.deepEqual(plain(good), {
    units: 4,
    completeUnits: 1,
    requiredDocuments: 20,
    enteredDocuments: 9,
  })
  for (const result of [
    { data: null, error: { code: 'PGRST202' } },
    { data: [] },
    { data: [{ ...row, units: null }] },
  ]) {
    const lib = answer(result)
    await assert.rejects(lib.fetchDocumentCompleteness(), lib.SupabaseLoadError)
  }
})

test('the section: its key, its states, a real link, in place of the daily one', () => {
  const card = read('src/components/admin-home/DocumentsCard.tsx')
  assert.match(
    card,
    /if \(!permissions\.can\(EQUIPMENT_DOCUMENTS_VIEW\)\) return null/,
  )
  assert.match(
    card,
    /state=\{failed \? 'failed' : loading && !data \? 'loading' : 'ready'\}/,
  )
  assert.match(card, /onRetry=\{retry\}/)
  assert.match(card, /<AppLink\s+href=\{EQUIPMENT_DOCUMENTS_PATH\}/)
  assert.doesNotMatch(card, /#[0-9a-fA-F]{3,8}\b|tracking-|uppercase/)

  const screen = read('src/screens/admin-home/AdminHomeScreen.tsx')
  assert.match(
    screen,
    /<DocumentsCard\s+canOpenDocuments=\{canOpenPage\('equipment\/documents'\)\}/,
  )
  assert.doesNotMatch(screen, /EntriesCard|granularity|useSearchParams/)
  assert.ok(
    !fs.existsSync(
      path.join(ROOT, 'src/components/admin-home/EntriesCard.tsx'),
    ),
  )
  // «دخول اليوم» stays in the KPI strip.
  assert.match(
    read('src/components/admin-home/KpiStrip.tsx'),
    /label: 'homeV2EntriesToday'/,
  )
})

test('the copy exists in both languages, without hamza', () => {
  const source = read('src/i18n/translations.ts')
  for (const key of [
    'homeV2Docs',
    'homeV2DocsUnits',
    'homeV2DocsUnitsCount',
    'homeV2DocsEntered',
    'homeV2DocsEnteredCount',
    'homeV2DocsNone',
  ]) {
    const values = [
      ...source.matchAll(new RegExp(`^    ${key}: '([^']*)',$`, 'gm')),
    ].map((match) => match[1])
    assert.equal(values.length, 2, key)
    assert.doesNotMatch(values[0], /[أإآ]/, key)
  }
})
