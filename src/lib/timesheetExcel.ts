import {
  exportCellStyle,
  excelColumnLetter,
  type ExportCellStyle,
  type StyledCell,
  type StyledSheet,
} from '@/lib/excelSheet'
import { cellNumber, type ExtractedColumn, type ExtractedRow } from '@/lib/timesheetRead'

/**
 * «استخراج كروت الساعات» (owner 2026-12-21): the Excel file of a read
 * timesheet, in the look of the sample the owner saw
 * (`timesheet-imam-abdullah-nov-2026.xlsx`): one sheet per page of the PDF
 * (or per picture), a title line with the sheet's own heading, every column
 * as read in the order of the paper (left to right), then «المجموع
 * المحسوب» (a SUM of the days), «الفرق» (calculated − printed, yellow when
 * not zero) and «ايام العمل» (a COUNT of the days with hours), and a totals
 * row. A cell the reading could not fill is left empty in light red.
 *
 * Pure (the workbook is written by `exportStyledSheetsToExcel`).
 */

export interface SheetSource {
  fileName: string
  pageNumber: number
  title: string | null
  columns: ExtractedColumn[]
  rows: ExtractedRow[]
  ruled: boolean
  failedTiles: number
}

export interface SheetLabels {
  /** «المجموع المحسوب», «الفرق», «ايام العمل», «المجموع». */
  calculated: string
  difference: string
  workedDays: string
  total: string
  /** «صفحة {n}» (a sheet's name when one file was read). */
  page: (n: number) => string
  /** A column with no head as read: «عمود {n}». */
  column: (n: number) => string
  /** The note under the title. */
  note: (fileName: string, page: number) => string
  /** Added to the note of a page read without grid lines. */
  lessCertain: string
  /** Added to the note of a page with tiles that did not come back. */
  incomplete: string
}

const TEXT = '1F2937'
const MUTED = '6B7280'
const YELLOW = 'FFE699'
const UNREAD = 'FEE2E2'
const FRIDAY = 'E5E7EB'

function style(
  base: ExportCellStyle,
  change: { bold?: boolean; fill?: string; color?: string; size?: number; wrap?: boolean },
): ExportCellStyle {
  return {
    ...base,
    font: {
      ...base.font,
      ...(change.bold ? { bold: true } : {}),
      ...(change.size ? { sz: change.size } : {}),
      ...(change.color ? { color: { rgb: change.color } } : {}),
    },
    alignment: { ...base.alignment, ...(change.wrap ? { wrapText: true } : {}) },
    ...(change.fill ? { fill: { patternType: 'solid', fgColor: { rgb: change.fill } } } : {}),
  }
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  يناير: 1, فبراير: 2, مارس: 3, ابريل: 4, أبريل: 4, مايو: 5, يونيو: 6, يوليو: 7, اغسطس: 8,
  أغسطس: 8, سبتمبر: 9, اكتوبر: 10, أكتوبر: 10, نوفمبر: 11, ديسمبر: 12,
}

/** The sheet's month from its texts («November 2026», «November-2026»). */
export function monthOfSheet(texts: (string | null | undefined)[]): { year: number; month: number } | null {
  for (const text of texts) {
    if (!text) continue
    const pattern = /([a-z\u0600-\u06ff]{3,})[\s\-,./]*((?:19|20)\d{2})/gi
    let match: RegExpExecArray | null
    while ((match = pattern.exec(text))) {
      const word = match[1].toLowerCase()
      const month = MONTHS[word] ?? MONTHS[word.slice(0, 3)]
      if (month) return { year: Number(match[2]), month }
    }
  }
  return null
}

/** Whether a day of the sheet's month is a Friday. */
function isFriday(month: { year: number; month: number } | null, day: number | undefined): boolean {
  if (!month || !day) return false
  return new Date(Date.UTC(month.year, month.month - 1, day)).getUTCDay() === 5
}

/** A text column's cell: a plain number stays a number (S/N), else text. */
function textValue(text: string): string | number {
  const trimmed = text.trim()
  return /^(0|[1-9]\d{0,8})$/.test(trimmed) ? Number(trimmed) : trimmed
}

function sumOf(indexes: number[], row: number): string {
  const letters = indexes.map((index) => excelColumnLetter(index))
  const contiguous = indexes.every((index, i) => i === 0 || index === indexes[i - 1] + 1)
  return contiguous
    ? `${letters[0]}${row}:${letters[letters.length - 1]}${row}`
    : letters.map((letter) => `${letter}${row}`).join(',')
}

function widthOf(column: ExtractedColumn, rows: ExtractedRow[], index: number): number {
  if (column.kind === 'day') return 5.5
  const longest = Math.max(
    column.label.length * 0.8,
    ...rows.map((row) => (row.cells[index] ?? '').length),
  )
  return Math.min(40, Math.max(column.kind === 'total' ? 9 : 6, Math.ceil(longest) + 2))
}

