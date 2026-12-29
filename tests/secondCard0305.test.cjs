// A second equipment card on the same site entry (migration 0305, owner
// 2026-12-29: a client numbered one unit twice and invoices each number's
// timesheet on its own, «كل كرت فاتورة»). The card carries its own company
// number; the sales, hours and foreman readers show the card's number, else
// the entry's; the new card holds no visit row.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261229100000_0305_second_card_company_number.sql'
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')
const SQL = read(FILE)
const strip = (text) =>
  text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

/** An object of a migration, without comments, from its CREATE to its end. */
function objectOf(text, start, end) {
  const code = strip(text)
  const at = code.indexOf(start)
  assert.ok(at >= 0, start)
  const rest = code.slice(at)
  return rest.slice(0, rest.indexOf(end) + end.length)
}
const viewOf = (text, name) =>
  objectOf(text, `CREATE OR REPLACE VIEW public.${name}\n`, ';\n')
const fnOf = (text, name, create = 'CREATE OR REPLACE FUNCTION') =>
  objectOf(text, `${create} public.${name}(`, '\n$$;')

const NUMBER =
  'COALESCE(c.contractor_equipment_code, el.contractor_equipment_code) AS contractor_equipment_code'
const ADD = flat(fnOf(SQL, 'add_second_equipment_card', 'CREATE FUNCTION'))

test('0305: its own version, LF only, ends with its guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR)
  assert.equal(files.filter((f) => f.startsWith('20261229100000_')).length, 1)
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL, /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';\n$/)
  assert.match(CODE, /RAISE EXCEPTION '0305: /)
})

test('the column is added nullable, trimmed and never blank; no row is written', () => {
  const add = objectOf(SQL, 'ALTER TABLE public.equipment_cards\n', ';\n')
  assert.match(add, /ADD COLUMN contractor_equipment_code text\n/)
  assert.doesNotMatch(add, /DEFAULT|NOT NULL/)
  assert.match(add, /contractor_equipment_code IS NULL\n/)
  assert.match(add, /= btrim\(contractor_equipment_code\)/)
  assert.match(add, /BETWEEN 1 AND 50/)
  const outside = CODE.split('$$')
    .filter((_, i) => i % 2 === 0)
    .join('\n')
  assert.doesNotMatch(outside, /^\s*(INSERT INTO|UPDATE public|DELETE FROM)|^DROP\b/m)
})

test('the readers are the latest definitions with only the number changed', () => {
  const from = [
    [viewOf, 'sales_equipment_cards', '20261216150000_0252_alazani_card_rule.sql'],
    [viewOf, 'sales_po_units', '20261207120000_0227_contract_number_company_code.sql'],
    [fnOf, 'foreman_hours_slots', '20261220140000_0263_foreman_hours_back_to_assignments.sql'],
  ]
  for (const [get, name, file] of from) {
    const re = new RegExp(
      `CREATE (OR REPLACE )?(VIEW|FUNCTION) public\\.${name}\\b`,
    )
    const latest = fs
      .readdirSync(DIR)
      .filter((f) => f.endsWith('.sql') && f < FILE && re.test(strip(read(f))))
      .sort()
      .pop()
    assert.equal(latest, file, name)
    const mine = get(SQL, name)
    assert.equal(mine.split(NUMBER).length, 2, name)
    assert.equal(
      mine.replace(NUMBER, 'el.contractor_equipment_code'),
      get(read(file), name),
      name,
    )
  }
  for (const view of ['sales_equipment_cards', 'sales_po_units']) {
    assert.match(viewOf(SQL, view), /WITH \(security_invoker = true\)/)
    assert.ok(CODE.includes(`REVOKE ALL ON public.${view} FROM PUBLIC, anon;`))
    assert.ok(CODE.includes(`GRANT SELECT ON public.${view} TO authenticated;`))
  }
  assert.ok(
    CODE.includes(
      'REVOKE ALL ON FUNCTION public.foreman_hours_slots(date) FROM PUBLIC, anon, authenticated;',
    ),
  )
})

test('nothing 0298 or 0300 re-creates is re-created here', () => {
  const created = [
    ...CODE.matchAll(/CREATE (?:OR REPLACE )?(?:VIEW|FUNCTION) public\.(\w+)/g),
  ].map((m) => m[1])
  assert.deepEqual(created, [
    'sales_equipment_cards',
    'sales_po_units',
    'foreman_hours_slots',
    'add_second_equipment_card',
  ])
  for (const name of ['sales_hours_hub', 'supplier_dues_summary'])
    assert.ok(!created.includes(name), name)
})

test('the event list is the one of 0296 plus second_card_added', () => {
  const types = (text) => {
    const check = objectOf(
      text,
      'ADD CONSTRAINT equipment_card_events_type_check CHECK (',
      ');',
    )
    return [...check.matchAll(/'(\w+)'/g)].map((m) => m[1])
  }
  assert.deepEqual(types(SQL), [
    ...types(read('20261226100000_0296_card_month_allowances.sql')),
    'second_card_added',
  ])
})

test('the function: permission first, locks, tokens, grants', () => {
  assert.match(
    ADD,
    /RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS/,
  )
  assert.match(ADD, /BEGIN PERFORM public\.assert_sales_manage\(\);/)
  const order = [
    'FOR UPDATE',
    'public.equipment_card_is_alazani(p_card_id)',
    'pg_advisory_xact_lock(hashtextextended(v_card.equipment_id::text, 0))',
    "'second_card_no_visit'",
    "'second_card_number_taken'",
    'INSERT INTO public.equipment_cards (',
  ].map((part) => ADD.indexOf(part))
  assert.ok(order.every((at) => at > 0))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  for (const token of [
    'invalid_card',
    'second_card_not_alazani',
    'second_card_number_required',
    'second_card_number_too_long',
  ])
    assert.ok(ADD.includes(`RAISE EXCEPTION '${token}'`), token)
  // Compared by the number each card of the entry shows, case ignored.
  assert.ok(
    ADD.includes(
      'WHERE c.entry_log_id = v_card.entry_log_id AND upper(btrim(COALESCE(c.contractor_equipment_code, el.contractor_equipment_code))) = upper(v_number)',
    ),
  )
  const sig = 'public.add_second_equipment_card(uuid, text)'
  assert.ok(CODE.includes(`REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, anon;`))
  assert.ok(CODE.includes(`GRANT EXECUTE ON FUNCTION ${sig} TO authenticated;`))
})

test('the new card: same entry, copied price, draft, no visit row, no line', () => {
  assert.ok(
    ADD.includes(
      'INSERT INTO public.equipment_cards ( equipment_id, company_id, project_id, created_by, entry_log_id, contractor_equipment_code, client_price, client_price_unit, rate_unit, standard_hours )',
    ),
  )
  assert.ok(
    ADD.includes(
      'v_number, v_card.client_price, v_card.client_price_unit, v_card.rate_unit, v_card.standard_hours )',
    ),
  )
  assert.equal((ADD.match(/INSERT INTO/g) || []).length, 1)
  assert.doesNotMatch(ADD, /UPDATE public\.|DELETE FROM/)
  assert.doesNotMatch(ADD, /pricing_|client_po|supplier_po/)
  // The trigger leaves the visit with the card that holds it already.
  assert.match(
    fnOf(
      read('20261216150000_0252_alazani_card_rule.sql'),
      'link_equipment_card_first_visit',
      'CREATE FUNCTION',
    ),
    /ON CONFLICT \(entry_log_id\) DO NOTHING/,
  )
  assert.equal((ADD.match(/'second_card_added'/g) || []).length, 2)
})
