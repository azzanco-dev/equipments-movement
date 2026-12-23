const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0286 and its screen: «اضافة فاتورة سابقة» takes ONE amount with
// its VAT inside (owner 2026-12-23, «خليه حقل واحد مبلغ الفاتورة شامل
// الضريبة»). Source checks: the writer keeps 0276's breakdown call working
// for the live screen, stores a total alone with no invented split, keeps a
// stored breakdown while the total stays, and the screen sends the total.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const FILE = '20261223200000_0286_receivable_invoice_total.sql'
const SQL = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8').replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')
const SAVE = FLAT.slice(
  FLAT.indexOf('CREATE FUNCTION public.save_receivable_invoice('),
  FLAT.indexOf('COMMENT ON FUNCTION public.save_receivable_invoice('),
)
const SIGNATURE = 'uuid, uuid, uuid, text, date, date, numeric, numeric, text, numeric'

test('0286 sorts after 0284, quotes the owner, LF only, ends with the reload', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf('20261223180000_0284_receivable_payment_edit.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.ok(SQL.includes('خليه حقل واحد مبلغ الفاتورة شامل'))
  assert.match(SQL.trimEnd(), /END;\n\$\$;[\s\S]*\nNOTIFY pgrst, 'reload schema';$/)
  assert.ok(!/CREATE OR REPLACE FUNCTION/.test(CODE))
  // Only the writer: no table, view or other function touched.
  assert.ok(!/ALTER TABLE|CREATE TABLE|CREATE VIEW|DROP VIEW/.test(CODE))
  assert.equal((CODE.match(/CREATE FUNCTION/g) || []).length, 1)
})

test('0286: one writer in place of 0276\'s, every old call still resolving', () => {
  // The old nine-argument function goes, so PostgREST has one candidate.
  assert.ok(
    FLAT.includes(
      'DROP FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text);',
    ),
  )
  // The live screen's names keep their places; the new one trails.
  assert.match(
    SAVE,
    /p_work_month date, p_amount_before_vat numeric DEFAULT NULL, p_vat_amount numeric DEFAULT NULL, p_note text DEFAULT NULL, p_total numeric DEFAULT NULL \) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/,
  )
  assert.ok(SAVE.includes('PERFORM public.assert_receivables_manage();'))
  assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.save_receivable_invoice(${SIGNATURE}) FROM PUBLIC, anon;`))
  assert.ok(FLAT.includes(`GRANT EXECUTE ON FUNCTION public.save_receivable_invoice(${SIGNATURE}) TO authenticated;`))
  assert.ok(FLAT.includes(`COMMENT ON FUNCTION public.save_receivable_invoice(${SIGNATURE})`))
})

test('0286: a total alone has no breakdown; both forms at once are refused', () => {
  const totalForm = SAVE.slice(SAVE.indexOf('IF p_total IS NOT NULL THEN'), SAVE.indexOf('ELSE'))
  assert.match(
    totalForm,
    /IF p_amount_before_vat IS NOT NULL OR p_vat_amount IS NOT NULL OR round\(p_total, 2\) <= 0 OR p_total > 999999999999 THEN RAISE EXCEPTION 'invalid_amount'/,
  )
  assert.ok(totalForm.includes('v_total := round(p_total, 2);'))
  // Nothing derived: no rate, no division.
  assert.ok(!/0\.15|1\.15|\/ 1\.|\* 0\./.test(SAVE))
  // 0276's breakdown form unchanged.
  assert.ok(SAVE.includes("IF v_vat < 0 OR v_vat > v_before THEN RAISE EXCEPTION 'invalid_vat'"))
  assert.ok(SAVE.includes('v_total := v_before + v_vat;'))
  // The rows take v_total and the two NULL-able columns.
  assert.ok(SAVE.includes("v_month, v_month, v_before, v_vat, v_total,"))
  assert.ok(SAVE.includes('amount_before_vat = v_before, vat_amount = v_vat, total = v_total,'))
  assert.ok(SAVE.includes("jsonb_build_object('number', v_number, 'total', v_total, 'issue_date', p_issue_date)"))
})

test('0286: an edit keeping the total keeps a stored breakdown, a new total clears it', () => {
  const lock = SAVE.indexOf('FOR UPDATE;')
  const keep = SAVE.indexOf(
    'IF p_total IS NOT NULL AND v_old.amount_before_vat IS NOT NULL AND v_old.total = v_total THEN v_before := v_old.amount_before_vat; v_vat := v_old.vat_amount; END IF;',
  )
  assert.ok(lock > 0 && keep > lock, 'after the row lock')
  // 0276's tokens all still raised.
  for (const token of [
    'invalid_company',
    'invalid_project',
    'invalid_issue_date',
    'invalid_amount',
    'invalid_vat',
    'receivable_invoice_not_found',
    'receivable_invoice_number_taken',
  ])
    assert.ok(SAVE.includes(`'${token}'`), token)
})

test('the screen: one amount with its VAT, sent as p_total; the card without a breakdown', () => {
  const data = read('src', 'lib', 'receivablesData.ts')
  const call = data.slice(data.indexOf("rpc('save_receivable_invoice'"))
  const params = call.slice(0, call.indexOf('})'))
  for (const name of ['p_id', 'p_company_id', 'p_project_id', 'p_invoice_number', 'p_issue_date', 'p_work_month', 'p_note', 'p_total']) {
    assert.ok(params.includes(`${name}:`), name)
    assert.ok(SAVE.includes(name), `signature ${name}`)
  }
  assert.ok(!params.includes('p_amount_before_vat') && !params.includes('p_vat_amount'))

  const dialog = read('src', 'components', 'receivables', 'ReceivableInvoiceDialog.tsx')
  assert.match(dialog, /<Field label=\{t\('rcvInvoiceAmountWithVat'\)\} required \{\.\.\.control\('total'\)\}>/)
  assert.doesNotMatch(dialog, /amount_before_vat|vat_amount|rcvBeforeVat|rcvVatAmount|rcvTotalWithVat|receivableVatOf/)
  assert.match(dialog, /total: amountText\(amountOf\(invoice\.total\)\)/)
  assert.match(dialog, /invalid_amount: 'total'/)
  assert.match(dialog, /'issue_date',\n\s+'total',\n\s+'note',/)
  // No hint under the field («شيل الاوصاف اللي تحت الحقول»): the label says it.
  assert.doesNotMatch(dialog, /\bhint=/)

  const schema = read('src', 'lib', 'formValidation.ts')
  const block = schema.slice(schema.indexOf('export const receivableInvoiceSchema'))
  assert.match(block.slice(0, block.indexOf('\n})\n')), /total: receivableAmount\('rcvErrAmountRequired'\)/)
  assert.doesNotMatch(block.slice(0, block.indexOf('\n})\n')), /vat/i)

  const lib = read('src', 'lib', 'receivables.ts')
  assert.doesNotMatch(lib, /RECEIVABLE_VAT_RATE|receivableVatOf/)

  // The account card shows «قبل الضريبة / الضريبة» only when stored.
  const account = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  assert.match(account, /\{item\.amount_before_vat !== null && \(/)
  // The statement reads the total only.
  const sheet = read('src', 'components', 'receivables', 'ReceivableStatementSheet.tsx')
  assert.doesNotMatch(sheet, /amount_before_vat|vat_amount/)

  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /rcvInvoiceAmountWithVat: 'مبلغ الفاتورة شامل الضريبة'/)
  assert.match(translations, /rcvInvoiceAmountWithVat: 'Invoice amount incl\. VAT'/)
  assert.doesNotMatch(translations, /rcvVatAmount|rcvTotalWithVat/)
})
