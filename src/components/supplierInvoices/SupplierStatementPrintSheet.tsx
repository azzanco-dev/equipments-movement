import { Building, MapPin, Receipt, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RiyalSign } from '@/components/ui'
import { translations, type TranslationKey } from '@/i18n/translations'
import { bankLogoOf } from '@/lib/bankLogos'
import {
  COMPANY_PROFILE,
  companyProfileFacts,
  type CompanyProfile,
  type CompanyProfileFact,
  type CompanyProfileFactKey,
} from '@/lib/companyProfile'
import { formatDate } from '@/lib/dateFormat'
import { formatIban } from '@/lib/partyFields'
import { splitPlateForDisplay } from '@/lib/plate'
import { formatSupplierPoPrice, supplierPoSupplierNames } from '@/lib/purchasing'
import { printIssuedAtLabel, quotationPageCss } from '@/lib/quotationPrint'
import { monthLabel, monthKeyOf } from '@/lib/sales'
import { SHEET_FILE_STYLE, type SheetFileInfo } from '@/lib/sheetPdf'
import { sheetDocName } from '@/lib/sheetShare'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  formatFigure,
  paginateStatement,
  STATEMENT_MM,
  statementOf,
  SUPPLIER_VAT_RATE,
  type Statement,
  type StatementLine,
  type SupplierMonthPriceReason,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import type { StatementSupplier } from '@/lib/supplierInvoicesData'

/** If the browser never reports the dialog closed, the sheet leaves anyway. */
export const AFTERPRINT_FALLBACK_MS = 120_000

/**
 * The page box (owner 2026-12-13, the approved drawing): A4 with the page
 * line in the bottom margin (`quotationPageCss`, 12 mm), each page a box of
 * 284 mm — 1 mm under the printable 285 mm, so no box ever spills onto a
 * blank page — with 12 mm above, 10 mm at the sides and 1 mm under the
 * footer.
 */
export const PAGE_BOX_MM = 284
export const PAD_TOP_MM = 12
export const PAD_BOTTOM_MM = 1
/** The gaps of the drawing: under the header and the supplier row, above
 *  the totals box, and at the least above the footer. */
const TOTALS_GAP_PX = 16
const FOOTER_GAP_PX = 18
/** Rounding of the collapsed table borders, per page. */
export const SLACK_PX = 6

/** The table's columns in the drawing, from the start (right). */
const COLUMN_WIDTHS = [24, 198, 52, 60, 96, 96, 96, 96] as const

/** The footer's facts in the drawing: the numbers, then the address; the
 *  phone and the email are left out on the owner's word («بدون رقم
 *  وايميل»). */
const FOOTER_FACTS: readonly CompanyProfileFactKey[] = [
  'vatNumber',
  'unifiedNumber',
  'address',
]
const FACT_ICONS: Readonly<Partial<Record<CompanyProfileFactKey, LucideIcon>>> = {
  vatNumber: Receipt,
  unifiedNumber: Building,
  address: MapPin,
}

export interface SupplierStatementPrintSheetProps {
  /** The ticked rows of ONE supplier, read again just before printing. */
  rows: readonly SupplierWaitingRow[]
  /** The work month's first day. */
  monthStart: string
  /** The lessor's name and bank account; null for an owner class or when it
   *  could not be read (the name then comes from the rows, no bank box). */
  supplier: StatementSupplier | null
  /** The company block of the footer (the profile by default). */
  company?: CompanyProfile
  /** The print dialog closed (or never opened): the sheet is unmounted. */
  onDone: () => void
  /** «مشاركة عبر الواتس» (owner 2026-12-17): instead of printing, the sheet
   *  is laid out off screen in the light colours and handed over once it is
   *  ready (fonts, pages, logos), its pages as the `section` children of the
   *  element; the caller makes the file and unmounts it. */
  onReady?: (root: HTMLElement, sheet: SheetFileInfo) => void
}

