const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0227 (0226 is the Takween scope of the same day; owner 2026-12-07, «نوع المستند والرقم خليهم اختياري, كذا
// بيكون فيه رقم داخلي لكل عقد صادر» and «اظهار ترقيم الشركات في جميع صفحات
// التشغيل»): an internal number for every rental contract, the reference
// optional, and «ترقيم الشركة» on the operations readers. The live site keeps
// working: same signatures, the views only gain trailing columns.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261207120000_0227_contract_number_company_code.sql'
const SQL = read(FILE)
const M0189 = read('20261111100000_0189_po_start_date_only.sql')
const M0195 = read('20261114120000_0195_nested_workshop_visits.sql')
const M0223 = read('20261205110000_0223_client_po_card_link.sql')
const M0225 = read('20261206100000_0225_card_month_review.sql')

const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function fn(code, name) {
  const start = code.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, `${name} is there`)
  const open = code.indexOf('AS $$', start)
  return code.slice(start, code.indexOf('$$;', open) + 3)
}
/** The parameter list (or RETURNS TABLE list) of a function, squashed. */
function params(code, name) {
  const body = fn(code, name)
  return squash(body.slice(body.indexOf('(') + 1, body.indexOf('\n)')))
}
/** Splits a SELECT list on top-level commas and returns the output names. */
function names(list) {
  const items = []
  let depth = 0
  let cur = ''
  for (const ch of list) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      items.push(cur)
      cur = ''
    } else cur += ch
  }
  items.push(cur)
  return items
    .map((i) => squash(i))
    .filter(Boolean)
    .map((i) => {
      const as = i.match(/\bAS\s+(\w+)$/i)
      if (as) return as[1]
      return i.match(/(\w+)$/)[1]
    })
}
/** The output columns of the LAST definition of a view in a file. */
function viewColumns(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?VIEW public\\.${name}\\n`, 'g')
  let start = -1
  let m
  while ((m = re.exec(code))) start = m.index
  assert.ok(start >= 0, `${name} is defined`)
  const sel = code.indexOf('SELECT', start)
  const from = code.indexOf('\nFROM ', sel)
  return names(strip(code.slice(sel + 6, from)))
}
function viewText(code, name) {
  const start = code.indexOf(`CREATE OR REPLACE VIEW public.${name}\n`)
  assert.ok(start >= 0, `${name} is re-created`)
  return code.slice(start, code.indexOf(';\n', start))
}

test('0227 is the single 0227 migration, after 0226 (Takween), LF only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0227_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261207100000_0226_takween_movements_scope.sql'))
  assert.doesNotMatch(SQL, /\r/)
})

test('the internal number: column, backfill keeping updated_at, constraints, trigger', () => {
  const s = squash(CODE)
  const add = s.indexOf('ALTER TABLE public.client_pos ADD COLUMN contract_number text;')
  const off = s.indexOf('ALTER TABLE public.client_pos DISABLE TRIGGER client_pos_updated_at;')
  const upd = s.indexOf('UPDATE public.client_pos p SET contract_number =')
  const on = s.indexOf('ALTER TABLE public.client_pos ENABLE TRIGGER client_pos_updated_at;')
  const notNull = s.indexOf('ALTER COLUMN contract_number SET NOT NULL')
  const trig = s.indexOf('CREATE TRIGGER client_pos_contract_number')
  assert.ok(add >= 0 && add < off && off < upd && upd < on && on < notNull && notNull < trig)
  assert.match(s, /PARTITION BY to_char\(p\.created_at AT TIME ZONE 'Asia\/Riyadh', 'YY'\) ORDER BY p\.created_at, p\.id/)
  assert.match(s, /INSERT INTO public\.client_po_contract_counters \(year, last_seq\) SELECT to_char\(p\.created_at AT TIME ZONE 'Asia\/Riyadh', 'YY'\)::smallint, count\(\*\)::integer FROM public\.client_pos p GROUP BY 1;/)
  assert.match(s, /ADD CONSTRAINT client_pos_contract_number_key UNIQUE \(contract_number\)/)
  assert.match(s, /ADD CONSTRAINT client_pos_contract_number_format CHECK \(contract_number ~ '\^RC\[0-9\]\{6,\}\$'\)/)
  assert.match(s, /BEFORE INSERT OR UPDATE OF contract_number ON public\.client_pos FOR EACH ROW EXECUTE FUNCTION public\.set_client_po_contract_number\(\)/)
  const t = fn(CODE, 'set_client_po_contract_number')
  assert.match(t, /NEW\.contract_number := public\.next_client_po_contract_number\(COALESCE\(NEW\.created_at, now\(\)\)\)/)
  assert.match(t, /'contract_number_immutable' USING ERRCODE = '55000'/)
  // No other trigger of client_pos is disabled.
  assert.equal((s.match(/DISABLE TRIGGER/g) || []).length, 1)
})

test('the generator mirrors 0136: per-year counter, RC + YY + 4 digits, nobody may call it', () => {
  const g = fn(CODE, 'next_client_po_contract_number')
  assert.match(g, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(g, /to_char\(COALESCE\(p_created_at, now\(\)\) AT TIME ZONE 'Asia\/Riyadh', 'YY'\)::smallint/)
  assert.match(g, /ON CONFLICT \(year\) DO UPDATE SET last_seq = public\.client_po_contract_counters\.last_seq \+ 1/)
  assert.match(g, /'RC' \|\| lpad\(v_year::text, 2, '0'\)/)
  assert.match(g, /WHEN v_seq < 10000 THEN lpad\(v_seq::text, 4, '0'\) ELSE v_seq::text END/)
  const s = squash(CODE)
  for (const sig of ['next_client_po_contract_number\\(timestamptz\\)', 'set_client_po_contract_number\\(\\)']) {
    assert.match(s, new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM PUBLIC, anon, authenticated;`))
    assert.doesNotMatch(s, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig}`))
    assert.match(s, new RegExp(`COMMENT ON FUNCTION public\\.${sig} IS`))
  }
  assert.match(s, /ALTER TABLE public\.client_po_contract_counters ENABLE ROW LEVEL SECURITY;/)
  assert.match(s, /REVOKE ALL ON TABLE public\.client_po_contract_counters FROM PUBLIC, anon, authenticated;/)
  assert.doesNotMatch(s, /CREATE POLICY/)
})

test('the reference is optional; a type needs a number', () => {
  const s = squash(CODE)
  assert.match(s, /ALTER COLUMN po_number DROP NOT NULL/)
  assert.match(s, /ADD CONSTRAINT client_pos_number_check CHECK \(po_number IS NULL OR \(po_number = btrim\(po_number\) AND po_number <> '' AND char_length\(po_number\) <= 60\)\)/)
  assert.match(s, /ADD CONSTRAINT client_pos_reference_type_needs_number CHECK \(reference_type IS NULL OR po_number IS NOT NULL\)/)
  // The per-company unique index is kept as it is (NULLs never collide).
  assert.doesNotMatch(s, /DROP INDEX[^;]*client_pos_company_number_unique/)
})

test('the writers keep their 0223 signatures, grants and tokens', () => {
  for (const name of ['create_client_po', 'update_client_po']) {
    assert.equal(params(CODE, name), params(strip(M0223), name), `${name} parameters`)
    assert.match(fn(CODE, name), new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`))
    assert.match(fn(CODE, name), /SECURITY DEFINER\nSET search_path = public, pg_temp/)
    assert.match(fn(CODE, name), /PERFORM public\.assert_sales_manage\(\);/)
    for (const token of ['invalid_po_number', 'duplicate_po_number', 'invalid_reference_type', 'invalid_additional_shift_pct']) {
      assert.match(fn(CODE, name), new RegExp(`'${token}'`), `${name} ${token}`)
    }
  }
  const s = squash(CODE)
  const c = 'create_client_po\\(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text\\)'
  const u = 'update_client_po\\(uuid, date, date, text, numeric, boolean, text, text\\)'
  for (const sig of [c, u]) {
    assert.match(s, new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM PUBLIC, anon;`))
    assert.match(s, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig} TO authenticated;`))
    assert.match(s, new RegExp(`COMMENT ON FUNCTION public\\.${sig} IS`))
  }
  assert.doesNotMatch(s, /DROP FUNCTION public\.(create|update)_client_po/)
})

