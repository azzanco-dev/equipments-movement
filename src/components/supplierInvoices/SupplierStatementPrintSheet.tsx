import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Price } from '@/components/purchasing/Price'
import { translations, type TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { splitPlateForDisplay } from '@/lib/plate'
import { supplierPoSupplierNames } from '@/lib/purchasing'
import { monthLabel, monthKeyOf } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  formatFigure,
  quantityUnit,
  statementFileName,
  statementOf,
  SUPPLIER_VAT_RATE,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import type { StatementSupplier } from '@/lib/supplierInvoicesData'

/** If the browser never reports the dialog closed, the sheet leaves anyway. */
const AFTERPRINT_FALLBACK_MS = 120_000

export interface SupplierStatementPrintSheetProps {
  /** The ticked rows of ONE supplier, read again just before printing. */
  rows: readonly SupplierWaitingRow[]
  /** The work month's first day. */
  monthStart: string
  /** The lessor's identity (VAT and CR numbers); null for an owner class or
   *  when it could not be read (the name then comes from the rows). */
  supplier: StatementSupplier | null
  /** The print dialog closed (or never opened): the sheet is unmounted. */
  onDone: () => void
}

/** Bilingual like the PO sheet: every label in Arabic, then in English. */
const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

function En({ children }: { children: ReactNode }) {
  return (
    <bdi dir="ltr" className="text-[10px] font-normal text-muted">
      {children}
    </bdi>
  )
}

function Inline({ k }: { k: TranslationKey }) {
  return (
    <>
      {ar(k)} <span className="text-border">/</span> <En>{en(k)}</En>
    </>
  )
}

function Stacked({ k, text }: { k?: TranslationKey; text?: [string, string] }) {
  const [arabic, english] = text ?? [ar(k!), en(k!)]
  return (
    <>
      {arabic}
      <br />
      <En>{english}</En>
    </>
  )
}

/** The plate as «1128 XVV» (digits, then the letters), else the chassis. */
function plateOrChassis(plate: string | null, chassis: string | null): string | null {
  if (plate) {
    const parts = splitPlateForDisplay(plate)
    return parts ? `${parts.digits} ${parts.letters}` : plate
  }
  return chassis
}

/** «200 ساعة» with «hours» under it (days for a day or week price): the
 *  figure in its own LTR node, the unit after it. */
function Quantity({ value, days }: { value: number | null; days: boolean }) {
  if (value === null) return <span className="text-muted">—</span>
  return (
    <>
      <span className="inline-flex items-baseline gap-1">
        <bdi dir="ltr" className="tabular-nums">
          {formatFigure(value)}
        </bdi>
        <span>{quantityUnit(value, days, 'ar')}</span>
      </span>
      <br />
      <En>{quantityUnit(value, days, 'en')}</En>
    </>
  )
}

/**
 * «مستخلص» (owner 2026-12-13: «نبغى طباعة مستخلص, بحيث المشتريات عندنا يقدر
 * يحدد معدات مورد, ويصدر مستخلص PDF»): the ticked units of ONE supplier on
 * «بانتظار الفوترة», printed through the browser exactly as the PO PDF is
 * (`SupplierPoPrintSheet`: portaled to body, hidden on screen, the only thing
 * printed through the shared `po-print-sheet` rule of `src/index.css`, the
 * light tokens of `print-export`, A4 with the sheet's own padding, unmounted
 * on `afterprint`). Nothing is fetched or stored here.
 *
 * What the supplier sees is exactly his list: the unit number, its type, the
 * plate or the chassis, the hours — the SUPPLIER's («ساعات المورد», days for
 * a day or week price) — and, when the unit has additional work, a second row
 * with the additional figure; the due of each row; then before VAT, VAT 15%
 * and the total. The header is the PO sheet's: the logo, the title, the buyer
 * (العزاني) and the supplier with its VAT and CR numbers when it has them,
 * the work month and the print date. No client name, client figure, price,
 * deduction reason or note.
 */
export function SupplierStatementPrintSheet({
  rows,
  monthStart,
  supplier,
  onDone,
}: SupplierStatementPrintSheetProps) {
  const logoRef = useRef<HTMLImageElement>(null)
  const [logoSettled, setLogoSettled] = useState(false)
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
  const statement = statementOf(rows)

  useEffect(() => {
    if (printed.current) return
    if (!logoSettled && !logoRef.current?.complete) return
    printed.current = true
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
    // The suggested PDF file name: «مستخلص <supplier> <month>».
    document.title = statementFileName(names.ar, monthKey)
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
  }, [logoSettled, names.ar, monthKey])

  // The quantity column says hours, days, or both when the units mix.
  const quantityKey: TranslationKey = statement.units.every((unit) => unit.days)
    ? 'supplierStmtDays'
    : statement.units.some((unit) => unit.days)
      ? 'supplierStmtHoursOrDays'
      : 'supplierStmtHours'
  const cell = 'border px-2 py-1.5 align-top'
  const rate = String(SUPPLIER_VAT_RATE)
  const vatLabel: [string, string] = [
    ar('supplierPoPrintVat').replace('{rate}', rate),
    en('supplierPoPrintVat').replace('{rate}', rate),
  ]
  const totalRow = (label: ReactNode, amount: ReactNode, className = '') => (
    <div className={`flex items-center gap-3 ${className}`}>
      <dt className="leading-tight">{label}</dt>
      <span aria-hidden="true" className="min-w-3 flex-1 border-b" />
      <dd className="m-0">{amount}</dd>
    </div>
  )
  const headerFacts: { key: TranslationKey; value: string }[] = [
    { key: 'supplierStmtMonth', value: monthLabel(monthKey, 'en') },
    { key: 'supplierStmtPrintDate', value: formatDate(saudiDateKey(new Date().toISOString())) },
  ]

  return createPortal(
    <div
      className="po-print-sheet print-export hidden bg-bg text-fg [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
      dir="rtl"
      lang="ar"
      aria-hidden="true"
    >
      <style>{'@page { size: A4 portrait; margin: 0; }'}</style>
      <div className="mx-auto max-w-[210mm] px-[10mm] py-[12mm] text-[12px] leading-snug [-webkit-box-decoration-break:clone] [box-decoration-break:clone]">
        <header className="mb-4 grid grid-cols-[1fr_auto_1fr] items-center gap-4 border-b pb-3">
          <img
            ref={logoRef}
            onLoad={() => setLogoSettled(true)}
            onError={() => setLogoSettled(true)}
            src="/azzanco-logo-full.png"
            alt=""
            className="h-[18mm] w-auto justify-self-start object-contain"
          />
          <div className="text-center">
            <h1 className="text-xl font-bold leading-tight">
              {ar('supplierStmtTitle')}
            </h1>
            <p className="text-sm font-semibold" dir="ltr">
              {en('supplierStmtTitle')}
            </p>
            <p className="mt-1">{monthLabel(monthKey, 'ar')}</p>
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

        <div className="mb-4 grid grid-cols-2 gap-4">
          <section className="rounded border p-3">
            <h2 className="text-[11px] text-muted">
              <Inline k="supplierPoPrintBuyer" />
            </h2>
            <p className="font-semibold">
              <Stacked k="supplierPoPrintBuyerName" />
            </p>
          </section>
          <section className="rounded border p-3">
            <h2 className="text-[11px] text-muted">
              <Inline k="supplierPoSupplier" />
            </h2>
            <p className="font-semibold">
              {names.ar}
              {names.en && (
                <>
                  <br />
                  <En>{names.en}</En>
                </>
              )}
            </p>
            {(
              [
                ['supplierPoPrintVatNumber', supplier?.tax_number],
                ['supplierPoPrintCrNumber', supplier?.commercial_register],
              ] as const
            ).map(([key, value]) =>
              value?.trim() ? (
                <p key={key} className="mt-1 text-[11px]">
                  <span className="text-muted">
                    <Inline k={key} />:
                  </span>{' '}
                  <bdi dir="ltr" className="font-semibold">
                    {value}
                  </bdi>
                </p>
              ) : null,
            )}
          </section>
        </div>

        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col style={{ width: '6%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '26%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '20%' }} />
          </colgroup>
          <thead className="[display:table-header-group]">
            <tr>
              <th scope="col" className={`${cell} bg-surface-hover text-start font-semibold`}>
                #
              </th>
              {(
                [
                  'supplierStmtUnitNumber',
                  'supplierStmtUnitType',
                  'supplierStmtPlate',
                  quantityKey,
                  'supplierStmtDue',
                ] as const
              ).map((key) => (
                <th
                  key={key}
                  scope="col"
                  className={`${cell} bg-surface-hover font-semibold ${key === 'supplierStmtDue' ? 'text-end' : 'text-start'}`}
                >
                  <Stacked k={key} />
                </th>
              ))}
            </tr>
          </thead>
          {statement.units.map((unit, index) => {
            const span = unit.additional ? 2 : 1
            const identifier = plateOrChassis(unit.plate, unit.chassis)
            return (
              // One body per unit, so its two rows stay on one page.
              <tbody key={unit.key} className="break-inside-avoid">
                <tr className={index % 2 ? 'bg-surface' : undefined}>
                  <td rowSpan={span} className={`${cell} tabular-nums text-muted`}>
                    {index + 1}
                  </td>
                  <td rowSpan={span} className={`${cell} font-semibold`}>
                    <bdi dir="ltr">{unit.code ?? '—'}</bdi>
                  </td>
                  <td className={`${cell} break-words`}>{unit.type ?? '—'}</td>
                  <td rowSpan={span} className={cell}>
                    {identifier ? <bdi dir="ltr">{identifier}</bdi> : '—'}
                  </td>
                  <td className={cell}>
                    <Quantity value={unit.quantity} days={unit.days} />
                  </td>
                  <td className={`${cell} text-end font-medium`}>
                    <Price value={unit.due} />
                  </td>
                </tr>
                {unit.additional && (
                  <tr className={index % 2 ? 'bg-surface' : undefined}>
                    <td className={`${cell} text-muted`}>
                      <Stacked
                        k={unit.days ? 'supplierStmtAdditionalDays' : 'supplierStmtAdditional'}
                      />
                    </td>
                    <td className={cell}>
                      <Quantity value={unit.additional.quantity} days={unit.days} />
                    </td>
                    <td className={`${cell} text-end font-medium`}>
                      <Price value={unit.additional.due} />
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>

        <div className="mt-3 flex break-inside-avoid justify-end">
          <dl className="m-0 w-full max-w-[80mm] space-y-2 rounded border p-3">
            {totalRow(
              <Stacked k="supplierPoPrintBeforeVat" />,
              <span className="font-semibold">
                <Price value={statement.subtotal} />
              </span>,
            )}
            {totalRow(
              <Stacked text={vatLabel} />,
              <span className="font-medium">
                <Price value={statement.vat} />
              </span>,
            )}
            {totalRow(
              <span className="font-semibold">
                <Stacked k="supplierPoPrintTotal" />
              </span>,
              <span className="font-bold">
                <Price value={statement.total} />
              </span>,
              'border-t pt-2',
            )}
          </dl>
        </div>
      </div>
    </div>,
    document.body,
  )
}
