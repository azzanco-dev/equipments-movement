// «عقود التاجير» package F (2026-12-06): the page wrapper, its route, the
// sidebar child, the four URLs that open it, the trail, the tab titles, the
// back fallback, and the old pages that are gone (static source checks plus the
// pure modules loaded for real).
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
      parseInt,
      Object,
      Array,
      JSON,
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

const nav = loadLibModule('navPermissions')
const rental = loadLibModule('rentalContracts')
const trail = loadLibModule('pageTrail')
const title = loadLibModule('pageTitle')

const app = read('src', 'App.tsx')
const screen = read('src', 'screens', 'sales', 'RentalContractsScreen.tsx')
const translations = read('src', 'i18n', 'translations.ts')
const t = (key) => `<${key}>`

// --- The page wrapper ----------------------------------------------------------------

test('the page wrapper: a header, a segmented switch of two views, only the active view mounted', () => {
  assert.match(screen, /export function RentalContractsScreen/)
  assert.match(screen, /<PageHeader title=\{t\('clientPos'\)\} \/>/)
  // No page-level action button (the contracts view has its own).
  assert.doesNotMatch(screen, /actions=/)
  // The switch of the purchasing page: shared Tabs, segmented, the monochrome
  // active trigger, the same view-filter label.
  assert.match(screen, /<TabsList variant="segmented" aria-label=\{t\('poUnitsViewFilter'\)\}>/)
  assert.match(screen, /className=\{PRIMARY_ACTIVE_TRIGGER\}/)
  assert.match(screen, /const VIEWS: RentalView\[\] = \['units', 'contracts'\]/)
  // The view comes from the URL rule of the foundation; the switch writes it
  // without a full navigation.
  assert.match(screen, /resolveRentalContractsView\(pathname, \(name\) => params\.get\(name\)\)/)
  assert.match(screen, /withRentalContractsView\(pathname, params\.toString\(\), next\)/)
  assert.match(screen, /window\.history\.replaceState\(/)
  // Only the active view is mounted.
  assert.match(screen, /\{view === 'units' \? \(\s+<RentalUnitsView/)
  assert.match(screen, /<RentalContractsView onSelectContract=\{onSelectContract\} \/>/)
  assert.match(screen, /onOpenSupplierPo=\{onOpenSupplierPo\}/)
  assert.match(screen, /onOpenCard=\{onOpenCard\}/)
  // Plain alif, logical utilities, no palette.
  assert.doesNotMatch(screen, /[أإآ]/)
  assert.doesNotMatch(screen, /\b(?:ml|mr|pl|pr|left|right)-\d|\b(?:bg|text|border)-(?:gray|zinc|slate|red|green|amber|blue)-\d/)
})

test('the two view labels: the units one is the purchasing key, «حسب العقود» is a new key in both languages inside its marker block', () => {
  assert.match(translations, /^    poUnitsViewUnits: 'حسب المعدات',$/m)
  assert.match(translations, /^    clientPos: 'عقود التاجير',$/m)
  assert.match(translations, /^    clientPos: 'Rental contracts',$/m)
  const blocks = [
    ...translations.matchAll(
      /\/\/ rental-contracts-nav \(2026-12-06\)\n([\s\S]*?)\/\/ end rental-contracts-nav/g,
    ),
  ].map((m) => m[1])
  assert.equal(blocks.length, 2)
  assert.match(blocks[0], /^ {4}rentalViewContracts: 'حسب العقود',$/m)
  assert.match(blocks[1], /^ {4}rentalViewContracts: 'By contract',$/m)
  assert.doesNotMatch(blocks[0], /[أإآ]/)
})

// --- Route, sidebar and the four URLs -------------------------------------------------

test('App: the page key operations/contracts renders the wrapper, lazily; the two old pages are gone', () => {
  assert.match(
    app,
    /const RentalContractsScreen = dynamic\(\s+\(\) =>\s+import\('@\/screens\/sales\/RentalContractsScreen'\)\.then\(\s+\(module\) => module\.RentalContractsScreen,/,
  )
  assert.match(app, /'operations\/contracts': 'clientPos',/)
  assert.match(
    app,
    /page === 'operations\/contracts' && \(\s+<RentalContractsScreen/,
  )
  assert.doesNotMatch(app, /'sales\/contracts'/)
  // The supplier PO page opens only when the shell opens it.
  assert.match(
    app,
    /<RentalContractsScreen[\s\S]*?onOpenSupplierPo=\{\s+shell\.pages\.has\('purchasing\/:id'\)\s+\? \(id\) => router\.push\(`\/purchasing\/\$\{id\}`\)\s+: undefined\s+\}[\s\S]*?onSelectContract=\{\(id\) => router\.push\(rentalContractHref\(id\)\)\}/,
  )
  assert.doesNotMatch(app, /sales\/prices|sales\/orders|CardPricesScreen|ClientPosListScreen/)
  // The hidden month pages and the card page stay.
  assert.match(app, /page === 'sales\/timesheets' && \(/)
  assert.match(app, /page === 'sales\/months' && \(/)
  assert.match(app, /page === 'sales\/cards\/:id' \? \(/)
  assert.match(app, /page === 'sales\/quotations' && \(/)
})

// 2026-12-07 (owner «خل عقود التاجير تحت العمليات والتشغيل»).
test('the sidebar: «عقود التاجير» under «العمليات والتشغيل», between the cards and the hours; «المبيعات» lists «عروض الاسعار»', () => {
  const operations = nav.NAV_ENTRIES.find((item) => item.key === 'operations')
  assert.deepEqual(
    plain(operations.children.map((child) => [child.key, Boolean(child.hidden)])),
    [
      ['operations/cards', false],
      ['operations/contracts', false],
      ['operations/hours', false],
      // 2026-12-21: «استخراج كروت الساعات» (0266) last, on its own key.
      ['timesheet-extract', false],
    ],
  )
  const entry = nav.NAV_ENTRIES.find((item) => item.key === 'sales')
  assert.deepEqual(
    plain(entry.children.map((child) => [child.key, Boolean(child.hidden)])),
    [
      // «فواتير المبيعات» (0236) moved to «الفواتير» on 2026-12-13.
      ['sales/quotations', false],
      ['sales/timesheets', true],
      ['sales/months', true],
    ],
  )
  for (const child of entry.children)
    assert.deepEqual(plain(child.requires), [{ key: 'sales.view' }])
  assert.deepEqual(plain(nav.pageGate('operations/contracts')), [
    { key: 'sales.view' },
  ])
  // The old key is no page: fail closed.
  assert.deepEqual(plain(nav.pageGate('sales/contracts')), [{ key: '' }])
  // The label of the child is the existing key.
  assert.match(app, /'operations\/contracts': 'clientPos',/)
  // Fail closed: nothing without the key, and the old keys are no pages.
  const none = nav.planShell({
    status: 'ready',
    permissions: new Map([['purchasing.view', 'all']]),
  })
  assert.ok(!none.pages.has('operations/contracts'))
  assert.deepEqual(plain(nav.pageGate('sales/orders')), [{ key: '' }])
  assert.deepEqual(plain(nav.pageGate('sales/prices')), [{ key: '' }])
  const plan = nav.planShell({
    status: 'ready',
    permissions: new Map([['sales.view', 'all']]),
  })
  // The landing of a sales.view reader is the first listed page of
  // «المبيعات» («فواتير المبيعات» since 0236).
  assert.equal(plan.landing, 'sales/invoices')
  assert.ok(plan.pages.has('operations/contracts'))
  assert.ok(!plan.pages.has('sales/contracts'))
  assert.ok(!plan.pages.has('sales/orders'))
  assert.ok(!plan.pages.has('sales/prices'))
})

test('/operations/contracts and its three old URLs open operations/contracts; /sales opens the quotations; the others as before', () => {
  assert.equal(nav.routePageOf(['sales']), 'sales/quotations')
  for (const segments of [
    ['operations', 'contracts'],
    ['sales', 'orders'],
    ['sales', 'prices'],
    ['sales', 'contracts'],
  ])
    assert.equal(
      nav.routePageOf(segments),
      'operations/contracts',
      segments.join('/'),
    )
  // The same four paths the foundation lists.
  assert.deepEqual(plain(rental.RENTAL_CONTRACTS_PATHS), [
    '/operations/contracts',
    '/sales/contracts',
    '/sales/orders',
    '/sales/prices',
  ])
  for (const href of rental.RENTAL_CONTRACTS_PATHS)
    assert.equal(
      nav.routePageOf(href.split('/').filter(Boolean)),
      'operations/contracts',
      href,
    )
  assert.equal(nav.routePageOf(['sales', 'cards']), 'operations/cards')
  assert.equal(nav.routePageOf(['sales', 'cards', 'c1']), 'sales/cards/:id')
  assert.equal(nav.routePageOf(['sales', 'timesheets']), 'sales/timesheets')
  assert.equal(nav.routePageOf(['sales', 'months']), 'sales/months')
  assert.equal(nav.routePageOf(['sales', 'quotations']), 'sales/quotations')
  assert.equal(nav.routePageOf(['sales', 'quotations', 'q1']), 'sales/quotations/:id')
  assert.equal(nav.routePageOf(['sales', 'p1']), 'sales/:id')
  // The sidebar marks the section on the page and on a contract.
  assert.equal(nav.navKeyOfPage('operations/contracts'), 'operations')
  assert.equal(nav.navKeyOfPage('sales/:id'), 'operations')
  // The view rule of the URL (the old orders path opens the contracts view).
  const get = (query) => (name) => new URLSearchParams(query).get(name)
  assert.equal(
    rental.resolveRentalContractsView('/operations/contracts', get('')),
    'units',
  )
  assert.equal(rental.resolveRentalContractsView('/sales/contracts', get('')), 'units')
  assert.equal(rental.resolveRentalContractsView('/sales/prices', get('')), 'units')
  assert.equal(rental.resolveRentalContractsView('/sales/orders', get('')), 'contracts')
  assert.equal(
    rental.resolveRentalContractsView('/sales/contracts', get('view=contracts')),
    'contracts',
  )
})

// --- Trail, titles, back ---------------------------------------------------------------

test('a contract page: trail «العمليات والتشغيل › عقود التاجير › رقم»; titles; the back fallback is the contracts view', () => {
  const crumbs = trail.pageTrail('sales/:id', t, 'PO-77')
  assert.deepEqual(plain(crumbs.crumbs), [
    { label: '<navOperations>', href: '/operations' },
    { label: '<clientPos>', href: rental.RENTAL_CONTRACTS_LIST_HREF },
    { label: 'PO-77' },
  ])
  assert.equal(crumbs.parentPath, rental.RENTAL_CONTRACTS_LIST_HREF)
  // pageTrail.ts writes the href out (no runtime import): it must equal the
  // foundation's constant.
  assert.equal(
    rental.RENTAL_CONTRACTS_LIST_HREF,
    '/operations/contracts?view=contracts',
  )
  assert.match(
    read('src', 'lib', 'pageTrail.ts'),
    /'\/operations\/contracts\?view=contracts'/,
  )
  assert.doesNotMatch(read('src', 'lib', 'pageTrail.ts'), /\/sales\/orders/)
  // Tab titles: the page and a contract.
  assert.equal(
    title.tabTitle('operations/contracts', t, null),
    '<clientPos> · <navOperations>',
  )
  assert.equal(title.tabTitle('sales/:id', t, 'PO-77'), 'PO-77 · <clientPos>')
  assert.equal(title.tabTitle('sales/:id', t, null), '<clientPos> · <tabAppName>')
  const titles = read('src', 'lib', 'pageTitle.ts')
  assert.doesNotMatch(titles, /'sales\/(prices|orders)'/)
  // The back button of the contract page.
  assert.ok(app.includes('onBack={goBackTo(RENTAL_CONTRACTS_LIST_HREF)}'))
  assert.doesNotMatch(app, /goBackTo\('\/sales\/orders'\)/)
  assert.match(
    app,
    /import \{\s+RENTAL_CONTRACTS_LIST_HREF,\s+rentalContractHref,\s+\} from '@\/lib\/rentalContracts'/,
  )
})

// --- The deleted pages ----------------------------------------------------------------------

test('the old prices and PO pages are deleted and nothing imports them', () => {
  const gone = [
    ['src', 'screens', 'sales', 'CardPricesScreen.tsx'],
    ['src', 'lib', 'cardPricesList.ts'],
    ['src', 'screens', 'sales', 'ClientPosListScreen.tsx'],
    ['src', 'screens', 'sales', 'ClientPoUnitsList.tsx'],
    ['src', 'components', 'sales', 'CreateClientPoDialog.tsx'],
    ['src', 'components', 'sales', 'AddClientPoEquipmentDialog.tsx'],
    ['src', 'components', 'sales', 'ClientPoLineFields.tsx'],
  ]
  for (const parts of gone) assert.equal(exists(...parts), false, parts.join('/'))
  const names = gone.map((parts) => parts[parts.length - 1].replace(/\.tsx?$/, ''))
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) return walk(file)
      return /\.(tsx?)$/.test(entry.name) ? [file] : []
    })
  for (const file of [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'app'))]) {
    const source = fs.readFileSync(file, 'utf8')
    for (const name of names)
      assert.doesNotMatch(
        source,
        new RegExp(`from '@/(?:screens/sales|components/sales|lib)/${name}'|import\\('@/(?:screens/sales|components/sales|lib)/${name}'\\)`),
        `${path.relative(ROOT, file)} imports ${name}`,
      )
  }
  // Their list configs and the dead data wrappers are gone too.
  const configs = read('src', 'lib', 'listConfigs.ts')
  assert.doesNotMatch(
    configs,
    /export const (?:cardPricesListConfig|clientPosListConfig|clientPoUnitsListConfig)\b/,
  )
  const data = read('src', 'lib', 'salesData.ts')
  assert.doesNotMatch(
    data,
    /export (?:async )?function (?:createClientPo|addClientPoEquipment|setEquipmentCardClientPrice|fetchRecentSiteVisits|equipmentAtClientProjectOptionLoader)\b|CARD_PRICES_SELECT|SALES_PO_UNITS_SELECT/,
  )
  // No link in the program still names the two old URLs.
  for (const dir of ['components', 'lib', 'screens'])
    for (const file of walk(path.join(ROOT, 'src', dir))) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/')
      if (rel.includes('/ui-kit/') || rel === 'src/lib/rentalContracts.ts') continue
      assert.doesNotMatch(
        fs.readFileSync(file, 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ''),
        /\/sales\/(?:orders|prices)\b/,
        rel,
      )
    }
})
