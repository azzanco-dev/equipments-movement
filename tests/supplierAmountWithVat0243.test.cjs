const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0243 (owner 2026-12-14, «مبلغ الفاتورة حسب المورد خليه الاجمالي
// مع الضريبة»): the supplier's amount of a supplier invoice is the invoice
// total WITH VAT, so supplier_invoice_list.amount_difference is taken from
// total instead of subtotal; the view is otherwise 0239's, and the comments
// that said "before VAT" are corrected. No data is converted. Static checks on
// the migration text, no database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261213110000_0243_supplier_amount_with_vat.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const M0239 = fs.readFileSync(path.join(DIR, '20261212120000_0239_supplier_invoices.sql'), 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')

function between(text, head, end) {
  const from = text.indexOf(head)
  assert.ok(from >= 0, head)
  const to = text.indexOf(end, from)
  assert.ok(to > from, end)
  return text.slice(from, to + end.length)
}
const viewOf = (text, head) =>
  between(text, head, ';')
    .replace(/--[^\n]*/g, '')
    .replace(/^CREATE (OR REPLACE )?VIEW/, 'VIEW')
    .replace(/\s+/g, ' ')

test('0243 is one migration between 0242 and the month price, LF only, forward only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0243_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0242_/.test(f)))
  assert.ok(FILE < '20261213120000')
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // No data is touched and nothing new is created.
  assert.doesNotMatch(CODE, /\b(UPDATE|DELETE FROM|INSERT INTO|ALTER TABLE|DROP|CREATE TABLE)\b/)
  assert.doesNotMatch(CODE, /\bCREATE (VIEW|FUNCTION)\b/)
})

test('the list view: the difference from total, the rest exactly 0239\'s', () => {
  const view = between(SQL, 'CREATE OR REPLACE VIEW public.supplier_invoice_list', ';')
  assert.match(view, /WITH \(security_invoker = true\)/)
  assert.match(
    view,
    /CASE WHEN i\.supplier_amount IS NULL THEN NULL ELSE i\.supplier_amount - i\.total END AS amount_difference,/,
  )
  assert.doesNotMatch(view, /i\.supplier_amount - i\.subtotal/)
  const before = viewOf(M0239, 'CREATE VIEW public.supplier_invoice_list')
  const after = viewOf(SQL, 'CREATE OR REPLACE VIEW public.supplier_invoice_list')
  assert.equal(after, before.replace('i.supplier_amount - i.subtotal', 'i.supplier_amount - i.total'))
  assert.match(SQL, /REVOKE ALL ON public\.supplier_invoice_list FROM PUBLIC, anon;\s+GRANT SELECT ON public\.supplier_invoice_list TO authenticated;/)
})

test('the amount helper: 0239\'s body, the hint says with VAT, still closed to clients', () => {
  const head = 'FUNCTION public.supplier_invoice_clean_amount(p_amount numeric)'
  const before = between(M0239, `CREATE ${head}`, '$$;').replace(/^CREATE /, '')
  const after = between(SQL, `CREATE OR REPLACE ${head}`, '$$;').replace(/^CREATE OR REPLACE /, '')
  assert.equal(
    after,
    before.replace("is 0 or more, before VAT.'", "is 0 or more, the invoice total with VAT.'"),
  )
  assert.match(after, /SET search_path = public, pg_temp/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.supplier_invoice_clean_amount\(numeric\) FROM PUBLIC, anon, authenticated;/)
})

test('the comments say total with VAT', () => {
  const column = between(SQL, 'COMMENT ON COLUMN public.supplier_invoices.supplier_amount IS', "';")
  assert.match(column, /TOTAL WITH VAT/)
  assert.match(column, /Only compared with total/)
  for (const head of [
    'COMMENT ON TABLE public.supplier_invoices IS',
    'COMMENT ON VIEW public.supplier_invoice_list IS',
    'COMMENT ON FUNCTION public.create_supplier_invoice(uuid, text, text, date, numeric, uuid[]) IS',
    'COMMENT ON FUNCTION public.supplier_invoice_clean_amount(numeric) IS',
  ]) {
    const comment = between(SQL, head, "';")
    assert.match(comment, /total with VAT/, head)
    assert.doesNotMatch(comment, /before VAT/i, head)
  }
})
