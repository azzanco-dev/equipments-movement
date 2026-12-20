import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { translations, type TranslationKey } from '@/i18n/translations'
import { bankLogoOf } from '@/lib/bankLogos'
import { formatDate } from '@/lib/dateFormat'
import { formatIban } from '@/lib/partyFields'
import { printIssuedAtLabel, quotationPageCss } from '@/lib/quotationPrint'
import { monthKeyOf, monthLabel } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'
import { SHEET_FILE_STYLE, type SheetFileInfo } from '@/lib/sheetPdf'
import { sheetDocName } from '@/lib/sheetShare'
import { formatFigure, STATEMENT_MM, type SupplierMonthPriceReason } from '@/lib/supplierInvoices'
import {
  voucherLayout,
  voucherMonths,
  voucherRows,
  type VoucherLayout,
  type VoucherLine,
  type VoucherRow,
  type VoucherRowLook,
  type VoucherTotals,
} from '@/lib/supplierPaymentVoucher'
import type { VoucherSupplier } from '@/lib/supplierPaymentVoucherData'
import {
  AFTERPRINT_FALLBACK_MS,
  Money,
  PAD_BOTTOM_MM,
  PAD_TOP_MM,
  PAGE_BOX_MM,
  plateOrChassis,
  SLACK_PX,
  TotalsBox,
  WithRiyal,
} from './SupplierStatementPrintSheet'

/** The gap between the blocks of the drawing (header, parties, table, the
 *  row of the picture and the totals). */
const GAP_PX = 16
/** Between the totals box and the picture (the edited frame: the box 302,
 *  the gap 44, the picture 370 of the 716). */
const PICTURE_GAP_PX = 44
/** A4's width in CSS pixels: the picture's share is of this. */
const PAGE_WIDTH_PX = 210 * STATEMENT_MM

/** The columns of the drawing, from the start (right): `528:75470` (full)
 *  and `529:76402` (compact: the unit narrower, the project wider). */
const COLUMNS: Readonly<Record<VoucherRowLook, readonly number[]>> = {
  full: [24, 180, 180, 52, 60, 100, 120],
  compact: [24, 120, 240, 52, 60, 100, 120],
}

/** The type and the plate share a line up to this many characters. */
const STACK_AFTER = 24

const DISCOUNT_KEYS: Readonly<Record<SupplierMonthPriceReason, TranslationKey>> = {
  early_payment: 'supplierStmtEarlyDiscount',
  other: 'supplierStmtRentDiscount',
}
/** 0261: the discount row of «ايجار الشهر للاضافي». */
const ADDITIONAL_DISCOUNT_KEYS: Readonly<Record<SupplierMonthPriceReason, TranslationKey>> = {
  early_payment: 'supplierStmtEarlyDiscountAdditional',
  other: 'supplierStmtRentDiscountAdditional',
}
const discountKey = (reason: SupplierMonthPriceReason, additional?: boolean) =>
  (additional ? ADDITIONAL_DISCOUNT_KEYS : DISCOUNT_KEYS)[reason]

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

export interface VoucherPictureSource {
  src: string
  width: number
  height: number
}

export interface SupplierPaymentVoucherPrintSheetProps {
  /** MS-2026-0001 (0250); null while the number is hidden
   *  (`SHOW_VOUCHER_NUMBER`, owner 2026-12-16): no number line. */
  number: string | null
  /** The supplier's own invoice number: the file name while the voucher
   *  number is hidden. */
  invoiceNumber: string
  /** The supplier's names (the lessor's, or an owner class in both
   *  languages). */
  names: { ar: string; en: string | null }
  /** The lessor's official numbers and bank account; null for an owner
   *  class (no bank box) or when it could not be read. */
  supplier: VoucherSupplier | null
  /** The invoice's frozen lines. */
  lines: readonly VoucherLine[]
  /** The invoice's own stored totals. */
  totals: VoucherTotals
  /** The picture of the supplier's invoice; null without a file (the totals
   *  box alone). */
  picture: VoucherPictureSource | null
  /** The issue date and time (now by default). */
  now?: Date
  /** False only for the visual check: the sheet shows and never prints. */
  print?: boolean
  /** «مشاركة عبر الواتس» (owner 2026-12-17): instead of printing, the sheet
   *  is laid out off screen in the light colours and handed over once it is
   *  ready (fonts, layout, logos, the decoded picture), its pages as the
   *  `section` children of the element; the caller makes the file and
   *  unmounts it. */
  onReady?: (root: HTMLElement, sheet: SheetFileInfo) => void
  /** The print dialog closed (or never opened): the sheet is unmounted. */
  onDone: () => void
}

