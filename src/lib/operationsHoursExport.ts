/**
 * The Excel columns of «ساعات التشغيل» (owner 2026-12-16, «وفيه حاجة,
 * تصدير اكسل للساعات»): one row per unit-month of the page's reader
 * (`sales_card_month_slots`, `HoursSlotRow`), in his order — الشهر،
 * الشركة، المشروع، رقم المعدة، اللوحة، ترقيم الشركة، النوع، المورد،
 * الوحدة، الاساسي، الاضافي، الساعات القياسية، سعر العميل (and its unit)،
 * المستحق، الحالة، رقم فاتورة المبيعات، ملاحظة. Numbers are number cells;
 * a figure or a due the page does not show is an empty cell. Pure: no
 * spreadsheet library, no client; what needs another module (the month's
 * name, the owner's label, the price unit's name, the invoice number) comes
 * in through `helpers`, so the tests load this file with the hours helpers
 * and `displayCompanyNumber` only.
 */
import type { Language, TranslationKey } from '@/i18n/translations'
import { displayCompanyNumber } from '@/lib/companyNumber'
import type { ExcelColumn } from '@/lib/excelSheet'
import {
  HOURS_STATUS_BADGE,
  slotTakesDays,
  storedFigures,
  toNumber,
  type HoursSlotRow,
} from '@/lib/operationsHours'
import type { SaleRateUnit } from '@/lib/sales'

type Translate = (key: TranslationKey) => string

/** A row of the export: a unit-month of the page. */
export type HoursExportRow = HoursSlotRow

/** The file name's start; the screen adds the month (and the project). */
export const OPERATIONS_HOURS_EXPORT_FILE_NAME = 'ساعات التشغيل'

/** What the columns read from outside this file. */
export interface HoursExportHelpers {
  /** «نوفمبر 2026» of a month key `YYYY-MM`. */
  monthText: (month: string) => string
  /** The supplier's name, else the owner's label (as the row shows it). */
  ownerOf: (row: HoursExportRow) => string
  /** The name of a price unit («شهري» …). */
  rateUnitText: (unit: SaleRateUnit) => string
  /** The sales invoice number of an invoiced month, when known. */
  invoiceNumberOf: (row: HoursExportRow) => string | null
  /** 0296: «البدل» of the month, when the screen read them. Given, the file
   *  gains «البدل» (their sum) and its details after «المستحق», and
   *  «المستحق» includes them as the row does. */
  allowancesOf?: (
    row: HoursExportRow,
  ) => readonly { name: string; amount: number }[] | null
}

/** The name in the file's language, the other one when it is missing. */
function named(ar: string | null, en: string | null, lang: Language): string {
  const first = lang === 'ar' ? ar : en
  const second = lang === 'ar' ? en : ar
  return first?.trim() || second?.trim() || ''
}

