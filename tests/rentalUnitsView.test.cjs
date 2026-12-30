// «عقود التاجير» › «حسب المعدات» (stage 2 of the rental cycle, package B,
// 2026-12-06; Figma frame 368:58419): the container `RentalUnitsView` reads
// and writes ONLY through the foundation (`fetchRentalUnitsPage`,
// `fetchRentalUnitsChipSummary` (0257), `saveUnitPrices`, the existing approve /
// return dialogs), always sends the card's unit (no unit select), gates each
// action on its permission key, never prints an approver, links for real and
// shows a failed load as an `ErrorState`. The presentational
// `RentalUnitsList` renders the wide cards through `UnitWideCard`.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const code = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

const VIEW = read('src', 'screens', 'sales', 'RentalUnitsView.tsx')
const LIST = read('src', 'components', 'sales', 'RentalUnitsList.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')
const HAMZA_ALIF = /[أإآ]/

test('the view reads and writes through the foundation only', () => {
  const view = code(VIEW)
  assert.match(view, /fetchRentalUnitsPage\(/)
  // 0257: the chips' numbers in ONE read.
  assert.match(view, /fetchRentalUnitsChipSummary\(/)
  assert.match(view, /saveUnitPrices\(/)
  assert.match(view, /useDataListState\(rentalUnitsListConfig, RENTAL_UNITS_URL_PREFIX\)/)
  assert.match(view, /readRentalUnitsChip\(/)
  assert.match(view, /readRentalUnitsNoContract\(/)
  assert.match(view, /withRentalUnitsChip\(/)
  assert.match(view, /withRentalUnitsNoContract\(/)
  assert.match(view, /ApproveCardPricingDialog/)
  assert.match(view, /ReturnCardPricingDialog/)
  assert.match(view, /from '@\/components\/sales\/LinkCardsToContractDialog'/)
  // No query of its own and no RPC of its own.
  assert.doesNotMatch(view, /supabase\s*\.\s*(from|rpc)\(/)
  assert.doesNotMatch(view, /setEquipmentCardClientPrices/)
  // Aborted on change; refetch after every write.
  assert.match(view, /new AbortController\(\)/)
  assert.ok((view.match(/reload\(\)/g) ?? []).length >= 4)
  // The list has no data access at all.
  assert.doesNotMatch(
    code(LIST),
    /@\/lib\/supabase|fetchRentalUnits|saveUnitPrices|import \{[^}]*\} from '@\/lib\/salesData'/,
  )
})

test('the card unit is always sent; no unit select anywhere', () => {
  assert.match(code(VIEW), /cardRateUnit: draft\.row\.card_rate_unit/)
  for (const source of [VIEW, LIST]) {
    assert.doesNotMatch(source, /SALE_RATE_UNITS\b/)
    assert.doesNotMatch(source, /<Select\b/)
    assert.doesNotMatch(source, /cardPriceClientUnit/)
  }
  // The legacy price in another unit: the foundation decides it.
  assert.match(LIST, /isLegacyUnitMismatch\(/)
  assert.match(LIST, /rentValueMode\(/)
  assert.match(LIST, /rentalUnitApprovalBlocker\(/)
})

test('each action is gated on its permission key', () => {
  const view = code(VIEW)
  assert.match(view, /can\('sales\.view'\)/)
  assert.match(view, /can\('sales\.manage'\)/)
  assert.match(view, /can\('sales\.approve'\)/)
  assert.match(view, /status === 'ready' && !can\('purchasing\.view'\)/)
  assert.match(view, /if \(!canView\) return null/)
  assert.match(view, /canApprove && \(/)
  assert.match(view, /canManage && linking/)
  const list = code(LIST)
  assert.match(list, /canManage && selectedCount > 0/)
  // Owner 2026-12-29: the save bar for whoever may type either price.
  assert.match(list, /\(canManage \|\| canEditSupplier\) && !emptyOrError/)
  assert.match(view, /canEditSupplier = can\('purchasing\.manage'\)/)
  assert.match(view, /canReturnPo = can\('purchasing\.approve'\)/)
  assert.match(list, /supplierMode === 'editable' && canEditSupplier/)
  assert.match(list, /mode === 'editable' && canManage/)
  assert.match(list, /canManage && isLinkableUnit\(row\)/)
  assert.match(list, /canApprove \? \(/)
})

test('no approver name or date; real links; an ErrorState for a failed load', () => {
  for (const source of [VIEW, LIST]) {
    assert.doesNotMatch(source, /pricing_approved_by|pricing_approved_at|approvedBy/)
    assert.doesNotMatch(source, /reference_type/)
  }
  assert.match(LIST, /<UnitWideCard\b/)
  assert.match(LIST, /rentalContractHref\(row\.client_po_id\)/)
  assert.match(LIST, /`\/purchasing\/\$\{row\.supplier_po_id\}`/)
  assert.match(LIST, /`\/sales\/cards\/\$\{row\.card_id\}`/)
  assert.match(code(VIEW), /<ErrorState description=\{t\('rentalUnitsLoadError'\)\} onRetry=\{reload\} \/>/)
  // The selection follows the foundation's rules.
  assert.match(VIEW, /toggleRentalSelection\(/)
  assert.match(VIEW, /linkSelectionBlocker\(/)
  assert.match(VIEW, /linkableCardOf\(/)
})

test('the units block exists in both languages with the same keys, plain alif', () => {
  const ar = TRANSLATIONS.slice(0, EN_AT)
  const en = TRANSLATIONS.slice(EN_AT)
  const blockOf = (half) =>
    half
      .split('    // rental-contracts-units (2026-12-06)\n')[1]
      .split('    // end rental-contracts-units')[0]
  const keysOf = (block) =>
    [...block.matchAll(/^ {4}(\w+):/gm)].map((match) => match[1])
  const arKeys = keysOf(blockOf(ar))
  assert.deepEqual(arKeys, keysOf(blockOf(en)))
  assert.ok(arKeys.length >= 15)
  assert.doesNotMatch(blockOf(ar), HAMZA_ALIF)
  assert.doesNotMatch(blockOf(en), /[؀-ۿ]/)
  for (const banned of ['بنجاح', 'يرجى', 'حدث خطا', 'لم يتم', 'اضغط', 'انقر'])
    assert.ok(!blockOf(ar).includes(banned), banned)
  // Every key the two files use from the block exists.
  const used = new Set(
    [...(VIEW + LIST).matchAll(/'(rentalUnits[A-Z]\w*)'/g)].map((m) => m[1]),
  )
  for (const key of used) assert.ok(arKeys.includes(key), key)
  assert.match(blockOf(ar), /rentalUnitsApprove: 'اعتماد',/)
  assert.match(blockOf(ar), /rentalUnitsLinkOne: 'ربط بعقد تاجير',/)
  // The Arabic of the two files themselves.
  assert.doesNotMatch(VIEW + LIST, HAMZA_ALIF)
})
