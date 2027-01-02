// The existing sales invoices get a default typed total, the accounting
// system's figure (migration 0295, owner 2026-12-24: «الفواتير الحالية اضف
// لها مبلغ فاتورة افتراضي يكون مبني على حسبة النظام المحاسبي حقنا»). A data
// migration: it refuses to run without 0294, stores the typed total through
// 0294's path, skips invoices with a payment or a credit note, keeps
// updated_at and checks itself.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261224160000_0295_sales_invoice_default_typed_total.sql'
const M0294 = '20261224150000_0294_sales_invoice_typed_total.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ')

test('0295 sorts right after 0294, LF only', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(FILE > M0294)
  assert.equal(files[files.indexOf(FILE) - 1], M0294)
  // Only 0296 («اضافة بدل») and 0297 («مصادقة حساب») sort after it.
  assert.deepEqual(files.slice(files.indexOf(FILE) + 1), [
    '20261226100000_0296_card_month_allowances.sql',
    '20261226110000_0297_receivable_account_confirmations.sql',
    // 0299: the client's status in receivable_client_list (the «الحالة» filter).
    '20261226130000_0299_receivable_client_status.sql',
    // 0301: a ninth named photo slot on a unit («صورة الهيكل (الشاصي)»).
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
  assert.ok(!RAW.includes('\r'))
})

test('it refuses to run before 0294', () => {
  const guard = CODE.slice(0, CODE.indexOf('CREATE TEMP TABLE'))
  assert.match(guard, /column_name = 'typed_total'/)
  assert.match(guard, /RAISE EXCEPTION '0295: apply 0294 first/)
  assert.match(guard, /sales_invoice_clean_total\(numeric\)/)
  assert.match(guard, /update_sales_invoice\(uuid, text, date, numeric, boolean\)/)
  assert.match(guard, /'typed_total' IN pg_get_functiondef\('public\.sales_invoice_refresh_totals\(uuid\)'/)
  assert.match(guard, /'v_lines_sum' IN pg_get_functiondef\('public\.receivable_sync_sales_invoice\(uuid\)'/)
})

test('a data migration only: no table, view, function, policy or grant changes', () => {
  assert.doesNotMatch(CODE, /CREATE (OR REPLACE )?(FUNCTION|VIEW|POLICY|TRIGGER|INDEX)/)
  assert.doesNotMatch(CODE, /\bDROP (FUNCTION|VIEW|POLICY|TRIGGER|INDEX|COLUMN)\b/)
  assert.doesNotMatch(CODE, /\bGRANT\b|\bREVOKE\b|ADD COLUMN|ALTER COLUMN/)
  // The lines, the months and the hours are never written.
  assert.doesNotMatch(CODE, /(UPDATE|INSERT INTO|DELETE FROM) public\.(sales_invoice_lines|equipment_card_months|receivable_items|receivable_payments)/)
  assert.doesNotMatch(CODE, /card_month_due/)
  // The one write: typed_total, then 0294's refresh.
  const writes = CODE.match(/UPDATE public\.\w+/g)
  assert.deepEqual(writes, ['UPDATE public.sales_invoices'])
  assert.match(flat(CODE), /SET typed_total = public\.sales_invoice_clean_total\(v_plan\.accounting_total\) WHERE i\.id = v_plan\.id; PERFORM public\.sales_invoice_refresh_totals\(v_plan\.id\);/)
  assert.match(CODE, /WHERE x\.skipped IS NULL/)
})

test('the accounting formula: the hourly rate rounded first, VAT once on the subtotal', () => {
  const plan = flat(CODE.slice(CODE.indexOf('CREATE TEMP TABLE m0295_plan')))
  assert.ok(plan.includes(
    "WHEN l.rate_unit = 'month' AND l.standard_hours > 0 AND l.hours IS NOT NULL THEN round(round(l.price / l.standard_hours, 2) * l.hours, 2) ELSE l.amount_basic",
  ))
  assert.ok(plan.includes(
    "WHEN l.rate_unit = 'month' AND l.standard_hours > 0 AND l.additional_mode = 'pct' AND l.additional_hours IS NOT NULL AND l.additional_pct IS NOT NULL THEN round(round(round(l.price / l.standard_hours, 2) * l.additional_hours, 2) * l.additional_pct / 100, 2) ELSE l.amount_additional",
  ))
  assert.ok(plan.includes(
    '(COALESCE(a.subtotal, 0) + round(COALESCE(a.subtotal, 0) * i.vat_rate / 100, 2))::numeric(14, 2) AS accounting_total',
  ))
})

test('the formula in numbers: the rate rounded before the hours, VAT on the subtotal', () => {
  // The JS mirror of the SQL, in halalas (round half away from zero).
  const r2 = (x) => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100
  const basic = (price, std, hours) => r2(r2(price / std) * hours)
  const pct = (price, std, extra, p) => r2(r2(r2(price / std) * extra) * p / 100)
  const total = (subtotal) => r2(subtotal + r2(subtotal * 15 / 100))
  // The rate is rounded before the hours: 30000 / 260 = 115.384… → 115.38.
  assert.equal(basic(30000, 260, 312), 35998.56)
  assert.equal(r2(30000 * 312 / 260), 36000)
  assert.equal(pct(30000, 260, 10, 100), 1153.8)
  assert.equal(total(765144.04), 879915.65)
})

test('skips invoices with a posted payment or credit note, and typed ones', () => {
  const plan = flat(CODE)
  assert.ok(plan.includes("JOIN public.receivable_payments p ON p.id = a.payment_id WHERE a.item_id = r.id AND p.status = 'posted'"))
  assert.ok(plan.includes("SELECT 1 FROM public.receivable_credit_notes n WHERE n.item_id = r.id AND n.status = 'posted'"))
  assert.ok(plan.includes("WHEN i.typed_total IS NOT NULL THEN 'already_typed'"))
  assert.ok(plan.includes("WHEN p.invoice_id IS NOT NULL THEN 'paid_or_credited'"))
  assert.ok(plan.includes("WHEN COALESCE(a.subtotal, 0) <= 0 THEN 'no_amount'"))
  // The header names the four read that day.
  for (const number of ['15188', '15191', '15192', '15193']) assert.ok(RAW.includes(number), number)
})

test('updated_at is kept: the two triggers are off around the update only', () => {
  const at = (text) => CODE.indexOf(text)
  const offInv = at('ALTER TABLE public.sales_invoices DISABLE TRIGGER sales_invoices_updated_at;')
  const offItems = at('ALTER TABLE public.receivable_items DISABLE TRIGGER receivable_items_updated_at;')
  const write = at('SET typed_total =')
  const onItems = at('ALTER TABLE public.receivable_items ENABLE TRIGGER receivable_items_updated_at;')
  const onInv = at('ALTER TABLE public.sales_invoices ENABLE TRIGGER sales_invoices_updated_at;')
  assert.ok(offInv > 0 && offItems > 0 && onItems > 0 && onInv > 0)
  assert.ok(offInv < write && offItems < write && write < onItems && write < onInv)
  // Only those two: the receivables sync and its guard stay on.
  assert.equal((CODE.match(/DISABLE TRIGGER/g) || []).length, 2)
  assert.doesNotMatch(CODE, /DISABLE TRIGGER (ALL|sales_invoices_receivables|receivable_items_guard)/)
  assert.ok(RAW.includes('DISABLED around the update'))
})

test('the self-checks raise on a miss', () => {
  const checks = flat(CODE.slice(CODE.indexOf('v_net_updated numeric;')))
  assert.ok(checks.includes("VALUES ('15245', 879915.65::numeric), ('15235', 1320718.36::numeric)"))
  for (const message of [
    "'0295: 15245 must be 879915.65 and 15235 1320718.36",
    "'0295: % updated invoice(s) do not add up'",
    "'0295: % receivable item(s) of the updated invoices are wrong'",
    "'0295: % skipped invoice(s) changed'",
    "'0295: % receivable item(s) of a skipped invoice changed'",
    "'0295: an invoice''s updated_at moved",
    "'0295: a receivable item''s updated_at moved",
    "'0295: a sales invoice line changed'",
    "'0295: % invoice(s) would move by more than the rounding allows'",
    "'0295: the counts do not add up'",
  ]) {
    assert.ok(checks.includes(`RAISE EXCEPTION ${message}`), message)
  }
  // Every updated invoice: its items add up to the new total.
  assert.ok(checks.includes(
    "i.total <> ( SELECT COALESCE(sum(r.total), 0) FROM public.receivable_items r WHERE r.kind = 'sales' AND r.sales_invoice_id = i.id )",
  ))
  // The counts are reported, not hard-coded.
  assert.match(checks, /RAISE NOTICE '0295: % invoices; % updated/)
  assert.doesNotMatch(checks, /<> 54|<> 50|= 54|= 50/)
  // The snapshots are dropped at the end.
  assert.match(CODE.trimEnd(), /DROP TABLE m0295_invoices_before;$/)
})
