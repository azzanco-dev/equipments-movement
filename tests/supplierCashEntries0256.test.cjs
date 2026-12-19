// «نقدي» (owner 2026-12-17: «ليش مانخليهم في تاب لحالهم, نقدي؟», then
// «اعتمد في اللوكل»): supplier units paid without a tax invoice, the units
// ticked together in ONE entry («لا خليها حسب تحديد الموظف»), a number from
// the program, no VAT, no file. Migration 0256 (static
// checks on its text), the pure rules of the page (the third tab, its chips
// and total, the summary's new columns, the bar's «تسجيل نقدي»), the data
// layer's filters and the screens' wiring.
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
const FILE = '20261217130000_0256_supplier_cash_entries.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const squash = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const CODE = squash(SQL)
const between = (text, head, end) => {
  const from = text.indexOf(head)
  assert.ok(from >= 0, head)
  const to = text.indexOf(end, from + head.length)
  assert.ok(to > from, end)
  return text.slice(from, to)
}

function loadLib(name, deps = {}) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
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
      String,
      Date,
      Intl,
      URLSearchParams,
      require(request) {
        if (deps[request]) return deps[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const invoices = loadLib('supplierInvoices')
const dues = loadLib('supplierDues', { '@/lib/supplierInvoices': invoices })

// --- The migration --------------------------------------------------------------------------

test('0256 sorts after 0255, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0256_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0255_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
})

test('the kind is a column of supplier_invoices with a constant default and the cash rules as CHECKs', () => {
  assert.ok(CODE.includes("ALTER TABLE public.supplier_invoices ADD COLUMN kind text NOT NULL DEFAULT 'tax';"))
  assert.ok(CODE.includes("CHECK (kind IN ('tax', 'cash'))"))
  assert.ok(
    CODE.includes(
      "CHECK (kind <> 'cash' OR (vat_rate = 0 AND supplier_amount IS NULL AND file_path IS NULL))",
    ),
  )
  // No data statement: no row of today changes.
  assert.ok(!/\bUPDATE public\.supplier_invoices\b/.test(CODE))
})

test('the BF number comes from a counter of its own, closed to clients', () => {
  assert.ok(CODE.includes('CREATE TABLE public.supplier_cash_counters'))
  assert.ok(CODE.includes('ALTER TABLE public.supplier_cash_counters ENABLE ROW LEVEL SECURITY;'))
  assert.ok(CODE.includes('REVOKE ALL ON public.supplier_cash_counters FROM PUBLIC, anon, authenticated;'))
  const fn = between(CODE, 'CREATE FUNCTION public.next_supplier_cash_number(', '$$;')
  assert.match(fn, /SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.ok(fn.includes("'BF-' || p_year::text || '-'"))
  assert.ok(fn.includes('ON CONFLICT (year) DO UPDATE SET last_number = c.last_number + 1'))
  assert.ok(
    CODE.includes(
      'REVOKE ALL ON FUNCTION public.next_supplier_cash_number(integer) FROM PUBLIC, anon, authenticated;',
    ),
  )
})

test('create_supplier_cash_entry: manage, the checks, the locks, ONE entry for the ticked units through the attach', () => {
  const fn = between(CODE, 'CREATE FUNCTION public.create_supplier_cash_entry(', '$$;')
  assert.match(fn, /RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/)
  const order = [
    'PERFORM public.assert_purchasing_manage();',
    "RAISE EXCEPTION 'invalid_items'",
    "RAISE EXCEPTION 'invalid_invoice_date'",
    "RAISE EXCEPTION 'card_month_not_found'",
    'FROM public.equipment_cards c',
    'ORDER BY c.id FOR UPDATE;',
    'ORDER BY m.equipment_card_id, m.month FOR UPDATE;',
    // The party of the first unit; the attach refuses another party.
    'ORDER BY m.equipment_card_id, m.month LIMIT 1;',
    'WHERE s.id = v_first;',
    "RAISE EXCEPTION 'card_month_no_supplier_po'",
    "RAISE EXCEPTION 'card_month_owned'",
    "RAISE EXCEPTION 'supplier_invoice_internal_party'",
    'public.next_supplier_cash_number(extract(year FROM p_date)::integer)',
    "0, 'cash', auth.uid()",
    'PERFORM public.supplier_invoice_attach_months(v_id, p_month_ids);',
    'PERFORM public.supplier_invoice_refresh_totals(v_id);',
    'RETURN v_id;',
  ]
  let at = -1
  for (const part of order) {
    const next = fn.indexOf(part, at + 1)
    assert.ok(next > at, part)
    at = next
  }
  assert.ok(fn.includes("p_date > (now() AT TIME ZONE 'Asia/Riyadh')::date"))
  // One number, one insert: no loop over the units.
  assert.equal((fn.match(/next_supplier_cash_number\(/g) ?? []).length, 1)
  assert.equal((fn.match(/INSERT INTO public\.supplier_invoices \(/g) ?? []).length, 1)
  assert.doesNotMatch(fn, /\bLOOP\b/)
  assert.ok(
    CODE.includes(
      'REVOKE ALL ON FUNCTION public.create_supplier_cash_entry(uuid[], date) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.create_supplier_cash_entry(uuid[], date) TO authenticated;',
    ),
  )
  // The plural writer of the first draft is gone.
  assert.ok(!CODE.includes('create_supplier_cash_entries'))
})

test('the guards: the kind and a cash number never change, no file, no amount; units added and removed as on a tax invoice', () => {
  const kind = between(CODE, 'CREATE FUNCTION public.guard_supplier_invoice_kind()', '$$;')
  for (const token of [
    'supplier_invoice_kind_fixed',
    'supplier_cash_number_fixed',
    'supplier_cash_no_file',
    'supplier_cash_no_amount',
  ])
    assert.ok(kind.includes(`'${token}'`), token)
  assert.ok(
    CODE.includes(
      'CREATE TRIGGER supplier_invoices_kind_guard BEFORE UPDATE ON public.supplier_invoices FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_invoice_kind();',
    ),
  )
  // No one-unit guard («لا خليها حسب تحديد الموظف»).
  assert.ok(!CODE.includes('one_unit'))
})

test('the two views keep every column and add the kind at the end', () => {
  const M0250 = read('supabase', 'migrations', '20261216100000_0250_supplier_payment_voucher_number.sql')
  const M0246 = read('supabase', 'migrations', '20261215100000_0246_supplier_invoice_payment.sql')
  // The statement without its comments, up to its own semicolon.
  const view = (text, name) => {
    const head = `CREATE OR REPLACE VIEW public.${name}`
    assert.ok(text.includes(head), head)
    const code = squash(text.slice(text.indexOf(head)))
    return code.slice(0, code.indexOf(';'))
  }
  const list = view(SQL, 'supplier_invoice_list')
  assert.equal(
    list,
    view(M0250, 'supplier_invoice_list').replace(
      'i.voucher_number FROM',
      'i.voucher_number, i.kind FROM',
    ),
  )
  const units = view(SQL, 'supplier_dues_unit_months')
  const deliverable =
    "b.recorded AND sil.id IS NULL AND b.supplier_line_id IS NOT NULL AND r.blocked_reason IS DISTINCT FROM 'not_approved'"
  assert.equal(
    units,
    view(M0246, 'supplier_dues_unit_months')
      .replace(
        'si.hold_note AS supplier_invoice_hold_note FROM',
        'si.hold_note AS supplier_invoice_hold_note, si.kind AS supplier_invoice_kind FROM',
      )
      // F: «تسليم الكرت» of a held month.
      .replace(
        'sel.can_select AS can_deliver, (sel.can_select AND dl.card_month_id IS NULL) AS not_delivered,',
        `(${deliverable}) AS can_deliver, (${deliverable} AND dl.card_month_id IS NULL) AS not_delivered,`,
      ),
  )
  assert.ok(units.includes('sel.can_select,'))
  assert.ok(units.includes('WITH (security_invoker = true)'))
})

test('the summary: «المفوتر» counts the tax invoices only, then the «نقدي» columns', () => {
  const head = squash(
    between(SQL, 'CREATE FUNCTION public.supplier_dues_summary(', 'LANGUAGE sql'),
  )
  const columns = head
    .replace(/^.*RETURNS TABLE \(/, '')
    .replace(/\)\s*$/, '')
    .split(',')
    .map((c) => c.trim().split(' ')[0])
  assert.equal(columns.length, 38)
  assert.deepEqual(columns.slice(26), [
    'cash',
    'cash_unpaid',
    'cash_paid',
    'cash_held',
    'cash_units',
    'cash_amount',
    'cash_unpaid_units',
    'cash_unpaid_amount',
    'cash_paid_units',
    'cash_paid_amount',
    'cash_held_units',
    'cash_held_amount',
  ])
  const body = between(CODE, 'CREATE FUNCTION public.supplier_dues_summary(', '$$;')
  assert.ok(body.includes("(u.supplier_invoiced AND u.supplier_invoice_kind IS DISTINCT FROM 'cash') AS on_tax"))
  assert.ok(body.includes("(u.supplier_invoiced AND u.supplier_invoice_kind = 'cash') AS on_cash"))
  // Every «المفوتر» figure reads on_tax, never the bare supplier_invoiced.
  assert.ok(!/FILTER \(WHERE (b\.hit AND )?b\.supplier_invoiced\b/.test(body))
  assert.doesNotMatch(head, /\bSET\b/)
  assert.ok(CODE.includes('DROP FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text);'))
  assert.ok(
    CODE.includes(
      'GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;',
    ),
  )
})

// --- The pure rules -------------------------------------------------------------------------

const params = (tab) => ({ get: (name) => (name === 'tab' ? tab : null) })

test('the third tab: tab=cash, a payment tab; the other values stay', () => {
  assert.equal(dues.parseSupplierDuesTab(params(null)), 'waiting')
  assert.equal(dues.parseSupplierDuesTab(params('invoices')), 'invoiced')
  assert.equal(dues.parseSupplierDuesTab(params('cash')), 'cash')
  assert.equal(dues.parseSupplierDuesTab(params('other')), 'waiting')
  assert.deepEqual(plain(dues.SUPPLIER_DUES_TAB_PARAM), {
    waiting: null,
    invoiced: 'invoices',
    cash: 'cash',
  })
  assert.equal(dues.isPaymentTab('waiting'), false)
  assert.equal(dues.isPaymentTab('invoiced'), true)
  assert.equal(dues.isPaymentTab('cash'), true)
})

test('the summary row splits the «نقدي» counts and figures; the chips and the pager read them', () => {
  const { counts, stats } = dues.splitSupplierDuesSummary({
    invoiced: 4,
    invoiced_unpaid: 3,
    cash: 5,
    cash_unpaid: 2,
    cash_paid: 2,
    cash_held: 1,
    cash_units: 6,
    cash_amount: '900.50',
    cash_unpaid_amount: '300.00',
    cash_paid_amount: '500.50',
    cash_held_amount: '100.00',
  })
  assert.equal(counts.cash, 5)
  assert.equal(stats.cash_units, 6)
  assert.equal(stats.cash_amount, '900.50')
  assert.equal(stats.cash_held_amount, '100.00')
  assert.equal(dues.splitSupplierDuesSummary(null).stats.cash_amount, 0)
  assert.equal(dues.invoicedChipCount(counts, 'all', 'cash'), 5)
  assert.equal(dues.invoicedChipCount(counts, 'unpaid', 'cash'), 2)
  assert.equal(dues.invoicedChipCount(counts, 'held', 'cash'), 1)
  assert.equal(dues.invoicedChipCount(counts, 'all'), 4)
  assert.equal(dues.supplierDuesTotal(counts, 'cash', 'all', 'paid'), 2)
  assert.equal(dues.supplierDuesTotal(counts, 'invoiced', 'all', 'unpaid'), 3)
})

test('the error tokens of 0256 have their own messages', () => {
  const message = (token) =>
    invoices.supplierInvoiceErrorMessage({ message: token, code: 'P0001' })
  assert.equal(message('supplier_invoice_party_mismatch'), 'supplierInvErrPartyMismatch')
  for (const token of [
    'supplier_invoice_kind_fixed',
    'supplier_cash_number_fixed',
    'supplier_cash_no_file',
    'supplier_cash_no_amount',
  ])
    assert.equal(message(token), 'supplierCashErrFixed')
  assert.equal(invoices.isCashInvoice({ kind: 'cash' }), true)
  assert.equal(invoices.isCashInvoice({ kind: 'tax' }), false)
  assert.equal(invoices.isCashInvoice({}), false)
})

// --- The data layer and the screens ---------------------------------------------------------

test('the reader: «المفوتر» the tax invoices, «نقدي» the cash entries; the writer', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  assert.ok(data.includes("'supplier_invoice_kind',"))
  assert.ok(data.includes("request.tab !== 'waiting',"))
  assert.ok(data.includes("query = query.eq('supplier_invoice_kind', 'tax')"))
  assert.ok(data.includes("query = query.eq('supplier_invoice_kind', 'cash')"))
  assert.ok(data.includes("supabase.rpc('create_supplier_cash_entry', {"))
  assert.ok(data.includes("  'kind',\n].join(',')"))
})

test('the page: the third tab, the sixth card, «تسجيل نقدي» in the bar', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.ok(screen.includes('<TabsTrigger value="cash">'))
  assert.ok(screen.includes('{tabCount(counts?.cash)}'))
  assert.ok(screen.includes("xl:grid-cols-6"))
  assert.ok(screen.includes('value={<Price value={stats?.cash_amount ?? 0} />}'))
  // Its units under the amount (owner 2026-12-19, «في كرت النقدي اضف عدد المعدات»).
  assert.match(screen, /<span className="block">\s*\{unitsWords\(stats\.cash_units, lang\)\}\s*<\/span>\s*<CashFootLine\s+template=\{t\('supplierCashFootUnpaid'\)\}/)
  assert.ok(screen.includes('footLines={stats && Number(stats.cash_held_amount) > 0 ? 4 : 3}'))
  assert.ok(screen.includes("actions.cash === 'ok'"))
  assert.ok(screen.includes("actions.cash === 'mixed'"))
  assert.ok(screen.includes('supplier={picked[0] ? partyNameOf(picked[0], t) : \'\'}'))
  assert.ok(screen.includes('<SupplierCashDialog'))
  assert.ok(!screen.includes('invoicedTab'))
  const dialog = read('src', 'components', 'supplierInvoices', 'SupplierCashDialog.tsx')
  assert.ok(dialog.includes('createSupplierCashEntry(monthIds, date)'))
  assert.ok(dialog.includes("label: t('supplierWaitSupplier'),"))
  assert.ok(dialog.includes('max={today}'))
})

test('the invoice page and its edit: a cash entry adds and removes units as a tax invoice, no file, no amount', () => {
  const page = read('src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx')
  assert.ok(page.includes('const cash = isCashInvoice(invoice)'))
  assert.doesNotMatch(page, /\{!cash && \(\s*<DropdownMenuItem\s*icon=\{<List(Plus|Minus)/)
  assert.match(page, /<DropdownMenuItem\s*icon=\{<ListPlus size=\{15\} \/>\}\s*disabled=\{frozen\}/)
  assert.ok(page.includes("t('supplierCashNoVat')"))
  const edit = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx')
  assert.ok(edit.includes('disabled={saving || cash}'))
  assert.match(edit, /\{!cash && \(\s*<SupplierAmountField/)
})

test('the copy: Arabic and English together, no hamza forms in the new Arabic', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierCashTab',
    'supplierCashRegister',
    'supplierCashDialogDesc',
    'supplierCashDate',
    'supplierCashDone',
    'supplierCashFailed',
    'supplierCashErrFixed',
    'supplierCashErrDate',
    'supplierCashFootUnpaid',
    'supplierCashFootPaid',
    'supplierCashFootHeld',
    'supplierCashEmpty',
    'supplierCashKindBadge',
    'supplierCashNumberHint',
    'supplierCashVat',
    'supplierCashKindLabel',
    'supplierCashKindValue',
  ]
  for (const key of keys) {
    const lines = tr.split('\n').filter((line) => line.startsWith(`    ${key}: `))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]/, key)
    assert.doesNotMatch(lines[0], /يرجى|بنجاح|حدث خطا|لم يتم/, key)
  }
})

test('F: «تسليم الكرت» of a held month — the writer refuses only hours not approved', () => {
  const M0242 = read('supabase', 'migrations', '20261213100000_0242_supplier_month_delivered.sql')
  const fn = (text, head) => squash(between(text, head, '$$;'))
  const now = fn(SQL, 'CREATE OR REPLACE FUNCTION public.set_card_month_supplier_delivered(')
  const before = fn(M0242, 'CREATE FUNCTION public.set_card_month_supplier_delivered(')
  // The 0242 body with that one rule changed, nothing else.
  assert.equal(
    now.replace('CREATE OR REPLACE FUNCTION', 'CREATE FUNCTION'),
    before.replace(
      "IF v_reason IS NOT NULL AND v_reason <> 'additional_missing' THEN RAISE EXCEPTION 'card_month_not_deliverable' USING ERRCODE = '55000', DETAIL = v_month.id::text, HINT = 'The month cannot be printed in the statement yet: ' || v_reason || '.';",
      "IF v_reason = 'not_approved' THEN RAISE EXCEPTION 'card_month_not_deliverable' USING ERRCODE = '55000', DETAIL = v_month.id::text, HINT = 'The hours of the month are not approved yet.';",
    ),
  )
  assert.ok(now.includes("RAISE EXCEPTION 'card_month_no_supplier_po'"))
  assert.ok(
    CODE.includes(
      'GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) TO authenticated;',
    ),
  )
})
