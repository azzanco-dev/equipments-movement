// «عقود التاجير» package A (stage 2 of the rental cycle, lead's plan
// 2026-12-06): the pure rules of src/lib/rentalContracts.ts (views and URL
// keys, chips and their server conditions, the price state and the approval
// blocker on the effective price of 0223, selection, count words, payloads),
// the wrappers of src/lib/salesData.ts against the named parameters of
// migration 0223, the token messages of src/lib/sales.ts, the Zod schemas
// and the translation marker blocks.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

/** Loads a src/lib module with its `@/lib/...` imports and the real Zod. */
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

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

const lib = loadLibModule('rentalContracts')
const sales = loadLibModule('sales')
const v = loadLibModule('formValidation')
const configs = loadLibModule('listConfigs')

const HAMZA_ALIF = /[أإآ]/
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261205110000_0223_client_po_card_link.sql',
)
const SALES_DATA = read('src', 'lib', 'salesData.ts')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')

/** The parameter names of a 0223 function. */
function paramsOf(name) {
  const start = MIGRATION.search(
    new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`),
  )
  assert.ok(start >= 0, name)
  const head = MIGRATION.slice(start, MIGRATION.indexOf('RETURNS', start))
  return [...head.matchAll(/\b(p_[a-z_]+)\s/g)].map((m) => m[1])
}

/** The tokens a 0223 function raises itself. */
function raisedBy(name) {
  const start = MIGRATION.search(
    new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`),
  )
  const body = MIGRATION.slice(start, MIGRATION.indexOf('\n$$;', start))
  return [...body.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1])
}

const get = (query) => (name) => new URLSearchParams(query).get(name)

// --- Views and URL keys ---------------------------------------------------------------

test('the view of a URL: units by default, contracts by key, path or synonym', () => {
  const view = (pathname, query) =>
    lib.resolveRentalContractsView(pathname, get(query))
  assert.equal(view('/sales/contracts', ''), 'units')
  assert.equal(view('/sales', ''), 'units')
  assert.equal(view('/sales/prices', ''), 'units')
  assert.equal(view('/sales/contracts', 'view=contracts'), 'contracts')
  assert.equal(view('/sales/contracts', 'view=orders'), 'contracts')
  // An unprefixed list key with no view opens the contracts view.
  for (const key of ['q', 'filters', 'sort', 'dir', 'page', 'size'])
    assert.equal(view('/sales/contracts', `${key}=x`), 'contracts', key)
  // The prefixed keys, the chip and the toggle stay on «حسب المعدات».
  assert.equal(
    view('/sales/contracts', 'uq=A1&upage=2&uchip=pending&unocontract=1'),
    'units',
  )
  // The old orders path with no view opens the contracts view.
  assert.equal(view('/sales/orders', ''), 'contracts')
  assert.equal(view('/sales/orders/', ''), 'contracts')
  assert.equal(view('/sales/orders', 'view=units'), 'units')
  assert.equal(view('/sales/contracts', 'view=units&q=x'), 'units')
  assert.deepEqual(plain(lib.RENTAL_UNITS_LIST_KEYS), [
    'uq',
    'ufilters',
    'usort',
    'udir',
    'upage',
    'usize',
  ])
  assert.equal(lib.RENTAL_UNITS_URL_PREFIX, 'u')
  assert.equal(lib.RENTAL_UNITS_CHIP_KEY, 'uchip')
  assert.equal(lib.RENTAL_UNITS_NO_CONTRACT_KEY, 'unocontract')
})

test('switching the view keeps both list states; units writes a key only when needed', () => {
  const sw = (pathname, search, next) =>
    lib.withRentalContractsView(pathname, search, next)
  assert.equal(sw('/sales/contracts', 'uq=A1', 'contracts'), 'uq=A1&view=contracts')
  assert.equal(sw('/sales/contracts', 'view=contracts&uq=A1', 'units'), 'uq=A1')
  // Unprefixed keys present: an explicit view=units keeps «حسب المعدات».
  assert.equal(
    sw('/sales/contracts', 'view=contracts&q=CPO', 'units'),
    'q=CPO&view=units',
  )
  assert.equal(sw('/sales/orders', 'view=contracts', 'units'), 'view=units')
  for (const [search, pathname] of [
    ['q=CPO&uq=A1', '/sales/contracts'],
    ['', '/sales/orders'],
  ]) {
    const next = sw(pathname, search, 'units')
    assert.equal(lib.resolveRentalContractsView(pathname, get(next)), 'units')
    const back = sw(pathname, next, 'contracts')
    assert.equal(lib.resolveRentalContractsView(pathname, get(back)), 'contracts')
  }
})