/** Bilingual like the PO sheet: every label in Arabic, then in English. */
/** The discount row's name (0244, `491:48834`; «اخرى» reads «خصم على
 *  الايجار», the proposal in the drawing's notes). */
const DISCOUNT_KEYS: Readonly<Record<SupplierMonthPriceReason, TranslationKey>> = {
  early_payment: 'supplierStmtEarlyDiscount',
  other: 'supplierStmtRentDiscount',
}
/** 0261: the discount row of «ايجار الشهر للاضافي», under the additional row. */
const ADDITIONAL_DISCOUNT_KEYS: Readonly<Record<SupplierMonthPriceReason, TranslationKey>> = {
  early_payment: 'supplierStmtEarlyDiscountAdditional',
  other: 'supplierStmtRentDiscountAdditional',
}
const discountKey = (line: StatementLine): TranslationKey =>
  (line.discountPart === 'additional' ? ADDITIONAL_DISCOUNT_KEYS : DISCOUNT_KEYS)[
    line.discount ?? 'early_payment'
  ]

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

/** The plate as «1128 XVV» (digits, then the letters), else the chassis. */
export function plateOrChassis(plate: string | null, chassis: string | null): string | null {
  if (plate) {
    const parts = splitPlateForDisplay(plate)
    return parts ? `${parts.digits} ${parts.letters}` : plate
  }
  return chassis
}

/** A unit's rows, in order: a page break never parts them. */
function groupsOf(statement: Statement): StatementLine[][] {
  const groups: StatementLine[][] = []
  for (const line of statement.lines) {
    const last = groups[groups.length - 1]
    if (last && last[0].group === line.group) last.push(line)
    else groups.push([line])
  }
  return groups
}

/** Reads the measuring copy once and splits the units over the pages. */
function measurePages(root: HTMLElement): number[][] {
  const height = (element: Element | null) =>
    element ? element.getBoundingClientRect().height : 0
  const page = root.querySelector('[data-statement="page"]')
  const table = root.querySelector('[data-statement="table"]')
  const top =
    page && table
      ? table.getBoundingClientRect().top -
        page.getBoundingClientRect().top -
        PAD_TOP_MM * STATEMENT_MM
      : 0
  return paginateStatement({
    page: (PAGE_BOX_MM - PAD_TOP_MM - PAD_BOTTOM_MM) * STATEMENT_MM - SLACK_PX,
    top,
    head: height(root.querySelector('[data-statement="head"]')),
    groups: [...root.querySelectorAll('[data-statement="group"]')].map(height),
    closing:
      TOTALS_GAP_PX +
      height(root.querySelector('[data-statement="totals"]')) +
      FOOTER_GAP_PX +
      height(root.querySelector('[data-statement="footer"]')),
  })
}

/** A money figure: Inter, tabular, two decimals with thousands commas. */
export function Money({
  value,
  className = 'font-medium',
}: {
  value: number | null
  className?: string
}) {
  if (value === null) return <span className="text-muted">—</span>
  return (
    <bdi dir="ltr" className={`tabular-nums ${className}`}>
      {formatSupplierPoPrice(value)}
    </bdi>
  )
}

