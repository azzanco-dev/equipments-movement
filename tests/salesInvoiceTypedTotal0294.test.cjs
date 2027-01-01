// «مبلغ الفاتورة شامل الضريبة» typed on a sales invoice (migration 0294,
// owner 2026-12-24: «خلاص خليه يحسب نفس ماهو, بس اضف في فواتير المبيعات انه
// يدخل مبلغ الفاتورة يدويا»). The calculation stays as it is; the typed
// total, when set, IS the invoice's total (its split, the receivable items),
// the calculated total stays beside it with the difference, and the screens
// hide the field until the migration is applied.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261224150000_0294_sales_invoice_typed_total.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const SQL = RAW
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const M0236 = read('supabase', 'migrations', '20261209140000_0236_sales_invoices.sql')
const M0276 = read('supabase', 'migrations', '20261223100000_0276_receivables.sql')

/** The body of a function of a migration text, from its CREATE to `$$;`. */
function fnOf(text, name) {
  const at = text.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(at >= 0, name)
  const rest = text.slice(at)
  return rest.slice(0, rest.indexOf('\n$$;') + 4)
}

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      Map,
      Set,
      Array,
      Object,
      JSON,
      Math,
      Number,
      Date,
      Intl,
      URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}
const lib = loadLib('salesInvoices')
const plain = (value) => JSON.parse(JSON.stringify(value))

