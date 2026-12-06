// «كروت المعدات», a page of «العمليات والتشغيل» (owner 2026-12-06,
// «اعتمد الي في فيقما», the frame «كروت المعدات / القائمة»): the cards as
// WIDE CARDS under the chips «الكل / داخل الان / خرجت / بدون عقد تاجير» (URL
// key `chip`, applied and counted on the server), with their money READ ONLY
// (owner «الاول», 2026-12-06: shown from the applied view, nothing written,
// approved or linked here). The card is reusable: the rental contracts page
// of the next stage passes a selection box and a contract action through its
// slots.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const code = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    out,
    {
      exports,
      URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLib('operationsCards')
const HAMZA_ALIF = /[أإآ]/

const SCREEN = read('src', 'screens', 'sales', 'EquipmentCardsScreen.tsx')
const LIST = read('src', 'components', 'sales', 'OperationsCardsList.tsx')
const CARD = read('src', 'components', 'sales', 'UnitWideCard.tsx')
const OPS = read('src', 'screens', 'operations', 'OperationsScreen.tsx')
const APP = read('src', 'App.tsx')
const SALES_DATA = read('src', 'lib', 'salesData.ts')
const CONFIGS = read('src', 'lib', 'listConfigs.ts')

// --- The chips -----------------------------------------------------------------------

test('the chips: four in order, «الكل» by default, the URL key `chip`', () => {
  assert.deepEqual(plain(lib.CARDS_CHIPS), [
    'all',
    'inside',
    'exited',
    'no_contract',
  ])
  assert.equal(lib.DEFAULT_CARDS_CHIP, 'all')
  assert.equal(lib.CARDS_CHIP_KEY, 'chip')
  const get = (query) => (name) => new URLSearchParams(query).get(name)
  assert.equal(lib.readCardsChip(get('')), 'all')
  assert.equal(lib.readCardsChip(get('chip=inside')), 'inside')
  assert.equal(lib.readCardsChip(get('chip=exited')), 'exited')
  assert.equal(lib.readCardsChip(get('chip=no_contract')), 'no_contract')
  assert.equal(lib.readCardsChip(get('chip=nonsense')), 'all')
  assert.equal(lib.cardsChipParam('all'), null)
  assert.equal(lib.cardsChipParam('exited'), 'exited')
  assert.deepEqual(plain(lib.CARDS_CHIP_TONE), {
    all: 'neutral',
    inside: 'success',
    exited: 'neutral',
    no_contract: 'warning',
  })
})

test('a chip writes its own key, resets the page, keeps every other key', () => {
  assert.equal(
    lib.withCardsChip('tab=cards&q=A2&filters=x&sort=entry_at&page=3', 'inside'),
    'tab=cards&q=A2&filters=x&sort=entry_at&chip=inside',
  )
  assert.equal(lib.withCardsChip('chip=exited&page=2&size=50', 'all'), 'size=50')
  assert.equal(lib.withCardsChip('', 'all'), '')
  // The screen uses it with replaceState (no history entry), not the router.
  assert.match(SCREEN, /withCardsChip\(params\.toString\(\), next\)/)
  assert.match(SCREEN, /window\.history\.replaceState\(/)
  assert.doesNotMatch(SCREEN, /router\.(push|replace)/)
  // The cards are their own page since 2026-12-06: its wrapper never
  // touches the URL, so the chip and the list's keys stay as they are.
  assert.doesNotMatch(code(OPS), /history|URLSearchParams|CARDS_CHIP_KEY|'chip'/)
})

test('the chips are server-side conditions over sales_equipment_cards', () => {
  assert.deepEqual(plain(lib.cardsChipConditions('all')), [])
  assert.deepEqual(plain(lib.cardsChipConditions('inside')), [
    { column: 'entry_at', test: 'not_null' },
    { column: 'exit_at', test: 'null' },
  ])
  assert.deepEqual(plain(lib.cardsChipConditions('exited')), [
    { column: 'exit_at', test: 'not_null' },
  ])
  // «بدون عقد تاجير» = the list's own contract filter (has_client_po false).
  assert.deepEqual(plain(lib.cardsChipConditions('no_contract')), [
    { column: 'has_client_po', test: 'eq', value: false },
  ])
  assert.match(
    CONFIGS,
    /key: 'has_client_po',\s+label: 'opsCardsContract',[\s\S]*?value: 'false',\s+label: 'بدون عقد تاجير',\s+labelI18n: 'opsCardsNoContract',/,
  )
  const calls = []
  const recorder = {
    is: (...args) => (calls.push(['is', ...args]), recorder),
    not: (...args) => (calls.push(['not', ...args]), recorder),
    eq: (...args) => (calls.push(['eq', ...args]), recorder),
  }
  lib.applyCardsChip(recorder, 'inside')
  lib.applyCardsChip(recorder, 'no_contract')
  assert.deepEqual(plain(calls), [
    ['not', 'entry_at', 'is', null],
    ['is', 'exit_at', null],
    ['eq', 'has_client_po', false],
  ])
})

test('the rows and every count share one query: search, filters, then the chip', () => {
  assert.match(SCREEN, /\.from\('sales_equipment_cards'\)/)
  assert.match(SCREEN, /\.select\(columns, \{ count: 'exact', head \}\)/)
  assert.match(SCREEN, /buildSearchFilter\(\s+equipmentCardsListConfig\.searchFields,/)
  assert.match(SCREEN, /applyListFilters\(query, list\.filters, FILTER_KEYS\)/)
  assert.match(SCREEN, /return applyCardsChip\(query, forChip\)/)
  // The rows: the narrow select, the chosen chip, paged.
  assert.match(SCREEN, /OPERATIONS_CARDS_SELECT,\s+false,\s+chip,/)
  assert.match(SCREEN, /\.range\(\(list\.page - 1\) \* list\.pageSize/)
  // The counts: one head-only read per chip (no row is read); a failed
  // count is null — no number shown — never 0.
  assert.match(SCREEN, /CARDS_CHIPS\.map\(async \(value\) => \{/)
  assert.match(SCREEN, /cardsQuery\(\s+'card_id',\s+true,\s+value,\s+\)/)
  assert.match(SCREEN, /return \[value, error \? null : count\] as const/)
  assert.match(SCREEN, /setCounts\(NO_COUNTS\)/)
  assert.match(LIST, /\{count !== null && \(/)
  // The shared chips variant of Tabs.
  assert.match(LIST, /<TabsList variant="chips"/)
  assert.match(SCREEN, /useDataListState\(equipmentCardsListConfig\)/)
  assert.match(SCREEN, /<DataListToolbar/)
  assert.match(SCREEN, /<DataListPagination/)
  assert.match(SCREEN, /<ErrorState\s+description=\{t\('equipmentCardsLoadError'\)\}/)
  assert.match(SCREEN, /<EmptyState/)
})

// --- The money, read only ----------------------------------------------------------

test('the money is read only: shown, never written, approved or linked', () => {
  // No control that writes, approves or links on this page.
  const WRITES =
    /<Input|<Checkbox|<Button|onApprove|approve_card|update\(|insert\(|upsert\(|rpc\(|ربط بعقد|CardPricingDialogs/
  for (const [name, source] of [
    ['EquipmentCardsScreen', SCREEN],
    ['OperationsCardsList', LIST],
    ['UnitWideCard', CARD],
  ])
    assert.doesNotMatch(code(source), WRITES, name)
  // The card component itself prints no money: the page's end slot does.
  assert.doesNotMatch(code(CARD), /price|margin|RiyalSign|SalePrice/)
  // The select reads the 0223 EFFECTIVE money columns (package E), none of
  // the legacy card_client_price* / card_margin*.
  const select = SALES_DATA.slice(
    SALES_DATA.indexOf('export const OPERATIONS_CARDS_SELECT'),
  )
  const line = select.slice(0, select.indexOf('\n\n'))
  for (const column of [
    'supplier_price',
    'supplier_rate_unit',
    'effective_client_price',
    'effective_client_price_unit',
    'card_rate_unit',
    'effective_margin',
    'effective_margin_pct',
    'pricing_status',
    'exit_at',
  ])
    assert.match(line, new RegExp(`\\b${column}\\b`), column)
  assert.doesNotMatch(
    line,
    /card_client_price|card_margin|client_price_source|additional_shift|reference_type|standard_hours|quantity/,
  )
  assert.match(SALES_DATA, /export const EQUIPMENT_CARDS_SELECT = `[^`]*client_price/)
  // No sort of the list config sorts by a price (unchanged).
  const start = CONFIGS.indexOf('export const equipmentCardsListConfig')
  const config = CONFIGS.slice(start, CONFIGS.indexOf('export const', start + 1))
  assert.doesNotMatch(config, /price|margin/)
})

test('the money block: rent, supplier price, margin, then the status', () => {
  // The three amounts in the frame's order, each with its unit.
  const rent = LIST.indexOf("label={t('opsCardsRentValue')}")
  const supplier = LIST.indexOf("<MoneyCell label={t('cardPriceSupplier')}>")
  const margin = LIST.indexOf("<MoneyCell label={t('equipmentCardMargin')}>")
  assert.ok(rent > 0 && rent < supplier && supplier < margin)
  assert.match(LIST, /value=\{row\.effective_client_price\}\s+unit=\{row\.effective_client_price_unit \?\? row\.card_rate_unit\}/)
  assert.match(LIST, /value=\{row\.supplier_price\}\s+unit=\{row\.supplier_rate_unit\}/)
  assert.match(LIST, /t\(SALE_PER_UNIT_KEYS\[unit\]\)/)
  // A supplier line with no price yet reads «تحتاج سعر»; no line, a dash.
  assert.match(LIST, /row\.supplier_line_id \? \(\s+<Badge tone="warning" size="sm">\s+\{t\('cardMonthNeedsPrice'\)\}/)
  // The margin is the view's, its share beside it; a loss in red.
  assert.match(LIST, /formatMarginPct\(row\.effective_margin_pct\)/)
  assert.match(LIST, /Number\(margin\) < 0 && 'text-danger'/)
  // The grey box and the status beside it from 1360 px (432 + 190 px).
  assert.match(LIST, /const MONEY_BOX = 'lg:w-72 lg:shrink-0 xl:w-\[27rem\]'/)
  assert.match(LIST, /const STATUS_COLUMN = 'min-\[1360px\]:w-\[11\.875rem\] min-\[1360px\]:shrink-0'/)
  assert.match(LIST, /lg:rounded-lg lg:bg-surface lg:py-2\.5/)
  // The heading carries the same widths and names the three columns.
  assert.match(LIST, /<UnitWideCardsHead end=\{<CardMoneyHead \/>\} \/>/)
  // On a phone the status beside the code (the card's badge slot).
  assert.match(LIST, /badge=\{<PriceStateBadge state=\{operationsCardPriceState\(row\)\} \/>\}/)
  assert.match(CARD, /\{badge && <span className="shrink-0 lg:hidden">\{badge\}<\/span>\}/)
  assert.match(LIST, /<div className=\{cn\('hidden lg:flex', STATUS_COLUMN\)\}>/)
})

test('the pricing status of a card: the four states of the frame', () => {
  const row = (over) => ({
    pricing_status: 'draft',
    supplier_line_id: 'l',
    supplier_price: 100,
    card_client_price: 150,
    ...over,
  })
  // The page reads the EFFECTIVE client price (package E).
  assert.equal(
    lib.operationsCardPriceState({
      pricing_status: 'draft',
      supplier_line_id: 'l',
      supplier_price: 100,
      effective_client_price: null,
    }),
    'no_client_price',
  )
  assert.equal(lib.cardPriceState(row({ pricing_status: 'approved' })), 'approved')
  assert.equal(
    lib.cardPriceState(row({ pricing_status: 'approved', card_client_price: null })),
    'approved',
  )
  assert.equal(lib.cardPriceState(row({ supplier_price: null })), 'no_supplier_price')
  // No supplier line (owned, «بدون PO», or no purchasing access): no guess.
  assert.equal(
    lib.cardPriceState(row({ supplier_line_id: null, supplier_price: null })),
    'pending',
  )
  assert.equal(lib.cardPriceState(row({ card_client_price: null })), 'no_client_price')
  assert.equal(
    lib.cardPriceState(row({ supplier_price: null, card_client_price: null })),
    'no_supplier_price',
  )
  assert.equal(lib.cardPriceState(row({})), 'pending')
  assert.deepEqual(plain(lib.CARD_PRICE_TONE), {
    approved: 'success',
    no_supplier_price: 'warning',
    no_client_price: 'warning',
    pending: 'neutral',
  })
})

// --- The card -----------------------------------------------------------------------

test('the wide card: one real link, inner links keep their click, the slots', () => {
  // The identity is the one real link (right click › new tab).
  assert.match(CARD, /<AppLink\s+href=\{href\}\s+onNavigate=\{onOpen\}/)
  assert.match(LIST, /href=\{`\/sales\/cards\/\$\{row\.card_id\}`\}/)
  // A click on a link or a control inside the card is not the card's.
  assert.match(CARD, /if \(hitsControl\(event\.target\)\) return/)
  assert.match(CARD, /openInNewTab\(href\)/)
  // The slots stage 2 fills without rewriting the card.
  for (const slot of ['selection', 'selected', 'contractAction', 'end', 'badge'])
    assert.match(CARD, new RegExp(`\\b${slot}\\?:`), slot)
  // The three lines: place + visit + days, supplier + PO pill, contract.
  assert.match(CARD, /t\(visit === 'inside' \? 'siteUnitsInside' : 'siteUnitsExited'\)/)
  assert.match(CARD, /t\('opsCardsEntered'\)/)
  assert.match(CARD, /<PoPill\s+number=\{supplierPo\.number\}/)
  assert.match(CARD, /t\('opsCardsContract'\)/)
  assert.match(CARD, /t\('opsCardsNoContract'\)/)
  assert.match(CARD, /<PlateOrChassis plate=\{unit\.plate\} chassis=\{unit\.chassis\} \/>/)
  // Dates and numbers in their own direction inside the Arabic line.
  assert.match(CARD, /<bdi dir="ltr" className="tabular-nums">\s+\{formatDate\(entryAt\)\}/)
  // The rows share one height; the header row uses the card's widths.
  assert.match(CARD, /min-h-7/)
  assert.match(CARD, /const IDENTITY_COLUMN = /)
  // The owner names the frame prints: short («تكوين», «طرف ثالث F»), an
  // Al-Azani unit «مملوكة», a supplier's unit the supplier's name.
  assert.match(LIST, /takween: 'adminHomeOwnerTakween',/)
  assert.match(LIST, /third_party_f: 'adminHomeOwnerThirdPartyF',/)
  assert.match(LIST, /third_party_partnership_b: 'adminHomeOwnerThirdPartyB',/)
  assert.match(LIST, /alazani: 'equipmentCardOwned',/)
  assert.doesNotMatch(LIST, /ownershipBadge/)
  // The phone frame: the visit badge and days from lg only; the contract
  // line before the supplier line, the supplier as the label «المورد».
  assert.match(CARD, /className="hidden flex-wrap items-center gap-x-1\.5 gap-y-1 lg:inline-flex"/)
  assert.match(CARD, /className="order-2 flex min-h-7[^"]*lg:order-none"/)
  assert.match(CARD, /className="order-1 flex min-h-7[^"]*lg:order-none"/)
  assert.match(CARD, /t\('supplierPoSupplier'\)/)
})

test('the pills are links only to the pages the shell opens', () => {
  assert.match(LIST, /onOpenSupplierPo && supplierPoId\s+\? `\/purchasing\/\$\{supplierPoId\}`/)
  assert.match(LIST, /onOpenContract && contractId\s+\? `\/sales\/\$\{contractId\}`/)
  assert.match(
    APP,
    /onOpenSupplierPo=\{\s+shell\.pages\.has\('purchasing\/:id'\)\s+\? \(id\) => router\.push\(`\/purchasing\/\$\{id\}`\)\s+: undefined\s+\}/,
  )
  assert.match(
    APP,
    /onOpenContract=\{\s+shell\.pages\.has\('sales\/:id'\)\s+\? \(id\) => router\.push\(`\/sales\/\$\{id\}`\)\s+: undefined\s+\}/,
  )
})

test('the visit and the contract states of a card', () => {
  assert.equal(lib.cardVisitState({ entry_at: null, exit_at: null }), null)
  assert.equal(lib.cardVisitState({ entry_at: 'x', exit_at: null }), 'inside')
  assert.equal(lib.cardVisitState({ entry_at: 'x', exit_at: 'y' }), 'exited')
  assert.equal(
    lib.cardContractState({ client_po_number: null, has_client_po: false }),
    'none',
  )
  assert.equal(
    lib.cardContractState({ client_po_number: 'C-1', has_client_po: true }),
    'open',
  )
  assert.equal(
    lib.cardContractState({ client_po_number: 'C-1', has_client_po: false }),
    'closed',
  )
})

// --- Tokens and words ----------------------------------------------------------------

test('tokens only, logical utilities, plain alif', () => {
  for (const [name, source] of [
    ['EquipmentCardsScreen', SCREEN],
    ['OperationsCardsList', LIST],
    ['UnitWideCard', CARD],
  ]) {
    assert.doesNotMatch(
      source,
      /\b(?:bg|text|border)-(?:gray|zinc|slate|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{6}\b/,
      name,
    )
    assert.doesNotMatch(source, /\b(?:ml|mr|pl|pr|left|right)-\d|text-(?:left|right)\b/, name)
    assert.doesNotMatch(code(source), HAMZA_ALIF, name)
  }
})

test('the translation block: both languages, the same keys, plain Arabic', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  const blocks = [
    ...translations.matchAll(
      /\/\/ operations-cards \(2026-12-06\)\n([\s\S]*?)\n {4}\/\/ /g,
    ),
  ].map((m) => m[1])
  assert.equal(blocks.length, 2)
  const keysOf = (block) => [...block.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keysOf(blocks[0]), keysOf(blocks[1]))
  for (const key of [
    'opsCardsContract',
    'opsCardsNoContract',
    'opsCardsHasContract',
    'opsCardsEntered',
    'opsCardsHeadDetails',
    'opsCardsChipsLabel',
    'opsCardsRentValue',
    'opsCardsRentShort',
    'opsCardsPriceApproved',
    'opsCardsPricePending',
    'opsCardsNoSupplierPrice',
    'opsCardsNoClientPrice',
  ])
    assert.ok(keysOf(blocks[0]).includes(key), key)
  assert.doesNotMatch(blocks[0], HAMZA_ALIF)
  assert.doesNotMatch(blocks[0], /تم |بنجاح|يرجى/)
  assert.match(blocks[0], /opsCardsContract: 'عقد التاجير'/)
  assert.match(blocks[0], /opsCardsNoContract: 'بدون عقد تاجير'/)
  assert.match(blocks[1], /opsCardsContract: 'Rental contract'/)
  assert.match(blocks[0], /opsCardsRentValue: 'قيمة الايجار'/)
  assert.match(blocks[0], /opsCardsPricePending: 'بانتظار اعتماد الاسعار'/)
})
