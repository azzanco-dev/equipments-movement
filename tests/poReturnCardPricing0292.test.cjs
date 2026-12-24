// 0292 (owner 2026-12-24, «المفروض العقد يرجع مسودة»): «رجوع للتعديل» of a
// supplier PO puts the pricing of its cards back to draft too. Static checks
// of the migration and the screens.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const dir = path.join(root, 'supabase', 'migrations')
const FILE = '20261224130000_0292_po_return_returns_card_pricing.sql'
const raw = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8')
const read = (...parts) => raw(...parts).replace(/\r\n/g, '\n')
const MIG = read('supabase', 'migrations', FILE)
const OLD = read('supabase', 'migrations', '20261111100000_0189_po_start_date_only.sql')
const CARD_SIDE = read('supabase', 'migrations', '20261216150000_0252_alazani_card_rule.sql')
// The SQL without its comment lines.
const CODE = MIG.split('\n').filter((line) => !/^\s*--/.test(line)).join('\n')

const body = (sql, name) => {
  const from = sql.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`))
  const to = sql.indexOf('$$;', from)
  assert.ok(from >= 0 && to > from, name)
  return sql.slice(from, to)
}
const NOW = body(MIG, 'return_supplier_po_approval')
const BEFORE = body(OLD, 'return_supplier_po_approval')
const CARD_RETURN = body(CARD_SIDE, 'return_equipment_card_pricing')

test('the file: last migration, LF only, one function replaced, NOTIFY at the end', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.length - 1] >= FILE, true)
  assert.equal(files.filter((f) => /_0292_/.test(f)).length, 1, 'the number 0292 is used once')
  assert.ok(!raw('supabase', 'migrations', FILE).includes('\r'))
  assert.equal(CODE.split('CREATE OR REPLACE FUNCTION').length - 1, 1)
  assert.doesNotMatch(CODE, /\bCREATE (TABLE|TRIGGER|VIEW|INDEX)\b|\bALTER TABLE\b|\bDROP\b|\bCREATE FUNCTION\b/)
  assert.match(MIG.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('same signature, security and grants as 0189', () => {
  assert.match(
    NOW,
    /^CREATE OR REPLACE FUNCTION public\.return_supplier_po_approval\(\s+p_po_id uuid,\s+p_note text DEFAULT NULL\s+\)\s+RETURNS void\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/,
  )
  assert.match(MIG, /REVOKE ALL ON FUNCTION public\.return_supplier_po_approval\(uuid, text\)\s+FROM PUBLIC, anon;/)
  assert.match(MIG, /GRANT EXECUTE ON FUNCTION public\.return_supplier_po_approval\(uuid, text\)\s+TO authenticated;/)
  assert.match(MIG, /COMMENT ON FUNCTION public\.return_supplier_po_approval\(uuid, text\) IS[\s\S]*0292/)
})

test('0189\'s rules stay: the key, the refusals, the note, the PO update and its event', () => {
  for (const piece of [
    "IF auth.uid() IS NULL OR NOT public.has_permission('purchasing.approve') THEN\n    RAISE EXCEPTION 'purchasing_approve_required'",
    "RAISE EXCEPTION 'invalid_po' USING ERRCODE = '22023';",
    "RAISE EXCEPTION 'po_not_approved'\n      USING ERRCODE = '55000',",
    "  v_note := NULLIF(btrim(p_note), '');\n  IF char_length(v_note) > 500 THEN\n    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';\n  END IF;",
    "  UPDATE public.supplier_pos\n  SET approval_status = 'draft',\n      approved_at = NULL,\n      approved_by = NULL\n  WHERE id = p_po_id;",
  ]) {
    assert.ok(BEFORE.includes(piece), `0189 has: ${piece}`)
    assert.ok(NOW.includes(piece), `0292 keeps: ${piece}`)
  }
  // The event keeps via = manual and the 0189 keys, and gains the cards.
  assert.match(
    NOW,
    /p_po_id, 'approval_returned',\s+jsonb_build_object\(\s+'via', 'manual',\s+'note', v_note,\s+'approved_at', v_po\.approved_at,\s+'approved_by', v_po\.approved_by,\s+'cards_returned', cardinality\(v_card_ids\),\s+'card_ids', to_jsonb\(v_card_ids\)\s+\)/,
  )
})

test('lock order: a first look without a lock, the cards in id order, then the PO', () => {
  const firstLook = NOW.indexOf('SELECT * INTO v_po\n  FROM public.supplier_pos p\n  WHERE p.id = p_po_id;')
  const cardLock = NOW.indexOf('ORDER BY c.id\n  FOR UPDATE OF c;')
  const poLock = NOW.indexOf('SELECT * INTO v_po\n  FROM public.supplier_pos p\n  WHERE p.id = p_po_id\n  FOR UPDATE;')
  const cardsAgain = NOW.indexOf('ORDER BY c.id\n  FOR UPDATE OF c;', poLock)
  const loop = NOW.indexOf('FOR v_card IN')
  const poUpdate = NOW.indexOf("  UPDATE public.supplier_pos\n  SET approval_status = 'draft'")
  assert.ok(firstLook > 0, 'the first look')
  assert.ok(firstLook < cardLock && cardLock < poLock, 'cards before the PO')
  assert.ok(poLock < cardsAgain && cardsAgain < loop, 'the line set again under the PO lock')
  assert.ok(loop < poUpdate, 'the cards, then the PO')
  // The refusals of the first look come before any lock.
  assert.ok(NOW.indexOf("RAISE EXCEPTION 'po_not_approved'") < cardLock)
  assert.ok(NOW.indexOf("RAISE EXCEPTION 'invalid_note'") < cardLock)
  // Exactly two FOR UPDATE of cards and one of the PO.
  assert.equal(NOW.split('FOR UPDATE OF c;').length - 1, 2)
  assert.equal(NOW.split('WHERE p.id = p_po_id\n  FOR UPDATE;').length - 1, 1)
  // The card-side return keeps its order: the card, then the PO.
  assert.ok(CARD_RETURN.indexOf('WHERE c.id = p_card_id\n  FOR UPDATE;') < CARD_RETURN.indexOf('FOR UPDATE OF sp;'))
})

test('the cards returned: approved, not Al-Azani, this PO is their latest', () => {
  const loop = NOW.slice(NOW.indexOf('FOR v_card IN'), NOW.indexOf('END LOOP;'))
  assert.match(loop, /WHERE l\.supplier_po_id = p_po_id\s+\)\s+AND c\.pricing_status = 'approved'\s+AND NOT public\.equipment_card_is_alazani\(c\.id\)/)
  assert.match(
    loop,
    /SELECT sl\.supplier_po_id\s+FROM public\.supplier_po_equipment sl\s+JOIN public\.supplier_pos sp ON sp\.id = sl\.supplier_po_id\s+WHERE sl\.equipment_card_id = c\.id\s+ORDER BY sp\.created_at DESC, sp\.id DESC\s+LIMIT 1\s+\) = p_po_id\s+ORDER BY c\.id/,
  )
  // The card-side return orders a card's POs the same way.
  assert.match(CARD_RETURN, /ORDER BY sp\.created_at DESC, sp\.id DESC\s+LIMIT 1\s+FOR UPDATE OF sp;/)
  // No refusal for months: invoiced or ready months do not stop the return.
  assert.doesNotMatch(NOW, /equipment_card_months|sales_invoice|supplier_invoice/)
})

test('each card goes back exactly as the card-side return does it', () => {
  // The same SET, the card-side one at two spaces, this one inside the loop.
  const update = (indent, id) =>
    [
      'UPDATE public.equipment_cards',
      "SET pricing_status = 'draft',",
      '    pricing_approved_at = NULL,',
      '    pricing_approved_by = NULL',
      `WHERE id = ${id};`,
    ]
      .map((line) => indent + line)
      .join('\n')
  assert.ok(CARD_RETURN.includes(update('  ', 'p_card_id')))
  assert.ok(NOW.includes(update('    ', 'v_card.id')))
  assert.match(CARD_RETURN, /FROM public\.equipment_card_effective_client_price\(p_card_id\);/)
  assert.match(NOW, /FROM public\.equipment_card_effective_client_price\(v_card\.id\);/)
  assert.match(
    NOW,
    /PERFORM public\.record_equipment_card_event\(\s+v_card\.id,\s+'pricing_returned',\s+jsonb_build_object\(\s+'note', v_note,\s+'client_price', v_eff\.eff_price,\s+'client_price_source', v_eff\.eff_source,\s+'supplier_po_id', p_po_id,\s+'supplier_po_returned', true,\s+'via', 'supplier_po_return'\s+\)\s+\);/,
  )
  // Nothing else of the card is written.
  assert.equal(NOW.split('UPDATE public.equipment_cards').length - 1, 1)
  assert.doesNotMatch(NOW, /client_price\s*=|DELETE FROM/)
})

test('no other migration re-creates the PO return; the card side is not touched', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
  const creators = (name) =>
    files.filter((f) =>
      new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`).test(fs.readFileSync(path.join(dir, f), 'utf8')),
    )
  assert.deepEqual(creators('return_supplier_po_approval'), [
    '20261111100000_0189_po_start_date_only.sql',
    FILE,
  ])
  assert.equal(creators('return_equipment_card_pricing').pop(), '20261216150000_0252_alazani_card_rule.sql')
  assert.equal(creators('approve_equipment_card_pricing').pop(), '20261216150000_0252_alazani_card_rule.sql')
})

