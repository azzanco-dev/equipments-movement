import {
  lineQuantity,
  round2,
  statementUnitPrice,
  toNumber,
  type SupplierInvoiceLine,
  type SupplierMonthPriceReason,
} from '@/lib/supplierInvoices'

/**
 * «مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني», then the frame
 * `528:75470` as he edited it himself the same day, «خذه نفس ماهو»; also
 * `528:75901`, `529:76402`, the button on the paid invoice `527:74805`):
 * the sheet of a supplier invoice — the header (its number while shown,
 * MS-2026-0001, migration 0250), the supplier and its bank account, the
 * units table, then one row: the picture of the supplier's invoice at the
 * start and the totals box at the end; no company footer, no payment block
 * and no signatures («احتاج الصورة فقط بدون التفاصيل حقها», «بدون اعده
 * وراجعه واعتمده»). The pure rules: the rows from the frozen lines and the
 * layout.
 */

/** The invoice's own stored totals (0239: subtotal = the sum of its lines,
 *  vat_amount = round(subtotal × vat_rate / 100, 2), total), never summed
 *  again from the rows. */
export interface VoucherTotals {
  subtotal: number
  /** The stored rate in percent; null falls back to the current 15. */
  vatRate: number | null
  vat: number
  /** With VAT: «المبلغ المسدد». */
  total: number
}

/** A frozen line with what the sheet adds to the page's read. */
export interface VoucherLine extends SupplierInvoiceLine {
  equipment: {
    type: string | null
    plate_number: string | null
    chassis_number?: string | null
  } | null
  company?: { name_ar: string | null } | null
}

/** One numbered row of the sheet's table. */
export interface VoucherRow {
  key: string
  /** The frozen line: its basic, discount and additional rows never part. */
  group: string
  number: number
  code: string | null
  type: string | null
  plate: string | null
  chassis: string | null
  project: string | null
  company: string | null
  /** 0244: the negative row of a month price (no unit, quantity or price). */
  discount: SupplierMonthPriceReason | null
  /** 0261: the discount row is the month additional price's. */
  additionalDiscount?: boolean
  /** A day or week price: «الوحدة» is a day. */
  days: boolean
  quantity: number | null
  unitPrice: number | null
  /** The frozen due before VAT of the row. */
  amount: number
}

/**
 * The rows of the frozen lines, as the «مستخلص» of the waiting units shows
 * a unit (owner 2026-12-13): the unit's row; when a month price applies,
 * the row at the PO price then a numbered negative row of the discount; when
 * the unit has additional work with an amount, a numbered row of its own
 * right after it («كمل الترقيم»). The rows add up to the lines' amounts,
 * the invoice's subtotal. Lines arrive in the page's order (unit, month).
 */
export function voucherRows(lines: readonly VoucherLine[]): VoucherRow[] {
  const rows: VoucherRow[] = []
  for (const line of lines) {
    const quantity = lineQuantity(line)
    const standardHours = toNumber(line.standard_hours)
    const unit = {
      group: line.id,
      code: line.equipment_code,
      type: line.equipment?.type?.trim() || null,
      plate: line.equipment?.plate_number?.trim() || null,
      chassis: line.equipment?.chassis_number?.trim() || null,
      project: line.project?.name_ar?.trim() || null,
      company: line.company?.name_ar?.trim() || null,
      days: quantity.inDays,
    }
    const push = (
      key: string,
      amount: number,
      rowQuantity: number | null,
      price: number | null,
      discount: SupplierMonthPriceReason | null = null,
    ) =>
      rows.push({
        key,
        ...unit,
        number: rows.length + 1,
        discount,
        quantity: rowQuantity,
        unitPrice:
          price === null ? null : statementUnitPrice(price, line.rate_unit, standardHours),
        amount,
      })

    const basic = toNumber(line.amount_basic) ?? 0
    const monthPrice = toNumber(line.month_price)
    const poPrice = toNumber(line.po_price)
    const atPoPrice = toNumber(line.amount_basic_at_po_price)
    const discount =
      monthPrice !== null && poPrice !== null && atPoPrice !== null && monthPrice < poPrice
        ? round2(atPoPrice - basic)
        : 0
    if (discount > 0) {
      push(line.id, atPoPrice!, quantity.basic, poPrice)
      push(
        `${line.id}:discount`,
        -discount,
        null,
        null,
        line.month_price_reason === 'other' ? 'other' : 'early_payment',
      )
    } else push(line.id, basic, quantity.basic, toNumber(line.price))

    const extra = toNumber(line.amount_additional)
    if (quantity.additional > 0 && extra !== null && extra !== 0) {
      // 0261 «ايجار الشهر للاضافي»: the additional row at the PO line's
      // amount, then its negative discount row, as the basic.
      const monthAdditional = toNumber(line.month_additional_price)
      const poAdditional = toNumber(line.po_additional_amount)
      const extraAtPo = toNumber(line.amount_additional_at_po_price)
      const extraDiscount =
        monthAdditional !== null &&
        poAdditional !== null &&
        extraAtPo !== null &&
        monthAdditional < poAdditional
          ? round2(extraAtPo - extra)
          : 0
      if (extraDiscount > 0) {
        push(`${line.id}:additional`, extraAtPo!, quantity.additional, poAdditional)
        push(
          `${line.id}:additional-discount`,
          -extraDiscount,
          null,
          null,
          line.month_price_reason === 'other' ? 'other' : 'early_payment',
        )
        rows[rows.length - 1].additionalDiscount = true
      } else
        push(`${line.id}:additional`, extra, quantity.additional, toNumber(line.additional_amount))
    }
  }
  return rows
}

