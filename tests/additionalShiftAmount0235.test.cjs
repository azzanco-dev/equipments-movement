const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0235 (owner 2026-12-09): «ايجار الدوام الاضافي» is a FIXED AMOUNT
// per unit on the supplier side, and a percentage OR a fixed amount per unit
// on the rental contract; the amount may change after the approval. Static
// checks on the migration text, no database.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261209120000_0235_additional_shift_amount.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

// The latest definition of an object in a text (the last CREATE of it).
function obj(code, kind, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?${kind} public\\.${name}\\b`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${kind} ${name} is there`)
  if (kind === 'VIEW') return code.slice(last, code.indexOf(';', last) + 1)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
const fn = (name) => obj(CODE, 'FUNCTION', name)
const view = (name) => obj(CODE, 'VIEW', name)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function granted(sig) {
  const s = esc(sig)
  assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${s} IS`), `comment ${sig}`)
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${s}\\s+FROM PUBLIC, anon;`), `revoke ${sig}`)
  assert.match(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}\\s+TO authenticated;`), `grant ${sig}`)
}
function internal(sig) {
  const s = esc(sig)
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${s}\\s+FROM PUBLIC, anon, authenticated;`), sig)
  assert.doesNotMatch(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}`), sig)
}

// Each recreated object is its latest source with ONLY these lines changed:
// every other (comment-free, trimmed) line of the source is found, in
// order, in the new definition.
const SOURCES = [
  ['FUNCTION', 'record_equipment_card_month', '20261208100000_0229_hours_ready_on_sales_entry.sql', [
    'SELECT * INTO v_pct FROM public.card_month_effective_pct(p_card_id);',
    'IF v_pct.additional_pct IS NULL THEN',
    "DETAIL = CASE WHEN v_pct.has_client_line THEN 'no_pct' ELSE 'no_contract' END,",
    "HINT = 'Additional work needs a rental contract with «نسبة ايجار الدوام الاضافي %».';",
  ]],
  ['VIEW', 'sales_equipment_cards', '20261207120000_0227_contract_number_company_code.sql', [
    'el.contractor_equipment_code',
    'p.contract_number AS client_po_internal_number',
    'sp2.additional_shift_pct AS supplier_additional_shift_pct',
  ]],
  ['VIEW', 'sales_card_months', '20261207120000_0227_contract_number_company_code.sql', [
    '(COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,',
    'sc.contractor_equipment_code',
    'public.card_month_additional_due(',
    ') AS client_due_additional,',
    'ELSE public.card_month_additional_due(',
    'sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,',
    'm.additional_days, sc.supplier_additional_shift_pct',
  ]],
  ['VIEW', 'sales_card_month_slots', '20261208160000_0232_card_month_note_without_hours.sql', [
    '(COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,',
    'sc.entry_log_id',
    'CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(',
    ') END AS client_due_additional,',
    'ELSE public.card_month_additional_due(',
    'sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,',
    'm.additional_days, sc.supplier_additional_shift_pct',
  ]],
  ['FUNCTION', 'sales_hours_rows', '20261207120000_0227_contract_number_company_code.sql', [
    'contractor_equipment_code text',
    '(COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL),',
    'sc.contractor_equipment_code',
    'CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(',
    ') END AS client_due_additional',
  ]],
  ['FUNCTION', 'add_supplier_po_equipment', '20261114100000_0194_po_free_start_date.sql', [
    'CREATE OR REPLACE FUNCTION public.add_supplier_po_equipment(',
    'p_entry_log_id uuid DEFAULT NULL',
    'supplier_po_id, equipment_card_id, price, note, rate_unit',
    "v_po.id, v_card_id, p_price, NULLIF(btrim(p_note), ''), v_rate_unit",
    "'entry_log_id', v_entry.id",
  ]],
  ['FUNCTION', 'create_supplier_po', '20261205120000_0224_supplier_po_additional_shift.sql', [
    'CREATE FUNCTION public.create_supplier_po(',
    "NULLIF(v_item->>'entry_log_id', '')::uuid",
  ]],
  ['FUNCTION', 'update_supplier_po_equipment', '20261111100000_0189_po_start_date_only.sql', [
    'CREATE OR REPLACE FUNCTION public.update_supplier_po_equipment(',
    'p_rate_unit text DEFAULT NULL',
    'AND v_rate_unit = v_line.rate_unit THEN',
    'rate_unit = v_rate_unit',
    "'new_rate_unit', v_rate_unit",
  ]],
  ['FUNCTION', 'create_client_po', '20261207120000_0227_contract_number_company_code.sql', [
    'CREATE OR REPLACE FUNCTION public.create_client_po(',
    'p_reference_type text DEFAULT NULL',
    'notes, created_by, additional_shift_pct, reference_type',
    'v_notes, auth.uid(), v_pct, v_reference_type',
    "'contract_number', v_contract_number",
  ]],
  ['FUNCTION', 'update_client_po', '20261207120000_0227_contract_number_company_code.sql', [
    'CREATE OR REPLACE FUNCTION public.update_client_po(',
    'p_reference_type text DEFAULT NULL',
    'AND v_reference_type IS NOT DISTINCT FROM v_po.reference_type THEN',
    'reference_type = v_reference_type',
    "'new_reference_type', v_reference_type",
  ]],
  ['FUNCTION', 'link_cards_to_client_po', '20261205110000_0223_client_po_card_link.sql', [
    'client_po_id, equipment_card_id, price, rate_unit, standard_hours, quantity, note, created_by',
    'v_quantity, v_note, auth.uid()',
    "'entry_log_id', v_card.entry_log_id",
  ]],
  ['FUNCTION', 'update_client_po_equipment', '20261205110000_0223_client_po_card_link.sql', [
    'CREATE OR REPLACE FUNCTION public.update_client_po_equipment(',
    'p_note text DEFAULT NULL',
    'SELECT p.status INTO v_status',
    'AND v_note IS NOT DISTINCT FROM v_line.note THEN',
    'note = v_note',
    "'new_note', v_note",
  ]],
  ['FUNCTION', 'follow_card_rate_unit_from_supplier_line', '20261205110000_0223_client_po_card_link.sql', [
    'SELECT l.id, l.client_po_id, l.rate_unit, l.price',
    'price = NULL',
    "'removed_supplier_po_id', v_removed_po_id",
  ]],
]
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)

test('0235 is one migration, after every earlier one, LF only, ends with the schema reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0235_/.test(f)).length, 1)
  assert.equal(files[files.length - 1] >= FILE, true)
  for (const n of ['0229', '0232', '0233', '0234']) {
    assert.ok(files.indexOf(FILE) > files.findIndex((f) => f.includes(`_${n}_`)), n)
  }
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL, /NOTIFY pgrst, 'reload schema';\n$/)
  assert.equal((CODE.match(/^DO \$\$/gm) ?? []).length, 1)
})

test('the header carries the decision, the rollout, the consequence and read-only checks', () => {
  for (const text of [
    'Owner decision 2026-12-09',
    'RETIRED',
    'Rollout: apply 0235 FIRST',
    'supplier_due_additional of the existing month records reads NULL',
    'The client figures do not',
    'READ-ONLY checks for the rehearsal',
    'additional_shift_pct_missing (55000, the live screens map it)',
  ]) {
    assert.ok(SQL.includes(text), text)
  }
})

test('A: the two line amounts and the contract way, with their checks, no backfill', () => {
  for (const table of ['supplier_po_equipment', 'client_po_equipment']) {
    assert.match(
      squash(CODE),
      new RegExp(
        `ALTER TABLE public\\.${table} ADD COLUMN additional_shift_amount numeric\\(12, 2\\) CONSTRAINT ${table}_additional_shift_amount_check CHECK \\(additional_shift_amount IS NULL OR \\(additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999\\.99\\)\\);`,
      ),
      table,
    )
    assert.match(SQL, new RegExp(`COMMENT ON COLUMN public\\.${table}\\.additional_shift_amount IS`))
  }
  assert.match(
    squash(CODE),
    /ALTER TABLE public\.client_pos ADD COLUMN additional_shift_mode text NOT NULL DEFAULT 'pct' CONSTRAINT client_pos_additional_shift_mode_check CHECK \(additional_shift_mode IN \('pct', 'amount'\)\);/,
  )
  assert.match(
    squash(CODE),
    /ADD CONSTRAINT client_pos_additional_shift_mode_pct_check CHECK \(additional_shift_mode = 'pct' OR additional_shift_pct IS NULL\);/,
  )
  assert.match(SQL, /COMMENT ON COLUMN public\.client_pos\.additional_shift_mode IS/)
  assert.match(SQL, /COMMENT ON COLUMN public\.supplier_pos\.additional_shift_pct IS\s+'0222: [^']*RETIRED since 0235/)
  // Nothing is backfilled and no trigger is switched off.
  assert.doesNotMatch(CODE, /DISABLE TRIGGER|session_replication_role/i)
  const outside = CODE.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(outside, /\bUPDATE public\.|\bINSERT INTO public\.|\bDELETE FROM public\./)
  // No event type is added.
  assert.doesNotMatch(CODE, /events_type_check|events_event_type_check/)
})

test('A4: a line amount only on a contract in mode amount, race-safe', () => {
  const g = fn('guard_client_line_additional_amount')
  assert.match(squash(g), /RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.match(g, /IF NEW\.additional_shift_amount IS NULL THEN\s+RETURN NEW;/)
  assert.match(squash(g), /FROM public\.client_pos p WHERE p\.id = NEW\.client_po_id FOR SHARE;/)
  assert.match(g, /IF v_mode IS DISTINCT FROM 'amount' THEN\s+RAISE EXCEPTION 'additional_shift_amount_not_allowed'\s+USING ERRCODE = '55000'/)
  // The comment says why it is safe.
  assert.match(SQL, /FOR SHARE on the contract row: a concurrent change of its way/)
  internal('guard_client_line_additional_amount()')
  assert.match(
    squash(CODE),
    /CREATE TRIGGER client_po_equipment_additional_amount BEFORE INSERT OR UPDATE OF additional_shift_amount, client_po_id ON public\.client_po_equipment FOR EACH ROW EXECUTE FUNCTION public\.guard_client_line_additional_amount\(\);/,
  )
})

test('B1: card_month_additional_amount_due mirrors card_month_additional_due without the percentage', () => {
  const b = squash(fn('card_month_additional_amount_due'))
  assert.match(
    b,
    /card_month_additional_amount_due\( p_amount numeric, p_rate_unit text, p_additional_hours numeric, p_standard_hours integer, p_additional_days numeric \) RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp/,
  )
  // The same "no figure" rule as 0225's card_month_additional_due.
  const old = squash(obj(strip(read('20261206100000_0225_card_month_review.sql')), 'FUNCTION', 'card_month_additional_due'))
  const noFigure = "WHEN COALESCE( CASE WHEN p_rate_unit IN ('day', 'week') THEN p_additional_days ELSE p_additional_hours END, 0 ) = 0 THEN 0"
  assert.ok(old.includes(noFigure))
  assert.ok(b.includes(noFigure))
  assert.ok(b.indexOf(noFigure) < b.indexOf('WHEN p_amount IS NULL THEN NULL'))
  assert.match(
    b,
    /ELSE round\( public\.card_month_due\( p_amount, p_rate_unit, COALESCE\(p_additional_hours, 0\), p_standard_hours, COALESCE\(p_additional_days, 0\) \), 2 \)/,
  )
  assert.doesNotMatch(b, /pct/)
  granted('card_month_additional_amount_due(numeric, text, numeric, integer, numeric)')
})

test('B2: card_month_effective_additional is the card_month_effective_pct line rule, internal', () => {
  const b = squash(fn('card_month_effective_additional'))
  assert.match(
    b,
    /card_month_effective_additional\( p_card_id uuid, OUT has_client_line boolean, OUT mode text, OUT pct numeric, OUT amount numeric \) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp/,
  )
  assert.ok(b.includes("ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC LIMIT 1"))
  const old = squash(obj(strip(read('20261206100000_0225_card_month_review.sql')), 'FUNCTION', 'card_month_effective_pct'))
  assert.ok(old.includes("ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC LIMIT 1"))
  assert.match(b, /p\.additional_shift_mode AS mode, p\.additional_shift_pct AS pct, l\.additional_shift_amount AS amount/)
  internal('card_month_effective_additional(uuid)')
  // The two 0225 helpers are kept as they are.
  assert.doesNotMatch(CODE, /FUNCTION public\.card_month_additional_due\(|FUNCTION public\.card_month_effective_pct\(/)
})

test('every recreated object is its latest source with only the listed lines changed', () => {
  for (const [kind, name, file, changed] of SOURCES) {
    const oldLines = L(obj(strip(read(file)), kind, name))
    const newLines = L(obj(CODE, kind, name))
    const missing = []
    let j = 0
    for (const line of oldLines) {
      let k = j
      while (k < newLines.length && newLines[k] !== line) k++
      if (k === newLines.length) missing.push(line)
      else j = k + 1
    }
    assert.deepEqual(missing, changed, name)
  }
})

test('the latest sources named above are really the latest', () => {
  const files = fs.readdirSync(DIR).filter((f) => f < FILE).sort()
  for (const [kind, name, file] of SOURCES) {
    const re = new RegExp(`CREATE (?:OR REPLACE )?${kind} public\\.${name}\\b`)
    const last = files.filter((f) => re.test(strip(read(f)))).pop()
    assert.equal(last, file, name)
  }
})

test('C: record_equipment_card_month refuses additional work without the figure of the contract\'s way', () => {
  const b = fn('record_equipment_card_month')
  assert.match(b, /SELECT \* INTO v_pct FROM public\.card_month_effective_additional\(p_card_id\);/)
  assert.match(
    squash(b),
    /IF NOT COALESCE\(v_pct\.has_client_line, false\) OR \(v_pct\.mode = 'amount' AND v_pct\.amount IS NULL\) OR \(v_pct\.mode IS DISTINCT FROM 'amount' AND v_pct\.pct IS NULL\) THEN RAISE EXCEPTION 'additional_shift_pct_missing' USING ERRCODE = '55000'/,
  )
  assert.match(squash(b), /THEN 'no_contract' WHEN v_pct\.mode = 'amount' THEN 'no_amount' ELSE 'no_pct' END/)
  // The 0229 guard words still hold for the recreated body.
  assert.ok(b.includes("v_status := 'ready';"))
  assert.ok(!b.includes('under_review'))
  assert.ok(!SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.record_equipment_card_month'), SQL.indexOf('COMMENT ON FUNCTION public.record_equipment_card_month')).includes('under_review'))
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.record_equipment_card_month/)
  granted('record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)')
})

test('D1: sales_equipment_cards ends with the three new columns from the same lines', () => {
  const v = squash(view('sales_equipment_cards'))
  assert.match(v, /el\.contractor_equipment_code, cl\.client_po_additional_shift_mode, cl\.client_additional_shift_amount, sp\.supplier_additional_shift_amount FROM public\.equipment_cards c/)
  assert.match(v, /p\.additional_shift_mode AS client_po_additional_shift_mode, l\.additional_shift_amount AS client_additional_shift_amount FROM public\.client_po_equipment l/)
  assert.match(v, /sl\.additional_shift_amount AS supplier_additional_shift_amount FROM public\.supplier_po_equipment sl/)
  assert.match(v, /WITH \(security_invoker = true\)/)
  assert.match(SQL, /COMMENT ON VIEW public\.sales_equipment_cards IS\s+'[^']*0227 \/ 0235: one row/)
})

const CLIENT_BY_MODE =
  "WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due( sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std, m.additional_days ) ELSE public.card_month_additional_due( sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std, m.additional_days, sc.client_po_additional_shift_pct ) END AS client_due_additional"
const SUPPLIER_AMOUNT =
  'ELSE public.card_month_additional_amount_due( sc.supplier_additional_shift_amount, sc.supplier_rate_unit, m.additional_hours, f.std, m.additional_days ) END AS supplier_due_additional'
const MISSING_BY_MODE =
  "(COALESCE(f.add_qty, 0) > 0 AND CASE WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL ELSE sc.client_po_additional_shift_pct IS NULL END)"
const TRAILING =
  "sc.client_po_additional_shift_mode AS client_additional_mode, sc.client_additional_shift_amount AS client_additional_amount, sc.supplier_additional_shift_amount AS supplier_additional_amount, (sc.equipment_ownership_status IS DISTINCT FROM 'alazani' AND sc.supplier_line_id IS NOT NULL AND sc.supplier_additional_shift_amount IS NULL AND COALESCE( CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END, 0 ) > 0) AS supplier_additional_missing"

test('D2 / D3: the month views — dues by the way, the supplier amount only, the new trailing columns', () => {
  const months = squash(view('sales_card_months'))
  const slots = squash(view('sales_card_month_slots'))
  assert.ok(months.includes(`CASE ${CLIENT_BY_MODE}`))
  assert.ok(slots.includes(`CASE WHEN m.id IS NULL THEN NULL ${CLIENT_BY_MODE}`))
  assert.ok(months.includes(`WHEN sc.equipment_ownership_status = 'alazani' THEN NULL ${SUPPLIER_AMOUNT}`))
  assert.ok(slots.includes(`WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL ${SUPPLIER_AMOUNT}`))
  for (const v of [months, slots]) {
    assert.ok(v.includes(`${MISSING_BY_MODE} AS additional_pct_missing`))
    // No due reads the supplier PO percentage any more.
    assert.ok(!v.includes('sc.supplier_additional_shift_pct )'))
    assert.ok(!v.includes('m.additional_days, sc.supplier_additional_shift_pct'))
    // The totals keep their formula.
    assert.ok(v.includes('ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0) END AS client_due_total'))
    assert.ok(v.includes('ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0) END AS supplier_due_total'))
    assert.match(v, /WITH \(security_invoker = true\)/)
  }
  assert.ok(months.includes(`sc.contractor_equipment_code, ${TRAILING} FROM public.equipment_card_months m`))
  assert.ok(slots.includes(`sc.entry_log_id, ${TRAILING} FROM public.sales_equipment_cards sc`))
})

test('D4: sales_hours_rows is dropped and created with two trailing columns, the due by the way', () => {
  assert.match(CODE, /DROP FUNCTION public\.sales_hours_rows\(date\);\s+CREATE FUNCTION public\.sales_hours_rows\(p_month date\)/)
  const b = squash(fn('sales_hours_rows'))
  assert.match(b, /contractor_equipment_code text, client_additional_mode text, client_additional_amount numeric \) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp/)
  assert.ok(b.includes('sc.contractor_equipment_code, sc.client_po_additional_shift_mode, sc.client_additional_shift_amount FROM mo'))
  assert.ok(b.includes(`CASE WHEN m.id IS NULL THEN NULL ${CLIENT_BY_MODE.replace(/,$/, '')}`))
  assert.ok(b.includes(`${MISSING_BY_MODE},`))
  granted('sales_hours_rows(date)')
  // Its callers are left as they are (they read it by column name).
  assert.doesNotMatch(CODE, /FUNCTION public\.sales_hours_hub\(|FUNCTION public\.sales_hours_attention\(/)
})

test('E1: add_supplier_po_equipment — the six-argument function dropped, the amount stored and in the event', () => {
  assert.match(CODE, /DROP FUNCTION public\.add_supplier_po_equipment\(uuid, uuid, numeric, text, text, uuid\);\s+CREATE FUNCTION public\.add_supplier_po_equipment\(/)
  const b = fn('add_supplier_po_equipment')
  assert.match(squash(b), /p_entry_log_id uuid DEFAULT NULL, p_additional_shift_amount numeric DEFAULT NULL \) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.match(squash(b), /p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999\.99\) THEN RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023'/)
  assert.match(squash(b), /price, note, rate_unit, additional_shift_amount \) VALUES \( v_po\.id, v_card_id, p_price, NULLIF\(btrim\(p_note\), ''\), v_rate_unit, round\(p_additional_shift_amount, 2\) \)/)
  assert.match(b, /'additional_shift_amount', round\(p_additional_shift_amount, 2\)/)
  for (const token of ['po_approved_locked', 'entry_date_mismatch', 'equipment_not_at_po_project', 'equipment_already_on_po']) {
    assert.ok(b.includes(token), token)
  }
  granted('add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)')
})

test('E2: create_supplier_po keeps its signature, checks each amount before the reference, passes it on', () => {
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.create_supplier_po/)
  const b = fn('create_supplier_po')
  assert.match(b, /CREATE OR REPLACE FUNCTION public\.create_supplier_po\(/)
  assert.ok(b.includes('po_has_no_lines'))
  const check = b.indexOf("'invalid_additional_shift_amount'")
  assert.ok(check > 0 && check < b.indexOf('next_supplier_po_draft_ref()'))
  assert.ok(b.indexOf('po_has_no_lines') < check)
  assert.match(b, /NULLIF\(v_item->>'entry_log_id', ''\)::uuid,\s+NULLIF\(v_item->>'additional_shift_amount', ''\)::numeric\s+\);/)
  // The dead percentage is still validated and stored as before.
  assert.ok(b.includes("'invalid_additional_shift_pct' USING ERRCODE = '22023'"))
  assert.match(b, /'additional_shift_pct', v_pct/)
  assert.match(SQL, /p_additional_shift_pct is a DEAD parameter since 0235/)
  granted('create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)')
})

test('E3: update_supplier_po_equipment — draft only, the amount, cleared on a unit change', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_supplier_po_equipment\(uuid, numeric, text, text\);\s+CREATE FUNCTION public\.update_supplier_po_equipment\(/)
  const b = fn('update_supplier_po_equipment')
  assert.match(squash(b), /p_rate_unit text DEFAULT NULL, p_additional_shift_amount numeric DEFAULT NULL, p_clear_additional_shift_amount boolean DEFAULT false \) RETURNS void/)
  assert.match(b, /IF v_approval = 'approved' THEN\s+RAISE EXCEPTION 'po_approved_locked'/)
  assert.match(
    squash(b),
    /v_amount := CASE WHEN COALESCE\(p_clear_additional_shift_amount, false\) THEN NULL WHEN p_additional_shift_amount IS NOT NULL THEN round\(p_additional_shift_amount, 2\) WHEN v_rate_unit <> v_line\.rate_unit THEN NULL ELSE v_line\.additional_shift_amount END;/,
  )
  assert.match(b, /AND v_amount IS NOT DISTINCT FROM v_line\.additional_shift_amount THEN\s+RETURN;/)
  assert.match(b, /additional_shift_amount = v_amount\s+WHERE id = v_line\.id;/)
  assert.match(b, /CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END/)
  assert.match(b, /'old_additional_shift_amount', v_line\.additional_shift_amount,\s+'new_additional_shift_amount', v_amount/)
  granted('update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)')
})

test('E4: set_supplier_po_line_additional_amount — the amount alone, on a draft or an approved PO', () => {
  const b = fn('set_supplier_po_line_additional_amount')
  assert.match(squash(b), /set_supplier_po_line_additional_amount\( p_line_id uuid, p_amount numeric \) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.ok(b.includes('PERFORM public.assert_purchasing_manage();'))
  // The update_supplier_po_equipment lock order: the line, then the PO.
  assert.ok(b.indexOf('FROM public.supplier_po_equipment l') < b.indexOf('FROM public.supplier_pos p'))
  assert.equal((b.match(/FOR UPDATE;/g) ?? []).length, 2)
  // No approval lock here, and it writes the amount only.
  assert.ok(!b.includes('po_approved_locked'))
  assert.equal((b.match(/UPDATE public\./g) ?? []).length, 1)
  assert.match(squash(b), /UPDATE public\.supplier_po_equipment SET additional_shift_amount = v_amount WHERE id = v_line\.id;/)
  assert.match(b, /IF v_amount IS NOT DISTINCT FROM v_line\.additional_shift_amount THEN\s+RETURN;/)
  assert.match(b, /'invalid_additional_shift_amount' USING ERRCODE = '22023'/)
  assert.match(
    squash(b),
    /'line_updated', jsonb_build_object\( 'line_id', v_line\.id, 'equipment_id', v_equipment_id, 'equipment_code', v_code, 'old_additional_shift_amount', v_line\.additional_shift_amount, 'new_additional_shift_amount', v_amount, 'po_approval_status', v_approval \)/,
  )
  // The 0189 rule: a supplier function reads no PO status.
  assert.doesNotMatch(b, /\b(v_po|sp|sp2|p)\.status\b|\bv_status\b/)
  granted('set_supplier_po_line_additional_amount(uuid, numeric)')
})

test('F1: create_client_po — the eleven-argument function dropped, the contract way', () => {
  assert.match(CODE, /DROP FUNCTION public\.create_client_po\(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text\);\s+CREATE FUNCTION public\.create_client_po\(/)
  const b = fn('create_client_po')
  assert.match(squash(b), /p_reference_type text DEFAULT NULL, p_additional_shift_mode text DEFAULT 'pct' \) RETURNS uuid/)
  assert.match(b, /v_mode := COALESCE\(NULLIF\(btrim\(p_additional_shift_mode\), ''\), 'pct'\);/)
  assert.match(squash(b), /IF v_mode NOT IN \('pct', 'amount'\) THEN RAISE EXCEPTION 'invalid_additional_shift_mode' USING ERRCODE = '22023'/)
  assert.match(squash(b), /IF v_mode = 'amount' AND v_pct IS NOT NULL THEN RAISE EXCEPTION 'additional_shift_pct_not_allowed' USING ERRCODE = '55000'/)
  assert.match(squash(b), /reference_type, additional_shift_mode \) VALUES \( .* v_reference_type, v_mode \)/)
  assert.match(b, /'additional_shift_mode', v_mode/)
  assert.ok(b.indexOf("'invalid_additional_shift_mode'") < b.indexOf('INSERT INTO public.client_pos'))
  for (const token of ['link_cards_to_client_po', 'invalid_reference_type', 'duplicate_po_number', 'contract_number']) {
    assert.ok(b.includes(token), token)
  }
  granted('create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text, text)')
})

test('F2: update_client_po — the way, the percentage, the lines cleared on amount → pct', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_client_po\(uuid, date, date, text, numeric, boolean, text, text\);\s+CREATE FUNCTION public\.update_client_po\(/)
  const b = fn('update_client_po')
  assert.match(squash(b), /p_reference_type text DEFAULT NULL, p_additional_shift_mode text DEFAULT NULL \) RETURNS void/)
  // The cards first, then the PO (the sales lock order).
  const cards = b.indexOf('FROM public.equipment_cards c')
  assert.ok(cards > 0 && cards < b.indexOf('FROM public.client_pos p'))
  assert.match(b, /IF v_po\.status <> 'open' THEN\s+RAISE EXCEPTION 'client_po_closed'/)
  assert.match(squash(b), /IF v_mode = 'amount' THEN IF p_additional_shift_pct IS NOT NULL THEN RAISE EXCEPTION 'additional_shift_pct_not_allowed' USING ERRCODE = '55000', .* END IF; v_pct := NULL; END IF;/)
  assert.match(b, /AND v_mode = v_po\.additional_shift_mode THEN\s+RETURN;/)
  const clear = b.indexOf("IF v_po.additional_shift_mode = 'amount' AND v_mode = 'pct' THEN")
  assert.ok(clear > 0 && clear < b.indexOf('UPDATE public.client_pos'))
  assert.match(squash(b), /UPDATE public\.client_po_equipment SET additional_shift_amount = NULL WHERE id = v_line\.id;/)
  assert.match(b, /'line_id', v_line\.id,\s+'equipment_card_id', v_line\.equipment_card_id,\s+'old_additional_shift_amount', v_line\.additional_shift_amount/)
  assert.match(b, /additional_shift_mode = v_mode\s+WHERE id = p_client_po_id;/)
  assert.match(b, /'old_additional_shift_mode', v_po\.additional_shift_mode,\s+'new_additional_shift_mode', v_mode,\s+'cleared_additional_shift_amounts', v_cleared/)
  // The 0223 clear flag keeps its meaning.
  assert.ok(b.includes('WHEN COALESCE(p_clear_additional_shift, false) THEN NULL'))
  granted('update_client_po(uuid, date, date, text, numeric, boolean, text, text, text)')
})

test('F3: link_cards_to_client_po — same signature, the amount in mode amount only', () => {
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.link_cards_to_client_po/)
  const b = fn('link_cards_to_client_po')
  assert.match(b, /CREATE OR REPLACE FUNCTION public\.link_cards_to_client_po\(\s+p_client_po_id uuid,\s+p_items jsonb\s+\)/)
  assert.match(squash(b), /IF COALESCE\(jsonb_typeof\(v_item -> 'additional_shift_amount'\), 'null'\) NOT IN \('number', 'null'\) THEN RAISE EXCEPTION 'invalid_additional_shift_amount'/)
  assert.match(squash(b), /IF v_po\.additional_shift_mode <> 'amount' THEN RAISE EXCEPTION 'additional_shift_amount_not_allowed' USING ERRCODE = '55000'/)
  // The mode is read from the PO row locked FOR UPDATE.
  assert.ok(b.lastIndexOf('FOR UPDATE;') < b.indexOf('additional_shift_amount_not_allowed'))
  assert.match(squash(b), /note, created_by, additional_shift_amount \) VALUES \( .* auth\.uid\(\), v_amount \)/)
  assert.match(b, /'additional_shift_amount', v_amount/)
  granted('link_cards_to_client_po(uuid, jsonb)')
})

test('F4: update_client_po_equipment — the amount is not a price', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_client_po_equipment\(uuid, numeric, text, integer, numeric, text\);\s+CREATE FUNCTION public\.update_client_po_equipment\(/)
  const b = fn('update_client_po_equipment')
  assert.match(squash(b), /p_note text DEFAULT NULL, p_additional_shift_amount numeric DEFAULT NULL, p_clear_additional_shift_amount boolean DEFAULT false \) RETURNS void/)
  assert.match(b, /SELECT p\.status, p\.additional_shift_mode INTO v_status, v_mode/)
  assert.match(squash(b), /IF v_amount IS NOT NULL AND v_mode IS DISTINCT FROM 'amount' THEN RAISE EXCEPTION 'additional_shift_amount_not_allowed' USING ERRCODE = '55000'/)
  // The approval lock still follows the price only.
  assert.match(squash(b), /v_price_changed := p_price IS DISTINCT FROM v_line\.price; IF v_price_changed AND v_card\.pricing_status = 'approved' THEN RAISE EXCEPTION 'card_pricing_approved_locked'/)
  assert.doesNotMatch(b, /v_amount[^;]*card_pricing_approved_locked/)
  assert.doesNotMatch(b, /pricing_status = 'draft'|pricing_returned/)
  assert.match(b, /AND v_amount IS NOT DISTINCT FROM v_line\.additional_shift_amount THEN\s+RETURN;/)
  assert.match(b, /additional_shift_amount = v_amount\s+WHERE id = v_line\.id;/)
  assert.match(b, /'old_additional_shift_amount', v_line\.additional_shift_amount,\s+'new_additional_shift_amount', v_amount/)
  assert.ok(b.includes('card_price_unit_from_supplier'))
  granted('update_client_po_equipment(uuid, numeric, text, integer, numeric, text, numeric, boolean)')
})

test('F5: a supplier unit flip clears the contract line\'s amount with its price', () => {
  const b = fn('follow_card_rate_unit_from_supplier_line')
  assert.match(b, /SET rate_unit = v_new_unit,\s+price = NULL,\s+additional_shift_amount = NULL\s+WHERE id = v_line\.id;/)
  assert.match(b, /'old_additional_shift_amount', v_line\.additional_shift_amount,\s+'new_additional_shift_amount', NULL::numeric/)
  // The trigger itself is not re-created; the function stays internal.
  assert.doesNotMatch(CODE, /CREATE TRIGGER supplier_po_equipment_card_rate_unit/)
  internal('follow_card_rate_unit_from_supplier_line()')
})

test('no old signature is created again and the untouched objects are left alone', () => {
  for (const name of [
    'record_equipment_card_months',
    'sales_hours_hub',
    'sales_hours_attention',
    'update_supplier_po',
    'add_client_po_equipment',
    'approve_equipment_card_pricing',
    'return_equipment_card_pricing',
    'set_equipment_card_client_price',
    'card_month_additional_due',
    'card_month_effective_pct',
    'update_supplier_po_equipment_price',
  ]) {
    assert.doesNotMatch(CODE, new RegExp(`FUNCTION public\\.${name}\\(`), name)
  }
  // Each changed signature is dropped exactly once, before its CREATE.
  for (const name of ['add_supplier_po_equipment', 'update_supplier_po_equipment', 'create_client_po', 'update_client_po', 'update_client_po_equipment', 'sales_hours_rows']) {
    assert.equal((CODE.match(new RegExp(`DROP FUNCTION public\\.${name}\\(`, 'g')) ?? []).length, 1, name)
    assert.equal((CODE.match(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')) ?? []).length, 1, name)
    assert.ok(CODE.indexOf(`DROP FUNCTION public.${name}(`) < CODE.indexOf(`FUNCTION public.${name}(`, CODE.indexOf(`DROP FUNCTION public.${name}(`) + 10), name)
  }
})

test('the new tokens carry their codes', () => {
  for (const [token, code] of [
    ['invalid_additional_shift_amount', '22023'],
    ['invalid_additional_shift_mode', '22023'],
    ['additional_shift_amount_not_allowed', '55000'],
    ['additional_shift_pct_not_allowed', '55000'],
    ['additional_shift_pct_missing', '55000'],
  ]) {
    const re = new RegExp(`RAISE EXCEPTION '${token}'\\s+USING ERRCODE = '(\\d+)'`, 'g')
    const codes = [...CODE.matchAll(re)].map((m) => m[1])
    assert.ok(codes.length > 0, token)
    assert.ok(codes.every((c) => c === code), `${token}: ${codes}`)
  }
})

test('every function created here has a fixed search_path', () => {
  const heads = CODE.match(/CREATE (?:OR REPLACE )?FUNCTION [\s\S]*?AS \$\$/g)
  assert.equal(heads.length, 14)
  for (const h of heads) assert.match(h, /SET search_path = public, pg_temp/)
})

test('the closing guard re-asserts the earlier rules and the new shape', () => {
  const g = CODE.slice(CODE.indexOf('DO $$'))
  for (const text of [
    "additional_shift_mode <> 'pct'",
    'an old signature is still there',
    'has more than one signature',
    "strpos(v_def, 'under_review') > 0",
    "strpos(v_def, 'po_approved_locked') = 0",
    "strpos(v_def, 'po_approved_locked') > 0",
    "strpos(v_def, 'po_has_no_lines') = 0",
    "strpos(v_def, 'card_pricing_approved_locked') = 0",
    "strpos(v_def, 'price = NULL') = 0",
    "strpos(v_def, 'link_cards_to_client_po') = 0",
    "strpos(v_def, 'invalid_reference_type') = 0",
    "'security_invoker=true' = ANY (k.reloptions)",
    "'supplier_additional_shift_amount', 'client_additional_shift_amount'",
    "'supplier_additional_missing', 'supplier_additional_amount'",
    "'client_additional_mode', 'entry_log_id', 'pending_note'",
    "'contractor_equipment_code', 'client_additional_mode', 'client_additional_amount'",
    'card_month_additional_amount_due(100, \'hour\', 10, 260, NULL) <> 1000',
  ]) {
    assert.ok(g.includes(text), text)
  }
  // strpos / position, never LIKE (an underscore is a wildcard there).
  assert.doesNotMatch(g, /\bLIKE\b/)
})
