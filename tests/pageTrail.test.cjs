const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-11-07: «نبغى نضبط ازرار الرجوع الي عندنا كلها» then «ونضيف
// breadcrumbs», approved on /ui-kit «المسار وازرار الرجوع» as variant «ب»
// (the trail with a small back button before it).

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const load = (...parts) => {
  const code = ts.transpileModule(read(...parts), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, Object, Array, JSON })
  return exports
}
const back = load('src', 'lib', 'backNavigation.ts')
const trail = load('src', 'lib', 'pageTrail.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const visit = (urls) => {
  let stack = []
  urls.forEach((url, index) => {
    stack = back.nextTrail(stack, url, index === 0 ? 'first' : 'push')
  })
  return stack
}

test('the trail: push, back, a query change and a fresh start', () => {
  const list = '/purchasing/orders?filters=draft&page=3'
  let stack = visit([list, '/purchasing/p1'])
  assert.deepEqual(
    plain(stack.map((entry) => entry.url)),
    [list, '/purchasing/p1'],
  )
  // back to the list (the browser's back): the page before is popped
  stack = back.nextTrail(stack, list, 'pop')
  assert.deepEqual(plain(stack), [
    { url: list, path: '/purchasing/orders', merged: false },
  ])
  // a filter change on the same page replaces its entry
  stack = back.nextTrail(stack, '/purchasing/orders?page=4', 'push')
  assert.deepEqual(plain(stack), [
    { url: '/purchasing/orders?page=4', path: '/purchasing/orders', merged: true },
  ])
  // a reload keeps the trail, a new tab or an outside link starts over
  const two = visit(['/equipment', '/equipment/e1'])
  assert.equal(back.nextTrail(two, '/equipment/e1', 'first').length, 2)
  assert.deepEqual(
    plain(back.nextTrail(two, '/users/u1', 'first')),
    [{ url: '/users/u1', path: '/users/u1', merged: false }],
  )
  // bounded
  const many = visit(Array.from({ length: 80 }, (_, i) => `/movements/m${i}`))
  assert.equal(many.length, back.BACK_TRAIL_MAX)
})

test('back: the page before, else the parent list with its last filters', () => {
  // came from the PO page: the browser's back
  assert.deepEqual(
    plain(back.planBack(visit(['/purchasing/p1', '/equipment/e1']), '/equipment')),
    { kind: 'history' },
  )
  // opened directly: the parent list
  assert.deepEqual(plain(back.planBack(visit(['/equipment/e1']), '/equipment?q=A2')), {
    kind: 'push',
    url: '/equipment?q=A2',
  })
  // the page changed its own query after it was entered: straight to the
  // page before (the browser may hold extra entries for this page)
  const merged = back.nextTrail(
    visit(['/settings', '/settings/roles']),
    '/settings/roles?role=admin',
    'push',
  )
  assert.deepEqual(plain(back.planBack(merged, '/settings')), {
    kind: 'push',
    url: '/settings',
  })
  assert.equal(back.backTargetPath(visit(['/logs?q=1', '/movements/m1']), '/logs'), '/logs')
  assert.equal(back.backTargetPath(visit(['/movements/m1']), '/logs'), '/logs')
  assert.equal(
    back.backTargetPath(visit(['/purchasing/p1', '/equipment/e1']), '/equipment'),
    '/purchasing/p1',
  )
})

test('the last URL of each list, newest last, bounded', () => {
  let urls = {}
  urls = back.nextLastUrls(urls, '/equipment?q=A')
  urls = back.nextLastUrls(urls, '/logs')
  urls = back.nextLastUrls(urls, '/equipment?q=B')
  assert.deepEqual(plain(urls), { '/logs': '/logs', '/equipment': '/equipment?q=B' })
  assert.equal(back.rememberedUrl(urls, '/equipment'), '/equipment?q=B')
  assert.equal(back.rememberedUrl(urls, '/drivers'), '/drivers')
  for (let i = 0; i < 150; i += 1) urls = back.nextLastUrls(urls, `/p${i}`)
  assert.equal(Object.keys(urls).length, back.LAST_URLS_MAX)
})

