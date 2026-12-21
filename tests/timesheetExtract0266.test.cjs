// «استخراج كروت الساعات» (owner 2026-12-21, migration 0266): a client's
// timesheet (a scanned PDF or a photo) read tile by tile with Mistral OCR and
// turned into an Excel file. These tests cover the pure halves — the grid
// finder, the tile planner, the markdown parser, the stitch, the row check,
// the Excel model — and the wiring (the key, the page, the route). The
// markdown fixtures copy the SHAPES the OCR answered on the owner's two sample
// sheets (a merged «November-2026» head, a «Total of Hours» spanning two
// rows, a «31» shifted by one cell), with made-up values: no client data.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const plain = (value) => JSON.parse(JSON.stringify(value))

const cache = new Map()
function loadLib(name) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      require(request) {
        if (request.startsWith('@/lib/')) return loadLib(request.slice(6))
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const grid = loadLib('timesheetGrid')
const reader = loadLib('timesheetRead')
const excel = loadLib('timesheetExcel')

// --- A synthetic ruled sheet -------------------------------------------------

/** A white page with a ruled table, a shaded column, text-like strokes. */
function drawSheet({ width = 1600, height = 1000, rows = 12, cols = 10, shaded = 6 } = {}) {
  const data = new Uint8Array(width * height).fill(250)
  const set = (x, y, v) => {
    if (x >= 0 && y >= 0 && x < width && y < height) data[y * width + x] = v
  }
  const left = 100
  const top = 200
  const cellW = 120
  const cellH = 50
  const right = left + cols * cellW
  const bottom = top + rows * cellH
  // A shaded (Friday) column: grey fill inside its cell borders.
  for (let y = top; y < bottom; y += 1)
    for (let x = left + shaded * cellW; x < left + (shaded + 1) * cellW; x += 1) set(x, y, 165)
  for (let r = 0; r <= rows; r += 1)
    for (let x = left; x <= right; x += 1) for (let t = 0; t < 2; t += 1) set(x, top + r * cellH + t, 40)
  for (let c = 0; c <= cols; c += 1)
    for (let y = top; y <= bottom; y += 1) for (let t = 0; t < 2; t += 1) set(left + c * cellW + t, y, 40)
  // Text-like strokes inside the cells: short, never a line.
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1) {
      const x0 = left + c * cellW + 30
      const y0 = top + r * cellH + 15
      for (let i = 0; i < 18; i += 1) {
        set(x0 + i, y0, 30)
        set(x0, y0 + i, 30)
        set(x0 + 30, y0 + i, 30)
      }
    }
  // A heading above the table (text strokes only).
  for (let i = 0; i < 25; i += 1) set(400 + i, 120, 30)
  return { image: { width, height, data }, left, top, cellW, cellH, rows, cols }
}

test('the grid finder finds every row and column line of a ruled sheet', () => {
  const sheet = drawSheet()
  const found = grid.findTableGrid(sheet.image)
  assert.ok(found)
  assert.equal(found.rows.length, sheet.rows + 1)
  assert.equal(found.cols.length, sheet.cols + 1)
  found.rows.forEach((y, i) => assert.ok(Math.abs(y - (sheet.top + i * sheet.cellH)) <= 2))
  found.cols.forEach((x, i) => assert.ok(Math.abs(x - (sheet.left + i * sheet.cellW)) <= 2))
})

test('a shaded column does not hide its border lines', () => {
  const sheet = drawSheet({ shaded: 3 })
  const found = grid.findTableGrid(sheet.image)
  assert.ok(found)
  const x = sheet.left + 3 * sheet.cellW
  assert.ok(found.cols.some((col) => Math.abs(col - x) <= 2))
  assert.ok(found.cols.some((col) => Math.abs(col - (x + sheet.cellW)) <= 2))
})