function HeadCell({ k, text }: { k?: TranslationKey; text?: [string, string] }) {
  const [arabic, english] = text ?? [ar(k!), en(k!)]
  return (
    <th scope="col" className="border bg-surface-hover px-2 py-1.5 text-center align-middle">
      <span className="block font-bold">{arabic}</span>
      <bdi dir="ltr" className="block text-[9px] font-normal leading-[13px] text-muted">
        {english}
      </bdi>
    </th>
  )
}

/** Each frozen line's rows (basic, discount, additional) never part. */
function groupsOf(rows: readonly VoucherRow[]): VoucherRow[][] {
  const groups: VoucherRow[][] = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && last[0].group === row.group) last.push(row)
    else groups.push([row])
  }
  return groups
}

function VoucherTable({
  groups,
  look,
  measuring,
}: {
  groups: readonly VoucherRow[][]
  look: VoucherRowLook
  /** The measuring copy marks its parts. */
  measuring?: 'full' | 'compact'
}) {
  const compact = look === 'compact'
  const cell = `border px-2 ${compact ? 'py-[5px]' : 'py-1.5'} text-center align-middle`
  return (
    <table
      data-voucher={measuring === 'full' ? 'table' : undefined}
      className="w-full table-fixed border-collapse"
    >
      <colgroup>
        {COLUMNS[look].map((width, index) => (
          <col key={index} style={{ width }} />
        ))}
      </colgroup>
      <thead data-voucher={measuring === 'full' ? 'head' : undefined}>
        <tr>
          <th
            scope="col"
            className="border bg-surface-hover px-1.5 py-1.5 text-center align-middle font-bold"
          >
            #
          </th>
          <HeadCell k="supplierVoucherEquipment" />
          <HeadCell k="supplierVoucherProject" />
          <HeadCell k="supplierStmtUnit" />
          <HeadCell k="supplierStmtQuantity" />
          <HeadCell k="supplierStmtUnitPrice" />
          <HeadCell k="supplierVoucherDue" />
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody
          key={group[0].group}
          data-voucher={measuring ? `${measuring}-group` : undefined}
          className="break-inside-avoid"
        >
          {group.map((row) => {
            const identifier = plateOrChassis(row.plate, row.chassis)
            const unitKey: TranslationKey = row.days ? 'supplierStmtDay' : 'supplierStmtHour'
            return (
              <tr key={row.key} className={row.number % 2 === 0 ? 'bg-surface' : undefined}>
                <td className={`${cell} px-1.5 tabular-nums`}>{row.number}</td>
                <td className={cell}>
                  <bdi dir="ltr" className="block font-semibold">
                    {row.code ?? '—'}
                  </bdi>
                  {row.discount ? (
                    <span
                      className={`text-[9px] leading-[13px] ${compact ? 'hidden' : 'block'}`}
                    >
                      {ar(discountKey(row.discount, row.additionalDiscount))}
                    </span>
                  ) : (
                    !compact &&
                    (row.type || identifier) &&
                    // A long type sits over the plate with no dot (the
                    // drawing's «BOOM TRUCK 10-12 TON» row).
                    ((row.type?.length ?? 0) + (identifier?.length ?? 0) > STACK_AFTER ? (
                      <span className="block text-[9px] leading-[13px] text-muted">
                        {row.type && <bdi className="block">{row.type}</bdi>}
                        {identifier && (
                          <bdi dir="ltr" className="block">
                            {identifier}
                          </bdi>
                        )}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center justify-center gap-x-1.5 text-[9px] leading-[13px] text-muted">
                        {row.type && <bdi>{row.type}</bdi>}
                        {row.type && identifier && (
                          <span aria-hidden="true" className="size-[3px] rounded-full bg-muted" />
                        )}
                        {identifier && <bdi dir="ltr">{identifier}</bdi>}
                      </span>
                    ))
                  )}
                </td>
                <td className={cell}>
                  {compact ? (
                    <span className="block overflow-hidden text-ellipsis whitespace-nowrap">
                      {row.discount ? ar(discountKey(row.discount, row.additionalDiscount)) : (row.project ?? '—')}
                    </span>
                  ) : (
                    <>
                      <span className="block font-medium">{row.project ?? '—'}</span>
                      {row.company && (
                        <span className="block text-[9px] leading-[13px] text-muted">
                          {row.company}
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className={`${cell} px-1.5`}>
                  {row.discount ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <>
                      <span className="block">{ar(unitKey)}</span>
                      {!compact && (
                        <bdi dir="ltr" className="block text-[9px] leading-[13px] text-muted">
                          {en(unitKey)}
                        </bdi>
                      )}
                    </>
                  )}
                </td>
                <td className={cell}>
                  {row.quantity === null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <bdi dir="ltr" className="tabular-nums">
                      {formatFigure(row.quantity)}
                    </bdi>
                  )}
                </td>
                <td className={cell}>
                  {row.unitPrice === null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <Money value={row.unitPrice} />
                  )}
                </td>
                <td className={cell}>
                  <WithRiyal value={row.amount} className="font-semibold" />
                </td>
              </tr>
            )
          })}
        </tbody>
      ))}
    </table>
  )
}

