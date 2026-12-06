// «عقود التاجير» package D: the view «حسب العقود», the create / link dialogs,
// the contract page and its edit dialogs (static source checks).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const view = read('src', 'screens', 'sales', 'RentalContractsView.tsx')
const create = read('src', 'components', 'sales', 'CreateRentalContractDialog.tsx')
const addCards = read('src', 'components', 'sales', 'AddContractCardsDialog.tsx')
const page = read('src', 'screens', 'sales', 'ClientPoDetail.tsx')
const editPo = read('src', 'components', 'sales', 'EditClientPoDialog.tsx')
const editLine = read('src', 'components', 'sales', 'EditClientPoLineDialog.tsx')
const panel = read('src', 'components', 'sales', 'ClientPoLinesPanel.tsx')
const translations = read('src', 'i18n', 'translations.ts')

const BLOCK = /\/\/ rental-contracts-contracts \(2026-12-06\)\n([\s\S]*?)\/\/ end rental-contracts-contracts/g
const blocks = [...translations.matchAll(BLOCK)].map((m) => m[1])

test('the contracts view runs on the shared list system with real row links', () => {
  assert.match(view, /export function RentalContractsView/)
  assert.match(view, /useDataListState\(rentalContractsListConfig\)/)
  assert.match(view, /rowHref=\{\(row\) => rentalContractHref\(row\.id\)\}/)
  assert.match(view, /DataListPagination/)
  assert.match(view, /<ErrorState/)
  assert.doesNotMatch(view, /expiry_date|clientPoExpiryDate|standard_hours/)
  assert.doesNotMatch(view, /PageHeader/)
  assert.match(view, /can\('sales\.manage'\)/)
})

test('the create dialog sends no units and the type shows only in the form', () => {
  assert.match(create, /createRentalContract\(\{/)
  assert.doesNotMatch(create, /cards:|p_cards|p_equipment/)
  assert.match(create, /RentalContractFields/)
  assert.match(create, /useToast/)
  assert.doesNotMatch(view + page, /rentalReferenceType\b|RENTAL_REFERENCE_TYPE/)
})

test('the link dialog uses the foundation wrappers and no unit select', () => {
  assert.match(addCards, /fetchLinkableCards\(/)
  assert.match(addCards, /linkCardsToContract\(/)
  assert.match(addCards, /rentalLinkItemSchema/)
  assert.match(addCards, /cardNotAtProjectCode/)
  assert.doesNotMatch(addCards, /<Select\b|SALE_RATE_UNITS/)
})

test('the contract page reads fetchRentalContract and shows no expiry, hours or totals of hours', () => {
  assert.match(page, /fetchRentalContract\(/)
  assert.match(page, /RENTAL_CONTRACTS_LIST_HREF/)
  assert.match(page, /AddContractCardsDialog/)
  assert.match(page, /removeContractLine\(/)
  assert.match(page, /useConfirm/)
  assert.doesNotMatch(
    page,
    /expiry_date|clientPoExpiryDate|clientPoStandardHours|standard_hours|contractHours|HoursFigure|AddClientPoEquipmentDialog/,
  )
  assert.match(page, /poUnitsNeedsPrice/)
})

test('the edit dialogs write only through the foundation wrappers', () => {
  assert.match(editPo, /updateRentalContract\(/)
  assert.doesNotMatch(editPo, /updateClientPo\b|DatePicker/)
  assert.match(editLine, /updateContractLine\(/)
  assert.doesNotMatch(
    editLine,
    /updateClientPoEquipment|standard_hours|<Select\b|SALE_RATE_UNITS|ClientPoLineFields/,
  )
  assert.doesNotMatch(panel, /standard_hours|contractHours/)
})

test('translation keys sit in both languages inside the block, in plain Arabic', () => {
  assert.equal(blocks.length, 2)
  const keys = (b) => [...b.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1])
  assert.ok(keys(blocks[0]).length >= 15)
  assert.deepEqual(keys(blocks[0]), keys(blocks[1]))
  assert.doesNotMatch(blocks[0], /[أإآ]/)
  assert.doesNotMatch(blocks[0], /بنجاح|يرجى|حدث خطأ|لم يتم|اضغط|انقر/)
  for (const file of [view, create, addCards, page, editPo, editLine])
    assert.doesNotMatch(file, /[أإآ]/)
})
