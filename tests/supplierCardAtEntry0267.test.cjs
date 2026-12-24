// Migration 0267 (owner 2026-12-21, his go «قل لجلسة كرت المورد تبدأ»): a
// SUPPLIER unit's equipment card opens at its project ENTRY, like an Al-Azani
// unit's (0252), so the row starts at the entry and sales and purchasing fill
// it afterwards; the supplier PO LINKS to the visit's card («1. تمام»); a unit
// that exits and returns gets a NEW card («3. كرت جديد ايوه»). The cards of
// the units already inside are 0268, written apart, waiting for his word.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261221120000_0267_supplier_card_at_entry.sql'
const FILE_0268 = '20261221130000_0268_supplier_cards_for_units_inside.sql'
const FILE_0252 = '20261216150000_0252_alazani_card_rule.sql'
const FILE_0259 = '20261219140000_0259_rental_units_chip_counts_alazani.sql'
const readRaw = (f) => fs.readFileSync(path.join(DIR, f), 'utf8')
const SQL = readRaw(FILE)
const SQL_0268 = readRaw(FILE_0268)
const SQL_0252 = readRaw(FILE_0252)
const SQL_0259 = readRaw(FILE_0259)
const readSrc = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const noComments = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => noComments(s).replace(/\s+/g, ' ').trim()

/** The CREATE statement of one function, up to its closing `$$;`. */
function fn(sql, head) {
  const from = sql.indexOf(head)
  assert.ok(from >= 0, head)
  const to = sql.indexOf('\n$$;\n', from)
  assert.ok(to > from, head)
  return sql.slice(from, to + 4)
}

test('the file: after 0266, LF only, plain $$, the closing guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.includes(FILE) && files.includes(FILE_0268))
  assert.ok(FILE > '20261221100000_0266_timesheet_extract_permission.sql')
  assert.ok(FILE_0268 > FILE)
  for (const f of [FILE, FILE_0268]) {
    const version = f.split('_')[0]
    assert.equal(files.filter((x) => x.startsWith(version + '_')).length, 1, f)
  }
  assert.ok(!SQL.includes('\r') && !SQL_0268.includes('\r'), 'LF only')
  assert.ok(!/\$[a-z_]+\$/i.test(noComments(SQL).replace(/\$\$/g, '')))
  assert.match(SQL.trimEnd(), /RAISE EXCEPTION '0267: supplier_card_for_entry must stay internal';\n  END IF;\nEND;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(SQL, /RAISE EXCEPTION '0267: the trigger entry_exit_logs_supplier_card is missing'/)
  // No later migration re-creates what this one owns, except 0291, which
  // copies delete_supplier_po whole with the number rule for an empty PO
  // (tests/deleteEmptyNumberedPo0291.test.cjs compares the two bodies).
  const RECREATED = {
    '20261224120000_0291_delete_empty_numbered_po.sql': ['delete_supplier_po'],
  }
  for (const f of files.filter((x) => x > FILE_0268)) {
    const text = readRaw(f)
    for (const name of [
      'supplier_card_for_entry',
      'supplier_card_on_site_entry',
      'add_supplier_po_equipment',
      'remove_supplier_po_equipment',
      'delete_supplier_po',
      'rental_units_chip_counts',
    ])
      assert.ok(
        (RECREATED[f] ?? []).includes(name) ||
          !new RegExp(`FUNCTION public\\.${name}\\(`).test(text),
        `${f}: ${name}`,
      )
  }
})

test('the header quotes the owner, the scope and the rehearsal checks', () => {
  for (const quote of [
    'قل لجلسة كرت',
    'الحين الكرت يفتح اذا سوينا PO مورد؟',
    '1. تمام',
    '3. كرت جديد ايوه',
    '2. خلني بتاكد من هذي',
  ])
    assert.ok(SQL.includes(quote), quote)
  for (const section of ['-- A. ', '-- B. ', '-- C. ', '-- D. ', '-- E. '])
    assert.ok(SQL.includes(section), section)
  assert.match(SQL, /What the lead checks in the rolled-back rehearsal/)
  assert.match(SQL, /external_supplier, takween, third_party_f,\n-- third_party_partnership_b/)
})

