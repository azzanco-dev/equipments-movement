// «الكمية التعاقدية» shows its unit: the pure helpers of
// src/lib/rentalContracts.ts and the places that type or show the quantity.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib() {
  const code = ts.transpileModule(read('src', 'lib', 'rentalContracts.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    Intl,
    Number,
    Math,
    Date,
    URLSearchParams,
    parseInt,
    require() {
      return {
        cardPriceState: () => null,
      }
    },
  })
  return exports
}
const lib = loadLib()
const ar = (n, u) => lib.contractQuantityText(n, u, 'ar')

test('contractQuantityText: Arabic agreement for every unit', () => {
  const table = {
    month: [
      'شهر واحد',
      'شهران',
      '3 اشهر',
      '10 اشهر',
      '11 شهرا',
      '45 شهرا',
      '100 شهر',
      '500 شهر',
    ],
    week: [
      'اسبوع واحد',
      'اسبوعان',
      '3 اسابيع',
      '10 اسابيع',
      '11 اسبوعا',
      '45 اسبوعا',
      '100 اسبوع',
      '500 اسبوع',
    ],
    day: [
      'يوم واحد',
      'يومان',
      '3 ايام',
      '10 ايام',
      '11 يوما',
      '45 يوما',
      '100 يوم',
      '500 يوم',
    ],
    hour: [
      'ساعة واحدة',
      'ساعتان',
      '3 ساعات',
      '10 ساعات',
      '11 ساعة',
      '45 ساعة',
      '100 ساعة',
      '500 ساعة',
    ],
  }
  const numbers = [1, 2, 3, 10, 11, 45, 100, 500]
  for (const [unit, expected] of Object.entries(table))
    numbers.forEach((n, i) =>
      assert.equal(ar(n, unit), expected[i], `${n} ${unit}`),
    )
})

test('contractQuantityText: decimal, string, empty and English', () => {
  assert.equal(ar(2.5, 'month'), '2.5 شهر')
  assert.equal(ar('500', 'hour'), '500 ساعة')
  assert.equal(ar(null, 'month'), null)
  assert.equal(ar(undefined, 'day'), null)
  assert.equal(lib.contractQuantityText(1, 'month', 'en'), '1 month')
  assert.equal(lib.contractQuantityText(3, 'month', 'en'), '3 months')
  assert.equal(lib.contractQuantityText(500, 'hour', 'en'), '500 hours')
})

test('contractQuantityUnitWord: the plain word', () => {
  assert.equal(lib.contractQuantityUnitWord('hour', 'ar'), 'ساعة')
  assert.equal(lib.contractQuantityUnitWord('day', 'ar'), 'يوم')
  assert.equal(lib.contractQuantityUnitWord('week', 'ar'), 'اسبوع')
  assert.equal(lib.contractQuantityUnitWord('month', 'ar'), 'شهر')
  assert.equal(lib.contractQuantityUnitWord('month', 'en'), 'month')
})

test('the quantity fields show the unit word and no unit select exists', () => {
  for (const f of [
    'LinkCardsToContractDialog',
    'AddContractCardsDialog',
    'EditClientPoLineDialog',
  ])
    assert.match(
      read('src', 'components', 'sales', `${f}.tsx`),
      /contractQuantityUnitWord\(/,
      f,
    )
  assert.match(
    read('src', 'components', 'sales', 'QuantityCell.tsx'),
    /contractQuantityText\(/,
  )
})
