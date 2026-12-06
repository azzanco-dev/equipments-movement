// «كروت المعدات», a page of «العمليات والتشغيل» (owner 2026-12-06,
// «اعتمد الي في فيقما», the frame «كروت المعدات / القائمة»): the cards as
// WIDE CARDS with NO money, under the chips «الكل / داخل الان / خرجت / بدون
// عقد تاجير» (URL key `chip`, applied and counted on the server). The card is
// reusable: the rental contracts page of the next stage passes a selection
// box, a money block and a contract action through its slots.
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

// --- No money -----------------------------------------------------------------------

test('no money on the tab: no price, margin, approval or contract-link', () => {
  const MONEY =
    /price|margin|pricing|RiyalSign|Price\b|approve|Approve|CardPricing|<Input|<Checkbox|ربط بعقد|قيمة الايجار|الهامش|اعتماد/
  for (const [name, source] of [
    ['EquipmentCardsScreen', SCREEN],
    ['OperationsCardsList', LIST],
    ['UnitWideCard', CARD],
  ])
    assert.doesNotMatch(code(source), MONEY, name)
  // The narrow select reads no price column; the card page's select stays.
  const select = SALES_DATA.slice(
    SALES_DATA.indexOf('export const OPERATIONS_CARDS_SELECT'),
  )
  const line = select.slice(0, select.indexOf('\n\n'))
  assert.doesNotMatch(line, /price|margin|pricing|standard_hours|quantity/)
  assert.match(line, /supplier_rate_unit/)
  assert.match(line, /exit_at/)
  assert.match(SALES_DATA, /export const EQUIPMENT_CARDS_SELECT = `[^`]*client_price/)
  // No sort of the list config sorts by a price.
  const start = CONFIGS.indexOf('export const equipmentCardsListConfig')
  const config = CONFIGS.slice(start, CONFIGS.indexOf('export const', start + 1))
  assert.doesNotMatch(config, /price|margin/)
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
  for (const slot of ['selection', 'selected', 'contractAction', 'end'])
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
  assert.match(LIST, /const END_COLUMN = 'lg:w-28'/)
  // The end fact of this tab: the supplier line's price unit only.
  assert.match(LIST, /isSaleRateUnit\(row\.supplier_rate_unit\)/)
  assert.match(LIST, /t\('supplierPoRateUnit'\)/)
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
  ])
    assert.ok(keysOf(blocks[0]).includes(key), key)
  assert.doesNotMatch(blocks[0], HAMZA_ALIF)
  assert.doesNotMatch(blocks[0], /تم |بنجاح|يرجى/)
  assert.match(blocks[0], /opsCardsContract: 'عقد التاجير'/)
  assert.match(blocks[0], /opsCardsNoContract: 'بدون عقد تاجير'/)
  assert.match(blocks[1], /opsCardsContract: 'Rental contract'/)
})