test('the crumbs of every page with a trail', () => {
  const t = (key) => `<${key}>`
  const labels = (page, record, options) =>
    plain(trail.pageTrail(page, t, record, options).crumbs.map((c) => [c.label, c.href ?? null]))
  assert.deepEqual(labels('purchasing/:id', 'PO-2026110001'), [
    ['<purchasing>', '/purchasing'],
    ['<supplierPos>', '/purchasing/orders'],
    ['PO-2026110001', null],
  ])
  // A card hangs under «العمليات والتشغيل › كروت المعدات» (2026-12-06; it
  // was «المبيعات › اسعار المعدات»), and its back falls to the cards page.
  assert.deepEqual(labels('sales/cards/:id', 'A291'), [
    ['<navOperations>', '/operations'],
    ['<operationsTabCards>', '/operations/cards'],
    ['A291', null],
  ])
  assert.equal(
    trail.pageTrail('sales/cards/:id', t, 'A291').parentPath,
    '/operations/cards',
  )
  assert.deepEqual(labels('equipment/:id', null), [
    ['<equipment>', '/equipment'],
    ['', null],
  ])
  assert.deepEqual(labels('movements/:id', 'A291 دخول', { fieldHome: true }), [
    ['<dashboard>', '/dashboard'],
    ['A291 دخول', null],
  ])
  assert.deepEqual(labels('movements/new', null, { movementType: 'exit' }), [
    ['<navLogs>', '/logs'],
    ['<registerExit>', null],
  ])
  assert.deepEqual(labels('settings/banks', null), [
    ['<settings>', '/settings'],
    ['<banks>', null],
  ])
  // a parent the shell does not open is plain text
  assert.deepEqual(
    labels('purchasing/:id', 'PO-1', { opens: (p) => p !== '/purchasing/orders' })[1],
    ['<supplierPos>', null],
  )
  const spec = trail.pageTrail('users/:id', t, 'خالد')
  assert.equal(spec.parentPath, '/users')
  assert.equal(spec.parentLabel, '<users>')
  for (const page of ['dashboard', 'logs', 'equipment', 'purchasing/orders'])
    assert.equal(trail.pageTrail(page, t, null), null, page)
})

// Owner 2026-11-11 («ازرار الرجوع مازالت فيها مشاكل … ابغاها ترجعني للصفحة الي
// قبل بنفس الفلاتر فقط»): the router remounts the app on every path change,
// so the trail never held more than one page and back always went to the
// parent list. A visit is now told apart by how it happened.
test('the trail tells a link, the browser back and our back button apart', () => {
  const list = '/purchasing/orders?filters=draft'
  const urls = (stack) => plain(stack.map((entry) => entry.url))
  // PO → unit → the same PO again through a link: three pages, not a "back"
  let stack = visit(['/purchasing/p1', '/equipment/e1', '/purchasing/p1'])
  assert.deepEqual(urls(stack), ['/purchasing/p1', '/equipment/e1', '/purchasing/p1'])
  assert.deepEqual(plain(back.planBack(stack, '/purchasing/orders')), { kind: 'history' })
  // the browser's back from there returns to the unit, then to the PO
  stack = back.nextTrail(stack, '/equipment/e1', 'pop')
  assert.deepEqual(urls(stack), ['/purchasing/p1', '/equipment/e1'])
  stack = back.nextTrail(stack, '/purchasing/p1', 'pop')
  assert.deepEqual(urls(stack), ['/purchasing/p1'])
  // the browser's forward appends again
  stack = back.nextTrail(stack, '/equipment/e1', 'pop')
  assert.deepEqual(urls(stack), ['/purchasing/p1', '/equipment/e1'])

  // a list that changed its filters, then a detail: back is the browser's
  // back, and the list returns with the URL it last had
  stack = visit([list, '/purchasing/orders?filters=approved', '/purchasing/p1'])
  assert.deepEqual(urls(stack), ['/purchasing/orders?filters=approved', '/purchasing/p1'])
  assert.deepEqual(plain(back.planBack(stack, '/purchasing/orders')), { kind: 'history' })
  stack = back.nextTrail(stack, '/purchasing/orders?filters=approved', 'pop')
  assert.deepEqual(plain(stack), [
    { url: '/purchasing/orders?filters=approved', path: '/purchasing/orders', merged: true },
  ])
  // the browser's back lands on an EARLIER entry of that list (it pushed its
  // own query): still that page, with the URL the browser shows
  stack = visit([list, '/purchasing/orders?view=orders', '/purchasing/p1'])
  stack = back.nextTrail(stack, list, 'pop')
  assert.deepEqual(plain(stack), [{ url: list, path: '/purchasing/orders', merged: true }])
  // the page on top steps through its own entries
  stack = visit(['/logs', '/settings/roles', '/settings/roles?role=admin'])
  stack = back.nextTrail(stack, '/settings/roles', 'pop')
  assert.deepEqual(urls(stack), ['/logs', '/settings/roles'])
  assert.equal(stack[1].merged, true)

  // our button pushing the page before: that page is on top again
  stack = visit(['/logs?q=A3', '/settings/roles', '/settings/roles?role=admin'])
  assert.deepEqual(plain(back.planBack(stack, '/settings')), { kind: 'push', url: '/logs?q=A3' })
  stack = back.nextTrail(stack, '/logs?q=A3', 'back')
  assert.deepEqual(urls(stack), ['/logs?q=A3'])
  // our button with no page before: the parent list starts the trail
  stack = back.nextTrail(visit(['/equipment/e1']), '/equipment?q=A2', 'back')
  assert.deepEqual(urls(stack), ['/equipment?q=A2'])
})

