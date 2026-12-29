/**
 * Writes the «كشف حساب» Excel file with the company logo (owner 2026-12-29,
 * «اضف الشعار»). The other exports stay on `@/lib/excelExport`:
 * `xlsx-js-style` cannot place a picture, so this one file is written by
 * `exceljs`. Reach this module through a dynamic import only: it is the one
 * place that loads that library (about 1 MB, 260 KB compressed).
 *
 * The library's own browser build is imported by path, not the package's
 * default entry (which needs Node's fs and streams), so the client, the
 * server build and the tests all load the same file.
 */
import { Workbook, type Style } from 'exceljs/dist/exceljs.min.js'
import { excelColumnLetter, type ExportCellStyle } from '@/lib/excelSheet'
import { LETTERHEAD, LETTERHEAD_LOGO } from '@/lib/letterhead'
import {
  buildStatementSheet,
  type StatementExcelInput,
  type StatementSheet,
} from '@/lib/receivableStatementExcel'

/** What the site's other writer adds to a column's width in characters. */
const WIDTH_PADDING = 0.83203125
const EMU_PER_PIXEL = 9525
const XLSX_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** The first bytes of a PNG: the site answers an unknown path with a page. */
const PNG = [0x89, 0x50, 0x4e, 0x47]

/** The logo's bytes, or `null`: the file is made without it then. */
export async function loadStatementLogo(): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(LETTERHEAD_LOGO.src, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return null
    const bytes = await response.arrayBuffer()
    const head = new Uint8Array(bytes.slice(0, PNG.length))
    return PNG.every((byte, index) => head[index] === byte) ? bytes : null
  } catch {
    return null
  }
}

function cellStyle(
  style: ExportCellStyle,
  numberFormat?: string,
): Partial<Style> {
  const { font, alignment, border, fill } = style
  const argb = (color: { rgb: string }) => ({ argb: `FF${color.rgb}` })
  const side = (name: keyof ExportCellStyle['border']) =>
    border[name] && {
      [name]: { style: border[name].style, color: argb(border[name].color) },
    }
  return {
    font: {
      name: font.name,
      size: font.sz,
      color: argb(font.color),
      ...(font.bold ? { bold: true } : {}),
    },
    alignment: {
      horizontal: alignment.horizontal,
      vertical: 'middle',
      ...(alignment.indent ? { indent: alignment.indent } : {}),
      ...(alignment.wrapText ? { wrapText: true } : {}),
    },
    border: {
      ...side('top'),
      ...side('bottom'),
      ...side('left'),
      ...side('right'),
    },
    ...(fill
      ? {
          fill: {
            type: 'pattern',
            pattern: 'solid',
            fgColor: argb(fill.fgColor),
          },
        }
      : {}),
    ...(numberFormat ? { numFmt: numberFormat } : {}),
  }
}

/** The workbook of a statement sheet, before it is written. */
export function buildStatementWorkbook(
  spec: StatementSheet,
  logo: ArrayBuffer | null,
): Workbook {
  const workbook = new Workbook()
  // The file's author; left empty, the library writes «Unknown».
  workbook.creator = LETTERHEAD.nameEn
  workbook.lastModifiedBy = LETTERHEAD.nameEn
  const sheet = workbook.addWorksheet(spec.name, {
    views: [{ rightToLeft: Boolean(spec.rtl) }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      ...(spec.margins
        ? { margins: { ...spec.margins, header: 0.2, footer: 0.2 } }
        : {}),
    },
  })
  spec.widths.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width + WIDTH_PADDING
  })
  spec.rows.forEach((cells, r) => {
    const row = sheet.getRow(r + 1)
    const height = spec.heights?.[r]
    if (height) row.height = height
    cells.forEach((cell, c) => {
      if (!cell) return
      const out = row.getCell(c + 1)
      out.value = cell.formula
        ? { formula: cell.formula, result: cell.value ?? undefined }
        : (cell.value ?? '')
      if (cell.style) out.style = cellStyle(cell.style, cell.numberFormat)
    })
  })
  spec.merges?.forEach(({ r0, c0, r1, c1 }) =>
    sheet.mergeCellsWithoutStyle(r0 + 1, c0 + 1, r1 + 1, c1 + 1),
  )
  if (spec.logo && logo) {
    const { column, offset, top, width, height } = spec.logo
    sheet.addImage(workbook.addImage({ buffer: logo, extension: 'png' }), {
      tl: {
        nativeCol: column,
        nativeColOff: Math.round(offset * EMU_PER_PIXEL),
        nativeRow: 0,
        nativeRowOff: Math.round(top * EMU_PER_PIXEL),
        // The exact offsets: the library reads them, its types leave them out.
      } as unknown as { col: number; row: number },
      ext: { width, height },
    })
  }
  return workbook
}

/**
 * The file's bytes, with two lines the library has no setting for, corrected
 * as the file is packed:
 *
 * - An invoice number is text made of digits, and Excel marks such a cell with
 *   a green corner unless the sheet says not to.
 * - The library ties the workbook's own font to the theme, and Excel measures
 *   the columns by that font: they came out 15% wider than in the file the
 *   other writer makes, and the page shrank to hold them.
 */
export async function statementWorkbookBytes(
  workbook: Workbook,
  spec: StatementSheet,
): Promise<ArrayBuffer> {
  type Zip = { append: (data: unknown, options: { name: string }) => void }
  type Step = (zip: Zip, model: unknown) => Promise<void>
  const writer = workbook.xlsx as typeof workbook.xlsx & {
    addWorksheets: Step
    addStyles: Step
  }
  const correct =
    (step: Step, name: string, change: (xml: string) => string): Step =>
    (zip, model) =>
      step.call(
        writer,
        {
          append: (data, options) =>
            zip.append(
              typeof data === 'string' && options.name === name
                ? change(data)
                : data,
              options,
            ),
        },
        model,
      )
  const range = `A1:${excelColumnLetter(spec.widths.length - 1)}${spec.rows.length}`
  const quiet = `<ignoredErrors><ignoredError sqref="${range}" numberStoredAsText="1"/></ignoredErrors>`
  writer.addWorksheets = correct(
    writer.addWorksheets,
    'xl/worksheets/sheet1.xml',
    (xml) => xml.replace(/<drawing |<\/worksheet>/, (tag) => quiet + tag),
  )
  writer.addStyles = correct(writer.addStyles, 'xl/styles.xml', (xml) =>
    xml.replace('<scheme val="minor"/>', ''),
  )
  return writer.writeBuffer()
}

/** Makes the statement's file and hands it to the browser to save. */
export async function downloadStatementExcel(
  input: Omit<StatementExcelInput, 'withLogo'>,
  fileName: string,
): Promise<void> {
  const logo = await loadStatementLogo()
  const spec = buildStatementSheet({ ...input, withLogo: logo !== null })
  const bytes = await statementWorkbookBytes(
    buildStatementWorkbook(spec, logo),
    spec,
  )
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_TYPE }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${fileName}.xlsx`
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Late enough for a slow phone to have started the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
