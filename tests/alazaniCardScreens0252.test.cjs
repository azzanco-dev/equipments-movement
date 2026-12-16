// Migration 0252 (owner 2026-12-16, «احنا نتكلم على معدات العزاني فقط»):
// the screens of an Al-Azani card — «الزيارات» on the card page with «فصل في
// كرت جديد» (split_equipment_card), the visits badge of «كروت المعدات», the
// unit of an Al-Azani card chosen on the rental contract line (rate_unit),
// the approval without a supplier line, no Al-Azani class on a new supplier
// PO, and the safe messages of the new tokens.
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

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

const visits = loadLibModule('cardVisits')
const rental = loadLibModule('rentalContracts')

const MIGRATION = read(
  'supabase',
  'migrations',
  '20261216150000_0252_alazani_card_rule.sql',
)
const PAGE = read('src', 'screens', 'sales', 'EquipmentCardDetail.tsx')
const SECTION = read('src', 'components', 'sales', 'CardVisitsSection.tsx')
const SALES_DATA = read('src', 'lib', 'salesData.ts')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const EN_AT = TRANSLATIONS.indexOf('\n  en: {')

test('the card page shows «الزيارات» under the three cards, above «الشهور»', () => {
  const sides = PAGE.indexOf("title={t('purchasing')}")
  const section = PAGE.indexOf('<CardVisitsSection')
  const months = PAGE.indexOf('{/* 4. The months')
  assert.ok(sides > 0 && section > sides && months > section)
  assert.match(PAGE, /fetchCardVisits\(cardId, signal\)/)
  assert.match(PAGE, /canManage=\{canManage\}/)
  assert.match(PAGE, /onOpenCard\(newCardId\)/)
  // The toast follows the user to the new card.
  assert.match(PAGE, /CARD_SPLIT_TOAST_KEY/)
  assert.match(PAGE, /t\('cardSplitDoneToast'\)/)
  assert.match(
    read('src', 'App.tsx'),
    /onOpenCard=\{\(id\) => router\.push\(`\/sales\/cards\/\$\{id\}`\)\}/,
  )
})

