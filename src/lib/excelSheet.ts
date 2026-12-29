/**
 * The pure half of the formatted Excel exports: column descriptions, the
 * Saudi-time date serial, the cell matrix and the look of the sheet.
 *
 * Nothing here imports a spreadsheet library, so the column files
 * (`visitsList`, `movementExcel`, `adminHomeExport`) and the unit tests can use
 * it without downloading or loading one. The workbook itself is written by
 * `@/lib/excelExport`, the only place that imports `xlsx-js-style`; the import
 * parsers in `@/lib/excel` stay on plain `xlsx`.
 */

/** Excel's own date format code; `hh` is 24-hour in a workbook number format. */
export const EXCEL_DATETIME_FORMAT = 'dd/mm/yyyy hh:mm'

/** Days between Excel's epoch (1899-12-30) and the Unix epoch. */
const EXCEL_EPOCH_DAYS = 25569
const MINUTES_PER_DAY = 24 * 60
/** Saudi Arabia is UTC+03:00 all year, exactly as `@/lib/saudiTime` assumes. */
const SAUDI_OFFSET_MINUTES = 3 * 60

/**
 * An instant as an Excel date serial in Saudi time, or `null` when it is
 * missing or unparseable.
 *
 * A real date cell is written rather than pre-formatted text so the column
 * still sorts and filters as a date in Excel. The serial is computed from the
 * UTC instant plus a fixed +03:00, never from the machine's timezone, so the
 * file shows the same Saudi wall-clock time on every device — the same rule
 * the reports and the dashboard already follow. Whole minutes are used because
 * the display format stops at minutes, and a rounded serial avoids a value
 * like 23:59:59.9995 rendering as the next minute.
 */
export function saudiExcelSerial(
  value: string | null | undefined,
): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) return null
  const minutes = Math.round(ms / 60000) + SAUDI_OFFSET_MINUTES
  return EXCEL_EPOCH_DAYS + minutes / MINUTES_PER_DAY
}

export type ExcelCellValue = string | number | null

/**
 * One exported column.
 *
 * `type: 'date'` means `value` returns an ISO timestamp, which the writer
 * converts to a Saudi-time date cell; everything else is written as given.
 * Badges and enums are converted to plain text by `value` (دخول / خروج), never
 * exported as a code the reader would have to decode.
 */
export interface ExcelColumn<T> {
  /**
   * wave-15-export: a stable id for the column, used by the export dialog to
   * select and remember columns (`@/lib/exportOptions`). The writer ignores
   * it; a column without a key cannot be deselected.
   */
  key?: string
  /**
   * wave-15-export: always exported (the equipment, the movement type or
   * visit state and the main date); the export dialog shows it checked and
   * disabled. The writer ignores it.
   */
  mandatory?: boolean
  /**
   * wave-15-export-fields: the heading the export dialog lists the column
   * under (consecutive columns with the same group share one heading). The
   * writer ignores it.
   */
  group?: string
  header: string
  /** Column width in characters; a sensible default is used when omitted. */
  width?: number
  type?: 'text' | 'date'
  /**
   * Centers the header and the cells (the narrow day columns of the visits
   * export). A date column is centered whatever this says.
   */
  align?: 'center'
  /**
   * A light fill for a cell of a centered column, by what it holds (the day
   * columns: hours, workshop, no record, Friday); `null` = the plain look.
   */
  tone?: (row: T) => ExportCellTone | null
  value: (row: T) => ExcelCellValue
}

/** The fills of the day columns (owner 2026-11-16, «والوان فاتحة»). */
export type ExportCellTone = 'hours' | 'workshop' | 'unrecorded' | 'friday'

/**
 * One sheet of a file with several sheets (the visits export with its day
 * columns: the visits, one row per unit, the legend). The row type is erased
 * so sheets of different rows travel in one array; build it with `sheetSpec`.
 */
export interface ExportSheetSpec {
  name: string
  columns: ExcelColumn<unknown>[]
  rows: unknown[]
}

export function sheetSpec<T>(
  name: string,
  columns: ExcelColumn<T>[],
  rows: T[],
): ExportSheetSpec {
  return {
    name,
    columns: columns as unknown as ExcelColumn<unknown>[],
    rows,
  }
}

export interface ExportRowsOptions {
  /** File name, with or without the `.xlsx` suffix. */
  fileName: string
  /** Right-to-left sheet layout; pass `lang === 'ar'`. */
  rtl?: boolean
}

export const DEFAULT_COLUMN_WIDTH = 16

/** `0 -> A`, `26 -> AA`; the autofilter needs the last column's letter. */
export function excelColumnLetter(index: number): string {
  let rest = Math.max(0, Math.trunc(index))
  let letter = ''
  for (;;) {
    letter = String.fromCharCode(65 + (rest % 26)) + letter
    if (rest < 26) return letter
    rest = Math.floor(rest / 26) - 1
  }
}

/**
 * The sheet's cells, headers first.
 *
 * Kept pure and separate from the workbook so the headers, the column order
 * and the Saudi-time conversion can be unit-tested without a spreadsheet
 * library. A `null` cell is written as an empty cell rather than the string
 * "null"; an em dash is never written, because in a spreadsheet a placeholder
 * character blocks filtering and aggregation.
 */
export function sheetAoa<T>(
  columns: ExcelColumn<T>[],
  rows: T[],
): ExcelCellValue[][] {
  return [
    columns.map((column) => column.header),
    ...rows.map((row) =>
      columns.map((column) => {
        const value = column.value(row)
        if (column.type === 'date')
          return typeof value === 'string' ? saudiExcelSerial(value) : null
        return value ?? null
      }),
    ),
  ]
}

