const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0252 (owner 2026-12-15 / 2026-12-16, «احنا نتكلم على معدات
// العزاني فقط, معدات الموردين بتمشي من مسؤول المشتريات», «موافق بتوصياتك»):
// an Al-Azani unit has a card only (no supplier PO); a return to the same
// company and project within 60 days with a compatible company number goes
// on the same card (equipment_card_visits); «فصل في كرت جديد» splits it.
// Static checks on the migration text, no database.

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261216150000_0252_alazani_card_rule.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)

// The (comment-free) definition of a function in a text, the last one.
function fn(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${name} is there`)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
// The (comment-free) text of a view, the last definition.
function view(code, name) {
  const key = `CREATE OR REPLACE VIEW public.${name}\n`
  const s = code.lastIndexOf(key)
  assert.ok(s >= 0, `${name} is there`)
  return code.slice(s, code.indexOf(';\n', s) + 1)
}
// The latest definition of a function BEFORE 0252.
function latestBefore(name, kind = 'FUNCTION') {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < FILE).sort()
  const re =
    kind === 'FUNCTION'
      ? new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`)
      : new RegExp(`CREATE OR REPLACE VIEW public\\.${name}\\n`)
  const file = files.filter((f) => re.test(strip(read(f)))).pop()
  assert.ok(file, `an earlier ${name}`)
  const code = strip(read(file))
  // 0252 replaces each one: CREATE FUNCTION reads as CREATE OR REPLACE.
  const def = kind === 'FUNCTION' ? fn(code, name).replace(/^CREATE FUNCTION/, 'CREATE OR REPLACE FUNCTION') : view(code, name)
  return { file, def }
}
// Every line of `before` is in `after`, in the same order.
function keepsInOrder(before, after, label) {
  const a = L(after)
  let i = 0
  for (const line of L(before)) {
    while (i < a.length && a[i] !== line) i++
    assert.ok(i < a.length, `${label}: lost «${line}»`)
    i++
  }
}

test('the file: its own version after 0251, LF only, the closing guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.includes(FILE))
  assert.ok(FILE > '20261216140000_0251_foreman_hours_entry.sql')
  const versions = files.map((f) => f.split('_')[0])
  assert.equal(versions.filter((v) => v === '20261216150000').length, 1, 'a version of its own')
  assert.ok(!SQL.includes('\r'), 'LF only')
  assert.match(SQL.trimEnd(), /DROP TABLE m0252_cards_before;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /DO \$\$[\s\S]*RAISE EXCEPTION '0252: % view column\(s\) changed'/)
  // Plain $$ quoting only.
  assert.ok(!/\$[a-z_]+\$/i.test(CODE.replace(/\$\$/g, '')))
  // No applied migration edited: nothing but this file mentions 0252 objects.
  // 0258 and 0260 (the split visits) write the table as data; 0261 copies
  // the two hours views of 0252 verbatim but for the additional; 0262
  // copies foreman_hours_slots and reads the table for the foreman's own
  // entries.
  const LATER_USERS = [
    '20261219120000_0258_merge_split_visits_group_a.sql',
    '20261219160000_0260_merge_split_visits_owner_picks.sql',
    '20261220100000_0261_supplier_month_additional_price.sql',
    '20261220120000_0262_foreman_hours_own_entries.sql',
    '20261220140000_0263_foreman_hours_back_to_assignments.sql',
    // 0267 / 0268: a supplier card opens at the entry with its visit row,
    // and the supplier PO writers read the visit's card through the table.
    '20261221120000_0267_supplier_card_at_entry.sql',
    '20261221130000_0268_supplier_cards_for_units_inside.sql',
    // 0273: copies 0261's slots view verbatim with six sort columns.
    '20261222100000_0273_hours_sort_columns.sql',
    // 0291: delete_supplier_po copied whole from 0267 (it reads the table to
    // keep a visit's card), with the number rule for an empty PO.
    '20261224120000_0291_delete_empty_numbered_po.sql',
    // 0296: the allowances table guards its card month through the visits
    // (guard_card_month_in_visits) and split_equipment_card is copied whole
    // from this file with the allowances moved.
    '20261226100000_0296_card_month_allowances.sql',
    // 0305: a second card on the same entry holds NO visit row; its
    // function reads the table to make sure the first card keeps the visit.
    '20261229100000_0305_second_card_company_number.sql',
  ]
  for (const f of files.filter((x) => x !== FILE && !LATER_USERS.includes(x))) {
    assert.ok(!read(f).includes('equipment_card_visits'), f)
  }
})

