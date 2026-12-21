import type { IndexRange, TilePlan } from '@/lib/timesheetGrid'

/**
 * «استخراج كروت الساعات» (owner 2026-12-21): turns the OCR's markdown of
 * each tile back into the table — the head, the day columns, the printed
 * total, the key column — and checks every row: the sum of its day cells
 * must equal its printed total. The check catches a misread tile and the
 * sheet's own mistakes alike (R0044i of the Imam Abdullah sheet: 266 summed,
 * 261 printed).
 *
 * Pure: no DOM, no runtime imports, so the node tests load it directly.
 */

// --- Markdown ------------------------------------------------------------------

const SEPARATOR_CELL = /^:?-{2,}:?$/

/** Cleans one cell: no markdown emphasis, no LaTeX dollars, no entities. */
export function cleanCell(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\*\*|__/g, '')
    .replace(/\$([^$]*)\$/g, '$1')
    .replace(/\\([|_*#-])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitMarkdownRow(line: string): string[] {
  let text = line.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (char === '\\' && text[i + 1] === '|') {
      current += '|'
      i += 1
    } else if (char === '|') {
      cells.push(current)
      current = ''
    } else current += char
  }
  cells.push(current)
  return cells.map(cleanCell)
}

/** The rows of an HTML table, a colspan written out as empty cells. */
function htmlTableRows(html: string): string[][] {
  const rows: string[][] = []
  for (const row of html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells: string[] = []
    for (const cell of row.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []) {
      const span = Number(cell.match(/colspan\s*=\s*["']?(\d+)/i)?.[1] ?? 1)
      cells.push(cleanCell(cell.replace(/^<t[dh][^>]*>|<\/t[dh]>$/gi, '')))
      for (let i = 1; i < Math.min(span, 60); i += 1) cells.push('')
    }
    rows.push(cells)
  }
  return rows
}

/**
 * Every table row of an OCR answer, in reading order: the markdown tables
 * (separator lines dropped) and any HTML table. Text outside a table is left
 * out; `markdownText` gives it.
 */
export function parseTableRows(markdown: string): string[][] {
  const rows: string[][] = []
  const html = markdown.match(/<table[\s\S]*?<\/table>/gi)
  if (html) for (const table of html) rows.push(...htmlTableRows(table))
  for (const line of markdown.replace(/<table[\s\S]*?<\/table>/gi, '').split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = splitMarkdownRow(line)
    if (cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell.replace(/\s/g, ''))))
      continue
    rows.push(cells)
  }
  return rows
}

/** The text lines of an OCR answer outside its tables and pictures. */
export function markdownText(markdown: string): string[] {
  return markdown
    .replace(/<table[\s\S]*?<\/table>/gi, '')
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('|'))
    .map((line) =>
      cleanCell(line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^\s*#+\s*/, '')),
    )
    .filter((line) => line.length > 0)
}

// --- Values --------------------------------------------------------------------

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function westernDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
}

/** A cell's hours as a number, or `null` for text («-», «A», «BD», blank). */
export function cellNumber(text: string | null): number | null {
  if (text === null) return null
  const value = westernDigits(text).replace(/\s/g, '').replace(/,/g, '.')
  if (!/^\d+(\.\d+)?$/.test(value)) return null
  return Number(value)
}

/** A day label's day of the month: «7», «11/7», «7-Nov», «07/11/2026». */
export function dayOfLabel(text: string): number | null {
  const value = westernDigits(text).replace(/\s/g, '')
  let match = value.match(/^(\d{1,2})$/)
  if (match) return inDay(Number(match[1]))
  // m/d as the Imam Abdullah sheet writes it (11/1 .. 11/30), or d/m/yyyy.
  match = value.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/)
  if (match) return match[3] ? inDay(Number(match[1])) : inDay(Number(match[2]))
  match = value.match(/^(\d{1,2})[/.-]?[a-z\u0600-\u06ff]{3,}/i)
  if (match) return inDay(Number(match[1]))
  return null
}

function inDay(day: number): number | null {
  return day >= 1 && day <= 31 ? day : null
}

