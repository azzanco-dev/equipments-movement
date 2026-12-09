const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0237 (owner 2026-12-09, «خلي ايجار الاضافي حق الموردين على مستوى
// المعدة»): the SUPPLIER «ايجار الدوام الاضافي» is PER UNIT again — one
// optional amount on each supplier PO line, in that line's own price unit —
// on top of the applied 0235 (which held one amount on the PO header). The
// client side stays on the contract as 0235 made it. Static checks on the
// migration text, no database.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261209160000_0237_supplier_additional_amount_per_unit.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The latest definition of an object in a (comment-free) text.
function obj(code, kind, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?${kind} public\\.${name}\\b`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${kind} ${name} is there`)
  if (kind === 'VIEW') return code.slice(last, code.indexOf(';', last) + 1)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
const body = (def) => def.slice(def.indexOf('AS $$'))
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)

// The latest definition of an object in the migrations BEFORE 0237.
function latestBefore(kind, name) {
  const files = fs.readdirSync(DIR).filter((f) => f < FILE).sort()
  const re = new RegExp(`CREATE (?:OR REPLACE )?${kind} public\\.${name}\\b`)
  const file = files.filter((f) => re.test(strip(read(f)))).pop()
  assert.ok(file, `${name} has an earlier definition`)
  return { file, def: obj(strip(read(file)), kind, name) }
}

// new = old with exactly these lines removed and these lines added (trimmed,
// comment-free lines, in order), through a longest-common-subsequence diff.
function diff(oldLines, newLines) {
  const n = oldLines.length
  const m = newLines.length
  const t = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      t[i][j] = oldLines[i] === newLines[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
    }
  }
  const removed = []
  const added = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) { i++; j++ } else if (t[i + 1][j] >= t[i][j + 1]) removed.push(oldLines[i++])
    else added.push(newLines[j++])
  }
  while (i < n) removed.push(oldLines[i++])
  while (j < m) added.push(newLines[j++])
  return { removed, added }
}
function sameExcept(oldText, newText, removed, added, label) {
  const d = diff(L(oldText), L(newText))
  assert.deepEqual(d.removed, removed, label + ': removed lines')
  assert.deepEqual(d.added, added, label + ': added lines')
}