/** The figure with the riyal at its end (the left on this sheet). */
export function WithRiyal({ value, className }: { value: number; className: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Money value={value} className={className} />
      <RiyalSign size="9px" />
    </span>
  )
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

function StatementTable({
  groups,
  measuring = false,
}: {
  groups: readonly StatementLine[][]
  measuring?: boolean
}) {
  const rate = String(SUPPLIER_VAT_RATE)
  const cell = 'border px-2 py-1.5 text-center align-middle'
  return (
    <table
      data-statement={measuring ? 'table' : undefined}
      className="w-full table-fixed border-collapse"
    >
      <colgroup>
        {COLUMN_WIDTHS.map((width, index) => (
          <col key={index} style={{ width }} />
        ))}
      </colgroup>
      <thead data-statement={measuring ? 'head' : undefined}>
        <tr>
          <th
            scope="col"
            className="border bg-surface-hover px-1.5 py-1.5 text-center align-middle font-semibold"
          >
            #
          </th>
          <HeadCell k="supplierStmtDescription" />
          <HeadCell k="supplierStmtUnit" />
          <HeadCell k="supplierStmtQuantity" />
          <HeadCell k="supplierStmtUnitPrice" />
          <HeadCell k="supplierStmtBeforeVat" />
          <HeadCell
            text={[ar('supplierStmtVat'), en('supplierStmtVat').replace('{rate}', rate)]}
          />
          <HeadCell k="supplierPoPrintTotal" />
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody
          key={group[0].group}
          data-statement={measuring ? 'group' : undefined}
          className="break-inside-avoid"
        >
          {group.map((line) => {
            const identifier = plateOrChassis(line.plate, line.chassis)
            const unitKey: TranslationKey = line.days ? 'supplierStmtDay' : 'supplierStmtHour'
            return (
              <tr key={line.key} className={line.number % 2 === 0 ? 'bg-surface' : undefined}>
                <td className={`${cell} px-1.5 tabular-nums text-muted`}>{line.number}</td>
                <td className={cell}>
                  {/* The additional row carries no mark (owner 2026-12-13,
                      «شيل كلمة دوام اضافي»): it follows its unit's row with
                      the same unit data and differs only by its figures. */}
                  <bdi dir="ltr" className="block font-semibold">
                    {line.code ?? '—'}
                  </bdi>
                  {line.discount ? (
                    // 0244: the month price's discount row (`491:48834`):
                    // the reason in both languages under the unit number.
                    <span className="flex flex-wrap items-center justify-center gap-x-1.5 text-[9px] leading-[13px]">
                      <bdi>
                        {ar(discountKey(line))}
                      </bdi>
                      <span aria-hidden="true" className="size-[3px] rounded-full bg-muted" />
                      <bdi dir="ltr" className="text-muted">
                        {en(discountKey(line))}
                      </bdi>
                    </span>
                  ) : (line.type || identifier) && (
                    <span className="flex flex-wrap items-center justify-center gap-x-1.5 text-[9px] leading-[13px] text-muted">
                      {line.type && <bdi>{line.type}</bdi>}
                      {line.type && identifier && (
                        <span aria-hidden="true" className="size-[3px] rounded-full bg-muted" />
                      )}
                      {identifier && <bdi dir="ltr">{identifier}</bdi>}
                    </span>
                  )}
                </td>
                <td className={`${cell} px-1.5`}>
                  {line.discount ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <>
                      <span className="block">{ar(unitKey)}</span>
                      <bdi dir="ltr" className="block text-[9px] leading-[13px] text-muted">
                        {en(unitKey)}
                      </bdi>
                    </>
                  )}
                </td>
                <td className={cell}>
                  {line.quantity === null ? (
                    <span className={line.discount ? undefined : 'text-muted'}>—</span>
                  ) : (
                    <bdi dir="ltr" className="tabular-nums">
                      {formatFigure(line.quantity)}
                    </bdi>
                  )}
                </td>
                <td className={cell}>
                  {line.discount ? <span>—</span> : <Money value={line.unitPrice} />}
                </td>
                <td className={cell}>
                  <Money value={line.amount} />
                </td>
                <td className={cell}>
                  <Money value={line.vat} />
                </td>
                <td className={cell}>
                  <WithRiyal value={line.total} className="font-semibold" />
                </td>
              </tr>
            )
          })}
        </tbody>
      ))}
    </table>
  )
}

function Totals({ statement, measuring = false }: { statement: Statement; measuring?: boolean }) {
  return (
    <div
      data-statement={measuring ? 'totals' : undefined}
      className="flex break-inside-avoid justify-end"
      style={{ marginTop: TOTALS_GAP_PX }}
    >
      <TotalsBox subtotal={statement.subtotal} vat={statement.vat} total={statement.total} />
    </div>
  )
}