test('the paths of the page, the contract link and the list fallback', () => {
  for (const pathname of [
    '/operations/contracts',
    '/operations/contracts/',
    '/sales/orders',
    '/sales/prices',
    '/sales/contracts',
    '/sales/contracts/',
  ])
    assert.ok(lib.isRentalContractsPath(pathname), pathname)
  // 2026-12-07: /sales opens «عروض الاسعار».
  assert.ok(!lib.isRentalContractsPath('/sales'))
  assert.ok(!lib.isRentalContractsPath('/operations'))
  assert.ok(!lib.isRentalContractsPath('/sales/abc'))
  assert.ok(!lib.isRentalContractsPath('/sales/quotations'))
  assert.equal(lib.RENTAL_CONTRACTS_PATH, '/operations/contracts')
  assert.equal(
    lib.RENTAL_CONTRACTS_LIST_HREF,
    '/operations/contracts?view=contracts',
  )
  assert.equal(lib.rentalContractHref('c-1'), '/sales/c-1')
})

// --- Chips and the toggle ---------------------------------------------------------------

test('the chips: five in order, their words and the URL key', () => {
  assert.deepEqual(plain(lib.RENTAL_UNITS_CHIPS), [
    'all',
    'no_client_price',
    'no_supplier_price',
    'pending',
    'approved',
  ])
  assert.deepEqual(plain(lib.RENTAL_UNITS_CHIP_LABEL_KEYS), {
    all: 'all',
    no_client_price: 'opsCardsNoClientPrice',
    no_supplier_price: 'opsCardsNoSupplierPrice',
    pending: 'opsCardsPricePending',
    approved: 'opsCardsPriceApproved',
  })
  assert.match(TRANSLATIONS, /^ {4}all: 'الكل',$/m)
  assert.match(TRANSLATIONS, /opsCardsNoClientPrice: 'ناقص ايجار العميل'/)
  assert.match(TRANSLATIONS, /opsCardsNoSupplierPrice: 'ناقص سعر المورد'/)
  assert.match(TRANSLATIONS, /opsCardsPricePending: 'بانتظار اعتماد الاسعار'/)
  assert.match(TRANSLATIONS, /opsCardsPriceApproved: 'الاسعار معتمدة'/)
  assert.equal(lib.readRentalUnitsChip(get('')), 'all')
  assert.equal(lib.readRentalUnitsChip(get('uchip=pending')), 'pending')
  assert.equal(lib.readRentalUnitsChip(get('uchip=nonsense')), 'all')
  // The plain `chip` key belongs to /operations/cards, not to this page.
  assert.equal(lib.readRentalUnitsChip(get('chip=approved')), 'all')
  assert.equal(
    lib.withRentalUnitsChip('uq=A1&upage=3&page=2', 'approved'),
    'uq=A1&page=2&uchip=approved',
  )
  assert.equal(lib.withRentalUnitsChip('uchip=approved&upage=3', 'all'), '')
  assert.equal(lib.readRentalUnitsNoContract(get('unocontract=1')), true)
  assert.equal(lib.readRentalUnitsNoContract(get('unocontract=0')), false)
  assert.equal(lib.withRentalUnitsNoContract('upage=4', true), 'unocontract=1')
  assert.equal(lib.withRentalUnitsNoContract('unocontract=1&uq=x', false), 'uq=x')
})

test('the chips are server conditions, on a supplier line or an Al-Azani card; the toggle combines', () => {
  const alazani = {
    column: 'equipment_ownership_status',
    test: 'eq',
    value: 'alazani',
  }
  const base = {
    test: 'any',
    of: [{ column: 'supplier_line_id', test: 'not_null' }, alazani],
  }
  const draft = { column: 'pricing_status', test: 'eq', value: 'draft' }
  const supplierPriceOrAlazani = {
    test: 'any',
    of: [{ column: 'supplier_price', test: 'not_null' }, alazani],
  }
  const notAlazani = {
    test: 'any',
    of: [
      { column: 'equipment_ownership_status', test: 'null' },
      { column: 'equipment_ownership_status', test: 'neq', value: 'alazani' },
    ],
  }
  const c = (chip, noContract = false) =>
    plain(lib.rentalUnitsConditions(chip, noContract))
  assert.deepEqual(plain(lib.RENTAL_UNITS_BASE_CONDITIONS), [base])
  assert.deepEqual(c('all'), [base])
  assert.deepEqual(c('no_client_price'), [
    base,
    draft,
    supplierPriceOrAlazani,
    { column: 'effective_client_price', test: 'null' },
  ])
  assert.deepEqual(c('no_supplier_price'), [
    base,
    draft,
    { column: 'supplier_price', test: 'null' },
    notAlazani,
  ])
  assert.deepEqual(c('pending'), [
    base,
    draft,
    supplierPriceOrAlazani,
    { column: 'effective_client_price', test: 'not_null' },
  ])
  assert.deepEqual(c('approved'), [
    base,
    { column: 'pricing_status', test: 'eq', value: 'approved' },
  ])
  const toggle = { column: 'has_client_po', test: 'eq', value: false }
  for (const chip of lib.RENTAL_UNITS_CHIPS)
    assert.deepEqual(c(chip, true), [...c(chip), toggle], chip)
  // Applied to a recorder as PostgREST calls; an `any` is one `or=(…)`.
  const calls = []
  const recorder = {
    is: (...args) => (calls.push(['is', ...args]), recorder),
    not: (...args) => (calls.push(['not', ...args]), recorder),
    eq: (...args) => (calls.push(['eq', ...args]), recorder),
    neq: (...args) => (calls.push(['neq', ...args]), recorder),
    or: (...args) => (calls.push(['or', ...args]), recorder),
  }
  lib.applyRentalUnitsConditions(
    recorder,
    lib.rentalUnitsConditions('no_client_price', true),
  )
  lib.applyRentalUnitsConditions(
    recorder,
    lib.rentalUnitsConditions('no_supplier_price', false),
  )
  assert.deepEqual(plain(calls), [
    ['or', 'supplier_line_id.not.is.null,equipment_ownership_status.eq.alazani'],
    ['eq', 'pricing_status', 'draft'],
    ['or', 'supplier_price.not.is.null,equipment_ownership_status.eq.alazani'],
    ['is', 'effective_client_price', null],
    ['eq', 'has_client_po', false],
    ['or', 'supplier_line_id.not.is.null,equipment_ownership_status.eq.alazani'],
    ['eq', 'pricing_status', 'draft'],
    ['is', 'supplier_price', null],
    ['or', 'equipment_ownership_status.is.null,equipment_ownership_status.neq.alazani'],
  ])
  // The data side uses them for the rows and for one head-only count per chip.
  assert.match(
    SALES_DATA,
    /\.select\(columns, count \? \{ count: 'exact', head \} : \{ head \}\)/,
  )
  assert.match(
    SALES_DATA,
    /rentalUnitsConditions\(state\.chip, state\.noContract\)/,
  )
  assert.match(SALES_DATA, /rentalUnitsQuery\('card_id', true, \{ \.\.\.input, chip \}\)/)
  assert.match(SALES_DATA, /return \[chip, error \? null : \(count \?\? null\)\] as const/)
})

