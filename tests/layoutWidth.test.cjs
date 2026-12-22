const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

// Owner 2026-12-22 («السايد بار يجي اقصى اليمين ملاصق للحافة والمحتوى الي
// يسار يتوسع»): the header and the frame under it span the whole window. It
// replaces the 1700 px centred frame of 2026-11-08 («خليه 1700»).
test('the header and the content frame span the whole window', () => {
  const layout = read('src/components/Layout.tsx')
  assert.ok(!/max-w-\[\d+px\]/.test(layout), 'no fixed maximum width')
  assert.ok(!layout.includes('mx-auto'), 'nothing is centred in the shell')
  assert.ok(layout.includes('<div className="flex h-16 items-stretch">'))
  assert.ok(
    /<div className="flex">\s*\{\/\* Sidebar — desktop \*\/\}/.test(layout),
  )
  // The sidebar is the first child of the frame (the start edge) and the
  // content takes the room left.
  assert.ok(layout.includes('<main className="flex-1 min-w-0'))
})

// /ui-kit is its own page outside the shell and keeps its 1700 px width.
test('/ui-kit keeps its own maximum width', () => {
  const uiKit = read('src/screens/UiKit.tsx')
  assert.ok(uiKit.includes('max-w-[1700px]'))
  assert.ok(!uiKit.includes('max-w-[1400px]'))
})
