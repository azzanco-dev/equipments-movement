// «فواتير الموردين» (migration 0239), stage 1 of the screens: «بانتظار
// الفوترة» (the flat list, the second model) and «تعديل ساعات المورد». The
// pure rules (the URL state, the party, the status and the ticking, the
// selection total, the figures the dialog prefills, moves and sends, the
// hover text), the token map against every token the writer raises, the
// route and the navigation, the screens' use of the shared pieces, and the
// copy (one Arabic and one English block, no hamza-alif).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const exists = (...parts) => fs.existsSync(path.join(ROOT, ...parts))

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      Map,
      Set,
      Array,
      Object,
      JSON,
      Math,
      Number,
      String,
      Date,
      Intl,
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
const lib = loadLib('supplierInvoices')
const nav = loadLib('navPermissions')
const titles = loadLib('pageTitle')
const t = (key) => `[${key}]`
const params = (entries) => new URLSearchParams(entries)

const MIGRATION = read(
  'supabase',
  'migrations',
  '20261212120000_0239_supplier_invoices.sql',
)

const NEW_FILES = [
  ['src', 'lib', 'supplierInvoices.ts'],
  ['src', 'lib', 'supplierInvoicesData.ts'],
  ['src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierFiguresDialog.tsx'],
]

/** A waiting row with the defaults of a ready, unchanged unit. */
function row(overrides = {}) {
  return {
    card_month_id: '11111111-1111-4111-8111-111111111111',
    card_id: 'c1',
    month: '2026-11-01',
    lessor_id: 'l1',
    owner_class: null,
    party_name: 'مؤسسة لبنى للمقاولات',
    equipment_id: 'e1',
    equipment_code: 'U096',
    equipment_type: 'BOOM TRUCK',
    equipment_plate_number: '1456-BTA',
    equipment_chassis_number: null,
    company_id: 'co',
    company_name_ar: null,
    company_name_en: null,
    project_id: 'pr',
    project_name_ar: null,
    project_name_en: null,
    contractor_equipment_code: null,
    supplier_po_id: 'po',
    supplier_po_number: 'PO-2026120520',
    supplier_po_approval_status: 'approved',
    status: 'ready',
    display_status: 'ready',
    hold_reason_code: null,
    hold_reason_name_ar: null,
    hold_reason_name_en: null,
    hold_note: null,
    hours: 260,
    days: null,
    additional_hours: null,
    additional_days: null,
    supplier_hours: 260,
    supplier_days: null,
    supplier_additional_hours: null,
    supplier_additional_days: null,
    supplier_figures_set: false,
    supplier_figures_differ: false,
    supplier_figures_note: null,
    supplier_figures_reason: null,
    supplier_transfer_target_month_id: null,
    supplier_transfer_target_code: null,
    supplier_received_hours: 0,
    supplier_received_days: 0,
    supplier_received_additional_hours: 0,
    supplier_received_additional_days: 0,
    supplier_received_from: null,
    supplier_price: 16000,
    supplier_rate_unit: 'month',
    supplier_additional_amount: null,
    supplier_due_basic: 16000,
    supplier_due_additional: 0,
    supplier_due_total: 16000,
    blocked_reason: null,
    supplier_invoice_id: null,
    supplier_invoice_number: null,
    ...overrides,
  }
}

const formValues = (overrides = {}) => ({
  base: '',
  additional: '',
  reason: '',
  target: '',
  note: '',
  client_base: 260,
  client_additional: null,
  has_additional: false,
  days: false,
  target_blocked: null,
  ...overrides,
})

// --- URL state ---------------------------------------------------------------------------