/** One page's worksheet. */
export function buildTimesheetSheet(source: SheetSource, labels: SheetLabels, name: string): StyledSheet {
  const columns = source.columns
  const dayIndexes = columns.flatMap((column, index) => (column.kind === 'day' ? [index] : []))
  const totalIndex = columns.findIndex((column) => column.kind === 'total')
  const hasCheck = dayIndexes.length > 0
  const extra = hasCheck ? [labels.calculated, labels.difference, labels.workedDays] : []
  const width = columns.length + extra.length
  const month = monthOfSheet([source.title, ...columns.map((column) => column.label)])

  const body = exportCellStyle('text', false)
  const center = exportCellStyle('date', false)
  const header = style(exportCellStyle('header', false, true), { wrap: true })
  const title = style(body, { bold: true, size: 13 })
  const note = style(body, { color: MUTED, size: 10 })
  const bold = style(center, { bold: true })
  const yellow = style(bold, { fill: YELLOW })
  const unread = style(center, { fill: UNREAD })
  const friday = style(center, { fill: FRIDAY, color: TEXT })
  const borderless = (cell: ExportCellStyle): ExportCellStyle => ({
    ...cell,
    border: {} as ExportCellStyle['border'],
  })

  const rows: (StyledCell | null)[][] = []
  const pad = (cells: (StyledCell | null)[]) => {
    while (cells.length < width) cells.push(null)
    return cells
  }
  const noteParts = [labels.note(source.fileName, source.pageNumber)]
  if (!source.ruled) noteParts.push(labels.lessCertain)
  if (source.failedTiles > 0) noteParts.push(labels.incomplete)
  rows.push(pad([{ value: source.title || source.fileName, style: borderless(title) }]))
  rows.push(pad([{ value: noteParts.join(' '), style: borderless(note) }]))
  rows.push(
    pad(
      [...columns.map((column, index) => column.label || labels.column(index + 1)), ...extra].map(
        (label) => ({ value: label, style: header }),
      ),
    ),
  )
  const firstDataRow = rows.length + 1 // 1-based Excel row
  source.rows.forEach((row) => {
    const excelRow = rows.length + 1
    const cells: (StyledCell | null)[] = columns.map((column, index) => {
      const cell = row.cells[index]
      if (cell === null || cell === undefined) return { value: null, style: unread }
      if (column.kind === 'text') {
        const value = textValue(cell)
        return { value, style: typeof value === 'number' ? center : body }
      }
      const number = cellNumber(cell)
      const cellStyle =
        column.kind === 'total' ? bold : isFriday(month, column.day) ? friday : center
      return number === null
        ? { value: cell.trim(), style: cellStyle }
        : { value: number, style: cellStyle, numberFormat: '0.##' }
    })
    if (hasCheck) {
      const sum = sumOf(dayIndexes, excelRow)
      const calc = excelColumnLetter(columns.length)
      const printed = totalIndex >= 0 ? `${excelColumnLetter(totalIndex)}${excelRow}` : '0'
      const difference = row.calculated - (row.printed ?? 0)
      cells.push({ value: row.calculated, formula: `SUM(${sum})`, style: bold, numberFormat: '0.##' })
      cells.push({
        value: Math.round(difference * 100) / 100,
        formula: `${calc}${excelRow}-${printed}`,
        style: row.status === 'mismatch' || (row.printed === null && row.calculated !== 0) ? yellow : bold,
        numberFormat: '0.##',
      })
      cells.push({
        value: dayIndexes.filter((index) => cellNumber(row.cells[index] ?? null) !== null).length,
        formula: `COUNT(${sum})`,
        style: bold,
        numberFormat: '0',
      })
    }
    rows.push(pad(cells))
  })
  const lastDataRow = rows.length
  if (hasCheck && source.rows.length > 0) {
    const cells: (StyledCell | null)[] = columns.map(() => null)
    const labelAt = Math.max(0, dayIndexes[0] - 1)
    cells[labelAt] = { value: labels.total, style: style(body, { bold: true }) }
    const summed = [...dayIndexes, ...(totalIndex >= 0 ? [totalIndex] : [])]
    for (const index of [...summed, columns.length, columns.length + 1]) {
      const letter = excelColumnLetter(index)
      const value =
        index === columns.length
          ? source.rows.reduce((sum, row) => sum + row.calculated, 0)
          : index === columns.length + 1
            ? source.rows.reduce((sum, row) => sum + row.calculated - (row.printed ?? 0), 0)
            : source.rows.reduce((sum, row) => sum + (cellNumber(row.cells[index] ?? null) ?? 0), 0)
      cells[index] = {
        value: Math.round(value * 100) / 100,
        formula: `SUM(${letter}${firstDataRow}:${letter}${lastDataRow})`,
        style: bold,
        numberFormat: '0.##',
      }
    }
    rows.push(pad(cells))
  }
  const widths = [
    ...columns.map((column, index) => widthOf(column, source.rows, index)),
    ...extra.map(() => 11),
  ]
  return {
    name,
    rows,
    widths,
    heights: [24, 18, 36],
    merges: width > 1
      ? [
          { r0: 0, c0: 0, r1: 0, c1: width - 1 },
          { r0: 1, c0: 0, r1: 1, c1: width - 1 },
        ]
      : [],
    rtl: false,
  }
}

/** Every page's sheet; a sheet is named by its page («صفحة 2»). */
export function buildTimesheetWorkbookSheets(
  sources: SheetSource[],
  labels: SheetLabels,
): StyledSheet[] {
  const files = new Set(sources.map((source) => source.fileName))
  return sources.map((source, index) => {
    const base = source.fileName.replace(/\.[a-z0-9]+$/i, '')
    const name =
      files.size > 1 ? `${index + 1} ${base}`.slice(0, 31) : labels.page(source.pageNumber)
    return buildTimesheetSheet(source, labels, name)
  })
}

/** The file's name: the first file's own name, as Excel. */
export function timesheetFileName(sources: Pick<SheetSource, 'fileName'>[]): string {
  const base = (sources[0]?.fileName ?? 'timesheet').replace(/\.[a-z0-9]+$/i, '')
  return `${base} - Excel.xlsx`
}