/** «فاتورة المورد» over the picture (owner 2026-12-16, «اضفت عنوان لفاتورة
 *  المورد», on `528:75901`): Arabic only, regular 8.3 px on a 10 px line,
 *  centred on the picture's width, 8 px above it. Its height with the gap
 *  is measured and taken from the picture's room. */
function VoucherPictureHeading({ measuring = false }: { measuring?: boolean }) {
  return (
    <div data-voucher={measuring ? 'caption' : undefined} className="pb-2">
      <p className="text-center text-[8.3px] font-normal leading-[10px] text-fg">
        {ar('supplierVoucherInvoiceHeading')}
      </p>
    </div>
  )
}

/** The picture of the supplier's invoice under its heading, in its thin
 *  frame, its own proportion kept (never cropped or stretched). */
function VoucherPictureImage({
  picture,
  size,
  pictureRef,
  onSettled,
}: {
  picture: VoucherPictureSource
  size: { width: number; height: number }
  pictureRef?: Ref<HTMLImageElement>
  onSettled?: () => void
}) {
  return (
    <div className="shrink-0" style={{ width: size.width }}>
      <VoucherPictureHeading />
      <img
        ref={pictureRef}
        src={picture.src}
        alt=""
        width={size.width}
        height={size.height}
        onLoad={onSettled}
        onError={onSettled}
        className="block border object-contain"
        style={{ width: size.width, height: size.height }}
      />
    </div>
  )
}

/** «الاجمالي قبل الضريبة», the VAT, «المبلغ المسدد»: the invoice's own
 *  stored figures in the statement's totals box. */
function VoucherTotalsBox({ totals }: { totals: VoucherTotals }) {
  return (
    <TotalsBox
      subtotal={totals.subtotal}
      vat={totals.vat}
      total={totals.total}
      rate={totals.vatRate ?? undefined}
    />
  )
}

/** Reads the measuring copy once and decides the layout. */
function measure(root: HTMLElement, aspect: number | null): VoucherLayout {
  const height = (element: Element | null) =>
    element ? element.getBoundingClientRect().height : 0
  const page = root.querySelector('[data-voucher="page"]')
  const table = root.querySelector('[data-voucher="table"]')
  const top =
    page && table
      ? table.getBoundingClientRect().top -
        page.getBoundingClientRect().top -
        PAD_TOP_MM * STATEMENT_MM
      : 0
  const width = table ? table.getBoundingClientRect().width : 0
  const totals = root.querySelector('[data-voucher="totals"]')
  const totalsWidth = totals ? totals.getBoundingClientRect().width : 0
  return voucherLayout({
    page: (PAGE_BOX_MM - PAD_TOP_MM - PAD_BOTTOM_MM) * STATEMENT_MM - SLACK_PX,
    top,
    head: height(root.querySelector('[data-voucher="head"]')),
    full: [...root.querySelectorAll('[data-voucher="full-group"]')].map(height),
    compact: [...root.querySelectorAll('[data-voucher="compact-group"]')].map(height),
    gap: GAP_PX,
    totals: height(totals),
    beside: width - totalsWidth - PICTURE_GAP_PX,
    caption: height(root.querySelector('[data-voucher="caption"]')),
    width,
    pageWidth: PAGE_WIDTH_PX,
    aspect,
  })
}

