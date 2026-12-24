const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// «نظرة عامة» of «مديونيات العملاء», owner 2026-12-24: «في نظرة عامة خلي حسب
// العميل جنب اعمار الديون, والفواتير حسب الشهر تحت».
const SRC = fs
  .readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'receivables', 'ReceivablesOverviewTab.tsx'),
    'utf8',
  )
  .replace(/\r\n/g, '\n')

test('«حسب العميل» sits beside «اعمار الديون», two thirds and one third', () => {
  const grid = SRC.indexOf('<div className="grid gap-3 xl:grid-cols-3">')
  assert.ok(grid > 0)
  const gridEnd = SRC.indexOf('\n      </div>\n', grid)
  const inside = SRC.slice(grid, gridEnd)
  const client = inside.indexOf("title={t('rcvByClientTitle')}")
  const ages = inside.indexOf("title={t('rcvAgesTitle')}")
  assert.ok(client > 0 && ages > client, 'the clients card first, the ages card after it')
  assert.match(inside, /<Card className="space-y-2 xl:col-span-2">\s+<SectionHeader\s+as="h2"\s+title=\{t\('rcvByClientTitle'\)\}/)
  assert.ok(!inside.includes("t('rcvMonthsTitle')"), 'the months are not in that row')
})

test('«الفواتير حسب الشهر» takes the full width under them', () => {
  const grid = SRC.indexOf('<div className="grid gap-3 xl:grid-cols-3">')
  const gridEnd = SRC.indexOf('\n      </div>\n', grid)
  const after = SRC.slice(gridEnd)
  assert.match(after, /<Card className="space-y-3">\s+<SectionHeader\s+as="h2"\s+title=\{t\('rcvMonthsTitle'\)\}/)
  assert.ok(!after.includes('xl:col-span-2'))
  // The figure cards and «اقدم المديونيات» stay above.
  assert.ok(SRC.indexOf("t('rcvOldestTitle')") < grid)
})