test('a picture without a ruled table gives no grid (the fallback reads it)', () => {
  const width = 800
  const height = 600
  const data = new Uint8Array(width * height).fill(245)
  for (let y = 100; y < 500; y += 40) for (let x = 100; x < 120; x += 1) data[y * width + x] = 20
  assert.equal(grid.findTableGrid({ width, height, data }), null)
  const bands = grid.planFallbackBands({ width: 2400, height: 3000 })
  assert.equal(bands[0].top, 0)
  assert.equal(bands[bands.length - 1].bottom, 3000)
  for (let i = 1; i < bands.length; i += 1) assert.ok(bands[i].top < bands[i - 1].bottom)
})

test('tiles: cut on the grid, within the size, every row read once', () => {
  const table = {
    rows: Array.from({ length: 42 }, (_, i) => 100 + i * 33),
    cols: [0, 30, 170, 210, 260, 340, 490, 560, 740, 940, 1020, ...Array.from({ length: 31 }, (_, i) => 1061 + i * 41)],
  }
  const scale = grid.tileScale(table)
  assert.ok(Math.abs(scale * 33 - grid.TILE_ROW_PX) < 1e-9)
  const first = grid.planFirstPass(table, scale)
  assert.ok(first.length >= 2)
  for (const tile of first) {
    assert.equal(tile.keyCol, null)
    assert.equal(tile.headRows, null)
    assert.ok((table.cols[tile.cols.to] - table.cols[tile.cols.from]) * scale <= grid.TILE_MAX_WIDTH)
    assert.ok((table.rows[tile.rows.to] - table.rows[tile.rows.from]) * scale <= grid.TILE_MAX_HEIGHT)
  }
  const head = { from: 0, to: 1 }
  const second = grid.planSecondPass(table, scale, first[0].rows.to, head, 9)
  const covered = new Map()
  for (const tile of [...first, ...second])
    for (let r = tile.rows.from; r < tile.rows.to; r += 1)
      for (let c = tile.cols.from; c < tile.cols.to; c += 1)
        covered.set(`${r}:${c}`, (covered.get(`${r}:${c}`) ?? 0) + 1)
  assert.equal(covered.size, 41 * 41)
  assert.ok([...covered.values()].every((count) => count === 1))
  for (const tile of second) {
    assert.deepEqual(plain(tile.headRows), head)
    const holdsKey = tile.cols.from <= 9 && tile.cols.to > 9
    assert.equal(tile.keyCol, holdsKey ? null : 9)
    const pasted = tile.keyCol === null ? 0 : table.cols[10] - table.cols[9]
    assert.ok((table.cols[tile.cols.to] - table.cols[tile.cols.from] + pasted) * scale <= grid.TILE_MAX_WIDTH)
    const headHeight = table.rows[1] - table.rows[0]
    assert.ok((table.rows[tile.rows.to] - table.rows[tile.rows.from] + headHeight) * scale <= grid.TILE_MAX_HEIGHT)
  }
})

// --- Markdown -----------------------------------------------------------------

test('the markdown parser keeps table rows, drops separators and cleans cells', () => {
  const rows = reader.parseTableRows(
    [
      '# Rental Equipment Time Card',
      '',
      '|  RNO | 11/1 | 11/2 |',
      '| --- | :---: | --- |',
      '| **R0001x** | $10$ | - |',
      '| R0002x | 5 \\| 6 |  |',
      'text after',
    ].join('\n'),
  )
  assert.deepEqual(plain(rows), [
    ['RNO', '11/1', '11/2'],
    ['R0001x', '10', '-'],
    ['R0002x', '5 | 6', ''],
  ])
  const html = reader.parseTableRows(
    '<table><tr><th colspan="2">November</th><td>T</td></tr><tr><td>1</td><td>2</td><td>8</td></tr></table>',
  )
  assert.deepEqual(plain(html), [
    ['November', '', 'T'],
    ['1', '2', '8'],
  ])
  assert.deepEqual(plain(reader.markdownText('![img](x.png)\n## SITE PROJECT\n| a |\nTime Card')), [
    'SITE PROJECT',
    'Time Card',
  ])
})

