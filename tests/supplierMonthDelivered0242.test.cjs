const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0242: «تم التسليم» (owner 2026-12-13, «اخر عمود يكون تم التسليم,
// بحيث الموظف اذا ارسل يحط تم التسليم») — a follow-up mark of a unit-month on
// the supplier invoices' «بانتظار الفوترة»: a mark table (insert / delete,
// created_* only), read by purchasing.view, written by one narrow writer
// (purchasing.manage) that locks as 0239's attach, refuses a month that the
// «مستخلص» cannot print and freezes a month on a supplier invoice, and
// records the press and the undo in the card trail. Static checks on the
// migration text, no database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261213100000_0242_supplier_month_delivered.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')
const between = (head, end) => {
  const from = SQL.indexOf(head)
  assert.ok(from >= 0, head)
  const to = SQL.indexOf(end, from)
  assert.ok(to > from, end)
  return SQL.slice(from, to + end.length)
}
const WRITER = between('CREATE FUNCTION public.set_card_month_supplier_delivered(', '$$;')

test('0242 is one migration after 0241, LF only, forward only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0242_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0241_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  // No existing function or view is recreated; 0239 is not touched.
  assert.doesNotMatch(CODE, /CREATE OR REPLACE/)
  assert.doesNotMatch(CODE, /supplier_invoice_waiting_units\s*\(/)
  assert.equal((CODE.match(/CREATE FUNCTION/g) || []).length, 1)
  assert.equal((CODE.match(/CREATE TABLE/g) || []).length, 1)
})

test('the mark: one row per month record, created_* only, read by purchasing.view, no direct write', () => {
  const table = between('CREATE TABLE public.card_month_supplier_deliveries (', ');')
  assert.match(table, /card_month_id uuid PRIMARY KEY REFERENCES public\.equipment_card_months\(id\) ON DELETE CASCADE/)
  assert.match(table, /created_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL/)
  assert.match(table, /created_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.doesNotMatch(table, /updated_at/)
  assert.match(CODE, /ALTER TABLE public\.card_month_supplier_deliveries ENABLE ROW LEVEL SECURITY;/)
  assert.match(
    CODE,
    /CREATE POLICY select_card_month_supplier_deliveries ON public\.card_month_supplier_deliveries\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('purchasing\.view'\)\)\);/,
  )
  assert.equal((CODE.match(/CREATE POLICY/g) || []).length, 1)
  assert.match(CODE, /REVOKE ALL ON public\.card_month_supplier_deliveries FROM PUBLIC, anon, authenticated;/)
  assert.match(CODE, /GRANT SELECT ON public\.card_month_supplier_deliveries TO authenticated;/)
  assert.doesNotMatch(CODE, /GRANT (INSERT|UPDATE|DELETE|ALL)/)
})

test('the card events keep every type and gain the press and the undo', () => {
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
    'month_supplier_delivered', 'month_supplier_undelivered',
  ])
    assert.ok(check.includes(`'${type}'`), type)
  assert.equal((check.match(/'[a-z_]+'/g) || []).length, 24)
})

test('the writer: definer, fixed search_path, purchasing.manage, authenticated only', () => {
  assert.match(WRITER, /RETURNS integer\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(WRITER, /PERFORM public\.assert_purchasing_manage\(\);/)
  assert.ok(WRITER.indexOf('assert_purchasing_manage') < WRITER.indexOf('invalid_delivered'))
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.set_card_month_supplier_delivered\(uuid\[\], boolean\) FROM PUBLIC, anon;/)
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.set_card_month_supplier_delivered\(uuid\[\], boolean\) TO authenticated;/)
})

test('the writer checks its input and locks as 0239 does: the cards by id, then the months', () => {
  for (const token of ['invalid_delivered', 'invalid_items', 'card_month_not_found'])
    assert.ok(WRITER.includes(`'${token}'`), token)
  assert.match(WRITER, /cardinality\(p_month_ids\) > 500/)
  const cards = WRITER.indexOf('FROM public.equipment_cards c')
  const months = WRITER.indexOf('ORDER BY m.equipment_card_id, m.month')
  assert.ok(cards > 0 && months > cards)
  assert.match(WRITER.slice(cards, months), /ORDER BY c\.id\s+FOR UPDATE;/)
  assert.match(WRITER.slice(months), /^ORDER BY m\.equipment_card_id, m\.month\s+FOR UPDATE/)
})

test('a month on a supplier invoice is frozen both ways; setting asks a month the «مستخلص» prints', () => {
  const frozen = WRITER.indexOf("'card_month_supplier_invoiced'")
  const branch = WRITER.indexOf('IF p_delivered THEN')
  assert.ok(frozen > 0 && frozen < branch, 'checked before the set / remove branch')
  const set = WRITER.slice(branch, WRITER.indexOf('ELSE\n      -- Nothing to remove'))
  for (const token of ['card_month_owned', 'card_month_no_supplier_po', 'card_month_not_deliverable'])
    assert.ok(set.includes(`'${token}'`), token)
  assert.match(set, /public\.supplier_invoice_blocked_reason\(/)
  assert.match(set, /v_reason IS NOT NULL AND v_reason <> 'additional_missing'/)
  assert.match(set, /v_po\.is_internal OR v_po\.owner_class = 'alazani'/)
})

test('a repeat changes nothing; each change writes its event; no status is touched', () => {
  assert.match(WRITER, /CONTINUE WHEN v_mark\.card_month_id IS NOT NULL;/)
  assert.match(WRITER, /CONTINUE WHEN v_mark\.card_month_id IS NULL;/)
  assert.match(WRITER, /INSERT INTO public\.card_month_supplier_deliveries \(card_month_id, created_by\)\s+VALUES \(v_month\.id, auth\.uid\(\)\);/)
  assert.match(WRITER, /'month_supplier_delivered'/)
  assert.match(WRITER, /'month_supplier_undelivered'/)
  assert.match(WRITER, /'delivered_at', v_mark\.created_at/)
  assert.match(WRITER, /'delivered_by', v_mark\.created_by/)
  assert.doesNotMatch(WRITER, /UPDATE public\./)
  assert.doesNotMatch(WRITER, /\bstatus\s*=/)
})

test('no hamza alif in the new Arabic of the file', () => {
  assert.doesNotMatch(SQL, /[أإآ]/)
})
