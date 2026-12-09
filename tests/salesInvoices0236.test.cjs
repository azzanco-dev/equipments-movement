const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0236 (owner 2026-12-09, «فاتورة العميل غيرها الى فاتورة المبيعات
// في جميع الاماكن», the Figma section «3 · فواتير العملاء» approved on
// 2026-12-03): the sales invoices of the rental cycle — a client invoice
// issued outside the program, its unit-months with their amounts frozen, VAT
// on top, the months invoiced and back to ready, a private bucket for the
// file. Static checks on the migration text, no database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261209140000_0236_sales_invoices.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
// The statement that starts with `head`, up to the first `end` after it.
const between = (head, end) => {
  const from = SQL.indexOf(head)
  assert.ok(from >= 0, head)
  const to = SQL.indexOf(end, from)
  assert.ok(to > from, end)
  return SQL.slice(from, to + end.length)
}
const fn = (name) => between(`CREATE FUNCTION public.${name}(`, '$$;')

test('0236 is one migration after 0235, LF only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0236_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0235_/.test(f)))
  assert.ok(!SQL.includes('\r'))
})

test('it recreates no view or function of 0235 and changes no existing row', () => {
  for (const name of [
    'sales_card_months',
    'sales_card_month_slots',
    'sales_equipment_cards',
    'sales_hours_rows',
    'record_equipment_card_month',
    'hold_card_month',
    'release_card_month_hold',
  ])
    assert.doesNotMatch(SQL, new RegExp(`(VIEW|FUNCTION) public\\.${name}\\b`), name)
  assert.doesNotMatch(SQL, /CREATE OR REPLACE/)
  // Every UPDATE / DELETE / INSERT of a table row sits inside a function
  // body (between AS $$ and $$;) or is the bucket row.
  const outside = SQL.replace(/AS \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(outside, /^\s*(UPDATE|DELETE FROM) public\./m)
  assert.equal((outside.match(/INSERT INTO /g) ?? []).length, 1)
  assert.match(outside, /INSERT INTO storage\.buckets/)
})

test('the invoice: number unique whatever the case, totals, file, updated_at', () => {
  const table = between('CREATE TABLE public.sales_invoices (', '\n);')
  assert.match(table, /company_id uuid NOT NULL REFERENCES public\.companies\(id\) ON DELETE RESTRICT/)
  assert.match(table, /invoice_number = btrim\(invoice_number\) AND char_length\(invoice_number\) BETWEEN 1 AND 50/)
  assert.match(table, /invoice_date date NOT NULL/)
  assert.match(table, /vat_rate numeric\(5, 2\) NOT NULL DEFAULT 15/)
  for (const col of ['subtotal', 'vat_amount', 'total'])
    assert.match(table, new RegExp(`${col} numeric\\(14, 2\\) NOT NULL DEFAULT 0`), col)
  assert.match(table, /file_size IS NULL OR file_size BETWEEN 1 AND 5242880/)
  assert.match(table, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(
    SQL,
    /CREATE UNIQUE INDEX sales_invoices_number_unique\s+ON public\.sales_invoices \(upper\(btrim\(invoice_number\)\)\);/,
  )
  assert.match(
    SQL,
    /CREATE TRIGGER sales_invoices_updated_at\s+BEFORE UPDATE ON public\.sales_invoices\s+FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\);/,
  )
})

test('the lines: one invoice per month record, a frozen snapshot', () => {
  const table = between('CREATE TABLE public.sales_invoice_lines (', '\n);')
  assert.match(table, /invoice_id uuid NOT NULL REFERENCES public\.sales_invoices\(id\) ON DELETE CASCADE/)
  assert.match(
    table,
    /card_month_id uuid NOT NULL REFERENCES public\.equipment_card_months\(id\) ON DELETE RESTRICT\s+CONSTRAINT sales_invoice_lines_card_month_key UNIQUE/,
  )
  for (const col of [
    'price numeric(12, 2) NOT NULL',
    'rate_unit text',
    'standard_hours integer',
    'additional_mode text',
    'additional_pct numeric(6, 2)',
    'additional_amount numeric(12, 2)',
    'amount_basic numeric(14, 2) NOT NULL',
    'amount_additional numeric(14, 2) NOT NULL DEFAULT 0',
  ])
    assert.ok(table.includes(col), col)
  assert.match(table, /CHECK \(amount = amount_basic \+ amount_additional\)/)
  // Never updated: created_at only.
  assert.doesNotMatch(table, /updated_at/)
})

test('read by sales.view or purchasing.view, written by no client', () => {
  for (const t of ['sales_invoices', 'sales_invoice_lines']) {
    assert.match(SQL, new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY;`))
    assert.match(
      SQL,
      new RegExp(
        `CREATE POLICY select_${t} ON public\\.${t}\\s+FOR SELECT TO authenticated\\s+USING \\(\\(SELECT public\\.has_permission\\('sales\\.view'\\)\\) OR \\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\);`,
      ),
    )
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${t} FROM PUBLIC, anon, authenticated;`))
    assert.match(SQL, new RegExp(`GRANT SELECT ON public\\.${t} TO authenticated;`))
    assert.doesNotMatch(SQL, new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*${t}`))
  }
  // Table policies are SELECT only (the three storage ones aside).
  const policies = SQL.match(/CREATE POLICY [^\n]+\n[^\n]+/g) ?? []
  for (const p of policies.filter((p) => !p.includes('storage.objects')))
    assert.match(p, /FOR SELECT/)
})

test('the card events keep every earlier type and gain the invoice', () => {
  const check = between('ADD CONSTRAINT equipment_card_events_type_check CHECK (', ');')
  for (const type of [
    'month_recorded', 'month_updated', 'month_deleted',
    'client_price_changed', 'pricing_approved', 'pricing_returned',
    'card_ended', 'card_reopened',
    'month_submitted', 'month_approved', 'month_returned',
    'month_held', 'month_released', 'standard_hours_changed',
    'month_invoiced', 'month_uninvoiced',
  ])
    assert.ok(check.includes(`'${type}'`), type)
})

test('every callable writer: definer, fixed search_path, sales.manage first, granted', () => {
  const callable = {
    create_sales_invoice: 'uuid, text, date, uuid[], jsonb',
    update_sales_invoice: 'uuid, text, date',
    add_sales_invoice_months: 'uuid, uuid[]',
    remove_sales_invoice_months: 'uuid, uuid[]',
    delete_sales_invoice: 'uuid',
    set_sales_invoice_file: 'uuid, text, text, integer, text',
  }
  for (const [name, args] of Object.entries(callable)) {
    const body = fn(name)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/, name)
    const begin = body.indexOf('BEGIN\n')
    assert.ok(begin > 0, name)
    assert.match(body.slice(begin), /^BEGIN\n  PERFORM public\.assert_sales_manage\(\);/, name)
    const sig = args.replace(/[[\]]/g, '\\$&')
    assert.match(
      SQL,
      new RegExp(
        `REVOKE ALL ON FUNCTION public\\.${name}\\(${sig}\\) FROM PUBLIC, anon;\\s+GRANT EXECUTE ON FUNCTION public\\.${name}\\(${sig}\\) TO authenticated;`,
      ),
      name,
    )
    assert.match(SQL, new RegExp(`COMMENT ON FUNCTION public\\.${name}\\(${sig}\\) IS\\s+'0236:`), name)
  }
  // The internal helpers are executable by nobody.
  for (const sig of [
    'sales_invoice_refresh_totals(uuid)',
    'sales_invoice_attach_months(uuid, uuid[])',
    'sales_invoice_clean_number(text)',
    'sales_invoice_detach_months(uuid, uuid[], text)',
  ])
    assert.ok(
      SQL.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`),
      sig,
    )
  assert.doesNotMatch(SQL, /GRANT EXECUTE ON FUNCTION public\.sales_invoice_(refresh_totals|attach_months|clean_number|detach_months)/)
})

test('attach: the checks in order, the cards locked before the months, the frozen line', () => {
  const body = fn('sales_invoice_attach_months')
  const order = [
    "RAISE EXCEPTION 'invalid_items'",
    "RAISE EXCEPTION 'card_month_not_found'",
    'FROM public.equipment_cards c',
    'FROM public.equipment_card_months m\n    WHERE m.id = ANY (p_month_ids)\n    ORDER BY m.equipment_card_id, m.month\n    FOR UPDATE',
    "RAISE EXCEPTION 'sales_invoice_company_mismatch'",
    "RAISE EXCEPTION 'card_month_already_invoiced'",
    "RAISE EXCEPTION 'card_month_not_ready'",
    'PERFORM public.release_card_month_hold(',
    'FROM public.sales_card_months s WHERE s.id = v_month.id',
    "RAISE EXCEPTION 'card_month_unpriced'",
    "RAISE EXCEPTION 'additional_shift_pct_missing'",
    'INSERT INTO public.sales_invoice_lines',
    "SET status = 'invoiced'",
    "'month_invoiced'",
  ].map((part) => body.indexOf(part))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  // Only a ready month.
  assert.match(body, /IF v_month\.status <> 'ready' THEN/)
  // The amounts are 0235's dues of the moment, never typed.
  assert.match(body, /v_row\.client_due_basic, COALESCE\(v_row\.client_due_additional, 0\),\s+v_row\.client_due_basic \+ COALESCE\(v_row\.client_due_additional, 0\),/)
  assert.match(body, /v_row\.effective_client_price_unit, v_row\.effective_client_price, v_row\.client_price_source,\s+v_row\.effective_standard_hours,/)
  assert.match(body, /v_row\.client_additional_mode, v_row\.client_additional_pct, v_row\.client_additional_amount,/)
})

test('create: company, number taken, date, the units left out held through hold_card_month', () => {
  const body = fn('create_sales_invoice')
  assert.match(body, /p_holds jsonb DEFAULT '\[\]'::jsonb\s+\)\s+RETURNS uuid/)
  for (const token of [
    'invalid_company',
    'invalid_invoice_date',
    'invalid_items',
    'sales_invoice_number_taken',
    'sales_invoice_company_mismatch',
    'invalid_card',
  ])
    assert.ok(body.includes(`RAISE EXCEPTION '${token}'`), token)
  assert.match(body, /v_number := public\.sales_invoice_clean_number\(p_invoice_number\);/)
  assert.match(body, /EXCEPTION WHEN unique_violation THEN\s+RAISE EXCEPTION 'sales_invoice_number_taken'\s+USING ERRCODE = '23505'/)
  const order = [
    'INSERT INTO public.sales_invoices',
    'PERFORM public.sales_invoice_attach_months(v_id, p_month_ids);',
    'PERFORM public.hold_card_month(v_card_id, v_month, v_reason_id, v_hold ->> \'note\');',
    'PERFORM public.sales_invoice_refresh_totals(v_id);',
  ].map((part) => body.indexOf(part))
  assert.ok(order.every((at) => at > 0), JSON.stringify(order))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
})

test('totals: the sum of the lines, VAT rounded on it', () => {
  const body = fn('sales_invoice_refresh_totals')
  assert.match(body, /SELECT COALESCE\(sum\(l\.amount\), 0\) INTO v_subtotal/)
  assert.match(body, /vat_amount = round\(v_subtotal \* i\.vat_rate \/ 100, 2\),/)
  assert.match(body, /total = v_subtotal \+ round\(v_subtotal \* i\.vat_rate \/ 100, 2\)/)
  for (const name of ['create_sales_invoice', 'add_sales_invoice_months', 'remove_sales_invoice_months'])
    assert.match(fn(name), /PERFORM public\.sales_invoice_refresh_totals\(/, name)
})

test('remove and delete: the months back to ready, never an empty invoice', () => {
  const detach = fn('sales_invoice_detach_months')
  assert.match(detach, /DELETE FROM public\.sales_invoice_lines l\s+WHERE l\.invoice_id = p_invoice_id AND l\.card_month_id = ANY \(p_month_ids\)\s+RETURNING l\.\*/)
  assert.match(detach, /SET status = 'ready'\s+WHERE m\.id = v_line\.card_month_id AND m\.status = 'invoiced';/)
  assert.match(detach, /'month_uninvoiced'/)
  assert.ok(detach.indexOf('FROM public.equipment_cards c') < detach.indexOf('FROM public.equipment_card_months m'))
  const remove = fn('remove_sales_invoice_months')
  assert.match(remove, /RAISE EXCEPTION 'card_month_not_on_invoice'/)
  assert.match(remove, /IF v_on = v_total THEN\s+RAISE EXCEPTION 'sales_invoice_empty'/)
  assert.match(remove, /public\.sales_invoice_detach_months\(p_invoice_id, p_month_ids, 'removed'\)/)
  const del = fn('delete_sales_invoice')
  assert.match(del, /RETURNS text/)
  assert.match(del, /public\.sales_invoice_detach_months\(p_invoice_id, v_ids, 'invoice_deleted'\)/)
  assert.ok(del.indexOf('sales_invoice_detach_months') < del.indexOf('DELETE FROM public.sales_invoices'))
  assert.match(del, /RETURN v_old\.file_path;/)
})

test('the file: <invoice id>/<file>, PDF or image up to 5 MB, a private bucket', () => {
  const body = fn('set_sales_invoice_file')
  assert.match(body, /v_parts\[1\] <> p_invoice_id::text/)
  assert.match(body, /p_size > 5242880/)
  assert.match(body, /RAISE EXCEPTION 'invalid_file'/)
  const bucket = between('INSERT INTO storage.buckets', ';')
  assert.match(bucket, /'sales-invoices',\s+'sales-invoices',\s+false,\s+5242880,/)
  assert.match(bucket, /SET public = false/)
  for (const [kind, rule] of [
    ['select', 'can_read_sales_invoice_object'],
    ['insert', 'can_upload_sales_invoice_object'],
    ['delete', 'can_delete_sales_invoice_object'],
  ]) {
    const policy = between(`CREATE POLICY ${kind}_sales_invoices_objects ON storage.objects`, ');')
    assert.match(policy, /bucket_id = 'sales-invoices'/)
    assert.ok(policy.includes(`public.${rule}(name)`), kind)
  }
  assert.match(fn('can_upload_sales_invoice_object'), /public\.has_permission\('sales\.manage'\)/)
  assert.match(
    between('CREATE FUNCTION public.can_delete_sales_invoice_object(', '$$;'),
    /NOT EXISTS \(SELECT 1 FROM public\.sales_invoices i WHERE i\.file_path = p_name\)/,
  )
})

test('the list view runs as the caller', () => {
  const view = between('CREATE VIEW public.sales_invoice_list', ';')
  assert.match(view, /WITH \(security_invoker = true\)/)
  for (const col of ['units', 'projects', 'month_from', 'month_to', 'months', 'created_by_name', 'updated_at'])
    assert.ok(view.includes(col), col)
  assert.match(SQL, /REVOKE ALL ON public\.sales_invoice_list FROM PUBLIC, anon;\s+GRANT SELECT ON public\.sales_invoice_list TO authenticated;/)
})

test('the lines link to the unit, company, project and contract', () => {
  const table = between('CREATE TABLE public.sales_invoice_lines (', '\n);')
  assert.match(table, /equipment_id uuid NOT NULL REFERENCES public\.equipment\(id\) ON DELETE RESTRICT/)
  assert.match(table, /company_id uuid NOT NULL REFERENCES public\.companies\(id\) ON DELETE RESTRICT/)
  assert.match(table, /project_id uuid NOT NULL REFERENCES public\.projects\(id\) ON DELETE RESTRICT/)
  assert.match(table, /client_po_id uuid REFERENCES public\.client_pos\(id\) ON DELETE SET NULL/)
})

test('the list filters and the figures over it', () => {
  const view = between('CREATE VIEW public.sales_invoice_list', ';')
  assert.match(view, /COALESCE\(s\.project_ids, '\{\}'::uuid\[\]\) AS project_ids/)
  assert.match(view, /COALESCE\(s\.month_list, '\{\}'::date\[\]\) AS month_list/)
  const summary = between('CREATE FUNCTION public.sales_invoice_summary()', '$$;')
  assert.match(summary, /SECURITY INVOKER\s+SET search_path = public, pg_temp/)
  for (const col of ['ready_units', 'ready_projects', 'held_units', 'invoiced_month_subtotal', 'invoiced_month_invoices'])
    assert.ok(summary.includes(col), col)
  // Saudi month for «مفوتر هذا الشهر».
  assert.match(summary, /date_trunc\('month', now\(\) AT TIME ZONE 'Asia\/Riyadh'\)/)
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.sales_invoice_summary\(\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.sales_invoice_summary\(\) TO authenticated;/,
  )
})