test('the screens: the dialog says so, the timelines read the new payloads', () => {
  const dialog = read('src', 'components', 'purchasing', 'ReturnSupplierPoDialog.tsx')
  assert.match(dialog, /description=\{t\('supplierPoReturnConfirmDesc'\)\}/)
  const tr = read('src', 'i18n', 'translations.ts')
  const values = (key) => [...tr.matchAll(new RegExp(`^    ${key}:\\s*\\n?\\s*'([^'\\n]*)',$`, 'gm'))].map((m) => m[1])
  const [desc, descEn] = values('supplierPoReturnConfirmDesc')
  assert.match(desc, /عقود التاجير/)
  assert.match(desc, /«مسودة»/)
  assert.match(descEn, /rental contracts/)
  for (const key of ['supplierPoReturnConfirmDesc', 'supplierPoEventCardsReturned', 'cardPricingReturnedByPoDetail']) {
    const [ar, en] = values(key)
    assert.ok(ar && en, key)
    assert.ok(/[\u0600-\u06FF]/.test(ar), `${key} ar`)
    assert.ok(!/[\u0600-\u06FF]/.test(en), `${key} en`)
    assert.doesNotMatch(ar, /[أإآ]|يرجى|بنجاح/, key)
  }
  assert.match(values('supplierPoEventCardsReturned')[0], /\{count\}/)
  assert.match(values('supplierPoEventCardsReturned')[1], /\{count\}/)

  const data = read('src', 'lib', 'purchasingData.ts')
  assert.match(data, /typeof payload\.cards_returned === 'number' && payload\.cards_returned > 0\s+\? formatCardsReturned\(payload\.cards_returned\)/)
  const timeline = read('src', 'components', 'purchasing', 'SupplierPoEventsTimeline.tsx')
  assert.match(timeline, /t\('supplierPoEventCardsReturned'\)\.replace\('\{count\}', String\(count\)\)/)

  const sales = read('src', 'lib', 'sales.ts')
  assert.match(sales, /poReturnedText\(typeof payload\.via === 'string' \? payload\.via : null\)/)
  const card = read('src', 'screens', 'sales', 'EquipmentCardDetail.tsx')
  assert.match(card, /via === 'supplier_po_return'\s+\? 'cardPricingReturnedByPoDetail'\s+: 'cardPricingPoReturnedDetail'/)
})
