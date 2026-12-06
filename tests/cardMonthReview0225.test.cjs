const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0225 (owner 2026-12-06, «نبغى نقفل … الساعات بنفس اللي في
// فيقما»): the review of a unit's month (draft → under review → ready), the
// holds «موقوف عن الفوترة», the month's standard hours per project, the
// additional shift in hours or days and the hub readers. The first hours
// screen keeps working: the old calls resolve and the views only gain
// trailing columns.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261206100000_0225_card_month_review.sql'
const SQL = read(FILE)
const M0185 = read('20261108100000_0185_price_units_days_card_end.sql')
const M0189 = read('20261111100000_0189_po_start_date_only.sql')

const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function fn(code, name) {
  const start = code.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, `${name} is there`)
  const open = code.indexOf('AS $$', start)
  return code.slice(start, code.indexOf('$$;', open) + 3)
}
function granted(sig) {
  const s = sig.replace(/[()[\]]/g, (c) => `\\${c}`)
  assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${s} IS`), `comment ${sig}`)
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${s}\\s+FROM PUBLIC, anon;`), `revoke ${sig}`)
  assert.match(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}\\s+TO authenticated;`), `grant ${sig}`)
}
function nobody(sig) {
  const s = sig.replace(/[()]/g, (c) => `\\${c}`)
  assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${s} IS`), `comment ${sig}`)
  assert.match(squash(CODE), new RegExp(`REVOKE ALL ON FUNCTION public\\.${s} FROM PUBLIC, anon, authenticated;`), `revoke ${sig}`)
  assert.doesNotMatch(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}`), `no grant ${sig}`)
}
/** The SELECT list of a view, from AS to FROM, as column names. */
function viewColumns(code, name) {
  const start = code.indexOf(`CREATE OR REPLACE VIEW public.${name}`)
  assert.ok(start >= 0, `${name} is re-created`)
  const sel = code.indexOf('SELECT', start)
  const from = code.indexOf('\nFROM ', sel)
  return code.slice(sel + 6, from)
}
function oldViewColumns(code, name) {
  const start = code.indexOf(`CREATE VIEW public.${name}`)
  assert.ok(start >= 0, `${name} in the old file`)
  const sel = code.indexOf('SELECT', start)
  const from = code.indexOf('\nFROM ', sel)
  return code.slice(sel + 6, from)
}

test('0225 is the single 0225 migration, after 0224, LF only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0225_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261205120000_0224_supplier_po_additional_shift.sql'))
  assert.doesNotMatch(SQL, /\r/)
})

test('the header records the frame, the lead decisions and the rollout', () => {
  assert.match(SQL, /379:10934/)
  assert.match(SQL, /the FRAME wins/)
  assert.match(SQL, /The LEAD's decisions, to be confirmed by the owner/)
  assert.match(SQL, /خليها نفس ماهي/)
  assert.match(SQL, /«ارفاق كرت التحضير» \(a file per project-month\) is NOT built/)
  assert.match(SQL, /Rollout: 0222, 0223, 0224 \(applied\), then 0225, then the stage 3 screens/)
})

test('the month record gains the review columns; old rows read under_review, new ones draft', () => {
  const s = squash(CODE)
  assert.match(s, /ADD COLUMN additional_hours numeric\(8, 2\)/)
  assert.match(s, /ADD COLUMN additional_days numeric\(5, 2\)/)
  assert.match(s, /ADD COLUMN standard_hours integer CONSTRAINT equipment_card_months_standard_hours_check CHECK \(standard_hours IS NULL OR \(standard_hours >= 1 AND standard_hours <= 744\)\)/)
  assert.match(s, /ADD COLUMN status text NOT NULL DEFAULT 'under_review' CONSTRAINT equipment_card_months_status_check CHECK \(status IN \('draft', 'under_review', 'ready', 'invoiced'\)\)/)
  assert.match(s, /ALTER COLUMN status SET DEFAULT 'draft'/)
  assert.match(s, /CHECK \(\(status IN \('ready', 'invoiced'\)\) = \(reviewed_at IS NOT NULL\)\)/)
  assert.match(s, /CREATE INDEX equipment_card_months_month_status_idx ON public\.equipment_card_months \(month, status\)/)
})

test('the backfill sets only standard_hours with the touch trigger disabled', () => {
  const dis = CODE.indexOf('DISABLE TRIGGER equipment_card_months_updated_at')
  const en = CODE.indexOf('ENABLE TRIGGER equipment_card_months_updated_at')
  assert.ok(dis > 0 && en > dis)
  const between = CODE.slice(dis, en)
  assert.equal((between.match(/UPDATE public\./g) || []).length, 1)
  assert.match(squash(between), /UPDATE public\.equipment_card_months m SET standard_hours = COALESCE\(/)
  assert.match(squash(between), /ORDER BY \(p\.status = 'open'\) DESC, p\.created_at DESC, p\.id DESC LIMIT 1 \), c\.standard_hours \)/)
  assert.doesNotMatch(between, /SET (hours|days|note|price)/)
  // No other UPDATE of stored figures outside the functions.
  const outside = CODE.split(/CREATE (?:OR REPLACE )?FUNCTION[\s\S]*?\$\$;/).join('')
  assert.equal((outside.match(/^UPDATE /gm) || []).length, 1)
})

test('the three new tables: updated_at triggers, RLS by sales.view or purchasing.view, seeded reasons', () => {
  const s = squash(CODE)
  for (const table of ['billing_hold_reasons', 'equipment_card_month_holds', 'project_month_standard_hours']) {
    assert.match(s, new RegExp(`CREATE TABLE public\\.${table} \\(`))
    assert.match(s, new RegExp(`updated_at timestamptz NOT NULL DEFAULT now\\(\\)`))
    assert.match(s, new RegExp(`CREATE TRIGGER ${table}_updated_at BEFORE UPDATE ON public\\.${table} FOR EACH ROW EXECUTE FUNCTION public\\.update_updated_at\\(\\)`))
    assert.match(s, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`))
    assert.match(s, new RegExp(`CREATE POLICY select_${table} ON public\\.${table} FOR SELECT TO authenticated USING \\(\\(SELECT public\\.has_permission\\('sales\\.view'\\)\\) OR \\(SELECT public\\.has_permission\\('purchasing\\.view'\\)\\)\\)`))
    assert.match(s, new RegExp(`GRANT SELECT ON public\\.${table} TO authenticated`))
    assert.doesNotMatch(s, new RegExp(`GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*ON public\\.${table}`))
  }
  assert.match(SQL, /\('no_timesheet', 'لا يوجد كرت تحضير', 'No timesheet', false, 10\)/)
  assert.match(SQL, /\('no_po', 'لا يوجد امر شراء', 'No purchase order', false, 20\)/)
  assert.match(SQL, /\('other', 'اخرى', 'Other', true, 90\)/)
  assert.match(s, /CONSTRAINT equipment_card_month_holds_unique UNIQUE \(equipment_card_id, month\)/)
  assert.match(s, /PRIMARY KEY \(company_id, project_id, month\)/)
})

