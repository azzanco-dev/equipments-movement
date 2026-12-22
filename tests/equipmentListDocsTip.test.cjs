const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Owner 2026-12-22: «توسع الtooltip حق المستندات, عشان يستوعب النصوص الي
// داخله». The documents tooltip of the equipment list was 15rem (240 px) inside
// the shared bubble's 256 px cap and cut «الاستمارة او البطاقة الجمركية»
// beside its state. It is 22rem now, the cap lifted for it alone and kept
// inside a phone screen; every other tooltip keeps 256 px.

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

test('the shared Tooltip keeps 256 px unless a tooltip opts in', () => {
  const src = read('src/components/ui/Tooltip.tsx')
  assert.match(src, /maxWidthClassName\?: string/)
  assert.match(src, /maxWidthClassName = 'max-w-64'/)
  assert.doesNotMatch(src, /'max-w-64 px-2\.5/)
})

test('the documents tooltip of the list is wider, never wider than a phone', () => {
  const rows = read('src/components/equipment/list/EquipmentListRows.tsx')
  assert.match(rows, /maxWidthClassName="max-w-\[min\(24rem,calc\(100vw-2rem\)\)\]"/)
  const tip = read('src/components/equipmentDocuments/DocsRing.tsx')
  const body = tip.slice(tip.indexOf('export function DocsTip'))
  assert.match(body, /className="w-\[22rem\] max-w-full space-y-1"/)
  assert.doesNotMatch(body, /w-60/)
  // a long name wraps on a phone instead of being cut
  assert.match(body, /<span className="min-w-0 break-words">\{row\.document_type_name\}<\/span>/)
  assert.doesNotMatch(body, /className="truncate">\{row\.document_type_name\}/)
})
