// 0278 (owner 2026-12-22: «زي مافتحنا تعديل ساعات المورد للاساسي افتح تعديل
// الاضافي / بتصير تسوي تحت حقلين اضافي العميل, اضافي المورد / ويقدر يقسم حق
// الاساسي على الاساسي والاضافي»): the supplier's additional is open, and the
// basic may be split over the basic and the additional as long as the total
// is at most the client's. The migration, the lib's arithmetic (loaded), the
// form rules and the dialog (static).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports, Map, Set, Array, Object, JSON, Math, Number, String, Date, Intl, URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLib('supplierInvoices')

const SQL = read('supabase', 'migrations', '20261223120000_0278_supplier_additional_split.sql')
const M0239 = read('supabase', 'migrations', '20261212120000_0239_supplier_invoices.sql')
const CODE = SQL.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n')
const body = (text, create) => {
  const start = text.indexOf(create)
  assert.ok(start >= 0, create)
  return text.slice(start, text.indexOf('\n$$;', start))
}
const NOW = body(SQL, 'CREATE OR REPLACE FUNCTION public.set_card_month_supplier_figures(')
const BEFORE = body(M0239, 'CREATE FUNCTION public.set_card_month_supplier_figures(')

test('the table: a reason exactly with a deduction, a split has neither', () => {
  assert.match(CODE, /ALTER COLUMN reason DROP NOT NULL/)
  assert.match(CODE, /CHECK \(reason IS NULL OR reason IN \('fine', 'other_unit'\)\)/)
  assert.match(
    CODE,
    /CHECK \(\(reason IS NOT DISTINCT FROM 'other_unit'\) = \(target_card_month_id IS NOT NULL\)\s+AND target_card_month_id IS DISTINCT FROM card_month_id\)/,
  )
  assert.match(
    CODE,
    /CHECK \(\(deducted_hours \+ deducted_days \+ deducted_additional_hours \+ deducted_additional_days > 0\)\s+= \(reason IS NOT NULL\)\)/,
  )
  // No data written, no other function.
  assert.doesNotMatch(
    CODE.slice(0, CODE.indexOf('CREATE OR REPLACE FUNCTION')),
    /^\s*(INSERT INTO|UPDATE|DELETE FROM)\b/m,
  )
  assert.equal(CODE.match(/CREATE OR REPLACE FUNCTION/g).length, 1)
  assert.match(CODE.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.ok(!SQL.includes('\r'))
})

test('the writer: basic ≤ client basic, basic + additional ≤ client total', () => {
  assert.match(NOW, /IF v_hours > v_c_hours OR v_days > v_c_days THEN\s+RAISE EXCEPTION 'supplier_figures_above_client'/)
  // «ومايكون تعديل بالزيادة»: the total never goes up, its own token.
  assert.match(NOW, /IF COALESCE\(v_hours, v_c_hours\) \+ COALESCE\(v_additional_hours, v_c_additional_hours\)\s+> v_c_hours \+ v_c_additional_hours/)
  assert.match(NOW, /OR COALESCE\(v_days, v_c_days\) \+ COALESCE\(v_additional_days, v_c_additional_days\)\s+> v_c_days \+ v_c_additional_days THEN\s+RAISE EXCEPTION 'supplier_figures_total_above_client'/)
  // The old per-column ceiling on the additional is gone.
  assert.doesNotMatch(NOW, /v_additional_hours > COALESCE\(v_month\.additional_hours, 0\)/)
  // Something differs from the client's.
  assert.match(NOW, /AND COALESCE\(v_additional_days, v_c_additional_days\) = v_c_additional_days THEN\s+RAISE EXCEPTION 'supplier_figures_not_lower'/)
  // A raised additional is taken off the basic's deduction.
  assert.match(NOW, /IF v_d_additional_hours < 0 THEN\s+v_d_hours := v_d_hours \+ v_d_additional_hours;\s+v_d_additional_hours := 0;/)
  assert.match(NOW, /IF v_d_additional_days < 0 THEN\s+v_d_days := v_d_days \+ v_d_additional_days;\s+v_d_additional_days := 0;/)
  // The reason only with a deduction.
  assert.match(NOW, /IF v_d_hours \+ v_d_days \+ v_d_additional_hours \+ v_d_additional_days > 0 THEN\s+IF v_reason IS NULL THEN\s+RAISE EXCEPTION 'supplier_figures_reason_required'/)
  assert.match(NOW, /ELSIF v_reason IS NOT NULL THEN\s+RAISE EXCEPTION 'supplier_figures_reason_without_deduction'/)
  assert.match(NOW, /AND v_old\.reason IS NOT DISTINCT FROM v_reason/)
  // The reason is no longer required before the locks.
  const beforeLocks = NOW.slice(0, NOW.indexOf('-- Lock order'))
  assert.doesNotMatch(beforeLocks, /supplier_figures_reason_required/)
})

test('the writer keeps 0239 everywhere else', () => {
  assert.match(NOW, /SECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$/)
  for (const kept of [
    'PERFORM public.assert_purchasing_manage();',
    "RAISE EXCEPTION 'card_month_owned'",
    "RAISE EXCEPTION 'card_month_no_supplier_po'",
    "RAISE EXCEPTION 'supplier_figures_invoiced'",
    "RAISE EXCEPTION 'transfer_target_mismatch'",
    "RAISE EXCEPTION 'transfer_target_price_kind'",
    "RAISE EXCEPTION 'transfer_target_invoiced'",
    "'month_supplier_figures_set'",
    "'month_supplier_figures_cleared'",
    "'month_supplier_hours_received'",
    "'month_supplier_hours_withdrawn'",
  ])
    assert.equal(NOW.split(kept).length, BEFORE.split(kept).length, kept)
  // The lock block and the upsert, word for word.
  const locks = (text) => text.slice(text.indexOf('-- Lock order'), text.indexOf('v_old_moved := '))
  assert.equal(locks(NOW), locks(BEFORE))
  const upsert = (text) => text.slice(text.indexOf('INSERT INTO public.card_month_supplier_figures'), text.indexOf('PERFORM public.record_equipment_card_event(\n    v_month.equipment_card_id,\n    \'month_supplier_figures_set\''))
  assert.equal(upsert(NOW), upsert(BEFORE))
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.set_card_month_supplier_figures\(uuid, numeric, numeric, numeric, numeric, text, uuid, text\) TO authenticated;/)
})