test('new Arabic text has no hamza on alif', () => {
  const arabic = CODE.match(/'[^'\n]*[؀-ۿ][^'\n]*'/g) || []
  for (const s of arabic) assert.doesNotMatch(s, /[أإآ]/, s)
})

test('the card events keep the 0185 list and add the review events', () => {
  const s = squash(CODE)
  const list = s.match(/ADD CONSTRAINT equipment_card_events_type_check CHECK \( event_type IN \(([^)]*)\)/)[1]
  const old = squash(strip(M0185)).match(/ADD CONSTRAINT equipment_card_events_type_check CHECK \( event_type IN \(([^)]*)\)/)[1]
  for (const v of old.split(',').map((x) => x.trim())) assert.ok(list.includes(v), v)
  for (const v of ['month_submitted', 'month_approved', 'month_returned', 'month_held', 'month_released', 'standard_hours_changed']) {
    assert.ok(list.includes(`'${v}'`), v)
  }
})

test('the old record signatures are dropped and the new ones keep the old calls working', () => {
  assert.match(CODE, /DROP FUNCTION public\.record_equipment_card_month\(uuid, date, numeric, text, numeric\);/)
  assert.match(CODE, /DROP FUNCTION public\.record_equipment_card_months\(date, jsonb\);/)
  const rec = squash(fn(CODE, 'record_equipment_card_month'))
  assert.match(rec, /p_card_id uuid, p_month date, p_hours numeric, p_note text DEFAULT NULL, p_days numeric DEFAULT NULL, p_additional_hours numeric DEFAULT NULL, p_additional_days numeric DEFAULT NULL, p_submit boolean DEFAULT false/)
  const batch = squash(fn(CODE, 'record_equipment_card_months'))
  assert.match(batch, /p_month date, p_items jsonb, p_company_id uuid DEFAULT NULL, p_project_id uuid DEFAULT NULL, p_standard_hours integer DEFAULT NULL/)
  assert.match(batch, /PERFORM public\.set_project_month_standard_hours\(p_company_id, p_project_id, p_month, p_standard_hours\)/)
  assert.match(batch, /RAISE EXCEPTION 'invalid_project_month' USING ERRCODE = '22023'/)
  assert.match(batch, /'submit'\), 'null'\) NOT IN \('boolean', 'null'\)/)
  granted('record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)')
  granted('record_equipment_card_months(date, jsonb, uuid, uuid, integer)')
})

