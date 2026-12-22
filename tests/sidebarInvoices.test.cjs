// Owner 2026-12-13: «طيب سوي تاب جديدة, الفواتير, وتحتها فواتير المبيعات
// وفواتير الموردين».
// - ONE parent «الفواتير» under «المالية», after «المبيعات» and before
//   «الاقساط», with «فواتير المبيعات» then «فواتير الموردين» (the precedent
//   of «العملاء», 2026-12-05: a parent whose children keep their own URLs and
//   permission keys; no migration, no new permission).
// - The two pages left «المبيعات» and «المشتريات»; their URLs, gates and
//   landings do not change.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const nav = loadLib('navPermissions')
const groups = loadLib('navGroups')
const trail = loadLib('pageTrail')
const titles = loadLib('pageTitle')
const ready = (entries) => ({
  status: 'ready',
  permissions: entries instanceof Map ? entries : new Map(entries),
})
const t = (key) => `<${key}>`
const grouped = (state) =>
  plain(
    groups
      .groupNavItems(nav.visibleNavItems(state))
      .map((group) => [group.key, group.items.map((item) => item.key)]),
  )

test('the parent: two children in his order, each on its own gate', () => {
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'invoices')
  assert.deepEqual(plain(entry), {
    key: 'invoices',
    requires: [{ key: 'sales.view' }, { key: 'purchasing.view' }],
    children: [
      { key: 'sales/invoices', requires: [{ key: 'sales.view' }] },
      { key: 'purchasing/invoices', requires: [{ key: 'purchasing.view' }] },
    ],
  })
  // Listed once: neither «المبيعات» nor «المشتريات» lists them any more.
  for (const key of ['sales', 'purchasing']) {
    const children = nav.NAV_ENTRIES.find((item) => item.key === key).children
    assert.ok(!children.some((child) => child.key.endsWith('/invoices')), key)
  }
  // «المالية»: المشتريات, المبيعات, الفواتير, الاقساط, and since 0276
  // «مديونيات العملاء».
  const finance = groups.NAV_GROUPS.find((group) => group.key === 'finance')
  assert.deepEqual(plain(finance.items), [
    'purchasing',
    'sales',
    'invoices',
    'installments',
    'receivables',
  ])
})

test('a reader sees «الفواتير» with the children his keys open', () => {
  // purchasing.view alone: «فواتير الموردين» only.
  const purchasing = ready([['purchasing.view', 'all']])
  assert.deepEqual(plain(nav.visibleNavItems(purchasing)), [
    { key: 'purchasing', children: ['purchasing/orders', 'purchasing/units'] },
    { key: 'invoices', children: ['purchasing/invoices'] },
  ])
  assert.deepEqual(grouped(purchasing), [['finance', ['purchasing', 'invoices']]])
  const purchasingPlan = nav.planShell(purchasing)
  assert.ok(purchasingPlan.pages.has('invoices'))
  assert.ok(purchasingPlan.pages.has('purchasing/invoices'))
  assert.ok(!purchasingPlan.pages.has('sales/invoices'))
  // sales.view alone: «فواتير المبيعات» only.
  const sales = ready([['sales.view', 'all']])
  const salesMenu = plain(nav.visibleNavItems(sales))
  assert.deepEqual(
    salesMenu.find((item) => item.key === 'invoices'),
    { key: 'invoices', children: ['sales/invoices'] },
  )
  assert.deepEqual(
    salesMenu.find((item) => item.key === 'sales'),
    { key: 'sales', children: ['sales/quotations'] },
  )
  // Both: the two, sales first.
  const both = ready([
    ['sales.view', 'all'],
    ['purchasing.view', 'all'],
  ])
  assert.deepEqual(
    plain(nav.visibleNavItems(both)).find((item) => item.key === 'invoices'),
    { key: 'invoices', children: ['sales/invoices', 'purchasing/invoices'] },
  )
  assert.deepEqual(grouped(both), [
    ['operations', ['operations']],
    ['finance', ['purchasing', 'sales', 'invoices']],
  ])
  // Neither key: no parent.
  const other = ready([['equipment.read', 'all']])
  assert.ok(!plain(nav.visibleNavItems(other)).some((item) => item.key === 'invoices'))
  assert.ok(!nav.planShell(other).pages.has('invoices'))
})

