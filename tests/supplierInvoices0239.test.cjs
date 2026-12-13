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
// and «ساعات المورد» (owner 2026-12-13): purchasing's own figures of a
// unit-month, lower than the client's with «سبب الخصم» (a fine, or another
// unit of the same company, project and month that receives the deduction),
// typed through one narrow writer, read by the supplier side only (the hours views' supplier dues, the waiting list, the
// frozen line); a supplier invoice freezes the supplier side, the client's
// figures stay free. Static checks on the migration text, no database.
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

test('it recreates the two hours views only, no function, and changes no existing row', () => {
  for (const name of [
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
    'set_project_month_standard_hours',
  ])
    assert.doesNotMatch(SQL, new RegExp(`(CREATE|DROP)[^;]*(VIEW|FUNCTION) public\\.${name}\\b`), name)
  // No function is recreated; the two hours views are (E).
  assert.doesNotMatch(SQL, /CREATE OR REPLACE FUNCTION/)
  assert.deepEqual(
    [...SQL.matchAll(/^(?:CREATE OR REPLACE VIEW|CREATE VIEW|DROP VIEW) public\.([a-z_]+)/gm)].map((m) => m[1]),
    ['sales_card_months', 'sales_card_month_slots', 'supplier_invoice_list'],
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

test('the invoices read by purchasing.view, the lines and the supplier figures also by sales.view, written by no client', () => {
  const both = "USING \\(\\(SELECT public\\.has_permission\\('sales\\.view'\\)\\) OR \\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\);"
  const read = {
    supplier_invoices: "USING \\(\\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\);",
    supplier_invoice_lines: both,
    card_month_supplier_figures: both,
  }
  for (const [t, using] of Object.entries(read)) {
    assert.match(SQL, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY;`))
    assert.match(
      SQL,
      new RegExp(`CREATE POLICY select_${t} ON public\\.${t}\\s+FOR SELECT TO authenticated\\s+${using}`),
      t,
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
    'month_supplier_figures_set', 'month_supplier_figures_cleared',
    'month_supplier_hours_received', 'month_supplier_hours_withdrawn',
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
    set_card_month_supplier_figures: 'uuid, numeric, numeric, numeric, numeric, text, uuid, text',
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
    'guard_card_month_supplier_transfer()',
    'card_month_supplier_invoice_number(uuid)',
    'card_month_equipment_code(uuid)',
  ])
    assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`), sig)
  assert.doesNotMatch(
    SQL,
    /GRANT EXECUTE ON FUNCTION public\.(supplier_invoice_(clean_amount|refresh_totals|attach_months|detach_months)|guard_card|card_month_(supplier_invoice_number|equipment_code))/,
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
  // «ساعات المورد»: the line freezes the supplier's figures, not the client's.
  assert.match(
    body,
    /v_row\.supplier_hours, v_row\.supplier_days, v_row\.supplier_additional_hours, v_row\.supplier_additional_days,/,
  )
  assert.doesNotMatch(body, /v_month\.(hours|days|additional_hours|additional_days)\b/)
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

test('a supplier invoice freezes the supplier side only: the month stays, the card its unit and place', () => {
  const guard = fn('guard_card_month_supplier_invoiced')
  assert.match(guard, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  // Only the record's identity: its month and card (and its deletion).
  for (const col of ['month', 'equipment_card_id'])
    assert.ok(guard.includes(`NEW.${col} IS NOT DISTINCT FROM OLD.${col}`), col)
  // The client's figures, status and standard hours stay free (0236 freezes them).
  for (const col of ['hours', 'days', 'additional_hours', 'additional_days', 'standard_hours', 'status', 'note'])
    assert.doesNotMatch(guard, new RegExp(`NEW\\.${col}\\b`), col)
  assert.match(guard, /RAISE EXCEPTION 'card_month_supplier_invoiced'\s+USING ERRCODE = '55000'/)
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_card_months_supplier_invoice_guard\s+BEFORE UPDATE OF month, equipment_card_id OR DELETE ON public\.equipment_card_months\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_card_month_supplier_invoiced\(\);/,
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
    'supplier_hours numeric',
    'supplier_days numeric',
    'supplier_additional_hours numeric',
    'supplier_additional_days numeric',
    'supplier_figures_set boolean',
    'supplier_figures_differ boolean',
    'supplier_figures_note text',
    'supplier_figures_updated_at timestamptz',
    'supplier_figures_updated_by_name text',
    'supplier_figures_reason text',
    'supplier_transfer_target_month_id uuid',
    'supplier_transfer_target_code text',
    'supplier_received_hours numeric',
    'supplier_received_days numeric',
    'supplier_received_additional_hours numeric',
    'supplier_received_additional_days numeric',
    'supplier_received_from text',
  ])
    assert.ok(units.includes(col), col)
  assert.match(units, /LEFT JOIN public\.profile_names sfn ON sfn\.id = s\.supplier_figures_updated_by/)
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

test('every table and column of the three tables is commented', () => {
  for (const t of ['supplier_invoices', 'supplier_invoice_lines', 'card_month_supplier_figures']) {
    assert.match(SQL, new RegExp(`COMMENT ON TABLE public\\.${t} IS\\s+'0239:`), t)
    const table = between(`CREATE TABLE public.${t} (`, '\n);')
    const cols = [...table.matchAll(/^  ([a-z_]+) (uuid|text|date|numeric|integer|timestamptz)/gm)]
      .map((m) => m[1])
      .filter((c) => c !== 'id')
    assert.ok(cols.length >= 9, t)
    for (const c of cols) assert.match(SQL, new RegExp(`COMMENT ON COLUMN public\\.${t}\\.${c} IS`), `${t}.${c}`)
  }
})

test('the hours views: 0235 verbatim but for «ساعات المورد» on the supplier side', () => {
  const M0235 = fs.readFileSync(path.join(DIR, '20261209120000_0235_additional_shift_amount.sql'), 'utf8')
  const cut = (text, head) => {
    const from = text.indexOf(head)
    assert.ok(from >= 0, head)
    const to = text.indexOf('\n) u ON true;', from)
    return text.slice(from, to + '\n) u ON true;'.length)
  }
  // The edits, one by one: the supplier figures sq joined after the record,
  // the supplier dues and «الاضافي ينتظر المبلغ» from them (the line's frozen
  // amounts once on a supplier invoice) plus what other units moved to the
  // month, eighteen trailing columns.
const replaceOnce = (text, a, b, label) => {
  const at = text.indexOf(a)
  if (at < 0 || text.indexOf(a, at + 1) >= 0) throw new Error('not unique: ' + label)
  return text.slice(0, at) + b + text.slice(at + a.length)
}

const SQ = `-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
`

const TRAIL = `,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from`

function edit(text, slots) {
  // The supplier figures and the frozen line, joined right after the record.
  const anchor = slots
    ? 'LEFT JOIN public.equipment_card_months m\n  ON m.equipment_card_id = sc.card_id\n AND m.month = g.month\n'
    : 'JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id\n'
  text = replaceOnce(text, anchor, anchor + SQ, 'anchor')
  // The legacy supplier due reads the supplier figures.
  text = replaceOnce(
    text,
    `      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, m.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
      )
    END AS supplier_due`,
    `      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due`,
    'legacy',
  )
  // The basic supplier due: the line's frozen amount, else the supplier figures.
  text = replaceOnce(
    text,
    `      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,`,
    `      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,`,
    'basic',
  )
  // The additional supplier due: the same.
  const head = slots
    ? "      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL\n"
    : "      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL\n"
  text = replaceOnce(
    text,
    `${head}      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days
      )
    END AS supplier_due_additional`,
    `${head}      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional`,
    'additional',
  )
  // «الاضافي ينتظر المبلغ» of the supplier: the supplier figures, never once
  // on a supplier invoice.
  text = replaceOnce(
    text,
    `   AND sc.supplier_additional_shift_amount IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing`,
    `   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing` + TRAIL,
    'missing',
  )
  return text
}


  for (const [head, slots] of [
    ['CREATE OR REPLACE VIEW public.sales_card_months\n', false],
    ['CREATE OR REPLACE VIEW public.sales_card_month_slots\n', true],
  ])
    assert.equal(cut(SQL, head), edit(cut(M0235, head), slots), head)
  // The client side never reads the supplier figures.
  for (const head of ['CREATE OR REPLACE VIEW public.sales_card_months\n', 'CREATE OR REPLACE VIEW public.sales_card_month_slots\n']) {
    const view = cut(SQL, head)
    for (const client of ['AS client_due,', 'AS client_due_basic,', 'AS client_due_additional'])
      assert.doesNotMatch(view.slice(view.lastIndexOf('CROSS JOIN LATERAL', view.indexOf(client)), view.indexOf(client)), /sq\.|sf\.|sil\.|rcv\./, client)
  }
  for (const name of ['sales_card_months', 'sales_card_month_slots']) {
    assert.match(SQL, new RegExp(`COMMENT ON VIEW public\\.${name} IS\\s+'0172\\/0185\\/0189\\/0225\\/0227\\/(0232\\/)?0235\\/0237\\/0239:`), name)
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${name} FROM PUBLIC, anon;\\s+GRANT SELECT ON public\\.${name} TO authenticated;`), name)
  }
  // After the tables they read, before the reader that reads their columns.
  const at = SQL.indexOf('CREATE OR REPLACE VIEW public.sales_card_months\n')
  assert.ok(SQL.indexOf('CREATE TABLE public.card_month_supplier_figures') < at)
  assert.ok(SQL.indexOf('CREATE TABLE public.supplier_invoice_lines') < at)
  assert.ok(at < SQL.indexOf('CREATE FUNCTION public.supplier_invoice_waiting_units('))
})

test('«ساعات المورد»: one row per month at most, NULL follows the client, «سبب الخصم» and the receiving unit', () => {
  const table = between('CREATE TABLE public.card_month_supplier_figures (', '\n);')
  assert.match(table, /card_month_id uuid PRIMARY KEY REFERENCES public\.equipment_card_months\(id\) ON DELETE CASCADE/)
  assert.match(table, /hours numeric\(8, 2\)\s+CONSTRAINT card_month_supplier_figures_hours_check\s+CHECK \(hours IS NULL OR \(hours >= 0 AND hours <= 9999\)\)/)
  assert.match(table, /days numeric\(5, 2\)\s+CONSTRAINT card_month_supplier_figures_days_check\s+CHECK \(days IS NULL OR \(days >= 0 AND days <= 31\)\)/)
  assert.match(table, /CHECK \(hours IS NOT NULL OR days IS NOT NULL OR additional_hours IS NOT NULL OR additional_days IS NOT NULL\)/)
  // Owner 2026-12-13: «اسباب الخصم - تعويض مخالفة, تعويض معدة اخرى».
  assert.match(table, /reason text NOT NULL\s+CONSTRAINT card_month_supplier_figures_reason_check\s+CHECK \(reason IN \('fine', 'other_unit'\)\)/)
  assert.match(table, /target_card_month_id uuid REFERENCES public\.equipment_card_months\(id\),/)
  assert.match(
    table,
    /CHECK \(\(reason = 'other_unit'\) = \(target_card_month_id IS NOT NULL\)\s+AND target_card_month_id IS DISTINCT FROM card_month_id\)/,
  )
  for (const col of ['deducted_hours numeric(8, 2)', 'deducted_days numeric(5, 2)', 'deducted_additional_hours numeric(8, 2)', 'deducted_additional_days numeric(5, 2)'])
    assert.ok(table.includes(`${col} NOT NULL DEFAULT 0`), col)
  assert.match(table, /CHECK \(deducted_hours \+ deducted_days \+ deducted_additional_hours \+ deducted_additional_days > 0\)/)
  // The note is optional now (the reason is the dropdown).
  assert.match(table, /note text\s+CONSTRAINT card_month_supplier_figures_note_check\s+CHECK \(note IS NULL OR \(note = btrim\(note\) AND char_length\(note\) BETWEEN 1 AND 500\)\)/)
  assert.match(
    SQL,
    /CREATE INDEX card_month_supplier_figures_target_idx\s+ON public\.card_month_supplier_figures \(target_card_month_id\)\s+WHERE target_card_month_id IS NOT NULL;/,
  )
  assert.match(table, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(
    SQL,
    /CREATE TRIGGER card_month_supplier_figures_updated_at\s+BEFORE UPDATE ON public\.card_month_supplier_figures\s+FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\);/,
  )
  assert.match(SQL, /REVOKE ALL ON public\.card_month_supplier_figures FROM PUBLIC, anon, authenticated;\s+GRANT SELECT ON public\.card_month_supplier_figures TO authenticated;/)
  assert.doesNotMatch(SQL, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*card_month_supplier_figures/)
})

test('«ساعات المورد»: purchasing only, the checks in order, a deduction with its reason, events on both units', () => {
  const body = fn('set_card_month_supplier_figures')
  const order = [
    'PERFORM public.assert_purchasing_manage();',
    "RAISE EXCEPTION 'card_month_not_found'",
    "RAISE EXCEPTION 'supplier_figures_reason_required'",
    "RAISE EXCEPTION 'invalid_supplier_figures_reason'",
    "RAISE EXCEPTION 'transfer_target_required'",
    "RAISE EXCEPTION 'invalid_transfer_target'",
    "RAISE EXCEPTION 'transfer_target_not_found'",
    'FROM public.equipment_cards c\n  WHERE c.id IN (',
    '  ORDER BY c.id\n  FOR UPDATE;',
    '  ORDER BY m.id\n  FOR UPDATE;',
    "RAISE EXCEPTION 'supplier_figures_busy'",
    "RAISE EXCEPTION 'card_month_owned'",
    "RAISE EXCEPTION 'card_month_no_supplier_po'",
    "RAISE EXCEPTION 'supplier_figures_invoiced'",
    "RAISE EXCEPTION 'invalid_note'",
    'DELETE FROM public.card_month_supplier_figures f',
    "'month_supplier_figures_cleared'",
    "RAISE EXCEPTION 'invalid_supplier_figures'",
    "RAISE EXCEPTION 'supplier_figures_above_client'",
    "RAISE EXCEPTION 'supplier_figures_not_lower'",
    "RAISE EXCEPTION 'transfer_target_mismatch'",
    "RAISE EXCEPTION 'transfer_target_price_kind'",
    'INSERT INTO public.card_month_supplier_figures',
    "'month_supplier_figures_set'",
    "'month_supplier_hours_received'",
  ].map((part) => body.indexOf(part))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  // The purchasing key that gates the supplier invoices; no sales key.
  assert.doesNotMatch(body, /assert_sales_manage|'sales\.manage'/)
  // Lock order: the cards of all three months by id, then the months by id.
  assert.match(body, /WHERE m\.id IN \(p_month_id, v_target, v_old_target\)\s+\)\s+ORDER BY c\.id\s+FOR UPDATE;/)
  assert.match(body, /WHERE m\.id IN \(p_month_id, v_target, v_old_target\)\s+ORDER BY m\.id\s+FOR UPDATE;/)
  assert.match(body, /RAISE EXCEPTION 'supplier_figures_busy'\s+USING ERRCODE = '40001'/)
  // Frozen on a supplier invoice: the month itself, and the unit that
  // receives (so far or now), named by the invoice number.
  assert.match(body, /RAISE EXCEPTION 'supplier_figures_invoiced'\s+USING ERRCODE = '55000',\s+DETAIL = v_number/)
  assert.equal((body.match(/RAISE EXCEPTION 'transfer_target_invoiced'\s+USING ERRCODE = '55000',\s+DETAIL = v_number/g) ?? []).length, 3)
  assert.match(body, /v_number := public\.card_month_supplier_invoice_number\(v_target\);/)
  assert.match(body, /v_number := public\.card_month_supplier_invoice_number\(v_old\.target_card_month_id\);/)
  // A deduction only: at most the client's figure, at least one lower.
  assert.match(body, /IF v_hours > v_month\.hours\s+OR v_days > COALESCE\(v_month\.days, 0\)/)
  assert.match(body, /v_d_hours := v_month\.hours - v_hours;/)
  assert.match(body, /IF v_d_hours \+ v_d_days \+ v_d_additional_hours \+ v_d_additional_days = 0 THEN\s+RAISE EXCEPTION 'supplier_figures_not_lower'/)
  // The receiving unit: another unit, the same company, project and month,
  // the same kind of quantity unless owned.
  assert.match(body, /IF v_target_card\.equipment_id = v_source_card\.equipment_id THEN\s+RAISE EXCEPTION 'invalid_transfer_target'/)
  assert.match(
    body,
    /IF v_target_month\.month <> v_month\.month\s+OR v_target_card\.company_id IS DISTINCT FROM v_source_card\.company_id\s+OR v_target_card\.project_id IS DISTINCT FROM v_source_card\.project_id THEN/,
  )
  assert.match(body, /IF v_target_row\.owned IS NOT TRUE\s+AND v_row\.supplier_rate_unit IS NOT NULL/)
  assert.match(body, /v_note text := NULLIF\(btrim\(p_note\), ''\);/)
  assert.match(body, /v_reason text := NULLIF\(btrim\(p_reason\), ''\);/)
  // The client's record is never written.
  assert.doesNotMatch(body, /UPDATE public\.equipment_card_months/)
  for (const key of [
    "'client_hours', v_month.hours",
    "'old_note', v_old.note",
    "'note', v_note",
    "'reason', v_reason",
    "'target_equipment_code', public.card_month_equipment_code(v_target)",
    "'from_equipment_code', v_source_code",
    "'via', 'cleared'",
    "'via', 'changed'",
  ])
    assert.ok(body.includes(key), key)
  assert.equal((body.match(/'month_supplier_hours_withdrawn'/g) ?? []).length, 2)
})

test('«تعويض معدة اخرى»: a month that received is kept, one that gave is not moved, its deletion tells the other unit', () => {
  const guard = fn('guard_card_month_supplier_transfer')
  assert.match(guard, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(guard, /WHERE f\.target_card_month_id = OLD\.id/)
  assert.match(guard, /RAISE EXCEPTION 'card_month_transfer_target'\s+USING ERRCODE = '55000',\s+DETAIL = v_codes/)
  assert.match(guard, /IF TG_OP = 'UPDATE' THEN\s+RAISE EXCEPTION 'card_month_transfer_source'\s+USING ERRCODE = '55000'/)
  assert.match(guard, /'month_supplier_hours_withdrawn'/)
  assert.match(guard, /'via', 'source_deleted'/)
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_card_months_supplier_transfer_guard\s+BEFORE UPDATE OF month, equipment_card_id OR DELETE ON public\.equipment_card_months\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_card_month_supplier_transfer\(\);/,
  )
  // The figures row of a deleted month goes with it.
  assert.match(SQL, /card_month_id uuid PRIMARY KEY REFERENCES public\.equipment_card_months\(id\) ON DELETE CASCADE/)
})

test('«تعويض معدة اخرى»: the units offered, as the caller, never the unit itself', () => {
  const body = fn('supplier_transfer_candidates')
  assert.match(body, /LANGUAGE sql\s+STABLE\s+SECURITY INVOKER\s+SET search_path = public, pg_temp/)
  assert.match(body, /JOIN public\.sales_card_month_slots t\s+ON t\.company_id = src\.company_id\s+AND t\.project_id = src\.project_id\s+AND t\.month = src\.month\s+AND t\.equipment_id <> src\.equipment_id/)
  for (const col of [
    'card_month_id uuid',
    'equipment_code text',
    'equipment_plate_number text',
    'contractor_equipment_code text',
    'party_name text',
    'hours numeric',
    'supplier_hours numeric',
    'is_current_target boolean',
    'can_receive boolean',
    'blocked_reason text',
    'supplier_invoice_number text',
  ])
    assert.ok(body.includes(col), col)
  const order = ["THEN 'no_month_record'", "THEN 'supplier_invoiced'", "THEN 'price_kind'"].map((r) => body.indexOf(r))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((x, y) => x - y), order)
  assert.match(body, /ORDER BY \(x\.reason IS NULL\) DESC, t\.equipment_code, t\.card_id/)
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.supplier_transfer_candidates\(uuid\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.supplier_transfer_candidates\(uuid\) TO authenticated;/,
  )
  assert.match(SQL, /COMMENT ON FUNCTION public\.supplier_transfer_candidates\(uuid\) IS\s+'0239:/)
})
