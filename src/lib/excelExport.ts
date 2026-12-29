/**
 * Builds and downloads a formatted export file: one sheet, or several.
 *
 * This is the only module that imports `xlsx-js-style` (a drop-in fork of
 * SheetJS that can write cell styles); the parsers in `@/lib/excel` stay on
 * plain `xlsx`. Reach it through a dynamic import so the library is only
 * downloaded when someone presses an export button.
 *
 * Every exported file opens the same way: Arabic headers from the translation
 * system, a «Format as Table» look (a near-black header with white bold
 * text and light-grey banded rows), thin borders, comfortable row height and
 * padding, readable column widths, an autofilter on the header, a right-to-left
 * sheet for the Arabic interface, and timestamps that read as Saudi time
 * wherever the file is opened (see `@/lib/excelSheet`).
 *
 * Neither SheetJS build writes frozen panes, so the header row is not frozen.
 */
import * as XLSX from 'xlsx-js-style'
import {
  EXCEL_DATETIME_FORMAT,
  EXPORT_HEADER_HEIGHT_PT,
  EXPORT_ROW_HEIGHT_PT,
  exportCellStyle,
  exportColumnWidth,
  exportToneStyle,
  excelColumnLetter,
  sheetAoa,
  type ExcelColumn,
  type ExportCellStyle,
  type ExportCellTone,
  type ExportRowsOptions,
  type ExportSheetSpec,
  type StyledSheet,
} from '@/lib/excelSheet'

/** Excel rejects a sheet name longer than 31 characters or containing []:*?/\ */
function safeSheetName(name: string): string {
  return name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1'
}

/** One styled sheet: the cells, the widths, the look. */
function buildExportSheet<T>(
  columns: ExcelColumn<T>[],
  rows: T[],
  rtl: boolean,
): XLSX.WorkSheet {
  const aoa = sheetAoa(columns, rows)
  const sheet = XLSX.utils.aoa_to_sheet(aoa)

  sheet['!cols'] = columns.map((column) => ({
    wch: exportColumnWidth(column),
  }))
  sheet['!rows'] = aoa.map((_, rowIndex) => ({
    hpt: rowIndex === 0 ? EXPORT_HEADER_HEIGHT_PT : EXPORT_ROW_HEIGHT_PT,
  }))
  const lastColumn = excelColumnLetter(Math.max(0, columns.length - 1))
  sheet['!autofilter'] = { ref: `A1:${lastColumn}${aoa.length}` }

  // The same few style objects are shared by every cell of a kind, so the
  // workbook's style table stays a handful of entries however long the export.
  const headerText = exportCellStyle('header', rtl)
  const headerDate = exportCellStyle('header', rtl, true)
  const bodyText = exportCellStyle('text', rtl)
  const bodyDate = exportCellStyle('date', rtl)
  // Every second data row is banded, as an Excel table is.
  const bandText = exportCellStyle('text', rtl, false, true)
  const bandDate = exportCellStyle('date', rtl, false, true)
  // A centered column (the day columns) has the date cells' centered look but
  // its OWN style objects: the writer stores a date cell's number format on
  // the style object it carries, so a shared object would show a centered
  // number (10) as a date.
  const bodyCenter = exportCellStyle('date', rtl)
  const bandCenter = exportCellStyle('date', rtl, false, true)
  // One style object per tone (the coloured day cells), made when first met.
  const toneStyles = new Map<ExportCellTone, ExportCellStyle>()
  const toneStyle = (tone: ExportCellTone) => {
    let style = toneStyles.get(tone)
    if (!style) {
      style = exportToneStyle(tone)
      toneStyles.set(tone, style)
    }
    return style
  }

  columns.forEach((column, columnIndex) => {
    const isDate = column.type === 'date'
    const centered = !isDate && column.align === 'center'
    for (let rowIndex = 0; rowIndex < aoa.length; rowIndex += 1) {
      const address = XLSX.utils.encode_cell({ c: columnIndex, r: rowIndex })
      // An empty value writes no cell; it still needs the border and height.
      const cell = (sheet[address] ??= { t: 's', v: '' }) as XLSX.CellObject
      if (rowIndex === 0) {
        cell.s = isDate || centered ? headerDate : headerText
        continue
      }
      const tone = centered ? (column.tone?.(rows[rowIndex - 1]) ?? null) : null
      if (tone) {
        cell.s = toneStyle(tone)
        continue
      }
      const banded = rowIndex % 2 === 0
      cell.s = isDate
        ? banded
          ? bandDate
          : bodyDate
        : centered
          ? banded
            ? bandCenter
            : bodyCenter
          : banded
            ? bandText
            : bodyText
      // Date cells carry the display format; `aoa_to_sheet` wrote them as
      // plain numbers, which would otherwise show as a five-digit serial.
      if (isDate && typeof cell.v === 'number') {
        cell.t = 'n'
        cell.z = EXCEL_DATETIME_FORMAT
      }
    }
  })
  // The cells added above may extend nothing, but keep the used range exact.
  sheet['!ref'] = `A1:${lastColumn}${aoa.length}`
  return sheet
}