test('no landing changes: the entry sits between `purchasing` and `sales`', () => {
  const keys = nav.NAV_ENTRIES.map((item) => item.key)
  assert.equal(keys.indexOf('invoices'), keys.indexOf('purchasing') + 1)
  assert.equal(keys.indexOf('sales'), keys.indexOf('invoices') + 1)
  assert.equal(nav.planShell(ready([['purchasing.view', 'all']])).landing, 'purchasing/orders')
  // sales.view alone still lands on «فواتير المبيعات», listed first since 0236.
  assert.equal(nav.planShell(ready([['sales.view', 'all']])).landing, 'sales/invoices')
  assert.equal(
    nav.planShell(
      ready([
        ['sales.view', 'all'],
        ['purchasing.view', 'all'],
      ]),
    ).landing,
    'purchasing/orders',
  )
})

test('the URLs do not change; the sidebar marks «الفواتير» on every invoice page', () => {
  for (const [segments, page] of [
    [['sales', 'invoices'], 'sales/invoices'],
    [['sales', 'invoices', 'new'], 'sales/invoices/new'],
    [['sales', 'invoices', 'x1'], 'sales/invoices/:id'],
    [['purchasing', 'invoices'], 'purchasing/invoices'],
    [['purchasing', 'invoices', 'new'], 'purchasing/invoices/new'],
    [['purchasing', 'invoices', 'x1'], 'purchasing/invoices/:id'],
  ]) {
    assert.equal(nav.routePageOf(segments), page)
    assert.equal(nav.navKeyOfPage(page), 'invoices', page)
  }
  // /invoices opens its first page, as /clients opens «الشركات».
  assert.equal(nav.routePageOf(['invoices']), 'sales/invoices')
  // The other pages of the two sections stay where they were.
  assert.equal(nav.navKeyOfPage('purchasing/orders'), 'purchasing')
  assert.equal(nav.navKeyOfPage('purchasing/:id'), 'purchasing')
  assert.equal(nav.navKeyOfPage('sales/quotations'), 'sales')
  // The sidebar's child link is the child key (Layout.tsx: `/${child.key}`),
  // so each child opens and marks its own list.
  assert.match(read('src', 'components', 'Layout.tsx'), /href=\{`\/\$\{child\.key\}`\}/)
})

test('the trail and the tab titles say «الفواتير»', () => {
  assert.equal(titles.tabTitle('sales/invoices', t, null), '<salesInvoices> · <navInvoices>')
  assert.equal(
    titles.tabTitle('purchasing/invoices', t, null),
    '<supplierInvoices> · <navInvoices>',
  )
  assert.equal(titles.tabTitle('sales/invoices/:id', t, 'INV-1'), 'INV-1 · <salesInvoices>')
  assert.equal(titles.tabTitle('purchasing/invoices/:id', t, '1198'), '1198 · <supplierInvoices>')
  for (const [page, list, label, name] of [
    ['sales/invoices/:id', '/sales/invoices', '<salesInvoices>', 'INV-1'],
    ['sales/invoices/new', '/sales/invoices', '<salesInvoices>', '<salesInvoiceNew>'],
    ['purchasing/invoices/:id', '/purchasing/invoices', '<supplierInvoices>', '1198'],
    ['purchasing/invoices/new', '/purchasing/invoices', '<supplierInvoices>', '<supplierInvNew>'],
  ]) {
    const result = plain(trail.pageTrail(page, t, name.startsWith('<') ? null : name))
    assert.deepEqual(result.crumbs, [
      { label: '<navInvoices>', href: '/invoices' },
      { label, href: list },
      { label: name },
    ])
    assert.equal(result.parentPath, list)
  }
  // A shell that does not open /invoices (it opens «فواتير المبيعات»)
  // shows the parent crumb as plain text.
  const opens = (target) => target !== '/invoices'
  const result = plain(trail.pageTrail('purchasing/invoices/:id', t, '1198', { opens }))
  assert.equal(result.crumbs[0].href, undefined)
})

test('the label and icon, Arabic and English together, no hamza on alif', () => {
  const app = read('src', 'App.tsx')
  assert.match(app, /invoices: \{ label: 'navInvoices', icon: <FileStack size=\{18\} \/> \}/)
  assert.match(app, /'sales\/invoices': 'salesInvoices',/)
  assert.match(app, /'purchasing\/invoices': 'supplierInvoices',/)
  const translations = read('src', 'i18n', 'translations.ts')
  assert.deepEqual(
    [...translations.matchAll(/\n {4}navInvoices: '([^']*)'/g)].map((match) => match[1]),
    ['الفواتير', 'Invoices'],
  )
  assert.doesNotMatch('الفواتير', /[أإآ]/)
})
