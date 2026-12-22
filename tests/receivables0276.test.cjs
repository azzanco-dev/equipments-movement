const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0276: «مديونيات العملاء» (owner, Figma 2026-12-20 .. 22, the go
// to build 2026-12-22). Source checks only: the three keys and the role
// «مسؤول التحصيل», row level security on every table with no client write
// path, definer functions with the fixed search_path and the right grants,
// and the rules the owner set held in the database: one opening balance per
// client + project and one without a project, a typed invoice number once
// per client, a payment's shares equal to its amount and never above an
// item's remaining, a voided payment never deleted, a paid item never
// deleted or shrunk below what is paid.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223100000_0276_receivables.sql'
const SQL = fs
  .readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
  .replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')

const TABLES = [
  'receivable_opening_balances',
  'receivable_items',
  'receivable_payments',
  'receivable_payment_allocations',
  'receivable_events',
]

const CLIENT_FUNCTIONS = {
  save_receivable_invoice: 'uuid, uuid, uuid, text, date, date, numeric, numeric, text',
  delete_receivable_invoice: 'uuid',
  set_receivable_invoice_file: 'uuid, text, text, integer, text',
  save_receivable_opening_balance: 'uuid, uuid, uuid, date, numeric, text, jsonb',
  delete_receivable_opening_balance: 'uuid',
  set_receivable_balance_file: 'uuid, text, text, integer, text',
  record_receivable_payment: 'uuid, uuid, numeric, date, text, text, text, jsonb',
  void_receivable_payment: 'uuid, text',
  set_receivable_payment_file: 'uuid, text, text, integer, text',
  can_upload_receivable_object: 'text',
  can_read_receivable_object: 'text',
  can_delete_receivable_object: 'text',
}

const INTERNAL_FUNCTIONS = {
  assert_receivables_payments: '',
  assert_receivables_manage: '',
  receivable_item_paid: 'uuid',
  receivable_items_guard: '',
  receivable_sync_sales_invoice: 'uuid',
  receivable_sales_invoice_changed: '',
  receivable_clean_note: 'text',
  receivable_assert_number_free: 'uuid, text, uuid',
  receivable_work_month: 'date',
  receivable_check_file: 'text, uuid, text, text, integer, text',
  receivable_object_writer: 'text',
}

function functionBody(name) {
  const start = CODE.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, `${name} is created`)
  const open = CODE.indexOf('$$', start)
  const close = CODE.indexOf('$$', open + 2)
  return { head: CODE.slice(start, open), body: CODE.slice(open + 2, close) }
}

test('0276 sorts after 0275 and adds the three keys, the role and their grants', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf('20261222130000_0275_admin_category_types.sql'))
  assert.ok(!SQL.includes('\r'))

  for (const key of ['receivables.view', 'receivables.payments', 'receivables.manage']) {
    assert.match(FLAT, new RegExp(`\\('${key.replace('.', '\\.')}', 'receivables',`), key)
  }
  assert.match(FLAT, /'receivables\.payments', 'receivables',[^)]*ARRAY\['receivables\.view'\]/)
  assert.match(FLAT, /'receivables\.manage', 'receivables',[^)]*ARRAY\['receivables\.view'\]/)
  assert.match(FLAT, /INSERT INTO public\.roles [^;]*'collector', 'مسؤول التحصيل'/)

  // The admin holds all three (its roles page is read-only), the collector
  // view and payments only, sales all three.
  for (const key of ['receivables.view', 'receivables.payments', 'receivables.manage']) {
    assert.ok(FLAT.includes(`('admin', '${key}', NULL)`), `admin ${key}`)
  }
  assert.ok(FLAT.includes("('collector', 'receivables.view', NULL)"))
  assert.ok(FLAT.includes("('collector', 'receivables.payments', NULL)"))
  assert.ok(!FLAT.includes("('collector', 'receivables.manage'"))
  assert.match(FLAT, /WHERE r\.key = 'sales' ON CONFLICT \(role_key, permission_key\) DO NOTHING/)

  // No hamza in the new Arabic copy of the catalogue.
  const catalogue = SQL.slice(SQL.indexOf('INSERT INTO public.permissions'), SQL.indexOf('CREATE FUNCTION'))
  assert.ok(!/[أإآ]/.test(catalogue))
})