test('back never returns to the movement form', () => {
  // home → the form → the saved movement: back is the home, by a push (the
  // browser's own back would reopen the form)
  let stack = visit(['/dashboard', '/movements/new?type=entry', '/movements/m1'])
  assert.equal(back.isTransientPath('/movements/new'), true)
  assert.equal(back.isTransientPath('/movements/m1'), false)
  assert.deepEqual(plain(back.planBack(stack, '/logs')), { kind: 'push', url: '/dashboard' })
  assert.equal(back.backTargetPath(stack, '/logs'), '/dashboard')
  stack = back.nextTrail(stack, '/dashboard', 'back')
  assert.deepEqual(plain(stack.map((entry) => entry.url)), ['/dashboard'])
  // the form opened directly: the parent list
  stack = visit(['/movements/new?type=exit', '/movements/m2'])
  assert.deepEqual(plain(back.planBack(stack, '/logs?q=1')), { kind: 'push', url: '/logs?q=1' })
  assert.equal(back.backTargetPath(stack, '/logs'), '/logs')
})

test('the first render of the tab is kept by the module, not by the app', () => {
  const lib = read('src', 'lib', 'backNavigation.ts')
  assert.match(lib, /\nlet firstVisit = true\n/)
  assert.match(lib, /window\.addEventListener\('popstate', \(\) => \{\n\s+poppedUrl = locationUrl\(\)/)
  assert.match(lib, /export function recordCurrentVisit\(url: string\): TrailEntry\[\]/)
  const app = read('src', 'App.tsx')
  // The router remounts the app on every path change: a ref would reset.
  assert.doesNotMatch(app, /firstVisitRef/)
  assert.match(app, /noteBackPush\(plan\.url\)\n\s+router\.push\(plan\.url\)/)
})

test('App feeds the trail and every detail page uses the back rule', () => {
  const app = read('src', 'App.tsx')
  assert.match(app, /setNavTrail\(recordCurrentVisit\(currentUrl\)\)/)
  assert.match(app, /<PageTrailProvider value=\{trailValue\}>/)
  for (const fallback of ['/equipment', '/operations/cards', '/purchasing/orders', '/drivers', '/users'])
    assert.ok(app.includes(`onBack={goBackTo('${fallback}')}`), fallback)
  // 2026-12-06: a rental contract goes back to the contracts view.
  assert.ok(app.includes('onBack={goBackTo(RENTAL_CONTRACTS_LIST_HREF)}'))
  assert.doesNotMatch(app, /onBack=\{\(\) => router\.(push|back)/)
  for (const file of [
    ['src', 'screens', 'EquipmentDetail.tsx'],
    ['src', 'screens', 'purchasing', 'SupplierPoDetail.tsx'],
    ['src', 'screens', 'sales', 'ClientPoDetail.tsx'],
    ['src', 'screens', 'sales', 'EquipmentCardDetail.tsx'],
    ['src', 'screens', 'UserDetail.tsx'],
  ]) {
    const source = read(...file)
    assert.match(source, /<PageTrailBar\b/, file.join('/'))
    assert.doesNotMatch(source, /<BackButton onClick=\{onBack\}/, file.join('/'))
  }
  // unsaved changes are asked about before a crumb leaves too
  assert.match(read('src', 'screens', 'UserDetail.tsx'), /confirmLeave=\{confirmLeave\}/)
  assert.match(read('src', 'components', 'roles', 'RolesSettings.tsx'), /confirmLeave=\{confirmDiscard\}/)
  // the settings sub-pages go back by the rule too
  const settings = read('src', 'screens', 'AdminSettings.tsx')
  // (0199: the quotation terms page is the fifth; 0212: the assignments
  // page the sixth; 0216: the document types page the seventh.)
  assert.equal(settings.split('onBack={backToSettings}').length - 1, 7)
  // the header renders the trail, never the bare back button
  const header = read('src', 'components', 'ui', 'PageHeader.tsx')
  assert.match(header, /<PageTrailBar\s+onBack=\{onBack\}/)
})

test('the trail look: a small back button, real links, one line on a phone', () => {
  const bar = read('src', 'components', 'ui', 'PageTrail.tsx')
  assert.match(bar, /hidden min-w-0 items-center gap-2 md:flex/)
  assert.match(bar, /inline-flex h-10 items-center gap-1\.5[^"]*md:hidden/)
  assert.match(bar, /<AppLink\s+href=\{crumb\.href\}/)
  assert.match(bar, /aria-current="page"/)
  assert.match(bar, /aria-label=\{t\('breadcrumbLabel'\)\}/)
  const kit = read('src', 'screens', 'UiKit.tsx')
  assert.match(kit, /id: 'breadcrumbs',[\s\S]*?status: 'approved'/)
})