test('the header quotes the owner and lists A to J and the choices', () => {
  for (const quote of [
    'احنا نتكلم على معدات العزاني فقط, معدات الموردين بتمشي من مسؤول',
    'موافق',
    'كرت وفقط',
    'نفس الكرت',
    'خلها 60',
    'الشهر المشترك يبقى على',
  ]) {
    assert.ok(SQL.includes(quote), quote)
  }
  for (const section of ['-- A. ', '-- B. ', '-- C. ', '-- D. ', '-- E. ', '-- F. ', '-- G. ', '-- H. ', '-- I. ', '-- J. ']) {
    assert.ok(SQL.includes(section), section)
  }
  assert.match(SQL, /-- Choices where the plan left room/)
})

test('A. equipment_card_visits: one card per site entry, read like the cards, no client write', () => {
  assert.match(
    CODE,
    /CREATE TABLE public\.equipment_card_visits \(\s+entry_log_id uuid NOT NULL REFERENCES public\.entry_exit_logs\(id\) ON DELETE CASCADE,\s+equipment_card_id uuid NOT NULL REFERENCES public\.equipment_cards\(id\) ON DELETE CASCADE,\s+created_at timestamptz NOT NULL DEFAULT now\(\),\s+created_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL,\s+CONSTRAINT equipment_card_visits_pkey PRIMARY KEY \(entry_log_id\)\s+\);/,
  )
  // A link table: no updated_at (the 2026-10-22 rule exempts link tables).
  const table = CODE.slice(CODE.indexOf('CREATE TABLE public.equipment_card_visits'), CODE.indexOf(');', CODE.indexOf('CREATE TABLE public.equipment_card_visits')))
  assert.ok(!table.includes('updated_at'))
  assert.match(CODE, /CREATE INDEX equipment_card_visits_card_idx\s+ON public\.equipment_card_visits \(equipment_card_id\);/)
  assert.match(CODE, /ALTER TABLE public\.equipment_card_visits ENABLE ROW LEVEL SECURITY;/)
  assert.match(
    CODE,
    /CREATE POLICY select_equipment_card_visits ON public\.equipment_card_visits\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('purchasing\.view'\)\) OR \(SELECT public\.has_permission\('sales\.view'\)\)\);/,
  )
  assert.match(CODE, /REVOKE ALL ON public\.equipment_card_visits FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.equipment_card_visits TO authenticated;/)
  assert.ok(!/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*equipment_card_visits/.test(CODE))
  assert.ok(!/CREATE POLICY [a-z_]+ ON public\.equipment_card_visits\s+FOR (INSERT|UPDATE|DELETE|ALL)/.test(CODE))
  // The backfill of every card's own visit, then the first-visit trigger.
  assert.match(
    CODE,
    /INSERT INTO public\.equipment_card_visits \(entry_log_id, equipment_card_id, created_at, created_by\)\s+SELECT DISTINCT ON \(c\.entry_log_id\)\s+c\.entry_log_id, c\.id, c\.created_at, c\.created_by\s+FROM public\.equipment_cards c\s+WHERE c\.entry_log_id IS NOT NULL/,
  )
  assert.match(CODE, /CREATE TRIGGER equipment_cards_first_visit\s+AFTER INSERT OR UPDATE OF entry_log_id ON public\.equipment_cards/)
})