test('0276 tables: updated_at, RLS read by receivables.view, no client write', () => {
  for (const table of TABLES) {
    assert.ok(FLAT.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`), table)
    assert.match(
      FLAT,
      new RegExp(`ON public\\.${table} FOR SELECT TO authenticated USING \\(\\(SELECT public\\.has_permission\\('receivables\\.view'\\)\\)\\)`),
      `${table} read`,
    )
    assert.ok(FLAT.includes(`REVOKE ALL ON public.${table} FROM PUBLIC, anon, authenticated;`), `${table} revoke`)
    assert.ok(FLAT.includes(`GRANT SELECT ON public.${table} TO authenticated;`), `${table} select`)
    assert.doesNotMatch(FLAT, new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]* ON public\\.${table}\\b`))
  }
  // Editable tables carry updated_at with the trigger; the allocations (a
  // link table) and the events (append-only) keep created_at only.
  for (const table of ['receivable_opening_balances', 'receivable_items', 'receivable_payments']) {
    assert.match(FLAT, new RegExp(`CREATE TRIGGER ${table}_updated_at BEFORE UPDATE ON public\\.${table} FOR EACH ROW EXECUTE FUNCTION public\\.update_updated_at\\(\\)`))
  }
  for (const table of ['receivable_payment_allocations', 'receivable_events']) {
    const def = FLAT.slice(FLAT.indexOf(`CREATE TABLE public.${table}`))
    assert.ok(!def.slice(0, def.indexOf(');')).includes('updated_at'), table)
  }
})

test('0276 uniqueness: one balance per client + project and one without, a typed number once per client', () => {
  assert.match(FLAT, /CREATE UNIQUE INDEX receivable_opening_balances_project_unique ON public\.receivable_opening_balances \(company_id, project_id\) WHERE project_id IS NOT NULL/)
  assert.match(FLAT, /CREATE UNIQUE INDEX receivable_opening_balances_no_project_unique ON public\.receivable_opening_balances \(company_id\) WHERE project_id IS NULL/)
  assert.match(FLAT, /CREATE UNIQUE INDEX receivable_items_old_number_unique ON public\.receivable_items \(company_id, upper\(btrim\(invoice_number\)\)\) WHERE kind = 'old'/)
  assert.match(FLAT, /CREATE UNIQUE INDEX receivable_items_sales_project_unique ON public\.receivable_items \(sales_invoice_id, project_id\) WHERE kind = 'sales'/)
  assert.match(FLAT, /CREATE UNIQUE INDEX receivable_items_balance_unique ON public\.receivable_items \(opening_balance_id\) WHERE kind = 'balance'/)
  assert.match(FLAT, /CONSTRAINT receivable_payment_allocations_unique UNIQUE \(payment_id, item_id\)/)
  // A standalone typed invoice needs its project; one listed under a balance
  // takes the balance's (which may be «بدون مشروع»).
  assert.match(FLAT, /kind = 'old' AND sales_invoice_id IS NULL AND invoice_number IS NOT NULL AND total > 0 AND \(opening_balance_id IS NOT NULL OR project_id IS NOT NULL\)/)
  assert.match(FLAT, /method IN \('transfer', 'cheque', 'cash'\)/)
  assert.match(FLAT, /status IN \('posted', 'voided'\)/)
})

test('0276 functions: definer, fixed search_path, grants', () => {
  for (const [name, args] of Object.entries(CLIENT_FUNCTIONS)) {
    const { head } = functionBody(name)
    assert.ok(head.includes('SECURITY DEFINER'), `${name} definer`)
    assert.ok(head.includes('SET search_path = public, pg_temp'), `${name} search_path`)
    assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon;`), `${name} revoke`)
    assert.ok(FLAT.includes(`GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`), `${name} grant`)
  }
  for (const [name, args] of Object.entries(INTERNAL_FUNCTIONS)) {
    const { head } = functionBody(name)
    assert.ok(head.includes('SET search_path = public, pg_temp'), `${name} search_path`)
    assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon, authenticated;`), `${name} internal`)
    assert.ok(!FLAT.includes(`GRANT EXECUTE ON FUNCTION public.${name}(`), `${name} not granted`)
  }
})