test('cell values: hours, marks, day labels, keys', () => {
  assert.equal(reader.cellNumber('10'), 10)
  assert.equal(reader.cellNumber('٧'), 7)
  assert.equal(reader.cellNumber('7.5'), 7.5)
  for (const mark of ['-', 'A', 'R', 'BD', 'u', '', 'Release']) assert.equal(reader.cellNumber(mark), null)
  assert.equal(reader.dayOfLabel('11/7'), 7)
  assert.equal(reader.dayOfLabel('7'), 7)
  assert.equal(reader.dayOfLabel('07/11/2026'), 7)
  assert.equal(reader.dayOfLabel('7-Nov'), 7)
  assert.equal(reader.dayOfLabel('32'), null)
  assert.equal(reader.dayOfLabel('TOTAL'), null)
  assert.equal(reader.normaliseKey(' r 0132 k '), 'R0132K')
})

// --- One tile -----------------------------------------------------------------

test('a tile is aligned from its bottom; an off-count row is not trusted', () => {
  const plan = { rows: { from: 10, to: 13 }, cols: { from: 20, to: 23 }, headRows: { from: 0, to: 1 }, keyCol: 9 }
  const mapped = reader.mapTileRows(plan, [
    ['Rental#', 'November-2026', '', ''],
    ['', '1', '2', '3'],
    ['R 0001 K', '10', '', '12'],
    ['R 0002 K', '10', 'BD'],
    ['R 0003 K', '8', '8', '8', ''],
  ])
  assert.deepEqual(plain([...mapped.rows.entries()]), [
    [10, ['10', '', '12']],
    [11, [null, null, null]],
    [12, ['8', '8', '8']],
  ])
  assert.deepEqual(plain([...mapped.keys.entries()]), [
    [10, 'R 0001 K'],
    [12, 'R 0003 K'],
  ])
  assert.deepEqual(plain(mapped.loose.get(11)), ['10', 'BD', null])
  assert.equal(mapped.head.length, 2)
  // A reading one row short leaves the tile's top row unread.
  const short = reader.mapTileRows(plan, [['R 0002 K', '1', '2', '3'], ['R 0003 K', '1', '2', '3']])
  assert.deepEqual(plain(short.missing), [10])
})

test('a reading that lost a column scores low and is read again', () => {
  const plan = { rows: { from: 5, to: 9 }, cols: { from: 10, to: 13 }, headRows: { from: 0, to: 1 }, keyCol: null }
  const whole = [['1', '2', '3'], ['5', '5', '10'], ['4', '4', '8'], ['', '', ''], ['6', '6', '12']]
  assert.equal(reader.tileShape(plan, whole), 1)
  const lost = whole.map((row) => row.slice(0, 2))
  assert.equal(reader.tileShape(plan, lost), 0)
  assert.equal(reader.tileShape(plan, whole.slice(3)), 0.5)
  const run = read('src', 'lib', 'timesheetExtractRun.ts')
  assert.match(run, /const RESHAPE_BELOW = 0\.8/)
  assert.match(run, /const RESHAPE_FACTORS = \[0\.76, 0\.64\]/)
  assert.match(run, /tile\.markdown = await reshapeTile\(tile, markdown, signal, reader\)/)
})

// --- The head and the rows -------------------------------------------------------

/** The first band of a sheet shaped like KAFD: 6 text columns, 31 days, total, team. */
function kafdLikeBand() {
  const columns = 39
  const strict = new Map()
  const loose = new Map()
  const days = (values) => values.map(String)
  // Head row 0 read with the right count; «Total of Hours» shifted one left.
  const head0 = ['NO.', 'EQUIPMENT', 'PLATE', 'Rental#', 'Owner', 'Start date', 'November-2026', ...Array(29).fill(''), 'Total of Hours', '', 'Team']
  // Head row 1: «31» shifted one right — the OCR's real slip.
  const head1 = ['', '', '', '', '', '', ...days(Array.from({ length: 30 }, (_, i) => i + 1)), '', '31', '']
  assert.equal(head0.length, columns)
  assert.equal(head1.length, columns)
  strict.set(0, head0)
  strict.set(1, head1)
  const unit = (n, hours, total) => {
    const cells = [String(n), 'Boom Truck', `${1000 + n} ABC`, `R ${String(100 + n).padStart(4, '0')} K`, 'Owner Co', '1-Oct-2026', ...hours, '', String(total), 'East']
    assert.equal(cells.length, columns)
    return cells
  }
  for (let n = 1; n <= 8; n += 1) {
    const hours = Array.from({ length: 30 }, (_, i) => ((i + 1) % 7 === 0 ? '' : String(8 + (n % 3))))
    const total = hours.reduce((sum, value) => sum + (Number(value) || 0), 0)
    strict.set(n + 1, unit(n, hours, total))
  }
  for (const [row, cells] of strict) loose.set(row, cells)
  return { strict, loose, columns }
}

