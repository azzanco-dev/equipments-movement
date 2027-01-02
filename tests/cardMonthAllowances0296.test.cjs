// «اضافة بدل» on a unit's month (migration 0296, owner 2026-12-26: «ليش
// مايكون ضمن خيارات الساعة, اضافة بدل, الاسم والقيمة», «ابنه على اللوكل»).
// A named amount typed as it is, client side only, several per month; the
// client's due of the month carries it as its own figure, a sales invoice
// freezes it by name, and the screens read it from its own table so they
// load as before until the migration is applied.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261226100000_0296_card_month_allowances.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const CODE = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ')

/** The body of a function of a migration text, from its CREATE to `$$;`. */
function fnOf(text, name) {
  const at = text.search(
    new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`),
  )
  assert.ok(at >= 0, name)
  const rest = text.slice(at)
  return rest.slice(0, rest.indexOf('\n$$;') + 4)
}

/** A view of a migration text, from its CREATE to the first `;` at a line end. */
function viewOf(text, name) {
  const at = text.indexOf(`CREATE OR REPLACE VIEW public.${name}`)
  assert.ok(at >= 0, name)
  const rest = text.slice(at)
  return rest.slice(0, rest.search(/;\n/) + 1)
}

function loadLib(name, modules = {}) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    out,
    {
      exports,
      Map,
      Set,
      Number,
      Math,
      String,
      Object,
      Boolean,
      Intl,
      require(request) {
        if (request in modules) return modules[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

/** A lib with its own `@/lib/*` imports loaded too (as salesPhase2Screens). */
function loadLibDeep(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    out,
    {
      exports,
      Date,
      Math,
      Number,
      Intl,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibDeep(match[1], cache)
        if (request === 'zod') return require('zod')
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('hoursAllowances')
const plain = (value) => JSON.parse(JSON.stringify(value))

// --- The migration -----------------------------------------------------------------------------

test('0296 sorts after 0295, LF only, forward only, ends with its guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  // Only 0297 («مصادقة حساب», no card code) sorts after it.
  assert.deepEqual(files.slice(files.indexOf(FILE) + 1), [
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
  assert.equal(
    files[files.indexOf(FILE) - 1],
    '20261224160000_0295_sales_invoice_default_typed_total.sql',
  )
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /DO \$\$[\s\S]*RAISE EXCEPTION '0296:/)
  // No backfill: the closing guard refuses any allowance already there.
  assert.match(CODE, /RAISE EXCEPTION '0296: an allowance exists already'/)
  // No new permission key (hours.manage types the client hours already).
  assert.doesNotMatch(CODE, /INSERT INTO public\.permissions/)
  assert.doesNotMatch(CODE, /role_permissions/)
})

test('the allowances table: card + month, name and amount, RLS, read only to clients', () => {
  const table = CODE.slice(
    CODE.indexOf('CREATE TABLE public.equipment_card_month_allowances'),
  )
  const body = table.slice(0, table.indexOf(');\n') + 2)
  assert.match(body, /equipment_card_id uuid NOT NULL REFERENCES public\.equipment_cards\(id\) ON DELETE CASCADE/)
  assert.match(body, /month date NOT NULL/)
  assert.match(body, /CHECK \(month = date_trunc\('month', month::timestamp\)::date\)/)
  assert.match(body, /name text NOT NULL/)
  assert.match(body, /name = btrim\(name\)/)
  assert.match(body, /char_length\(name\) BETWEEN 1 AND 60/)
  assert.match(flat(body), /amount numeric\(12, 2\) NOT NULL CONSTRAINT equipment_card_month_allowances_amount_check CHECK \(amount > 0\)/)
  assert.match(body, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(CODE, /ALTER TABLE public\.equipment_card_month_allowances ENABLE ROW LEVEL SECURITY;/)
  assert.match(
    flat(CODE),
    /CREATE POLICY select_equipment_card_month_allowances ON public\.equipment_card_month_allowances FOR SELECT TO authenticated USING \(\(SELECT public\.has_permission\('sales\.view'\)\) OR \(SELECT public\.has_permission\('purchasing\.view'\)\)\)/,
  )
  assert.match(CODE, /REVOKE ALL ON public\.equipment_card_month_allowances FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.equipment_card_month_allowances TO authenticated;/)
  assert.match(flat(CODE), /CREATE TRIGGER equipment_card_month_allowances_updated_at BEFORE UPDATE ON public\.equipment_card_month_allowances FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\)/)
  assert.match(flat(CODE), /CREATE TRIGGER equipment_card_month_allowances_in_visits BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public\.equipment_card_month_allowances/)
  // The three card events join the 0252 list.
  for (const type of ['month_allowance_added', 'month_allowance_changed', 'month_allowance_removed'])
    assert.ok(CODE.includes(`'${type}'`), type)
  // Every type of 0252 (the latest list) stays.
  const listOf = (text) => {
    const at = text.lastIndexOf('ADD CONSTRAINT equipment_card_events_type_check')
    const rest = text.slice(at)
    return [...rest.slice(0, rest.indexOf(');')).matchAll(/'(\w+)'/g)].map((m) => m[1])
  }
  const m0252 = read('supabase', 'migrations', '20261216150000_0252_alazani_card_rule.sql')
  assert.deepEqual(listOf(CODE), [
    ...listOf(m0252),
    'month_allowance_added',
    'month_allowance_changed',
    'month_allowance_removed',
  ])
})

test('the writers: hours.manage, the card lock, the invoiced lock, stable tokens', () => {
  const add = fnOf(CODE, 'add_card_month_allowance')
  const update = fnOf(CODE, 'update_card_month_allowance')
  const remove = fnOf(CODE, 'delete_card_month_allowance')
  for (const fn of [add, update, remove]) {
    assert.match(fn, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
    assert.match(fn, /PERFORM public\.assert_hours_manage\(\);/)
    assert.match(fn, /FOR UPDATE/)
    assert.match(fn, /PERFORM public\.card_month_allowance_assert_open\(/)
    assert.match(fn, /PERFORM public\.record_equipment_card_event\(/)
  }
  // The check order of an addition: the key, the month, the card (locked),
  // the card's months, the future, the client line, the invoice, the values.
  const order = [
    'assert_hours_manage',
    "'invalid_month'",
    "'invalid_card'",
    "'month_outside_card'",
    "'month_in_future'",
    "'allowance_no_client_line'",
    'card_month_allowance_assert_open',
    'card_month_allowance_clean',
    'INSERT INTO public.equipment_card_month_allowances',
  ].map((piece) => add.indexOf(piece))
  assert.ok(order.every((at) => at > 0), String(order))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  assert.match(add, /\(public\.card_month_effective_additional\(p_card_id\)\)\.has_client_line/)
  // The card is locked before the allowance on a change and a deletion.
  for (const fn of [update, remove]) {
    const cardLock = fn.indexOf(
      'PERFORM 1 FROM public.equipment_cards c WHERE c.id = v_card_id FOR UPDATE;',
    )
    assert.ok(cardLock > 0)
    // The first FOR UPDATE is the card's; the allowance is locked after it.
    assert.equal(fn.indexOf('FOR UPDATE'), cardLock + fn.slice(cardLock).indexOf('FOR UPDATE'))
    assert.ok(fn.indexOf('FOR UPDATE', cardLock + 80) > cardLock)
    assert.match(fn, /'allowance_not_found' USING ERRCODE = 'P0002'/)
  }
  assert.match(update, /'old_name'/)
  assert.match(update, /'old_amount'/)
  // The values: a trimmed name of 1..60, an amount above zero with two
  // decimals at most.
  const clean = fnOf(CODE, 'card_month_allowance_clean')
  assert.match(clean, /'invalid_allowance_name'/)
  assert.match(clean, /'invalid_allowance_amount'/)
  assert.match(clean, /IMMUTABLE/)
  // The invoiced lock: the month's status or a sales invoice line.
  const open = fnOf(CODE, 'card_month_allowance_assert_open')
  assert.match(open, /'invoiced'/)
  assert.match(open, /sales_invoice_lines/)
  assert.match(open, /'card_month_invoiced_locked'/)
  // The internal helpers are not callable by a client.
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.card_month_allowance_clean\(text, numeric\) FROM PUBLIC, anon, authenticated;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.card_month_allowance_assert_open\(uuid, date\) FROM PUBLIC, anon, authenticated;/)
  // The public ones: authenticated only.
  for (const sig of [
    'add_card_month_allowance(uuid, date, text, numeric)',
    'update_card_month_allowance(uuid, text, numeric)',
    'delete_card_month_allowance(uuid)',
    'card_month_allowance_names(text)',
  ]) {
    const esc = sig.replace(/[()]/g, '\\$&')
    assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${esc} FROM PUBLIC, anon;\\nGRANT EXECUTE ON FUNCTION public\\.${esc} TO authenticated;`))
  }
  // The names used before: invoker, wildcards escaped, at most 20.
  const names = fnOf(CODE, 'card_month_allowance_names')
  assert.match(names, /SECURITY INVOKER/)
  assert.match(names, /ILIKE/)
  assert.match(names, /LIMIT 20/)
})

test('the readers: the due carries the allowances as their own figure, columns at the end', () => {
  const months = viewOf(CODE, 'sales_card_months')
  const slots = viewOf(CODE, 'sales_card_month_slots')
  for (const view of [months, slots]) {
    assert.match(flat(view), /COALESCE\(al\.total, 0\)/)
    assert.match(flat(view), /AS client_due_allowance/)
    assert.match(flat(view), /AS client_allowances/)
    assert.match(flat(view), /CROSS JOIN LATERAL \( SELECT sum\(a\.amount\) AS total/)
    // The new columns are the last two of the view.
    const select = view.slice(0, view.search(/\n\s*FROM /))
    const lastTwo = select.trimEnd().split('\n').slice(-2).join(' ')
    assert.match(lastTwo, /client_due_allowance/)
    assert.match(lastTwo, /client_allowances/)
  }
  assert.match(flat(months), /a\.equipment_card_id = m\.equipment_card_id AND a\.month = m\.month/)
  assert.match(flat(slots), /a\.equipment_card_id = sc\.card_id AND a\.month = g\.month/)
  // sales_hours_rows: dropped and created again with the figure at the end,
  // still inlinable (SQL, invoker, no SET).
  assert.match(CODE, /DROP FUNCTION public\.sales_hours_rows\(date\);/)
  const rows = fnOf(CODE, 'sales_hours_rows')
  assert.match(rows, /client_due_allowance numeric\n\)/)
  assert.match(rows, /LANGUAGE sql/)
  assert.doesNotMatch(rows, /SECURITY DEFINER|SET search_path/)
  assert.match(flat(rows), /COALESCE\(al\.total, 0\)/)
  // The self-check names the tails and runs the two callers.
  assert.match(CODE, /PERFORM 1 FROM public\.sales_hours_hub\('2026-11-01'::date\) LIMIT 0;/)
  assert.match(CODE, /PERFORM 1 FROM public\.sales_hours_attention\('2026-11-01'::date\) LIMIT 0;/)
})

test('the sales invoice freezes the allowances by name; the totals and the typed total stay', () => {
  assert.match(flat(CODE), /ADD COLUMN amount_allowance numeric\(14, 2\) NOT NULL DEFAULT 0 CONSTRAINT sales_invoice_lines_amount_allowance_check CHECK \(amount_allowance >= 0\)/)
  assert.match(flat(CODE), /CHECK \(amount = amount_basic \+ amount_additional \+ amount_allowance\)/)
  const table = CODE.slice(CODE.indexOf('CREATE TABLE public.sales_invoice_line_allowances'))
  const body = table.slice(0, table.indexOf(');\n') + 2)
  assert.match(body, /invoice_line_id uuid NOT NULL REFERENCES public\.sales_invoice_lines\(id\) ON DELETE CASCADE/)
  assert.match(body, /invoice_id uuid NOT NULL REFERENCES public\.sales_invoices\(id\) ON DELETE CASCADE/)
  assert.match(CODE, /ALTER TABLE public\.sales_invoice_line_allowances ENABLE ROW LEVEL SECURITY;/)
  assert.match(CODE, /REVOKE ALL ON public\.sales_invoice_line_allowances FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.sales_invoice_line_allowances TO authenticated;/)
  const attach = fnOf(CODE, 'sales_invoice_attach_months')
  assert.match(attach, /v_allowance/)
  assert.match(attach, /amount_allowance/)
  assert.match(attach, /RETURNING id INTO v_line_id/)
  assert.match(attach, /INSERT INTO public\.sales_invoice_line_allowances/)
  assert.match(attach, /row_number\(\)/)
  // Every refusal of 0236 stays.
  for (const token of [
    'sales_invoice_not_found',
    'card_month_not_found',
    'sales_invoice_company_mismatch',
    'card_month_already_invoiced',
    'card_month_not_ready',
    'card_month_unpriced',
    'additional_shift_pct_missing',
  ])
    assert.ok(attach.includes(`'${token}'`), token)
  // refresh_totals (0294) is not replaced: the subtotal is the sum of the
  // lines' amount, which includes the allowances.
  assert.doesNotMatch(CODE, /CREATE (OR REPLACE )?FUNCTION public\.sales_invoice_refresh_totals/)
  assert.match(CODE, /typed_total/)
  // A split moves the allowances of the moved months with them.
  const split = fnOf(CODE, 'split_equipment_card')
  assert.match(flat(split), /UPDATE public\.equipment_card_month_allowances a SET equipment_card_id = v_new_id/)
  assert.match(split, /'card_split_month_invoiced'/)
})

// --- The screens -------------------------------------------------------------------------------

test('the helpers: keys, totals to the halala, the typed amount, the tokens', () => {
  assert.equal(lib.allowanceKey('c1', '2026-11-01T00:00:00'), 'c1:2026-11-01')
  const grouped = lib.groupAllowances([
    { id: 'a', cardId: 'c1', month: '2026-11-01', name: 'سكن', amount: 500 },
    { id: 'b', cardId: 'c1', month: '2026-11-01', name: 'نقل', amount: 0.1 },
    { id: 'c', cardId: 'c2', month: '2026-11-01', name: 'سكن', amount: 0.2 },
  ])
  assert.deepEqual([...grouped.keys()], ['c1:2026-11-01', 'c2:2026-11-01'])
  assert.equal(lib.allowancesTotal(grouped.get('c1:2026-11-01')), 500.1)
  assert.equal(lib.allowancesTotal([{ amount: 0.1 }, { amount: 0.2 }]), 0.3)
  assert.equal(lib.allowancesTotal([]), null)
  assert.equal(lib.allowancesTotal(null), null)
  assert.equal(lib.parseAllowanceAmount(''), null)
  assert.equal(lib.parseAllowanceAmount(' 1,250.50 '), 1250.5)
  assert.equal(lib.parseAllowanceAmount('٥٠٠'), 500)
  assert.equal(lib.parseAllowanceAmount('٥٠٠٫٢٥'), 500.25)
  assert.ok(Number.isNaN(lib.parseAllowanceAmount('1.234')))
  assert.ok(Number.isNaN(lib.parseAllowanceAmount('abc')))
  assert.ok(Number.isNaN(lib.parseAllowanceAmount('-5')))
  assert.equal(lib.allowanceAmountText(500), '500')
  assert.equal(lib.allowanceAmountText(500.5), '500.50')
  // Every token the migration raises in its writers is mapped.
  for (const token of [
    'invalid_allowance_name',
    'invalid_allowance_amount',
    'card_month_invoiced_locked',
    'allowance_no_client_line',
    'allowance_not_found',
    'month_outside_card',
    'month_in_future',
    'invalid_card',
    'invalid_month',
  ]) {
    assert.ok(CODE.includes(`'${token}'`), token)
    assert.ok(lib.ALLOWANCE_ERROR_MESSAGES[token], token)
  }
  assert.equal(lib.ALLOWANCE_ERROR_MESSAGES.hours_manage_required, 'opsHubErrManageRequired')
  assert.equal(
    lib.allowanceErrorMessage({ message: 'card_month_invoiced_locked' }),
    'allowanceErrInvoiced',
  )
  // Before 0296: «not available yet», never the raw text.
  assert.equal(
    lib.allowanceErrorMessage({
      code: 'PGRST202',
      message: 'Could not find the function public.add_card_month_allowance',
    }),
    'allowanceErrNotReady',
  )
  assert.equal(lib.allowanceErrorMessage({ message: 'boom' }), 'allowanceErrSave')
  assert.equal(lib.isAllowanceMissing({ code: 'PGRST205', message: '' }), true)
  assert.equal(lib.isAllowanceMissing({ code: '42501', message: 'denied' }), false)
  assert.equal(lib.allowanceErrorField('allowanceErrName'), 'name')
  assert.equal(lib.allowanceErrorField('allowanceErrAmount'), 'amount')
  assert.equal(lib.allowanceErrorField('allowanceErrInvoiced'), null)
  // The menu item: hours.manage and a client line; locked on an invoice.
  assert.equal(lib.allowanceMenuShown({ client_line_id: 'l1' }, true), true)
  assert.equal(lib.allowanceMenuShown({ client_line_id: null }, true), false)
  assert.equal(lib.allowanceMenuShown({ client_line_id: 'l1' }, false), false)
  assert.equal(lib.allowanceLocked({ display_status: 'invoiced' }), true)
  assert.equal(lib.allowanceLocked({ display_status: 'ready' }), false)
})

test('the data: own table and functions, loaders throw, missing means not ready', () => {
  const data = read('src', 'lib', 'hoursAllowancesData.ts')
  assert.match(data, /\.from\('equipment_card_month_allowances'\)/)
  assert.match(data, /'id,equipment_card_id,month,name,amount'/)
  assert.match(data, /\.from\('sales_invoice_line_allowances'\)/)
  for (const fn of [
    'add_card_month_allowance',
    'update_card_month_allowance',
    'delete_card_month_allowance',
    'card_month_allowance_names',
  ])
    assert.ok(data.includes(`'${fn}'`), fn)
  assert.match(data, /unwrapRows/)
  assert.match(data, /isAllowanceMissing/)
  assert.doesNotMatch(data, /select\('\*'\)/)
  // The existing selects stay as they were, so the pages load before 0296.
  const sales = read('src', 'lib', 'salesInvoicesData.ts')
  assert.doesNotMatch(sales, /amount_allowance|client_due_allowance|client_allowances/)
  const hours = read('src', 'lib', 'operationsHoursData.ts')
  assert.doesNotMatch(hours, /client_due_allowance|client_allowances/)
})

test('the row: «اضافة بدل» in the menu, the marks in the due, the total includes them', () => {
  const row = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(row, /onAllowance && allowanceMenuShown\(row, canManage\)/)
  assert.match(row, /disabled=\{busy \|\| allowanceLocked\(row\)\}/)
  assert.match(row, /\{t\('allowanceAdd'\)\}/)
  assert.match(row, /const allowanceSum = allowancesTotal\(allowances\)/)
  assert.match(row, /toNumber\(basicDue\) \+ toNumber\(extraDue\) \+ \(allowanceSum \?\? 0\)/)
  assert.match(row, /allowanceMarkEdit/)
  const panel = read('src', 'components', 'operations', 'hours', 'HoursProjectPanel.tsx')
  assert.match(panel, /onAllowance=\{onAllowance\}/)
  const hub = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(hub, /onAllowance=\{canManage \? openAllowance : null\}/)
  assert.match(hub, /<HoursAllowanceDialog/)
  assert.match(hub, /useConfirm|confirm\(/)
  // The dialog: shared parts, the Zod schema, the names used before.
  const dialog = read('src', 'components', 'operations', 'hours', 'HoursAllowanceDialog.tsx')
  assert.match(dialog, /from '@\/components\/ui'/)
  assert.match(dialog, /validateWithSchema<AllowanceForm>\(allowanceFormSchema/)
  assert.match(dialog, /fetchAllowanceNames/)
  assert.match(dialog, /inputMode="decimal"/)
  assert.doesNotMatch(dialog, /\b(?:ml|mr|pl|pr|left|right)-\d/)
  assert.doesNotMatch(dialog, /#[0-9a-fA-F]{3,6}\b|(?:gray|emerald|red|amber|green)-\d{2,3}/)
})

test('the export: «البدل» columns after «المستحق» only when given; «المستحق» includes them', () => {
  const hours = loadLib('operationsHours')
  const exp = loadLib('operationsHoursExport', {
    '@/lib/operationsHours': hours,
    '@/lib/companyNumber': loadLib('companyNumber'),
  })
  const t = (key) => key
  const base = {
    monthText: (m) => m,
    ownerOf: () => '',
    rateUnitText: (u) => u,
    invoiceNumberOf: () => null,
  }
  const without = exp.operationsHoursExportColumns(t, 'ar', base).map((c) => c.key)
  assert.ok(!without.includes('allowance'))
  const items = [{ name: 'سكن', amount: 500 }, { name: 'نقل', amount: 250.5 }]
  const columns = exp.operationsHoursExportColumns(t, 'ar', {
    ...base,
    allowancesOf: () => items,
  })
  const keys = columns.map((c) => c.key)
  assert.equal(keys.indexOf('allowance'), keys.indexOf('due') + 1)
  assert.equal(keys.indexOf('allowance_names'), keys.indexOf('due') + 2)
  const row = {
    recorded: true,
    client_due_basic: '1000',
    client_due_additional: '100.25',
  }
  const value = (key) => columns.find((c) => c.key === key).value(row)
  assert.equal(value('due'), 1850.75)
  assert.equal(value('allowance'), 750.5)
  assert.equal(value('allowance_names'), 'سكن: 500، نقل: 250.5')
  // The hub passes them only when a month of the file has one.
  const hub = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(hub, /allowancesOf: allowanceMap\.size/)
})

test('the invoice pages and the card events show the allowances by name', () => {
  const lines = read('src', 'components', 'salesInvoices', 'SalesInvoiceLinesCard.tsx')
  assert.match(lines, /allowances\?\.get\(row\.id\)/)
  const detail = read('src', 'screens', 'sales', 'SalesInvoiceDetail.tsx')
  assert.match(detail, /fetchInvoiceLineAllowances\(loadedInvoiceId/)
  assert.match(detail, /allowances=\{lineAllowances\}/)
  const months = read('src', 'components', 'salesInvoices', 'InvoiceableMonthsCard.tsx')
  assert.match(months, /allowancesOf \? allowancesOf\(row\) : \[\]/)
  const create = read('src', 'screens', 'sales', 'SalesInvoiceNewScreen.tsx')
  assert.match(create, /fetchMonthAllowances\(/)
  assert.match(create, /allowancesOf=\{allowancesOf\}/)

  const sales = loadLibDeep('sales')
  const detailOf = (type, payload) =>
    sales.equipmentCardEventDetail({ event_type: type, payload }, 'ar')
  assert.equal(
    detailOf('month_allowance_added', { month: '2026-11-01', name: 'بدل سكن', amount: 500 }),
    'نوفمبر (11): بدل سكن 500.00',
  )
  assert.equal(
    detailOf('month_allowance_changed', {
      month: '2026-11-01',
      name: 'بدل سكن',
      amount: 600,
      old_name: 'بدل',
      old_amount: '500.00',
    }),
    'نوفمبر (11): بدل 500.00 ← بدل سكن 600.00',
  )
  assert.equal(
    detailOf('month_allowance_removed', { month: '2026-11-01', name: 'بدل سكن', amount: 500 }),
    'نوفمبر (11): بدل سكن 500.00',
  )
  assert.equal(
    plain(sales.EQUIPMENT_CARD_EVENT_LABEL_KEYS).month_allowance_added,
    'cardMonthEventAllowanceAdded',
  )
})

test('the copy: Arabic and English together, plain alif, no banned phrasing', () => {
  const text = read('src', 'i18n', 'translations.ts')
  const blocks = text.split('// «اضافة بدل» (0296) — start').slice(1)
  assert.equal(blocks.length, 2)
  const [ar, en] = blocks.map((block) =>
    block.slice(0, block.indexOf('// «اضافة بدل» (0296) — end')),
  )
  const keysOf = (block) => [...block.matchAll(/^\s+(\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keysOf(ar), keysOf(en))
  assert.ok(keysOf(ar).length >= 25)
  assert.doesNotMatch(ar, /[أإآ]/)
  assert.doesNotMatch(ar, /يرجى|بنجاح|حدث خطأ|لم يتم|تم [ا-ي]|اضغط|انقر/)
  for (const key of [
    'cardMonthEventAllowanceAdded',
    'cardMonthEventAllowanceChanged',
    'cardMonthEventAllowanceRemoved',
  ])
    assert.equal(text.split(`${key}:`).length - 1, 2, key)
  const schema = read('src', 'lib', 'formValidation.ts')
  assert.match(schema, /export const allowanceFormSchema = z\.object\(/)
})