test('B. the rule: the previous visit, closed, at most 60 days away, compatible company numbers', () => {
  const rule = fn(CODE, 'alazani_card_for_entry')
  assert.match(rule, /RETURNS uuid\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(rule, /e\.ownership_status = 'alazani'/)
  assert.match(rule, /v_entry\.movement_type IS DISTINCT FROM 'entry'\s+OR v_entry\.movement_context IS DISTINCT FROM 'site'/)
  assert.match(rule, /pg_advisory_xact_lock\(hashtextextended\(v_entry\.equipment_id::text, 0\)\)/)
  // The previous visit in the chain's (recorded_at, id) order.
  assert.match(rule, /AND l\.company_id = v_entry\.company_id\s+AND l\.project_id = v_entry\.project_id\s+AND \(l\.recorded_at, l\.id\) < \(v_entry\.recorded_at, v_entry\.id\)\s+ORDER BY l\.recorded_at DESC, l\.id DESC/)
  // Closed by a site exit before this entry, at most 60 days.
  assert.match(rule, /IF v_exit_type = 'exit'\s+AND \(v_exit_at, v_exit_id\) < \(v_entry\.recorded_at, v_entry\.id\)\s+AND v_entry\.recorded_at - v_exit_at <= interval '60 days' THEN/)
  // Unknown on either side, or equal; the card's number = its latest known.
  assert.match(rule, /IF v_new_number IS NULL OR v_card_number IS NULL OR v_new_number = v_card_number THEN/)
  assert.match(rule, /public\.card_company_number\(l\.contractor_equipment_code\) IS NOT NULL\s+ORDER BY l\.recorded_at DESC, l\.id DESC/)
  // The event and the new card.
  assert.match(rule, /'visit_joined',\s+jsonb_build_object\('entry_log_id', v_entry\.id\)/)
  assert.match(rule, /INSERT INTO public\.equipment_cards \(\s+equipment_id, company_id, project_id, created_by, entry_log_id\s+\)/)
  assert.match(rule, /\(SELECT p\.id FROM public\.profiles p WHERE p\.id = auth\.uid\(\)\),\s+\(SELECT p\.id FROM public\.profiles p WHERE p\.id = v_entry\.supervisor_id\)/)
  // «ترقيم الشركة»: upper(btrim()), blank / «-» / «لايوجد» = unknown.
  const number = fn(CODE, 'card_company_number')
  assert.match(number, /NULLIF\(upper\(btrim\(p_code\)\), ''\)/)
  assert.match(number, /WHEN n\.code ~ '\^-\+\$' THEN NULL/)
  assert.match(number, /WHEN replace\(translate\(n\.code, 'أإآ', 'ااا'\), ' ', ''\) = 'لايوجد' THEN NULL/)
  // The event types gain the two new ones, the 0244 list kept.
  const check = CODE.slice(CODE.indexOf('ADD CONSTRAINT equipment_card_events_type_check'))
  for (const t of ['month_supplier_price_cleared', 'month_recorded', 'pricing_approved', 'visit_joined', 'card_split']) {
    assert.ok(check.slice(0, check.indexOf(');')).includes(`'${t}'`), t)
  }
})

test('C. the movement triggers: a site entry runs the rule, never fails the movement', () => {
  assert.match(
    CODE,
    /CREATE TRIGGER entry_exit_logs_alazani_card\s+AFTER INSERT ON public\.entry_exit_logs\s+FOR EACH ROW\s+WHEN \(NEW\.movement_type = 'entry' AND NEW\.movement_context = 'site'\)\s+EXECUTE FUNCTION public\.alazani_card_on_site_entry\(\);/,
  )
  assert.match(CODE, /CREATE TRIGGER entry_exit_logs_alazani_card_moved\s+AFTER UPDATE OF recorded_at, equipment_id, company_id, project_id, movement_type, movement_context/)
  const on = fn(CODE, 'alazani_card_on_site_entry')
  assert.match(on, /PERFORM public\.alazani_card_for_entry\(NEW\.id\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/)
  assert.match(on, /RETURN NULL;/)
})

test('C2. guard_movement_with_po: cards through their visits, card_has_other_visits, every 0238 rule kept', () => {
  const guard = fn(CODE, 'guard_movement_with_po')
  const before = latestBefore('guard_movement_with_po')
  assert.equal(before.file, '20261210100000_0238_movement_edit_moves_its_po.sql')
  // The 0193 / 0194 / 0238 rules and tokens, unchanged.
  for (const piece of [
    "RAISE EXCEPTION 'movement_on_po'",
    "DETAIL = 'card months'",
    "COALESCE(current_setting('app.movement_po_cascade', true), '')",
    "<> OLD.id::text || '@' || extract(epoch FROM NEW.recorded_at)::text",
    'PERFORM pg_advisory_xact_lock(hashtextextended(NEW.equipment_id::text, 0));',
    'PERFORM pg_advisory_xact_lock(hashtextextended(OLD.equipment_id::text, 0));',
    'AND NOT EXISTS (SELECT 1 FROM public.supplier_po_equipment sl WHERE sl.equipment_card_id = c.id)',
    'AND NOT EXISTS (SELECT 1 FROM public.client_po_equipment cl WHERE cl.equipment_card_id = c.id);',
  ]) {
    assert.ok(guard.includes(piece), piece)
  }
  // The cheap exit is the 0238 one, first.
  const end = 'RETURN NEW;\n    END IF;\n  END IF;'
  const cheap = (x) => x.slice(x.indexOf("IF TG_OP = 'UPDATE' THEN"), x.indexOf(end) + end.length)
  assert.ok(cheap(before.def).length > 200)
  assert.equal(cheap(guard), cheap(before.def))
  // The cards of a movement: created from it or holding it.
  assert.ok(guard.split('SELECT cv.equipment_card_id FROM public.equipment_card_visits cv WHERE cv.entry_log_id = OLD.id').length - 1 >= 8)
  // A card of several visits: the unit, company and project are locked.
  assert.match(guard, /RAISE EXCEPTION 'card_has_other_visits'\s+USING ERRCODE = '55000',\s+DETAIL = COALESCE\(v_code, ''\)/)
  assert.ok(guard.indexOf("'card_has_other_visits'") < guard.indexOf("IF TG_OP = 'DELETE' THEN\n    IF v_numbers IS NOT NULL THEN"))
  // DELETE: the months no other visit covers, then the visit's row goes and
  // the card's first visit moves to the earliest left.
  assert.match(guard, /OR NOT public\.card_month_in_visits\(c\.id, m\.month, OLD\.id\)/)
  assert.match(guard, /UPDATE public\.equipment_cards c\s+SET entry_log_id = \(\s+SELECT l\.id[\s\S]*?ORDER BY l\.recorded_at, l\.id\s+LIMIT 1\s+\)/)
  assert.match(guard, /DELETE FROM public\.equipment_card_visits cv\s+WHERE cv\.entry_log_id = OLD\.id;\s+RETURN OLD;/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.guard_movement_with_po\(\) FROM PUBLIC, anon, authenticated;/)
  // admin_update_movement is not re-created.
  assert.ok(!/FUNCTION public\.admin_update_movement\(/.test(CODE))
})

test('C3 / C4. the removal rule keeps an Al-Azani card; the client path never makes a second card', () => {
  for (const name of ['remove_supplier_po_equipment', 'delete_supplier_po']) {
    const def = fn(CODE, name)
    const before = latestBefore(name)
    keepsInOrder(before.def, def, name)
    assert.match(def, /AND v_card\.client_price IS NULL\s+AND NOT public\.equipment_card_is_alazani\(v_card\.id\)/, name)
  }
  const add = fn(CODE, 'add_client_po_equipment')
  keepsInOrder(latestBefore('add_client_po_equipment').def.replace(/\s+AND c\.entry_log_id = v_entry\.id\n/, '\n'), add, 'add_client_po_equipment')
  assert.match(add, /v_card_id := public\.alazani_card_for_entry\(v_entry\.id\);/)
  assert.match(add, /SELECT 1 FROM public\.equipment_card_visits cv\s+WHERE cv\.equipment_card_id = c\.id\s+AND cv\.entry_log_id = v_entry\.id/)
})

test('D. the backfill: every Al-Azani entry gets its card, empty duplicates merged, «اخر تعديل» kept', () => {
  const disable = CODE.indexOf('ALTER TABLE public.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;')
  const enable = CODE.indexOf('ALTER TABLE public.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;')
  assert.ok(disable > 0 && enable > disable)
  const backfill = CODE.slice(disable, enable)
  // D1: in the chain's order, through the rule.
  assert.match(backfill, /WHERE e\.ownership_status = 'alazani'\s+AND l\.movement_type = 'entry'\s+AND l\.movement_context = 'site'[\s\S]*?ORDER BY l\.recorded_at, l\.id\s+LOOP\s+v_card_id := public\.alazani_card_for_entry\(v_id\);/)
  // D2: only the cards that existed before, the empty ones.
  assert.match(backfill, /c\.id IN \(SELECT b\.id FROM m0252_cards_before b\)/)
  for (const table of [
    'supplier_po_equipment',
    'client_po_equipment',
    'equipment_card_months',
    'equipment_card_month_holds',
    'equipment_card_month_notes',
    'sales_invoice_lines',
    'supplier_invoice_lines',
  ]) {
    assert.ok(backfill.includes(`NOT EXISTS (SELECT 1 FROM public.${table} x WHERE x.equipment_card_id = c.id)`), table)
  }
  assert.match(backfill, /c\.pricing_status = 'draft'\s+AND NOT EXISTS/)
  // Choice 7 (rehearsal 2026-12-16): a legacy client price merges only when
  // it is the kept card's own price and unit.
  assert.match(backfill, /c\.client_price IS DISTINCT FROM tc\.client_price\s+OR c\.client_price_unit IS DISTINCT FROM tc\.client_price_unit/)
  assert.match(backfill, /RAISE NOTICE '0252: duplicate cards kept, their legacy client price differs \(%\): %'/)
  // The history stays on the kept card; one visit_joined per moved visit.
  assert.match(backfill, /UPDATE public\.equipment_card_events ev\s+SET equipment_card_id = v_target\s+WHERE ev\.equipment_card_id = r\.card_id;/)
  assert.match(backfill, /'visit_joined',\s+jsonb_build_object\('entry_log_id', v_entry, 'via', 'merge_0252', 'from_card_id', r\.card_id\)/)
  assert.match(backfill, /DELETE FROM public\.equipment_cards c WHERE c\.id = r\.card_id;/)
  assert.match(backfill, /RAISE NOTICE '0252: empty duplicate cards merged \(%\): %'/)
  for (const code of ['A067', 'A265', 'A294', 'A340', 'A366']) assert.ok(SQL.includes(code), code)
})

test('E. purchasing: no Al-Azani visit, no earlier-card fallback, no Al-Azani unit on a PO', () => {
  const t = view(CODE, 'purchasing_site_visits')
  const before = latestBefore('purchasing_site_visits', 'VIEW')
  assert.equal(before.file, '20261207120000_0227_contract_number_company_code.sql')
  assert.match(t, /WHERE v\.movement_context = 'site'\s+AND v\.equipment_ownership_status IS DISTINCT FROM 'alazani';/)
  assert.ok(!t.includes('(ce.recorded_at, ce.id) <= (v.entry_at, v.entry_id)'), 'the 0194 fallback is gone')
  assert.ok(!t.includes('LEFT JOIN public.entry_exit_logs ce'))
  assert.match(t, /c\.entry_log_id IS NOT DISTINCT FROM v\.entry_id\s+OR EXISTS \(\s+SELECT 1 FROM public\.equipment_card_visits cv\s+WHERE cv\.equipment_card_id = c\.id\s+AND cv\.entry_log_id = v\.entry_id/)
  // Otherwise the 0227 text: every line but the po lookup's is kept.
  const cut = (x) => x.slice(0, x.indexOf('LEFT JOIN LATERAL (')) + x.slice(x.indexOf(') po ON true'))
  keepsInOrder(cut(before.def).replace("WHERE v.movement_context = 'site';", "WHERE v.movement_context = 'site'"), cut(t), 'purchasing_site_visits')
  assert.match(SQL, /REVOKE ALL ON public\.purchasing_site_visits FROM PUBLIC, anon;\nGRANT SELECT ON public\.purchasing_site_visits TO authenticated;/)
  assert.ok(!/VIEW public\.purchasing_site_units\b/.test(CODE), 'purchasing_site_units untouched')

  const add = fn(CODE, 'add_supplier_po_equipment')
  keepsInOrder(latestBefore('add_supplier_po_equipment').def, add, 'add_supplier_po_equipment')
  assert.match(add, /IF v_unit\.ownership_status = 'alazani' OR v_po\.owner_class = 'alazani' THEN\s+RAISE EXCEPTION 'alazani_card_only'\s+USING ERRCODE = '55000'/)
  assert.ok(add.indexOf("'alazani_card_only'") < add.indexOf('pg_advisory_xact_lock'))
  const create = fn(CODE, 'create_supplier_po')
  keepsInOrder(latestBefore('create_supplier_po').def, create, 'create_supplier_po')
  assert.match(create, /IF p_owner_class = 'alazani' THEN\s+RAISE EXCEPTION 'alazani_card_only'/)
  assert.ok(create.indexOf("'alazani_card_only'") < create.indexOf('next_supplier_po_draft_ref'), 'before the draft reference')
  // The signatures and grants of the live writers.
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.add_supplier_po_equipment\(uuid, uuid, numeric, text, text, uuid, numeric\)\n  TO authenticated;/)
  assert.match(SQL, /GRANT EXECUTE ON FUNCTION public\.create_supplier_po\(uuid, text, uuid, uuid, date, text, jsonb, numeric\)\n  TO authenticated;/)
  assert.ok(!/DROP FUNCTION/.test(CODE))
})

test('F. the unit of an Al-Azani card comes from its rental contract', () => {
  const g = fn(CODE, 'guard_client_line_rate_unit')
  keepsInOrder(latestBefore('guard_client_line_rate_unit').def, g, 'guard_client_line_rate_unit')
  assert.match(g, /IF v_card_unit IS NOT NULL AND public\.equipment_card_is_alazani\(NEW\.equipment_card_id\) THEN[\s\S]*?p\.status = 'open'[\s\S]*?UPDATE public\.equipment_cards\s+SET rate_unit = NEW\.rate_unit\s+WHERE id = NEW\.equipment_card_id;[\s\S]*?RETURN NEW;\s+END IF;\s+IF v_card_unit IS NOT NULL AND NEW\.rate_unit IS DISTINCT FROM v_card_unit THEN\s+RAISE EXCEPTION 'card_price_unit_from_supplier'/)

  const link = fn(CODE, 'link_cards_to_client_po')
  assert.match(link, /OR COALESCE\(jsonb_typeof\(v_item -> 'rate_unit'\), 'null'\) NOT IN \('string', 'null'\) THEN/)
  assert.match(link, /v_rate_unit := COALESCE\(NULLIF\(btrim\(v_item ->> 'rate_unit'\), ''\), v_card\.rate_unit\);\s+IF v_rate_unit NOT IN \('month', 'week', 'day', 'hour'\) THEN\s+RAISE EXCEPTION 'invalid_rate_unit'/)
  assert.match(link, /v_po\.id, v_card\.id, v_price, v_rate_unit, v_po\.standard_hours,/)
  assert.ok(!link.includes('v_card.rate_unit IS DISTINCT FROM v_eff.eff_unit'))

  const upd = fn(CODE, 'update_client_po_equipment')
  assert.match(upd, /IF v_rate_unit IS DISTINCT FROM v_card\.rate_unit\s+AND NOT public\.equipment_card_is_alazani\(v_card\.id\) THEN\s+RAISE EXCEPTION 'card_price_unit_from_supplier'/)
  assert.match(upd, /IF \(v_price_changed\s+OR \(v_rate_unit IS DISTINCT FROM v_line\.rate_unit\s+AND public\.equipment_card_is_alazani\(v_card\.id\)\)\)\s+AND v_card\.pricing_status = 'approved' THEN/)

  const price = fn(CODE, 'set_equipment_card_client_price')
  keepsInOrder(
    latestBefore('set_equipment_card_client_price')
      .def.replace('IF v_given_unit IS NOT NULL AND v_given_unit <> v_card.rate_unit THEN', '')
      .replace(/IF v_price IS NOT DISTINCT FROM v_line\.price THEN/, '')
      .replace("'rate_unit', v_line.rate_unit", ''),
    price,
    'set_equipment_card_client_price',
  )
  assert.match(price, /IF v_given_unit IS NOT NULL AND v_given_unit <> v_card\.rate_unit\s+AND NOT public\.equipment_card_is_alazani\(p_card_id\) THEN/)
  assert.match(price, /IF v_unit IS DISTINCT FROM v_line\.rate_unit THEN\s+UPDATE public\.client_po_equipment\s+SET rate_unit = v_unit/)
  // create_client_po passes p_cards on: not re-created.
  assert.ok(!/FUNCTION public\.create_client_po\(/.test(CODE))
})

test('G. approval of an Al-Azani card without a supplier line, no PO touched', () => {
  const approve = fn(CODE, 'approve_equipment_card_pricing')
  keepsInOrder(latestBefore('approve_equipment_card_pricing').def, approve, 'approve_equipment_card_pricing')
  const branch = approve.indexOf('IF public.equipment_card_is_alazani(p_card_id) THEN')
  assert.ok(branch > approve.indexOf("'card_pricing_no_client_price'"), 'after the client price check')
  assert.ok(branch < approve.indexOf('FROM public.supplier_po_equipment sl'), 'before the supplier line')
  const alazani = approve.slice(branch, approve.indexOf('RETURN;', branch))
  assert.match(alazani, /'supplier_price', NULL::numeric,[\s\S]*'supplier_po_approved', false/)
  assert.ok(!alazani.includes('supplier_pos'), 'no supplier PO approved')
  const ret = fn(CODE, 'return_equipment_card_pricing')
  keepsInOrder(latestBefore('return_equipment_card_pricing').def.replace("IF v_po_found AND v_po.approval_status = 'approved' THEN", ''), ret, 'return_equipment_card_pricing')
  assert.match(ret, /IF v_po_found AND v_po\.approval_status = 'approved'\s+AND NOT public\.equipment_card_is_alazani\(p_card_id\) THEN/)
})

test('H. the months of a card are the months of its visits; a card of one visit reads as before', () => {
  // sales_equipment_cards: 0237 plus exit_at of the latest visit and
  // visits_count at the END.
  const cards = view(CODE, 'sales_equipment_cards')
  const before = latestBefore('sales_equipment_cards', 'VIEW')
  assert.equal(before.file, '20261209160000_0237_supplier_additional_amount_per_unit.sql')
  keepsInOrder(
    before.def
      .replace("CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at,", '')
      .replace('sp.supplier_additional_shift_amount\n', 'sp.supplier_additional_shift_amount,\n'),
    cards,
    'sales_equipment_cards',
  )
  assert.match(cards, /CASE\s+WHEN vc\.visits_count > 1 THEN vs\.last_exit_at\s+WHEN nx\.movement_type = 'exit' THEN nx\.recorded_at\s+END AS exit_at,/)
  assert.match(cards, /sp\.supplier_additional_shift_amount,\s+vc\.visits_count\nFROM public\.equipment_cards c/)
  assert.match(cards, /WHERE vc\.visits_count > 1\s+AND cv\.equipment_card_id = c\.id\s+ORDER BY lv\.recorded_at DESC, lv\.id DESC/)

  // The slots: the 0189 series for one visit, the union of the visits else.
  const slots = view(CODE, 'sales_card_month_slots')
  keepsInOrder(latestBefore('sales_card_month_slots', 'VIEW').def, slots, 'sales_card_month_slots')
  assert.match(slots, /\) AS s\s+WHERE sc\.visits_count <= 1\s+UNION\s+SELECT s2::date\s+FROM public\.equipment_card_visits cv/)
  assert.match(slots, /WHERE sc\.visits_count > 1\s+AND cv\.equipment_card_id = sc\.card_id\s+\) g/)
  // Presence days of an Al-Azani card: its own visits only.
  for (const name of ['sales_card_months', 'sales_card_month_slots']) {
    const t = view(CODE, name)
    keepsInOrder(latestBefore(name, 'VIEW').def, t, name)
    assert.match(t, /sc\.equipment_ownership_status IS DISTINCT FROM 'alazani'\s+OR sc\.visits_count = 0\s+OR EXISTS \(\s+SELECT 1 FROM public\.equipment_card_visits cv\s+WHERE cv\.equipment_card_id = sc\.card_id\s+AND cv\.entry_log_id = v\.entry_id/, name)
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${name} FROM PUBLIC, anon;\\nGRANT SELECT ON public\\.${name} TO authenticated;`))
  }

  // sales_hours_rows: still inlinable (no SET, 0247), the visits gate.
  const rows = fn(CODE, 'sales_hours_rows')
  keepsInOrder(latestBefore('sales_hours_rows').def.replace('SET search_path = public, pg_temp\n', ''), rows, 'sales_hours_rows')
  assert.match(rows, /SECURITY INVOKER\nAS \$\$/)
  assert.ok(!rows.includes('SET search_path'))
  assert.match(rows, /sc\.visits_count <= 1\s+OR EXISTS \(/)

  // foreman_hours_slots (0251): the same months.
  const foreman = fn(CODE, 'foreman_hours_slots')
  const fBefore = latestBefore('foreman_hours_slots')
  assert.equal(fBefore.file, '20261216140000_0251_foreman_hours_entry.sql')
  keepsInOrder(fBefore.def.replace("CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at", ''), foreman, 'foreman_hours_slots')
  assert.match(foreman, /AND \(k\.visits_count <= 1 OR public\.card_month_in_visits\(k\.card_id, pr\.month\)\)/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.foreman_hours_slots\(date\) FROM PUBLIC, anon, authenticated;/)

  // card_visit_months: to the latest visit's exit for a card of several.
  const cvm = fn(CODE, 'card_visit_months')
  keepsInOrder(latestBefore('card_visit_months').def, cvm, 'card_visit_months')
  assert.match(cvm, /IF \(SELECT count\(\*\) FROM public\.equipment_card_visits cv WHERE cv\.equipment_card_id = p_card_id\) > 1 THEN/)

  // The months between two visits: refused on the three month tables.
  for (const table of ['equipment_card_months', 'equipment_card_month_holds', 'equipment_card_month_notes']) {
    assert.match(
      CODE,
      new RegExp(`BEFORE INSERT OR UPDATE OF equipment_card_id, month ON public\\.${table}\\s+FOR EACH ROW EXECUTE FUNCTION public\\.guard_card_month_in_visits\\(\\);`),
      table,
    )
  }
  const gm = fn(CODE, 'guard_card_month_in_visits')
  assert.match(gm, /> 1\s+AND NOT public\.card_month_in_visits\(NEW\.equipment_card_id, NEW\.month\) THEN\s+RAISE EXCEPTION 'month_outside_card'/)
  // The view columns are guarded at the end.
  assert.match(CODE, /CREATE TEMP TABLE m0252_view_cols AS/)
  assert.match(CODE, /sales_equipment_cards\.visits_count is not the new last column/)
})

test('I. split_equipment_card: Al-Azani only, not the first visit, the later visits and their months move', () => {
  const split = fn(CODE, 'split_equipment_card')
  assert.match(split, /p_card_id uuid,\s+p_entry_log_id uuid\s+\)\nRETURNS uuid\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(split, /PERFORM public\.assert_sales_manage\(\);/)
  for (const token of ['card_split_not_alazani', 'card_split_visit_not_on_card', 'card_split_first_visit', 'card_split_month_invoiced']) {
    assert.match(split, new RegExp(`RAISE EXCEPTION '${token}'\\s+USING ERRCODE = '55000'`), token)
  }
  // The card row first, then the unit's key.
  const lockCard = split.indexOf('FOR UPDATE;')
  const lockKey = split.indexOf('pg_advisory_xact_lock(hashtextextended(v_card.equipment_id::text, 0))')
  assert.ok(lockCard > 0 && lockKey > lockCard)
  // This visit and the later ones; the shared month stays.
  assert.match(split, /FILTER \(WHERE \(l\.recorded_at, l\.id\) >= \(v_entry\.recorded_at, v_entry\.id\)\)/)
  assert.match(split, /SELECT s\.month FROM public\.site_visits_months\(v_moved\) AS s\(month\)\s+EXCEPT\s+SELECT k\.month FROM public\.site_visits_months\(v_kept\) AS k\(month\)/)
  // An invoiced month refuses, before anything moves.
  const refuse = split.indexOf("'card_split_month_invoiced'")
  assert.ok(refuse < split.indexOf('INSERT INTO public.equipment_cards'))
  assert.match(split, /public\.sales_invoice_lines/)
  assert.match(split, /public\.supplier_invoice_lines/)
  // The visits move first, then the months, holds and notes.
  const order = ['UPDATE public.equipment_card_visits v', 'UPDATE public.equipment_card_months m', 'UPDATE public.equipment_card_month_holds h', 'UPDATE public.equipment_card_month_notes n'].map((x) => split.indexOf(x))
  assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])))
  assert.match(split, /'card_split',\s+jsonb_build_object\('new_card_id', v_new_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb\(v_months\)\)/)
  assert.match(split, /'card_split',\s+jsonb_build_object\('from_card_id', p_card_id, 'entry_log_id', p_entry_log_id, 'months', to_jsonb\(v_months\)\)/)
  assert.match(split, /RETURN v_new_id;/)
})

test('J. new functions: SECURITY DEFINER, fixed search_path, internal but the split, a 0252 comment', () => {
  const internal = [
    ['link_equipment_card_first_visit', '()'],
    ['card_company_number', '(text)'],
    ['equipment_card_is_alazani', '(uuid)'],
    ['site_visits_months', '(uuid[])'],
    ['card_month_in_visits', '(uuid, date, uuid)'],
    ['alazani_card_for_entry', '(uuid)'],
    ['alazani_card_on_site_entry', '()'],
    ['guard_card_month_in_visits', '()'],
  ]
  for (const [name, sig] of internal) {
    const def = fn(CODE, name)
    assert.match(def, /SECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$/, name)
    const esc = (name + sig).replace(/[()[\]]/g, (c) => `\\${c}`)
    assert.match(SQL, new RegExp(`REVOKE ALL ON FUNCTION public\\.${esc} FROM PUBLIC, anon, authenticated;`), name)
    assert.ok(!new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${esc}`).test(SQL), name)
    assert.match(SQL, new RegExp(`COMMENT ON FUNCTION public\\.${esc} IS\\n  '0252`), name)
  }
  assert.match(fn(CODE, 'split_equipment_card'), /SECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.split_equipment_card\(uuid, uuid\) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.split_equipment_card\(uuid, uuid\) TO authenticated;/)
  // Every re-created function keeps SECURITY DEFINER and its search_path
  // (sales_hours_rows stays invoker without SET, 0247).
  for (const name of [
    'guard_movement_with_po',
    'remove_supplier_po_equipment',
    'delete_supplier_po',
    'add_client_po_equipment',
    'add_supplier_po_equipment',
    'create_supplier_po',
    'guard_client_line_rate_unit',
    'link_cards_to_client_po',
    'update_client_po_equipment',
    'set_equipment_card_client_price',
    'approve_equipment_card_pricing',
    'return_equipment_card_pricing',
    'foreman_hours_slots',
    'card_visit_months',
  ]) {
    assert.match(fn(CODE, name), /SECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$/, name)
    assert.match(SQL, new RegExp(`COMMENT ON FUNCTION public\\.${name}\\([^)]*\\) IS\\n  '[^\\n]*0252`), name)
  }
  // The views stay security_invoker and their comments name 0252.
  for (const name of ['sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots', 'purchasing_site_visits']) {
    assert.match(view(CODE, name), /WITH \(security_invoker = true\)/, name)
    assert.match(SQL, new RegExp(`COMMENT ON VIEW public\\.${name} IS\\n  '[^\\n]*0252`), name)
  }
  // The six new tokens.
  for (const token of [
    'alazani_card_only',
    'card_has_other_visits',
    'card_split_not_alazani',
    'card_split_first_visit',
    'card_split_visit_not_on_card',
    'card_split_month_invoiced',
  ]) {
    assert.ok(CODE.includes(`'${token}'`), token)
  }
})