test('create: a blank number is NULL (no CPO reference), the type follows, the id is returned', () => {
  const f = fn(CODE, 'create_client_po')
  assert.doesNotMatch(f, /next_client_po_ref/)
  assert.match(f, /RETURNS uuid/)
  assert.match(f, /RETURN v_id;/)
  assert.match(f, /IF v_number IS NOT NULL THEN\s+IF EXISTS \(/)
  assert.match(f, /IF v_number IS NULL THEN\s+v_reference_type := NULL;/)
  assert.match(f, /RETURNING id, contract_number INTO v_id, v_contract_number;/)
  assert.match(f, /'contract_number', v_contract_number/)
})

test('update: NULL keeps the number, blank clears it, the type follows', () => {
  const f = fn(CODE, 'update_client_po')
  assert.match(f, /IF p_po_number IS NULL THEN\s+v_number := v_po\.po_number;\s+ELSE\s+v_number := NULLIF\(btrim\(p_po_number\), ''\);\s+IF v_number IS NOT NULL THEN/)
  assert.match(f, /IF v_number IS NULL THEN\s+v_reference_type := NULL;/)
  assert.match(f, /AND v_number IS NOT DISTINCT FROM v_po\.po_number/)
  assert.doesNotMatch(f, /contract_number\s*=/)
})

test('the views keep every column in place and only append', () => {
  const cases = [
    ['sales_equipment_cards', M0223, ['client_po_internal_number', 'contractor_equipment_code']],
    ['sales_card_months', M0225, ['client_po_internal_number', 'contractor_equipment_code']],
    ['sales_card_month_slots', M0225, ['client_po_internal_number', 'contractor_equipment_code']],
    ['sales_po_units', M0189, ['contract_number', 'contractor_equipment_code']],
    // 0195 is their latest definition (no later file re-created them).
    ['purchasing_site_visits', M0195, []],
    ['purchasing_site_units', M0195, []],
  ]
  for (const [name, old, added] of cases) {
    const before = viewColumns(old, name)
    const after = viewColumns(SQL, name)
    assert.ok(before.length > 10, `${name} parsed`)
    assert.deepEqual(after, [...before, ...added], name)
    const text = viewText(SQL, name)
    assert.match(text, /WITH \(security_invoker = true\)/, `${name} security_invoker`)
    assert.match(SQL, new RegExp(`COMMENT ON VIEW public\\.${name} IS\\n  '[^\\n]*0227`), `${name} comment`)
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${name} FROM PUBLIC, anon;\\nGRANT SELECT ON public\\.${name} TO authenticated;`))
  }
  assert.doesNotMatch(CODE, /DROP VIEW/)
})

test('the display numbers fall back to the internal number', () => {
  assert.match(viewText(CODE, 'sales_equipment_cards'), /COALESCE\(p\.po_number, p\.contract_number\) AS client_po_number/)
  assert.match(viewText(CODE, 'sales_equipment_cards'), /p\.contract_number AS client_po_internal_number/)
  assert.match(viewText(CODE, 'sales_equipment_cards'), /el\.contractor_equipment_code\nFROM/)
  assert.match(viewText(CODE, 'sales_po_units'), /COALESCE\(p\.po_number, p\.contract_number\) AS po_number/)
  assert.match(viewText(CODE, 'sales_po_units'), /LEFT JOIN public\.entry_exit_logs el ON el\.id = c\.entry_log_id/)
  // The site views: only the two client lookups change; the supplier PO
  // lookups (po, party_po) stay as they are.
  for (const name of ['purchasing_site_visits', 'purchasing_site_units']) {
    const t = viewText(CODE, name)
    assert.equal((t.match(/SELECT p\.id, COALESCE\(p\.po_number, p\.contract_number\) AS po_number\n  FROM public\.client_po/g) || []).length, 2, name)
    assert.equal((t.match(/SELECT p\.id, p\.po_number\n  FROM public\.supplier_po/g) || []).length, 2, name)
    assert.match(t, /cpo\.po_number AS client_po_number/)
    assert.match(t, /project_cpo\.po_number AS project_client_po_number/)
    // Otherwise the 0195 text verbatim.
    const old = M0195.slice(M0195.indexOf(`CREATE OR REPLACE VIEW public.${name}\n`))
    const oldText = old.slice(0, old.indexOf(';\n'))
    const norm = (x) =>
      squash(strip(x).replace(/COALESCE\(p\.po_number, p\.contract_number\) AS po_number/g, 'p.po_number'))
    assert.equal(norm(viewText(SQL, name)), norm(oldText), `${name} is 0195 verbatim`)
  }
  // 0195 is their latest definition before 0227. 0252 re-creates
  // purchasing_site_visits (the Al-Azani visits left out, no earlier-card
  // fallback); tests/alazaniCardRule0252.test.cjs checks it is this body
  // plus that.
  const M0252 = '20261216150000_0252_alazani_card_rule.sql'
  for (const f of fs.readdirSync(DIR).filter((x) => x > '20261114120000_0195_nested_workshop_visits.sql' && x !== FILE)) {
    assert.doesNotMatch(
      read(f),
      f === M0252 ? /VIEW public\.purchasing_site_units\b/ : /VIEW public\.purchasing_site_(visits|units)\b/,
      f,
    )
  }
})

test('sales_hours_rows: same body, contractor_equipment_code appended, grants restated', () => {
  const before = params(strip(M0225), 'sales_hours_rows')
  const after = params(CODE, 'sales_hours_rows')
  assert.equal(after, `${before}, contractor_equipment_code text`)
  const s = squash(CODE)
  assert.match(s, /DROP FUNCTION public\.sales_hours_rows\(date\); CREATE FUNCTION public\.sales_hours_rows\(p_month date\)/)
  assert.match(fn(CODE, 'sales_hours_rows'), /SECURITY INVOKER\nSET search_path = public, pg_temp/)
  assert.match(fn(CODE, 'sales_hours_rows'), /sc\.contractor_equipment_code\n  FROM mo/)
  assert.match(s, /REVOKE ALL ON FUNCTION public\.sales_hours_rows\(date\) FROM PUBLIC, anon;/)
  assert.match(s, /GRANT EXECUTE ON FUNCTION public\.sales_hours_rows\(date\) TO authenticated;/)
  assert.match(SQL, /COMMENT ON FUNCTION public\.sales_hours_rows\(date\) IS\n  '0225\/0227:/)
})

test('the closing guard checks the numbers, the nullable reference and the trailing columns', () => {
  const guard = CODE.slice(CODE.lastIndexOf('DO $$'))
  assert.match(guard, /contract\(s\) without a valid internal number/)
  assert.match(guard, /are not unique/)
  assert.match(guard, /a yearly counter is behind its numbers/)
  assert.match(guard, /po_number is still NOT NULL/)
  assert.match(guard, /does not end with the new columns/)
  assert.match(guard, /is not security_invoker/)
})

test('nothing else: no permission key, no policy, no movement change', () => {
  assert.doesNotMatch(CODE, /INSERT INTO public\.permissions/)
  assert.doesNotMatch(CODE, /CREATE POLICY|DROP POLICY|ALTER POLICY/)
  assert.doesNotMatch(CODE, /ALTER TABLE public\.entry_exit_logs|UPDATE public\.entry_exit_logs/)
})