/** The styled workbook, before it is written; exposed so tests can inspect it. */
export function buildExportWorkbook<T>(
  sheetName: string,
  columns: ExcelColumn<T>[],
  rows: T[],
  options: Pick<ExportRowsOptions, 'rtl'> = {},
): XLSX.WorkBook {
  const rtl = Boolean(options.rtl)
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    workbook,
    buildExportSheet(columns, rows, rtl),
    safeSheetName(sheetName),
  )
  // `!rtl` on the sheet is ignored by SheetJS; the view lives on the workbook.
  workbook.Workbook = { Views: [{ RTL: rtl }] }
  return workbook
}

/**
 * The styled workbook of several sheets, before it is written; exposed so
 * tests can inspect it. Two sheets never share a name: a repeated one gets
 * its number.
 */
export function buildExportWorkbookSheets(
  sheets: readonly ExportSheetSpec[],
  options: Pick<ExportRowsOptions, 'rtl'> = {},
): XLSX.WorkBook {
  const rtl = Boolean(options.rtl)
  const workbook = XLSX.utils.book_new()
  const used = new Set<string>()
  sheets.forEach((spec, index) => {
    let name = safeSheetName(spec.name)
    if (used.has(name)) name = `${name.slice(0, 28)} ${index + 1}`
    used.add(name)
    XLSX.utils.book_append_sheet(
      workbook,
      buildExportSheet(spec.columns, spec.rows, rtl),
      name,
    )
  })
  // One view per sheet, so every sheet opens right-to-left.
  workbook.Workbook = { Views: sheets.map(() => ({ RTL: rtl })) }
  return workbook
}

function withXlsxSuffix(fileName: string): string {
  return fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`
}

export function exportRowsToExcel<T>(
  sheetName: string,
  columns: ExcelColumn<T>[],
  rows: T[],
  options: ExportRowsOptions,
) {
  const workbook = buildExportWorkbook(sheetName, columns, rows, options)
  XLSX.writeFile(workbook, withXlsxSuffix(options.fileName))
}

/**
 * 0266: the workbook of free-form sheets (`StyledSheet`), before it is
 * written; exposed so tests can inspect it. A formula cell carries its
 * computed value too, so the file shows the numbers before Excel
 * recalculates.
 */
export function buildStyledWorkbook(sheets: readonly StyledSheet[]): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  const used = new Set<string>()
  sheets.forEach((spec, index) => {
    const sheet: XLSX.WorkSheet = {}
    let lastColumn = 0
    spec.rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (!cell) return
        lastColumn = Math.max(lastColumn, c)
        const address = XLSX.utils.encode_cell({ r, c })
        const out: XLSX.CellObject =
          typeof cell.value === 'number'
            ? { t: 'n', v: cell.value }
            : { t: 's', v: cell.value ?? '' }
        if (cell.formula) out.f = cell.formula
        if (cell.numberFormat) out.z = cell.numberFormat
        if (cell.style) out.s = cell.style
        sheet[address] = out
      })
    })
    sheet['!ref'] = `A1:${excelColumnLetter(Math.max(lastColumn, spec.widths.length - 1))}${Math.max(1, spec.rows.length)}`
    sheet['!cols'] = spec.widths.map((wch) => ({ wch }))
    if (spec.heights)
      sheet['!rows'] = spec.heights.map((hpt) => (hpt ? { hpt } : {}))
    if (spec.merges?.length)
      sheet['!merges'] = spec.merges.map(({ r0, c0, r1, c1 }) => ({
        s: { r: r0, c: c0 },
        e: { r: r1, c: c1 },
      }))
    if (spec.margins)
      sheet['!margins'] = { ...spec.margins, header: 0.2, footer: 0.2 }
    let name = safeSheetName(spec.name)
    if (used.has(name)) name = `${name.slice(0, 28)} ${index + 1}`
    used.add(name)
    XLSX.utils.book_append_sheet(workbook, sheet, name)
  })
  workbook.Workbook = { Views: sheets.map((spec) => ({ RTL: Boolean(spec.rtl) })) }
  return workbook
}

export function exportStyledSheetsToExcel(
  sheets: readonly StyledSheet[],
  fileName: string,
) {
  XLSX.writeFile(buildStyledWorkbook(sheets), withXlsxSuffix(fileName))
}

/** A file with several sheets (the visits export with its day columns). */
export function exportSheetsToExcel(
  sheets: readonly ExportSheetSpec[],
  options: ExportRowsOptions,
) {
  const workbook = buildExportWorkbookSheets(sheets, options)
  XLSX.writeFile(workbook, withXlsxSuffix(options.fileName))
}