// --- The price state and the approval blocker --------------------------------------------------

const unit = (overrides = {}) => ({
  pricing_status: 'draft',
  card_rate_unit: 'month',
  effective_client_price: 1500,
  effective_client_price_unit: 'month',
  client_price_source: 'contract',
  client_line_id: 'l1',
  has_client_po: true,
  supplier_line_id: 's1',
  supplier_price: 1000,
  supplier_rate_unit: 'month',
  ...overrides,
})

test('the price state reads the EFFECTIVE client price', () => {
  assert.equal(lib.rentalUnitPriceState(unit()), 'pending')
  assert.equal(
    lib.rentalUnitPriceState(unit({ pricing_status: 'approved' })),
    'approved',
  )
  assert.equal(
    lib.rentalUnitPriceState(unit({ supplier_price: null })),
    'no_supplier_price',
  )
  assert.equal(
    lib.rentalUnitPriceState(unit({ effective_client_price: null })),
    'no_client_price',
  )
  // /operations/cards keeps its own rule on the card price.
  const ops = loadLibModule('operationsCards')
  assert.equal(
    ops.cardPriceState({
      pricing_status: 'draft',
      supplier_line_id: 's1',
      supplier_price: 1000,
      card_client_price: null,
    }),
    'no_client_price',
  )
})

test('the approval blocker: effective values, decisions 1 and 2, then the database checks', () => {
  const b = (overrides, options) =>
    lib.rentalUnitApprovalBlocker(unit(overrides), options)
  assert.equal(b({}), null)
  assert.equal(b({ pricing_status: 'approved' }), 'cardPricingErrorNotDraft')
  assert.equal(b({}, { unsaved: true }), 'cardPricingBlockedUnsaved')
  // Decision 1: only a closed contract line → read only, link a new one.
  assert.equal(b({ has_client_po: false }), 'rentalUnitClosedContractHint')
  assert.equal(lib.rentValueMode(unit({ has_client_po: false })), 'closed_contract')
  assert.equal(lib.rentValueMode(unit({ pricing_status: 'approved' })), 'approved')
  assert.equal(lib.rentValueMode(unit()), 'editable')
  // No client line at all: the legacy card price, editable.
  assert.equal(
    lib.rentValueMode(unit({ client_line_id: null, has_client_po: false })),
    'editable',
  )
  assert.equal(
    b({ effective_client_price: null }),
    'cardPricingBlockedNoClientPrice',
  )
  assert.equal(b({ supplier_line_id: null }), 'cardPricingBlockedNoSupplierLine')
  assert.equal(b({ supplier_price: null }), 'cardPricingBlockedNoSupplierPrice')
  // Decision 2: a legacy price in another unit must be typed again.
  const legacy = {
    client_line_id: null,
    has_client_po: false,
    client_price_source: 'card',
    effective_client_price_unit: 'day',
  }
  assert.ok(lib.isLegacyUnitMismatch(unit(legacy)))
  assert.equal(b(legacy), 'rentalUnitRetypePrice')
  // The card unit differs from the supplier's (purchasing changed it).
  assert.equal(
    b({ card_rate_unit: 'day', effective_client_price_unit: 'day' }),
    'cardPricingBlockedUnitMismatch',
  )
})