/** The totals box (302 wide, a leader to each figure, the riyal on every
 *  line), shared with «مستخلص السداد», whose last line is «المبلغ المسدد». */
export function TotalsBox({
  subtotal,
  vat,
  total,
  rate = SUPPLIER_VAT_RATE,
  totalKey = 'supplierPoPrintTotal',
}: {
  subtotal: number
  vat: number
  total: number
  rate?: number
  totalKey?: TranslationKey
}) {
  const percent = String(rate)
  const row = (
    label: [string, string],
    value: number,
    { final = false }: { final?: boolean } = {},
  ) => (
    <div className={`flex items-center gap-3 ${final ? 'border-t pt-2' : ''}`}>
      <dt className={final ? 'font-bold' : undefined}>
        <span className="block">{label[0]}</span>
        <bdi dir="ltr" className="block text-[9px] font-normal leading-[13px] text-muted">
          {label[1]}
        </bdi>
      </dt>
      <span aria-hidden="true" className="min-w-3 flex-1 border-b" />
      <dd className="m-0">
        {/* The symbol on all three lines (owner 2026-12-13, «اضفت رمز
            الريال في مربع الاجمالي برضه اضفه»: he put it in the frame). */}
        <WithRiyal value={value} className={final ? 'font-bold' : 'font-semibold'} />
      </dd>
    </div>
  )
  return (
    <dl className="m-0 w-[302px] shrink-0 space-y-2 rounded border p-3">
      {row([ar('supplierPoPrintBeforeVat'), en('supplierPoPrintBeforeVat')], subtotal)}
      {row(
        [
          ar('supplierPoPrintVat').replace('{rate}', percent),
          en('supplierPoPrintVat').replace('{rate}', percent),
        ],
        vat,
      )}
      {row([ar(totalKey), en(totalKey)], total, { final: true })}
    </dl>
  )
}

function FooterFact({ fact }: { fact: CompanyProfileFact }) {
  const Icon = FACT_ICONS[fact.key]
  return (
    <span className="flex items-center gap-1 whitespace-nowrap">
      {Icon && <Icon aria-hidden="true" size={12} className="shrink-0 text-[var(--brand-charcoal)]" />}
      <span className="text-[8.5px] text-muted">{ar(fact.label)}</span>
      <span className="text-[9px] text-placeholder">/</span>
      <bdi dir="ltr" className="text-[9px] text-muted">
        {en(fact.label)}
      </bdi>
      {/* The address in Arabic, right to left (owner 2026-12-13, «خلي
          العنوان بالعربي»); the numbers stay left to right. */}
      <bdi dir={fact.key === 'address' ? 'rtl' : 'ltr'} className="text-[8.5px] font-medium">
        {fact.value}
      </bdi>
    </span>
  )
}

/**
 * The company block (owner 2026-12-13): the footer of the quotation's new
 * drawing that he pasted into the statement himself («شوف انا اضفت الذيل من
 * عروض الاسعار»), without the phone and the email («بدون رقم وايميل»), the
 * closing phrase and the electronic line («شيل مستند صادر»), with the
 * company's name («اسم الشركة؟»). Read from the company profile.
 */
export function CompanyFooter({ company, measuring = false }: { company: CompanyProfile; measuring?: boolean }) {
  const facts = companyProfileFacts(company)
  const fact = (key: CompanyProfileFactKey) => facts.find((item) => item.key === key)
  const numbers = FOOTER_FACTS.filter((key) => key !== 'address')
    .map(fact)
    .filter((item): item is CompanyProfileFact => Boolean(item))
  const address = fact('address')
  const separator = <span aria-hidden="true" className="h-7 w-px shrink-0 bg-border" />
  return (
    <footer data-statement={measuring ? 'footer' : undefined} className="break-inside-avoid">
      <div aria-hidden="true" className="h-0.5 bg-[var(--brand-amber)]" />
      <div className="mt-2 flex min-h-7 items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5 text-[var(--brand-charcoal)]">
          <span className="text-[11px] font-bold leading-[14px]">{company.nameAr}</span>
          <bdi dir="ltr" className="text-[9px] font-medium leading-[11px]">
            {company.nameEn}
          </bdi>
        </div>
        {separator}
        <div className="flex flex-col items-start gap-1">
          {numbers.map((item) => (
            <FooterFact key={item.key} fact={item} />
          ))}
        </div>
        {/* Owner 2026-12-13, «فيه خط فاليسار اخر شي مفروض يكون قبل
            العنوان»: the second separator sits before the address, nothing
            at the left edge. */}
        {separator}
        {address && <FooterFact fact={address} />}
      </div>
    </footer>
  )
}