test('0276 writers check their key', () => {
  for (const name of ['save_receivable_invoice', 'delete_receivable_invoice', 'set_receivable_invoice_file',
    'save_receivable_opening_balance', 'delete_receivable_opening_balance', 'set_receivable_balance_file']) {
    assert.ok(functionBody(name).body.includes('PERFORM public.assert_receivables_manage();'), name)
  }
  for (const name of ['record_receivable_payment', 'void_receivable_payment', 'set_receivable_payment_file']) {
    assert.ok(functionBody(name).body.includes('PERFORM public.assert_receivables_payments();'), name)
  }
  assert.match(functionBody('assert_receivables_manage').body, /has_permission\('receivables\.manage'\)/)
  assert.match(functionBody('assert_receivables_payments').body, /has_permission\('receivables\.payments'\)/)
})

test('0276 payment: shares equal the amount, none above the remaining, one client + project, items locked in id order', () => {
  const { body } = functionBody('record_receivable_payment')
  const flat = body.replace(/\s+/g, ' ')
  assert.ok(flat.includes("RAISE EXCEPTION 'allocations_not_equal'"))
  assert.ok(flat.includes('IF v_sum <> v_amount THEN'))
  assert.ok(flat.includes("RAISE EXCEPTION 'allocation_exceeds_remaining'"))
  assert.ok(flat.includes('IF v_share > v_item.total - public.receivable_item_paid(v_item.id) THEN'))
  assert.ok(flat.includes("RAISE EXCEPTION 'allocation_item_mismatch'"))
  assert.ok(flat.includes('v_item.project_id IS DISTINCT FROM p_project_id'))
  assert.match(flat, /WHERE r\.id = ANY \(v_ids\) ORDER BY r\.id FOR UPDATE/)
  assert.ok(flat.includes('p_paid_on > public.saudi_today()'))
  // A voided payment stays, with its reason; nothing deletes a payment.
  assert.ok(!/DELETE FROM public\.receivable_payments\b/.test(CODE))
  assert.ok(!/DELETE FROM public\.receivable_payment_allocations\b/.test(CODE))
  const voidBody = functionBody('void_receivable_payment').body.replace(/\s+/g, ' ')
  assert.ok(voidBody.includes("SET status = 'voided', void_reason = v_reason"))
  assert.ok(voidBody.includes("RAISE EXCEPTION 'reason_required'"))
  assert.ok(voidBody.includes("RAISE EXCEPTION 'payment_already_voided'"))
  // Only posted shares count.
  assert.match(functionBody('receivable_item_paid').body, /p\.status = 'posted'/)
})

test('0276 guard: a paid item is never deleted, moved or shrunk below what is paid', () => {
  const { body } = functionBody('receivable_items_guard')
  assert.ok(body.includes("RAISE EXCEPTION 'receivable_item_has_payments'"))
  assert.ok(body.includes("RAISE EXCEPTION 'receivable_below_paid'"))
  assert.ok(body.includes('IF NEW.total < v_paid THEN'))
  assert.match(FLAT, /CREATE TRIGGER receivable_items_guard BEFORE UPDATE OF total, company_id, project_id OR DELETE ON public\.receivable_items FOR EACH ROW EXECUTE FUNCTION public\.receivable_items_guard\(\)/)
})