test('0294 sorts after 0293, LF only, forward only, ends with NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(FILE > '20261224140000_0293_receivable_company_statement.sql')
  // Only 0295, its data backfill, 0296 («اضافة بدل», which keeps
  // refresh_totals as it is) and 0297 («مصادقة حساب», no invoice code) sort
  // after it.
  assert.deepEqual(files.slice(files.indexOf(FILE) + 1), [
    '20261224160000_0295_sales_invoice_default_typed_total.sql',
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
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // No data statement: no row changes, no updated_at moves (no backfill).
  const outside = CODE.replace(/AS \$\$[\s\S]*?\n\$\$;/g, '')
  assert.ok(!/^\s*(UPDATE|INSERT|DELETE)\b/m.test(outside))
  assert.ok(!/\bDO \$\$/.test(CODE))
  // The calculation is not touched.
  for (const name of ['card_month_due', 'card_month_additional_due', 'sales_invoice_attach_months'])
    assert.ok(!new RegExp(`FUNCTION public\\.${name}\\(`).test(CODE), name)
  assert.ok(!/VIEW public\.sales_card_months/.test(CODE))
  assert.ok(!/sales_invoice_lines\s+SET/.test(CODE))
})

test('the column: nullable, above zero, documented', () => {
  assert.match(
    CODE,
    /ALTER TABLE public\.sales_invoices\n  ADD COLUMN typed_total numeric\(14, 2\)\n    CONSTRAINT sales_invoices_typed_total_check CHECK \(typed_total IS NULL OR typed_total > 0\);/,
  )
  assert.match(CODE, /COMMENT ON COLUMN public\.sales_invoices\.typed_total IS/)
  // The table's own updated_at trigger (0236) follows the change.
  assert.match(M0236, /CREATE TRIGGER sales_invoices_updated_at\n  BEFORE UPDATE ON public\.sales_invoices/)
})

test('refresh_totals: 0236 without a typed total; with one, the typed split', () => {
  const body = fnOf(CODE, 'sales_invoice_refresh_totals')
  assert.match(body, /WHEN i\.typed_total IS NULL THEN v_subtotal\n        ELSE round\(i\.typed_total \* 100 \/ \(100 \+ i\.vat_rate\), 2\)/)
  assert.match(body, /WHEN i\.typed_total IS NULL THEN round\(v_subtotal \* i\.vat_rate \/ 100, 2\)\n        ELSE i\.typed_total - round\(i\.typed_total \* 100 \/ \(100 \+ i\.vat_rate\), 2\)/)
  assert.match(body, /WHEN i\.typed_total IS NULL THEN v_subtotal \+ round\(v_subtotal \* i\.vat_rate \/ 100, 2\)\n        ELSE i\.typed_total/)
  assert.match(body, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.sales_invoice_refresh_totals\(uuid\) FROM PUBLIC, anon, authenticated;/)
})

test('the receivable sync: 0276 to the halala without a typed total, proportional with one', () => {
  const body = fnOf(SQL, 'receivable_sync_sales_invoice')
  // The share before VAT is the lines' sum when the subtotal is theirs.
  assert.equal(
    body.split('WHEN v_inv.subtotal = v_lines_sum OR v_lines_sum <= 0 THEN sum(l.amount)').length - 1,
    2,
  )
  assert.equal(body.split('round(sum(l.amount) * v_inv.subtotal / v_lines_sum, 2)').length - 1, 2)
  // The halalas left of the subtotal and the VAT go to the largest share.
  assert.match(body, /v_sub := v_row\.subtotal \+ CASE WHEN v_row\.rn = 1 THEN v_inv\.subtotal - v_sub_sum ELSE 0 END;/)
  assert.match(body, /\+ CASE WHEN v_row\.rn = 1 THEN v_inv\.vat_amount - v_vat_sum ELSE 0 END;/)
  assert.match(body, /amount_before_vat = v_sub,\n        vat_amount = v_vat,\n        total = v_sub \+ v_vat/)
  // 0276's delete of a project no longer on the invoice, word for word.
  const old = fnOf(M0276, 'receivable_sync_sales_invoice')
  const del = old.slice(old.indexOf('  -- Projects no longer'), old.indexOf('  FOR v_row IN'))
  assert.ok(body.includes(del))
  // The trigger of 0276 still calls it; the guard still refuses below paid.
  assert.match(M0276, /CREATE TRIGGER sales_invoices_receivables\n  AFTER INSERT OR UPDATE ON public\.sales_invoices/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.receivable_sync_sales_invoice\(uuid\) FROM PUBLIC, anon, authenticated;/)
})

test('the writers: dropped and re-created with the typed total, same key and grants', () => {
  assert.match(CODE, /DROP FUNCTION public\.create_sales_invoice\(uuid, text, date, uuid\[\], jsonb\);/)
  assert.match(CODE, /DROP FUNCTION public\.update_sales_invoice\(uuid, text, date\);/)
  for (const sig of [
    'create_sales_invoice(uuid, text, date, uuid[], jsonb, numeric)',
    'update_sales_invoice(uuid, text, date, numeric, boolean)',
  ]) {
    assert.ok(CODE.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon;`), sig)
    assert.ok(CODE.includes(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated;`), sig)
  }
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.sales_invoice_clean_total\(numeric\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.sales_invoice_clean_total/.test(CODE))

  const clean = fnOf(CODE, 'sales_invoice_clean_total')
  assert.match(clean, /IF p_total <= 0 OR p_total >= 1000000000000 OR p_total <> round\(p_total, 2\) THEN\n    RAISE EXCEPTION 'invalid_invoice_total'\n      USING ERRCODE = '22023'/)

  const create = fnOf(SQL, 'create_sales_invoice')
  assert.match(create, /p_holds jsonb DEFAULT '\[\]'::jsonb,\n  p_typed_total numeric DEFAULT NULL\n\)/)
  assert.match(create, /PERFORM public\.assert_sales_manage\(\);/)
  assert.match(create, /v_typed := public\.sales_invoice_clean_total\(p_typed_total\);/)
  assert.match(create, /INSERT INTO public\.sales_invoices \(company_id, invoice_number, invoice_date, typed_total, created_by\)/)
  // Everything after the insert is 0236's word for word.
  const tail = (text) => text.slice(text.indexOf('  PERFORM 1 FROM public.sales_invoices i WHERE i.id = v_id FOR UPDATE;'))
  assert.equal(tail(create), tail(fnOf(M0236, 'create_sales_invoice')))

  const update = fnOf(SQL, 'update_sales_invoice')
  assert.match(update, /p_typed_total numeric DEFAULT NULL,\n  p_set_typed_total boolean DEFAULT false\n\)/)
  // false keeps the stored typed total: the live screen's call clears none.
  assert.match(update, /IF COALESCE\(p_set_typed_total, false\) THEN\n    v_typed := public\.sales_invoice_clean_total\(p_typed_total\);\n  ELSE\n    v_typed := v_old\.typed_total;/)
  assert.match(update, /AND v_typed IS NOT DISTINCT FROM v_old\.typed_total THEN\n    RETURN;/)
  assert.match(update, /SET invoice_number = v_number, invoice_date = p_invoice_date, typed_total = v_typed/)
  assert.match(update, /IF v_typed IS DISTINCT FROM v_old\.typed_total THEN\n    PERFORM public\.sales_invoice_refresh_totals\(p_invoice_id\);/)
  assert.match(update, /FOR UPDATE;/)
  // No refusal for a difference from the calculated total.
  assert.ok(!/calculated|difference/i.test(update.replace(/--.*$/gm, '')))
})

