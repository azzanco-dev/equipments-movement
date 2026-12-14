// «فواتير الموردين» (migration 0239), stage 2 of the screens: the tab
// «الفواتير», «فاتورة مورد جديدة» (a page) and the supplier invoice page
// with its dialogs. The pure rules (the tab and list URL, the new page's
// URL, the totals in halalas, the typed amount, the supplier's difference,
// the calls), every token the six writers and their helpers raise mapped to
// a safe message (and the form ones to their field), the routes, gates,
// titles, trail and back, the screens' use of the shared pieces, and the
// copy of the stage-2 block.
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

const MIGRATION = read('supabase', 'migrations', '20261212120000_0239_supplier_invoices.sql')
const SALES_MIGRATION = read('supabase', 'migrations', '20261209140000_0236_sales_invoices.sql')

const ID = '11111111-2222-4333-8444-555555555555'
const ID2 = '66666666-7777-4888-9999-000000000000'

const NEW_FILES = [
  ['src', 'screens', 'purchasing', 'SupplierInvoiceNewScreen.tsx'],
  ['src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierInvoicesList.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierUnitsPicker.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierInvoiceLinesCard.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierInvoiceFileButton.tsx'],
  ['src', 'components', 'supplierInvoices', 'SupplierAmountNotice.tsx'],
]