test('record: the 0189 rules, the percentage rule, the status moves and the lock order', () => {
  const rec = squash(fn(CODE, 'record_equipment_card_month'))
  assert.match(rec, /SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.match(rec, /PERFORM public\.assert_sales_manage\(\)/)
  const lockCard = rec.indexOf('FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE')
  const lockMonth = rec.indexOf('FROM public.equipment_card_months m WHERE m.equipment_card_id = p_card_id AND m.month = v_month FOR UPDATE')
  assert.ok(lockCard > 0 && lockMonth > lockCard, 'card before month')
  for (const token of ['month_outside_card', 'month_in_future', 'invalid_hours', 'invalid_days', 'invalid_additional_hours', 'invalid_additional_days', 'invalid_note', 'card_month_invoiced_locked', 'additional_shift_pct_missing']) {
    assert.match(rec, new RegExp(`'${token}'`), token)
  }
  assert.match(rec, /RAISE EXCEPTION 'additional_shift_pct_missing' USING ERRCODE = '55000'/)
  assert.match(rec, /public\.card_month_effective_pct\(p_card_id\)/)
  assert.match(rec, /WHEN COALESCE\(p_submit, false\) THEN 'under_review' ELSE 'draft'/)
  assert.match(rec, /IF v_figures_changed AND v_status = 'ready' THEN v_status := 'under_review'/)
  assert.match(rec, /'via', 'figures_changed'/)
  assert.match(rec, /public\.month_days_standard_hours\(v_month\)/)
})

test('set_project_month_standard_hours re-stamps and returns month-priced ready records to review', () => {
  const f = squash(fn(CODE, 'set_project_month_standard_hours'))
  assert.match(f, /PERFORM public\.assert_sales_manage\(\)/)
  assert.match(f, /p_standard_hours < 1 OR p_standard_hours > 744/)
  assert.match(f, /ORDER BY c\.id FOR UPDATE/)
  assert.match(f, /ON CONFLICT \(company_id, project_id, month\) DO UPDATE/)
  assert.match(f, /m\.status <> 'invoiced'/)
  assert.match(f, /WHEN v_rec\.status = 'ready' AND v_rec\.rate_unit = 'month' THEN 'under_review'/)
  assert.match(f, /'standard_hours_changed'/)
  granted('set_project_month_standard_hours(uuid, uuid, date, integer)')
})

test('submit / approve / return / hold / release: their keys, states and tokens', () => {
  const sub = squash(fn(CODE, 'submit_card_months'))
  assert.match(sub, /assert_sales_manage\(\)/)
  assert.match(sub, /IF v_rec\.status <> 'draft' THEN RAISE EXCEPTION 'card_month_not_draft'/)
  const app = squash(fn(CODE, 'approve_card_months'))
  assert.match(app, /assert_sales_approve\(\)/)
  assert.match(app, /IF v_rec\.status <> 'under_review' THEN RAISE EXCEPTION 'card_month_not_under_review'/)
  assert.match(app, /SET status = 'ready', reviewed_at = now\(\), reviewed_by = auth\.uid\(\)/)
  const ret = squash(fn(CODE, 'return_card_months'))
  assert.match(ret, /assert_sales_approve\(\)/)
  assert.match(ret, /IF v_rec\.status <> 'ready' THEN RAISE EXCEPTION 'card_month_not_ready'/)
  for (const f of [sub, app, ret]) {
    assert.match(f, /'card_month_not_found' USING ERRCODE = 'P0002'/)
    assert.match(f, /'invalid_items'/)
    assert.ok(f.indexOf('ORDER BY c.id FOR UPDATE') < f.indexOf('ORDER BY m.id FOR UPDATE'), 'cards before records')
  }
  const hold = squash(fn(CODE, 'hold_card_month'))
  assert.match(hold, /assert_sales_approve\(\)/)
  for (const token of ['invalid_hold_reason', 'hold_note_required', 'card_month_invoiced_locked', 'month_outside_card', 'month_in_future']) {
    assert.match(hold, new RegExp(`'${token}'`), token)
  }
  assert.match(hold, /IF NOT FOUND OR NOT v_reason\.is_active THEN/)
  const rel = squash(fn(CODE, 'release_card_month_hold'))
  assert.match(rel, /assert_sales_approve\(\)/)
  assert.match(rel, /'card_month_hold_not_found' USING ERRCODE = 'P0002'/)
  granted('submit_card_months(uuid[])')
  granted('approve_card_months(uuid[])')
  granted('return_card_months(uuid[], text)')
  granted('hold_card_month(uuid, date, uuid, text)')
  granted('release_card_month_hold(uuid, date)')
})

test('delete keeps its signature and refuses an invoiced month', () => {
  const del = squash(fn(CODE, 'delete_equipment_card_month'))
  assert.match(del, /CREATE OR REPLACE FUNCTION public\.delete_equipment_card_month\( p_card_id uuid, p_month date \)/)
  assert.match(del, /IF v_old\.status = 'invoiced' THEN RAISE EXCEPTION 'card_month_invoiced_locked'/)
})

test('no new permission key; the helpers are internal or pure', () => {
  assert.doesNotMatch(CODE, /INSERT INTO public\.permissions/)
  assert.doesNotMatch(CODE.slice(0, CODE.lastIndexOf('DO $$')), /'sales\.hours\./)
  nobody('card_visit_months(uuid)')
  nobody('card_month_effective_pct(uuid)')
  granted('month_days_standard_hours(date)')
  granted('card_month_additional_due(numeric, text, numeric, integer, numeric, numeric)')
  const days = squash(fn(CODE, 'month_days_standard_hours'))
  assert.match(days, /IMMUTABLE STRICT/)
  assert.match(days, /extract\(isodow FROM d\.day\) <> 5/)
  assert.match(days, /\(count\(\*\) \* 10\)::integer/)
  const add = squash(fn(CODE, 'card_month_additional_due'))
  assert.match(add, /WHEN p_rate_unit IN \('day', 'week'\) THEN p_additional_days ELSE p_additional_hours/)
  assert.match(add, /WHEN p_pct IS NULL THEN NULL/)
  assert.match(add, /\* p_pct \/ 100/)
})

test('the month views keep every 0189 column in order and only add trailing columns', () => {
  for (const view of ['sales_card_months', 'sales_card_month_slots']) {
    const oldCols = squash(strip(oldViewColumns(M0189, view)))
    const newCols = squash(viewColumns(CODE, view))
    assert.ok(newCols.startsWith(oldCols.replace(/ presence_days$/, ' presence_days')), `${view} starts with the 0189 list`)
    assert.ok(newCols.endsWith('sc.has_client_po'), `${view} ends with has_client_po`)
    for (const col of ['display_status', 'client_due_basic', 'client_due_additional', 'client_due_total', 'additional_pct_missing', 'effective_standard_hours', 'hold_reason_code', 'usual_quantity', 'quantity_unusual']) {
      assert.match(newCols, new RegExp(`(AS |\\.)${col}\\b`), `${view}.${col}`)
    }
    assert.match(squash(CODE), new RegExp(`CREATE OR REPLACE VIEW public\\.${view} WITH \\(security_invoker = true\\)`))
  }
  assert.doesNotMatch(CODE, /DROP VIEW/)
})

test('the hub readers are SECURITY INVOKER and aggregate on the server', () => {
  for (const name of ['sales_hours_rows', 'sales_hours_hub', 'sales_hours_attention']) {
    assert.match(squash(fn(CODE, name)), /LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp/, name)
  }
  const hub = squash(fn(CODE, 'sales_hours_hub'))
  assert.match(hub, /FROM public\.sales_hours_rows\(p_month\) r GROUP BY r\.company_id, r\.project_id/)
  assert.match(hub, /WHEN a\.pending \+ a\.draft > 0 THEN 'entry'/)
  const rows = squash(fn(CODE, 'sales_hours_rows'))
  assert.doesNotMatch(rows, /presence_days|movement_visits/)
  assert.match(rows, /sc\.effective_client_price/)
  granted('sales_hours_rows(date)')
  granted('sales_hours_hub(date)')
  granted('sales_hours_attention(date)')
})

test('the closing guard checks what the file created', () => {
  const guard = CODE.slice(CODE.lastIndexOf('DO $$'))
  for (const s of ['record_equipment_card_month(uuid, date, numeric, text, numeric)', 'record_equipment_card_months(date, jsonb)', 'sales_hours_hub(date)', 'billing_hold_reasons', 'equipment_card_months_updated_at', "sales.hours.%", 'has_client_po']) {
    assert.ok(guard.includes(s), s)
  }
  assert.match(guard, /month_days_standard_hours\(DATE '2026-09-01'\) <> 260/)
  assert.match(SQL, /NOTIFY pgrst, 'reload schema';\s*$/)
})