/** A key as compared between tiles: no spaces, upper case. */
export function normaliseKey(text: string | null): string {
  return westernDigits(text ?? '').replace(/\s/g, '').toUpperCase()
}

// --- One tile ------------------------------------------------------------------

/** A tile's reading mapped back on the grid. */
export interface TileCells {
  /** Grid row -> its cells for the tile's columns (`null` = not read). */
  rows: Map<number, (string | null)[]>
  /** Grid row -> the pasted key column as this tile read it. */
  keys: Map<number, string>
  /**
   * Grid row -> the cells of a row whose cell count was off, kept from the
   * start of the tile: never used as values, only to name the head.
   */
  loose: Map<number, (string | null)[]>
  /** The tile's head rows as read, cells for the tile's columns. */
  head: (string | null)[][]
  /** Grid rows of the tile that got no row of the reading. */
  missing: number[]
}

/** Trims empty cells at the ends while the row is longer than `want`. */
function fitRow(cells: string[], want: number): string[] | null {
  const row = [...cells]
  while (row.length > want && row[row.length - 1] === '') row.pop()
  while (row.length > want && row[0] === '') row.shift()
  return row.length === want ? row : null
}

/**
 * Maps one tile's table rows on the grid. The reading is aligned from the
 * BOTTOM: the tile's last grid row is the reading's last row. The rows above
 * the tile's own rows are the head (a merged head may come back as one row or
 * two). A row whose cell count is not the tile's column count is not
 * trusted: its cells stay `null`.
 */
export function mapTileRows(plan: TilePlan, tableRows: string[][]): TileCells {
  const keyCells = plan.keyCol === null ? 0 : 1
  const width = plan.cols.to - plan.cols.from
  const want = keyCells + width
  const gridRows = plan.rows.to - plan.rows.from
  const result: TileCells = {
    rows: new Map(),
    keys: new Map(),
    loose: new Map(),
    head: [],
    missing: [],
  }
  const ownCount = Math.min(gridRows, tableRows.length)
  const own = tableRows.slice(tableRows.length - ownCount)
  const above = tableRows.slice(0, tableRows.length - ownCount)
  for (let i = 0; i < gridRows - ownCount; i += 1) result.missing.push(plan.rows.from + i)
  own.forEach((cells, index) => {
    const gridRow = plan.rows.to - ownCount + index
    const fitted = fitRow(cells, want)
    if (!fitted) {
      result.rows.set(gridRow, Array<string | null>(width).fill(null))
      result.loose.set(gridRow, shortHeadRow(cells, width, keyCells))
      return
    }
    if (keyCells) result.keys.set(gridRow, fitted[0])
    result.rows.set(gridRow, fitted.slice(keyCells))
  })
  for (const cells of above) {
    const fitted = fitRow(cells, want)
    if (fitted) result.head.push(fitted.slice(keyCells))
    else result.head.push(shortHeadRow(cells, width, keyCells))
  }
  return result
}

/**
 * How well a tile was read: the share of its own grid rows that came back in
 * the right cell count. A reading that lost a column (the OCR sometimes drops
 * a whole column of a tile) scores low and the tile is read again.
 */
export function tileShape(plan: TilePlan, tableRows: string[][]): number {
  const expected = plan.rows.to - plan.rows.from
  if (expected <= 0) return 1
  const mapped = mapTileRows(plan, tableRows)
  let good = 0
  for (let row = plan.rows.from; row < plan.rows.to; row += 1) {
    const cells = mapped.rows.get(row)
    if (cells && cells.some((cell) => cell !== null)) good += 1
  }
  return good / expected
}

/**
 * A head row with fewer cells than the tile has columns (a merged «November»
 * over the days): kept as its own cells at the start, the rest `null`; the
 * table's head is built from the full rows first (`analyseHead`).
 */
function shortHeadRow(cells: string[], width: number, keyCells: number): (string | null)[] {
  const row: (string | null)[] = cells.slice(keyCells, keyCells + width)
  while (row.length < width) row.push(null)
  return row
}

// --- The table -----------------------------------------------------------------

export type ColumnKind = 'text' | 'day' | 'total'

