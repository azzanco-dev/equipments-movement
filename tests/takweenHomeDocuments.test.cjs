// The takween branch's «نسبة اكتمال مستندات المعدات» (owner 2026-12-30, «اضف
// لهم برضه قسم المستندات المكتملة»): main's section and its reader, here
// BESIDE the daily flow, the reader from a hand-applied script.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const SQL = read('supabase', 'takween', 't0004_home_document_completeness.sql')
const CODE = SQL.replace(/^\s*--.*$/gm, '')

test('t0004: one reader, safe to run again, outside the migrations', () => {
  assert.ok(
    !fs
      .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
      .some((name) => name.includes('home_document_completeness')),
    'the migration itself arrives with an update from main',
  )
  assert.match(SQL, /TAKWEEN'S DATABASE ONLY/)
  assert.match(SQL, /do NOT run it/)
  assert.equal((CODE.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 1)
  assert.doesNotMatch(CODE, /CREATE (TABLE|TRIGGER|POLICY|INDEX)|ALTER |DROP |INSERT |UPDATE |DELETE /)
  assert.match(CODE, /SECURITY INVOKER/)
  assert.doesNotMatch(CODE, /SECURITY DEFINER/)
  assert.match(CODE, /FROM public\.equipment_document_rows r\s+WHERE r\.needed/)
  assert.match(CODE, /count\(\*\) FILTER \(WHERE r\.state <> 'missing'\) AS entered/)
  assert.match(
    CODE,
    /REVOKE ALL ON FUNCTION public\.home_document_completeness\(\) FROM PUBLIC, anon;/,
  )
  assert.match(
    CODE,
    /GRANT EXECUTE ON FUNCTION public\.home_document_completeness\(\) TO authenticated;/,
  )
})

test('the home shows the documents beside the daily flow', () => {
  const screen = read('src', 'screens', 'admin-home', 'AdminHomeScreen.tsx')
  assert.match(
    screen,
    /<AvailabilityCard onOpen=\{openAvailability\} \/>[\s\S]*?<DocumentsCard\s+canOpenDocuments=\{canOpenPage\('equipment\/documents'\)\}\s*\/>\s*<AfaqyCard/,
  )
  // Here the daily flow stays; on main the documents took its place.
  assert.match(screen, /<EntriesCard\s/)
  const card = read('src', 'components', 'admin-home', 'DocumentsCard.tsx')
  assert.match(card, /if \(!permissions\.can\(EQUIPMENT_DOCUMENTS_VIEW\)\) return null/)
  assert.match(card, /skeleton=\{<CompletenessSkeleton \/>\}/)
  const data = read('src', 'lib', 'adminHomeDocuments.ts')
  assert.match(data, /\.rpc\('home_document_completeness'\)/)
  const texts = read('src', 'i18n', 'translations.ts')
  for (const key of [
    'homeV2Docs',
    'homeV2DocsUnits',
    'homeV2DocsUnitsCount',
    'homeV2DocsEntered',
    'homeV2DocsEnteredCount',
    'homeV2DocsNone',
  ])
    assert.equal((texts.match(new RegExp(`^    ${key}: `, 'gm')) ?? []).length, 2, key)
})
