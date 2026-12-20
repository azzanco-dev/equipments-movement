const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Owner 2026-12-20, «في صفحة فواتير الموردين تحديدا عمود الساعات خلي الساعات
// bold واذا سويت hover عليها تعطيني tip بتاريخ تقييد الساعة». Static checks.

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8')
const SCREEN = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
const DATA = read('src', 'lib', 'supplierInvoicesData.ts')
const I18N = read('src', 'i18n', 'translations.ts')

test('the dates come from the hours records, a hundred ids per read', () => {
  assert.match(DATA, /export async function fetchCardMonthsRecordedAt\(/)
  assert.match(DATA, /\.from\('equipment_card_months'\)\s*\.select\('id, created_at'\)/)
  assert.match(DATA, /\.in\('id', ids\.slice\(from, from \+ 100\)\)/)
  assert.match(DATA, /unwrapRows</)
})

test('the page reads them for the rows on screen; a failure drops the tooltip only', () => {
  assert.match(SCREEN, /fetchCardMonthsRecordedAt\(ids, controller\.signal\)/)
  assert.match(SCREEN, /row\.card_month_id \? \[row\.card_month_id\] : \[\]/)
  assert.match(SCREEN, /\}, \[rows\]\)/)
})

test('the hours are bold with the recorded day in a tooltip', () => {
  assert.match(SCREEN, /className="whitespace-nowrap font-bold"/)
  assert.match(SCREEN, /t\('supplierDuesHoursRecordedOn'\)\.replace\(\s*'\{date\}',\s*formatDate\(savedAt\),?\s*\)/)
  const ar = I18N.match(/supplierDuesHoursRecordedOn: '([^']+)'/g)
  assert.equal(ar.length, 2, 'Arabic and English')
  assert.match(I18N, /supplierDuesHoursRecordedOn: 'تاريخ تقييد الساعات: \{date\}'/)
  assert.doesNotMatch(ar[0], /[أإآ]/)
})
