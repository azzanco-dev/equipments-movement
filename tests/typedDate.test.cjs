const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-24: the shared date field also takes a typed date, day then
// month then year («المهم التنسيق يوم شهر سنة»), a missing year is this year
// («اقبل وكملها بالسنة الحالية»).

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

function loadParser() {
  const code = ts.transpileModule(read('src', 'lib', 'typedDate.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports })
  return exports.parseTypedDate
}

const parse = loadParser()
const today = '2026-12-24'
const value = (text, options = {}) => {
  const result = parse(text, { today, ...options })
  return result.ok ? result.value : result.reason
}

test('every form he named is day, month, year', () => {
  for (const text of ['1-12-26', '01-12-2026', '1/12/26', '01/12/2026', '1.12.2026', '1 12 26', ' 1 / 12 / 26 '])
    assert.equal(value(text), '2026-12-01', text)
  // never month first: 12/1/26 is 12 January
  assert.equal(value('12/1/26'), '2026-01-12')
  assert.equal(value('5-3-2025'), '2025-03-05')
})

test('Arabic separators and digits', () => {
  assert.equal(value('١/١٢/٢٦'), '2026-12-01')
  assert.equal(value('٠١-١٢-٢٠٢٦'), '2026-12-01')
  assert.equal(value('۱۵/۰۳/۲۰۲۶'), '2026-03-15')
  assert.equal(value('1،12،26'), '2026-12-01')
  assert.equal(value('1٫12٫26'), '2026-12-01')
  // the / and . keys of the Arabic desktop layout
  assert.equal(value('1ظ12ظ26'), '2026-12-01')
  assert.equal(value('1ز12ز2026'), '2026-12-01')
  assert.equal(value('1–12–26'), '2026-12-01')
})

test('no separator: ddmm, ddmmyy, ddmmyyyy', () => {
  assert.equal(value('011226'), '2026-12-01')
  assert.equal(value('01122026'), '2026-12-01')
  assert.equal(value('0103'), '2026-03-01')
  assert.equal(value('٠١١٢٢٦'), '2026-12-01')
  for (const text of ['1', '11', '112', '11226', '1122026', '011220261'])
    assert.equal(value(text), 'format', text)
})

test('no year: the year of today, Saudi time', () => {
  assert.equal(value('1/12'), '2026-12-01')
  assert.equal(value('15-3'), '2026-03-15')
  assert.equal(value('1/12', { today: '2027-01-01' }), '2027-12-01')
})

test('two-digit years are 20YY, four-digit years from 1900', () => {
  assert.equal(value('1/1/00'), '2000-01-01')
  assert.equal(value('1/1/99'), '2099-01-01')
  assert.equal(value('1/1/1999'), '1999-01-01')
  assert.equal(value('1/1/0026'), 'format')
  assert.equal(value('1/1/026'), 'format')
  assert.equal(value('1/1/20266'), 'format')
})

test('impossible dates and other text are refused', () => {
  for (const text of ['31-2-2026', '29/2/2026', '1/13/2026', '0/5/2026', '1/0/2026', '32/1/26', '311/1/26', '1/123/26', '1/2/3/4', 'abc', '1/a/26', '', '   ', '//'])
    assert.equal(value(text), 'format', JSON.stringify(text))
  assert.equal(value('29/2/2028'), '2028-02-29')
})

test('min and max apply to a typed date', () => {
  assert.equal(value('1/12/26', { min: '2026-12-02' }), 'before_min')
  assert.equal(value('1/12/26', { max: '2026-11-30' }), 'after_max')
  assert.equal(value('1/12/26', { min: '2026-12-01', max: '2026-12-01' }), '2026-12-01')
})

test('DatePicker types a date only with allowTyping', () => {
  const source = read('src', 'components', 'ui', 'DatePicker.tsx')
  // nothing changes without the prop
  assert.match(source, /allowTyping\?: boolean/)
  assert.match(source, /return allowTyping \? <TypedDateField \{\.\.\.props\} \/> : <ButtonDatePicker \{\.\.\.props\} \/>/)
  const typed = source.slice(source.indexOf('function TypedDateField('), source.indexOf('interface CalendarPanelProps'))
  assert.ok(typed.length > 1000)
  // a text box over the same calendar, anchored, focus left in the box
  assert.match(typed, /<PopoverAnchor asChild>/)
  assert.doesNotMatch(typed, /PopoverTrigger/)
  assert.match(typed, /type="text"\s+inputMode="decimal"/)
  assert.match(typed, /onOpenAutoFocus=\{\(event\) => event\.preventDefault\(\)\}/)
  assert.match(typed, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/)
  // a typed date moves and marks the calendar, never saves it on its own
  assert.match(typed, /const preview = typed\?\.ok \? typed\.value : ''/)
  assert.match(typed, /preview=\{preview\}\s+focusDayOnOpen=\{false\}/)
  assert.match(source, /isPreview && 'ring-1 ring-inset ring-primary'/)
  // saved on Enter and on leaving, with min / max and Saudi today
  assert.match(typed, /parseTypedDate\(trimmed, \{ today: saudiDateKey\(\), min, max \}\)/)
  assert.match(typed, /case 'Enter':[\s\S]*?if \(commitText\(\)\) setOpen\(false\)/)
  assert.match(typed, /onBlur=\{[\s\S]*?commitText\(\)\s*setOpen\(false\)/)
  // Escape puts the text back, the message is heard
  assert.match(typed, /onEscapeKeyDown=\{\(\) => \{[\s\S]*?restore\(\)/)
  assert.match(typed, /role="alert"/)
  // the message names the bound wherever it says {date}
  assert.match(typed, /t\('typedDateBeforeMin'\)\.split\('\{date\}'\)\.join\(formatDate\(min\)\)/)
  assert.match(typed, /aria-invalid=\{shownInvalid \|\| undefined\}/)
  assert.match(typed, /\[message \? errorId : null, describedBy\]/)
  // no scroll by code (approved phone rule)
  assert.doesNotMatch(typed, /scrollIntoView|scrollTo|scrollBy/)
  // the button mode is untouched: no other screen switches it on yet
  assert.match(source, /function ButtonDatePicker\(/)
})

test('the typed date messages exist in both languages, no hamza or «يرجى»', () => {
  const file = read('src', 'i18n', 'translations.ts')
  for (const key of ['typedDatePlaceholder', 'typedDateInvalid', 'typedDateBeforeMin', 'typedDateAfterMax']) {
    const lines = file.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]|يرجى|بنجاح/, key)
  }
  assert.match(file, /typedDateInvalid: 'تاريخ غير صحيح، اكتبه يوم\/شهر\/سنة'/)
})
