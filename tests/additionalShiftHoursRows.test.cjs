// «ايجار الدوام الاضافي» on the hours page (owner 2026-12-09, migration
// 0235): the rows carry the contract's way («نسبة» / «مبلغ ثابت») and its
// fixed amount; the «الاضافي» field is open without the figure of the way
// too, with a warning under the row (owner 2026-12-29, 0308); the line under it shows the percentage or the amount; the estimate
// while typing mirrors card_month_additional_amount_due.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const code = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    out,
    {
      exports,
      Intl,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('operationsHours')
const LIB = code(read('src', 'lib', 'operationsHours.ts'))
const DATA = code(read('src', 'lib', 'operationsHoursData.ts'))
const ROW = code(
  read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx'),
)
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')

test('the row types carry the way and the fixed amount (0235)', () => {
  for (const type of ['HoursUnitRow', 'HoursSlotRow']) {
    const start = LIB.indexOf(`export interface ${type}`)
    assert.ok(start >= 0, type)
    const body = LIB.slice(start, LIB.indexOf('\n}', start))
    assert.match(body, /client_additional_mode: AdditionalShiftMode \| null/)
    assert.match(body, /client_additional_amount: number \| string \| null/)
  }
  assert.match(LIB, /export type AdditionalShiftMode = 'pct' \| 'amount'/)
})

test('the panel reads the two columns from sales_card_month_slots', () => {
  const select = DATA.match(/HOURS_SLOT_0225_SELECT =\s*'([^']+)'/)
  assert.ok(select, 'the select is a literal')
  const columns = select[1].split(',')
  assert.ok(columns.includes('client_additional_mode'))
  assert.ok(columns.includes('client_additional_amount'))
  assert.ok(columns.includes('client_additional_pct'))
  assert.equal(new Set(columns).size, columns.length, 'no column twice')
})

test('the extra has no price without the figure of the way', () => {
  const line = 'line-1'
  assert.equal(
    lib.slotExtraUnpricedReason({
      client_line_id: null,
      client_additional_pct: null,
      client_additional_mode: null,
      client_additional_amount: null,
    }),
    'no_contract',
  )
  // «نسبة»: as before.
  assert.equal(
    lib.slotExtraUnpricedReason({
      client_line_id: line,
      client_additional_pct: null,
      client_additional_mode: 'pct',
      client_additional_amount: null,
    }),
    'no_rate',
  )
  assert.equal(
    lib.slotExtraUnpricedReason({
      client_line_id: line,
      client_additional_pct: '70',
      client_additional_mode: 'pct',
      client_additional_amount: null,
    }),
    null,
  )
  // «مبلغ ثابت»: the amount, never the percentage.
  assert.equal(
    lib.slotExtraUnpricedReason({
      client_line_id: line,
      client_additional_pct: null,
      client_additional_mode: 'amount',
      client_additional_amount: null,
    }),
    'no_rate',
  )
  assert.equal(
    lib.slotExtraUnpricedReason({
      client_line_id: line,
      client_additional_pct: null,
      client_additional_mode: 'amount',
      client_additional_amount: '20000',
    }),
    null,
  )
  assert.doesNotMatch(LIB, /'no_pct'/)
  assert.doesNotMatch(ROW, /'no_pct'/)
})

test('the estimate of a fixed amount mirrors card_month_additional_amount_due', () => {
  // The worked example (standard hours 260): rent 29,000 / month, amount
  // 20,000, 40 additional hours → 20,000 × 40 ÷ 260.
  assert.equal(
    lib.estimateAdditionalAmountDue(20000, 'month', 40, 260, null),
    3076.92,
  )
  // The percentage way is unchanged: 24,000 × 40 ÷ 260 × 70%.
  assert.equal(lib.estimateAdditionalDue(24000, 'month', 40, 260, 70), 2584.62)
  // The checks of migration 0235.
  assert.equal(lib.estimateAdditionalAmountDue(100, 'hour', 10, 260, null), 1000)
  assert.equal(lib.estimateAdditionalAmountDue(2600, 'month', 26, 260, null), 260)
  assert.equal(lib.estimateAdditionalAmountDue(300, 'day', null, 260, 2), 600)
  assert.equal(lib.estimateAdditionalAmountDue(null, 'hour', 0, 260, null), 0)
  assert.equal(lib.estimateAdditionalAmountDue(100, 'day', 5, 260, null), 0)
  assert.equal(lib.estimateAdditionalAmountDue(null, 'hour', 3, 260, null), null)
  // A week unit counts days ÷ 7.
  assert.equal(lib.estimateAdditionalAmountDue(7000, 'week', null, 260, 3), 3000)
})

