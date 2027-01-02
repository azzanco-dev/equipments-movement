// «كشف حساب» as an Excel file, Arabic and English (owner 2026-12-29, «كشف
// EXCEL عربي وانقليزي»). The builder and the writer run; the values are made up.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
// The second reader: the file is written by exceljs and read back by both.
const XLSX = require('xlsx-js-style')
const { Workbook } = require('exceljs/dist/exceljs.min.js')

const ROOT = path.join(__dirname, '..')
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const code = ts.transpileModule(fs.readFileSync(path.join(ROOT, 'src', `${file}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText
  const exports = {}
  cache.set(file, exports)
  vm.runInThisContext(`(function (exports, require) {${code}\n})`, { filename: file })(exports, (request) =>
    request.startsWith('@/') ? load(request.slice(2)) : require(request),
  )
  return exports
}
const { buildStatementSheet, excelDay } = load('lib/receivableStatementExcel')
const { buildStatementWorkbook, statementWorkbookBytes, loadStatementLogo } = load('lib/receivableStatementWorkbook')
const { translations } = load('i18n/translations')

const base = { from_balance: false, item_id: null, payment_id: null, method: null, item_kind: 'sales', reference: null, work_month_from: null, work_month_to: null, debit: 0, credit: 0 }
const ROWS = [
  { ...base, seq: 0, row_kind: 'opening', row_date: '2026-01-01', balance: '1000.00' },
  { ...base, seq: 1, row_kind: 'invoice', row_date: '2026-08-06', reference: '101', work_month_from: '2026-05-01', debit: '400.50', balance: '1400.50', project_id: 'p1' },
  { ...base, seq: 2, row_kind: 'payment', row_date: '2026-12-05', reference: '101، 102', method: 'cash', credit: '300.00', balance: '1100.50', payment_lines: 2 },
]
const input = (lang, more = {}) => ({
  lang,
  t: (key) => translations[lang][key],
  client: 'Sample client',
  project: 'Sample project',
  from: '2026-01-01',
  to: '2026-12-25',
  today: '2026-12-29',
  rows: ROWS,
  bands: { '0_30': 0, '31_60': 0, '61_90': 0, '90_plus': 1100.5 },
  ...more,
})
const PNG = fs.readFileSync(path.join(ROOT, 'public', 'azzanco-logo-full.png'))
const LOGO = PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.length)
/** The file as it is downloaded, with the logo unless `logo` is null. */
const write = async (lang, more = {}, logo = LOGO) => {
  const spec = buildStatementSheet(input(lang, { ...more, withLogo: logo !== null }))
  return Buffer.from(await statementWorkbookBytes(buildStatementWorkbook(spec, logo), spec))
}
const build = async (...args) =>
  XLSX.read(await write(...args), { cellNF: true, cellFormula: true, cellStyles: true, bookFiles: true })
/** A part of the packed file, as text. */
const part = (book, name) => Buffer.from(book.files[name].content).toString('utf8')
const cells = (book) => {
  const sheet = book.Sheets[book.SheetNames[0]]
  const all = Object.entries(sheet).filter(([key]) => !key.startsWith('!'))
  return { sheet, at: (value) => all.find(([, cell]) => cell.v === value)?.[0], texts: all.map(([, cell]) => cell.v) }
}

test('both languages: the direction, the words, the company name without the logo', async () => {
  for (const [lang, rtl, title, label, name] of [
    ['ar', true, 'كشف حساب', 'فاتورة مبيعات', 'شركة عبدالله احمد العزاني للمقاولات'],
    ['en', false, 'Statement of Account', 'Sales invoice', 'Abdullah A. Al Azzani Cont. Co.'],
  ]) {
    const book = await build(lang, {}, null)
    assert.equal(/rightToLeft="1"/.test(part(book, 'xl/worksheets/sheet1.xml')), rtl)
    assert.ok(!book.files['xl/drawings/drawing1.xml'])
    assert.equal(book.SheetNames[0], title)
    const { sheet, texts } = cells(book)
    assert.equal(sheet.A1.v, name)
    assert.equal(sheet.A2.v, 'C.R. 1010190305')
    for (const text of [title, label, '01/01/2026 - 25/12/2026', '29/12/2026', 'MAY 2026'])
      assert.ok(texts.includes(text), `${lang}: ${text}`)
  }
  assert.ok(cells(await build('en')).texts.includes('101, 102'))
})

test('the balance, the totals and the due amount are formulas with their values', async () => {
  const { sheet, at } = cells(await build('en'))
  const head = Number(at('Date').slice(1))
  const [open, invoice, payment, total] = [1, 2, 3, 4].map((n) => head + n)
  assert.equal(sheet[`G${open}`].f, undefined)
  assert.equal(sheet[`G${open}`].v, 1000)
  assert.equal(sheet[`G${invoice}`].f, `G${open}+E${invoice}-F${invoice}`)
  assert.equal(sheet[`G${payment}`].f, `G${invoice}+E${payment}-F${payment}`)
  assert.equal(sheet[`G${payment}`].v, 1100.5)
  assert.equal(sheet[`E${total}`].f, `SUM(E${open}:E${payment})`)
  assert.equal(sheet[`F${total}`].v, 300)
  assert.equal(sheet[`G${total}`].f, `G${payment}`)
  const due = Object.values(sheet).find((cell) => cell.f === `G${total}`)
  assert.equal(due.v, 1100.5)
  // The days are real dates in the file, the amounts keep their format.
  assert.equal(sheet[`A${invoice}`].v, excelDay('2026-08-06'))
  assert.equal(sheet[`A${invoice}`].z, 'dd/mm/yyyy')
  assert.equal(sheet[`G${invoice}`].z, '#,##0.00')
  assert.equal(sheet[`F${invoice}`].z, '#,##0.00;-#,##0.00;"—"')
})

test('the company statement has the project column', async () => {
  const { sheet, at, texts } = cells(await build('en', { project: 'All projects', projectOf: (id) => `Project ${id}` }))
  assert.equal(at('Balance')[0], 'H')
  assert.ok(texts.includes('Project p1'))
  assert.ok(texts.includes('Several projects'))
  const invoice = Number(at('Date').slice(1)) + 2
  assert.equal(sheet[`H${invoice}`].f, `H${invoice - 1}+F${invoice}-G${invoice}`)
})

test('a day is the serial Excel knows', () => {
  assert.equal(excelDay('1900-03-01'), 61)
  assert.equal(excelDay('2026-01-01'), 46023)
})

// Owner 2026-12-29, «اللوقو ليش مو موجود في الاكسل؟», «اضف الشعار».
test('one logo at the left end, over cells without text, inside the page', async () => {
  for (const lang of ['ar', 'en'])
    for (const more of [{}, { projectOf: (id) => `Project ${id}` }]) {
      const spec = buildStatementSheet(input(lang, { ...more, withLogo: true }))
      const book = new Workbook()
      await book.xlsx.load(await write(lang, more))
      const [sheet] = book.worksheets
      const images = sheet.getImages()
      assert.equal(images.length, 1)
      assert.equal(book.model.media.length, 1)
      const { tl, ext } = images[0].range
      assert.deepEqual([ext.width, ext.height], [175, 79])
      assert.equal(tl.nativeRow, 0)
      // Excel's columns in pixels, at these widths.
      const pixels = spec.widths.map((width) => Math.floor(width * 7 + 6))
      const start = pixels.slice(0, tl.nativeCol).reduce((a, b) => a + b, 0) + tl.nativeColOff / 9525
      const all = pixels.reduce((a, b) => a + b, 0)
      // From the right in Arabic: the last pixels are the left end.
      assert.equal(lang === 'ar' ? all - start - ext.width : start, 3)
      // Inside the first two rows: the title is the third.
      const room = ((sheet.getRow(1).height + sheet.getRow(2).height) * 96) / 72
      assert.ok(tl.nativeRowOff / 9525 + ext.height <= room)
      assert.equal(sheet.getCell('A3').value, translations[lang].rcvStatementSheetTitle)
      // «C.R.» at the right end, and no other text beside the logo.
      const registerAt = lang === 'ar' ? 1 : spec.widths.length - 2
      assert.equal(sheet.getCell(1, registerAt).value, 'C.R. 1010190305')
      assert.equal(sheet.getCell(1, registerAt).alignment.horizontal, 'right')
      const before = pixels.slice(0, registerAt - 1).reduce((a, b) => a + b, 0)
      const wide = pixels.slice(registerAt - 1, registerAt + 2).reduce((a, b) => a + b, 0)
      assert.ok(start >= before + wide || start + ext.width <= before)
      for (let c = 1; c <= spec.widths.length; c += 1) {
        assert.equal(sheet.getCell(2, c).value, null)
        if (c < registerAt || c > registerAt + 2) assert.equal(sheet.getCell(1, c).value, null)
      }
    }
})

test('a logo that cannot be read never stops the file', async () => {
  const real = global.fetch
  const answer = (body, ok = true) => async () => ({ ok, arrayBuffer: async () => body })
  try {
    global.fetch = answer(LOGO)
    assert.equal((await loadStatementLogo()).byteLength, PNG.length)
    // The site answers an unknown path with a page, not with a 404.
    global.fetch = answer(new TextEncoder().encode('<!DOCTYPE html>').buffer)
    assert.equal(await loadStatementLogo(), null)
    global.fetch = answer(LOGO, false)
    assert.equal(await loadStatementLogo(), null)
    global.fetch = async () => {
      throw new TypeError('offline')
    }
    assert.equal(await loadStatementLogo(), null)
  } finally {
    global.fetch = real
  }
  const { sheet } = cells(await build('en', {}, null))
  assert.equal(sheet.A1.v, 'Abdullah A. Al Azzani Cont. Co.')
})

test('the look and the page of the other writer', async () => {
  const book = await build('en')
  const xml = part(book, 'xl/worksheets/sheet1.xml')
  assert.match(xml, /<pageSetup paperSize="9"[^>]* fitToWidth="1" fitToHeight="0"/)
  assert.match(xml, /<pageMargins left="0\.2" right="0\.2" top="0\.4" bottom="0\.4"/)
  assert.match(xml, /<col min="1" max="1" width="12\.83203125"/)
  // No green corner on an invoice number; in its place before the picture.
  assert.match(xml, /<ignoredErrors><ignoredError sqref="A1:G21" numberStoredAsText="1"\/><\/ignoredErrors><drawing /)
  // The columns are measured by plain Calibri, not by the theme's font.
  assert.doesNotMatch(part(book, 'xl/styles.xml').split('</font>')[0], /<scheme/)
  const read = new Workbook()
  await read.xlsx.load(await write('en'))
  const [sheet] = read.worksheets
  const head = sheet.getCell('A10')
  assert.equal(head.value, 'Date')
  assert.equal(head.fill.fgColor.argb, 'FF1F2937')
  assert.deepEqual([head.font.name, head.font.size, head.font.bold], ['Calibri', 10, true])
  assert.equal(head.border.top.color.argb, 'FFD1D5DB')
  assert.equal(sheet.getCell('E16').fill.fgColor.argb, 'FFFEF0DB')
  assert.equal(sheet.getCell('B19').font.color.argb, 'FFC81E1E')
  for (const range of ['A14:D14', 'E16:G16', 'E17:G17']) assert.ok(sheet.model.merges.includes(range), range)
})

test('exceljs is loaded on the press only, by its browser build', () => {
  const found = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        const code = fs.readFileSync(file, 'utf8')
        if (/['"]exceljs/.test(code)) found.push(entry.name)
        assert.doesNotMatch(code, /from ['"][^'"]*receivableStatementWorkbook['"]/, entry.name)
      }
    }
  }
  walk(path.join(ROOT, 'src'))
  assert.deepEqual(found, ['receivableStatementWorkbook.ts'])
  assert.match(
    fs.readFileSync(path.join(ROOT, 'src', 'lib', 'receivableStatementWorkbook.ts'), 'utf8'),
    /from 'exceljs\/dist\/exceljs\.min\.js'/,
  )
})