/**
 * «مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني», then the frame
 * `528:75470` as he edited it himself, «خذه نفس ماهو»; many units
 * `529:76402`): the sheet of a supplier invoice, printed through the browser
 * as the «مستخلص» of the waiting units is (portaled to body, hidden on
 * screen, the shared `po-print-sheet` rule, the page line of
 * `quotationPageCss`, unmounted on `afterprint`) and sharing its totals box
 * and its two-step layout: a hidden copy is measured once, then
 * `voucherLayout` decides the rows (full while the picture keeps 35% of the
 * page's width, compact while it keeps 25%, else the table over its pages
 * and the picture alone on the next one).
 *
 * The sheet: the logo, «مستخلص السداد / Payment Voucher» (and its number
 * when shown), the work month and the issue date; the supplier (its numbers
 * when stored) and its bank account; the units table (# | المعدة | المشروع |
 * الوحدة | الكمية | سعر الوحدة | المستحق قبل الضريبة) from the frozen lines;
 * then one row: the picture of the supplier's invoice at the start (its
 * right edge on the table's) and the totals box at the end, both from the
 * top — «الاجمالي قبل الضريبة», the VAT and «المبلغ المسدد», the invoice's own
 * stored totals. No company footer (the sheet ends with the page line), no
 * payment block, no signatures. Nothing is fetched here: the picture comes
 * ready and decoded, and print waits for its element to load.
 */