test('the URL state falls back on anything malformed', () => {
  const id = '22222222-2222-4222-8222-222222222222'
  assert.deepEqual(plain(lib.parseSupplierWaitingQuery(params(''))), {
    month: null,
    search: '',
    party: '',
    company: '',
    project: '',
    sort: 'equipment_code',
    direction: 'asc',
    page: 1,
    pageSize: 20,
  })
  const parsed = lib.parseSupplierWaitingQuery(
    params({
      month: '2026-11',
      q: 'U09',
      party: 'class:takween',
      company: id,
      project: id,
      sort: 'supplier_due_total',
      dir: 'desc',
      page: '3',
      size: '50',
    }),
  )
  assert.equal(parsed.month, '2026-11')
  assert.equal(parsed.party, 'class:takween')
  assert.equal(parsed.project, id)
  assert.equal(parsed.sort, 'supplier_due_total')
  assert.equal(parsed.pageSize, 50)
  const bad = lib.parseSupplierWaitingQuery(
    params({
      month: '2026-13',
      party: 'class:alazani',
      project: id,
      sort: 'drop table',
      page: '-1',
      size: '7',
    }),
  )
  assert.equal(bad.month, null)
  // «العزاني» never comes here; a project only under its company.
  assert.equal(bad.party, '')
  assert.equal(bad.project, '')
  assert.equal(bad.sort, 'equipment_code')
  assert.equal(bad.page, 1)
  assert.equal(bad.pageSize, 20)
})

test('the supplier filter: a lessor id or an owner class, never both', () => {
  const id = '33333333-3333-4333-8333-333333333333'
  assert.deepEqual(plain(lib.partyFilterArgs(id)), {
    p_lessor_id: id,
    p_owner_class: null,
  })
  assert.deepEqual(plain(lib.partyFilterArgs('class:third_party_f')), {
    p_lessor_id: null,
    p_owner_class: 'third_party_f',
  })
  assert.deepEqual(plain(lib.partyFilterArgs('class:alazani')), {
    p_lessor_id: null,
    p_owner_class: null,
  })
  assert.deepEqual(plain(lib.partyFilterArgs('')), {
    p_lessor_id: null,
    p_owner_class: null,
  })
  assert.equal(lib.partyKeyOf({ lessor_id: 'l1', owner_class: null }), 'l1')
  assert.equal(
    lib.partyKeyOf({ lessor_id: null, owner_class: 'takween' }),
    'class:takween',
  )
  assert.equal(
    lib.partyNameOf({ owner_class: 'takween', party_name: 'takween' }, t),
    '[supplierPoOwnerTakween]',
  )
})

// --- Status, ticking, the selection --------------------------------------------------------

test('a row shows why it cannot be invoiced, and only a ready one is ticked', () => {
  assert.equal(lib.rowStatus(row()), 'ready')
  assert.equal(lib.canTick(row()), true)
  for (const reason of [
    'not_approved',
    'po_not_approved',
    'no_timesheet',
    'no_supplier_price',
    'additional_missing',
  ]) {
    assert.equal(lib.rowStatus(row({ blocked_reason: reason })), reason)
    assert.equal(lib.canTick(row({ blocked_reason: reason })), false)
    assert.ok(lib.SUPPLIER_STATUS_LABEL_KEYS[reason])
  }
  assert.equal(lib.rowStatus(row({ supplier_invoice_id: 'i1' })), 'invoiced')
  // The blocked reasons are the ones the database gives.
  const reasons = [
    ...MIGRATION.matchAll(/THEN '(\w+)'\n/g),
  ].map((match) => match[1])
  for (const reason of reasons.filter((value) =>
    [
      'not_approved',
      'po_not_approved',
      'no_timesheet',
      'no_supplier_price',
      'additional_missing',
    ].includes(value),
  ))
    assert.ok(lib.SUPPLIER_STATUS_LABEL_KEYS[reason], reason)
})

test('the due shown: the basic alone, marked, while the additional amount is missing', () => {
  assert.deepEqual(plain(lib.shownDue(row())), {
    value: 16000,
    withoutAdditional: false,
  })
  assert.deepEqual(
    plain(
      lib.shownDue(
        row({
          blocked_reason: 'additional_missing',
          supplier_due_basic: 9730.77,
          supplier_due_total: null,
        }),
      ),
    ),
    { value: 9730.77, withoutAdditional: true },
  )
  assert.deepEqual(
    plain(
      lib.shownDue(
        row({
          blocked_reason: 'no_supplier_price',
          supplier_due_basic: null,
          supplier_due_total: null,
        }),
      ),
    ),
    { value: null, withoutAdditional: false },
  )
})

