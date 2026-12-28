// «مبلغ الرصيد كتابة» of «مصادقة حساب» (owner 2026-12-26: «مافي اداة في النت؟»,
// «خلها بالهمزات»): the library `to-words` (ar-SA) wrapped in «فقط … لا غير»,
// with the tanween written on the alif and «هللة» without tanween, as the
// approved sheet (Figma 630:6523). One case per line of the table the lead
// asked for, plus the halala and compound cases.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const SOURCE = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'tafqeet.ts'), 'utf8')

function load() {
  const out = ts.transpileModule(SOURCE, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(out, {
    exports,
    Math,
    require(request) {
      if (request === 'to-words/ar-SA') return require('to-words/ar-SA')
      if (request === 'to-words/en-SA') return require('to-words/en-SA')
      throw new Error(`Unexpected runtime import: ${request}`)
    },
  })
  return exports
}

const { amountInWordsAr, amountInWordsEn, tidyTafqeet } = load()

const CASES = [
  [0.05, 'خمس هللات'],
  [1, 'ريال واحد'],
  [2, 'ريالان'],
  [3, 'ثلاثة ريالات'],
  [10, 'عشرة ريالات'],
  [11, 'أحد عشر ريالاً'],
  [12, 'اثنا عشر ريالاً'],
  [100, 'مائة ريال'],
  [200, 'مائتا ريال'],
  [1000, 'ألف ريال'],
  [2000, 'ألفا ريال'],
  [3000, 'ثلاثة آلاف ريال'],
  [11000, 'أحد عشر ألف ريال'],
  [100000, 'مائة ألف ريال'],
  [1000000, 'مليون ريال'],
  [2000000, 'مليونا ريال'],
  [103949.67, 'مائة وثلاثة آلاف وتسعمائة وتسعة وأربعون ريالاً وسبع وستون هللة'],
  [1320710.25, 'مليون وثلاثمائة وعشرون ألفاً وسبعمائة وعشرة ريالات وخمس وعشرون هللة'],
  [5000, 'خمسة آلاف ريال'],
  [0.5, 'خمسون هللة'],
  [999999.99, 'تسعمائة وتسعة وتسعون ألفاً وتسعمائة وتسعة وتسعون ريالاً وتسع وتسعون هللة'],
  // Halalas alone, the dual, 11 feminine, riyals and halalas together.
  [0.01, 'هللة واحدة'],
  [0.02, 'هللتان'],
  [0.11, 'إحدى عشرة هللة'],
  [1.01, 'ريال واحد وهللة واحدة'],
  // The hundreds before «و», the millions plural.
  [250000, 'مائتان وخمسون ألف ريال'],
  [3000000, 'ثلاثة ملايين ريال'],
]

for (const [amount, words] of CASES) {
  test(`${amount} in words`, () => {
    assert.equal(amountInWordsAr(amount), `فقط ${words} لا غير`)
  })
}

test('the approved sheet reads the same words for its example', () => {
  assert.equal(
    amountInWordsAr(103949.67),
    'فقط مائة وثلاثة آلاف وتسعمائة وتسعة وأربعون ريالاً وسبع وستون هللة لا غير',
  )
})

// The English line under the Arabic (owner 2026-12-28): the library's Saudi
// English locale, closed with «Only».
const CASES_EN = [
  [0.05, 'Five Halalas Only'],
  [1, 'One Riyal Only'],
  [2, 'Two Riyals Only'],
  [1.01, 'One Riyal And One Halala Only'],
  [5000, 'Five Thousand Riyals Only'],
  [1000000, 'One Million Riyals Only'],
  [
    103949.67,
    'One Hundred Three Thousand Nine Hundred Forty Nine Riyals And Sixty Seven Halalas Only',
  ],
]

for (const [amount, words] of CASES_EN) {
  test(`${amount} in English words`, () => {
    assert.equal(amountInWordsEn(amount), words)
  })
}

test('the English words round to halalas like the Arabic', () => {
  assert.equal(amountInWordsEn(0.1 + 0.2), 'Thirty Halalas Only')
})

test('the two spelling touches', () => {
  assert.equal(tidyTafqeet('ريالًا'), 'ريالاً')
  assert.equal(tidyTafqeet('ألفًا وعشرون هللةً'), 'ألفاً وعشرون هللة')
  // A float that is not exactly two decimals is rounded to halalas first.
  assert.equal(amountInWordsAr(0.1 + 0.2), 'فقط ثلاثون هللة لا غير')
})

test('the library is a small MIT dependency loaded only where the sheet prints', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.ok(pkg.dependencies['to-words'])
  const lib = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'node_modules', 'to-words', 'package.json'), 'utf8'),
  )
  assert.equal(lib.license, 'MIT')
  // Only the two Saudi locale entries are imported, never the whole package.
  assert.match(SOURCE, /from 'to-words\/ar-SA'/)
  assert.match(SOURCE, /from 'to-words\/en-SA'/)
  assert.doesNotMatch(SOURCE, /from 'to-words'/)
  const dialog = fs.readFileSync(
    path.join(ROOT, 'src', 'components', 'receivables', 'AccountConfirmationDialog.tsx'),
    'utf8',
  )
  assert.match(dialog, /import\('@\/lib\/tafqeet'\)/)
  assert.doesNotMatch(dialog, /from '@\/lib\/tafqeet'/)
})