test('the lib mirrors the deduction: 300 + 0 -> 260 + 40 moves nothing', () => {
  assert.deepEqual(plain(lib.splitDeducted(300, 0, 260, 40)), { base: 0, additional: 0, split: 40 })
  assert.deepEqual(plain(lib.splitDeducted(300, null, 250, 40)), { base: 10, additional: 0, split: 40 })
  assert.deepEqual(plain(lib.splitDeducted(300, 20, null, 10)), { base: 0, additional: 10, split: 0 })
  assert.deepEqual(plain(lib.splitDeducted(300, 20, 280, null)), { base: 20, additional: 0, split: 0 })
  assert.deepEqual(plain(lib.figureTotals(300, null, 260, 40)), { client: 300, supplier: 300 })
  assert.deepEqual(plain(lib.figureTotals(300, 0, null, 40)), { client: 300, supplier: 340 })
})

const values = (overrides) => ({
  base: '', additional: '', reason: '', target: '', note: '',
  client_base: 300, client_additional: null, has_additional: true, days: false,
  target_blocked: null, ...overrides,
})

test('the save sends no reason for a split, one for a deduction', () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const split = lib.supplierFiguresCall(id, values({ base: '260', additional: '40', reason: 'fine' }))
  assert.equal(split.p_hours, 260)
  assert.equal(split.p_additional_hours, 40)
  assert.equal(split.p_reason, null)
  assert.equal(split.p_target_month_id, null)
  const lower = lib.supplierFiguresCall(id, values({ base: '250', additional: '40', reason: 'fine' }))
  assert.equal(lower.p_reason, 'fine')
  assert.deepEqual(plain(lib.movedParts(values({ base: '250', additional: '40' }))), { base: 10, additional: 0 })
})

const row = (overrides) => ({
  card_month_id: 'm1', equipment_code: 'U118', supplier_rate_unit: 'month',
  hours: 300, days: null, additional_hours: null, additional_days: null,
  supplier_hours: 260, supplier_days: null, supplier_additional_hours: 40, supplier_additional_days: null,
  supplier_received_hours: null, supplier_received_days: null,
  supplier_received_additional_hours: null, supplier_received_additional_days: null,
  supplier_received_from: null, supplier_figures_set: true, supplier_figures_differ: true,
  supplier_figures_reason: null, supplier_transfer_target_code: null, supplier_figures_note: null,
  ...overrides,
})