test('the selection total is summed in halalas and counts the suppliers', () => {
  const summary = lib.selectionSummary([
    row({ supplier_due_total: 14769.23 }),
    row({ card_month_id: 'b', supplier_due_total: 13384.62 }),
  ])
  assert.equal(summary.count, 2)
  assert.equal(summary.total, 28153.85)
  assert.deepEqual(plain(summary.parties), ['l1'])
  const mixed = lib.selectionSummary([
    row(),
    row({ card_month_id: 'b', lessor_id: null, owner_class: 'takween' }),
  ])
  assert.deepEqual(plain(mixed.parties), ['l1', 'class:takween'])
  assert.equal(lib.unitsWords(2, 'ar'), 'معدتين')
  assert.equal(lib.unitsWords(3, 'ar'), '3 معدات')
  assert.equal(lib.unitsWords(11, 'ar'), '11 معدة')
  assert.equal(lib.suppliersWords(2, 'ar'), 'موردين اثنين')
  assert.equal(lib.suppliersWords(3, 'ar'), '3 موردين')
})

// --- «ساعات المورد» ------------------------------------------------------------------------

// The approved example (Figma 474:10908): U095 «تعويض مخالفة» 280 → 240;
// U096 gives 20 hours to U091: U096 260 → 240, U091 305 → 325.
const U095 = row({
  equipment_code: 'U095',
  hours: 280,
  supplier_hours: 240,
  supplier_figures_set: true,
  supplier_figures_differ: true,
  supplier_figures_reason: 'fine',
})
const U096 = row({
  supplier_hours: 240,
  supplier_figures_set: true,
  supplier_figures_differ: true,
  supplier_figures_reason: 'other_unit',
  supplier_transfer_target_month_id: '44444444-4444-4444-8444-444444444444',
  supplier_transfer_target_code: 'U091',
})
const U091 = row({
  card_month_id: '44444444-4444-4444-8444-444444444444',
  equipment_code: 'U091',
  hours: 305,
  supplier_hours: 325,
  supplier_figures_differ: true,
  supplier_received_hours: 20,
  supplier_received_from: 'U096',
})

test('the dialog prefills what purchasing typed, never what another unit moved', () => {
  assert.deepEqual(plain(lib.typedFigures(U095)), { base: '240', additional: '' })
  assert.deepEqual(plain(lib.typedFigures(U096)), { base: '240', additional: '' })
  // U091 only received: it follows the client's, so the field is empty.
  assert.deepEqual(plain(lib.typedFigures(U091)), { base: '', additional: '' })
  assert.deepEqual(plain(lib.typedFigures(row())), { base: '', additional: '' })
  assert.deepEqual(plain(lib.currentlyMovedParts(U096)), {
    base: 20,
    additional: 0,
  })
  assert.deepEqual(plain(lib.currentlyMovedParts(U095)), {
    base: 0,
    additional: 0,
  })
})

test('the hover text names the other unit on both sides', () => {
  assert.deepEqual(plain(lib.markLines(U095, t, 'ar')), ['[supplierFigMarkFine]'])
  const gave = lib.markLines(U096, (key) => key, 'ar')
  assert.deepEqual(plain(gave), ['supplierFigMarkGave'])
  const ar = (key) =>
    ({
      supplierFigMarkGave: 'تعويض معدة اخرى: {quantity} راحت الى {code}',
      supplierFigMarkReceived: 'تعويض معدة اخرى: {quantity} جت من {codes}',
    })[key] ?? key
  assert.deepEqual(plain(lib.markLines(U096, ar, 'ar')), [
    'تعويض معدة اخرى: 20 ساعة راحت الى U091',
  ])
  assert.deepEqual(plain(lib.markLines(U091, ar, 'ar')), [
    'تعويض معدة اخرى: 20 ساعة جت من U096',
  ])
  const noted = lib.markLines({ ...U095, supplier_figures_note: ' تاخير ' }, t, 'ar')
  assert.equal(noted[1], 'تاخير')
})