test('A. supplier_card_for_entry: every non-Al-Azani site entry, one card per visit, internal', () => {
  const body = fn(SQL, 'CREATE FUNCTION public.supplier_card_for_entry(p_entry_id uuid)')
  assert.match(body, /LANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(body, /v_entry\.movement_type IS DISTINCT FROM 'entry'/)
  assert.match(body, /v_entry\.movement_context IS DISTINCT FROM 'site'/)
  assert.match(body, /v_entry\.company_id IS NULL\n {5}OR v_entry\.project_id IS NULL/)
  assert.match(body, /e\.ownership_status IS DISTINCT FROM 'alazani'/)
  // The chain's key before any card read.
  const lock = body.indexOf('pg_advisory_xact_lock(hashtextextended(v_entry.equipment_id::text, 0))')
  assert.ok(lock > 0 && lock < body.indexOf('FROM public.equipment_card_visits v'))
  // The card holding the visit, then the card made from it, then a new one.
  const holding = body.indexOf('WHERE v.entry_log_id = v_entry.id')
  const made = body.indexOf('WHERE c.entry_log_id = v_entry.id')
  const insert = body.indexOf('INSERT INTO public.equipment_cards (')
  assert.ok(holding > 0 && made > holding && insert > made)
  assert.match(
    squash(body),
    /INSERT INTO public\.equipment_cards \( equipment_id, company_id, project_id, created_by, entry_log_id \) VALUES \( v_entry\.equipment_id, v_entry\.company_id, v_entry\.project_id, v_creator, v_entry\.id \)/,
  )
  // «كرت جديد ايوه»: never an earlier visit's card.
  assert.doesNotMatch(noComments(body), /interval|60 days|recorded_at\) </)
  assert.doesNotMatch(noComments(body), /record_equipment_card_event/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.supplier_card_for_entry\(uuid\) FROM PUBLIC, anon, authenticated;/)
  assert.doesNotMatch(SQL, /GRANT EXECUTE ON FUNCTION public\.supplier_card_for_entry/)
  assert.match(SQL, /COMMENT ON FUNCTION public\.supplier_card_for_entry\(uuid\) IS/)
})