// --- Selection and words ---------------------------------------------------------------------

test('selection: a checkbox only without an open contract; one company and project', () => {
  assert.equal(lib.isLinkableUnit({ has_client_po: true }), false)
  assert.equal(lib.isLinkableUnit({ has_client_po: false }), true)
  const card = (cardId, companyId, projectId) => ({ cardId, companyId, projectId })
  assert.equal(lib.linkSelectionBlocker([]), null)
  assert.equal(lib.linkSelectionBlocker([card('a', 'c1', 'p1')]), null)
  assert.equal(
    lib.linkSelectionBlocker([card('a', 'c1', 'p1'), card('b', 'c1', 'p1')]),
    null,
  )
  assert.equal(
    lib.linkSelectionBlocker([card('a', 'c1', 'p1'), card('b', 'c2', 'p1')]),
    'rentalLinkMixedCompanies',
  )
  assert.equal(
    lib.linkSelectionBlocker([card('a', 'c1', 'p1'), card('b', 'c1', 'p2')]),
    'rentalLinkMixedProjects',
  )
  // The selection is keyed by card id, so it survives paging.
  let selection = new Map()
  selection = lib.toggleRentalSelection(selection, card('a', 'c1', 'p1'), true)
  selection = lib.toggleRentalSelection(selection, card('b', 'c1', 'p1'), true)
  selection = lib.toggleRentalSelection(selection, card('a', 'c1', 'p1'), true)
  assert.deepEqual([...selection.keys()], ['a', 'b'])
  selection = lib.toggleRentalSelection(selection, card('a', 'c1', 'p1'), false)
  assert.deepEqual([...selection.keys()], ['b'])
})

test('the count words of the link button and its success message', () => {
  assert.equal(lib.rentalLinkButtonLabel(1, 'ar'), 'ربط معدة واحدة بعقد تاجير')
  assert.equal(lib.rentalLinkButtonLabel(2, 'ar'), 'ربط معدتين بعقد تاجير')
  assert.equal(lib.rentalLinkButtonLabel(3, 'ar'), 'ربط 3 معدات بعقد تاجير')
  assert.equal(lib.rentalLinkButtonLabel(10, 'ar'), 'ربط 10 معدات بعقد تاجير')
  assert.equal(lib.rentalLinkButtonLabel(11, 'ar'), 'ربط 11 معدة بعقد تاجير')
  assert.equal(lib.rentalLinkButtonLabel(1, 'en'), 'Link 1 unit to a rental contract')
  assert.equal(lib.rentalLinkButtonLabel(4, 'en'), 'Link 4 units to a rental contract')
  assert.equal(lib.rentalLinkedMessage(2, 'ar'), 'رُبطت معدتان بعقد التاجير')
  assert.equal(lib.rentalLinkedMessage(1, 'ar'), 'رُبطت معدة واحدة بعقد التاجير')
  assert.equal(lib.rentalUnitsWords(2, 'ar', 'nominative'), 'معدتان')
  for (const count of [1, 2, 3, 11]) {
    assert.doesNotMatch(lib.rentalLinkButtonLabel(count, 'ar'), HAMZA_ALIF)
    assert.doesNotMatch(lib.rentalLinkedMessage(count, 'ar'), HAMZA_ALIF)
  }
})

test('the reference types and their words', () => {
  assert.deepEqual(plain(lib.RENTAL_REFERENCE_TYPES), ['contract', 'po', 'quotation'])
  // The 0222 CHECK lists the same three.
  const m0222 = read(
    'supabase',
    'migrations',
    '20261205100000_0222_additional_shift_pct_columns.sql',
  )
  assert.match(m0222, /'contract', 'po', 'quotation'/)
  assert.deepEqual(plain(lib.RENTAL_REFERENCE_TYPE_LABEL_KEYS), {
    contract: 'rentalRefTypeContract',
    po: 'rentalRefTypePo',
    quotation: 'rentalRefTypeQuotation',
  })
  assert.match(TRANSLATIONS, /rentalRefTypeContract: 'عقد',/)
  assert.match(TRANSLATIONS, /rentalRefTypePo: 'امر شراء',/)
  assert.match(TRANSLATIONS, /rentalRefTypeQuotation: 'عرض سعر',/)
  assert.ok(lib.isRentalReferenceType('po'))
  assert.ok(!lib.isRentalReferenceType(''))
  assert.ok(!lib.isRentalReferenceType(null))
})

// --- Payloads and wrappers vs the named parameters of 0223 ----------------------------------------

const FORM = {
  reference_type: 'po',
  reference_number: '  PO-77  ',
  start_date: '2026-12-01',
  additional_shift_pct: '25',
  notes: '  ',
}

