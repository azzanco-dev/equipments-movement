// «عقود التاجير» package C (stage 2 of the rental cycle, lead's plan
// 2026-12-06): the link dialog «ربط … بعقد تاجير»
// (src/components/sales/LinkCardsToContractDialog.tsx, Figma frame
// 368:59715). Static checks: the frozen props, the two write wrappers and
// nothing else for writing, the two Zod schemas, no unit select, the reset on
// open, the token mapping, and the dialog's translation block.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const DIALOG = read(
  'src',
  'components',
  'sales',
  'LinkCardsToContractDialog.tsx',
)
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')
const HAMZA_ALIF = /[أإآ]/

/** The lines of the dialog's marker block in one language half. */
function linkBlock(half) {
  const open = '    // rental-contracts-link (2026-12-06)\n'
  const close = '    // end rental-contracts-link\n'
  const start = half.indexOf(open)
  const end = half.indexOf(close, start)
  assert.ok(start >= 0 && end > start, 'the link marker block exists')
  assert.equal(half.indexOf(open, start + 1), -1, 'one block per language')
  return half.slice(start + open.length, end)
}

const keysOf = (block) =>
  [...block.matchAll(/^ {4}([A-Za-z0-9_]+):/gm)].map((match) => match[1])

const AR_BLOCK = linkBlock(TRANSLATIONS.slice(0, EN_AT))
const EN_BLOCK = linkBlock(TRANSLATIONS.slice(EN_AT))

test('the dialog takes exactly the frozen props of src/lib/rentalContracts.ts', () => {
  assert.match(
    DIALOG,
    /export function LinkCardsToContractDialog\(\{\s*open,\s*onOpenChange,\s*cards,\s*onLinked,\s*\}: LinkCardsDialogProps\)/,
  )
  assert.match(DIALOG, /type LinkCardsDialogProps,/)
})