test('the head guesses, the data decides: KAFD-like shifted head', () => {
  const band = kafdLikeBand()
  const analysis = reader.analyseHead(band.strict, band.loose, band.columns)
  assert.deepEqual(plain(analysis.head), { from: 0, to: 2 })
  const kinds = plain(analysis.columns.map((column) => column.kind))
  assert.deepEqual(kinds.slice(0, 6), Array(6).fill('text'))
  assert.deepEqual(kinds.slice(6, 37), Array(31).fill('day'))
  assert.equal(kinds[37], 'total')
  assert.equal(kinds[38], 'text')
  assert.equal(analysis.columns[36].day, 31)
  assert.equal(analysis.columns[37].label, 'Total of Hours')
  assert.equal(analysis.columns[3].label, 'Rental#')
  assert.equal(analysis.keyCol, 3)
  assert.equal(analysis.daysCaption, 'November-2026')
})

test('an Imam-like head (11/1 .. 11/30, R NO, TOTAL) and the row check', () => {
  const columns = 13
  const strict = new Map()
  strict.set(0, ['S/N', 'EQUIPMENT', 'R NO', '11/1', '11/2', '11/3', '11/4', '11/5', '11/6', '11/7', '11/8', '11/9', 'TOTAL'])
  strict.set(1, ['1', 'FORKLIFT', 'R0001x', '10', '10', 'A', '-', '10', '5', '10', '10', '10', '65'])
  strict.set(2, ['2', 'ROLLER', 'R0002x', '10', '10', '11', '-', '10', '10', '10', '10', '10', '76'])
  strict.set(3, ['3', 'TRUCK', 'R0003x', '10', '10', '10', '10', '10', '10', '10', '10', '10', '90'])
  const analysis = reader.analyseHead(strict, strict, columns)
  assert.deepEqual(plain(analysis.head), { from: 0, to: 1 })
  assert.equal(analysis.keyCol, 2)
  assert.equal(analysis.columns[3].label, '11/1')
  assert.equal(analysis.columns[12].kind, 'total')
  const table = new Map(strict)
  table.set(4, ['4', 'CRANE', 'R0004x', '10', '10', '10', '10', '10', '10', '10', '10', '10', 'R'])
  table.set(5, ['5', 'LOADER', 'R0005x', '10', null, '10', '10', '10', '10', '10', '10', '10', '90'])
  table.set(6, Array(columns).fill(''))
  const pasted = new Map([[3, ['R 0003 x', 'R0003X']], [2, ['R0009x']]])
  const rows = reader.assembleRows(table, pasted, analysis, 7)
  assert.deepEqual(
    plain(rows.map((row) => [row.key, row.status, row.calculated, row.printed, row.keyConflict])),
    [
      ['R0001x', 'ok', 65, 65, false],
      // Its sum misses (the sheet's own slip); a tile read another key on it
      // too, which never turns a mismatch into a match.
      ['R0002x', 'mismatch', 81, 76, true],
      ['R0003x', 'ok', 90, 90, false],
      ['R0004x', 'no_total', 90, null, false],
      ['R0005x', 'unread', 80, 90, false],
    ],
  )
  const conflict = reader.assembleRows(table, new Map([[1, ['R0009x']]]), analysis, 2)
  assert.equal(conflict[0].keyConflict, true)
  assert.equal(conflict[0].status, 'unread')
  assert.deepEqual(plain(reader.countRows(rows)), { rows: 5, ok: 2, mismatch: 1, noTotal: 1, unread: 1 })
})