test('the list view keeps 0236 columns in order and appends the typed and calculated totals', () => {
  const view = (text) => {
    const at = text.indexOf('VIEW public.sales_invoice_list')
    return text.slice(at, text.indexOf('FROM public.sales_invoices i', at))
  }
  const old = view(M0236)
  const mine = view(SQL)
  const head = old.slice(old.indexOf('SELECT'), old.indexOf('  i.updated_at') + '  i.updated_at'.length)
  assert.ok(mine.includes(head))
  const added = mine.slice(mine.indexOf(head) + head.length)
  for (const column of ['i.typed_total', 'AS calculated_subtotal', 'AS calculated_vat', 'AS calculated_total', 'AS total_difference'])
    assert.ok(added.includes(column), column)
  assert.match(CODE, /sum\(l\.amount\) AS lines_subtotal/)
  assert.match(CODE, /CREATE OR REPLACE VIEW public\.sales_invoice_list\nWITH \(security_invoker = true\)/)
  assert.match(CODE, /GRANT SELECT ON public\.sales_invoice_list TO authenticated;/)
})

test('the typed split mirrors the database: the two parts add up to the paper total', () => {
  assert.deepEqual(plain(lib.typedInvoiceTotals('879915.65')), {
    subtotal: 765144.04,
    vat: 114771.61,
    total: 879915.65,
  })
  // 15% of 1,148,443.70 would be 172,266.56: the VAT is the rest instead.
  assert.deepEqual(plain(lib.typedInvoiceTotals(1320710.25)), {
    subtotal: 1148443.7,
    vat: 172266.55,
    total: 1320710.25,
  })
  assert.deepEqual(plain(lib.typedInvoiceTotals(115, 15)), { subtotal: 100, vat: 15, total: 115 })
  assert.deepEqual(plain(lib.typedInvoiceTotals(105, 5)), { subtotal: 100, vat: 5, total: 105 })
})

test('the field: empty, or an amount above zero with two decimals; the difference in halalas', () => {
  assert.equal(lib.typedTotalValue(''), null)
  assert.equal(lib.typedTotalValue('879,915.65'), 879915.65)
  assert.equal(lib.typedTotalValue('٨٧٩٩١٥٫٦٥'), 879915.65)
  assert.equal(lib.typedTotalValue('0'), null)
  assert.equal(lib.typedTotalValue('12.345'), null)
  assert.equal(lib.typedTotalValue('-5'), null)
  assert.equal(lib.typedTotalValue('abc'), null)
  assert.equal(lib.typedTotalDifference('879915.65', '879911.43'), 4.22)
  assert.equal(lib.typedTotalDifference(1320710.25, '1320710.27'), -0.02)
  assert.equal(lib.typedTotalText(null), '')
  assert.equal(lib.typedTotalText('1250.5'), '1250.50')
})

test('the preview: the typed split with the calculated total beside it; unchanged without', () => {
  const rows = [
    { id: 'a', client_due_total: '100.00', display_status: 'ready', client_due_basic: 100, additional_pct_missing: false },
    { id: 'b', client_due_total: '200.00', display_status: 'ready', client_due_basic: 200, additional_pct_missing: false },
  ]
  const choices = { a: { ticked: true, reasonId: '', note: '' }, b: { ticked: true, reasonId: '', note: '' } }
  const calc = plain(lib.salesInvoicePreview(rows, choices))
  assert.deepEqual(calc, {
    subtotal: 300,
    vat: 45,
    total: 345,
    count: 2,
    outside: 0,
    calculatedTotal: 345,
    typedTotal: null,
  })
  const typed = plain(lib.salesInvoicePreview(rows, choices, 350))
  assert.equal(typed.total, 350)
  assert.equal(typed.subtotal + typed.vat, 350)
  assert.equal(typed.calculatedTotal, 345)
  assert.equal(typed.typedTotal, 350)
})

test('the tokens: the typed rule and «below paid» answer under the field', () => {
  assert.equal(lib.SALES_INVOICE_ERROR_MESSAGES.invalid_invoice_total, 'salesInvoiceErrTypedTotal')
  assert.equal(lib.SALES_INVOICE_ERROR_MESSAGES.receivable_below_paid, 'salesInvoiceErrBelowReceivablePaid')
  const rules = lib.SALES_INVOICE_FIELD_RULES
  assert.ok(rules.some((r) => r.match === 'invalid_invoice_total' && r.field === 'typed_total' && r.key === 'salesInvoiceErrTypedTotal'))
  assert.ok(rules.some((r) => r.match === 'receivable_below_paid' && r.field === 'typed_total' && r.key === 'salesInvoiceErrTypedBelowPaid'))
  const FORM = read('src', 'lib', 'formValidation.ts')
  assert.match(FORM, /invoice_date: selected\('salesInvoiceErrDateRequired'\),\n    typed_total: salesInvoiceTypedTotal,/)
  assert.match(FORM, /invoice_date: selected\('salesInvoiceErrDateRequired'\),\n  typed_total: salesInvoiceTypedTotal,\n\}\)/)
})