test('a split row: the dialog prefills it and the mark says what moved', () => {
  // Its own row is told by supplier_figures_set (a split has no reason).
  assert.deepEqual(plain(lib.typedFigures(row())), { base: '260', additional: '40' })
  assert.deepEqual(plain(lib.currentlyMovedParts(row())), { base: 0, additional: 0 })
  const ar = (key) =>
    ({
      supplierFigMarkSplit: 'نقل {quantity} من الاساسي الى الاضافي',
      supplierFigMarkFine: 'تعويض مخالفة: خصم {quantity}',
    })[key] ?? key
  assert.deepEqual(plain(lib.markLines(row(), ar, 'ar')), ['نقل 40 ساعة من الاساسي الى الاضافي'])
  // Split and deduction: 250 + 40 out of 300, a fine of 10.
  assert.deepEqual(
    plain(lib.markLines(row({ supplier_hours: 250, supplier_figures_reason: 'fine' }), ar, 'ar')),
    ['نقل 40 ساعة من الاساسي الى الاضافي', 'تعويض مخالفة: خصم 10 ساعات'],
  )
  assert.equal(lib.SUPPLIER_FIGURES_ERROR_MESSAGES.supplier_figures_reason_without_deduction, 'supplierFigErrReasonNoDeduction')
  assert.equal(lib.supplierFiguresErrorMessage({ message: 'supplier_figures_total_above_client' }), 'supplierFigErrTotalAbove')
  assert.equal(lib.supplierFiguresErrorMessage({ message: 'supplier_figures_above_client' }), 'supplierFigErrAboveClient')
  const rule = lib.SUPPLIER_FIGURES_FIELD_RULES.find((r) => 'supplier_figures_total_above_client'.includes(r.match))
  assert.equal(rule.field, 'additional')
})

test('the form rules: the additional above the client\u2019s only out of the basic', () => {
  const schema = read('src', 'lib', 'formValidation.ts')
  const block = schema.slice(schema.indexOf('export const supplierFiguresFormSchema'), schema.indexOf('export const supplierMonthPriceFormSchema'))
  assert.match(block, /supplierFigureIssue\(form\.additional, undefined, max\)/)
  assert.match(block, /if \(totals\.supplier > totals\.client\) \{\s+issue\('additional', 'supplierFigErrTotalAbove'\)/)
  assert.match(block, /issue\('base', 'supplierFigErrNotLower'\)/)
  assert.match(block, /if \(moved\.base \+ moved\.additional <= 0\) return/)
})

test('the dialog: the additional always open, the live total, the reason only with a deduction', () => {
  const dialog = read('src', 'components', 'supplierInvoices', 'SupplierFiguresDialog.tsx')
  assert.match(dialog, /has_additional: true,/)
  assert.match(dialog, /data-figures-total=""/)
  assert.match(dialog, /t\('supplierFigTotalLine'\)/)
  // The save stays closed while the total is above, with the reason shown.
  assert.match(dialog, /loading=\{saving\}\s+disabled=\{totalAbove\}/)
  assert.match(dialog, /\{totalAbove && !errors\.additional && \(\s+<span className="block">\{t\('supplierFigErrTotalAbove'\)\}<\/span>/)
  assert.match(dialog, /\{deducting && \(\s+<div data-field="reason">/)
  assert.match(dialog, /\{deducting && values\.reason === 'other_unit' && \(\s+<div data-field="target">/)
  // The order: the basic pair, then the additional pair.
  assert.ok(dialog.indexOf('data-field="base"') < dialog.indexOf("t('supplierFigClientAdditional')"))
  assert.ok(dialog.indexOf("t('supplierFigClientAdditional')") < dialog.indexOf('data-field="additional"'))
  // No hint lines on the figures, no «اختياري».
  assert.doesNotMatch(dialog, /supplierFigClientHint|supplierFigSupplierHint|supplierFigNoteHint|t\('optional'\)/)
  const tr = read('src', 'i18n', 'translations.ts')
  for (const key of ['supplierFigTotalLine', 'supplierFigTotalDeducted', 'supplierFigTotalSplit', 'supplierFigNoAdditionalAmount', 'supplierFigErrTotalAbove', 'supplierFigErrReasonNoDeduction', 'supplierFigMarkSplit'])
    assert.equal(tr.split(`    ${key}: `).length, 3, key)
  const arabic = [...tr.matchAll(/^ {4}supplierFig(?:Total\w*|NoAdditionalAmount|ErrTotalAbove|ErrReasonNoDeduction|MarkSplit|ErrAboveClient|ErrNotLower): '([^']*)'/gm)]
    .map((m) => m[1])
    .filter((text) => /[\u0600-\u06ff]/.test(text))
  assert.equal(arabic.length, 9)
  for (const text of arabic) assert.doesNotMatch(text, /[أإآ]|يرجى|بنجاح/)
})