test('create_client_po: no expiry, no standard hours, no p_equipment; p_cards only with cards', () => {
  const params = paramsOf('create_client_po')
  const without = plain(
    lib.rentalContractCreateParams({ companyId: 'c', projectId: 'p', values: FORM }),
  )
  assert.deepEqual(without, {
    p_company_id: 'c',
    p_project_id: 'p',
    p_po_number: 'PO-77',
    p_issue_date: '2026-12-01',
    p_expiry_date: null,
    p_notes: null,
    p_additional_shift_pct: 25,
    p_reference_type: 'po',
    // 0235: the way is always sent (checked against 0235 in
    // tests/additionalShiftContractScreens.test.cjs).
    p_additional_shift_mode: 'pct',
  })
  const withCards = plain(
    lib.rentalContractCreateParams({
      companyId: 'c',
      projectId: 'p',
      values: FORM,
      cards: [{ cardId: 'k1', price: 1200, quantity: null, note: ' x ' }],
    }),
  )
  assert.deepEqual(withCards.p_cards, [
    { card_id: 'k1', price: 1200, quantity: null, note: 'x' },
  ])
  for (const key of Object.keys(withCards))
    if (key !== 'p_additional_shift_mode')
      assert.ok(params.includes(key), key)
  assert.ok(!('p_standard_hours' in withCards))
  assert.ok(!('p_equipment' in withCards))
  assert.match(
    SALES_DATA,
    /supabase\.rpc\('create_client_po', rentalContractCreateParams\(input\)\)/,
  )
})