test('the row uses the way: the estimate, the line under the field', () => {
  assert.match(ROW, /const byAmount = slotAdditionalByAmount\(row\)/)
  assert.match(
    ROW,
    /extraDue = byAmount\s*\?\s*estimateAdditionalAmountDue\(\s*extraAmount,\s*priceUnit,\s*takesDays \? null : typedExtra,\s*std,\s*takesDays \? typedExtra : null,\s*\)\s*:\s*estimateAdditionalDue\(price, priceUnit, typedExtra, std, pct\)/,
  )
  // «ليل · 70%» or «ليل · 20,000 ﷼» with the shared price component.
  assert.match(
    ROW,
    /\{t\('opsHubNight'\)\} ·\{' '\}\s*\{byAmount \? \(\s*<SalePrice value=\{extraAmount\} \/>\s*\) : \(\s*<bdi dir="ltr">\{formatHoursAmount\(row\.client_additional_pct\)\}%<\/bdi>\s*\)\}/,
  )
  assert.match(ROW, /\{t\('opsHubNoPct'\)\}/)
  assert.match(ROW, /t\('opsHubExtraWaits'\)/)
})

test('the save error of either detail maps to the same message', () => {
  for (const detail of ['no_contract', 'no_pct', 'no_amount'])
    assert.equal(
      lib.hoursHubErrorMessage({
        message: 'additional_shift_pct_missing',
        details: detail,
      }),
      'opsHubErrPctMissing',
    )
})

test('an extra without a price is typed and saved, with a warning under the row (0308)', () => {
  const row = {
    card_id: 'c1',
    client_line_id: null,
    client_additional_pct: null,
    client_additional_mode: null,
    client_additional_amount: null,
    card_rate_unit: 'month',
    recorded: true,
    status: 'under_review',
    display_status: 'under_review',
    hours: '200',
    days: null,
    additional_hours: '12',
    additional_days: null,
    note: null,
    pending_note: null,
  }
  // The stored figure, then a typed one; none without an extra above 0.
  assert.equal(lib.slotExtraUnpriced(row, lib.initialDraft(row)), true)
  assert.equal(lib.slotExtraUnpriced(row, { extra: '5' }), true)
  for (const extra of ['', ' ', '0', 'x'])
    assert.equal(lib.slotExtraUnpriced(row, { extra }), false, extra)
  assert.equal(
    lib.slotExtraUnpriced(
      { ...row, client_line_id: 'l', client_additional_mode: 'pct', client_additional_pct: '70' },
      { extra: '5' },
    ),
    false,
  )
  assert.equal(
    lib.slotExtraUnpriced({ ...row, display_status: 'invoiced' }, { extra: '5' }),
    false,
  )
  // The save carries the corrected figure.
  const item = lib.slotSaveItem(row, { basic: '200', extra: '8', note: '' })
  assert.equal(item.additional_hours, 8)
  // The field closes for the permission, the invoice and a running save only.
  assert.match(ROW, /const disabled = !canManage \|\| locked \|\| busy\n/)
  assert.match(ROW, /const value = extra \? draft\.extra : draft\.basic/)
  // One warning after both layouts (the wide row and the phone card).
  const warning = ROW.indexOf("{t('opsHubExtraUnpriced')}")
  assert.ok(warning > ROW.indexOf('{phoneNote}\n'))
  assert.match(ROW, /\{extraUnpriced && \(\s*<div\s*id=\{unpricedId\}\s*className="[^"]*bg-warning-soft[^"]*text-warning"/)
})

test('the keys the row uses exist in both languages', () => {
  for (const key of ['opsHubNoPct', 'opsHubExtraWaits', 'opsHubExtraUnpriced', 'opsHubErrPctMissing', 'opsHubNight'])
    assert.equal(
      (TRANSLATIONS.match(new RegExp(`\\b${key}:`, 'g')) ?? []).length,
      2,
      key,
    )
})