test('it writes only through createRentalContract and linkCardsToContract', () => {
  assert.match(DIALOG, /await createRentalContract\(\{/)
  assert.match(DIALOG, /await linkCardsToContract\(\{/)
  assert.doesNotMatch(DIALOG, /supabase|\.rpc\(|\.from\(/)
  const salesDataImport = /import \{([^}]+)\} from '@\/lib\/salesData'/.exec(
    DIALOG,
  )
  assert.ok(salesDataImport)
  assert.deepEqual(
    salesDataImport[1]
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
      .sort(),
    [
      'createRentalContract',
      'linkCardsToContract',
      'openRentalContractsOptionLoader',
      // A type only: the chosen contract's read-only extra-shift percentage.
      'type RentalContractOption',
    ],
  )
  // The new contract carries the cards in the same call.
  assert.match(DIALOG, /values: form,\s*cards: linkItems,/)
  assert.match(
    DIALOG,
    /contractId: contract\?\.value \?\? '',\s*items: linkItems,/,
  )
})

test('it validates with the two schemas and focuses the first invalid field', () => {
  assert.match(
    DIALOG,
    /validateWithSchema<RentalContractFormValues>\(\s*rentalContractFormSchema,/,
  )
  assert.match(
    DIALOG,
    /validateWithSchema<RentalLinkItemFormValues>\(\s*rentalLinkItemSchema,/,
  )
  assert.match(DIALOG, /focusFirstError/)
  assert.match(DIALOG, /RENTAL_CONTRACT_FIELD_ORDER/)
})

// 2026-12-27: an Al-Azani card alone gets `ContractRateUnitSelect` (see
// tests/alazaniUnitChoice.test.cjs); a supplier card keeps the unit text.
test('the rent value is an input in the card unit, a supplier card never gets a unit select', () => {
  assert.doesNotMatch(DIALOG, /<Select\b/)
  assert.doesNotMatch(
    DIALOG,
    /SALE_RATE_UNITS|SALE_RATE_UNIT_LABEL_KEYS|rate_unit/,
  )
  assert.match(DIALOG, /SALE_PER_UNIT_KEYS\[card\.rateUnit\]/)
  assert.match(DIALOG, /card\.price === null \? '' : String\(card\.price\)/)
  assert.match(DIALOG, /card\.otherUnitPrice/)
  assert.match(DIALOG, /showNotes=\{false\}/)
})

test('the form is reset every time the dialog opens', () => {
  const effect =
    /useEffect\(\(\) => \{\s*if \(!open\) return([\s\S]*?)\}, \[open\]\)/.exec(
      DIALOG,
    )
  assert.ok(effect, 'an effect on open')
  for (const reset of [
    "setMode('new')",
    'setForm(EMPTY_RENTAL_CONTRACT_FORM)',
    'setErrors({})',
    'setContract(null)',
    'setItemErrors({})',
    'setMessage(null)',
  ])
    assert.ok(effect[1].includes(reset), reset)
})

test('a mixed selection is blocked and a second submit is refused', () => {
  assert.match(DIALOG, /linkSelectionBlocker\(cards\)/)
  assert.match(DIALOG, /disabled=\{blocked \|\| saving\}/)
  assert.match(DIALOG, /if \(blocked \|\| sendingRef\.current\) return/)
})

test('database errors go to their field before a form-level message', () => {
  assert.match(DIALOG, /cardNotAtProjectCode\(error\)/)
  assert.match(
    DIALOG,
    /t\('rentalErrorCardNotAtProject'\)\.replace\('\{code\}', code\)/,
  )
  assert.match(
    DIALOG,
    /mapDatabaseErrorToField\(\s*error,\s*RENTAL_CONTRACT_FIELD_RULES,?\s*\)/,
  )
  assert.match(
    DIALOG,
    /mapDatabaseErrorToField\(\s*error,\s*RENTAL_LINK_ITEM_FIELD_RULES,?\s*\)/,
  )
  assert.match(DIALOG, /setMessage\(t\(clientPoFormMessage\(error\)\)\)/)
  // The order: the unit code, the contract fields, the item fields, the rest.
  const at = (needle) => DIALOG.lastIndexOf(needle)
  assert.ok(
    at('cardNotAtProjectCode(error)') < at('RENTAL_CONTRACT_FIELD_RULES,'),
  )
  assert.ok(
    at('RENTAL_CONTRACT_FIELD_RULES,') < at('RENTAL_LINK_ITEM_FIELD_RULES,'),
  )
  assert.ok(
    at('RENTAL_LINK_ITEM_FIELD_RULES,') < at('clientPoFormMessage(error)'),
  )
})

test('success: the toast, onLinked with the frozen result, then close', () => {
  assert.match(
    DIALOG,
    /toast\(\{ title: rentalLinkedMessage\(linked, lang\), tone: 'success' \}\)/,
  )
  assert.match(
    DIALOG,
    /onLinked\(\{ contractId, contractNumber, created: mode === 'new', linked \}\)/,
  )
  assert.ok(
    DIALOG.indexOf('onLinked({') <
      DIALOG.indexOf('onOpenChange(false)\n      return'),
  )
  assert.match(DIALOG, /title=\{rentalLinkButtonLabel\(count, lang\)\}/)
})

test('the dialog keys sit in both languages inside the link block', () => {
  const ar = keysOf(AR_BLOCK)
  const en = keysOf(EN_BLOCK)
  assert.ok(ar.length > 0)
  assert.deepEqual([...ar].sort(), [...en].sort())
  const used = [...DIALOG.matchAll(/t\('(rentalLink[A-Za-z]+)'\)/g)].map(
    (m) => m[1],
  )
  // 0235's `rentalLinkInfoAmount` sits with the other 0235 keys, outside
  // the link block (checked in tests/additionalShiftContractScreens.test.cjs).
  for (const key of used)
    if (key !== 'rentalLinkInfoAmount') assert.ok(ar.includes(key), key)
})

test('no alif with hamza or madda in the dialog Arabic', () => {
  assert.doesNotMatch(AR_BLOCK, HAMZA_ALIF)
  assert.doesNotMatch(DIALOG, HAMZA_ALIF)
})
