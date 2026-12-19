const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// Arrow keys between the figure fields of the foremen's «ساعات التشغيل»
// (owner 2026-12-19, «خلي التنقل بين الحقول بالاسهم, يمين يسار فوق تحت»).
const ROOT = path.join(__dirname, '..')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

function load() {
  const file = path.join(ROOT, 'src', 'lib', 'hoursGridNav.ts')
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'es2020' },
  }).outputText
  vm.runInNewContext(code, { exports }, { filename: file })
  return exports
}
const { gridMove, gridStep, caretAtEdge, caretEdgeFor, isGridKey } = load()
const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b)

const open = () => true
const move = (from, key, extra = {}) =>
  gridMove({ from, key, rowCount: 4, colCount: 2, rtl: true, isEnabled: open, ...extra })

test('only the four arrows are grid keys', () => {
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) assert.ok(isGridKey(key))
  for (const key of ['Enter', 'Tab', 'Home', 'a']) assert.ok(!isGridKey(key))
})

test('in an RTL page Right goes back in reading order and Left forward', () => {
  same(gridStep('ArrowRight', true), [0, -1])
  same(gridStep('ArrowLeft', true), [0, 1])
  same(move({ row: 1, col: 1 }, 'ArrowRight'), { row: 1, col: 0 })
  same(move({ row: 1, col: 0 }, 'ArrowLeft'), { row: 1, col: 1 })
})

test('in an LTR page Right goes forward', () => {
  same(move({ row: 1, col: 0 }, 'ArrowRight', { rtl: false }), { row: 1, col: 1 })
  same(move({ row: 1, col: 1 }, 'ArrowLeft', { rtl: false }), { row: 1, col: 0 })
})

test('Up and Down keep the column', () => {
  same(move({ row: 1, col: 1 }, 'ArrowDown'), { row: 2, col: 1 })
  same(move({ row: 1, col: 1 }, 'ArrowUp'), { row: 0, col: 1 })
})

test('nothing past the first row, the last row or the row ends, and no wrapping', () => {
  assert.equal(move({ row: 0, col: 0 }, 'ArrowUp'), null)
  assert.equal(move({ row: 3, col: 1 }, 'ArrowDown'), null)
  assert.equal(move({ row: 2, col: 0 }, 'ArrowRight'), null)
  assert.equal(move({ row: 2, col: 1 }, 'ArrowLeft'), null)
})

test('locked fields are passed over in the direction of the key', () => {
  const isEnabled = ({ row, col }) => !(row === 2 && col === 1) && !(row === 1 && col === 0)
  same(move({ row: 1, col: 1 }, 'ArrowDown', { isEnabled }), { row: 3, col: 1 })
  same(move({ row: 3, col: 1 }, 'ArrowUp', { isEnabled }), { row: 1, col: 1 })
  // The neighbour in the row is locked and there is nothing beyond it.
  assert.equal(move({ row: 1, col: 1 }, 'ArrowRight', { isEnabled }), null)
  // Only locked rows ahead.
  assert.equal(move({ row: 1, col: 1 }, 'ArrowDown', { isEnabled: ({ row }) => row < 2 }), null)
})

test('the edge a horizontal arrow leaves through follows the text direction', () => {
  assert.equal(caretEdgeFor('ArrowLeft', false), 'start')
  assert.equal(caretEdgeFor('ArrowRight', false), 'end')
  assert.equal(caretEdgeFor('ArrowLeft', true), 'end')
  assert.equal(caretEdgeFor('ArrowRight', true), 'start')
})

test('a horizontal arrow leaves only from the edge, a part selected keeps it', () => {
  const at = (start, end, length = 5) => ({ start, end, length })
  assert.ok(caretAtEdge(at(0, 0), 'start'))
  assert.ok(!caretAtEdge(at(0, 0), 'end'))
  assert.ok(caretAtEdge(at(5, 5), 'end'))
  assert.ok(!caretAtEdge(at(5, 5), 'start'))
  assert.ok(!caretAtEdge(at(2, 2), 'start'))
  assert.ok(!caretAtEdge(at(2, 2), 'end'))
  // A part of the text selected: the arrow collapses it first.
  assert.ok(!caretAtEdge(at(0, 3), 'start'))
  assert.ok(!caretAtEdge(at(2, 5), 'end'))
  // All of it selected (the field was reached by an arrow): leaves either way.
  assert.ok(caretAtEdge(at(0, 5), 'start'))
  assert.ok(caretAtEdge(at(0, 5), 'end'))
  // Empty field.
  assert.ok(caretAtEdge(at(0, 0, 0), 'start'))
  assert.ok(caretAtEdge(at(0, 0, 0), 'end'))
})

test('the screen wires the grid and floats the send bar', () => {
  const screen = read('src/screens/operations/ForemanHoursScreen.tsx')
  assert.match(screen, /from '@\/lib\/hoursGridNav'/)
  // The cards and the table both carry the handler, every figure its cell.
  assert.equal((screen.match(/onKeyDown=\{onHoursGridKeyDown\}/g) ?? []).length, 2)
  assert.match(screen, /data-hours-row=\{row\}/)
  assert.match(screen, /data-hours-col=\{col\}/)
  // Up / Down never change the number; focus lands with the content selected.
  assert.match(screen, /event\.preventDefault\(\)/)
  assert.match(screen, /next\.select\(\)/)
  // The note's editor (a portal inside the list) is not a grid field.
  assert.match(screen, /input\.dataset\.hoursRow === undefined/)
  // The send bar: fixed on a phone, sticky at the bottom from md, never static.
  assert.match(screen, /fixed inset-x-0 bottom-0[^"]*md:sticky md:bottom-3/)
  assert.doesNotMatch(screen, /md:static/)
  assert.match(screen, /safe-area-inset-bottom/)
})
