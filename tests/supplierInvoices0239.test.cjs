const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0239: «فواتير الموردين» — the supplier invoices of the rental
// cycle. A supplier invoice issued outside the program and recorded by
// purchasing: one party (a lessor or an owner class, never alazani), the
// supplier's number unique per party, an optional supplier amount before VAT,
// the approved unit-months of approved POs with their supplier amounts
// frozen, VAT on top, a private bucket for the file (no size limit of ours),
// «بانتظار الفوترة» as one flat list (the second model, owner 2026-12-12),
// and a month that cannot go back to hours editing while it is on one. Static checks on the migration text, no
// database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261212120000_0239_supplier_invoices.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const between = (head, end) => {
  const from = SQL.indexOf(head)
  assert.ok(from >= 0, head)
  const to = SQL.indexOf(end, from)
  assert.ok(to > from, end)
  return SQL.slice(from, to + end.length)
}
const fn = (name) => between(`CREATE FUNCTION public.${name}(`, '$$;')

test('0239 is one migration after 0238, LF only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0239_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0238_/.test(f)))
  assert.ok(!SQL.includes('\r'))
})

test('it recreates no view or function of 0235 / 0236 / 0237 / 0238 and changes no existing row', () => {
  for (const name of [
    'sales_card_months',
    'sales_card_month_slots',
    'sales_equipment_cards',
    'sales_hours_rows',
    'record_equipment_card_month',
    'record_equipment_card_months',
    'return_card_months',
    'submit_card_months',
    'approve_card_months',
    'delete_equipment_card_month',
    'hold_card_month',
    'release_card_month_hold',
    'sales_invoice_attach_months',
    'sales_invoice_clean_number',
    'add_supplier_po_equipment',
    'update_supplier_po_equipment',
    'guard_movement_with_po',
    'admin_update_movement',
  ])
    assert.doesNotMatch(SQL, new RegExp(`(CREATE|DROP)[^;]*(VIEW|FUNCTION) public\\.${name}\\b`), name)
  // The one function recreated: set_project_month_standard_hours (D3).
  assert.deepEqual(
    [...SQL.matchAll(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/g)].map((m) => m[1]),
    ['set_project_month_standard_hours'],
  )
  const outside = SQL.replace(/AS \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(outside, /^\s*(UPDATE|DELETE FROM) public\./m)
  assert.equal((outside.match(/INSERT INTO /g) ?? []).length, 1)
  assert.match(outside, /INSERT INTO storage\.buckets/)
  // The month status is never written by the supplier side.
  assert.doesNotMatch(SQL, /SET status =/)
})

test('the invoice: one party, never alazani, number unique per party, supplier amount, totals, file', () => {
  const table = between('CREATE TABLE public.supplier_invoices (', '\n);')
  assert.match(table, /lessor_id uuid REFERENCES public\.lessors\(id\) ON DELETE RESTRICT/)
  assert.match(table, /owner_class IN \('takween', 'third_party_f', 'third_party_partnership_b'\)/)
  assert.doesNotMatch(table, /'alazani'/)
  assert.match(table, /CHECK \(\(lessor_id IS NOT NULL\) <> \(owner_class IS NOT NULL\)\)/)
  assert.match(table, /invoice_number = btrim\(invoice_number\) AND char_length\(invoice_number\) BETWEEN 1 AND 50/)
  assert.match(table, /supplier_amount numeric\(14, 2\)\s+CONSTRAINT supplier_invoices_supplier_amount_check/)
  assert.match(table, /vat_rate numeric\(5, 2\) NOT NULL DEFAULT 15/)
  for (const col of ['subtotal', 'vat_amount', 'total'])
    assert.match(table, new RegExp(`${col} numeric\\(14, 2\\) NOT NULL DEFAULT 0`), col)
  assert.match(table, /CHECK \(file_size IS NULL OR file_size >= 1\)/)
  assert.match(table, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(
    SQL,
    /CREATE UNIQUE INDEX supplier_invoices_lessor_number_unique\s+ON public\.supplier_invoices \(lessor_id, upper\(btrim\(invoice_number\)\)\)\s+WHERE lessor_id IS NOT NULL;/,
  )
  assert.match(
    SQL,
    /CREATE UNIQUE INDEX supplier_invoices_owner_class_number_unique\s+ON public\.supplier_invoices \(owner_class, upper\(btrim\(invoice_number\)\)\)\s+WHERE owner_class IS NOT NULL;/,
  )
  assert.match(
    SQL,
    /CREATE TRIGGER supplier_invoices_updated_at\s+BEFORE UPDATE ON public\.supplier_invoices\s+FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\);/,
  )
})

test('the lines: one supplier invoice per month record, a frozen supplier snapshot', () => {
  const table = between('CREATE TABLE public.supplier_invoice_lines (', '\n);')
  assert.match(table, /invoice_id uuid NOT NULL REFERENCES public\.supplier_invoices\(id\) ON DELETE CASCADE/)
  assert.match(
    table,
    /card_month_id uuid NOT NULL REFERENCES public\.equipment_card_months\(id\) ON DELETE RESTRICT\s+CONSTRAINT supplier_invoice_lines_card_month_key UNIQUE/,
  )
  assert.match(table, /equipment_id uuid NOT NULL REFERENCES public\.equipment\(id\) ON DELETE RESTRICT/)
  assert.match(table, /company_id uuid NOT NULL REFERENCES public\.companies\(id\) ON DELETE RESTRICT/)
  assert.match(table, /project_id uuid NOT NULL REFERENCES public\.projects\(id\) ON DELETE RESTRICT/)
  assert.match(table, /supplier_po_id uuid REFERENCES public\.supplier_pos\(id\) ON DELETE SET NULL/)
  assert.match(table, /supplier_line_id uuid REFERENCES public\.supplier_po_equipment\(id\) ON DELETE SET NULL/)
  for (const col of [
    'price numeric(12, 2) NOT NULL',
    'rate_unit text',
    'standard_hours integer',
    'additional_amount numeric(12, 2)',
    'amount_basic numeric(14, 2) NOT NULL',
    'amount_additional numeric(14, 2) NOT NULL DEFAULT 0',
  ])
    assert.ok(table.includes(col), col)
  assert.match(table, /CHECK \(amount = amount_basic \+ amount_additional\)/)
  assert.doesNotMatch(table, /updated_at/)
})

test('read by purchasing.view, written by no client', () => {
  for (const t of ['supplier_invoices', 'supplier_invoice_lines']) {
    assert.match(SQL, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY;`))
    assert.match(
      SQL,
      new RegExp(
        `CREATE POLICY select_${t} ON public\\.${t}\\s+FOR SELECT TO authenticated\\s+USING \\(\\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\);`,
      ),
    )
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${t} FROM PUBLIC, anon, authenticated;`))
    assert.match(SQL, new RegExp(`GRANT SELECT ON public\\.${t} TO authenticated;`))
    assert.doesNotMatch(SQL, new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*${t}`))
  }
  const policies = SQL.match(/CREATE POLICY [^\n]+\n[^\n]+/g) ?? []
  for (const p of policies.filter((p) => !p.includes('storage.objects'))) assert.match(p, /FOR SELECT/)
})

test('the card events keep every earlier type and gain the supplier invoice', () => {
  const check = between('ADD CONSTRAINT equipment_card_events_type_check CHECK (', ');')
  for (const type of [
    'month_recorded', 'month_updated', 'month_deleted',
    'client_price_changed', 'pricing_approved', 'pricing_returned',
    'card_ended', 'card_reopened',
    'month_submitted', 'month_approved', 'month_returned',
    'month_held', 'month_released', 'standard_hours_changed',
    'month_invoiced', 'month_uninvoiced',
    'month_supplier_invoiced', 'month_supplier_uninvoiced',
  ])
    assert.ok(check.includes(`'${type}'`), type)
})

test('every callable writer: definer, fixed search_path, purchasing.manage first, granted, commented', () => {
  const callable = {
    create_supplier_invoice: 'uuid, text, text, date, numeric, uuid[]',
    update_supplier_invoice: 'uuid, text, date, numeric, boolean',
    add_supplier_invoice_months: 'uuid, uuid[]',
    remove_supplier_invoice_months: 'uuid, uuid[]',
    delete_supplier_invoice: 'uuid',
    set_supplier_invoice_file: 'uuid, text, text, integer, text',
  }
  for (const [name, args] of Object.entries(callable)) {
    const body = fn(name)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/, name)
    const begin = body.indexOf('BEGIN\n')
    assert.ok(begin > 0, name)
    assert.match(body.slice(begin), /^BEGIN\n  PERFORM public\.assert_purchasing_manage\(\);/, name)
    const sig = args.replace(/[[\]]/g, '\\$&')
    assert.match(
      SQL,
      new RegExp(
        `REVOKE ALL ON FUNCTION public\\.${name}\\(${sig}\\) FROM PUBLIC, anon;\\s+GRANT EXECUTE ON FUNCTION public\\.${name}\\(${sig}\\) TO authenticated;`,
      ),
      name,
    )
    assert.match(SQL, new RegExp(`COMMENT ON FUNCTION public\\.${name}\\(${sig}\\) IS\\s+'0239:`), name)
  }
  for (const sig of [
    'supplier_invoice_clean_amount(numeric)',
    'supplier_invoice_refresh_totals(uuid)',
    'supplier_invoice_attach_months(uuid, uuid[])',
    'supplier_invoice_detach_months(uuid, uuid[], text)',
    'guard_card_month_supplier_invoiced()',
    'guard_card_supplier_invoiced()',
  ])
    assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`), sig)
  assert.doesNotMatch(
    SQL,
    /GRANT EXECUTE ON FUNCTION public\.(supplier_invoice_(clean_amount|refresh_totals|attach_months|detach_months)|guard_card)/,
  )
  // Every SECURITY DEFINER function has a fixed search_path.
  const definers = SQL.match(/SECURITY DEFINER\n(?!SET search_path = public, pg_temp)/g) ?? []
  assert.equal(definers.length, 0)
  // Every function is commented.
  const created = [...SQL.matchAll(/CREATE FUNCTION public\.([a-z_]+)\(/g)].map((m) => m[1])
  for (const name of created) assert.match(SQL, new RegExp(`COMMENT ON FUNCTION public\\.${name}\\(`), name)
})

test('create: the party, the number, the date, the amount', () => {
  const body = fn('create_supplier_invoice')
  for (const token of [
    'invalid_party',
    'invalid_owner_class',
    'supplier_invoice_internal_party',
    'invalid_lessor',
    'invalid_invoice_date',
    'supplier_invoice_number_taken',
  ])
    assert.ok(body.includes(`RAISE EXCEPTION '${token}'`), token)
  assert.match(body, /IF p_owner_class = 'alazani' THEN/)
  assert.match(body, /ls\.id = p_lessor_id AND ls\.is_internal/)
  assert.match(body, /v_number := public\.sales_invoice_clean_number\(p_number\);/)
  assert.match(body, /v_amount := public\.supplier_invoice_clean_amount\(p_supplier_amount\);/)
  assert.match(body, /EXCEPTION WHEN unique_violation THEN\s+RAISE EXCEPTION 'supplier_invoice_number_taken'\s+USING ERRCODE = '23505'/)
  const order = [
    'INSERT INTO public.supplier_invoices',
    'PERFORM public.supplier_invoice_attach_months(v_id, p_month_ids);',
    'PERFORM public.supplier_invoice_refresh_totals(v_id);',
  ].map((part) => body.indexOf(part))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  assert.match(fn('supplier_invoice_clean_amount'), /RAISE EXCEPTION 'invalid_supplier_amount'/)
  const update = fn('update_supplier_invoice')
  assert.match(update, /p_clear_supplier_amount boolean DEFAULT false/)
  assert.match(update, /RAISE EXCEPTION 'supplier_invoice_number_taken'/)
})

test('attach: the checks in order, the cards locked before the months, the frozen supplier line', () => {
  const body = fn('supplier_invoice_attach_months')
  const order = [
    "RAISE EXCEPTION 'invalid_items'",
    "RAISE EXCEPTION 'card_month_not_found'",
    'FROM public.equipment_cards c',
    'FROM public.equipment_card_months m\n    WHERE m.id = ANY (p_month_ids)\n    ORDER BY m.equipment_card_id, m.month\n    FOR UPDATE',
    "RAISE EXCEPTION 'card_month_already_supplier_invoiced'",
    "RAISE EXCEPTION 'card_month_not_approved'",
    'FROM public.sales_card_months s WHERE s.id = v_month.id',
    "RAISE EXCEPTION 'card_month_owned'",
    "RAISE EXCEPTION 'card_month_no_supplier_po'",
    "RAISE EXCEPTION 'supplier_invoice_party_mismatch'",
    "RAISE EXCEPTION 'supplier_po_not_approved'",
    "RAISE EXCEPTION 'card_month_no_timesheet'",
    "RAISE EXCEPTION 'card_month_supplier_unpriced'",
    "RAISE EXCEPTION 'supplier_additional_amount_missing'",
    'INSERT INTO public.supplier_invoice_lines',
    "'month_supplier_invoiced'",
  ].map((part) => body.indexOf(part))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  // Approved hours: ready, or invoiced to the client; the status is read only.
  assert.match(body, /IF v_month\.status NOT IN \('ready', 'invoiced'\) THEN/)
  assert.doesNotMatch(body, /UPDATE public\.equipment_card_months/)
  // Owner 2026-12-12: a draft PO waits; of the client holds only the
  // missing timesheet blocks (no_po and other do not). The owner classes
  // (تكوين / F / B) stay suppliers: «معدات تكوين و F و B تدخل».
  assert.match(body, /SELECT sp\.lessor_id, sp\.owner_class, sp\.is_internal, sp\.approval_status INTO v_po/)
  assert.match(body, /IF v_po\.approval_status IS DISTINCT FROM 'approved' THEN\s+RAISE EXCEPTION 'supplier_po_not_approved'/)
  assert.match(body, /IF v_row\.hold_reason_code = 'no_timesheet' THEN\s+RAISE EXCEPTION 'card_month_no_timesheet'/)
  assert.doesNotMatch(body, /'no_po'|'other'|card_month_not_supplier_unit/)
  // The amounts are the view's supplier dues of the moment, never typed.
  assert.match(body, /v_row\.supplier_due_basic, v_row\.supplier_due_additional,\s+v_row\.supplier_due_basic \+ v_row\.supplier_due_additional,/)
  assert.match(body, /v_row\.supplier_rate_unit, v_row\.supplier_price, v_row\.effective_standard_hours,/)
  assert.match(body, /v_row\.supplier_additional_missing IS TRUE OR v_row\.supplier_due_additional IS NULL/)
  assert.match(body, /v_po\.is_internal OR v_po\.owner_class = 'alazani'/)
})

test('totals: the sum of the lines, VAT rounded on it', () => {
  const body = fn('supplier_invoice_refresh_totals')
  assert.match(body, /SELECT COALESCE\(sum\(l\.amount\), 0\) INTO v_subtotal/)
  assert.match(body, /vat_amount = round\(v_subtotal \* i\.vat_rate \/ 100, 2\),/)
  assert.match(body, /total = v_subtotal \+ round\(v_subtotal \* i\.vat_rate \/ 100, 2\)/)
  for (const name of ['create_supplier_invoice', 'add_supplier_invoice_months', 'remove_supplier_invoice_months'])
    assert.match(fn(name), /PERFORM public\.supplier_invoice_refresh_totals\(/, name)
})

test('remove and delete: the months wait again, never an empty invoice', () => {
  const detach = fn('supplier_invoice_detach_months')
  assert.match(detach, /DELETE FROM public\.supplier_invoice_lines l\s+WHERE l\.invoice_id = p_invoice_id AND l\.card_month_id = ANY \(p_month_ids\)\s+RETURNING l\.\*/)
  assert.match(detach, /'month_supplier_uninvoiced'/)
  assert.ok(detach.indexOf('FROM public.equipment_cards c') < detach.indexOf('FROM public.equipment_card_months m'))
  const remove = fn('remove_supplier_invoice_months')
  assert.match(remove, /RAISE EXCEPTION 'card_month_not_on_supplier_invoice'/)
  assert.match(remove, /IF v_on = v_total THEN\s+RAISE EXCEPTION 'supplier_invoice_empty'/)
  assert.match(remove, /public\.supplier_invoice_detach_months\(p_invoice_id, p_month_ids, 'removed'\)/)
  const del = fn('delete_supplier_invoice')
  assert.match(del, /RETURNS text/)
  assert.match(del, /public\.supplier_invoice_detach_months\(p_invoice_id, v_ids, 'invoice_deleted'\)/)
  assert.ok(del.indexOf('supplier_invoice_detach_months') < del.indexOf('DELETE FROM public.supplier_invoices'))
  assert.match(del, /RETURN v_old\.file_path;/)
})

test('no going back: the month keeps its figures and approval, the card its unit and place', () => {
  const guard = fn('guard_card_month_supplier_invoiced')
  assert.match(guard, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(guard, /NEW\.status IS DISTINCT FROM OLD\.status AND NEW\.status NOT IN \('ready', 'invoiced'\)/)
  for (const col of ['hours', 'days', 'additional_hours', 'additional_days', 'standard_hours', 'month', 'equipment_card_id'])
    assert.ok(guard.includes(`NEW.${col} IS DISTINCT FROM OLD.${col}`), col)
  assert.doesNotMatch(guard, /NEW\.note/)
  assert.match(guard, /RAISE EXCEPTION 'card_month_supplier_invoiced'\s+USING ERRCODE = '55000'/)
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_card_months_supplier_invoice_guard\s+BEFORE UPDATE OR DELETE ON public\.equipment_card_months\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_card_month_supplier_invoiced\(\);/,
  )
  const card = fn('guard_card_supplier_invoiced')
  assert.match(card, /RAISE EXCEPTION 'movement_invoiced'\s+USING ERRCODE = '55000'/)
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_cards_supplier_invoice_guard\s+BEFORE UPDATE OF equipment_id, company_id, project_id ON public\.equipment_cards\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_card_supplier_invoiced\(\);/,
  )
})

test('the readers run as the caller', () => {
  const view = between('CREATE VIEW public.supplier_invoice_list', ';')
  assert.match(view, /WITH \(security_invoker = true\)/)
  for (const col of [
    'party_name',
    'supplier_amount',
    'amount_difference',
    'has_file',
    'units',
    'month_list',
    'project_ids',
    'created_by_name',
    'updated_at',
  ])
    assert.ok(view.includes(col), col)
  assert.match(SQL, /REVOKE ALL ON public\.supplier_invoice_list FROM PUBLIC, anon;\s+GRANT SELECT ON public\.supplier_invoice_list TO authenticated;/)
  // Model 2 (owner 2026-12-12 «الثاني»): one flat list, no per-party reader.
  assert.doesNotMatch(SQL, /FUNCTION public\.supplier_invoice_waiting\(/)
  const units = fn('supplier_invoice_waiting_units')
  assert.match(units, /STABLE\s+SECURITY INVOKER\s+SET search_path = public, pg_temp/)
  assert.match(units, /FROM public\.sales_card_months s/)
  assert.match(units, /s\.owned IS NOT TRUE/)
  // Every party but the owned units: a lessor or تكوين / F / B, never alazani
  // nor an internal PO.
  assert.match(units, /AND sp\.owner_class IS DISTINCT FROM 'alazani'\s+AND NOT sp\.is_internal/)
  assert.match(units, /LEFT JOIN public\.lessors ls ON ls\.id = sp\.lessor_id/)
  assert.match(units, /COALESCE\(ls\.name, sp\.owner_class\)/)
  // The party (a lessor or an owner class), company and project are optional filters.
  assert.match(
    units,
    /p_lessor_id uuid DEFAULT NULL,\s+p_owner_class text DEFAULT NULL,\s+p_company_id uuid DEFAULT NULL,\s+p_project_id uuid DEFAULT NULL/,
  )
  for (const filter of [
    /AND \(p_lessor_id IS NULL OR sp\.lessor_id = p_lessor_id\)/,
    /AND \(p_owner_class IS NULL OR sp\.owner_class = p_owner_class\)/,
    /AND \(p_company_id IS NULL OR s\.company_id = p_company_id\)/,
    /AND \(p_project_id IS NULL OR s\.project_id = p_project_id\)/,
  ])
    assert.match(units, filter)
  for (const col of [
    'lessor_id uuid',
    'owner_class text',
    'party_name text',
    'party_contact_person text',
    'party_contact_number text',
    'supplier_po_approval_status text',
    'hold_reason_name_ar',
    'hold_note',
    'display_status',
    'blocked_reason',
    'supplier_invoice_number',
    'supplier_due_total',
  ])
    assert.ok(units.includes(col), col)
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.supplier_invoice_waiting_units\(date, uuid, text, uuid, uuid\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.supplier_invoice_waiting_units\(date, uuid, text, uuid, uuid\) TO authenticated;/,
  )
  // The reasons in the order of the attach checks.
  const reason = fn('supplier_invoice_blocked_reason')
  const order = ['not_approved', 'po_not_approved', 'no_timesheet', 'no_supplier_price', 'additional_missing'].map((r) =>
    reason.indexOf(`THEN '${r}'`),
  )
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((x, y) => x - y), order)
  assert.match(reason, /WHEN p_po_approval_status IS DISTINCT FROM 'approved' THEN 'po_not_approved'/)
  assert.match(reason, /WHEN p_hold_reason_code = 'no_timesheet' THEN 'no_timesheet'/)
})

test('the file: <invoice id>/<file>, PDF or image, no size limit of ours, a private bucket', () => {
  const body = fn('set_supplier_invoice_file')
  assert.match(body, /v_parts\[1\] <> p_invoice_id::text/)
  assert.match(body, /OR p_size IS NULL OR p_size < 1\n/)
  // Owner 2026-12-12 «شيل قيد المساحة» (as 0241): no 5 MB anywhere.
  assert.doesNotMatch(SQL, /5242880|5 MB/)
  assert.match(body, /RAISE EXCEPTION 'invalid_file'/)
  const bucket = between('INSERT INTO storage.buckets', ';')
  assert.match(bucket, /'supplier-invoices',\s+'supplier-invoices',\s+false,\s+--[^\n]*\n\s+NULL,/)
  assert.match(bucket, /SET public = false/)
  for (const [kind, rule] of [
    ['select', 'can_read_supplier_invoice_object'],
    ['insert', 'can_upload_supplier_invoice_object'],
    ['delete', 'can_delete_supplier_invoice_object'],
  ]) {
    const policy = between(`CREATE POLICY ${kind}_supplier_invoices_objects ON storage.objects`, ');')
    assert.match(policy, /bucket_id = 'supplier-invoices'/)
    assert.ok(policy.includes(`public.${rule}(name)`), kind)
  }
  assert.match(fn('can_upload_supplier_invoice_object'), /public\.has_permission\('purchasing\.manage'\)/)
  assert.match(fn('can_read_supplier_invoice_object'), /public\.has_permission\('purchasing\.view'\)/)
  assert.match(
    fn('can_delete_supplier_invoice_object'),
    /NOT EXISTS \(SELECT 1 FROM public\.supplier_invoices i WHERE i\.file_path = p_name\)/,
  )
})

test('every table and column of the two tables is commented', () => {
  for (const t of ['supplier_invoices', 'supplier_invoice_lines']) {
    assert.match(SQL, new RegExp(`COMMENT ON TABLE public\\.${t} IS\\s+'0239:`), t)
    const table = between(`CREATE TABLE public.${t} (`, '\n);')
    const cols = [...table.matchAll(/^  ([a-z_]+) (uuid|text|date|numeric|integer|timestamptz)/gm)]
      .map((m) => m[1])
      .filter((c) => c !== 'id')
    assert.ok(cols.length > 10, t)
    for (const c of cols) assert.match(SQL, new RegExp(`COMMENT ON COLUMN public\\.${t}\\.${c} IS`), `${t}.${c}`)
  }
})

test('the month standard hours skip a supplier-invoiced record and keep 0229 otherwise', () => {
  const M0229 = fs.readFileSync(
    path.join(DIR, '20261208100000_0229_hours_ready_on_sales_entry.sql'),
    'utf8',
  )
  const cut = (text) => {
    const start = text.indexOf('CREATE OR REPLACE FUNCTION public.set_project_month_standard_hours(')
    assert.ok(start >= 0)
    return text.slice(start, text.indexOf('\n$$;\n', start) + 5)
  }
  const now = cut(SQL)
  const before = cut(M0229)
  assert.match(now, /AND NOT EXISTS \(\s*SELECT 1\s*FROM public\.supplier_invoice_lines sl\s*WHERE sl\.card_month_id = m\.id\s*\)/)
  // Verbatim 0229 once the 0239 comment lines and the NOT EXISTS are taken out.
  const plain = (text) =>
    text
      .replace(/\s*AND NOT EXISTS \(\s*SELECT 1\s*FROM public\.supplier_invoice_lines sl\s*WHERE sl\.card_month_id = m\.id\s*\)/, '')
      .replace(/--[^\n]*/g, '')
      .replace(/\s+/g, ' ')
  assert.equal(plain(now), plain(before))
  // Skipped records are not counted: the counter stays inside the loop.
  assert.match(now, /v_count := v_count \+ 1;\n  END LOOP;/)
  // Placed after the lines table, grants restated, never to anon / PUBLIC.
  assert.ok(SQL.indexOf('CREATE TABLE public.supplier_invoice_lines') < SQL.indexOf('CREATE OR REPLACE FUNCTION public.set_project_month_standard_hours('))
  const sig = 'public.set_project_month_standard_hours(uuid, uuid, date, integer)'
  assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon;`))
  assert.ok(SQL.includes(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`))
  assert.match(SQL, /COMMENT ON FUNCTION public\.set_project_month_standard_hours\(uuid, uuid, date, integer\) IS\n  '0225\/0229\/0239:/)
})