test('0276 opening balance: breakdown at most the amount, the rest its own item', () => {
  const { body } = functionBody('save_receivable_opening_balance')
  const flat = body.replace(/\s+/g, ' ')
  assert.ok(flat.includes("RAISE EXCEPTION 'breakdown_exceeds_balance'"))
  assert.ok(flat.includes('IF v_sum > v_amount THEN'))
  assert.ok(flat.includes("RAISE EXCEPTION 'receivable_balance_exists'"))
  assert.ok(flat.includes("RAISE EXCEPTION 'duplicate_invoice_number'"))
  assert.ok(flat.includes('total = v_amount - v_sum'))
  assert.ok(flat.includes("'balance', p_company_id, p_project_id, v_id, p_balance_date, v_amount - v_sum"))
  // The project is optional: only a given one is checked.
  assert.ok(flat.includes('IF p_project_id IS NOT NULL AND NOT EXISTS'))
  // A typed invoice needs a project and its number is free for the client.
  const inv = functionBody('save_receivable_invoice').body.replace(/\s+/g, ' ')
  assert.ok(inv.includes("IF p_project_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN RAISE EXCEPTION 'invalid_project'"))
  assert.ok(inv.includes('PERFORM public.receivable_assert_number_free(p_company_id, v_number, p_id);'))
  assert.ok(inv.includes('p_issue_date > public.saudi_today()'))
})

test('0276 sales invoices: the trigger keeps one item per project and backfills', () => {
  assert.match(FLAT, /CREATE TRIGGER sales_invoices_receivables AFTER INSERT OR UPDATE ON public\.sales_invoices FOR EACH ROW EXECUTE FUNCTION public\.receivable_sales_invoice_changed\(\)/)
  const { body } = functionBody('receivable_sync_sales_invoice')
  const flat = body.replace(/\s+/g, ' ')
  assert.ok(flat.includes('GROUP BY l.project_id'))
  assert.ok(flat.includes('round(sum(l.amount) * v_inv.vat_rate / 100, 2)'))
  // The halalas of the rounding go to the largest share, so the items add up
  // to the invoice total.
  assert.ok(flat.includes('CASE WHEN v_row.rn = 1 THEN v_inv.vat_amount - v_vat_sum ELSE 0 END'))
  assert.match(FLAT, /DO \$\$ DECLARE v_id uuid; BEGIN FOR v_id IN SELECT i\.id FROM public\.sales_invoices i ORDER BY i\.created_at, i\.id LOOP PERFORM public\.receivable_sync_sales_invoice\(v_id\);/)
  // The sales invoice functions themselves are not redefined.
  for (const name of ['create_sales_invoice', 'update_sales_invoice', 'delete_sales_invoice', 'sales_invoice_refresh_totals']) {
    assert.ok(!FLAT.includes(`FUNCTION public.${name}(`), name)
  }
})

test('0276 bucket: private, 20 MB, the access follows the keys', () => {
  assert.match(FLAT, /INSERT INTO storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\) VALUES \( 'receivables', 'receivables', false, 20971520,/)
  for (const [policy, op, fn] of [
    ['select_receivables_objects', 'SELECT', 'can_read_receivable_object'],
    ['insert_receivables_objects', 'INSERT', 'can_upload_receivable_object'],
    ['delete_receivables_objects', 'DELETE', 'can_delete_receivable_object'],
  ]) {
    assert.match(FLAT, new RegExp(`CREATE POLICY ${policy} ON storage\\.objects FOR ${op} TO authenticated (USING|WITH CHECK) \\( bucket_id = 'receivables' AND public\\.${fn}\\(name\\) \\)`), policy)
  }
  const writer = functionBody('receivable_object_writer').body
  assert.match(writer, /v_parts\[1\] IN \('invoice', 'balance'\) THEN\s+RETURN public\.has_permission\('receivables\.manage'\)/)
  assert.match(writer, /v_parts\[1\] = 'payment' THEN\s+RETURN public\.has_permission\('receivables\.payments'\)/)
  assert.ok(!/UPDATE ON storage\.objects|FOR UPDATE TO authenticated/.test(FLAT))
})

test('0276 tokens raised are the documented ones', () => {
  const raised = new Set([...CODE.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1]))
  const documented = SQL.slice(SQL.indexOf('-- Stable tokens:'), SQL.indexOf('-- READ-ONLY'))
  for (const token of raised) {
    assert.ok(documented.includes(token), `${token} documented`)
  }
})
