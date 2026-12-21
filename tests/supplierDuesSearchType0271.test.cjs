// 0271 (owner 2026-12-21, «اضف نوع المعدة لبحث فواتير الموردين»): the search
// box of «فواتير الموردين» also finds a unit by its equipment type, on every
// reader that takes the search, so the chips and tab counts agree with the
// list. Static checks over the migration text.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const migration = (name) => read('supabase', 'migrations', name)

const SQL = migration('20261221180000_0271_supplier_dues_search_type.sql')
const M0245 = migration('20261214100000_0245_supplier_dues_readers.sql')
const M0256 = migration('20261217130000_0256_supplier_cash_entries.sql')

/** The text from a CREATE line to its GRANT, comment lines kept. */
function block(text, create, grant) {
  const start = text.indexOf(create)
  assert.ok(start >= 0, create)
  const end = text.indexOf(grant, start)
  assert.ok(end > start, grant)
  return text.slice(start, text.indexOf('\n', end))
}
const UNITS_GRANT =
  'GRANT EXECUTE ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;'
const SUMMARY_GRANT =
  'GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;'

/** Drops the lines 0271 adds and the comment statement, so what is left
 *  must equal the source body. */
function withoutChange(body) {
  return body
    .replace(/^CREATE OR REPLACE FUNCTION/, 'CREATE FUNCTION')
    .replace(/\nCOMMENT ON FUNCTION[\s\S]*?';\n/, '\n')
    .split('\n')
    .filter((line) => !/0271|normalize_search_text\([uv]\.equipment_type\)/.test(line))
    .join('\n')
}

test('supplier_dues_units: 0245 verbatim (as 0247 left it) plus the type', () => {
  const now = block(SQL, 'CREATE OR REPLACE FUNCTION public.supplier_dues_units(', UNITS_GRANT)
  const before = block(M0245, 'CREATE FUNCTION public.supplier_dues_units(', UNITS_GRANT)
  // 0247 reset the search_path: the clause is not written again.
  assert.doesNotMatch(now, /SET search_path/)
  assert.equal(
    withoutChange(now),
    withoutChange(before.replace('SET search_path = public, pg_temp\n', '')),
  )
  assert.match(
    now,
    /OR public\.normalize_search_text\(v\.equipment_code\) LIKE '%' \|\| q\.term \|\| '%'\n {6}-- 0271[^\n]*\n {6}OR public\.normalize_search_text\(v\.equipment_type\) LIKE '%' \|\| q\.term \|\| '%'\n/,
  )
  assert.match(now, /SECURITY INVOKER\nAS \$\$/)
  assert.match(now, /the unit''s type \(0271\)/)
})

test('supplier_dues_summary: 0256 verbatim plus the same match', () => {
  const now = block(SQL, 'CREATE OR REPLACE FUNCTION public.supplier_dues_summary(', SUMMARY_GRANT)
  const before = block(M0256, 'CREATE FUNCTION public.supplier_dues_summary(', SUMMARY_GRANT)
  assert.equal(withoutChange(now), withoutChange(before))
  assert.doesNotMatch(now, /SET search_path/)
  assert.match(
    now,
    /OR public\.normalize_search_text\(u\.equipment_code\) LIKE '%' \|\| q\.term \|\| '%'\n {8}-- 0271[^\n]*\n {8}OR public\.normalize_search_text\(u\.equipment_type\) LIKE '%' \|\| q\.term \|\| '%'\n/,
  )
  // The list and the counts search the same fields.
  const fields = (text, alias) =>
    [...text.matchAll(new RegExp(`normalize_search_text\\(${alias}\\.(\\w+)\\) LIKE`, 'g'))].map((m) => m[1])
  assert.deepEqual(
    fields(now, 'u'),
    fields(block(SQL, 'CREATE OR REPLACE FUNCTION public.supplier_dues_units(', UNITS_GRANT), 'v'),
  )
})

test('0271 writes no data, no other function and no index', () => {
  const code = SQL.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n')
  assert.equal(code.match(/CREATE OR REPLACE FUNCTION/g).length, 2)
  assert.doesNotMatch(code, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE INDEX|CREATE VIEW|SECURITY DEFINER)\b/)
  assert.match(code.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL, /«اضف نوع المعدة لبحث فواتير الموردين»/)
})

test('the search box names the type', () => {
  const config = read('src', 'lib', 'listConfigs.ts')
  assert.ok(config.includes("ar: 'ابحث برقم المعدة او نوعها او اللوحة او ترقيم الشركة',"))
  assert.ok(config.includes("en: 'Search by unit, type, plate or company number',"))
})