function granted(sig) {
  const s = esc(sig)
  assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${s} IS`), `comment ${sig}`)
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${s}\\s+FROM PUBLIC, anon;`), `revoke ${sig}`)
  assert.match(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}\\s+TO authenticated;`), `grant ${sig}`)
}
function definerFixedPath(def, label) {
  assert.match(def, /\bSECURITY DEFINER\s+SET search_path = public, pg_temp\s+AS \$\$/, label)
}

test('0237 is one migration after 0235 and 0236, LF only, plain dollar quotes, ends with the schema reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0237_/.test(f)).length, 1)
  for (const n of ['0234', '0235', '0236']) {
    const i = files.findIndex((f) => f.includes(`_${n}_`))
    assert.ok(i >= 0 && files.indexOf(FILE) > i, n)
  }
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL, /NOTIFY pgrst, 'reload schema';\n$/)
  for (const tag of ['$m35$', '$m36$', '$m37$', '$outer$', '$q$']) assert.ok(!SQL.includes(tag), tag)
  assert.equal((CODE.match(/^DO \$\$/gm) ?? []).length, 2)
})

test('the header carries the decision, the rollout and read-only checks', () => {
  for (const text of [
    'خلي ايجار الاضافي حق الموردين على مستوى',
    'APPLIED 0235',
    'CLIENT: unchanged',
    'Rollout:',
    'READ-ONLY checks for the rehearsal',
    'invalid_additional_shift_amount (22023)',
    'whether 0236',
  ]) {
    assert.ok(SQL.includes(text), text)
  }
})

test('A: the line column, nullable, no default, 0 to 9999999999.99, with a comment', () => {
  assert.match(
    squash(CODE),
    /ALTER TABLE public\.supplier_po_equipment ADD COLUMN additional_shift_amount numeric\(12, 2\) CONSTRAINT supplier_po_equipment_additional_shift_amount_check CHECK \(additional_shift_amount IS NULL OR \(additional_shift_amount >= 0 AND additional_shift_amount <= 9999999999\.99\)\);/,
  )
  assert.match(CODE, /COMMENT ON COLUMN public\.supplier_po_equipment\.additional_shift_amount IS/)
  assert.doesNotMatch(CODE, /client_po_equipment\s+ADD COLUMN/)
})

test('B: copy without moving updated_at, then the view, then the PO column is dropped', () => {
  const c = squash(CODE)
  const disable1 = c.indexOf('ALTER TABLE public.supplier_po_equipment DISABLE TRIGGER supplier_po_equipment_updated_at;')
  const disable2 = c.indexOf('ALTER TABLE public.supplier_po_equipment DISABLE TRIGGER supplier_po_equipment_touch_po;')
  const update = c.indexOf('UPDATE public.supplier_po_equipment l SET additional_shift_amount = p.additional_shift_amount FROM public.supplier_pos p WHERE p.id = l.supplier_po_id AND p.additional_shift_amount IS NOT NULL AND l.additional_shift_amount IS NULL;')
  const enable1 = c.indexOf('ALTER TABLE public.supplier_po_equipment ENABLE TRIGGER supplier_po_equipment_touch_po;')
  const enable2 = c.indexOf('ALTER TABLE public.supplier_po_equipment ENABLE TRIGGER supplier_po_equipment_updated_at;')
  const view = c.indexOf('CREATE OR REPLACE VIEW public.sales_equipment_cards')
  const dropCheck = c.indexOf('ALTER TABLE public.supplier_pos DROP CONSTRAINT supplier_pos_additional_shift_amount_check;')
  const dropCol = c.indexOf('ALTER TABLE public.supplier_pos DROP COLUMN additional_shift_amount;')
  for (const [k, v] of Object.entries({ disable1, disable2, update, enable1, enable2, view, dropCheck, dropCol })) {
    assert.ok(v >= 0, k)
  }
  assert.ok(disable1 < update && disable2 < update && update < enable1 && update < enable2, 'triggers off around the copy')
  assert.ok(enable2 < view && view < dropCheck && dropCheck < dropCol, 'the view is replaced before the drop')
  // Exactly one data statement, and no PO event for it.
  assert.equal((CODE.match(/^UPDATE public\./gm) ?? []).length, 1)
  assert.equal((CODE.match(/DISABLE TRIGGER/g) ?? []).length, 2)
  assert.equal((CODE.match(/ENABLE TRIGGER/g) ?? []).length, 2)
  // A check right after the copy.
  assert.ok(c.indexOf("'0237: a line of a PO with a header amount did not take it'") > update)
  // No CASCADE anywhere.
  assert.doesNotMatch(CODE, /\bCASCADE\b/)
})

test('B2: sales_equipment_cards is the 0235 view with only the supplier amount from the line', () => {
  const src = latestBefore('VIEW', 'sales_equipment_cards')
  assert.equal(src.file, '20261209120000_0235_additional_shift_amount.sql')
  const v = obj(CODE, 'VIEW', 'sales_equipment_cards')
  sameExcept(
    src.def,
    v,
    ['sp2.additional_shift_amount AS supplier_additional_shift_amount'],
    ['sl.additional_shift_amount AS supplier_additional_shift_amount'],
    'sales_equipment_cards',
  )
  assert.match(v, /WITH \(security_invoker = true\)/)
  assert.match(SQL, /COMMENT ON VIEW public\.sales_equipment_cards IS\s+'[^']*0235 \/ 0237: one row/)
  assert.match(CODE, /REVOKE ALL ON public\.sales_equipment_cards FROM PUBLIC, anon;/)
  assert.match(CODE, /GRANT SELECT ON public\.sales_equipment_cards TO authenticated;/)
})

test('the month views and sales_hours_rows are not recreated (they read the amount through the cards view)', () => {
  for (const re of [
    /CREATE (OR REPLACE )?VIEW public\.sales_card_months\b/,
    /CREATE (OR REPLACE )?VIEW public\.sales_card_month_slots\b/,
    /FUNCTION public\.sales_hours_rows\(/,
    /FUNCTION public\.record_equipment_card_month\(/,
  ]) {
    assert.doesNotMatch(CODE.replace(/COMMENT ON FUNCTION[^\n]*/g, ''), re)
  }
  // 0235 reads the supplier amount only through sc. in the two month views.
  const m35 = strip(read('20261209120000_0235_additional_shift_amount.sql'))
  for (const name of ['sales_card_months', 'sales_card_month_slots']) {
    const v = obj(m35, 'VIEW', name)
    assert.ok(v.includes('sc.supplier_additional_shift_amount'), name)
    assert.doesNotMatch(v, /supplier_pos|sp2\.additional_shift_amount/, name)
  }
  assert.doesNotMatch(obj(m35, 'FUNCTION', 'sales_hours_rows'), /supplier_additional_shift_amount|supplier_pos/)
  // Their comments follow the line.
  assert.match(SQL, /COMMENT ON VIEW public\.sales_card_months IS\s+'0172\/0185\/0189\/0225\/0227\/0235\/0237:/)
  assert.match(SQL, /COMMENT ON VIEW public\.sales_card_month_slots IS\s+'0172\/0185\/0189\/0225\/0227\/0232\/0235\/0237:/)
})

test('the client side of 0235 is not touched', () => {
  for (const re of [
    /FUNCTION public\.create_client_po\(/,
    /FUNCTION public\.update_client_po\(/,
    /FUNCTION public\.card_month_effective_additional\(/,
    /CREATE (OR REPLACE )?FUNCTION public\.card_month_additional_amount_due\(/,
    /FUNCTION public\.follow_card_rate_unit_from_supplier_line\(/,
    /FUNCTION public\.link_cards_to_client_po\(/,
    /FUNCTION public\.update_client_po_equipment\(/,
    /FUNCTION public\.update_supplier_po_equipment_price\(/,
    /ALTER TABLE public\.client_pos/,
    /ALTER TABLE public\.client_po_equipment/,
  ]) {
    assert.doesNotMatch(CODE.replace(/COMMENT ON FUNCTION public\.card_month_additional_amount_due[^\n]*\n[^\n]*/g, ''), re)
  }
})

test('C1: add_supplier_po_equipment — the six-argument function dropped, the live body plus the amount', () => {
  assert.match(CODE, /DROP FUNCTION public\.add_supplier_po_equipment\(uuid, uuid, numeric, text, text, uuid\);\s+CREATE FUNCTION public\.add_supplier_po_equipment\(/)
  const src = latestBefore('FUNCTION', 'add_supplier_po_equipment')
  assert.equal(src.file, '20261114100000_0194_po_free_start_date.sql')
  const def = obj(CODE, 'FUNCTION', 'add_supplier_po_equipment')
  assert.match(squash(def), /p_entry_log_id uuid DEFAULT NULL, p_additional_shift_amount numeric DEFAULT NULL \) RETURNS uuid/)
  definerFixedPath(def, 'add_supplier_po_equipment')
  sameExcept(
    body(src.def),
    body(def),
    [
      'supplier_po_id, equipment_card_id, price, note, rate_unit',
      "v_po.id, v_card_id, p_price, NULLIF(btrim(p_note), ''), v_rate_unit",
      "'entry_log_id', v_entry.id",
    ],
    [
      'IF p_additional_shift_amount IS NOT NULL',
      "AND (p_additional_shift_amount = 'NaN'::numeric",
      'OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN',
      "RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';",
      'END IF;',
      'supplier_po_id, equipment_card_id, price, note, rate_unit,',
      'additional_shift_amount',
      "v_po.id, v_card_id, p_price, NULLIF(btrim(p_note), ''), v_rate_unit,",
      'round(p_additional_shift_amount, 2)',
      "'entry_log_id', v_entry.id,",
      "'additional_shift_amount', round(p_additional_shift_amount, 2)",
    ],
    'add_supplier_po_equipment',
  )
  assert.ok(def.includes('po_approved_locked'))
  granted('add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid, numeric)')
})

test('C2: create_supplier_po — back to eight arguments, each item may carry its amount', () => {
  assert.match(CODE, /DROP FUNCTION public\.create_supplier_po\(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric\);\s+CREATE FUNCTION public\.create_supplier_po\(/)
  const src = latestBefore('FUNCTION', 'create_supplier_po')
  assert.equal(src.file, '20261209120000_0235_additional_shift_amount.sql')
  const def = obj(CODE, 'FUNCTION', 'create_supplier_po')
  assert.match(squash(def), /p_equipment jsonb DEFAULT '\[\]'::jsonb, p_additional_shift_pct numeric DEFAULT NULL \) RETURNS uuid/)
  assert.doesNotMatch(def, /p_additional_shift_amount/)
  definerFixedPath(def, 'create_supplier_po')
  sameExcept(
    body(src.def),
    body(def),
    [
      'IF p_additional_shift_amount IS NOT NULL',
      "AND (p_additional_shift_amount = 'NaN'::numeric",
      'OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN',
      // (its RAISE and END IF lines are kept, inside the new item loop)
      'start_date, notes, created_by, additional_shift_amount',
      "NULLIF(btrim(p_notes), ''), auth.uid(), round(p_additional_shift_amount, 2)",
      "'additional_shift_pct', v_pct,",
      "'additional_shift_amount', round(p_additional_shift_amount, 2)",
      "NULLIF(v_item->>'entry_log_id', '')::uuid",
    ],
    [
      'FOR v_item IN SELECT value FROM jsonb_array_elements(p_equipment)',
      'LOOP',
      "IF jsonb_typeof(v_item) = 'object'",
      "AND (COALESCE(jsonb_typeof(v_item -> 'additional_shift_amount'), 'null') NOT IN ('number', 'null')",
      "OR (jsonb_typeof(v_item -> 'additional_shift_amount') = 'number'",
      "AND ((v_item ->> 'additional_shift_amount')::numeric < 0",
      "OR (v_item ->> 'additional_shift_amount')::numeric > 9999999999.99))) THEN",
      'END LOOP;',
      'start_date, notes, created_by',
      "NULLIF(btrim(p_notes), ''), auth.uid()",
      "'additional_shift_pct', v_pct",
      "NULLIF(v_item->>'entry_log_id', '')::uuid,",
      "NULLIF(v_item->>'additional_shift_amount', '')::numeric",
    ],
    'create_supplier_po',
  )
  // The validation comes before the draft reference is taken.
  assert.ok(def.indexOf("'invalid_additional_shift_amount'") < def.indexOf('next_supplier_po_draft_ref()'))
  // The 0193 rule is kept.
  assert.ok(def.includes('po_has_no_lines'))
  granted('create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)')
})

test('C3: update_supplier_po — back to four arguments and the 0224 body', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_supplier_po\(uuid, date, text, numeric, numeric, boolean\);\s+CREATE FUNCTION public\.update_supplier_po\(/)
  const src = obj(strip(read('20261205120000_0224_supplier_po_additional_shift.sql')), 'FUNCTION', 'update_supplier_po')
  const def = obj(CODE, 'FUNCTION', 'update_supplier_po')
  assert.deepEqual(L(def), L(src))
  assert.doesNotMatch(def, /additional_shift_amount/)
  granted('update_supplier_po(uuid, date, text, numeric)')
})

test('C4: update_supplier_po_equipment — draft only as live, the amount, cleared on a unit change', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_supplier_po_equipment\(uuid, numeric, text, text\);\s+CREATE FUNCTION public\.update_supplier_po_equipment\(/)
  const src = latestBefore('FUNCTION', 'update_supplier_po_equipment')
  const def = obj(CODE, 'FUNCTION', 'update_supplier_po_equipment')
  assert.match(squash(def), /p_rate_unit text DEFAULT NULL, p_additional_shift_amount numeric DEFAULT NULL, p_clear_additional_shift_amount boolean DEFAULT false \) RETURNS void/)
  definerFixedPath(def, 'update_supplier_po_equipment')
  sameExcept(
    body(src.def),
    body(def),
    [
      'AND v_rate_unit = v_line.rate_unit THEN',
      'rate_unit = v_rate_unit',
      "'new_rate_unit', v_rate_unit",
    ],
    [
      'v_amount numeric(12, 2);',
      'IF COALESCE(p_clear_additional_shift_amount, false) AND p_additional_shift_amount IS NOT NULL THEN',
      "RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';",
      'END IF;',
      'IF p_additional_shift_amount IS NOT NULL',
      "AND (p_additional_shift_amount = 'NaN'::numeric",
      'OR p_additional_shift_amount < 0 OR p_additional_shift_amount > 9999999999.99) THEN',
      "RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023';",
      'END IF;',
      'v_amount := CASE',
      'WHEN COALESCE(p_clear_additional_shift_amount, false) THEN NULL',
      'WHEN p_additional_shift_amount IS NOT NULL THEN round(p_additional_shift_amount, 2)',
      'WHEN v_rate_unit <> v_line.rate_unit THEN NULL',
      'ELSE v_line.additional_shift_amount',
      'END;',
      'AND v_rate_unit = v_line.rate_unit',
      'AND v_amount IS NOT DISTINCT FROM v_line.additional_shift_amount THEN',
      'rate_unit = v_rate_unit,',
      'additional_shift_amount = v_amount',
      "'new_rate_unit', v_rate_unit,",
      "'old_additional_shift_amount', v_line.additional_shift_amount,",
      "'new_additional_shift_amount', v_amount",
    ],
    'update_supplier_po_equipment',
  )
  assert.ok(def.includes('po_approved_locked'))
  granted('update_supplier_po_equipment(uuid, numeric, text, text, numeric, boolean)')
})

test('C5: set_supplier_po_line_additional_amount — the amount alone, draft or approved, one event', () => {
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.set_supplier_po_line_additional_amount/)
  const def = obj(CODE, 'FUNCTION', 'set_supplier_po_line_additional_amount')
  const s = squash(def)
  assert.match(s, /set_supplier_po_line_additional_amount\( p_line_id uuid, p_amount numeric \) RETURNS void/)
  definerFixedPath(def, 'set_supplier_po_line_additional_amount')
  assert.ok(s.indexOf('PERFORM public.assert_purchasing_manage();') >= 0)
  // The line first, then its PO.
  const lineLock = s.indexOf('FROM public.supplier_po_equipment l WHERE l.id = p_line_id FOR UPDATE;')
  const poLock = s.indexOf('FROM public.supplier_pos p WHERE p.id = v_line.supplier_po_id FOR UPDATE;')
  assert.ok(lineLock >= 0 && poLock > lineLock)
  // No approval lock: it works on an approved PO.
  assert.doesNotMatch(def, /po_approved_locked/)
  assert.match(s, /RAISE EXCEPTION 'invalid_additional_shift_amount' USING ERRCODE = '22023'/)
  assert.match(s, /IF v_amount IS NOT DISTINCT FROM v_line\.additional_shift_amount THEN RETURN; END IF;/)
  // It writes the amount only.
  assert.equal((def.match(/^\s*UPDATE /gm) ?? []).length, 1)
  assert.match(s, /UPDATE public\.supplier_po_equipment SET additional_shift_amount = v_amount WHERE id = v_line\.id;/)
  assert.match(
    s,
    /'line_updated', jsonb_build_object\( 'line_id', v_line\.id, 'equipment_id', v_equipment_id, 'equipment_code', v_code, 'old_additional_shift_amount', v_line\.additional_shift_amount, 'new_additional_shift_amount', v_amount, 'po_approval_status', v_approval \)/,
  )
  granted('set_supplier_po_line_additional_amount(uuid, numeric)')
})

test('E: no new token', () => {
  const tokens = new Set([...CODE.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1]))
  const known = new Set()
  for (const f of fs.readdirSync(DIR).filter((x) => x < FILE)) {
    for (const m of strip(read(f)).matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)) known.add(m[1])
  }
  for (const t of tokens) assert.ok(known.has(t), t)
  assert.ok(tokens.has('invalid_additional_shift_amount'))
})

test('F: the closing guard checks the shape', () => {
  const g = CODE.slice(CODE.lastIndexOf('DO $$'))
  for (const text of [
    "table_name = 'supplier_po_equipment'",
    "'0237: supplier_pos.additional_shift_amount is still there'",
    "'0237: the client side of 0235 changed'",
    "'public.add_supplier_po_equipment(uuid, uuid, numeric, text, text, uuid)'",
    "'public.create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric, numeric)'",
    "'public.update_supplier_po(uuid, date, text, numeric, numeric, boolean)'",
    "'public.update_supplier_po_equipment(uuid, numeric, text, text)'",
    "'public.set_supplier_po_line_additional_amount(uuid, numeric)'",
    "has_function_privilege('anon', v_sig, 'EXECUTE')",
    "'search_path=public, pg_temp' = ANY (p.proconfig)",
    'update_supplier_po_equipment_price(uuid, numeric)',
    "'0237: sales_equipment_cards changed its columns'",
    'pg_temp.m0237_card_cols',
    "'sl.additional_shift_amount AS supplier_additional_shift_amount'",
    'security_invoker=true',
  ]) {
    assert.ok(g.includes(text), text)
  }
  // The column list is saved before the view is replaced.
  assert.ok(CODE.indexOf('CREATE TEMP TABLE m0237_card_cols') < CODE.indexOf('CREATE OR REPLACE VIEW public.sales_equipment_cards'))
  assert.match(g, /DROP TABLE pg_temp\.m0237_card_cols;/)
})