test('rollout: the reads fall back without the columns; the writes send the typed total only when given', () => {
  const DATA = read('src', 'lib', 'salesInvoicesData.ts')
  assert.match(DATA, /error\.code === '42703'/)
  assert.match(DATA, /if \(typedTotalReady !== false\) \{\s+const result = await run\(listSelect\(true\)\)/)
  assert.match(DATA, /typedTotalReady = false\n  \}\n  return run\(listSelect\(false\)\)/)
  assert.equal(DATA.split('withTypedFallback((select)').length - 1, 2)
  assert.match(DATA, /\.\.\.\(input\.typedTotal != null \? \{ p_typed_total: input\.typedTotal \} : \{\}\)/)
  assert.match(DATA, /\.\.\.\(input\.typedTotal !== undefined\n        \? \{ p_typed_total: input\.typedTotal, p_set_typed_total: true \}\n        : \{\}\)/)
  const NEW = read('src', 'screens', 'sales', 'SalesInvoiceNewScreen.tsx')
  assert.match(NEW, /fetchTypedTotalReady\(controller\.signal\)/)
  assert.match(NEW, /\{typedReady && \(\s+<Field/)
  assert.match(NEW, /typedTotal: typedValue,/)
  const DIALOG = read('src', 'components', 'salesInvoices', 'SalesInvoiceDialogs.tsx')
  assert.match(DIALOG, /const typedSupported = invoice\.typed_total !== undefined/)
  assert.match(DIALOG, /\.\.\.\(typedChanged \? \{ typedTotal: typedValue \} : \{\}\)/)
  assert.match(DIALOG, /\{typedSupported && \(\s+<Field/)
})

test('the screens show the calculated total and the difference beside a typed total', () => {
  const PARTS = read('src', 'components', 'salesInvoices', 'SalesInvoiceFormParts.tsx')
  assert.match(PARTS, /export function TypedTotalCheck\(/)
  assert.match(PARTS, /t\('salesInvoiceCalculatedTotal'\)/)
  assert.match(PARTS, /t\('salesInvoiceTypedDifference'\)/)
  assert.match(PARTS, /t\('salesInvoiceTypedMatches'\)/)
  const DETAIL = read('src', 'screens', 'sales', 'SalesInvoiceDetail.tsx')
  assert.match(DETAIL, /<TypedTotalCheck/)
  assert.match(DETAIL, /subtotal=\{invoice\.calculated_subtotal \?\? invoice\.subtotal\}/)
  const DIALOG = read('src', 'components', 'salesInvoices', 'SalesInvoiceDialogs.tsx')
  assert.match(DIALOG, /<TypedTotalCheck/)
  const LIST = read('src', 'screens', 'sales', 'SalesInvoicesListScreen.tsx')
  // Owner 2026-12-24, «شيل كلمة مدخل يدويا»: no word marks a typed total.
  for (const text of [PARTS, DETAIL, LIST]) assert.doesNotMatch(text, /salesInvoiceTypedMark/)
  assert.doesNotMatch(read('src', 'i18n', 'translations.ts'), /salesInvoiceTypedMark|مدخل يدويا/)
})

test('the copy: both languages, no hamza-alif, none of the banned words', () => {
  const T = read('src', 'i18n', 'translations.ts')
  const keys = [
    'salesInvoiceTypedTotal',
    'salesInvoiceTypedTotalHint',
    'salesInvoiceCalculatedTotal',
    'salesInvoiceTypedDifference',
    'salesInvoiceTypedMatches',
    'salesInvoiceErrTypedTotal',
    'salesInvoiceErrTypedBelowPaid',
  ]
  for (const key of keys) {
    const lines = T.split('\n').filter((line) => line.trimStart().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.ok(!/[أإآ]/.test(lines[0]), key)
    assert.ok(!/يرجى|بنجاح|تم /.test(lines[0]), key)
  }
  assert.ok(T.includes("salesInvoiceTypedTotal: 'مبلغ الفاتورة شامل الضريبة',"))
})