test('the line «تروح 20 ساعة الى U091 وتصير ساعات المورد عندها 325»', () => {
  const values = formValues({ base: '240', reason: 'other_unit' })
  assert.deepEqual(plain(lib.movedParts(values)), { base: 20, additional: 0 })
  const candidate = {
    card_month_id: U091.card_month_id,
    card_id: 'c91',
    hours: 305,
    supplier_hours: 305,
    days: null,
    supplier_days: null,
    is_current_target: false,
  }
  assert.equal(lib.targetBaseAfter(candidate, false, 0, 20), 325)
  // Already the target (it shows 325 with this unit's 20): 30 now → 335.
  assert.equal(
    lib.targetBaseAfter(
      { ...candidate, supplier_hours: 325, is_current_target: true },
      false,
      20,
      30,
    ),
    335,
  )
  assert.equal(
    lib.targetBaseAfter({ ...candidate, card_month_id: null }, false, 0, 20),
    null,
  )
  assert.equal(lib.quantityWords(20, false, 'ar'), '20 ساعة')
  assert.equal(lib.quantityWords(5, true, 'ar'), '5 ايام')
})

test('the save sends the typed figures in the price kind; empty clears with no reason', () => {
  const id = U096.card_month_id
  const target = '44444444-4444-4444-8444-444444444444'
  assert.deepEqual(
    plain(
      lib.supplierFiguresCall(
        id,
        formValues({ base: '240', reason: 'other_unit', target, note: ' x ' }),
      ),
    ),
    {
      p_month_id: id,
      p_hours: 240,
      p_days: null,
      p_additional_hours: null,
      p_additional_days: null,
      p_reason: 'other_unit',
      p_target_month_id: target,
      p_note: 'x',
    },
  )
  // A fine sends no unit even if one was picked before.
  assert.equal(
    lib.supplierFiguresCall(id, formValues({ base: '240', reason: 'fine', target }))
      .p_target_month_id,
    null,
  )
  // Every figure empty: the clear (no reason, no unit, no note).
  assert.deepEqual(
    plain(
      lib.supplierFiguresCall(
        id,
        formValues({ reason: 'fine', target, note: 'x' }),
      ),
    ),
    {
      p_month_id: id,
      p_hours: null,
      p_days: null,
      p_additional_hours: null,
      p_additional_days: null,
      p_reason: null,
      p_target_month_id: null,
      p_note: null,
    },
  )
  // A day or week price: the figures are days.
  const days = lib.supplierFiguresCall(
    id,
    formValues({ base: '20', additional: '2', has_additional: true, days: true, reason: 'fine' }),
  )
  assert.equal(days.p_days, 20)
  assert.equal(days.p_additional_days, 2)
  assert.equal(days.p_hours, null)
  // Arabic digits are read; a third decimal is not a figure.
  assert.equal(lib.parseFigure('٢٤٠'), 240)
  assert.ok(Number.isNaN(lib.parseFigure('1.234')))
  assert.equal(lib.parseFigure(' '), null)
})

// --- Tokens --------------------------------------------------------------------------------