test('bands of a picture without lines: the head once, the overlap dropped', () => {
  const stitched = reader.stitchFallbackBands([
    [['NO', '1', '2', 'TOTAL'], ['1', '5', '5', '10'], ['2', '4', '4', '8']],
    [['NO', '1', '2', 'TOTAL'], ['2', '4', '4', '8'], ['3', '1', '1', '2']],
  ])
  assert.deepEqual(plain(stitched.head), ['NO', '1', '2', 'TOTAL'])
  assert.deepEqual(plain(stitched.rows.map((row) => row[0])), ['1', '2', '3'])
})

// --- The Excel model ------------------------------------------------------------

const LABELS = {
  calculated: 'المجموع المحسوب',
  difference: 'الفرق',
  workedDays: 'ايام العمل',
  total: 'المجموع',
  page: (n) => `صفحة ${n}`,
  column: (n) => `عمود ${n}`,
  note: (file, page) => `المصدر: ${file}، صفحة ${page}.`,
  lessCertain: 'قراءة اقل دقة.',
  incomplete: 'القراءة ناقصة.',
}

test('the Excel sheet: title, head, formulas, yellow difference, unread cells', () => {
  const columns = [
    { label: 'R NO', kind: 'text' },
    { label: '11/6', kind: 'day', day: 6 },
    { label: '11/7', kind: 'day', day: 7 },
    { label: 'TOTAL', kind: 'total' },
  ]
  const rows = [
    { gridRow: 1, cells: ['R0001x', '10', '-', '10'], key: 'R0001x', status: 'ok', calculated: 10, printed: 10, keyConflict: false },
    { gridRow: 2, cells: ['R0002x', '10', '6', '12'], key: 'R0002x', status: 'mismatch', calculated: 16, printed: 12, keyConflict: false },
    { gridRow: 3, cells: ['R0003x', null, '6', '6'], key: 'R0003x', status: 'unread', calculated: 6, printed: 6, keyConflict: false },
  ]
  const sheets = excel.buildTimesheetWorkbookSheets(
    [{ fileName: 'sheet.pdf', pageNumber: 1, title: 'PROJECT — Time Card - November 2026', columns, rows, ruled: true, failedTiles: 1 }],
    LABELS,
  )
  assert.equal(sheets.length, 1)
  const sheet = sheets[0]
  assert.equal(sheet.name, 'صفحة 1')
  assert.equal(sheet.rtl, false)
  assert.equal(sheet.rows[0][0].value, 'PROJECT — Time Card - November 2026')
  assert.match(sheet.rows[1][0].value, /القراءة ناقصة/)
  assert.deepEqual(plain(sheet.rows[2].map((cell) => cell.value)), ['R NO', '11/6', '11/7', 'TOTAL', 'المجموع المحسوب', 'الفرق', 'ايام العمل'])
  const second = sheet.rows[4]
  assert.equal(second[4].formula, 'SUM(B5:C5)')
  assert.equal(second[4].value, 16)
  assert.equal(second[5].formula, 'E5-D5')
  assert.equal(second[5].value, 4)
  assert.equal(second[5].style.fill.fgColor.rgb, 'FFE699')
  assert.equal(second[6].formula, 'COUNT(B5:C5)')
  assert.equal(sheet.rows[3][5].style.fill, undefined)
  // 2026-11-06 is a Friday: its column is shaded.
  assert.equal(sheet.rows[3][1].style.fill.fgColor.rgb, 'E5E7EB')
  // The unread cell is empty and light red, never a made-up value.
  assert.equal(sheet.rows[5][1].value, null)
  assert.equal(sheet.rows[5][1].style.fill.fgColor.rgb, 'FEE2E2')
  const totals = sheet.rows[6]
  assert.equal(totals[0].value, 'المجموع')
  assert.equal(totals[1].formula, 'SUM(B4:B6)')
  assert.equal(totals[3].formula, 'SUM(D4:D6)')
  assert.equal(excel.timesheetFileName([{ fileName: 'KAFD Nov.pdf' }]), 'KAFD Nov - Excel.xlsx')
  assert.deepEqual(plain(excel.monthOfSheet(['Time Card - November-2026'])), { year: 2026, month: 11 })
  assert.equal(excel.monthOfSheet(['no month here']), null)
})

