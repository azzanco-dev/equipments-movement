// «عقود التاجير» package E (2026-12-06): the two READ pages («المعدات في
// المشاريع» and the equipment card) show the client price of the rental
// contract (0223 effective columns), never the legacy card columns.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const DATA = read('src', 'lib', 'salesData.ts')
const OPS = read('src', 'lib', 'operationsCards.ts')
const LIST = read('src', 'components', 'sales', 'OperationsCardsList.tsx')
const CARD = read('src', 'screens', 'sales', 'EquipmentCardDetail.tsx')

const EFFECTIVE = [
  'card_rate_unit',
  'effective_client_price',
  'effective_client_price_unit',
  'effective_margin',
  'effective_margin_pct',
]
const LEGACY = /card_client_price|card_margin/

const selectOf = (name) => {
  const m = DATA.match(new RegExp(`export const ${name} =\\s*[\`']([^\`']*)[\`']`))
  assert.ok(m, name)
  return m[1]
}

test('both selects carry the effective columns and none of the legacy ones', () => {
  const columns = DATA.match(/export const CARD_PRICING_COLUMNS =\s+'([^']*)'/)[1]
  const cards = selectOf('EQUIPMENT_CARDS_SELECT').replace(
    '${CARD_PRICING_COLUMNS}',
    columns,
  )
  const ops = selectOf('OPERATIONS_CARDS_SELECT')
  for (const [name, select] of [
    ['cards', cards],
    ['operations', ops],
  ]) {
    for (const column of EFFECTIVE)
      assert.match(select, new RegExp(`(^|,)${column}(,|$)`), `${name} ${column}`)
    assert.doesNotMatch(select, LEGACY, name)
  }
  assert.match(columns, /client_price_source/)
})

test('the list reads the effective price, unit, margin and state', () => {
  assert.match(OPS, /card_client_price: row\.effective_client_price/)
  assert.match(LIST, /operationsCardPriceState\(row\)/)
  assert.match(LIST, /row\.effective_client_price/)
  assert.match(LIST, /row\.effective_client_price_unit \?\? row\.card_rate_unit/)
  assert.match(LIST, /row\.effective_margin_pct/)
  assert.doesNotMatch(LIST, LEGACY)
})

test('the card page shows and passes the effective price and unit', () => {
  assert.doesNotMatch(CARD, LEGACY)
  assert.match(
    CARD,
    /const clientPriceUnit =\s+card\.effective_client_price_unit \?\? card\.card_rate_unit/,
  )
  assert.match(CARD, /client_price: card\.effective_client_price,\s+client_price_unit: clientPriceUnit,/)
  assert.match(CARD, /const pricingMargin = card\.effective_margin/)
  assert.match(CARD, /card\.effective_margin_pct/)
  assert.match(CARD, /rentalUnitApprovalBlocker\(card\)/)
})

test('the card page has no client price writer', () => {
  assert.doesNotMatch(CARD, /set_equipment_card_client_price|setEquipmentCardClientPrice/)
})
