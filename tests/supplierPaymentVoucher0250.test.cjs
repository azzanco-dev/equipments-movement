const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0250 (owner 2026-12-16, «اعتمد النموذج الثاني»: the sheet
// «مستخلص السداد» of a paid supplier invoice, its number read as
// MS-2026-0001): supplier_invoices.voucher_number, given by the first
// payment and kept for ever, a counter per year, the list view's trailing
// column and the backfill. Static checks on the migration text. APPLIED on
// production on 2026-12-16 by the lead (the owner's «طيب طبق المايقراشن»);
// the number is hidden on the sheet for now (SHOW_VOUCHER_NUMBER).

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')
const FILE = '20261216100000_0250_supplier_payment_voucher_number.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)
const squash = (s) => strip(s).replace(/\s+/g, ' ').trim()
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)
const M0246 = '20261215100000_0246_supplier_invoice_payment.sql'

function fn(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${name} is there`)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}

function view(code) {
  const from = code.indexOf('CREATE OR REPLACE VIEW public.supplier_invoice_list')
  assert.ok(from >= 0)
  return code.slice(from, code.indexOf(';', from) + 1)
}

test('0250 is the single 0250 migration, after 0249, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0250_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261215180000_0249_supplier_dues_summary.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // The header as written; the file is applied (2026-12-16) and never edited.
  assert.match(SQL, /Written 2026-12-16, NOT applied/)
  assert.ok(SQL.includes('اعتمد النموذج الثاني'))
})

test('the number: a unique text column with the MS-<year>-<4 digits or more> shape, no default', () => {
  assert.match(
    squash(SQL),
    /ALTER TABLE public\.supplier_invoices ADD COLUMN voucher_number text CONSTRAINT supplier_invoices_voucher_number_key UNIQUE CONSTRAINT supplier_invoices_voucher_number_check CHECK \(voucher_number IS NULL OR voucher_number ~ '\^MS-\[0-9\]\{4\}-\[0-9\]\{4,\}\$'\);/,
  )
  const shape = /^MS-[0-9]{4}-[0-9]{4,}$/
  for (const ok of ['MS-2026-0001', 'MS-2027-0042', 'MS-2026-12345']) assert.match(ok, shape)
  for (const bad of ['MS-2026-001', 'MS-26-0001', 'ms-2026-0001', 'MS-2026-0001 ']) assert.doesNotMatch(bad, shape)
})

test('the counter: one row per year, created_at only, RLS on, no grant', () => {
  const table = squash(CODE.slice(CODE.indexOf('CREATE TABLE public.supplier_payment_voucher_counters'), CODE.indexOf(');', CODE.indexOf('CREATE TABLE')) + 2))
  assert.match(table, /year integer PRIMARY KEY/)
  assert.match(table, /last_number integer NOT NULL/)
  assert.match(table, /created_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.doesNotMatch(table, /updated_at/)
  assert.ok(CODE.includes('ALTER TABLE public.supplier_payment_voucher_counters ENABLE ROW LEVEL SECURITY;'))
  assert.ok(CODE.includes('REVOKE ALL ON public.supplier_payment_voucher_counters FROM PUBLIC, anon, authenticated;'))
  assert.doesNotMatch(CODE, /GRANT [A-Z, ]+ ON public\.supplier_payment_voucher_counters/)
  assert.doesNotMatch(CODE, /CREATE POLICY/)
})

test('next_supplier_payment_voucher_number: definer, fixed search_path, serialised, never reused, callable by no client', () => {
  const def = fn(CODE, 'next_supplier_payment_voucher_number')
  assert.match(def, /RETURNS text\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$/)
  // The year's row lock: an upsert that only grows the counter.
  assert.match(squash(def), /INSERT INTO public\.supplier_payment_voucher_counters AS c \(year, last_number\) VALUES \(p_year, 1\) ON CONFLICT \(year\) DO UPDATE SET last_number = c\.last_number \+ 1 RETURNING c\.last_number INTO v_number;/)
  assert.doesNotMatch(def, /\bmax\(/i)
  // lpad would cut a fifth digit: it pads only below 10000.
  assert.match(squash(def), /CASE WHEN v_number < 10000 THEN lpad\(v_number::text, 4, '0'\) ELSE v_number::text END/)
  assert.ok(CODE.includes('REVOKE ALL ON FUNCTION public.next_supplier_payment_voucher_number(integer) FROM PUBLIC, anon, authenticated;'))
  assert.doesNotMatch(CODE, /GRANT EXECUTE ON FUNCTION public\.next_supplier_payment_voucher_number/)
})

test('set_supplier_invoice_paid is the 0246 body plus the number, same signature and privileges', () => {
  const before = fn(strip(read(M0246)), 'set_supplier_invoice_paid').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
  const now = fn(CODE, 'set_supplier_invoice_paid')
  const added = L(now).filter((x) => !L(before).includes(x))
  assert.deepEqual(added, [
    'SET payment_status = \'paid\', paid_on = p_paid_on, paid_at = now(), paid_by = auth.uid(),',
    'voucher_number = COALESCE(',
    'v_old.voucher_number,',
    'public.next_supplier_payment_voucher_number(extract(year FROM p_paid_on)::integer)',
  ])
  const removed = L(before).filter((x) => !L(now).includes(x))
  assert.deepEqual(removed, ["SET payment_status = 'paid', paid_on = p_paid_on, paid_at = now(), paid_by = auth.uid()"])
  // Same head, same tokens, same event.
  assert.match(now, /^CREATE OR REPLACE FUNCTION public\.set_supplier_invoice_paid\(\n  p_invoice_id uuid,\n  p_paid_on date\n\)\nRETURNS void\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$/)
  for (const token of ['supplier_invoice_not_found', 'supplier_invoice_already_paid', 'supplier_invoice_on_hold', 'invalid_payment_date', "'payment_paid'", 'FOR UPDATE', 'assert_purchasing_manage'])
    assert.ok(now.includes(token), token)
  assert.ok(CODE.includes('REVOKE ALL ON FUNCTION public.set_supplier_invoice_paid(uuid, date) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public.set_supplier_invoice_paid(uuid, date) TO authenticated;'))
  // Nothing else of the payment area is recreated: undo keeps the number.
  for (const other of ['undo_supplier_invoice_paid', 'set_supplier_invoice_hold', 'release_supplier_invoice_hold', 'guard_supplier_invoice_paid', 'record_supplier_invoice_event'])
    assert.doesNotMatch(CODE, new RegExp(`FUNCTION public\\.${other}\\(`), other)
  assert.doesNotMatch(CODE, /voucher_number = NULL/)
})

test('supplier_invoice_list: the 0246 columns in order, then voucher_number last', () => {
  const before = view(strip(read(M0246)))
  const now = view(CODE)
  const select = (v) => {
    const t = squash(v)
    return t.slice(t.indexOf('SELECT') + 7, t.indexOf(' FROM public.supplier_invoices i'))
  }
  assert.equal(select(now), `${select(before)}, i.voucher_number`)
  // The joins are unchanged.
  const tail = (v) => {
    const t = squash(v)
    return t.slice(t.indexOf(' FROM public.supplier_invoices i'))
  }
  assert.equal(tail(now), tail(before))
  assert.match(now, /WITH \(security_invoker = true\)/)
})

test('the backfill: paid invoices without a number, by paid_at then id, updated_at kept', () => {
  const off = CODE.indexOf('ALTER TABLE public.supplier_invoices DISABLE TRIGGER supplier_invoices_updated_at;')
  const on = CODE.indexOf('ALTER TABLE public.supplier_invoices ENABLE TRIGGER supplier_invoices_updated_at;')
  assert.ok(off > 0 && on > off)
  const block = squash(CODE.slice(off, on))
  assert.match(block, /WHERE i\.payment_status = 'paid' AND i\.voucher_number IS NULL ORDER BY i\.paid_at, i\.id FOR UPDATE/)
  assert.match(block, /SET voucher_number = public\.next_supplier_payment_voucher_number\( extract\(year FROM v_invoice\.paid_on\)::integer \)/)
  // The only UPDATEs: the payment writer and the backfill.
  assert.equal((CODE.match(/\bUPDATE public\.supplier_invoices\b/g) || []).length, 2)
  assert.doesNotMatch(CODE, /updated_at\s*=/)
})

test('no SET clause on a sql reader; every definer has the fixed search_path', () => {
  assert.doesNotMatch(CODE, /LANGUAGE sql/)
  const definers = CODE.match(/SECURITY DEFINER\n(SET search_path = public, pg_temp)?/g) || []
  assert.equal(definers.length, 2)
  for (const d of definers) assert.match(d, /SET search_path = public, pg_temp/)
})
