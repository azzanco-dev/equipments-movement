// «ساعات التشغيل» first version (2026-12-06): the route mounts the screen, the
// save sends only changed rows in one call, no money, the translation blocks.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

const screen = read('src', 'screens', 'operations', 'OperationsHoursScreen.tsx')
const list = read('src', 'components', 'operations', 'HoursUnitsList.tsx')
const strip = (code) => code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

test('the first hours screen is kept in its own file, no longer mounted', () => {
  // Since 0225 was applied (2026-12-07) the hours route loads the hub
  // (`OperationsHoursHubScreen`, tests/operationsHoursHub.test.cjs); this
  // first version stays in the code until the owner has tried the hub.
  const app = read('src', 'App.tsx')
  assert.doesNotMatch(
    app,
    /import\('@\/screens\/operations\/OperationsHoursScreen'\)/,
  )
  assert.match(app, /\{page === 'operations\/hours' && <OperationsHoursScreen \/>\}/)
  assert.doesNotMatch(
    read('src', 'screens', 'operations', 'OperationsScreen.tsx'),
    /OperationsHoursScreen/,
  )
  assert.match(screen, /<ToastProvider>[\s\S]*<HoursScreen \/>/)
})

test('the save is one recordEquipmentCardMonths call with the changed rows only', () => {
  const code = strip(screen)
  assert.equal((code.match(/recordEquipmentCardMonths\(/g) ?? []).length, 1)
  assert.match(code, /recordEquipmentCardMonths\(month, items\)/)
  assert.match(code, /const items: CardMonthBatchItem\[\] = changed\.map/)
  assert.match(code, /!row\.recorded \|\|\s+Number\(row\.hours\) !== hours/)
  assert.match(code, /if \(!canManage \|\| !changed\.length \|\| invalid\.length\) return/)
  assert.match(code, /cardMonthFormMessage\(result\.error\)/)
  assert.match(code, /beforeunload/)
  assert.match(code, /can\('sales\.view'\)/)
  assert.match(code, /can\('sales\.manage'\)/)
})

test('no money on the page', () => {
  for (const code of [strip(screen), strip(list)]) {
    assert.doesNotMatch(code, /SalePrice|RiyalSign|CardMonthDue|margin|client_price|supplier_price|client_due|supplier_due/i)
  }
})

test('logical utilities and tokens only', () => {
  for (const code of [strip(screen), strip(list)]) {
    assert.doesNotMatch(code, /\b(?:ml|mr|pl|pr|left|right)-\d|text-(left|right)\b/)
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,6}\b|\b(?:gray|emerald|red|green|amber|blue)-\d{2,3}/)
  }
})

test('the two translation blocks exist and the Arabic one has no hamza letters', () => {
  const src = read('src', 'i18n', 'translations.ts')
  const blocks = [
    ...src.matchAll(
      /\/\/ operations-hours \(2026-12-06\)\n([\s\S]*?)\/\/ end operations-hours/g,
    ),
  ]
  assert.equal(blocks.length, 2)
  assert.ok(src.indexOf('// end rental-contracts-readside') < src.indexOf('// operations-hours (2026-12-06)'))
  assert.doesNotMatch(blocks[0][1], /[أإآ]/)
  assert.match(blocks[0][1], /opsHoursSaved: 'حُفظت ساعات \{units\}'/)
  for (const block of blocks)
    for (const key of ['opsHoursHeadState', 'opsHoursSave', 'opsHoursUnsaved', 'opsHoursSaved', 'opsHoursNote'])
      assert.match(block[1], new RegExp(`\n? *${key}:`))
  assert.doesNotMatch(blocks[0][1], /بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر/)
})