test('link_cards_to_client_po and the batch price save send the 0223 names', () => {
  assert.deepEqual(paramsOf('link_cards_to_client_po'), [
    'p_client_po_id',
    'p_items',
  ])
  assert.match(
    SALES_DATA,
    /supabase\.rpc\('link_cards_to_client_po', \{\s+p_client_po_id: input\.contractId,\s+p_items: rentalLinkItemsPayload\(input\.items\),/,
  )
  // The item keys the function reads.
  for (const key of ['card_id', 'price', 'quantity', 'note'])
    assert.match(MIGRATION, new RegExp(`v_item -> '${key}'`), key)
  assert.deepEqual(
    plain(
      lib.unitPricesPayload([
        { cardId: 'k1', price: null, cardRateUnit: 'day' },
        { cardId: 'k2', price: 90, cardRateUnit: 'month' },
      ]),
    ),
    [
      { card_id: 'k1', price: null, rate_unit: 'day' },
      { card_id: 'k2', price: 90, rate_unit: 'month' },
    ],
  )
  assert.match(
    SALES_DATA,
    /supabase\.rpc\('set_equipment_card_client_prices', \{\s+p_items: unitPricesPayload\(items\),/,
  )
  assert.match(
    SALES_DATA,
    /supabase\.rpc\('remove_client_po_equipment', \{ p_line_id: lineId \}\)/,
  )
  assert.deepEqual(paramsOf('remove_client_po_equipment'), ['p_line_id'])
})

test('update_client_po: the stored expiry goes back, the clear flag only when a stored pct is emptied', () => {
  const params = paramsOf('update_client_po')
  const stored = {
    id: 'po1',
    issue_date: '2026-11-01',
    expiry_date: '2027-01-31',
    additional_shift_pct: 20,
  }
  const kept = plain(
    lib.rentalContractUpdateParams(stored, {
      ...FORM,
      start_date: '2026-11-01',
      additional_shift_pct: '20',
    }),
  )
  assert.equal(kept.p_expiry_date, '2027-01-31')
  assert.equal(kept.p_issue_date, '2026-11-01')
  assert.equal(kept.p_additional_shift_pct, 20)
  assert.equal(kept.p_clear_additional_shift, false)
  assert.equal(kept.p_po_number, 'PO-77')
  assert.equal(kept.p_reference_type, 'po')
  for (const key of Object.keys(kept)) assert.ok(params.includes(key), key)
  // Emptied: the clear flag and no value (never both).
  const cleared = plain(
    lib.rentalContractUpdateParams(stored, { ...FORM, additional_shift_pct: '' }),
  )
  assert.equal(cleared.p_additional_shift_pct, null)
  assert.equal(cleared.p_clear_additional_shift, true)
  // Nothing stored and nothing typed: neither.
  const none = plain(
    lib.rentalContractUpdateParams(
      { ...stored, additional_shift_pct: null, expiry_date: null },
      { ...FORM, additional_shift_pct: '' },
    ),
  )
  assert.equal(none.p_clear_additional_shift, false)
  assert.equal(none.p_expiry_date, null)
  // A blank start falls back to the stored one.
  assert.equal(
    plain(lib.rentalContractUpdateParams(stored, { ...FORM, start_date: '' }))
      .p_issue_date,
    '2026-11-01',
  )
  assert.match(
    SALES_DATA,
    /'update_client_po',\s+rentalContractUpdateParams\(input\.stored, input\.values\)/,
  )
  // The edit form starts from the stored row.
  assert.deepEqual(
    plain(
      lib.rentalContractFormValuesOf({
        reference_type: null,
        po_number: 'CPO-0001',
        issue_date: '2026-11-01',
        additional_shift_pct: '12.50',
        notes: null,
      }),
    ),
    {
      reference_type: '',
      reference_number: 'CPO-0001',
      start_date: '2026-11-01',
      additional_shift_mode: 'pct',
      additional_shift_pct: '12.5',
      additional_shift_amount: '',
      notes: '',
    },
  )
})

test('update_client_po_equipment: always price, quantity and note; never the unit or hours', () => {
  const params = paramsOf('update_client_po_equipment')
  const sent = plain(
    lib.contractLineUpdateParams({
      lineId: 'l1',
      price: null,
      quantity: 3,
      note: '',
    }),
  )
  assert.deepEqual(sent, {
    p_line_id: 'l1',
    p_price: null,
    p_quantity: 3,
    p_note: null,
  })
  for (const key of Object.keys(sent)) assert.ok(params.includes(key), key)
  assert.match(
    SALES_DATA,
    /'update_client_po_equipment',\s+contractLineUpdateParams\(input\),/,
  )
})

test('the live selects are unchanged; the new ones read the 0223 columns', () => {
  // The contract page reads its own constant; CLIENT_PO_SELECT gained only
  // the internal number of 0227.
  assert.match(
    SALES_DATA,
    /export const CLIENT_PO_SELECT = `id,po_number,contract_number,company_id,project_id,issue_date,expiry_date,standard_hours,status,closed_at,closed_by,notes,created_by,created_at,updated_at,unpriced_count,company:companies\(\$\{NAMED\}\),project:projects\(\$\{NAMED\}\)`/,
  )
  assert.match(
    SALES_DATA,
    /export const RENTAL_CONTRACT_SELECT = `\$\{CLIENT_PO_SELECT\},reference_type,additional_shift_pct,additional_shift_mode,additional_shift_amount`/,
  )
  const select = /export const RENTAL_UNITS_SELECT =\s+'([^']+)'/
    .exec(SALES_DATA)[1]
    .split(',')
  for (const column of [
    'client_line_id',
    'client_po_id',
    'client_po_number',
    'client_po_status',
    'has_client_po',
    'entry_at',
    'exit_at',
    'card_rate_unit',
    'effective_client_price',
    'effective_client_price_unit',
    'client_price_source',
    'effective_margin',
    'effective_margin_pct',
  ])
    assert.ok(select.includes(column), column)
  for (const column of select)
    assert.doesNotMatch(
      column,
      /^card_client_price|^card_margin|^pricing_approved/,
      column,
    )
  // Every 0223 column the select names is in the re-created view.
  for (const column of [
    'card_rate_unit',
    'effective_client_price',
    'effective_client_price_unit',
    'client_price_source',
    'effective_margin',
    'effective_margin_pct',
  ])
    assert.match(MIGRATION, new RegExp(`AS ${column}\\b`), column)
})

// --- Tokens and messages -------------------------------------------------------------------------

test('every token of the stage maps to a field or a message; longest token first', () => {
  const raised = new Set(
    [
      'create_client_po',
      'update_client_po',
      'link_cards_to_client_po',
      'update_client_po_equipment',
      'remove_client_po_equipment',
    ].flatMap(raisedBy),
  )
  for (const token of raised)
    assert.ok(sales.RENTAL_CONTRACT_ERROR_TOKENS.includes(token), token)
  const fieldTokens = new Set(
    [
      ...sales.RENTAL_CONTRACT_FIELD_RULES,
      ...sales.RENTAL_CONTRACT_LINE_FIELD_RULES,
      ...sales.RENTAL_LINK_ITEM_FIELD_RULES,
    ].map((rule) => rule.match),
  )
  for (const token of sales.RENTAL_CONTRACT_ERROR_TOKENS)
    assert.ok(
      fieldTokens.has(token) || token in sales.CLIENT_PO_FORM_MESSAGES,
      token,
    )
  // The batch price save's new token.
  assert.ok(sales.CARD_PRICING_ERROR_TOKENS.includes('card_price_unit_from_supplier'))
  assert.equal(
    sales.cardPricingFormMessage({ message: 'card_price_unit_from_supplier' }),
    'rentalErrorUnitFromSupplier',
  )
  // Longest first: `invalid_notes` is never read as `invalid_note`.
  assert.equal(
    sales.clientPoFormMessage({ message: 'invalid_notes' }),
    'supplierPoNotesTooLong',
  )
  assert.equal(
    sales.clientPoFormMessage({ message: 'invalid_note' }),
    'supplierPoLineNoteTooLong',
  )
  assert.equal(
    sales.clientPoFormMessage({
      code: '55000',
      message: 'card_not_at_po_project',
      details: 'A055',
    }),
    'rentalErrorCardNotAtProject',
  )
  assert.equal(
    sales.cardNotAtProjectCode({ message: 'card_not_at_po_project', details: 'A055' }),
    'A055',
  )
  assert.equal(sales.cardNotAtProjectCode({ message: 'invalid_card' }), null)
  assert.equal(
    sales.clientPoFormMessage({ message: 'equipment_already_on_open_client_po' }),
    'clientPoErrorAlreadyOnOpenPo',
  )
  // The trap: a kept expiry before a new start lands on the start date.
  assert.deepEqual(
    plain(
      v.mapDatabaseErrorToField(
        { code: '22023', message: 'invalid_expiry_date' },
        sales.RENTAL_CONTRACT_FIELD_RULES,
      ),
    ),
    { start_date: 'rentalErrorStartAfterExpiry' },
  )
  assert.deepEqual(
    plain(
      v.mapDatabaseErrorToField(
        { code: '22023', message: 'invalid_notes' },
        sales.RENTAL_CONTRACT_FIELD_RULES,
      ),
    ),
    { notes: 'supplierPoNotesTooLong' },
  )
  assert.equal(sales.CLIENT_PO_EVENT_LABEL_KEYS.equipment_removed, 'supplierPoEventEquipmentRemoved')
  // Every key named here exists once per language.
  const keys = new Set([
    ...Object.values(sales.CLIENT_PO_FORM_MESSAGES),
    ...Object.values(sales.CARD_PRICING_FORM_MESSAGES),
    ...[
      ...sales.RENTAL_CONTRACT_FIELD_RULES,
      ...sales.RENTAL_CONTRACT_LINE_FIELD_RULES,
      ...sales.RENTAL_LINK_ITEM_FIELD_RULES,
    ].map((rule) => rule.key),
    'rentalUnitClosedContractHint',
    'rentalUnitRetypePrice',
    'rentalLinkMixedCompanies',
    'rentalLinkMixedProjects',
  ])
  for (const key of keys)
    assert.equal(
      (TRANSLATIONS.match(new RegExp(`^ {4}${key}:`, 'gm')) ?? []).length,
      2,
      key,
    )
})

// --- Schemas ---------------------------------------------------------------------------------------

test('the contract form: type and number optional (0227), start required, pct 0–100, notes ≤ 1000', () => {
  const check = (values) =>
    plain(v.validateWithSchema(v.rentalContractFormSchema, values))
  assert.deepEqual(check(FORM), {})
  assert.deepEqual(
    check({
      reference_type: '',
      reference_number: ' ',
      start_date: '',
      additional_shift_pct: '',
      notes: '',
    }),
    {
      start_date: 'rentalStartDateRequired',
    },
  )
  assert.deepEqual(check({ ...FORM, reference_type: 'invoice' }), {
    reference_type: 'rentalErrorReferenceType',
  })
  assert.deepEqual(check({ ...FORM, reference_number: 'x'.repeat(61) }), {
    reference_number: 'clientPoNumberInvalid',
  })
  for (const pct of ['0', '100', '12.5', '99.99'])
    assert.deepEqual(check({ ...FORM, additional_shift_pct: pct }), {}, pct)
  for (const pct of ['100.01', '-1', 'abc', '1.234', '1000'])
    assert.deepEqual(
      check({ ...FORM, additional_shift_pct: pct }),
      { additional_shift_pct: 'rentalErrorShiftPct' },
      pct,
    )
  assert.deepEqual(check({ ...FORM, notes: 'x'.repeat(1001) }), {
    notes: 'supplierPoNotesTooLong',
  })
  assert.equal(v.rentalContractEditFormSchema, v.rentalContractFormSchema)
})

test('a link item and a contract line: price ≥ 0, quantity > 0, note ≤ 500', () => {
  for (const schema of [v.rentalLinkItemSchema, v.rentalContractLineSchema]) {
    const check = (values) => plain(v.validateWithSchema(schema, values))
    assert.deepEqual(check({ price: '', quantity: '', note: '' }), {})
    assert.deepEqual(check({ price: '0', quantity: '2.5', note: 'x' }), {})
    assert.deepEqual(check({ price: '-1', quantity: '0', note: 'x'.repeat(501) }), {
      price: 'supplierPoPriceInvalid',
      quantity: 'clientPoQuantityInvalid',
      note: 'supplierPoLineNoteTooLong',
    })
    assert.deepEqual(Object.keys(schema.shape).sort(), ['note', 'price', 'quantity'])
  }
})

// --- List configs ------------------------------------------------------------------------------------

test('the two list configs: units over the 0223 view, contracts as the old orders list', () => {
  const units = configs.rentalUnitsListConfig
  assert.equal(units.defaultSort, 'last_modified_at')
  assert.equal(units.defaultDirection, 'desc')
  assert.equal(units.defaultFilters, undefined)
  assert.ok(units.searchFields.includes('client_po_number'))
  assert.deepEqual(
    plain(units.filterFields.map((field) => field.key)),
    ['equipment_ownership_status', 'equipment_lessor_id', 'company_id', 'project_id'],
  )
  assert.deepEqual(
    plain(units.sortableFields.map((field) => field.key)),
    [
      'last_modified_at',
      'equipment_code',
      'company_name_ar',
      'supplier_price',
      'effective_client_price',
      'effective_margin_pct',
      'pricing_status',
    ],
  )
  const contracts = configs.rentalContractsListConfig
  assert.deepEqual(plain(contracts.searchFields), ['po_number', 'contract_number'])
  assert.ok(!contracts.sortableFields.some((field) => field.key === 'expiry_date'))
  // The old configs left with the old pages (package F, 2026-12-06).
  assert.equal(configs.clientPosListConfig, undefined)
  assert.equal(configs.clientPoUnitsListConfig, undefined)
  assert.equal(configs.cardPricesListConfig, undefined)
})

// --- Translations ------------------------------------------------------------------------------------

test('the marker blocks exist in both languages, the package keys match, plain alif', () => {
  const ar = TRANSLATIONS.slice(0, EN_AT)
  const en = TRANSLATIONS.slice(EN_AT)
  for (const name of ['a', 'units', 'link', 'contracts', 'nav', 'readside']) {
    const open = `    // rental-contracts-${name} (2026-12-06)\n`
    const close = `    // end rental-contracts-${name}\n`
    for (const half of [ar, en]) {
      assert.equal(half.split(open).length, 2, open)
      assert.equal(half.split(close).length, 2, close)
      assert.ok(half.indexOf(open) < half.indexOf(close), name)
    }
  }
  // Right after the operations-cards block, in both languages.
  for (const half of [ar, en])
    assert.ok(
      half.indexOf('// rental-contracts-a (2026-12-06)') >
        half.indexOf('// operations-cards (2026-12-06)') &&
        half.indexOf('// rental-contracts-a (2026-12-06)') <
          half.indexOf('// sidebar-clients-users (2026-12-05)'),
    )
  const blockOf = (half) =>
    half
      .split('// rental-contracts-a (2026-12-06)\n')[1]
      .split('    // end rental-contracts-a')[0]
  const keysOf = (block) => [...block.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keysOf(blockOf(ar)), keysOf(blockOf(en)))
  assert.ok(keysOf(blockOf(ar)).length >= 20)
  assert.doesNotMatch(blockOf(ar), HAMZA_ALIF)
  assert.doesNotMatch(blockOf(en), /[؀-ۿ]/)
  for (const banned of ['بنجاح', 'يرجى', 'حدث خطا', 'لم يتم', 'اضغط', 'انقر'])
    assert.ok(!blockOf(ar).includes(banned), banned)
  // The plan's words.
  assert.match(blockOf(ar), /rentalErrorUnitFromSupplier:\s+'وحدة السعر يحددها امر شراء المورد وقد تغيرت\. حدث الصفحة واكتب القيمة من جديد\.'/)
  assert.match(blockOf(ar), /rentalErrorCardNotAtProject:\s+'المعدة \{code\} في شركة او مشروع غير شركة العقد ومشروعه\.'/)
  assert.match(blockOf(ar), /rentalErrorReferenceType: 'اختر نوع المستند المرجعي\.'/)
  assert.match(blockOf(ar), /rentalErrorShiftPct: 'اكتب نسبة بين 0 و 100\.'/)
  assert.match(blockOf(ar), /rentalShiftPct: 'نسبة ايجار الدوام الاضافي %'/)
  assert.match(blockOf(ar), /rentalShiftPctHint: 'من الايجار للدوام الليلي'/)
  assert.match(
    blockOf(ar),
    /rentalReferenceNumberHint:\s+'رقم العقد، او رقم امر الشراء، او رقم عرض السعر الصادر من العزاني'/,
  )
})

test('the client PO words read «عقد التاجير»; the approval reads «اعتماد الاسعار والهامش»', () => {
  const ar = TRANSLATIONS.slice(0, EN_AT)
  const value = (key) => new RegExp(`^ {4}${key}:\\s+'([^']*)'`, 'm').exec(ar)?.[1]
  assert.equal(value('clientPos'), 'عقود التاجير')
  assert.equal(value('clientPo'), 'عقد التاجير')
  assert.equal(value('clientPoNew'), 'عقد تاجير جديد')
  assert.equal(value('clientPoNumber'), 'الرقم المرجعي')
  assert.equal(value('clientPoErrorAlreadyOnOpenPo'), 'المعدة مربوطة بعقد تاجير مفتوح.')
  assert.equal(value('cardPricingApprove'), 'اعتماد الاسعار والهامش')
  assert.equal(value('cardPricingApproved'), 'الاسعار معتمدة')
  assert.equal(value('cardPricingDraft'), 'بانتظار اعتماد الاسعار')
  assert.equal(value('cardPricingReturn'), 'رجوع للتعديل')
  // No client-PO key says «PO العميل / PO العملاء» any more; the supplier
  // side keeps «PO المورد».
  assert.doesNotMatch(ar, /PO العميل|PO العملاء|PO عميل/)
  assert.match(ar, /supplierPo: 'PO المورد'/)
})