export interface ExtractedColumn {
  /** The column's head as read (the day label for a day column). */
  label: string
  kind: ColumnKind
  /** The day of the month of a day column. */
  day?: number
}

/** The verdict of one row's check. */
export type RowStatus =
  /** The days sum to the printed total. */
  | 'ok'
  /** They do not. */
  | 'mismatch'
  /** No printed total to compare with (a blank or text total). */
  | 'no_total'
  /** A cell of the row could not be read: the row is not checked. */
  | 'unread'
  /** The sheet has no day columns the reader recognised. */
  | 'no_days'

export interface ExtractedRow {
  /** The grid row (1-based in messages). */
  gridRow: number
  cells: (string | null)[]
  /** The key column's value, or «صف N» when the sheet has none. */
  key: string
  status: RowStatus
  /** The sum of the day cells that are numbers. */
  calculated: number
  /** The printed total, when it is a number. */
  printed: number | null
  /** A tile read another key on this row (the stitch is doubtful). */
  keyConflict: boolean
}

export interface HeadAnalysis {
  /** The head rows (the rows above the first data row). */
  head: IndexRange
  columns: ExtractedColumn[]
  /** The key column, used to stitch and to name a row in messages. */
  keyCol: number | null
  /** Text of a merged head cell over the days («November-2026»). */
  daysCaption: string | null
}

const KEY_HEAD = /\br\.?\s*no\b|rental|ترقيم|رقم\s*الشركة/i
const TOTAL_HEAD = /total|مجموع|اجمالي|إجمالي/i

/** Whole-table head rows: grid row -> cells across every column. */
export type TableRows = Map<number, (string | null)[]>

/**
 * Reads the head from the first band.
 *
 * The head rows are read less reliably than the data rows (a merged
 * «November-2026» over the days, a «Total of Hours» spanning two rows: the
 * OCR may shift a head cell by one). So the head only GUESSES; the data
 * decides. The row of day labels (at least seven cells that read as days of
 * the month, mostly ascending) ends the head and gives a first guess of the
 * day columns. Then every run of columns (seven or more) and a total column
 * just after it are tried on the band's data rows, and the run whose sum
 * equals the total on the most rows wins — ties go to the run that best
 * matches the head's day labels and holds no column headed by other text.
 * Empty columns between the run and the total are days too (a 31st day in a
 * 30-day month). The key column is the one headed «R NO» / «Rental#», else
 * the one whose data cells are all different and hold digits.
 *
 * `bandRows` are the rows whose cells came back in the right count (`null`
 * cells otherwise); `looseRows` add the rows whose count was off, their cells
 * kept from the start of each tile, used for the head's words only.
 */
