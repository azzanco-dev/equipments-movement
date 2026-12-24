const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-24, on the receivables company page: «ابغى لما تضغط مشروع
// يبقى السكرول مكانه ماينط فوق». A link may ask to keep the page where it is
// scrolled; every other navigation still opens a page at its top.
const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load() {
  const file = path.join(ROOT, 'src', 'lib', 'keepScroll.ts')
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'es2020' },
  }).outputText
  vm.runInNewContext(code, { exports, Math }, { filename: file })
  return exports
}

/** A window that records where it was scrolled to. */
function fakeWindow(scrollY) {
  const listeners = new Map()
  const timers = []
  const win = {
    scrollY,
    calls: [],
    document: { body: {} },
    scrollTo({ top }) {
      win.calls.push(top)
      win.scrollY = top
    },
    setTimeout(fn) {
      timers.push(fn)
      return timers.length
    },
    clearTimeout() {},
    addEventListener(name, fn) {
      listeners.set(name, fn)
    },
    removeEventListener(name) {
      listeners.delete(name)
    },
    listeners,
    timers,
  }
  return win
}

test('the kept position is for the path the link opens, read more than once', () => {
  const { keepScrollFor, keptScrollOf } = load()
  keepScrollFor('/receivables/c1/p2?x=1#top', 640, 1000)
  // React's strict mode runs the effect twice: the second read still has it.
  assert.equal(keptScrollOf('/receivables/c1/p2', 1100), 640)
  assert.equal(keptScrollOf('/receivables/c1/p2', 1200), 640)
})

test('any other navigation goes to the top and drops the kept position', () => {
  const { keepScrollFor, keptScrollOf } = load()
  assert.equal(keptScrollOf('/receivables/c1/p2', 0), null)
  keepScrollFor('/receivables/c1/p2', 640, 1000)
  assert.equal(keptScrollOf('/equipment', 1100), null)
  // Coming back to that path later is a plain navigation again.
  assert.equal(keptScrollOf('/receivables/c1/p2', 1200), null)
})

test('a kept position that never landed in time is dropped', () => {
  const { keepScrollFor, keptScrollOf, KEEP_SCROLL_MAX_AGE_MS } = load()
  keepScrollFor('/receivables/c1/p2', 640, 1000)
  assert.equal(keptScrollOf('/receivables/c1/p2', 1001 + KEEP_SCROLL_MAX_AGE_MS), null)
  assert.equal(keptScrollOf('/receivables/c1/p2', 1100), null)
})

test('a negative position is kept as the top', () => {
  const { keepScrollFor, keptScrollOf } = load()
  keepScrollFor('/receivables/c1/p2', -20, 0)
  assert.equal(keptScrollOf('/receivables/c1/p2', 1), 0)
})

test('holdScroll puts the window back and lets go on a gesture', () => {
  const { holdScroll } = load()
  const win = fakeWindow(0)
  const release = holdScroll(640, win)
  assert.deepEqual(win.calls, [640])
  assert.ok(win.listeners.has('wheel') && win.listeners.has('touchstart'))
  assert.equal(win.timers.length, 1)
  // The user scrolls: nothing holds the page any more.
  win.listeners.get('wheel')()
  assert.equal(win.listeners.size, 0)
  release()
  assert.deepEqual(win.calls, [640])
})

test('holdScroll leaves a window that is already there alone', () => {
  const { holdScroll } = load()
  const win = fakeWindow(640)
  holdScroll(640, win)
  assert.deepEqual(win.calls, [])
  win.timers[0]()
  assert.equal(win.listeners.size, 0)
})

test('AppLink keepScroll remembers the position and tells the router not to scroll', () => {
  const link = read('src', 'components', 'ui', 'AppLink.tsx')
  assert.match(link, /keepScroll\?: boolean/)
  assert.match(
    link,
    /else if \(keepScroll\) \{\n\s+keepScrollFor\(href, window\.scrollY, Date\.now\(\)\)\n\s+router\.push\(href, \{ scroll: false \}\)/,
  )
  // A link without it navigates as before.
  assert.match(link, /\} else router\.push\(href\)\n/)
})

test('App opens a page at its top unless the link kept the position', () => {
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /const top = keptScrollOf\(pathname, Date\.now\(\)\)\n\s+if \(top === null\) \{\n\s+window\.scrollTo\(\{ top: 0, left: 0, behavior: 'instant' \}\)\n\s+return\n\s+\}\n\s+return holdScroll\(top\)\n\s+\}, \[pathname\]\)/,
  )
})

test('choosing a project of a receivables company keeps the page where it is', () => {
  const screen = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
  assert.match(
    screen,
    /href=\{receivableAccountPath\(line\.company_id, line\.project_id\)\}\n\s+keepScroll\n/,
  )
  // Only that link: the others on the page open another page.
  assert.equal(screen.match(/\n\s+keepScroll\n/g).length, 1)
})