/** A database amount as a number cell (empty when there is none). */
function amount(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** The client's stored due as the row shows it: none while the month has
 *  no hours record or no basic due (an unpriced unit); 0296: with the
 *  month's allowances when given. */
export function hoursExportDue(
  row: HoursExportRow,
  allowance: number | null = null,
): number | null {
  if (!row.recorded || amount(row.client_due_basic) === null) return null
  return (
    Math.round(
      (toNumber(row.client_due_basic) +
        toNumber(row.client_due_additional) +
        (allowance ?? 0)) *
        100,
    ) / 100
  )
}

/** 0296: the sum of a month's allowances to the halala, null without one. */
export function hoursExportAllowance(
  items: readonly { amount: number }[] | null | undefined,
): number | null {
  if (!items || !items.length) return null
  return items.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100
}

/** The status word the row shows; a held month adds its reason. */
export function hoursExportStatus(
  row: HoursExportRow,
  t: Translate,
  lang: Language,
): string {
  const word = t(HOURS_STATUS_BADGE[row.display_status].label)
  if (row.display_status !== 'held') return word
  const reason = named(row.hold_reason_name_ar, row.hold_reason_name_en, lang)
  return reason ? `${word} — ${reason}` : word
}

/** The note of the month: the record's, else the note of a month with no
 *  hours (0232). */
function noteOf(row: HoursExportRow): string {
  return (row.recorded ? row.note : row.pending_note)?.trim() ?? ''
}

export function operationsHoursExportColumns(
  t: Translate,
  lang: Language,
  helpers: HoursExportHelpers,
): ExcelColumn<HoursExportRow>[] {
  const unit = t('opsHoursExportGroupUnit')
  const hours = t('opsHoursExportGroupHours')
  const allowancesOf = helpers.allowancesOf
  const allowanceOf = (row: HoursExportRow) =>
    allowancesOf ? hoursExportAllowance(allowancesOf(row)) : null
  // 0296: «البدل» and its details, only when the screen read them.
  const allowanceColumns: ExcelColumn<HoursExportRow>[] = allowancesOf
    ? [
        {
          key: 'allowance',
          group: hours,
          header: t('allowanceExportColumn'),
          width: 12,
          value: (row) => allowanceOf(row),
        },
        {
          key: 'allowance_names',
          group: hours,
          header: t('allowanceExportNames'),
          width: 28,
          value: (row) =>
            (allowancesOf(row) ?? [])
              .map((item) => `${item.name}: ${item.amount}`)
              .join('، '),
        },
      ]
    : []
  return [
    {
      key: 'month',
      mandatory: true,
      group: unit,
      header: t('opsHoursExportMonth'),
      width: 14,
      value: (row) => helpers.monthText(row.month.slice(0, 7)),
    },
    {
      key: 'company',
      group: unit,
      header: t('opsHoursExportCompany'),
      width: 28,
      value: (row) => named(row.company_name_ar, row.company_name_en, lang),
    },
    {
      key: 'project',
      group: unit,
      header: t('opsHoursExportProject'),
      width: 26,
      value: (row) => named(row.project_name_ar, row.project_name_en, lang),
    },
    {
      key: 'equipment_code',
      mandatory: true,
      group: unit,
      header: t('opsHoursExportCode'),
      width: 12,
      value: (row) => row.equipment_code ?? '',
    },
    {
      key: 'plate',
      group: unit,
      header: t('opsHoursExportPlate'),
      width: 14,
      value: (row) => row.equipment_plate_number ?? '',
    },
    {
      key: 'contractor_code',
      group: unit,
      header: t('opsHoursExportContractorCode'),
      width: 14,
      value: (row) => displayCompanyNumber(row.contractor_equipment_code) ?? '',
    },
    {
      key: 'type',
      group: unit,
      header: t('opsHoursExportType'),
      width: 24,
      value: (row) => row.equipment_type ?? '',
    },
    {
      key: 'supplier',
      group: unit,
      header: t('opsHoursExportSupplier'),
      width: 26,
      value: (row) => helpers.ownerOf(row),
    },
    {
      // Hours, or days for a unit priced by the day or the week.
      key: 'unit',
      group: hours,
      header: t('opsHoursExportUnit'),
      width: 8,
      value: (row) =>
        t(slotTakesDays(row) ? 'opsHubUnitDay' : 'opsHubUnitHour'),
    },
    {
      key: 'basic',
      mandatory: true,
      group: hours,
      header: t('opsHoursExportBasic'),
      width: 10,
      value: (row) => storedFigures(row).basic,
    },
    {
      key: 'additional',
      group: hours,
      header: t('opsHoursExportAdditional'),
      width: 10,
      value: (row) => storedFigures(row).extra,
    },
    {
      key: 'standard_hours',
      group: hours,
      header: t('opsHoursExportStandard'),
      width: 12,
      value: (row) => amount(row.effective_standard_hours),
    },
    {
      key: 'client_price',
      group: hours,
      header: t('opsHoursExportPrice'),
      width: 12,
      value: (row) => amount(row.effective_client_price),
    },
    {
      key: 'client_price_unit',
      group: hours,
      header: t('opsHoursExportPriceUnit'),
      width: 10,
      value: (row) => {
        if (amount(row.effective_client_price) === null) return ''
        const priceUnit = row.effective_client_price_unit ?? row.card_rate_unit
        return priceUnit ? helpers.rateUnitText(priceUnit) : ''
      },
    },
    {
      key: 'due',
      group: hours,
      header: t('opsHoursExportDue'),
      width: 14,
      value: (row) => hoursExportDue(row, allowanceOf(row)),
    },
    ...allowanceColumns,
    {
      key: 'status',
      mandatory: true,
      group: hours,
      header: t('opsHoursExportStatus'),
      width: 24,
      value: (row) => hoursExportStatus(row, t, lang),
    },
    {
      key: 'sales_invoice',
      group: hours,
      header: t('opsHoursExportInvoice'),
      width: 16,
      value: (row) =>
        row.display_status === 'invoiced'
          ? (helpers.invoiceNumberOf(row) ?? '')
          : '',
    },
    {
      key: 'note',
      group: hours,
      header: t('opsHoursExportNote'),
      width: 30,
      value: (row) => noteOf(row),
    },
  ]
}
