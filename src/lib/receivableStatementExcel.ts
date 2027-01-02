import type { Language, TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  excelColumnLetter,
  exportCellStyle,
  type ExportCellStyle,
  type StyledCell,
  type StyledSheet,
} from '@/lib/excelSheet'
import {
  LETTERHEAD,
  LETTERHEAD_CONTACTS,
  LETTERHEAD_LOGO,
} from '@/lib/letterhead'
import {
  amountOf,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  RECEIVABLE_STATEMENT_MODE_LABEL,
  statementProject,
  statementReference,
  statementRowLabel,
  statementTotals,
  statementWorkMonth,
  type ReceivableAgeBand,
  type ReceivableStatementMode,
  type ReceivableStatementRow,
} from '@/lib/receivables'

/**
 * «كشف حساب» as an Excel file (owner 2026-12-29, «كشف PDF عربي انقليزي وكشف
 * EXCEL عربي وانقليزي»): the printed sheet's content cell by cell, in Arabic
 * (right to left) or English. The balance of each row, the totals and «اجمالي
 * الرصيد» are formulas; the ages are values (they come from the items, not
 * from the rows). The logo and «C.R.» stand at the top as on the letterhead
 * (owner 2026-12-29, «اضف الشعار»); without the logo, the company's name.
 * In «المتبقي فقط» (`mode: 'open'`) a line's last column is its amount less
 * what was settled, and the total of that column is the sum of the lines.
 *
 * Pure (the workbook is written by `@/lib/receivableStatementWorkbook`).
 */
export interface StatementExcelInput {
  lang: Language
  mode?: ReceivableStatementMode
  t: (key: TranslationKey) => string
  client: string
  project: string
  /** The company statement: the name of a row's project (one column more). */
  projectOf?: (projectId: string | null) => string
  from: string | null
  to: string | null
  /** The Saudi day the statement is made. */
  today: string
  rows: readonly ReceivableStatementRow[]
  bands: Readonly<Record<ReceivableAgeBand, number>>
  /** The logo was read: room for it instead of the company's name. */
  withLogo?: boolean
}

/** The sheet, and where its logo goes. */
export interface StatementSheet extends StyledSheet {
  /**
   * Pixels: `offset` from the start edge of the zero-based `column` (its
   * right edge in a right-to-left sheet), `top` from the top of the sheet.
   */
  logo?: {
    column: number
    offset: number
    top: number
    width: number
    height: number
  }
}

const MONEY = '#,##0.00'
/** A zero in «مدين» / «دائن» shows as a dash, as on the sheet. */
const MONEY_DASH = '#,##0.00;-#,##0.00;"—"'
const DATE = 'dd/mm/yyyy'

const MUTED = '6B7280'
const TOTAL_FILL = 'F3F4F6'
const DUE_FILL = 'FEF0DB'
const LATE = 'C81E1E'

/** The logo's height in pixels, as on the letterhead. */
const LOGO_HEIGHT = 79
const LOGO_WIDTH = Math.round(
  (LOGO_HEIGHT * LETTERHEAD_LOGO.width) / LETTERHEAD_LOGO.height,
)
/** The room between the logo and the sheet's edges. */
const LOGO_INSET = 3
/** The two rows the logo stands over, in points: 85 pixels. */
const LOGO_ROWS = [22, 42] as const

/**
 * The logo at the LEFT end in both languages, as on the letterhead: the first
 * column of an English sheet, the last ones of an Arabic sheet, whose columns
 * run from the right.
 */
function statementLogo(
  widths: readonly number[],
  rtl: boolean,
): NonNullable<StatementSheet['logo']> {
  const place = { top: LOGO_INSET, width: LOGO_WIDTH, height: LOGO_HEIGHT }
  if (!rtl) return { column: 0, offset: LOGO_INSET, ...place }
  // A column in pixels: 7 a character, and the writer's 6 (as Excel shows it).
  const pixels = widths.map((width) => Math.floor(width * 7 + 6))
  let offset =
    pixels.reduce((sum, width) => sum + width, 0) - LOGO_WIDTH - LOGO_INSET
  let column = 0
  while (offset >= pixels[column]) {
    offset -= pixels[column]
    column += 1
  }
  return { column, offset, ...place }
}

/** A plain day as Excel's serial: a real date in the file. */
export function excelDay(value: string): number {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569
}