test('the section: its columns, the first visit, the split button and its states', () => {
  for (const key of [
    'cardVisitsTitle',
    'cardVisitsDesc',
    'cardVisitsColIndex',
    'visitEntryAt',
    'visitExitAt',
    'cardVisitsInsideNow',
    'elapsedDuration',
    'cardVisitsDays',
    'contractorEquipmentCode',
    'cardVisitsColMonths',
    'cardVisitsFirst',
    'cardVisitsSplit',
    'cardVisitsRuleNote',
    'cardVisitsLoadError',
    'cardSplitInvoicedHint',
  ])
    assert.ok(SECTION.includes(`t('${key}')`), key)
  assert.match(SECTION, /<Badge tone="success" size="sm">/)
  assert.match(SECTION, /size="sm"\s+variant="outline"\s+disabled=\{blocked\}/)
  assert.match(SECTION, /<ErrorState description=\{t\('cardVisitsLoadError'\)\} onRetry=\{onRetry\} \/>/)
  assert.match(SECTION, /canSplitCard\(\{/)
  assert.match(SECTION, /cellTextClassName="text-\[13px\]"/)
  // The confirm dialog: title, the two facts with their icons, the RPC
  // through its wrapper, the safe messages.
  assert.match(SECTION, /title=\{t\('cardSplitTitle'\)\}/)
  assert.match(SECTION, /size="md"/)
  assert.match(SECTION, /icon: Clock/)
  assert.match(SECTION, /icon: FileText/)
  assert.match(SECTION, /t\('cardSplitNoContract'\)/)
  assert.match(SECTION, /await splitEquipmentCard\(\{/)
  assert.match(SECTION, /cardSplitErrorKey\(result\.error\)/)
  assert.doesNotMatch(SECTION, /\.rpc\(/)
  assert.match(
    SALES_DATA,
    /supabase\.rpc\('split_equipment_card', \{\s+p_card_id: input\.cardId,\s+p_entry_log_id: input\.entryLogId,/,
  )
  // The function and its parameter names exist in 0252.
  assert.match(
    MIGRATION,
    /CREATE FUNCTION public\.split_equipment_card\(\s+p_card_id uuid,\s+p_entry_log_id uuid/,
  )
  // The visits read the link table, then movement_visits.
  assert.match(SALES_DATA, /\.from\('equipment_card_visits'\)/)
  assert.match(SALES_DATA, /\.from\('movement_visits'\)\s+\.select\(CARD_VISIT_LINES_SELECT\)/)
})

test('the pure rules: months, duration, the moving months, the badge words', () => {
  assert.deepEqual(plain(visits.monthsBetween('2026-11', '2027-02')), [
    '2026-11',
    '2026-12',
    '2027-01',
    '2027-02',
  ])
  const first = {
    entry_id: 'a',
    entry_at: '2026-09-10T08:00:00Z',
    exit_at: '2026-10-05T08:00:00Z',
    is_open: false,
    contractor_equipment_code: null,
  }
  const second = {
    entry_id: 'b',
    entry_at: '2026-10-20T08:00:00Z',
    exit_at: null,
    is_open: true,
    contractor_equipment_code: 'k-12',
  }
  assert.deepEqual(plain(visits.visitMonthKeys(first, '2026-12')), [
    '2026-09',
    '2026-10',
  ])
  // October is shared: it stays on the old card.
  assert.deepEqual(plain(visits.splitMovingMonths([first, second], 1, '2026-12')), [
    '2026-11',
    '2026-12',
  ])
  assert.deepEqual(
    plain(visits.sortCardVisits([second, first]).map((v) => v.entry_id)),
    ['a', 'b'],
  )
  assert.deepEqual(
    plain(visits.visitRecordedMonths(first, ['2026-08-01', '2026-10-01', '2026-11-01'])),
    ['2026-10'],
  )
  // Both days counted, Saudi calendar.
  assert.equal(
    visits.visitDurationDays({
      entry_at: '2026-10-01T22:00:00Z',
      exit_at: '2026-10-03T08:00:00Z',
    }),
    2,
  )
  const marks = [
    { month: '2026-11-01', status: 'invoiced', supplier_invoiced: false },
    { month: '2026-12-01', status: 'draft', supplier_invoiced: false },
  ]
  assert.deepEqual(plain(visits.invoicedAmong(['2026-11', '2026-12'], marks)), ['2026-11'])
  assert.deepEqual(plain(visits.recordedAmong(['2026-10', '2026-12'], marks)), ['2026-12'])
  assert.equal(visits.cardVisitsCountKey(1), null)
  assert.equal(visits.cardVisitsCountKey(2), 'cardVisitsCountTwo')
  assert.equal(visits.cardVisitsCountKey(10), 'cardVisitsCountFew')
  assert.equal(visits.cardVisitsCountKey(11), 'cardVisitsCountMany')
  assert.equal(
    visits.canSplitCard({ ownershipStatus: 'alazani', visitsCount: 2, canManage: true }),
    true,
  )
  assert.equal(
    visits.canSplitCard({ ownershipStatus: 'external_supplier', visitsCount: 2, canManage: true }),
    false,
  )
  assert.equal(
    visits.canSplitCard({ ownershipStatus: 'alazani', visitsCount: 2, canManage: false }),
    false,
  )
})

test('the split refusals map to safe messages; the invoiced months are checked', () => {
  for (const [token, key] of [
    ['card_split_not_alazani', 'cardSplitErrorNotAlazani'],
    ['card_split_first_visit', 'cardSplitErrorFirstVisit'],
    ['card_split_visit_not_on_card', 'cardSplitErrorNotOnCard'],
    ['card_split_month_invoiced', 'cardSplitErrorMonthInvoiced'],
  ]) {
    assert.ok(MIGRATION.includes(`RAISE EXCEPTION '${token}'`), token)
    assert.equal(visits.cardSplitErrorKey({ message: token }), key, token)
  }
  assert.equal(visits.cardSplitErrorKey({ message: 'boom' }), 'cardSplitFailed')
  assert.deepEqual(
    plain(
      visits.cardSplitInvoicedMonths({
        message: 'card_split_month_invoiced',
        details: '2026-10, 2026-11, <b>',
      }),
    ),
    ['2026-10', '2026-11'],
  )
})

test('the cards list shows the visits badge beside the code', () => {
  assert.match(SALES_DATA, /OPERATIONS_CARDS_SELECT =\s+'[^']*,visits_count'/)
  assert.match(SALES_DATA, /EQUIPMENT_CARDS_SELECT = `[^`]*,visits_count`/)
  assert.match(SALES_DATA, /visits_count: number \| null/)
  assert.ok(MIGRATION.includes('vc.visits_count'))
  const list = read('src', 'components', 'sales', 'OperationsCardsList.tsx')
  assert.match(list, /cardVisitsCountKey\(row\.visits_count\)/)
  assert.match(list, /<Badge tone="neutral" size="sm">/)
  assert.match(list, /codeBadge=\{visitsBadge\(row\)\}/)
  const card = read('src', 'components', 'sales', 'UnitWideCard.tsx')
  assert.match(card, /<CompanyNumberChip value=\{unit\.companyNumber\} \/>\s+\{codeBadge\}/)
})

test('an Al-Azani card chooses its unit on the rental contract line', () => {
  const select = read('src', 'components', 'sales', 'ContractRateUnitSelect.tsx')
  assert.match(select, /SALE_RATE_UNITS\.map\(/)
  const add = read('src', 'components', 'sales', 'AddContractCardsDialog.tsx')
  assert.match(add, /<ContractRateUnitSelect/)
  assert.match(add, /row\.equipment_ownership_status === 'alazani'/)
  assert.match(add, /item\.card\.alazani \? \{ rateUnit: item\.rateUnit \} : \{\}/)
  const edit = read('src', 'components', 'sales', 'EditClientPoLineDialog.tsx')
  assert.match(edit, /<ContractRateUnitSelect/)
  assert.match(edit, /unit\?\.ownership_status === 'alazani'/)
  assert.match(edit, /alazani \? \{ rateUnit: chosenUnit \} : \{\}/)
  // The payloads: rate_unit only when given (a supplier card keeps 0223's).
  assert.deepEqual(
    plain(
      rental.rentalLinkItemsPayload([
        { cardId: 'k1', price: 10, quantity: null, note: '' },
        { cardId: 'k2', price: null, quantity: 2, note: ' x ', rateUnit: 'day' },
      ]),
    ),
    [
      { card_id: 'k1', price: 10, quantity: null, note: null },
      { card_id: 'k2', price: null, quantity: 2, note: 'x', rate_unit: 'day' },
    ],
  )
  assert.equal(
    rental.contractLineUpdateParams({
      lineId: 'l',
      price: 1,
      quantity: null,
      note: '',
      rateUnit: 'day',
    }).p_rate_unit,
    'day',
  )
  assert.ok(
    !(
      'p_rate_unit' in
      rental.contractLineUpdateParams({ lineId: 'l', price: 1, quantity: null, note: '' })
    ),
  )
  assert.match(MIGRATION, /v_item ->> 'rate_unit'/)
})

test('the approval of an Al-Azani card needs no supplier line', () => {
  const base = {
    pricing_status: 'draft',
    card_rate_unit: 'day',
    effective_client_price: 100,
    effective_client_price_unit: 'day',
    client_price_source: 'contract',
    client_line_id: 'l',
    has_client_po: true,
    supplier_line_id: null,
    supplier_price: null,
    supplier_rate_unit: null,
  }
  assert.equal(
    rental.rentalUnitApprovalBlocker(base),
    'cardPricingBlockedNoSupplierLine',
  )
  assert.equal(
    rental.rentalUnitApprovalBlocker({ ...base, equipment_ownership_status: 'alazani' }),
    null,
  )
  assert.equal(
    rental.rentalUnitApprovalBlocker({
      ...base,
      equipment_ownership_status: 'alazani',
      effective_client_price: null,
    }),
    'cardPricingBlockedNoClientPrice',
  )
  assert.match(PAGE, /owned,\n\s+card_id: card\.card_id,/)
  const dialogs = read('src', 'components', 'sales', 'CardPricingDialogs.tsx')
  assert.match(dialogs, /cardPricingApproveConsequenceOwned/)
  assert.match(dialogs, /card\.owned \? items\.slice\(0, 1\) : items/)
})

test('a new supplier PO offers no Al-Azani class; the new tokens have messages', () => {
  const purchasing = loadLibModule('purchasing')
  assert.deepEqual(plain(purchasing.SUPPLIER_PO_NEW_OWNER_CLASSES), [
    'takween',
    'third_party_f',
    'third_party_partnership_b',
  ])
  assert.equal(purchasing.SUPPLIER_PO_FORM_MESSAGES.alazani_card_only, 'alazaniCardOnlyError')
  assert.ok(purchasing.SUPPLIER_PO_ERROR_TOKENS.includes('alazani_card_only'))
  const create = read('src', 'components', 'purchasing', 'CreateSupplierPoDialog.tsx')
  assert.match(create, /SUPPLIER_PO_NEW_OWNER_CLASSES\.map\(/)
  assert.doesNotMatch(create, /SUPPLIER_PO_OWNER_CLASSES\b/)
  assert.match(read('src', 'lib', 'purchasingData.ts'), /SUPPLIER_PO_NEW_OWNER_CLASSES\.map\(/)
  assert.ok(MIGRATION.includes("RAISE EXCEPTION 'alazani_card_only'"))
  // The admin movement edit.
  const errors = read('src', 'lib', 'movementErrors.ts')
  assert.match(errors, /'card_has_other_visits',/)
  assert.match(errors, /message\.includes\('card_has_other_visits'\)/)
  assert.match(
    read('src', 'lib', 'movementAdmin.ts'),
    /card_has_other_visits: 'movementEditCardHasOtherVisits',/,
  )
  assert.ok(MIGRATION.includes("RAISE EXCEPTION 'card_has_other_visits'"))
})

test('the new keys sit in both languages, the Arabic in the house style', () => {
  const block = (from, to) => {
    const start = TRANSLATIONS.indexOf('// alazani-card-0252 — start', from)
    const end = TRANSLATIONS.indexOf('// alazani-card-0252 — end', start)
    assert.ok(start > 0 && end > start && (to === undefined || end < to))
    return TRANSLATIONS.slice(start, end)
  }
  const ar = block(0, EN_AT)
  const en = block(EN_AT)
  const keys = (text) => [...text.matchAll(/^ {4}(\w+):/gm)].map((m) => m[1])
  assert.ok(keys(ar).length >= 30)
  assert.deepEqual(keys(ar), keys(en))
  assert.doesNotMatch(ar, /[أإآ]/)
  assert.doesNotMatch(ar, /بنجاح|يرجى|حدث خطأ|حدث خطا|لم يتم|اضغط|انقر|تم /)
  assert.match(ar, /cardSplitDoneToast: 'الزيارة في كرت جديد'/)
  assert.match(
    ar,
    /movementEditCardHasOtherVisits: 'هذي الدخولية على كرت فيه زيارات ثانية\. افصلها في كرت جديد اولا'/,
  )
  for (const file of [
    SECTION,
    read('src', 'lib', 'cardVisits.ts'),
    read('src', 'components', 'sales', 'ContractRateUnitSelect.tsx'),
  ]) {
    assert.doesNotMatch(file, /[أإآ]/)
    assert.doesNotMatch(file, /#[0-9a-fA-F]{3,6}\b/)
    assert.doesNotMatch(file, /\b(?:ml|mr|pl|pr|left|right)-\d/)
  }
})