// ============ SHEET LOOK ============
//
// One look for every export, a «Format as Table» look (owner 2026-10-29,
// «اضف الوان، وformat as table»; drawn with cell styles because SheetJS
// cannot write a real Excel table; the owner chose black over blue, green,
// teal and orange): a near-black header with white bold text, light-grey
// banded rows, thin light-grey borders, comfortable row height, text indented
// from the edge it is read from.

/** Row heights in points. */
export const EXPORT_HEADER_HEIGHT_PT = 30
export const EXPORT_ROW_HEIGHT_PT = 24

/**
 * Extra characters added to every column width so indented text never clips.
 * A column's own `width` stays the width of its content.
 */
export const EXPORT_WIDTH_PADDING = 4

const BORDER_COLOR = 'D1D5DB'
const HEADER_FILL = '1F2937'
const HEADER_TEXT = 'FFFFFF'
const BODY_TEXT = '1F2937'
/** Every second data row (the table's banding). */
const BAND_FILL = 'F3F4F6'

/** A cell style in `xlsx-js-style`'s shape, described without importing it. */
export interface ExportCellStyle {
  font: { name: string; sz: number; bold?: boolean; color: { rgb: string } }
  alignment: {
    horizontal: 'left' | 'center' | 'right'
    vertical: 'center'
    indent?: number
    /** 0266: a long head wraps inside its cell. */
    wrapText?: boolean
  }
  border: Record<
    'top' | 'bottom' | 'left' | 'right',
    { style: 'thin'; color: { rgb: string } }
  >
  fill?: { patternType: 'solid'; fgColor: { rgb: string } }
}

export type ExportCellKind = 'header' | 'text' | 'date'

function thinBorder(): ExportCellStyle['border'] {
  const side = { style: 'thin', color: { rgb: BORDER_COLOR } } as const
  return { top: side, bottom: side, left: side, right: side }
}

/**
 * The style of one cell.
 *
 * Text (and the header above it) sits against the edge a reader starts from —
 * right in a right-to-left sheet — with an indent of one so it never touches
 * the border. Date cells are centered because their width is fixed. Every cell
 * is vertically centered.
 */
export function exportCellStyle(
  kind: ExportCellKind,
  rtl: boolean,
  headerCentered = false,
  banded = false,
): ExportCellStyle {
  const centered = kind === 'date' || (kind === 'header' && headerCentered)
  const style: ExportCellStyle = {
    font: {
      name: 'Calibri',
      sz: 11,
      color: { rgb: kind === 'header' ? HEADER_TEXT : BODY_TEXT },
      ...(kind === 'header' ? { bold: true } : {}),
    },
    alignment: centered
      ? { horizontal: 'center', vertical: 'center' }
      : { horizontal: rtl ? 'right' : 'left', vertical: 'center', indent: 1 },
    border: thinBorder(),
  }
  if (kind === 'header')
    style.fill = { patternType: 'solid', fgColor: { rgb: HEADER_FILL } }
  else if (banded)
    style.fill = { patternType: 'solid', fgColor: { rgb: BAND_FILL } }
  return style
}

/**
 * Light fills with a darker text of the same hue (owner 2026-11-16: «الساعات
 * اخضر, الصيانة برتقالي, بدون تسجيل احمر والجمعة مطفي, والوان فاتحة»).
 */
const TONE_COLORS: Record<ExportCellTone, { fill: string; text: string }> = {
  hours: { fill: 'DCFCE7', text: '166534' },
  workshop: { fill: 'FFEDD5', text: '9A3412' },
  unrecorded: { fill: 'FEE2E2', text: '991B1B' },
  friday: { fill: 'E5E7EB', text: '9CA3AF' },
}

/** The style of a toned cell: centered, bordered, its fill and text colour. */
export function exportToneStyle(tone: ExportCellTone): ExportCellStyle {
  const colors = TONE_COLORS[tone]
  return {
    font: { name: 'Calibri', sz: 11, color: { rgb: colors.text } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: thinBorder(),
    fill: { patternType: 'solid', fgColor: { rgb: colors.fill } },
  }
}

// ============ FREE-FORM SHEETS ============
//
// 0266 («استخراج كروت الساعات»): a sheet laid out cell by cell — a title
// line, formulas, merged cells — written by `exportStyledSheetsToExcel`. The
// cells carry the same style objects as the exports above.

/** One cell: a value, or a formula with its computed value; a style. */
export interface StyledCell {
  value: string | number | null
  /** A formula without the leading `=`; `value` is its computed result. */
  formula?: string
  style?: ExportCellStyle
  /** A number format, e.g. `0` or `0.##`. */
  numberFormat?: string
}

export interface StyledSheet {
  name: string
  /** Row-major; a `null` cell is left empty. */
  rows: (StyledCell | null)[][]
  /** Column widths in characters. */
  widths: number[]
  /** Row heights in points, by row index (missing = Excel's default). */
  heights?: (number | undefined)[]
  /** Merged ranges, zero-based and inclusive. */
  merges?: { r0: number; c0: number; r1: number; c1: number }[]
  /** Page margins in inches, for a sheet that is printed. */
  margins?: { left: number; right: number; top: number; bottom: number }
  rtl?: boolean
}

/** A column's width in characters, with room for the indent. */
export function exportColumnWidth<T>(column: ExcelColumn<T>): number {
  return (column.width ?? DEFAULT_COLUMN_WIDTH) + EXPORT_WIDTH_PADDING
}