/**
 * «مستخلص» (owner 2026-12-13: «نبغى طباعة مستخلص, بحيث المشتريات عندنا يقدر
 * يحدد معدات مورد, ويصدر مستخلص PDF»; the drawing approved the same day,
 * «معتمد», Figma 482:44015): the ticked units of ONE supplier on «بانتظار
 * الفوترة», printed through the browser exactly as the PO PDF is (portaled
 * to body, hidden on screen, the only thing printed through the shared
 * `po-print-sheet` rule of `src/index.css`, the light tokens of
 * `print-export`, unmounted on `afterprint`). Nothing is fetched or stored
 * here.
 *
 * The sheet: the logo, the title and the month; the supplier with its bank
 * account when an IBAN is stored; the eight columns (# | البيان | الوحدة |
 * الكمية | سعر الوحدة | الاجمالي قبل الضريبة | الضريبة | الاجمالي) with the
 * additional work on a numbered row of its own; the totals box (the sums of
 * the columns); the company block at the bottom of the LAST page and the
 * page line on every page. It is laid out in two steps: a hidden copy is
 * measured once, then the units are split over A4 boxes
 * (`paginateStatement`) so the company block sits directly above the page
 * line however short or long the table is. No client name, client figure,
 * deduction reason or note.
 */
export function SupplierStatementPrintSheet({
  rows,
  monthStart,
  supplier,
  company = COMPANY_PROFILE,
  onDone,
  onReady,
}: SupplierStatementPrintSheetProps) {
  const measureRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const forFile = Boolean(onReady)
  const logoRef = useRef<HTMLImageElement>(null)
  const bankLogoRef = useRef<HTMLImageElement>(null)
  const [pages, setPages] = useState<number[][] | null>(null)
  const [logoSettled, setLogoSettled] = useState(false)
  const [bankLogoSettled, setBankLogoSettled] = useState(false)
  const [issuedAt] = useState(() => printIssuedAtLabel(new Date()))
  const printed = useRef(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const first = rows[0]
  const names = supplierPoSupplierNames(
    {
      is_internal: false,
      owner_class: first?.owner_class ?? null,
      lessor: { name: supplier?.name ?? first?.party_name ?? null },
    },
    ar,
    en,
  )
  const monthKey = monthKeyOf(monthStart)
  const statement = useMemo(() => statementOf(rows), [rows])
  const groups = useMemo(() => groupsOf(statement), [statement])
  // The bank box only for an IBAN the supplier's record holds.
  const iban = supplier?.iban?.replace(/\s+/g, '') || null
  const bankName = supplier?.bank_name?.trim() || null
  const bankLogo = iban ? bankLogoOf(bankName) : null

  // Step 1: measure the hidden copy once the fonts are in.
  useEffect(() => {
    if (pages) return
    let cancelled = false
    const fontsReady =
      typeof document.fonts?.ready?.then === 'function'
        ? document.fonts.ready
        : Promise.resolve()
    void fontsReady.then(() =>
      window.requestAnimationFrame(() => {
        if (cancelled || !measureRef.current) return
        setPages(measurePages(measureRef.current))
      }),
    )
    return () => {
      cancelled = true
    }
  }, [pages])

  // Step 2: print once the pages are laid out and both logos are in.
  useEffect(() => {
    if (printed.current || !pages) return
    if (!logoSettled && !logoRef.current?.complete) return
    if (bankLogo && !bankLogoSettled && !bankLogoRef.current?.complete) return
    printed.current = true
    if (forFile) {
      // The same wait as the print, then the laid-out sheet is handed over
      // (once: a later change of the effect's inputs does not cancel it; an
      // unmounted sheet has no element to hand over).
      const fontsReady =
        typeof document.fonts?.ready?.then === 'function'
          ? document.fonts.ready
          : Promise.resolve()
      void fontsReady.then(() =>
        window.requestAnimationFrame(() => {
          if (sheetRef.current)
            readyRef.current?.(sheetRef.current, {
              issuedAt,
              title: sheetDocName(monthKey),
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
    // «لاتخليه اسم وصفي»): the work month, YYYY-MM.
    document.title = sheetDocName(monthKey)
    const fontsReady =
      typeof document.fonts?.ready?.then === 'function'
        ? document.fonts.ready
        : Promise.resolve()
    void fontsReady.then(() =>
      window.requestAnimationFrame(() => window.print()),
    )
    return () => {
      window.removeEventListener('afterprint', finish)
      window.clearTimeout(fallback)
    }
  }, [
    pages,
    forFile,
    issuedAt,
    logoSettled,
    bankLogoSettled,
    bankLogo,
    names.ar,
    monthKey,
  ])

  const headerFacts: { key: TranslationKey; value: string }[] = [
    { key: 'supplierStmtMonth', value: monthLabel(monthKey, 'en') },
    { key: 'supplierStmtPrintDate', value: formatDate(saudiDateKey(new Date().toISOString())) },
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
          <h1 className="text-xl font-bold leading-tight">{ar('supplierStmtTitle')}</h1>
          <p className="text-sm font-semibold" dir="ltr">
            {en('supplierStmtTitle')}
          </p>
          <p className="mt-0.5 text-[12px]">{monthLabel(monthKey, 'ar')}</p>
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
        <section className="flex min-h-[76px] flex-col gap-0.5 rounded border p-3">
          <h2 className="flex items-baseline gap-1 text-[11px] font-normal text-muted">
            <span>{ar('supplierPoSupplier')}</span>
            <span className="text-border">/</span>
            <bdi dir="ltr" className="text-[10px]">
              {en('supplierPoSupplier')}
            </bdi>
          </h2>
          <p className="text-[12px] font-bold leading-[17px]">{names.ar}</p>
          {names.en && (
            <p className="text-[10px] leading-[17px] text-muted">
              <bdi dir="ltr">{names.en}</bdi>
            </p>
          )}
        </section>
        {iban && (
          <section className="flex min-h-[76px] items-center rounded border p-3">
            <div className="flex items-center gap-2.5">
              <div className="flex flex-col gap-0.5">
                {bankName && (
                  <span className="text-[12px] font-bold leading-[17px]">{bankName}</span>
                )}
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

  if (!pages)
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
        <div data-statement="page" className={pageClass}>
          {top(true)}
          <StatementTable groups={groups} measuring />
          <Totals statement={statement} measuring />
          <div style={{ height: FOOTER_GAP_PX }} />
          <CompanyFooter company={company} measuring />
        </div>
      </div>,
      document.body,
    )

  const last = pages.length - 1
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
      {pages.map((indexes, page) => (
        <section
          key={page}
          className={`${pageClass} ${page < last ? '[break-after:page]' : ''}`}
          style={{ height: `${PAGE_BOX_MM}mm` }}
        >
          {page === 0 && top(false)}
          {indexes.length > 0 && (
            <StatementTable groups={indexes.map((index) => groups[index])} />
          )}
          {page === last && (
            <>
              <Totals statement={statement} />
              <div className="flex-1" style={{ minHeight: FOOTER_GAP_PX }} />
              <CompanyFooter company={company} />
            </>
          )}
        </section>
      ))}
    </div>,
    document.body,
  )
}