function functionBody(source, name) {
  const start = source.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return source.slice(start, source.indexOf('$$;', start))
}
const raisedIn = (body) =>
  [...body.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((match) => match[1])

// --- The URL state -------------------------------------------------------------------------

test('the tab: «الفواتير» only for ?tab=invoices, the scoped params drop on a change', () => {
  assert.equal(lib.parseSupplierTab(params({ tab: 'invoices' })), 'invoices')
  assert.equal(lib.parseSupplierTab(params({ tab: 'other' })), 'waiting')
  assert.equal(lib.parseSupplierTab(params({})), 'waiting')
  const scoped = plain(lib.SUPPLIER_TAB_SCOPED_PARAMS)
  for (const key of ['q', 'company', 'project', 'sort', 'dir', 'page'])
    assert.ok(scoped.includes(key), key)
  // The month and the supplier stay across the tabs.
  assert.ok(!scoped.includes('month'))
  assert.ok(!scoped.includes('party'))
})

test('the invoice list: the invoice date newest first by default, only its own sorts', () => {
  const base = plain(lib.parseSupplierInvoiceListQuery(params({})))
  assert.equal(base.sort, 'invoice_date')
  assert.equal(base.direction, 'desc')
  assert.equal(base.page, 1)
  assert.equal(base.pageSize, 20)
  const sorted = plain(
    lib.parseSupplierInvoiceListQuery(params({ sort: 'total', dir: 'asc', page: '3' })),
  )
  assert.equal(sorted.sort, 'total')
  assert.equal(sorted.direction, 'asc')
  assert.equal(sorted.page, 3)
  // A waiting-tab sort the view lacks falls back with its direction.
  const foreign = plain(
    lib.parseSupplierInvoiceListQuery(params({ sort: 'equipment_code', dir: 'asc' })),
  )
  assert.equal(foreign.sort, 'invoice_date')
  assert.equal(foreign.direction, 'desc')
  for (const sort of lib.SUPPLIER_INVOICE_SORTS)
    assert.match(MIGRATION.slice(MIGRATION.indexOf('VIEW public.supplier_invoice_list')), new RegExp(`\\b${sort}\\b`))
})

test('the new page: the selection bar\'s link round-trips; anything malformed is dropped', () => {
  const href = lib.supplierInvoiceNewHref({ party: ID, month: '2026-11', pick: [ID, ID2] })
  assert.ok(href.startsWith('/purchasing/invoices/new?'))
  const back = plain(lib.parseSupplierInvoiceNewQuery(new URLSearchParams(href.split('?')[1])))
  assert.deepEqual(back, { party: ID, month: '2026-11', pick: [ID, ID2] })
  assert.equal(lib.supplierInvoiceNewHref({}), '/purchasing/invoices/new')
  const owner = plain(lib.parseSupplierInvoiceNewQuery(params({ party: 'class:takween' })))
  assert.equal(owner.party, 'class:takween')
  const bad = plain(
    lib.parseSupplierInvoiceNewQuery(
      params({ party: 'drop table', month: '2026-13-01', pick: `x,${ID},${ID}` }),
    ),
  )
  assert.deepEqual(bad, { party: '', month: null, pick: [ID] })
  assert.equal(lib.supplierInvoicePath(ID), `/purchasing/invoices/${ID}`)
})

// --- Amounts -------------------------------------------------------------------------------

test('the totals are summed in halalas, VAT 15% on the subtotal', () => {
  assert.deepEqual(plain(lib.invoiceTotals([0.1, 0.2, '1000.005'])), {
    subtotal: 1000.31,
    vat: 150.05,
    total: 1150.36,
  })
  assert.deepEqual(plain(lib.invoiceTotals([])), { subtotal: 0, vat: 0, total: 0 })
  assert.deepEqual(plain(lib.invoiceTotals([null, '100'])), { subtotal: 100, vat: 15, total: 115 })
})

test('the typed amount: Arabic digits and commas read, empty is none, the rest refused', () => {
  assert.equal(lib.parseAmount(''), null)
  assert.equal(lib.parseAmount('  '), null)
  assert.equal(lib.parseAmount('١٢٬٥٠٠٫٥'), 12500.5)
  assert.equal(lib.parseAmount('12,500.25'), 12500.25)
  assert.equal(lib.parseAmount('0'), 0)
  for (const bad of ['-5', '1.234', 'abc', '1e3']) assert.ok(Number.isNaN(lib.parseAmount(bad)), bad)
})

test('the supplier\'s amount against the computed total with VAT: a warning, never a block', () => {
  // Invoice 000283 (the one stored on 2026-12-13): subtotal 10,000.00, VAT
  // 1,500.00, total 11,500.00, the supplier's 11,499.84 → 0.16 less, not
  // 1,499.84 more as against the subtotal.
  assert.deepEqual(plain(lib.compareSupplierAmount('11499.84', '11500.00')), { kind: 'less', value: 0.16 })
  assert.deepEqual(plain(lib.compareSupplierAmount('11500', 11500)), { kind: 'equal' })
  // The screens hand the total, never the subtotal.
  const notice = read('src', 'components', 'supplierInvoices', 'SupplierAmountNotice.tsx')
  assert.match(notice, /compareSupplierAmount\(supplierAmount, total\)/)
  assert.doesNotMatch(notice, /subtotal/)
  const detail = read('src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx')
  assert.equal((detail.match(/invoice\.supplier_amount,\s+invoice\.total,/g) || []).length, 2)
  assert.match(detail, /supplierAmount=\{invoice\.supplier_amount\}\s+total=\{invoice\.total\}/)
  assert.doesNotMatch(detail, /supplierInvBeforeVatShort/)
  const page = read('src', 'screens', 'purchasing', 'SupplierInvoiceNewScreen.tsx')
  assert.match(page, /supplierAmount=\{typedAmount\}\s+total=\{totals\.total\}/)
  assert.deepEqual(plain(lib.compareSupplierAmount(null, 100)), { kind: 'none' })
  assert.deepEqual(plain(lib.compareSupplierAmount('100.00', 100)), { kind: 'equal' })
  assert.deepEqual(plain(lib.compareSupplierAmount(27200, 26000)), { kind: 'more', value: 1200 })
  assert.deepEqual(plain(lib.compareSupplierAmount(99.99, '100')), { kind: 'less', value: 0.01 })
  assert.equal(lib.formatAmount(1200), '1,200.00')
  assert.equal(lib.formatAmount(186123.09), '186,123.09')
})

test('the calls: the party\'s two arguments, a trimmed number, an emptied amount cleared', () => {
  const create = plain(
    lib.createSupplierInvoiceCall(
      { party: ID, invoice_number: ' 1198 ', invoice_date: '2026-12-01', supplier_amount: '27,200' },
      [ID2],
    ),
  )
  assert.deepEqual(create, {
    p_lessor_id: ID,
    p_owner_class: null,
    p_number: '1198',
    p_date: '2026-12-01',
    p_supplier_amount: 27200,
    p_month_ids: [ID2],
  })
  const byClass = plain(
    lib.createSupplierInvoiceCall(
      { party: 'class:takween', invoice_number: 'A', invoice_date: '2026-12-01', supplier_amount: '' },
      [ID2],
    ),
  )
  assert.equal(byClass.p_lessor_id, null)
  assert.equal(byClass.p_owner_class, 'takween')
  assert.equal(byClass.p_supplier_amount, null)
  const cleared = plain(
    lib.updateSupplierInvoiceCall(ID, { invoice_number: 'A', invoice_date: '2026-12-01', supplier_amount: '' }),
  )
  assert.equal(cleared.p_clear_supplier_amount, true)
  assert.equal(cleared.p_supplier_amount, null)
  const typed = plain(
    lib.updateSupplierInvoiceCall(ID, { invoice_number: 'A', invoice_date: '2026-12-01', supplier_amount: '10' }),
  )
  assert.equal(typed.p_clear_supplier_amount, false)
  assert.equal(typed.p_supplier_amount, 10)
  // The edit writes the header only when something changed.
  const stored = { invoice_number: 'A', invoice_date: '2026-12-01', supplier_amount: '10.00' }
  const same = { invoice_number: 'A ', invoice_date: '2026-12-01', supplier_amount: lib.amountText('10.00') }
  assert.equal(lib.headerChanged(stored, same), false)
  assert.equal(lib.headerChanged(stored, { ...same, supplier_amount: '' }), true)
  assert.equal(lib.headerChanged(stored, { ...same, invoice_number: 'B' }), true)
})

// --- Tokens --------------------------------------------------------------------------------

test('every token of the six writers and their helpers has a safe message', () => {
  const names = [
    'create_supplier_invoice',
    'update_supplier_invoice',
    'add_supplier_invoice_months',
    'remove_supplier_invoice_months',
    'delete_supplier_invoice',
    'set_supplier_invoice_file',
    'supplier_invoice_attach_months',
    'supplier_invoice_detach_months',
    'supplier_invoice_clean_amount',
  ]
  const raised = new Set(['purchasing_manage_required'])
  for (const name of names) for (const token of raisedIn(functionBody(MIGRATION, name))) raised.add(token)
  for (const token of raisedIn(functionBody(SALES_MIGRATION, 'sales_invoice_clean_number')))
    raised.add(token)
  assert.ok(raised.size >= 24, String(raised.size))
  for (const token of raised) assert.ok(lib.SUPPLIER_INVOICE_ERROR_MESSAGES[token], token)
  const message = (text, details) => lib.supplierInvoiceErrorMessage({ message: text, details })
  assert.equal(message('supplier_invoice_number_taken'), 'supplierInvErrNumberTaken')
  assert.equal(message('supplier_invoice_empty'), 'supplierInvErrEmpty')
  assert.equal(message('something raw'), 'supplierInvSaveFailed')
  assert.equal(lib.supplierInvoiceErrorMessage({ message: 'x', code: '42501' }), 'supplierInvErrManage')
  // A per-unit refusal names its month record in DETAIL.
  assert.equal(lib.refusedMonthId({ message: 'card_month_owned', details: ID }), ID)
  assert.equal(lib.refusedMonthId({ message: 'card_month_owned', details: 'text' }), null)
  // The stale ones reload the list.
  for (const token of lib.SUPPLIER_INVOICE_STALE_TOKENS)
    assert.ok(lib.SUPPLIER_INVOICE_ERROR_MESSAGES[token], token)
})

test('the form tokens land on their field', () => {
  const fieldOf = (text) =>
    lib.SUPPLIER_INVOICE_FIELD_RULES.find((rule) => text.includes(rule.match))?.field
  assert.equal(fieldOf('supplier_invoice_number_taken'), 'invoice_number')
  assert.equal(fieldOf('invalid_invoice_number'), 'invoice_number')
  assert.equal(fieldOf('invalid_invoice_date'), 'invoice_date')
  assert.equal(fieldOf('invalid_supplier_amount'), 'supplier_amount')
  assert.equal(fieldOf('supplier_invoice_internal_party'), 'party')
  assert.equal(fieldOf('invalid_lessor'), 'party')
  assert.equal(fieldOf('invalid_items'), 'rows')
  assert.equal(fieldOf('invalid_file'), 'file')
  assert.equal(fieldOf('card_month_owned'), undefined)
  for (const rule of lib.SUPPLIER_INVOICE_FIELD_RULES)
    assert.equal(lib.SUPPLIER_INVOICE_ERROR_MESSAGES[rule.match], rule.key, rule.match)
})

// --- Routes --------------------------------------------------------------------------------

test('the invoice page needs purchasing.view; the new page purchasing.manage too', () => {
  assert.equal(nav.routePageOf(['purchasing', 'invoices', 'new']), 'purchasing/invoices/new')
  assert.equal(nav.routePageOf(['purchasing', 'invoices', ID]), 'purchasing/invoices/:id')
  assert.equal(nav.routePageOf(['purchasing', 'invoices']), 'purchasing/invoices')
  const view = new Map([['purchasing.view', 'all']])
  const manage = new Map([['purchasing.view', 'all'], ['purchasing.manage', 'all']])
  assert.ok(nav.canOpenPage(view, 'purchasing/invoices/:id'))
  assert.equal(nav.canOpenPage(view, 'purchasing/invoices/new'), false)
  assert.ok(nav.canOpenPage(manage, 'purchasing/invoices/new'))
  assert.equal(nav.canOpenPage(new Map([['purchasing.manage', 'all']]), 'purchasing/invoices/new'), false)
  assert.equal(nav.canOpenPage(new Map(), 'purchasing/invoices/:id'), false)
  assert.equal(
    titles.tabTitle('purchasing/invoices/new', t, null),
    '[supplierInvNew] · [supplierInvoices]',
  )
  assert.equal(titles.tabTitle('purchasing/invoices/:id', t, '1198'), '1198 · [supplierInvoices]')
  const trail = read('src', 'lib', 'pageTrail.ts')
  // «الفواتير › فواتير الموردين › …» since 2026-12-13.
  assert.match(trail, /'purchasing\/invoices\/:id': \{\n\s+parents: \[INVOICES, \['supplierInvoices', '\/purchasing\/invoices'\]\],/)
  assert.match(trail, /'purchasing\/invoices\/new': \{\n\s+parents: \[INVOICES, \['supplierInvoices', '\/purchasing\/invoices'\]\],\n\s+name: 'supplierInvNew',/)
  assert.match(trail, /const INVOICES: Parent = \['navInvoices', '\/invoices'\]/)
  assert.equal(nav.navKeyOfPage('purchasing/invoices/new'), 'invoices')
  assert.equal(nav.navKeyOfPage('purchasing/invoices/:id'), 'invoices')
  assert.match(read('src', 'lib', 'backNavigation.ts'), /'\/purchasing\/invoices\/new',/)
  const app = read('src', 'App.tsx')
  assert.match(app, /page === 'purchasing\/invoices\/new' \? \(\s+<SupplierInvoiceNewScreen/)
  assert.match(app, /page === 'purchasing\/invoices\/:id' \? \(\s+<SupplierInvoiceDetail/)
  assert.match(app, /canCreate=\{shell\.pages\.has\('purchasing\/invoices\/new'\)\}/)
})

// --- The screens ---------------------------------------------------------------------------

test('the screens: server-side list, real links, gated writes, shared pieces, no raw colours', () => {
  for (const parts of NEW_FILES) assert.ok(exists(...parts), parts.join('/'))
  const data = read('src', 'lib', 'supplierInvoicesData.ts')
  assert.match(data, /from\('supplier_invoice_list'\)/)
  assert.match(data, /\.contains\('month_list', \[request\.monthStart\]\)/)
  assert.doesNotMatch(data, /select\('\*'\)/)
  for (const name of [
    'create_supplier_invoice',
    'update_supplier_invoice',
    'add_supplier_invoice_months',
    'remove_supplier_invoice_months',
    'delete_supplier_invoice',
    'set_supplier_invoice_file',
  ])
    assert.match(data, new RegExp(`'${name}'`), name)
  // The storage refusal is the sales one; a refused link removes the upload.
  assert.match(data, /isStorageSizeRefusal\(/)
  assert.match(data, /SUPPLIER_INVOICE_BUCKET = 'supplier-invoices'/)

  const list = read('src', 'components', 'supplierInvoices', 'SupplierInvoicesList.tsx')
  assert.match(list, /rowHref=\{\(row\) => supplierInvoicePath\(row\.id\)\}/)
  assert.match(list, /<ErrorState/)
  assert.match(list, /<DataListPagination/)

  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /<SupplierInvoicesList/)
  assert.match(screen, /<AppLink href=\{SUPPLIER_INVOICE_NEW_PATH\}>/)
  assert.match(screen, /supplierInvoiceNewHref\(\{/)
  // Mixed suppliers (or, since 2026-12-13, a ticked row waiting for its
  // additional amount): the register button is there but off.
  assert.match(
    screen,
    /actions\.register !== 'ok' \? \([\s\S]{0,400}?<Button variant="primary" disabled>/,
  )

  const created = read('src', 'screens', 'purchasing', 'SupplierInvoiceNewScreen.tsx')
  assert.match(created, /can\('purchasing\.manage'\)/)
  assert.match(created, /supplierInvoiceFormSchema/)
  assert.match(created, /mapDatabaseErrorToField</)
  assert.match(created, /\?upload=failed/)
  assert.match(created, /\?saved=1/)
  // Nothing is written on load: the only write is inside save().
  const effects = [...created.matchAll(/useEffect\(\(\) => \{[\s\S]*?\n {2}\}, \[/g)].map((match) => match[0])
  for (const effect of effects) assert.doesNotMatch(effect, /createSupplierInvoice|uploadSupplierInvoiceFile/)

  const detail = read('src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx')
  assert.match(detail, /const canManage = can\('purchasing\.manage'\)/)
  assert.match(detail, /const optionsMenu = canManage \?/)
  assert.match(detail, /useTabTitle\(/)
  assert.match(detail, /uploadFailed && !invoice\.file_path/)
  assert.match(detail, /<StatCard/)
  assert.match(detail, /<DescriptionList/)

  const dialogs = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx')
  assert.match(dialogs, /supplierInvoiceEditSchema/)
  assert.match(dialogs, /SUPPLIER_INVOICE_FIELD_RULES/)
  // Removing every unit is refused before the call (delete instead).
  assert.match(dialogs, /picked\.size >= lines\.length/)
  assert.match(read('src', 'lib', 'formValidation.ts'), /export const supplierInvoiceFormSchema = /)

  for (const parts of NEW_FILES) {
    const source = read(...parts)
    assert.doesNotMatch(
      source,
      /\b(gray|slate|zinc|neutral|emerald|green|amber|red|blue)-\d{2,3}\b|#[0-9a-fA-F]{3,6}\b|tracking-|uppercase/,
      parts.join('/'),
    )
  }
})

// --- Copy ----------------------------------------------------------------------------------

function stageBlocks() {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = []
  const pattern =
    /\/\/ supplier invoices, stage 2 \(0239\)\n([\s\S]*?)\/\/ end supplier invoices \(0239\)/g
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

test('the stage-2 copy: one Arabic and one English block, his words, no hamza-alif', () => {
  const blocks = stageBlocks()
  assert.equal(blocks.length, 2)
  const ar = blockEntries(blocks[0])
  const en = blockEntries(blocks[1])
  assert.ok(ar.size > 90)
  assert.deepEqual([...ar.keys()], [...en.keys()])
  // «تم التسليم» is his own wording (owner 2026-12-13, «اخر عمود يكون تم
  // التسليم»), kept as he wrote it: the one exception to the «^تم» rule.
  const HIS_TAMM = new Set(['supplierWaitDelivered'])
  for (const [key, value] of ar) {
    assert.doesNotMatch(value, /[أإآ]/, key)
    if (HIS_TAMM.has(key)) assert.match(value, /^تم التسليم/, key)
    else assert.doesNotMatch(value, /بنجاح|يرجى|حدث خطا|حدث خطأ|لم يتم|اضغط|انقر|^تم /, key)
  }
  assert.equal(ar.get('supplierInvNew'), 'فاتورة مورد جديدة')
  assert.equal(ar.get('supplierInvRegister'), 'تسجيل فاتورة المورد')
  assert.equal(ar.get('supplierInvTab'), 'الفواتير')
  // «مبلغ الفاتورة الاجمالي» is the total WITH VAT (owner 2026-12-14,
  // «مبلغ الفاتورة حسب المورد خليه الاجمالي مع الضريبة», then «خلي الـ label
  // مبلغ الفاتورة الاجمالي / وشيل الوصف من تحت»): that label, no hint.
  assert.equal(ar.get('supplierInvAmount'), 'مبلغ الفاتورة الاجمالي')
  assert.equal(en.get('supplierInvAmount'), 'Invoice total amount')
  assert.ok(!ar.has('supplierInvAmountHint') && !en.has('supplierInvAmountHint'))
  assert.doesNotMatch(read('src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx'), /supplierInvAmountHint/)
  // Owner 2026-12-14, «شيل كلمة اختياري»: the label alone, no «اختياري»
  // mark (the field itself stays optional).
  const dialogs = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx')
  assert.match(dialogs, /label=\{t\('supplierInvAmount'\)\}/)
  assert.doesNotMatch(dialogs, /salesInvoiceOptional/)
  assert.equal(ar.get('supplierInvIncVatShort'), 'شامل الضريبة')
  assert.ok(!ar.has('supplierInvBeforeVatShort'))
  // Invoice 000283: typed 11,499.84 against 10,000.00 + VAT 1,500.00.
  const c = lib.compareSupplierAmount('11499.84', '11500.00')
  assert.equal(c.kind, 'less')
  assert.equal(ar.get('supplierInvDiffLess').replace('{amount}', lib.formatAmount(c.value)), 'ينقص 0.16 عن المحسوب')
  assert.equal(ar.get('supplierInvAmountLess').replace('{amount}', lib.formatAmount(c.value)), 'مبلغ المورد ينقص 0.16 عن المحسوب. راجع الساعات او السعر.')
  assert.equal(ar.get('supplierInvStaysWaiting'), 'تبقى بانتظار فاتورة المورد')
  // Every key the stage-2 files and the lib use exists.
  const all = new Map([...blockEntries(read('src', 'i18n', 'translations.ts'))])
  const sources = [...NEW_FILES, ['src', 'lib', 'supplierInvoices.ts'], ['src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx']]
  for (const parts of sources)
    for (const match of read(...parts).matchAll(/'(supplierInv\w*)'/g))
      assert.ok(all.has(match[1]), `${parts.join('/')}: ${match[1]}`)
})
