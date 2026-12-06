const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0223 (owner 2026-12-05, evening): «لا يكون في العقد» — the
// client price lives on the rental contract's unit line; the price unit lives
// once on the card (purchasing's); the card is the link between the
// documents. The legacy card price stays in force until the unit is linked
// to a contract.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261205110000_0223_client_po_card_link.sql'
const SQL = read(FILE)
const M0169 = read('20261102120000_0169_client_pos.sql')
const M0185 = read('20261108100000_0185_price_units_days_card_end.sql')
const M0190 = read('20261111110000_0190_po_number_at_approval.sql')
const M0193 = read('20261112100000_0193_movement_po_lock_delete_draft.sql')
const M0222 = read('20261205100000_0222_additional_shift_pct_columns.sql')

const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function fn(code, name) {
  const start = code.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, `${name} is there`)
  const open = code.indexOf('AS $$', start)
  return code.slice(start, code.indexOf('$$;', open) + 3)
}
/** The body between AS $$ and $$; only. */
const body = (code, name) => {
  const whole = fn(code, name)
  return whole.slice(whole.indexOf('AS $$') + 5, whole.lastIndexOf('$$;'))
}
function granted(sig) {
  const s = sig.replace(/[()]/g, (c) => `\\${c}`)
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
function definer(name, language = 'plpgsql') {
  assert.match(
    squash(fn(CODE, name)),
    new RegExp(`LANGUAGE ${language} (STABLE )?SECURITY DEFINER SET search_path = public, pg_temp AS \\$\\$`),
    name,
  )
}

test('0223 is the single 0223 migration, after 0222, LF only', () => {
  const files = fs.readdirSync(DIR)
  assert.equal(files.filter((f) => /_0223_/.test(f)).length, 1)
  assert.ok(FILE > '20261205100000_0222_additional_shift_pct_columns.sql')
  assert.ok(!SQL.includes('\r'))
})

test('the header quotes the owner and carries read-only rehearsal checks', () => {
  const header = SQL.slice(0, SQL.indexOf('-- A. The client PO events gain'))
  for (const quote of [
    'لا يكون في العقد',
    'الفكرة من الكرت انه يربط المستندات ببعض',
    'تمام امشي عليه',
  ]) {
    assert.ok(header.includes(quote), quote)
  }
  assert.match(header, /READ-ONLY checks for the rehearsal/)
  assert.match(header, /KNOWN GAPS/)
  assert.match(header, /OR DELETE ON supplier_po_equipment/)
  assert.match(header, /تتفرغ القيمة/)
  // The quantity kept under the new unit is a gap to ask about; the deleted
  // latest line is no longer one.
  assert.match(header, /contract QUANTITY \(counted in the price unit\) is kept/)
  assert.doesNotMatch(header, /DELETED \(the previous line's unit does not come back/)
  assert.match(header, /On a DELETE it locks\s+-- the card row/)
  assert.match(header, /--\s+WHERE c\.rate_unit <> s\.rate_unit/)
  assert.match(header, /unit_differs/)
  assert.match(header, /client_price_source/)
  const queries = header.slice(header.indexOf('READ-ONLY'))
  assert.doesNotMatch(queries, /--\s+(UPDATE|INSERT|DELETE)\b/)
})

test('the client PO events gain equipment_removed (0169 list kept)', () => {
  assert.match(
    squash(CODE),
    /DROP CONSTRAINT client_po_events_type_check; ALTER TABLE public\.client_po_events ADD CONSTRAINT client_po_events_type_check CHECK \( event_type IN \( 'created', 'updated', 'equipment_added', 'line_updated', 'price_changed', 'closed', 'equipment_removed' \) \);/,
  )
  assert.match(M0169, /event_type IN \('created', 'updated', 'equipment_added', 'line_updated', 'price_changed', 'closed'\)/)
})

test('the card is no longer a price source: the first draft objects are gone', () => {
  assert.match(CODE, /DROP TRIGGER IF EXISTS sync_client_lines_from_card_price ON public\.equipment_cards;/)
  assert.match(CODE, /DROP FUNCTION IF EXISTS public\.sync_client_lines_from_card_price\(\);/)
  assert.match(CODE, /DROP TRIGGER IF EXISTS supplier_po_equipment_card_price_unit ON public\.supplier_po_equipment;/)
  assert.match(CODE, /DROP FUNCTION IF EXISTS public\.follow_card_price_unit_from_supplier_line\(\);/)
  assert.doesNotMatch(CODE, /CREATE (OR REPLACE )?FUNCTION public\.sync_client_lines_from_card_price/)
  assert.doesNotMatch(CODE, /CREATE TRIGGER sync_client_lines_from_card_price/)
  // No backfill copies a contract line's price into the card.
  assert.doesNotMatch(CODE, /SET client_price = (s|l)\./)
  assert.equal((CODE.match(/SET client_price = /g) || []).length, 1, 'only the 0185 legacy path writes the card price')
  assert.doesNotMatch(CODE, /client_price_unit = s\./)
})

test('the backfill: the card unit from the latest supplier line, open lines follow, no updated_at moves', () => {
  const off = CODE.indexOf('ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;')
  const on = CODE.indexOf('ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;')
  assert.ok(off > 0 && on > off)
  const block = CODE.slice(off, on)
  assert.match(block, /DISABLE TRIGGER client_po_equipment_updated_at;/)
  assert.match(block, /DISABLE TRIGGER client_po_equipment_touch_po;/)
  assert.match(block, /ENABLE TRIGGER client_po_equipment_touch_po;/)
  assert.match(block, /ENABLE TRIGGER client_po_equipment_updated_at;/)
  assert.match(block, /SET rate_unit = s\.rate_unit/)
  assert.match(block, /ORDER BY sl\.equipment_card_id, sp\.created_at DESC, sp\.id DESC/)
  assert.match(block, /AND c\.rate_unit <> s\.rate_unit;/)
  // Owner 2026-12-06: unit B113 is left as it is, in the backfill and in the guard.
  assert.match(block, /upper\(btrim\(e\.code\)\) = 'B113'/)
  assert.equal(CODE.split("upper(btrim(e.code)) = 'B113'").length - 1, 2)
  assert.match(block, /SET rate_unit = c\.rate_unit/)
  assert.match(block, /AND p\.status = 'open'/)
  assert.match(block, /'via', '0223'/)
  // Only the units: no price, no legacy column, no pricing state.
  assert.doesNotMatch(block, /client_price|pricing_status/)
  // Both new triggers are created after the backfill.
  assert.ok(CODE.indexOf('CREATE TRIGGER client_po_equipment_card_rate_unit') > on)
  assert.ok(CODE.indexOf('CREATE TRIGGER supplier_po_equipment_card_rate_unit') > on)
})

test('the effective client price helper: contract line first, legacy otherwise, nobody executes it', () => {
  definer('equipment_card_effective_client_price', 'sql')
  nobody('equipment_card_effective_client_price(uuid)')
  const b = body(CODE, 'equipment_card_effective_client_price')
  assert.match(b, /CASE WHEN cl\.line_id IS NOT NULL THEN cl\.price ELSE c\.client_price END/)
  assert.match(b, /WHEN cl\.line_id IS NOT NULL THEN 'contract'/)
  assert.match(b, /WHEN c\.client_price IS NOT NULL THEN 'card'/)
  // The exact lateral of sales_equipment_cards.
  assert.match(b, /ORDER BY \(p\.status = 'open'\) DESC, p\.created_at DESC, p\.id DESC/)
  assert.match(strip(M0222), /ORDER BY \(p\.status = 'open'\) DESC, p\.created_at DESC, p\.id DESC/)
})

test('the client line guard: BEFORE INSERT OR UPDATE OF rate_unit, the card unit, its token', () => {
  definer('guard_client_line_rate_unit')
  nobody('guard_client_line_rate_unit()')
  assert.match(
    squash(CODE),
    /CREATE TRIGGER client_po_equipment_card_rate_unit BEFORE INSERT OR UPDATE OF rate_unit, equipment_card_id ON public\.client_po_equipment FOR EACH ROW EXECUTE FUNCTION public\.guard_client_line_rate_unit\(\);/,
  )
  const b = body(CODE, 'guard_client_line_rate_unit')
  assert.match(b, /NEW\.rate_unit IS DISTINCT FROM v_card_unit/)
  assert.match(b, /'card_price_unit_from_supplier'\s+USING ERRCODE = '55000',\s+DETAIL = v_card_unit/)
})

test('the supplier unit trigger: the card unit, the open client lines, an approved pricing back to draft', () => {
  definer('follow_card_rate_unit_from_supplier_line')
  nobody('follow_card_rate_unit_from_supplier_line()')
  assert.match(
    squash(CODE),
    /CREATE TRIGGER supplier_po_equipment_card_rate_unit AFTER INSERT OR UPDATE OF rate_unit OR DELETE ON public\.supplier_po_equipment FOR EACH ROW EXECUTE FUNCTION public\.follow_card_rate_unit_from_supplier_line\(\);/,
  )
  const b = body(CODE, 'follow_card_rate_unit_from_supplier_line')
  assert.equal((b.match(/ORDER BY sp\.created_at DESC, sp\.id DESC/g) || []).length, 2, 'the 0189 order on both paths')
  assert.match(b, /IF v_latest_line_id IS DISTINCT FROM NEW\.id THEN/)
  assert.match(b, /v_card\.rate_unit = v_new_unit THEN/)
  assert.match(b, /SET rate_unit = v_new_unit,\s+pricing_status/)
  assert.match(b, /v_returned := v_card\.pricing_status = 'approved';/)
  assert.match(b, /AND p\.status = 'open'/)
  assert.match(b, /'pricing_returned'/)
  assert.match(b, /v_via := 'supplier_unit_changed';/)
  assert.match(b, /'via', v_via/)
  // The card is updated before its lines (the guard reads the new unit).
  assert.ok(b.indexOf('SET rate_unit = v_new_unit,\n      pricing_status') < b.indexOf('UPDATE public.client_po_equipment'))
  // Never the supplier PO's approval, never the legacy columns.
  assert.doesNotMatch(b, /UPDATE public\.supplier_pos/)
  assert.doesNotMatch(b, /approval_status/)
  assert.doesNotMatch(b, /client_price_unit|client_price =/)
})

test('a unit flip clears the open contract line price («تتفرغ القيمة»), the old price in the event', () => {
  const b = body(CODE, 'follow_card_rate_unit_from_supplier_line')
  assert.match(b, /UPDATE public\.client_po_equipment\s+SET rate_unit = v_new_unit,\s+price = NULL\s+WHERE id = v_line\.id;/)
  // Only open lines whose unit actually changes; the quantity is not touched.
  assert.match(b, /AND l\.rate_unit IS DISTINCT FROM v_new_unit/)
  assert.doesNotMatch(b, /quantity\s*=/)
  // The 0169 / 0185 convention: price_changed when a price was there.
  assert.match(b, /CASE WHEN v_line\.price IS NOT NULL THEN 'price_changed' ELSE 'line_updated' END/)
  for (const key of ["'old_price', v_line.price", "'new_price', NULL::numeric", "'old_rate_unit', v_line.rate_unit", "'new_rate_unit', v_new_unit"]) {
    assert.ok(b.includes(key), key)
  }
  assert.match(strip(M0185), /CASE WHEN v_price_changed THEN 'price_changed' ELSE 'line_updated' END/)
  assert.match(SQL, /KNOWN GAPS[\s\S]*contract QUANTITY/)
})

test('a DELETED latest line is followed: the new latest line, a missing line or card tolerated', () => {
  const b = body(CODE, 'follow_card_rate_unit_from_supplier_line')
  const del = b.slice(b.indexOf("IF TG_OP = 'DELETE' THEN"), b.indexOf('  ELSE\n'))
  assert.match(del, /WHERE sl\.equipment_card_id = OLD\.equipment_card_id/)
  // No supplier line left: the card keeps its unit (it may be deleted next).
  assert.match(del, /IF NOT FOUND THEN\s+RETURN NULL;\s+END IF;/)
  assert.match(del, /v_new_unit := v_latest\.rate_unit;/)
  assert.match(del, /v_via := 'supplier_line_removed';/)
  assert.match(del, /v_removed_line_id := OLD\.id;/)
  assert.doesNotMatch(del, /RAISE/)
  // No NEW on the delete path, no OLD outside it.
  assert.doesNotMatch(del, /NEW\./)
  assert.doesNotMatch(b.slice(b.indexOf('  ELSE\n')), /OLD\.(id|supplier_po_id|equipment_card_id)/)
  // A missing card is tolerated, never raised.
  assert.match(b, /IF NOT FOUND OR v_card\.rate_unit = v_new_unit THEN\s+RETURN NULL;/)
  assert.doesNotMatch(b, /RAISE EXCEPTION/)
  assert.match(b, /'removed_supplier_line_id', v_removed_line_id/)
  // The two deleting functions delete the line in its own statement before
  // the card, and the card is ON DELETE RESTRICT from the line.
  for (const m of [read('20261111100000_0189_po_start_date_only.sql'), M0193]) {
    const code = strip(m)
    assert.ok(code.indexOf('DELETE FROM public.supplier_po_equipment WHERE id = v_line.id;') < code.indexOf('DELETE FROM public.equipment_cards WHERE id = v_card.id;'))
  }
  assert.match(read('20261018130000_0136_purchasing_supplier_pos.sql'), /equipment_card_id uuid NOT NULL REFERENCES public\.equipment_cards\(id\) ON DELETE RESTRICT/)
})

test('link_cards_to_client_po: the given price, the card unit, the approval rule', () => {
  definer('link_cards_to_client_po')
  assert.match(squash(fn(CODE, 'link_cards_to_client_po')), /link_cards_to_client_po\( p_client_po_id uuid, p_items jsonb \) RETURNS integer/)
  granted('link_cards_to_client_po(uuid, jsonb)')
  const b = body(CODE, 'link_cards_to_client_po')
  assert.ok(b.indexOf('assert_sales_manage') < b.indexOf('FOR UPDATE'))
  // The cards first, in card_id order, then the PO.
  assert.ok(b.indexOf('ORDER BY c.id\n  FOR UPDATE;') < b.indexOf('WHERE p.id = p_client_po_id\n  FOR UPDATE;'))
  assert.match(b, /'client_po_closed' USING ERRCODE = '55000'/)
  assert.match(b, /jsonb_array_length\(p_items\) = 0/)
  assert.match(b, /'invalid_items' USING ERRCODE = '22023'/)
  assert.match(b, /'invalid_price' USING ERRCODE = '22023'/)
  assert.match(b, /> 9999999999\.99 THEN\s+RAISE EXCEPTION 'invalid_price'/)
  assert.match(b, /'invalid_card' USING ERRCODE = '22023'/)
  assert.match(b, /'card_not_at_po_project'\s+USING ERRCODE = '55000',\s+DETAIL = COALESCE\(v_code, ''\)/)
  assert.match(b, /'invalid_quantity'/)
  assert.match(b, /char_length\(v_note\) > 500/)
  assert.doesNotMatch(b, /entry_exit_logs|movement_visits/)
  // The line: the given price, the card's unit — never the card's price.
  assert.match(
    squash(b),
    /v_po\.id, v_card\.id, v_price, v_card\.rate_unit, v_po\.standard_hours, v_quantity, v_note, auth\.uid\(\)/,
  )
  assert.doesNotMatch(squash(b), /VALUES \( v_po\.id, v_card\.id, v_card\.client_price/)
  assert.match(b, /'via', 'card_link'/)
  assert.match(b, /'legacy_price', v_card\.client_price/)
  // The effective price before the link decides the approval.
  assert.ok(b.indexOf('equipment_card_effective_client_price') < b.indexOf('INSERT INTO public.client_po_equipment'))
  assert.match(b, /v_card\.pricing_status = 'approved'\s+AND \(v_price IS DISTINCT FROM v_eff\.eff_price/)
  assert.match(b, /'via', 'contract_price'/)
  assert.match(b, /'old_price', v_eff\.eff_price/)
  assert.match(b, /'new_price', v_price/)
  assert.doesNotMatch(b, /unique_violation/)
  assert.match(b, /RETURN v_count;/)
})

test('create_client_po: the 8-argument function dropped, the 0190 body plus trailing defaults', () => {
  assert.match(CODE, /DROP FUNCTION public\.create_client_po\(uuid, uuid, text, date, date, integer, text, jsonb\);/)
  assert.ok(CODE.indexOf('DROP FUNCTION public.create_client_po') < CODE.indexOf('CREATE FUNCTION public.create_client_po'))
  definer('create_client_po')
  assert.match(
    squash(fn(CODE, 'create_client_po')),
    /create_client_po\( p_company_id uuid, p_project_id uuid, p_po_number text, p_issue_date date, p_expiry_date date DEFAULT NULL, p_standard_hours integer DEFAULT 260, p_notes text DEFAULT NULL, p_equipment jsonb DEFAULT '\[\]'::jsonb, p_additional_shift_pct numeric DEFAULT NULL, p_cards jsonb DEFAULT '\[\]'::jsonb, p_reference_type text DEFAULT NULL \) RETURNS uuid/,
  )
  granted('create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)')
  const b = body(CODE, 'create_client_po')
  for (const token of ['invalid_company', 'invalid_project', 'invalid_po_number', 'duplicate_po_number',
    'invalid_issue_date', 'invalid_expiry_date', 'invalid_standard_hours', 'invalid_notes', 'invalid_equipment',
    'next_client_po_ref', 'add_client_po_equipment']) {
    assert.ok(b.includes(token), token)
    assert.ok(strip(M0190).includes(token), token)
  }
  assert.match(b, /'invalid_additional_shift_pct' USING ERRCODE = '22023'/)
  assert.match(b, /'additional_shift_pct', v_pct/)
  assert.ok(b.indexOf('add_client_po_equipment(') < b.indexOf('link_cards_to_client_po(v_id, p_cards)'))
  assert.match(b, /IF p_cards IS NOT NULL AND jsonb_array_length\(p_cards\) > 0 THEN/)
  assert.doesNotMatch(b, /po_has_no_lines/)
  assert.match(SQL, /p_cards \(\[\{card_id, price\|null, quantity\|null, note\|null\}\]/)
})

test('update_client_po: the 4-argument function dropped, the trailing defaults, the open-PO rule', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_client_po\(uuid, date, date, text\);/)
  definer('update_client_po')
  assert.match(
    squash(fn(CODE, 'update_client_po')),
    /update_client_po\( p_client_po_id uuid, p_issue_date date, p_expiry_date date DEFAULT NULL, p_notes text DEFAULT NULL, p_additional_shift_pct numeric DEFAULT NULL, p_clear_additional_shift boolean DEFAULT false, p_po_number text DEFAULT NULL, p_reference_type text DEFAULT NULL \) RETURNS void/,
  )
  granted('update_client_po(uuid, date, date, text, numeric, boolean, text, text)')
  const b = body(CODE, 'update_client_po')
  assert.match(b, /'client_po_closed' USING ERRCODE = '55000'/)
  assert.match(b, /char_length\(v_number\) > 60/)
  assert.match(b, /AND p\.id <> v_po\.id\s+AND upper\(btrim\(p\.po_number\)\) = upper\(v_number\)/)
  for (const key of ['old_additional_shift_pct', 'new_additional_shift_pct', 'old_po_number', 'new_po_number', 'old_reference_type', 'new_reference_type']) {
    assert.match(b, new RegExp(`'${key}'`), key)
  }
  assert.match(b, /IF p_reference_type IS NULL THEN\s+v_reference_type := v_po\.reference_type;/)
  assert.match(b, /v_reference_type NOT IN \('contract', 'po', 'quotation'\)/)
  assert.match(SQL, /invalid_reference_type \(22023\)/)
})

test('update_client_po_equipment: 0185 verbatim plus the card lock, the approval lock and the card unit', () => {
  definer('update_client_po_equipment')
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.update_client_po_equipment/)
  assert.match(
    squash(fn(CODE, 'update_client_po_equipment')),
    /update_client_po_equipment\( p_line_id uuid, p_price numeric, p_rate_unit text DEFAULT NULL, p_standard_hours integer DEFAULT NULL, p_quantity numeric DEFAULT NULL, p_note text DEFAULT NULL \) RETURNS void/,
  )
  granted('update_client_po_equipment(uuid, numeric, text, integer, numeric, text)')
  const b = body(CODE, 'update_client_po_equipment')
  for (const token of ['invalid_line', 'client_po_closed', 'invalid_price', 'invalid_rate_unit',
    'invalid_standard_hours', 'invalid_quantity', 'invalid_note', 'price_changed', 'line_updated']) {
    assert.ok(b.includes(token), token)
    assert.ok(strip(M0185).includes(token), token)
  }
  // The card is locked before the line and the PO.
  const card = b.indexOf('FROM public.equipment_cards c\n  WHERE c.id = v_card_id\n  FOR UPDATE;')
  assert.ok(card > 0)
  assert.ok(card < b.indexOf('FROM public.client_po_equipment l\n  WHERE l.id = p_line_id\n  FOR UPDATE;'))
  assert.match(b, /IF v_rate_unit IS DISTINCT FROM v_card\.rate_unit THEN\s+RAISE EXCEPTION 'card_price_unit_from_supplier'/)
  assert.match(b, /IF v_price_changed AND v_card\.pricing_status = 'approved' THEN\s+RAISE EXCEPTION 'card_pricing_approved_locked'/)
})

test('remove_client_po_equipment: open PO, approved pricing locked, the card kept, the event', () => {
  definer('remove_client_po_equipment')
  assert.match(squash(fn(CODE, 'remove_client_po_equipment')), /remove_client_po_equipment\(p_line_id uuid\) RETURNS void/)
  granted('remove_client_po_equipment(uuid)')
  const b = body(CODE, 'remove_client_po_equipment')
  assert.match(b, /'invalid_line' USING ERRCODE = '22023'/)
  assert.match(b, /'client_po_closed' USING ERRCODE = '55000'/)
  assert.match(b, /IF v_card\.pricing_status = 'approved' THEN\s+RAISE EXCEPTION 'card_pricing_approved_locked'/)
  assert.ok(b.indexOf('card_pricing_approved_locked') < b.indexOf('DELETE FROM'))
  assert.match(b, /DELETE FROM public\.client_po_equipment WHERE id = v_line\.id;/)
  assert.doesNotMatch(b, /DELETE FROM public\.equipment_cards/)
  assert.match(b, /'equipment_removed'/)
})

test('set_equipment_card_client_price: write-through to the open contract line, else 0185', () => {
  definer('set_equipment_card_client_price')
  assert.match(
    squash(fn(CODE, 'set_equipment_card_client_price')),
    /set_equipment_card_client_price\( p_card_id uuid, p_price numeric, p_rate_unit text DEFAULT NULL \) RETURNS void/,
  )
  assert.doesNotMatch(CODE, /DROP FUNCTION public\.set_equipment_card_client_price/)
  granted('set_equipment_card_client_price(uuid, numeric, text)')
  const b = body(CODE, 'set_equipment_card_client_price')
  for (const token of ['card_pricing_approved_locked', 'invalid_price', 'invalid_rate_unit', 'client_price_changed', 'invalid_card']) {
    assert.ok(b.includes(token), token)
    assert.ok(M0185.includes(token), token)
  }
  // The approval lock comes before either path.
  assert.ok(b.indexOf('card_pricing_approved_locked') < b.indexOf('FROM public.client_po_equipment'))
  const through = b.slice(b.indexOf('IF FOUND THEN'), b.indexOf('v_unit := COALESCE'))
  assert.match(through, /UPDATE public\.client_po_equipment\s+SET price = v_price\s+WHERE id = v_line\.id;/)
  assert.match(through, /'price_changed'/)
  assert.match(through, /'via', 'card_prices'/)
  assert.match(through, /v_given_unit <> v_card\.rate_unit THEN\s+RAISE EXCEPTION 'card_price_unit_from_supplier'/)
  assert.doesNotMatch(through, /UPDATE public\.equipment_cards/)
  assert.match(through, /RETURN;\s+END IF;\s*$/)
  // The 0185 legacy path, verbatim: the unit as sent.
  const legacy = b.slice(b.indexOf('v_unit := COALESCE'))
  assert.match(legacy, /v_unit := COALESCE\(NULLIF\(btrim\(p_rate_unit\), ''\), v_card\.client_price_unit\);/)
  assert.match(legacy, /SET client_price = v_price,\s+client_price_unit = v_unit/)
  assert.doesNotMatch(legacy, /card_price_unit_from_supplier|supplier_po_equipment/)
  // The batch keeps its signature (comment only).
  assert.doesNotMatch(CODE, /FUNCTION public\.set_equipment_card_client_prices\(\s*p_items/)
  assert.match(CODE, /COMMENT ON FUNCTION public\.set_equipment_card_client_prices\(jsonb\) IS/)
})

test('approve_equipment_card_pricing: the effective client price, every 0193 rule kept', () => {
  definer('approve_equipment_card_pricing')
  granted('approve_equipment_card_pricing(uuid)')
  const b = body(CODE, 'approve_equipment_card_pricing')
  const old = strip(M0193)
  for (const token of ['card_pricing_not_draft', 'card_pricing_no_client_price', 'card_pricing_no_supplier_line',
    'card_pricing_no_supplier_price', 'card_pricing_unit_mismatch', 'next_supplier_po_number',
    "'^DRAFT-[0-9]{4,}$'", 'AND l.price IS NULL', "c.pricing_status <> 'approved'", "'via', 'card_pricing'", 'draft_ref']) {
    assert.ok(b.includes(token), token)
    assert.ok(old.includes(token), token)
  }
  assert.ok(b.indexOf('assert_sales_approve') < b.indexOf('FOR UPDATE'))
  assert.match(b, /FROM public\.equipment_card_effective_client_price\(p_card_id\);\s+IF v_eff\.eff_price IS NULL THEN\s+RAISE EXCEPTION 'card_pricing_no_client_price'/)
  assert.match(b, /IF v_eff\.eff_unit IS DISTINCT FROM v_line\.rate_unit THEN\s+RAISE EXCEPTION 'card_pricing_unit_mismatch'/)
  assert.doesNotMatch(b, /v_card\.client_price/)
  assert.match(b, /'client_price_source', v_eff\.eff_source/)
  assert.match(b, /'client_po_id', v_eff\.eff_client_po_id/)
  // Card, then the supplier PO.
  assert.ok(b.indexOf('WHERE c.id = p_card_id\n  FOR UPDATE;') < b.indexOf('WHERE p.id = v_line.supplier_po_id\n  FOR UPDATE;'))
})

test('return_equipment_card_pricing: the 0189 rules, the effective price in the event', () => {
  definer('return_equipment_card_pricing')
  granted('return_equipment_card_pricing(uuid, text)')
  const b = body(CODE, 'return_equipment_card_pricing')
  for (const token of ['card_pricing_not_approved', 'invalid_note', "'approval_returned'", 'FOR UPDATE OF sp']) {
    assert.ok(b.includes(token), token)
  }
  assert.match(b, /'client_price', v_eff\.eff_price/)
  assert.match(b, /'client_price_source', v_eff\.eff_source/)
})

test('sales_equipment_cards: the 0222 definition verbatim plus six trailing columns', () => {
  const view = (code) => {
    const start = code.indexOf('CREATE OR REPLACE VIEW public.sales_equipment_cards')
    return code.slice(start, code.indexOf('COMMENT ON VIEW public.sales_equipment_cards', start))
  }
  const now = squash(view(CODE))
  const before = squash(view(strip(M0222)))
  // Every 0222 column, in place: the 0222 select list is a prefix.
  const selectBefore = before.slice(0, before.indexOf(' FROM public.equipment_cards c'))
  assert.ok(now.startsWith(selectBefore.replace(/cl\.client_po_reference_type$/, '')), 'the 0222 columns in place')
  assert.match(
    now,
    /cl\.client_po_reference_type, c\.rate_unit AS card_rate_unit, ef\.effective_client_price, ef\.effective_client_price_unit, ef\.client_price_source, em\.effective_margin, CASE .* END AS effective_margin_pct FROM public\.equipment_cards c/,
  )
  // The 0222 joins are all there, then the two new laterals.
  const joinsBefore = before.slice(before.indexOf(' FROM public.equipment_cards c'), before.lastIndexOf(') m;'))
  assert.ok(now.includes(joinsBefore), 'the 0222 joins kept')
  assert.match(now, /WHEN cl\.client_line_id IS NOT NULL THEN 'contract' WHEN c\.client_price IS NOT NULL THEN 'card' END AS client_price_source \) ef/)
  assert.match(now, /AND sp\.supplier_rate_unit = ef\.effective_client_price_unit THEN round\(ef\.effective_client_price - sp\.supplier_price, 2\)/)
  // The legacy margin keeps its meaning.
  assert.match(now, /AND sp\.supplier_rate_unit = c\.client_price_unit THEN round\(c\.client_price - sp\.supplier_price, 2\)/)
  assert.match(CODE, /WITH \(security_invoker = true\)/)
  assert.match(CODE, /GRANT SELECT ON public\.sales_equipment_cards TO authenticated;/)
})

test('nothing the owner did not want', () => {
  for (const name of ['standard_hours_rule', 'standard_hours_fixed', 'month_days_standard_hours', 'set_equipment_card_rental_terms', 'rental_terms_changed']) {
    assert.ok(!CODE.includes(name), name)
  }
})

test('new Arabic text has no hamza or madda', () => {
  const arabic = SQL.match(/[؀-ۿ][؀-ۿ\s:%]*/g) || []
  for (const piece of arabic) assert.doesNotMatch(piece, /[أإآ]/, piece)
})

test('the guard and the schema reload', () => {
  const guard = CODE.slice(CODE.lastIndexOf('DO $$'))
  for (const needle of [
    "create_client_po(uuid, uuid, text, date, date, integer, text, jsonb)') IS NOT NULL",
    "update_client_po(uuid, date, date, text)') IS NOT NULL",
    'link_cards_to_client_po(uuid, jsonb)',
    'remove_client_po_equipment(uuid)',
    'equipment_card_effective_client_price(uuid)',
    "sync_client_lines_from_card_price()') IS NOT NULL",
    'supplier_po_equipment_card_rate_unit',
    '(t.tgtype::integer & 8) <> 0',
    "position('price = NULL'",
    'client_po_equipment_card_rate_unit',
    "tgenabled = 'O'",
    'equipment_removed',
    'WHERE l.rate_unit <> c.rate_unit',
    'WHERE c.rate_unit <> s.rate_unit',
    'effective_margin_pct',
  ]) {
    assert.ok(guard.includes(needle), needle)
  }
  assert.match(CODE, /NOTIFY pgrst, 'reload schema';\s*$/)
})