test('every token of set_card_month_supplier_figures has a safe message on its field', () => {
  const start = MIGRATION.indexOf(
    'CREATE FUNCTION public.set_card_month_supplier_figures(',
  )
  const end = MIGRATION.indexOf('$$;', start)
  const body = MIGRATION.slice(start, end)
  const raised = new Set(
    [...body.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((match) => match[1]),
  )
  raised.add('purchasing_manage_required')
  assert.ok(raised.size >= 17)
  for (const token of raised)
    assert.ok(lib.SUPPLIER_FIGURES_ERROR_MESSAGES[token], token)
  // The raw text never shows; a token answers for itself, not a shorter one.
  const message = (text) => lib.supplierFiguresErrorMessage({ message: text })
  assert.equal(
    message('invalid_supplier_figures_reason'),
    'supplierFigErrReasonRequired',
  )
  assert.equal(message('invalid_supplier_figures'), 'supplierFigErrNumber')
  assert.equal(message('something else'), 'supplierFigSaveFailed')
  assert.equal(
    lib.supplierFiguresErrorMessage({ message: 'x', code: '42501' }),
    'supplierFigErrManage',
  )
  // The field rules, in their order (mapDatabaseErrorToField takes the first
  // raised rule whose token the text contains).
  const fieldOf = (text) =>
    lib.SUPPLIER_FIGURES_FIELD_RULES.find((rule) => text.includes(rule.match))
      ?.field
  assert.equal(fieldOf('invalid_supplier_figures_reason'), 'reason')
  assert.equal(fieldOf('invalid_supplier_figures'), 'base')
  assert.equal(fieldOf('supplier_figures_above_client'), 'base')
  assert.equal(fieldOf('transfer_target_mismatch'), 'target')
  assert.equal(fieldOf('invalid_transfer_target'), 'target')
  assert.equal(fieldOf('transfer_target_invoiced'), 'target')
  assert.equal(fieldOf('invalid_note'), 'note')
  assert.equal(fieldOf('supplier_figures_invoiced'), undefined)
})

// --- Route and navigation ------------------------------------------------------------------

test('«فواتير الموردين» is a page of «الفواتير» (2026-12-13), gated on purchasing.view', () => {
  assert.equal(nav.routePageOf(['purchasing', 'invoices']), 'purchasing/invoices')
  assert.equal(nav.routePageOf(['purchasing', 'abc']), 'purchasing/:id')
  const view = new Map([['purchasing.view', 'all']])
  assert.ok(nav.canOpenPage(view, 'purchasing/invoices'))
  assert.equal(nav.canOpenPage(new Map([['sales.view', 'all']]), 'purchasing/invoices'), false)
  assert.deepEqual(
    plain(nav.visibleNavItems({ status: 'ready', permissions: view })),
    [
      { key: 'purchasing', children: ['purchasing/orders', 'purchasing/units'] },
      { key: 'invoices', children: ['purchasing/invoices'] },
    ],
  )
  assert.equal(nav.navKeyOfPage('purchasing/invoices'), 'invoices')
  assert.equal(
    titles.tabTitle('purchasing/invoices', t, null),
    '[supplierInvoices] · [navInvoices]',
  )
  const app = read('src', 'App.tsx')
  assert.match(app, /'purchasing\/invoices': 'supplierInvoices',/)
  assert.match(app, /page === 'purchasing\/invoices' && \(\s+<SupplierInvoicesScreen/)
})

test('the project filter offers the projects of the company\'s cards, never company_projects', () => {
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  const start = data.indexOf('export function companyProjectOptionLoader(')
  const loader = data.slice(start, data.indexOf('\n}\n', start))
  // The cards the units are on: an inner embed through the card's project key,
  // filtered to the chosen company, one card per project, 20 projects at most.
  assert.match(loader, /if \(!companyId\) return \[\]/)
  assert.match(loader, /\.select\('id,name_ar,name_en,equipment_cards!project_id!inner\(id\)'\)/)
  assert.match(loader, /\.eq\('equipment_cards\.company_id', companyId\)/)
  assert.match(loader, /\.limit\(1, \{ foreignTable: 'equipment_cards' \}\)/)
  assert.match(loader, /\.limit\(20\)/)
  // The link table never restricts company and project (AGENTS.md): no
  // loader or name lookup of this page reads it.
  const code = data.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  assert.doesNotMatch(code, /company_projects/)
  // A project restored from the URL is read by its id alone.
  const names = data.slice(data.indexOf('export async function fetchFilterNames('))
  assert.match(names, /\.from\(table\)\s+\.select\('id,name_ar,name_en'\)\s+\.eq\('id', id\)/)
  // «المشروع يتبع الشركة»: the field opens only after a company is chosen.
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /companyProjectOptionLoader\(lang, query\.company\)/)
  assert.match(screen, /disabled=\{!query\.company\}/)
})

// --- The screens -----------------------------------------------------------------------------

test('the screens: server-side list, purchasing.manage pencil, shared pieces, no raw colours', () => {
  for (const parts of NEW_FILES) assert.ok(exists(...parts), parts.join('/'))
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  assert.match(data, /rpc\(\s+'supplier_invoice_waiting_units'/)
  assert.match(data, /\{ count: 'exact' \}/)
  assert.match(data, /\.range\(from, from \+ request\.pageSize - 1\)/)
  assert.match(data, /'supplier_transfer_candidates'/)
  assert.match(data, /'set_card_month_supplier_figures'/)
  assert.doesNotMatch(data, /select\('\*'\)/)
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /can\('purchasing\.manage'\)/)
  assert.match(screen, /canManage && !row\.supplier_invoice_id && \(/)
  assert.match(screen, /<ErrorState/)
  assert.match(screen, /viewportClassName="bottom-24"/)
  assert.match(screen, /<PoPill/)
  assert.match(screen, /presetMonthKeys/)
  const dialog = read('src', 'components', 'supplierInvoices', 'SupplierFiguresDialog.tsx')
  assert.match(dialog, /supplierFiguresFormSchema/)
  assert.match(dialog, /mapDatabaseErrorToField\(/)
  assert.match(dialog, /<AsyncSearchSelect/)
  assert.match(read('src', 'lib', 'formValidation.ts'), /export const supplierFiguresFormSchema = z/)
  for (const parts of NEW_FILES) {
    const source = read(...parts)
    assert.doesNotMatch(
      source,
      /\b(gray|slate|zinc|neutral|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{3,6}\b|tracking-|uppercase/,
      parts.join('/'),
    )
  }
})

// --- Copy ------------------------------------------------------------------------------------

function translationBlocks() {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = []
  const pattern =
    /\/\/ supplier invoices \(0239\)\n([\s\S]*?)\/\/ end supplier invoices \(0239\)/g
  let match
  while ((match = pattern.exec(source))) blocks.push(match[1])
  return blocks
}

function blockEntries(block) {
  const entries = new Map()
  const pattern = /^\s+(\w+): '((?:[^'\\]|\\.)*)',$/gm
  let match
  while ((match = pattern.exec(block))) entries.set(match[1], match[2])
  return entries
}

test('one Arabic and one English block, the same keys, his words, no hamza-alif', () => {
  const blocks = translationBlocks()
  assert.equal(blocks.length, 2)
  const ar = blockEntries(blocks[0])
  const en = blockEntries(blocks[1])
  assert.ok(ar.size > 80)
  assert.deepEqual([...ar.keys()], [...en.keys()])
  // «تم التسليم» is his own wording (owner 2026-12-13, «اخر عمود يكون تم
  // التسليم»), kept as he wrote it: the one exception to the «^تم» rule.
  const HIS_TAMM = new Set(['supplierWaitDelivered', 'supplierDelivPressFor'])
  for (const [key, value] of ar) {
    assert.doesNotMatch(value, /[أإآ]/, key)
    if (HIS_TAMM.has(key)) assert.match(value, /^تم التسليم/, key)
    else assert.doesNotMatch(value, /بنجاح|يرجى|حدث خطا|حدث خطأ|لم يتم|اضغط|انقر|^تم /, key)
  }
  assert.equal(ar.get('supplierFigHours'), 'ساعات المورد')
  assert.equal(ar.get('supplierFigClientHours'), 'ساعات العميل')
  assert.equal(ar.get('supplierFigReason'), 'سبب الخصم')
  assert.equal(ar.get('supplierFigReasonFine'), 'تعويض مخالفة')
  assert.equal(ar.get('supplierFigReasonOtherUnit'), 'تعويض معدة اخرى')
  assert.equal(ar.get('supplierWaitTab'), 'بانتظار الفوترة')
  assert.equal(ar.get('supplierFigChanged'), 'معدلة')
  // Every key the new files use is in the block (or an older shared key).
  const used = new Set()
  for (const parts of NEW_FILES)
    for (const match of read(...parts).matchAll(/'(supplier(?:Fig|Wait|Inv)\w*)'/g))
      used.add(match[1])
  for (const key of used) assert.ok(ar.has(key), key)
})