/** The sum of the rows' amounts, to the halala. */
export function voucherRowsTotal(rows: readonly VoucherRow[]): number {
  return (
    rows.reduce(
      (cents, row) => cents + Math.sign(row.amount) * Math.round(Math.abs(row.amount) * 100),
      0,
    ) / 100
  )
}

/**
 * The voucher number (0250, applied 2026-12-16) is HIDDEN for now (owner
 * 2026-12-16, «مبدئيا بيكون مخفي لين نحتاج نظهره»): the database still gives
 * every paid invoice its number, but while this is false the button does not
 * read it, never refuses for a missing one, and the sheet prints no number
 * line. Showing it later is this one line.
 */
export const SHOW_VOUCHER_NUMBER: boolean = false

/** The rows of the drawing `528:75470` (the unit's type and plate, the
 *  project's company, the unit in two languages) or of `529:76402` (one
 *  line per unit, the project cut with «…»). */
export type VoucherRowLook = 'full' | 'compact'

/** The picture keeps the full rows while its width is at least 35% of the
 *  page; under 25% with the compact rows too, it takes a page of its own.
 *  Measured again with the edited frame (2026-12-16, the picture beside the
 *  totals box, no footer, then «فاتورة المورد» over it): at most 370 px
 *  (46.6%) beside the box; the full rows hold up to 8 units of 41 px, the
 *  compact up to 17 (26 px). */
export const VOUCHER_FULL_MIN = 0.35
export const VOUCHER_COMPACT_MIN = 0.25

export interface VoucherLayoutInput {
  /** The height a page holds (its box minus its padding). */
  page: number
  /** What the first page shows above the table (header, supplier row,
   *  their gaps). */
  top: number
  /** The table's header row, repeated on every page. */
  head: number
  /** Each frozen line's rows, in the full and the compact look. */
  full: readonly number[]
  compact: readonly number[]
  /** The gap between the blocks of the sheet. */
  gap: number
  /** The totals box's height. */
  totals: number
  /** The width beside the totals box (the content less the box and the gap
   *  between them): the most the picture takes under the table. */
  beside: number
  /** The content's width: the picture on a page of its own. */
  width: number
  /** The heading «فاتورة المورد» over the picture with its gap: taken from
   *  the picture's height wherever it goes. */
  caption: number
  /** The page's width, for the share of the picture. */
  pageWidth: number
  /** The picture's width ÷ height; null when the invoice has no file. */
  aspect: number | null
}

export interface VoucherLayout {
  look: VoucherRowLook
  /** The line indexes of each page that carries the table. */
  pages: number[][]
  /** The picture alone on a page after the table (its own page). */
  pictureOwnPage: boolean
  /** The picture's size in CSS pixels, null without a file. */
  picture: { width: number; height: number } | null
}

/** The picture fitted to a room, its proportion kept. */
function fit(aspect: number, width: number, height: number) {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const w = Math.floor(Math.min(width, height * aspect))
  return { width: w, height: Math.min(Math.floor(height), Math.floor(w / aspect)) }
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0)

/** Splits rows over pages under a repeated head; the first page has `top`. */
function paginate(page: number, top: number, head: number, groups: readonly number[], closing: number) {
  const pages: number[][] = []
  let current: number[] = []
  let used = top + head
  groups.forEach((height, index) => {
    if (current.length > 0 && used + height > page) {
      pages.push(current)
      current = []
      used = head
    }
    current.push(index)
    used += height
  })
  if (current.length > 1 && used + closing > page) {
    const last = current.pop()!
    pages.push(current)
    current = [last]
  }
  pages.push(current)
  return pages
}

/**
 * The layout decided by the measured parts (owner 2026-12-16, with the
 * approval: «Many units: the table switches to one line per unit so the
 * picture stays readable»). Under the table one row: the picture at the
 * start under its heading «فاتورة المورد», as large as the room beside the
 * totals box and above the page line allows, the totals box at the end, its
 * top level with the heading's. One page with the
 * full rows while the picture there is at least 35% of the page wide; else
 * one page with the compact rows while it is at least 25%; else the table
 * (full rows) over as many pages as it needs with the totals box under it,
 * and the picture alone on the next page at the content's full size.
 * Without a file: the full rows over as many pages as they need, the totals
 * box alone at the end under them.
 */
export function voucherLayout(input: VoucherLayoutInput): VoucherLayout {
  const { page, top, head, full, compact, gap, totals, beside, width, caption, pageWidth, aspect } = input
  if (aspect === null || !(aspect > 0))
    return {
      look: 'full',
      pages: paginate(page, top, head, full, gap + totals),
      pictureOwnPage: false,
      picture: null,
    }
  const onePage = (rows: readonly number[]) => {
    const room = page - top - head - sum(rows) - gap
    return room < totals ? { width: 0, height: 0 } : fit(aspect, beside, room - caption)
  }
  const all = full.map((_, index) => index)
  for (const [look, rows, min] of [
    ['full', full, VOUCHER_FULL_MIN],
    ['compact', compact, VOUCHER_COMPACT_MIN],
  ] as const) {
    const picture = onePage(rows)
    if (picture.width > 0 && picture.width / pageWidth >= min)
      return { look, pages: [all], pictureOwnPage: false, picture }
  }
  return {
    look: 'full',
    pages: paginate(page, top, head, full, gap + totals),
    pictureOwnPage: true,
    picture: fit(aspect, width, page - caption),
  }
}

/** The work month(s) of the sheet: one month, or the first and the last. */
export function voucherMonths(lines: readonly Pick<SupplierInvoiceLine, 'month'>[]): {
  from: string | null
  to: string | null
} {
  const months = lines.map((line) => line.month).filter(Boolean).sort()
  return { from: months[0] ?? null, to: months[months.length - 1] ?? null }
}