export function analyseHead(
  bandRows: TableRows,
  looseRows: TableRows,
  columnCount: number,
): HeadAnalysis {
  const gridRows = [...new Set([...bandRows.keys(), ...looseRows.keys()])].sort((a, b) => a - b)
  const loose = (row: number) => looseRows.get(row) ?? bandRows.get(row) ?? []
  let dayRow = -1
  let dayCount = 0
  for (const gridRow of gridRows) {
    const days = loose(gridRow).map((cell) => (cell ? dayOfLabel(cell) : null))
    const count = days.filter((day) => day !== null).length
    if (count >= 7 && count > dayCount && mostlyAscending(days)) {
      dayRow = gridRow
      dayCount = count
    }
  }
  const firstRow = gridRows[0] ?? 0
  const head: IndexRange = { from: firstRow, to: dayRow >= 0 ? dayRow + 1 : firstRow + 1 }
  const headRows = gridRows.filter((row) => row < head.to)
  const headDays = new Map<number, number>()
  if (dayRow >= 0)
    loose(dayRow).forEach((cell, col) => {
      const day = cell ? dayOfLabel(cell) : null
      if (day !== null && col < columnCount) headDays.set(col, day)
    })

  // The words over each column, the day labels left out.
  const words: string[] = []
  for (let col = 0; col < columnCount; col += 1) {
    const parts: string[] = []
    for (const row of headRows) {
      const text = (loose(row)[col] ?? '').trim()
      if (!text || parts.includes(text)) continue
      if (row === dayRow && dayOfLabel(text) !== null) continue
      parts.push(text)
    }
    words.push(parts.join(' '))
  }

  const dataRows = gridRows
    .filter((row) => row >= head.to)
    .map((row) => bandRows.get(row))
    .filter((cells): cells is (string | null)[] => Boolean(cells) && !cells!.some((cell) => cell === null))
  const layout = chooseDayLayout(dataRows, headDays, words, columnCount)

  const columns: ExtractedColumn[] = words.map((label) => ({ label, kind: 'text' }))
  let daysCaption: string | null = null
  if (layout) {
    const numbering = dayNumbering(layout.first, layout.last, headDays)
    for (let col = layout.first; col <= layout.last; col += 1) {
      const day = numbering(col)
      const read = headDays.get(col)
      columns[col] = {
        label: read !== undefined && read === day ? (loose(dayRow)[col] ?? '').trim() : String(day),
        kind: 'day',
        day,
      }
      // A word over the days (a merged «November-2026») is their caption.
      if (!daysCaption && words[col] && !TOTAL_HEAD.test(words[col])) daysCaption = words[col]
    }
    let label = words[layout.total]
    if (!TOTAL_HEAD.test(label)) {
      const near = [layout.total - 1, layout.total + 1, layout.total - 2, layout.total + 2]
        .map((col) => words[col] ?? '')
        .find((text) => TOTAL_HEAD.test(text))
      label = near ?? (label || 'TOTAL')
    }
    columns[layout.total] = { label, kind: 'total' }
  }
  const keyCol = chooseKeyColumn(columns, dataRows)
  return { head, columns, keyCol, daysCaption }
}

interface DayLayout {
  first: number
  last: number
  total: number
}

/**
 * The run of day columns and the total column that agree with the most data
 * rows (sum of the run = the total). Falls back to the head's guess when the
 * data cannot decide (fewer than two rows, or under 60% of them agree).
 */
function chooseDayLayout(
  rows: (string | null)[][],
  headDays: Map<number, number>,
  words: string[],
  columnCount: number,
): DayLayout | null {
  const guess = headGuess(headDays, words, columnCount)
  if (rows.length === 0) return guess
  const numbers = rows.map((row) => row.map((cell) => cellNumber(cell) ?? 0))
  const prefix = numbers.map((values) => {
    const sums = [0]
    for (const value of values) sums.push(sums[sums.length - 1] + value)
    return sums
  })
  const totals = rows.map((row) => row.map((cell) => cellNumber(cell)))
  // A day cell is blank, hours (24 at most) or a short mark («-», «A», «BD»);
  // a date, a plate or a name is not.
  const dayLike = Array.from({ length: columnCount }, (_, col) =>
    rows.every((row) => {
      const text = (row[col] ?? '').trim()
      const value = cellNumber(text)
      return value !== null ? value <= 24 : text.length <= 3
    }),
  )
  let best: {
    layout: DayLayout
    score: number
    foreign: number
    agree: number
    penalty: number
    size: number
  } | null = null
  for (let first = 0; first < columnCount; first += 1)
    for (let last = first + 6; last < columnCount - 1; last += 1)
      for (let total = last + 1; total <= Math.min(columnCount - 1, last + 3); total += 1) {
        let score = 0
        for (let r = 0; r < rows.length; r += 1) {
          const printed = totals[r][total]
          if (printed === null || printed === 0) continue
          const sum = prefix[r][last + 1] - prefix[r][first]
          if (Math.abs(sum - printed) < 0.005) score += 1
        }
        if (score === 0) continue
        let agree = 0
        let penalty = 0
        let foreign = 0
        for (let col = first; col <= last; col += 1) {
          if (!dayLike[col]) foreign += 1
          if (headDays.has(col)) agree += 1
          else if (words[col]) penalty += 1
        }
        for (const col of headDays.keys()) if (col < first || col > last) agree -= 1
        const candidate = {
          layout: { first, last, total },
          score,
          foreign,
          agree,
          penalty,
          size: last - first,
        }
        const order = (c: typeof candidate) => [c.score, -c.foreign, -c.penalty, c.agree, c.size]
        if (!best || isBetter(order(candidate), order(best))) best = candidate
      }
  if (!best || best.score < Math.max(2, Math.ceil(rows.length * 0.6))) return guess
  const layout = { ...best.layout }
  // Columns empty on every row between the days and the total are days.
  while (
    layout.last + 1 < layout.total &&
    rows.every((row) => (row[layout.last + 1] ?? '').trim() === '')
  )
    layout.last += 1
  return layout
}