export function buildStatementSheet({
  lang,
  mode = 'all',
  t,
  client,
  project,
  projectOf,
  from,
  to,
  today,
  rows,
  bands,
  withLogo = false,
}: StatementExcelInput): StatementSheet {
  const rtl = lang === 'ar'
  // 10 pt, one step under the lists' exports: the page holds every column.
  const small10 = (style: ExportCellStyle): ExportCellStyle => ({
    ...style,
    font: { ...style.font, sz: 10 },
  })
  const text = small10(exportCellStyle('text', rtl))
  const header = small10(exportCellStyle('header', rtl))
  const end = rtl ? 'left' : 'right'
  const make = (
    base: ExportCellStyle,
    change: {
      bold?: boolean
      size?: number
      color?: string
      fill?: string
      align?: 'left' | 'center' | 'right'
      wrap?: boolean
      plain?: boolean
    } = {},
  ): ExportCellStyle => ({
    font: {
      ...base.font,
      ...(change.bold ? { bold: true } : {}),
      ...(change.size ? { sz: change.size } : {}),
      ...(change.color ? { color: { rgb: change.color } } : {}),
    },
    alignment: {
      ...base.alignment,
      horizontal: change.align ?? base.alignment.horizontal,
      // The company's narrower columns: digits on the edge, the whole width.
      ...(change.align === end && projectOf ? { indent: 0 } : {}),
      ...(change.wrap ? { wrapText: true } : {}),
    },
    border: change.plain ? ({} as ExportCellStyle['border']) : base.border,
    ...(change.fill
      ? { fill: { patternType: 'solid', fgColor: { rgb: change.fill } } }
      : base.fill
        ? { fill: base.fill }
        : {}),
  })
  // The writer keeps a cell's number format on its style object, so every
  // cell of another format gets an object of its own.
  const cell = (
    value: string | number | null,
    style: ExportCellStyle,
    extra: Pick<StyledCell, 'formula' | 'numberFormat'> = {},
  ): StyledCell => ({ value, style: { ...style }, ...extra })

  const width = projectOf ? 8 : 7
  const debitAt = width - 3
  const [debit, credit, balance] = [0, 1, 2].map((n) =>
    excelColumnLetter(debitAt + n),
  )
  const out: (StyledCell | null)[][] = []
  const merges: NonNullable<StyledSheet['merges']> = []
  const heights: (number | undefined)[] = []
  /** Adds a row (padded) and returns its number in the sheet. */
  const add = (cells: (StyledCell | null)[], height?: number): number => {
    const row = [...cells]
    while (row.length < width) row.push(null)
    out.push(row)
    heights.push(height)
    return out.length
  }
  const across = (row: number, c0 = 0, c1 = width - 1) =>
    merges.push({ r0: row - 1, c0, r1: row - 1, c1 })

  // 1. The company, then the title.
  const plain = make(text, { plain: true })
  const register = (align?: 'right') =>
    cell(
      `C.R. ${LETTERHEAD.commercialRegister}`,
      make(plain, { color: MUTED, size: 10, align }),
    )
  if (withLogo) {
    // The letterhead's header: «C.R.» at the right end, across from the logo.
    const from = rtl ? 0 : width - 3
    const cells: (StyledCell | null)[] = Array.from(
      { length: from },
      () => null,
    )
    across(add([...cells, register('right')], LOGO_ROWS[0]), from, from + 2)
    add([], LOGO_ROWS[1])
  } else {
    across(
      add(
        [
          cell(
            rtl ? LETTERHEAD.nameAr : LETTERHEAD.nameEn,
            make(plain, { bold: true, size: 13 }),
          ),
        ],
        22,
      ),
    )
    across(add([register()]))
  }
  across(
    add(
      [
        cell(
          t('rcvStatementSheetTitle'),
          make(plain, { bold: true, size: 18, align: 'center' }),
        ),
      ],
      34,
    ),
  )

  // 2. The facts.
  const period =
    from || to
      ? `${from ? formatDate(from) : '…'} - ${formatDate(to ?? today)}`
      : t('rcvStatementAllPeriod')
  const facts: [TranslationKey, string][] = [
    ['rcvClient', client],
    ['rcvProject', project],
    ['rcvStatementMode', t(RECEIVABLE_STATEMENT_MODE_LABEL[mode])],
    ['rcvStatementPeriod', period],
    ['rcvStatementDate', formatDate(today)],
  ]
  for (const [key, value] of facts) {
    const row = add([
      cell(t(key), make(plain, { color: MUTED })),
      cell(value, make(plain, { bold: true })),
    ])
    across(row, 1)
  }
  add([])

  // 3. The ledger.
  const heads: TranslationKey[] = [
    'rcvDate',
    'rcvStatementDescription',
    ...(projectOf ? (['rcvProject'] as const) : []),
    'rcvStatementReference',
    'rcvWorkMonth',
    ...(mode === 'open'
      ? (['rcvStatementItemAmount', 'rcvPaid', 'rcvRemaining'] as const)
      : ([
          'rcvStatementDebit',
          'rcvStatementCredit',
          'rcvStatementBalance',
        ] as const)),
  ]
  add(
    heads.map((key, index) =>
      cell(
        t(key),
        make(header, index < debitAt ? { wrap: true } : { align: end }),
      ),
    ),
    projectOf ? 30 : 24,
  )
  const words = make(text, { wrap: true })
  const money = make(text, { align: end })
  const totals = statementTotals(rows, mode)
  const first = out.length + 1
  rows.forEach((row) => {
    const at = out.length + 1
    const opening = row.row_kind === 'opening'
    const look = (style: ExportCellStyle) =>
      opening ? make(style, { bold: true, fill: TOTAL_FILL }) : style
    add([
      row.row_date
        ? cell(excelDay(row.row_date), look(text), { numberFormat: DATE })
        : cell('—', look(text)),
      cell(statementRowLabel(row, t), look(words)),
      ...(projectOf
        ? [
            cell(
              opening ? '' : statementProject(row, t, projectOf),
              look(words),
            ),
          ]
        : []),
      cell(statementReference(row, t, lang) || '—', look(words)),
      cell(
        statementWorkMonth(row.work_month_from, row.work_month_to) || '—',
        look(words),
      ),
      cell(opening ? '' : amountOf(row.debit), look(money), {
        numberFormat: MONEY_DASH,
      }),
      cell(opening ? '' : amountOf(row.credit), look(money), {
        numberFormat: MONEY_DASH,
      }),
      cell(amountOf(row.balance), look(make(money, { bold: true })), {
        numberFormat: MONEY,
        ...(mode === 'open'
          ? { formula: `${debit}${at}-${credit}${at}` }
          : at > first
            ? { formula: `${balance}${at - 1}+${debit}${at}-${credit}${at}` }
            : {}),
      }),
    ])
  })
  const last = out.length
  const total = make(text, { bold: true, fill: TOTAL_FILL })
  const totalMoney = make(total, { align: end })
  const sum = (letter: string) =>
    last >= first ? { formula: `SUM(${letter}${first}:${letter}${last})` } : {}
  const totalRow = add([
    cell(t('rcvStatementTotals'), total),
    ...Array.from({ length: debitAt - 1 }, () => cell('', total)),
    cell(totals.debit, totalMoney, { numberFormat: MONEY, ...sum(debit) }),
    cell(totals.credit, totalMoney, { numberFormat: MONEY, ...sum(credit) }),
    cell(totals.closing, totalMoney, {
      numberFormat: MONEY,
      ...(mode === 'open'
        ? sum(balance)
        : last >= first
          ? { formula: `${balance}${last}` }
          : {}),
    }),
  ])
  across(totalRow, 0, debitAt - 1)
  add([])

  // 4. «اجمالي الرصيد» beside the first two ages, the ages under each other.
  const due = make(text, { fill: DUE_FILL, plain: true, align: end })
  RECEIVABLE_AGE_BANDS.forEach((band, index) => {
    const late = band !== '0_30' && bands[band] > 0
    const cells: (StyledCell | null)[] = [
      cell(t(RECEIVABLE_AGE_BAND_LABEL[band]), make(text, { color: MUTED })),
      cell(
        bands[band],
        make(money, { bold: true, ...(late ? { color: LATE } : {}) }),
        {
          numberFormat: MONEY_DASH,
        },
      ),
    ]
    if (index < 2) {
      while (cells.length < debitAt) cells.push(null)
      cells.push(
        index === 0
          ? cell(t('rcvStatementDue'), make(due, { color: MUTED }))
          : cell(totals.closing, make(due, { bold: true, size: 16 }), {
              numberFormat: MONEY,
              formula: `${balance}${totalRow}`,
            }),
        cell('', due),
        cell('', due),
      )
    }
    const row = add(cells, 22)
    if (index < 2) across(row, debitAt, width - 1)
  })
  add([])

  // 5. The company's contacts (no electronic-issue line: owner 2026-12-29).
  const small = make(plain, { color: MUTED, size: 9 })
  across(
    add([
      cell(
        LETTERHEAD_CONTACTS.map(({ value }) => value).join('  |  '),
        make(small, { align: 'center' }),
      ),
    ]),
  )

  // Together the width of an A4 page inside the margins below.
  const widths = projectOf
    ? [12, 12.5, 13, 9, 9.5, 12, 12, 12.5]
    : [12, 18, 11, 11, 13.5, 12.5, 13.5]
  return {
    name: t('rcvStatementSheetTitle'),
    rows: out,
    widths,
    heights,
    merges,
    margins: { left: 0.2, right: 0.2, top: 0.4, bottom: 0.4 },
    rtl,
    ...(withLogo ? { logo: statementLogo(widths, rtl) } : {}),
  }
}