test('B. the trigger: AFTER INSERT of a site entry only, a failure never fails the movement', () => {
  assert.match(
    SQL,
    /CREATE TRIGGER entry_exit_logs_supplier_card\n {2}AFTER INSERT ON public\.entry_exit_logs\n {2}FOR EACH ROW\n {2}WHEN \(NEW\.movement_type = 'entry' AND NEW\.movement_context = 'site'\)\n {2}EXECUTE FUNCTION public\.supplier_card_on_site_entry\(\);/,
  )
  // INSERT only: an entry recorded before 0267 gets a card from 0268 or the PO.
  assert.doesNotMatch(noComments(SQL), /AFTER UPDATE[^;]*supplier_card_on_site_entry/)
  const body = fn(SQL, 'CREATE FUNCTION public.supplier_card_on_site_entry()')
  assert.match(body, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
  assert.match(
    squash(body),
    /BEGIN BEGIN PERFORM public\.supplier_card_for_entry\(NEW\.id\); EXCEPTION WHEN OTHERS THEN RAISE WARNING '0267: the card of entry % was not made: % \(%\)', NEW\.id, SQLERRM, SQLSTATE; END; RETURN NULL; END;/,
  )
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.supplier_card_on_site_entry\(\) FROM PUBLIC, anon, authenticated;/)
  // 0252's Al-Azani objects stay as they are.
  assert.doesNotMatch(SQL, /FUNCTION public\.(alazani_card_for_entry|alazani_card_on_site_entry|guard_movement_with_po)\(/)
  assert.doesNotMatch(SQL, /TRIGGER entry_exit_logs_alazani_card/)
})

const HEAD_ADD = 'CREATE OR REPLACE FUNCTION public.add_supplier_po_equipment('
const OLD_LOOKUP = `  SELECT c.id INTO v_card_id
  FROM public.equipment_cards c
  WHERE c.equipment_id = p_equipment_id
    AND c.company_id = v_po.company_id
    AND c.project_id = v_po.project_id
    AND c.entry_log_id = v_entry.id
  ORDER BY c.created_at, c.id
  LIMIT 1;`

test('C. add_supplier_po_equipment: the 0252 body, the visit\'s card also through its link', () => {
  const live = fn(SQL_0252, HEAD_ADD)
  const mine = fn(SQL, HEAD_ADD)
  assert.ok(live.includes(OLD_LOOKUP))
  const from = mine.indexOf('  SELECT c.id INTO v_card_id')
  const to = mine.indexOf('  LIMIT 1;', from) + '  LIMIT 1;'.length
  const lookup = mine.slice(from, to)
  // Everything else verbatim (comments aside).
  assert.ok(
    squash(mine.slice(0, from) + OLD_LOOKUP + mine.slice(to)) === squash(live),
    'the rest of add_supplier_po_equipment is the 0252 body',
  )
  assert.match(
    squash(lookup),
    /AND \( c\.entry_log_id = v_entry\.id OR EXISTS \( SELECT 1 FROM public\.equipment_card_visits cv WHERE cv\.equipment_card_id = c\.id AND cv\.entry_log_id = v_entry\.id \) \) ORDER BY EXISTS \( SELECT 1 FROM public\.equipment_card_visits cv WHERE cv\.equipment_card_id = c\.id AND cv\.entry_log_id = v_entry\.id \) DESC, c\.created_at, c\.id LIMIT 1;/,
  )
  // The card is still made only when the visit has none.
  assert.match(squash(mine), /IF v_card_id IS NULL THEN INSERT INTO public\.equipment_cards \(/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.add_supplier_po_equipment\(uuid, uuid, numeric, text, text, uuid, numeric\)\n {2}FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.add_supplier_po_equipment\(uuid, uuid, numeric, text, text, uuid, numeric\)\n {2}TO authenticated;/)
  // create_supplier_po and add_client_po_equipment are not re-created.
  assert.doesNotMatch(SQL, /FUNCTION public\.(create_supplier_po|add_client_po_equipment|link_cards_to_client_po)\(/)
})

const KEEP_REMOVE = `     AND NOT public.equipment_card_is_alazani(v_card.id)
`
const ADDED_REMOVE = `     -- 0267: nor a card that holds a visit: the card is the visit's, not the
     -- PO's (it opens at the entry), so the visit keeps it, «بدون PO» again.
     AND NOT EXISTS (
       SELECT 1 FROM public.equipment_card_visits cv
       WHERE cv.equipment_card_id = v_card.id
     )
`
const KEEP_DELETE = `         AND NOT public.equipment_card_is_alazani(v_card.id)
`
const ADDED_DELETE = `         -- 0267: nor a card that holds a visit: the card is the visit's, not
         -- the PO's (it opens at the entry), so the visit keeps it.
         AND NOT EXISTS (
           SELECT 1 FROM public.equipment_card_visits cv
           WHERE cv.equipment_card_id = v_card.id
         )
`

test('D. the removal rule: the 0252 bodies plus «a card that holds a visit stays»', () => {
  const headR = 'CREATE OR REPLACE FUNCTION public.remove_supplier_po_equipment('
  const headD = 'CREATE OR REPLACE FUNCTION public.delete_supplier_po('
  assert.equal(
    fn(SQL, headR),
    fn(SQL_0252, headR).replace(KEEP_REMOVE, KEEP_REMOVE + ADDED_REMOVE),
  )
  assert.equal(
    fn(SQL, headD),
    fn(SQL_0252, headD).replace(KEEP_DELETE, KEEP_DELETE + ADDED_DELETE),
  )
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.remove_supplier_po_equipment\(uuid, text\)\n {2}FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.remove_supplier_po_equipment\(uuid, text\)\n {2}TO authenticated;/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.delete_supplier_po\(uuid\)\n {2}FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.delete_supplier_po\(uuid\)\n {2}TO authenticated;/)
})

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      Date,
      Math,
      Number,
      Intl,
      URLSearchParams,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}

const sqlOf = (t) => {
  if (t.test === 'any') {
    const [a, b] = t.of
    if (a.test === 'null' && b.test === 'neq' && a.column === b.column)
      return `c.${a.column} IS DISTINCT FROM '${b.value}'`
    return `(${t.of.map(sqlOf).join(' OR ')})`
  }
  if (t.test === 'null') return `c.${t.column} IS NULL`
  if (t.test === 'not_null') return `c.${t.column} IS NOT NULL`
  if (t.test === 'neq') return `c.${t.column} <> '${t.value}'`
  return typeof t.value === 'boolean'
    ? `c.${t.column} = ${t.value}`
    : `c.${t.column} = '${t.value}'`
}

test('E. the chips\' reader: 0259 without its base condition, as the screen', () => {
  const head = 'CREATE OR REPLACE FUNCTION public.rental_units_chip_counts('
  const mine = squash(fn(SQL, head))
  const live = squash(fn(SQL_0259, head))
  const base0259 = "(c.supplier_line_id IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND "
  assert.ok(live.includes(base0259))
  assert.equal(mine, live.replace(base0259, ''))
  assert.ok(mine.includes('FROM public.sales_equipment_cards c WHERE ( p_search IS NULL'))
  const lib = loadLibModule('rentalContracts')
  assert.equal(lib.RENTAL_UNITS_BASE_CONDITIONS.length, 0)
  for (const chip of ['no_client_price', 'no_supplier_price', 'pending', 'approved'])
    for (const noContract of [false, true]) {
      const all = lib.rentalUnitsConditions(chip, noContract)
      const ordered = noContract ? [all[all.length - 1], ...all.slice(0, -1)] : all
      const filter = `count(*) FILTER (WHERE ${ordered.map(sqlOf).join(' AND ')})`
      assert.ok(mine.includes(filter), filter)
    }
  assert.match(SQL, /COMMENT ON FUNCTION public\.rental_units_chip_counts\(text, text, text\[\], uuid\[\], uuid\[\], uuid\[\]\) IS\n {2}'0257 \/ 0259 \/ 0267:/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.rental_units_chip_counts\(text, text, text\[\], uuid\[\], uuid\[\], uuid\[\]\) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.rental_units_chip_counts\(text, text, text\[\], uuid\[\], uuid\[\], uuid\[\]\) TO authenticated;/)
})

test('0268: apart, waiting for the owner, the open visits only, no row updated', () => {
  assert.match(SQL_0268, /WAITS FOR THE OWNER'S WORD\. Apply ONLY if he says so/)
  assert.ok(SQL_0268.includes('خلني بتاكد من هذي النقطة'))
  const code = noComments(SQL_0268)
  assert.equal((code.match(/DO \$\$/g) || []).length, 1)
  assert.match(code, /v\.exit_id IS NULL/)
  assert.match(code, /e\.ownership_status IS DISTINCT FROM 'alazani'/)
  assert.match(code, /PERFORM|:= public\.supplier_card_for_entry\(v_entry\.id\)/)
  assert.match(code, /ORDER BY l\.recorded_at, l\.id/)
  assert.match(code, /\) > 30 THEN\n {4}RAISE EXCEPTION '0268:/)
  assert.doesNotMatch(code, /\bUPDATE\b|\bDELETE\b|\bINSERT\b|CREATE |ALTER /)
  // 0267 never depends on 0268 (only its comments name it).
  assert.doesNotMatch(noComments(SQL), /0268_|supplier_cards_for_units_inside/)
})

test('the screens: a supplier card without a PO reads «بدون PO مورد», never a dash', () => {
  const rental = readSrc('src', 'components', 'sales', 'RentalUnitsList.tsx')
  assert.match(
    rental,
    /\) : row\.supplier_line_id \? \(\s*<span className="text-\[13px\] text-warning lg:text-sm">\s*\{t\('cardMonthNeedsPrice'\)\}\s*<\/span>\s*\) : \(\s*(\/\/[^\n]*\n\s*)*<span className="text-\[13px\] text-warning lg:text-sm">\s*\{t\('equipmentCardNoSupplierPo'\)\}/,
  )
  const ops = readSrc('src', 'components', 'sales', 'OperationsCardsList.tsx')
  assert.match(
    ops,
    /\) : row\.equipment_ownership_status !== 'alazani' \? \(\s*(\/\/[^\n]*\n\s*)*<Badge tone="warning" size="sm">\s*\{t\('equipmentCardNoSupplierPo'\)\}/,
  )
  const tr = readSrc('src', 'i18n', 'translations.ts')
  assert.match(tr, /equipmentCardNoSupplierPo: 'بدون PO مورد'/)
  assert.match(tr, /equipmentCardNoSupplierPo: 'No supplier PO'/)
})