/** Lexicographic comparison of two score lists, higher first. */
function isBetter(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/** The head's own guess: its day labels, the total after them. */
function headGuess(
  headDays: Map<number, number>,
  words: string[],
  columnCount: number,
): DayLayout | null {
  if (headDays.size < 7) return null
  const cols = [...headDays.keys()].sort((a, b) => a - b)
  const first = cols[0]
  const last = cols[cols.length - 1]
  let total = -1
  for (let col = last + 1; col < columnCount; col += 1)
    if (TOTAL_HEAD.test(words[col])) {
      total = col
      break
    }
  if (total < 0) total = last + 1
  return total < columnCount ? { first, last, total } : null
}

/**
 * The day of each column of the run: the numbering (first column + offset)
 * that most of the head's day labels agree with; the labels as read when
 * they agree on nothing (a cycle across two months).
 */
function dayNumbering(
  first: number,
  last: number,
  headDays: Map<number, number>,
): (col: number) => number {
  const votes = new Map<number, number>()
  for (const [col, day] of headDays)
    if (col >= first && col <= last) {
      const offset = day - (col - first)
      votes.set(offset, (votes.get(offset) ?? 0) + 1)
    }
  let offset = 1
  let most = 0
  for (const [candidate, count] of votes)
    if (count > most) {
      offset = candidate
      most = count
    }
  const span = last - first + 1
  if (most >= Math.max(1, headDays.size * 0.5) && offset >= 1 && offset + span - 1 <= 31)
    return (col) => col - first + offset
  return (col) => headDays.get(col) ?? col - first + 1
}

function mostlyAscending(days: (number | null)[]): boolean {
  const values = days.filter((day): day is number => day !== null)
  let ascending = 0
  for (let i = 1; i < values.length; i += 1) if (values[i] > values[i - 1]) ascending += 1
  return ascending >= (values.length - 1) * 0.7
}

function chooseKeyColumn(
  columns: ExtractedColumn[],
  rows: (string | null)[][],
): number | null {
  const firstDay = columns.findIndex((column) => column.kind === 'day')
  const before = firstDay < 0 ? columns.length : firstDay
  for (let col = 0; col < before; col += 1)
    if (KEY_HEAD.test(columns[col].label)) return col
  let best: number | null = null
  let bestScore = 0
  for (let col = 0; col < before; col += 1) {
    const values = rows.map((row) => (row[col] ?? '').trim()).filter(Boolean)
    if (values.length < Math.max(2, rows.length * 0.8)) continue
    const unique = new Set(values.map(normaliseKey)).size
    if (unique < values.length) continue
    const mixed = values.filter((value) => /\d/.test(value) && /[a-z\u0600-\u06ff]/i.test(value))
    const digits = values.filter((value) => /\d{2,}/.test(value))
    const score = mixed.length * 2 + digits.length
    if (score > bestScore) {
      best = col
      bestScore = score
    }
  }
  return best
}

/**
 * Checks one row: the sum of its day cells that are numbers against its
 * printed total. Text cells («-», «A», «BD») count as nothing, as on paper.
 */
export function checkRow(
  cells: (string | null)[],
  columns: ExtractedColumn[],
): Pick<ExtractedRow, 'status' | 'calculated' | 'printed'> {
  const dayIndexes = columns.flatMap((column, index) => (column.kind === 'day' ? [index] : []))
  const totalIndex = columns.findIndex((column) => column.kind === 'total')
  let calculated = 0
  let unread = false
  for (const index of dayIndexes) {
    const cell = cells[index]
    if (cell === null || cell === undefined) unread = true
    else calculated += cellNumber(cell) ?? 0
  }
  calculated = Math.round(calculated * 100) / 100
  if (dayIndexes.length === 0) return { status: 'no_days', calculated: 0, printed: null }
  const totalCell = totalIndex >= 0 ? cells[totalIndex] : ''
  if (totalCell === null || totalCell === undefined) unread = true
  const printed = cellNumber(totalCell ?? null)
  if (unread) return { status: 'unread', calculated, printed }
  if (printed === null) return { status: 'no_total', calculated, printed }
  return {
    status: Math.abs(printed - calculated) < 0.005 ? 'ok' : 'mismatch',
    calculated,
    printed,
  }
}

/** Every cell of the row is blank: a spacer, not a unit. */
function blankRow(cells: (string | null)[]): boolean {
  return cells.every((cell) => cell !== null && cell.trim() === '')
}

/**
 * Builds the rows below the head from the tiles' cells. `keysByTile` are the
 * keys the slices without the key column read for each row: a key that
 * differs from the row's own key column marks the stitch doubtful.
 */
export function assembleRows(
  table: TableRows,
  pastedKeys: Map<number, string[]>,
  analysis: HeadAnalysis,
  rowCount: number,
): ExtractedRow[] {
  const rows: ExtractedRow[] = []
  for (let gridRow = analysis.head.to; gridRow < rowCount; gridRow += 1) {
    const cells =
      table.get(gridRow) ?? Array<string | null>(analysis.columns.length).fill(null)
    if (blankRow(cells)) continue
    const own = analysis.keyCol === null ? null : cells[analysis.keyCol]
    const keyConflict =
      own !== null && own !== undefined
        ? (pastedKeys.get(gridRow) ?? []).some(
            (key) => normaliseKey(key) !== normaliseKey(own),
          )
        : false
    const check = checkRow(cells, analysis.columns)
    rows.push({
      gridRow,
      cells,
      key: own?.trim() || `#${gridRow - analysis.head.to + 1}`,
      ...check,
      // A doubtful stitch is never reported as a clean match.
      status: keyConflict && check.status === 'ok' ? 'unread' : check.status,
      keyConflict,
    })
  }
  return rows
}

/** The counts of a page's (or a file's) rows by verdict. */
export interface RowCounts {
  rows: number
  ok: number
  mismatch: number
  noTotal: number
  unread: number
}

export function countRows(rows: readonly Pick<ExtractedRow, 'status'>[]): RowCounts {
  return {
    rows: rows.length,
    ok: rows.filter((row) => row.status === 'ok').length,
    mismatch: rows.filter((row) => row.status === 'mismatch').length,
    noTotal: rows.filter((row) => row.status === 'no_total' || row.status === 'no_days').length,
    unread: rows.filter((row) => row.status === 'unread').length,
  }
}

// --- A picture without a ruled table -------------------------------------------

/**
 * Stitches the bands of a picture without grid lines: the widest row is the
 * head, the rows of every band follow in order, a row that repeats one of the
 * previous band's last rows (the overlap) is dropped. The result is marked
 * less certain by the caller.
 */
export function stitchFallbackBands(bands: string[][][]): {
  head: string[]
  rows: string[][]
} {
  const all = bands.flat()
  const width = Math.max(0, ...all.map((row) => row.length))
  const pad = (row: string[]) => [...row, ...Array<string>(Math.max(0, width - row.length)).fill('')]
  const headIndex = bands[0]?.findIndex((row) => row.length === width) ?? -1
  const head = headIndex >= 0 ? pad(bands[0][headIndex]) : Array<string>(width).fill('')
  const rows: string[][] = []
  const same = (a: string[], b: string[]) => a.join('\u0001') === b.join('\u0001')
  bands.forEach((band, bandIndex) => {
    const previousTail = rows.slice(-8)
    band.forEach((row, rowIndex) => {
      const padded = pad(row)
      if (bandIndex === 0 && rowIndex <= headIndex) return
      if (same(padded, head)) return
      if (padded.every((cell) => cell === '')) return
      if (previousTail.some((seen) => same(seen, padded))) return
      rows.push(padded)
    })
  })
  return { head, rows }
}