export function SupplierPaymentVoucherPrintSheet({
  number,
  invoiceNumber,
  names,
  supplier,
  lines,
  totals,
  picture,
  now,
  print = true,
  onReady,
  onDone,
}: SupplierPaymentVoucherPrintSheetProps) {
  const measureRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const forFile = Boolean(onReady)
  const logoRef = useRef<HTMLImageElement>(null)
  const bankLogoRef = useRef<HTMLImageElement>(null)
  const pictureRef = useRef<HTMLImageElement>(null)
  const [layout, setLayout] = useState<VoucherLayout | null>(null)
  const [logoSettled, setLogoSettled] = useState(false)
  const [bankLogoSettled, setBankLogoSettled] = useState(false)
  const [pictureSettled, setPictureSettled] = useState(false)
  const [at] = useState(() => now ?? new Date())
  const issuedAt = printIssuedAtLabel(at)
  const printed = useRef(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  const rows = useMemo(() => voucherRows(lines), [lines])
  const groups = useMemo(() => groupsOf(rows), [rows])
  const aspect = picture ? picture.width / picture.height : null
  const iban = supplier?.iban?.replace(/\s+/g, '') || null
  const bankName = supplier?.bank_name?.trim() || null
  const bankLogo = iban ? bankLogoOf(bankName) : null
  const register = supplier?.commercial_register?.trim() || null
  const taxNumber = supplier?.tax_number?.trim() || null
  const months = voucherMonths(lines)
  const workMonth = months.from
    ? months.to && monthKeyOf(months.to) !== monthKeyOf(months.from)
      ? `${monthLabel(monthKeyOf(months.from), 'en')} – ${monthLabel(monthKeyOf(months.to), 'en')}`
      : monthLabel(monthKeyOf(months.from), 'en')
    : '—'

  // Step 1: measure the hidden copy once the fonts are in.
  useEffect(() => {
    if (layout) return
    let cancelled = false
    const fontsReady =
      typeof document.fonts?.ready?.then === 'function' ? document.fonts.ready : Promise.resolve()
    void fontsReady.then(() =>
      window.requestAnimationFrame(() => {
        if (cancelled || !measureRef.current) return
        setLayout(measure(measureRef.current, aspect))
      }),
    )
    return () => {
      cancelled = true
    }
  }, [layout, aspect])

  // Step 2: print once laid out, both logos are in and the picture is
  // decoded.
  useEffect(() => {
    if (!print || printed.current || !layout) return
    if (!logoSettled && !logoRef.current?.complete) return
    if (bankLogo && !bankLogoSettled && !bankLogoRef.current?.complete) return
    if (picture && !pictureSettled && !pictureRef.current?.complete) return
    printed.current = true
    if (forFile) {
      // The same wait as the print, then the laid-out sheet is handed over
      // (once: a later change of the effect's inputs does not cancel it; an
      // unmounted sheet has no element to hand over).
      const fontsReady =
        typeof document.fonts?.ready?.then === 'function' ? document.fonts.ready : Promise.resolve()
      const decoded = pictureRef.current?.decode
        ? pictureRef.current.decode().catch(() => undefined)
        : Promise.resolve()
      void Promise.all([fontsReady, decoded]).then(() =>
        window.requestAnimationFrame(() => {
          if (sheetRef.current) readyRef.current?.(sheetRef.current, {
              issuedAt,
              title: sheetDocName(invoiceNumber),
            })
        }),
      )
      return
    }
    const previousTitle = document.title
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      window.removeEventListener('afterprint', finish)
      window.clearTimeout(fallback)
      document.title = previousTitle
      doneRef.current()
    }
    const fallback = window.setTimeout(finish, AFTERPRINT_FALLBACK_MS)
    window.addEventListener('afterprint', finish)
    // The suggested PDF file name, as the shared file's (owner 2026-12-17,
    // «لاتخليه اسم وصفي»): the invoice's own number, Latin only.
    document.title = sheetDocName(invoiceNumber)
    const fontsReady =
      typeof document.fonts?.ready?.then === 'function' ? document.fonts.ready : Promise.resolve()
    const decoded = pictureRef.current?.decode
      ? pictureRef.current.decode().catch(() => undefined)
      : Promise.resolve()
    void Promise.all([fontsReady, decoded]).then(() =>
      window.requestAnimationFrame(() => window.print()),
    )
    return () => {
      window.removeEventListener('afterprint', finish)
      window.clearTimeout(fallback)
    }
  }, [print, forFile, issuedAt, layout, logoSettled, bankLogoSettled, pictureSettled, bankLogo, picture, names.ar, number, invoiceNumber])

  const headerFacts: { key: TranslationKey; value: string }[] = [
    { key: 'supplierStmtMonth', value: workMonth },
    { key: 'supplierVoucherIssueDate', value: formatDate(saudiDateKey(at.toISOString())) },
  ]

  const top = (measuring: boolean) => (
    <>
      <header className="mb-4 grid grid-cols-[1fr_auto_1fr] items-center gap-4 border-b pb-3">
        <img
          ref={measuring ? undefined : logoRef}
          onLoad={measuring ? undefined : () => setLogoSettled(true)}
          onError={measuring ? undefined : () => setLogoSettled(true)}
          src="/azzanco-logo-full.png"
          alt=""
          className="h-[60px] w-auto justify-self-start object-contain"
        />
        <div className="text-center">
          <h1 className="text-xl font-bold leading-tight">{ar('supplierVoucherTitle')}</h1>
          <p className="text-sm font-semibold" dir="ltr">
            {en('supplierVoucherTitle')}
          </p>
          {number && (
            <p className="mt-0.5 text-[12px] tabular-nums" dir="ltr">
              {number}
            </p>
          )}
        </div>
        <dl className="m-0 justify-self-end space-y-0.5 text-[11px]" dir="ltr">
          {headerFacts.map((fact) => (
            <div key={fact.key} className="flex gap-1.5">
              <dt className="text-muted">{en(fact.key)}:</dt>
              <dd className="m-0 font-semibold">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </header>

      <div className={`mb-4 grid gap-4 ${iban ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <section className="flex min-h-[76px] flex-col gap-1 rounded border p-3">
          <h2 className="flex items-baseline gap-1 text-[11px] font-normal text-muted">
            <span>{ar('supplierPoSupplier')}</span>
            <span className="text-border">/</span>
            <bdi dir="ltr" className="text-[10px]">
              {en('supplierPoSupplier')}
            </bdi>
          </h2>
          <div>
            <p className="text-[12px] font-bold leading-[17px]">{names.ar}</p>
            {names.en && (
              <p className="text-[10px] leading-[17px] text-muted">
                <bdi dir="ltr">{names.en}</bdi>
              </p>
            )}
          </div>
          {(register || taxNumber) && (
            <div className="flex flex-wrap items-center gap-x-4 text-[10px]">
              {register && (
                <span className="flex items-center gap-1.5">
                  <span className="text-muted">{ar('supplierVoucherCr')}</span>
                  <bdi dir="ltr" className="font-medium tabular-nums">
                    {register}
                  </bdi>
                </span>
              )}
              {taxNumber && (
                <span className="flex items-center gap-1.5">
                  <span className="text-muted">{ar('supplierVoucherVatNumber')}</span>
                  <bdi dir="ltr" className="font-medium tabular-nums">
                    {taxNumber}
                  </bdi>
                </span>
              )}
            </div>
          )}
        </section>
        {iban && (
          <section className="flex min-h-[76px] items-center rounded border p-3">
            <div className="flex items-center gap-2.5">
              <div className="flex flex-col gap-0.5">
                {bankName && <span className="text-[12px] font-bold leading-[17px]">{bankName}</span>}
                <span className="flex items-center gap-1.5 leading-[17px]">
                  <span className="text-[11px] text-muted">{ar('supplierStmtIban')}</span>
                  <bdi dir="ltr" className="text-[12px] font-medium tabular-nums">
                    {formatIban(iban)}
                  </bdi>
                </span>
              </div>
              {bankLogo && (
                <span
                  aria-hidden="true"
                  className={`inline-flex h-7 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md border px-1 ${
                    bankLogo.onDark
                      ? 'border-transparent bg-[var(--logo-tile-dark)]'
                      : 'bg-[var(--logo-tile)]'
                  }`}
                >
                  <img
                    ref={measuring ? undefined : bankLogoRef}
                    onLoad={measuring ? undefined : () => setBankLogoSettled(true)}
                    onError={measuring ? undefined : () => setBankLogoSettled(true)}
                    src={bankLogo.src}
                    alt=""
                    loading="eager"
                    className="max-h-full max-w-full object-contain"
                  />
                </span>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  )

  const pageClass =
    'mx-auto flex w-[210mm] max-w-full flex-col px-[10mm] pb-[1mm] pt-[12mm] text-[10px] leading-[15px]'

  if (!layout)
    // The measuring copy: laid out off screen, read once, then replaced.
    return createPortal(
      <div
        ref={measureRef}
        className="print-export bg-bg text-fg"
        dir="rtl"
        lang="ar"
        aria-hidden="true"
        style={{ position: 'fixed', top: 0, left: -10000, visibility: 'hidden' }}
      >
        <div data-voucher="page" className={pageClass}>
          {top(true)}
          <VoucherTable groups={groups} look="full" measuring="full" />
          <VoucherTable groups={groups} look="compact" measuring="compact" />
          <VoucherPictureHeading measuring />
          <div data-voucher="totals" className="w-fit">
            <VoucherTotalsBox totals={totals} />
          </div>
        </div>
      </div>,
      document.body,
    )

  const pictureLast = Boolean(picture) && layout.pictureOwnPage
  const sheets: number[][] = pictureLast ? [...layout.pages, []] : layout.pages
  const last = sheets.length - 1
  const tableLast = layout.pages.length - 1
  return createPortal(
    <div
      ref={sheetRef}
      className={
        forFile
          ? 'print-export bg-bg text-fg'
          : 'po-print-sheet print-export hidden bg-bg text-fg [-webkit-print-color-adjust:exact] [print-color-adjust:exact]'
      }
      dir="rtl"
      lang="ar"
      aria-hidden="true"
      style={forFile ? SHEET_FILE_STYLE : undefined}
    >
      {!forFile && <style>{quotationPageCss(issuedAt, 'both')}</style>}
      {sheets.map((indexes, page) => (
        <section
          key={page}
          data-voucher-sheet={page}
          className={`${pageClass} ${page < last ? '[break-after:page]' : ''}`}
          style={{ height: `${PAGE_BOX_MM}mm` }}
        >
          {page === 0 && top(false)}
          {indexes.length > 0 && (
            <VoucherTable groups={indexes.map((index) => groups[index])} look={layout.look} />
          )}
          {/* Under the table: the picture at the start, the totals box at
              the end, both from the top; the totals box alone without a
              file or when the picture takes a page of its own. */}
          {page === tableLast && (
            <div
              className="flex break-inside-avoid items-start justify-between"
              style={{ marginTop: GAP_PX }}
            >
              {picture && layout.picture && !pictureLast ? (
                <VoucherPictureImage
                  picture={picture}
                  size={layout.picture}
                  pictureRef={pictureRef}
                  onSettled={() => setPictureSettled(true)}
                />
              ) : (
                <span />
              )}
              <VoucherTotalsBox totals={totals} />
            </div>
          )}
          {pictureLast && page === last && picture && layout.picture && (
            // Alone on its page, from the start edge as under the table.
            <div className="flex">
              <VoucherPictureImage
                picture={picture}
                size={layout.picture}
                pictureRef={pictureRef}
                onSettled={() => setPictureSettled(true)}
              />
            </div>
          )}
        </section>
      ))}
    </div>,
    document.body,
  )
}