test('several files: a sheet per page named by its file', () => {
  const page = (fileName, pageNumber) => ({ fileName, pageNumber, title: null, columns: [], rows: [], ruled: false, failedTiles: 0 })
  const sheets = excel.buildTimesheetWorkbookSheets([page('a.pdf', 1), page('a.pdf', 2), page('b.jpg', 1)], LABELS)
  assert.deepEqual(plain(sheets.map((sheet) => sheet.name)), ['1 a', '2 a', '3 b'])
  assert.match(sheets[0].rows[1][0].value, /قراءة اقل دقة/)
})

// --- Wiring -----------------------------------------------------------------------

test('the key: catalogue row in «التشغيل», granted to no role', () => {
  const file = fs.readdirSync(path.join(ROOT, 'supabase', 'migrations')).find((name) => /_0266_/.test(name))
  assert.ok(file)
  const sql = read('supabase', 'migrations', file)
  assert.match(sql, /'timesheets\.extract', 'operations',/)
  assert.match(sql, /'التشغيل: استخراج كروت الساعات'/)
  assert.doesNotMatch(sql, /INSERT INTO public\.role_permissions/i)
  assert.doesNotMatch(sql, /[أإآ]/)
})

test('the page: a page of «العمليات والتشغيل», gated by the key', () => {
  const nav = loadLib('navPermissions')
  // 2026-12-21 (owner «واستخراج كروت الساعات خليه تحت بند العمليات
  // والتشغيل»): the last child of that parent, at its own URL.
  assert.equal(nav.NAV_ENTRIES.find((item) => item.key === 'timesheet-extract'), undefined)
  const parent = nav.NAV_ENTRIES.find((item) => item.key === 'operations')
  assert.deepEqual(plain(parent.requires), [{ key: 'sales.view' }, { key: 'timesheets.extract' }])
  assert.deepEqual(plain(parent.children.at(-1)), {
    key: 'timesheet-extract',
    requires: [{ key: 'timesheets.extract' }],
  })
  assert.deepEqual(plain(nav.pageGate('timesheet-extract')), [{ key: 'timesheets.extract' }])
  assert.equal(nav.routePageOf(['timesheet-extract']), 'timesheet-extract')
  assert.equal(nav.navKeyOfPage('timesheet-extract'), 'operations')
  assert.ok(nav.SHELL_PAGES.admin.includes('timesheet-extract'))
  const groups = loadLib('navGroups')
  const operations = groups.NAV_GROUPS.find((group) => group.key === 'operations')
  assert.deepEqual(plain(operations.items), ['operations'])

  // Who sees it: the menu and the router agree for the three kinds of user.
  const ready = (pairs) => ({ status: 'ready', permissions: new Map(pairs) })
  const opsMenu = (state) => {
    const plan = nav.planShell(state)
    const item = nav
      .visibleNavItems(state, plan.pages)
      .find((entry) => entry.key === 'operations')
    return { item: item && plain(item), plan }
  }
  // Both keys: the four pages, the extraction last.
  const both = opsMenu(ready([['sales.view', 'all'], ['timesheets.extract', 'all']]))
  assert.deepEqual(both.item.children, [
    'operations/cards',
    'operations/contracts',
    'operations/hours',
    'timesheet-extract',
  ])
  assert.ok(both.plan.pages.has('timesheet-extract'))
  // Only the new key: the parent with that one page; it is the landing.
  const only = opsMenu(ready([['timesheets.extract', 'all']]))
  assert.deepEqual(only.item, { key: 'operations', children: ['timesheet-extract'] })
  assert.equal(only.plan.landing, 'timesheet-extract')
  assert.ok(only.plan.pages.has('timesheet-extract'))
  assert.ok(!only.plan.pages.has('operations/cards'))
  // Only the operations key: the three pages, no extraction, not routable.
  const ops = opsMenu(ready([['sales.view', 'all']]))
  assert.deepEqual(ops.item.children, [
    'operations/cards',
    'operations/contracts',
    'operations/hours',
  ])
  assert.ok(!ops.plan.pages.has('timesheet-extract'))

  const app = read('src', 'App.tsx')
  assert.match(app, /page === 'timesheet-extract' && <TimesheetExtractScreen \/>/)
  assert.match(app, /'timesheet-extract': 'timesheetExtractTitle',/)
  assert.doesNotMatch(app, /ScanLine/)
  assert.match(
    read('src', 'lib', 'pageTitle.ts'),
    /'timesheet-extract': \{\s*kind: 'sub',\s*name: 'timesheetExtractTitle',\s*section: 'navOperations',/,
  )
  const screen = read('src', 'screens', 'operations', 'TimesheetExtractScreen.tsx')
  assert.match(screen, /if \(!can\('timesheets\.extract'\)\)/)
})

test('the route: the key with the caller token, an image of bounded size, no content logged', () => {
  const route = read('app', 'api', 'timesheet-extract', 'ocr', 'route.ts')
  assert.match(route, /requirePermission\(request, 'timesheets\.extract'\)/)
  assert.match(route, /process\.env\.MISTRAL_API_KEY/)
  assert.match(route, /TILE_MAX_BYTES = 4 \* 1024 \* 1024/)
  assert.match(route, /sniffImage\(bytes\)/)
  assert.doesNotMatch(route, /console\.[a-z]+\([^)]*markdown/)
  assert.doesNotMatch(route, /console\.[a-z]+\([^)]*body/)
  assert.match(read('src', 'lib', 'server', 'adminRequest.ts'), /\| 'timesheets\.extract'/)
  // The key never reaches the browser.
  for (const file of ['src/lib/timesheetExtractRun.ts', 'src/screens/operations/TimesheetExtractScreen.tsx'])
    assert.doesNotMatch(read(...file.split('/')), /MISTRAL/)
})

test('the page says nothing of how it reads (owner 2026-12-21)', () => {
  const screen = read('src', 'screens', 'operations', 'TimesheetExtractScreen.tsx')
  assert.match(screen, /<PageHeader title=\{t\('timesheetExtractTitle'\)\} \/>/)
  assert.doesNotMatch(screen, /description=/)
  assert.doesNotMatch(screen, /failedTiles|timesheetExtractStatPages/)
  assert.match(screen, /t\('timesheetExtractReading'\)\.replace\('\{percent\}'/)
  const source = read('src', 'i18n', 'translations.ts')
  for (const gone of ['Description', 'Preparing', 'ReadingHint', 'StatPages', 'ErrTileRejected'])
    assert.ok(!source.includes(`timesheetExtract${gone}:`), gone)
  // No piece of the sheet in what the page shows (the Excel note keeps its own words).
  const shown = [...source.matchAll(/^ {4}(timesheetExtract(?!Sheet|Col|RowTotal)\w+):\s*\n?\s*'((?:[^'\\]|\\.)*)'/gm)]
  assert.ok(shown.length > 40)
  for (const [, key, text] of shown) assert.doesNotMatch(text, /قطع|piece|tile/i, key)
})

test('translations: Arabic and English together, no hamza in the new Arabic', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const keys = [...source.matchAll(/^ {4}(timesheetExtract\w+):/gm)].map((match) => match[1])
  const unique = new Set(keys)
  assert.ok(unique.size > 30)
  for (const key of unique) assert.equal(keys.filter((k) => k === key).length, 2, key)
  const arabic = source.slice(source.indexOf('  ar: {'), source.indexOf('  en: {'))
  for (const match of arabic.matchAll(/^ {4}timesheetExtract\w+:\s*\n?\s*'([^']*)'/gm))
    assert.doesNotMatch(match[1], /[أإآ]|يرجى|بنجاح|حدث خطأ|لم يتم/, match[1])
})
