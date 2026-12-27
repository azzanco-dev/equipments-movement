// The unit of an Al-Azani card is CHOSEN when it is linked to a rental
// contract, never assumed (owner 2026-12-27: a card opened by a new entry
// could not get its unit from «حسب المعدات», and «على اي اساس افترض انها
// شهرية؟»). No migration: `link_cards_to_client_po` reads the item's
// `rate_unit` for such a card since 0252, and `create_client_po` hands its
// cards to it. Checks: the rule in src/lib/rentalContracts.ts, the select in
// the two link dialogs (required, empty at first), the units list printing no
// undecided unit, and the two translation keys.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

/** Loads a src/lib module with its `@/lib/...` imports (pure modules). */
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

const rental = loadLibModule('rentalContracts')

const SELECT = read('src', 'components', 'sales', 'ContractRateUnitSelect.tsx')
const LINK = read('src', 'components', 'sales', 'LinkCardsToContractDialog.tsx')
const ADD = read('src', 'components', 'sales', 'AddContractCardsDialog.tsx')
const LIST = read('src', 'components', 'sales', 'RentalUnitsList.tsx')
const MIGRATION_0252 = read(
  'supabase',
  'migrations',
  '20261216150000_0252_alazani_card_rule.sql',
)
const MIGRATION_0235 = read(
  'supabase',
  'migrations',
  '20261209120000_0235_additional_shift_amount.sql',
)
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')

const ROW = {
  card_id: 'c1',
  company_id: 'co',
  project_id: 'pr',
  equipment_code: 'A001',
  equipment_type: null,
  equipment_plate_number: null,
  equipment_chassis_number: null,
  company_name_ar: null,
  company_name_en: null,
  project_name_ar: null,
  project_name_en: null,
  card_rate_unit: 'month',
  effective_client_price: null,
  effective_client_price_unit: null,
  client_price_source: null,
}

test('an Al-Azani card no contract has taken starts with no unit', () => {
  const card = rental.linkableCardOf({
    ...ROW,
    equipment_ownership_status: 'alazani',
  })
  assert.equal(card.alazani, true)
  assert.equal(card.unitFromContract, false)
  assert.equal(rental.initialContractUnit(card), null)
  // A legacy card price is not a contract: still no unit.
  const legacy = rental.linkableCardOf({
    ...ROW,
    equipment_ownership_status: 'alazani',
    effective_client_price: 100,
    effective_client_price_unit: 'month',
    client_price_source: 'card',
  })
  assert.equal(rental.initialContractUnit(legacy), null)
})

test('a unit that came from a contract, or from purchasing, is kept', () => {
  const returning = rental.linkableCardOf({
    ...ROW,
    equipment_ownership_status: 'alazani',
    card_rate_unit: 'day',
    effective_client_price: 500,
    effective_client_price_unit: 'day',
    client_price_source: 'contract',
  })
  assert.equal(returning.unitFromContract, true)
  assert.equal(rental.initialContractUnit(returning), 'day')
  for (const status of ['external_supplier', 'takween', null, undefined]) {
    const supplier = rental.linkableCardOf({
      ...ROW,
      card_rate_unit: 'week',
      equipment_ownership_status: status,
    })
    assert.equal(rental.initialContractUnit(supplier), 'week')
  }
})

test('the units list knows an undecided unit', () => {
  const alazani = { equipment_ownership_status: 'alazani' }
  assert.equal(rental.isUnitUndecided({ ...alazani, client_price_source: null }), true)
  assert.equal(rental.isUnitUndecided({ ...alazani, client_price_source: 'card' }), true)
  assert.equal(
    rental.isUnitUndecided({ ...alazani, client_price_source: 'contract' }),
    false,
  )
  assert.equal(
    rental.isUnitUndecided({
      equipment_ownership_status: 'external_supplier',
      client_price_source: null,
    }),
    false,
  )
  assert.equal(rental.isUnitUndecided({ client_price_source: null }), false)
  assert.match(
    LIST,
    /\{!isUnitUndecided\(row\) && <UnitLine unit=\{row\.card_rate_unit\} \/>\}/,
  )
})

test('the unit select can start empty', () => {
  assert.match(SELECT, /value: SaleRateUnit \| null/)
  assert.match(SELECT, /value=\{value \?\? ''\}/)
  assert.match(SELECT, /placeholder=\{placeholder\}/)
})

test('«ربط بعقد تاجير» asks for the unit of an Al-Azani card', () => {
  assert.match(LINK, /<ContractRateUnitSelect/)
  assert.match(LINK, /placeholder=\{t\('rentalUnitPick'\)\}/)
  assert.match(LINK, /\{card\.alazani \? \(/)
  // Empty at first unless a contract chose it, reset on every open.
  assert.match(
    LINK,
    /cards\.map\(\(card\) => \[card\.cardId, initialContractUnit\(card\)\]\)/,
  )
  // A supplier card keeps the card's unit and sends none.
  assert.match(
    LINK,
    /card\.alazani \? \(units\[card\.cardId\] \?\? null\) : card\.rateUnit/,
  )
  assert.match(LINK, /\.\.\.\(card\.alazani \? \{ rateUnit: unitOf\(card\) \} : \{\}\)/)
  // A missing unit stops the save before any write.
  const submit = LINK.slice(LINK.indexOf('const submit = async'))
  const stop = submit.indexOf('Object.keys(noUnit).length > 0')
  const write = submit.indexOf('await createRentalContract(')
  assert.ok(stop > 0 && write > stop)
  assert.match(LINK, /t\('rentalUnitRequired'\)/)
})

test('«ربط معدات» on the contract page asks for it too', () => {
  assert.match(ADD, /rateUnit: SaleRateUnit \| null/)
  assert.match(ADD, /rateUnit: initialContractUnit\(card\)/)
  assert.doesNotMatch(ADD, /rateUnit: row\.card_rate_unit/)
  assert.match(ADD, /placeholder=\{t\('rentalUnitPick'\)\}/)
  const save = ADD.slice(ADD.indexOf('const save = async'))
  const stop = save.indexOf('if (firstNoUnit) {')
  const write = save.indexOf('await linkCardsToContract(')
  assert.ok(stop > 0 && write > stop)
  // No unit is printed for the row before a choice.
  assert.match(ADD, /const unitKey = rateUnit \? SALE_PER_UNIT_KEYS\[rateUnit\] : null/)
})

test('the database takes the unit on both ways, with no new migration', () => {
  assert.match(MIGRATION_0252, /v_item ->> 'rate_unit'/)
  assert.match(
    MIGRATION_0235,
    /PERFORM public\.link_cards_to_client_po\(v_id, p_cards\)/,
  )
  const payload = rental.rentalLinkItemsPayload([
    { cardId: 'a', price: 10, quantity: null, note: '', rateUnit: 'day' },
    { cardId: 'b', price: 10, quantity: null, note: '' },
  ])
  assert.equal(payload[0].rate_unit, 'day')
  assert.ok(!('rate_unit' in payload[1]))
})

test('the two keys exist in both languages, plain alif only', () => {
  for (const key of ['rentalUnitPick', 'rentalUnitRequired']) {
    const first = TRANSLATIONS.indexOf(`    ${key}: `)
    const second = TRANSLATIONS.indexOf(`    ${key}: `, EN_AT)
    assert.ok(first > 0 && first < EN_AT, `${key} in Arabic`)
    assert.ok(second > EN_AT, `${key} in English`)
    const line = TRANSLATIONS.slice(first, TRANSLATIONS.indexOf('\n', first))
    assert.doesNotMatch(line, /[أإآ]/)
  }
})
