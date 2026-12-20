/**
 * The Excel columns of the supplier page (owner 2026-12-14, «مهمة زيادة,
 * استخراج اكسل للفواتير» then «مبدئيا التصدير في فواتير الموردين»; the
 * approved dialogs `510:67131` «بانتظار الفوترة» and `510:68433` «المفوتر»):
 * one row per unit of the month (a row of 0245's `supplier_dues_units`), in
 * the drawing's groups and order.
 *
 * Stage 3 adds «ملاحظة التشغيل» (the operations note) and reads the
 * invoice's figures from the row. A month with no hours record («بدون
 * ساعات») is a row with its state and no figure or due. Stage 2 adds «سعر
 * الشهر» (0244's one-month price) after «سعر الايجار», which is then the PO
 * price. Stage 4 (0246) adds the payment group of «المفوتر» («حالة السداد»,
 * «تاريخ السداد», «ملاحظة الايقاف»). Pure: no spreadsheet library, no
 * client.
 */
import type { Language, TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { ExcelColumn } from '@/lib/excelSheet'
import { SUPPLIER_PO_RATE_UNIT_LABEL_KEYS } from '@/lib/purchasing'
import { monthLabel, type MonthKey } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'
import { duesBadgeStatus, type SupplierDuesRow } from '@/lib/supplierDues'
import {
  partyNameOf,
  paymentStatusOf,
  rowFigures,
  SUPPLIER_PAYMENT_LABEL_KEYS,
  SUPPLIER_STATUS_LABEL_KEYS,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'

type Translate = (key: TranslationKey) => string

/** A row of the export: a unit-month of either tab. */
export type SupplierDuesExportRow = SupplierDuesRow

/** The supplier's figures of a row with a hours record; none without. */
function figuresOf(row: SupplierDuesRow) {
  return row.recorded ? rowFigures(row as SupplierWaitingRow) : null
}

export const SUPPLIER_WAITING_EXPORT_FILE_NAME = 'supplier-dues-waiting'
export const SUPPLIER_INVOICED_EXPORT_FILE_NAME = 'supplier-dues-invoiced'
/** 0256: «نقدي» exports with the columns of «المفوتر». */
export const SUPPLIER_CASH_EXPORT_FILE_NAME = 'supplier-dues-cash'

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

/** «المعدة والمشروع» then «الساعات والمستحق»: the columns both tabs share. */
function unitColumns<T extends SupplierDuesRow>(
  t: Translate,
  lang: Language,
): ExcelColumn<T>[] {
  const unit = t('supplierExportGroupUnit')
  const due = t('supplierExportGroupDue')
  return [
    {
      key: 'equipment_code',
      mandatory: true,
      group: unit,
      header: t('supplierExportCode'),
      width: 12,
      value: (row) => row.equipment_code ?? '',
    },
    {
      key: 'plate',
      group: unit,
      header: t('supplierExportPlate'),
      width: 14,
      value: (row) => row.equipment_plate_number ?? '',
    },
    {
      key: 'type',
      group: unit,
      header: t('supplierExportType'),
      width: 24,
      value: (row) => row.equipment_type ?? '',
    },
    {
      key: 'supplier',
      mandatory: true,
      group: unit,
      header: t('supplierExportSupplier'),
      width: 28,
      value: (row) => partyNameOf(row, t),
    },
    {
      key: 'client',
      group: unit,
      header: t('supplierExportClient'),
      width: 28,
      value: (row) => named(row.company_name_ar, row.company_name_en, lang),
    },
    {
      key: 'project',
      group: unit,
      header: t('supplierExportProject'),
      width: 26,
      value: (row) => named(row.project_name_ar, row.project_name_en, lang),
    },
    {
      key: 'po_number',
      group: unit,
      header: t('supplierExportPo'),
      width: 18,
      value: (row) => row.supplier_po_number ?? '',
    },
    {
      key: 'month',
      mandatory: true,
      group: unit,
      header: t('supplierExportMonth'),
      width: 14,
      value: (row) => monthLabel(row.month.slice(0, 7) as MonthKey, lang),
    },
    {
      // The supplier's figure: hours, or days for a day or week price (the
      // price unit says which).
      key: 'hours',
      group: due,
      header: t('supplierExportHours'),
      width: 10,
      value: (row) => figuresOf(row)?.supplier ?? null,
    },
    {
      key: 'additional',
      group: due,
      header: t('supplierExportAdditional'),
      width: 10,
      value: (row) => figuresOf(row)?.supplierAdditional ?? null,
    },
    {
      // The PO line's price (the frozen one once invoiced); the same as the
      // price the dues use unless the month has a lower month price.
      key: 'price',
      group: due,
      header: t('supplierExportPrice'),
      width: 14,
      value: (row) => amount(row.supplier_po_price ?? row.supplier_price),
    },
    {
      // «سعر الشهر» (0244): the one-month price the dues use, empty when
      // the month follows its PO price.
      key: 'month_price',
      group: due,
      header: t('supplierExportMonthPrice'),
      width: 14,
      value: (row) =>
        row.supplier_month_price_applied ? amount(row.supplier_price) : null,
    },
    {
      // «ايجار الاضافي» (owner 2026-12-20, «اضف ايجار الاضافي لاكسل»): the
      // PO line's additional amount (the frozen one once invoiced).
      key: 'additional_price',
      group: due,
      header: t('supplierExportAdditionalPrice'),
      width: 14,
      value: (row) =>
        amount(row.supplier_po_additional_amount ?? row.supplier_additional_amount),
    },
    {
      // «ايجار الشهر للاضافي» (0261): the month's lower additional rent the
      // dues use, empty when the month follows its PO.
      key: 'month_additional_price',
      group: due,
      header: t('supplierExportMonthAdditionalPrice'),
      width: 14,
      value: (row) =>
        row.supplier_month_additional_applied
          ? amount(row.supplier_additional_amount)
          : null,
    },
    {
      key: 'rate_unit',
      group: due,
      header: t('supplierExportRateUnit'),
      width: 12,
      value: (row) =>
        row.supplier_rate_unit
          ? t(SUPPLIER_PO_RATE_UNIT_LABEL_KEYS[row.supplier_rate_unit])
          : '',
    },
    {
      // The amount the list shows (0245 `due_amount`): the frozen line
      // amount once invoiced, the basic alone while the additional amount is
      // missing; empty without a hours record.
      key: 'due',
      mandatory: true,
      group: due,
      header: t('supplierExportDue'),
      width: 16,
      value: (row) => amount(row.due_amount),
    },
  ]
}

/** «فاتورة المبيعات», «تاريخ التسليم» and «ملاحظة التشغيل» of
 *  «المتابعة». */
function followColumns<T extends SupplierDuesRow>(
  t: Translate,
): ExcelColumn<T>[] {
  const follow = t('supplierExportGroupFollow')
  return [
    {
      key: 'sales_invoice',
      group: follow,
      header: t('supplierExportSalesInvoice'),
      width: 22,
      value: (row) => row.sales_invoice_number ?? '',
    },
    {
      // The Saudi day «تسليم الكرت» was pressed, as the list's mark shows it
      // (a day, no time: the date cells of the writer carry a time).
      key: 'delivered_at',
      group: follow,
      header: t('supplierExportDelivered'),
      width: 14,
      align: 'center',
      value: (row) =>
        row.delivered_at ? formatDate(saudiDateKey(row.delivered_at)) : '',
    },
    {
      // What operations typed on the hours page (0245 `operations_note`).
      key: 'operations_note',
      group: follow,
      header: t('supplierExportOpsNote'),
      width: 36,
      value: (row) => row.operations_note?.trim() ?? '',
    },
  ]
}

/** «بانتظار الفوترة»: 17 columns (the drawing's 18 less «سعر الشهر»). */
export function supplierWaitingExportColumns(
  t: Translate,
  lang: Language,
): ExcelColumn<SupplierDuesExportRow>[] {
  const follow = t('supplierExportGroupFollow')
  return [
    ...unitColumns<SupplierDuesExportRow>(t, lang),
    {
      // The row's badge: «بدون ساعات», «بدون امر شراء», the old states.
      key: 'status',
      group: follow,
      header: t('supplierExportStatus'),
      width: 22,
      value: (row) => t(SUPPLIER_STATUS_LABEL_KEYS[duesBadgeStatus(row)]),
    },
    ...followColumns<SupplierDuesExportRow>(t),
  ]
}

/** «المفوتر», one row per unit: 25 columns (the drawing's 26 less «سعر
 *  الشهر»). The invoice's figures and its payment repeat on each of its
 *  units. */
export function supplierInvoicedExportColumns(
  t: Translate,
  lang: Language,
): ExcelColumn<SupplierDuesExportRow>[] {
  const invoice = t('supplierExportGroupInvoice')
  const payment = t('supplierExportGroupPay')
  return [
    ...unitColumns<SupplierDuesExportRow>(t, lang),
    ...followColumns<SupplierDuesExportRow>(t),
    {
      key: 'invoice_number',
      mandatory: true,
      group: invoice,
      header: t('supplierExportInvNumber'),
      width: 20,
      value: (row) => row.supplier_invoice_number ?? '',
    },
    {
      key: 'invoice_date',
      group: invoice,
      header: t('supplierExportInvDate'),
      width: 14,
      align: 'center',
      value: (row) =>
        row.supplier_invoice_date ? formatDate(row.supplier_invoice_date) : '',
    },
    {
      key: 'invoice_subtotal',
      group: invoice,
      header: t('supplierExportInvSubtotal'),
      width: 16,
      value: (row) => amount(row.supplier_invoice_subtotal),
    },
    {
      key: 'invoice_vat',
      group: invoice,
      header: t('supplierExportInvVat'),
      width: 14,
      value: (row) => amount(row.supplier_invoice_vat_amount),
    },
    {
      key: 'invoice_total',
      group: invoice,
      header: t('supplierExportInvTotal'),
      width: 16,
      value: (row) => amount(row.supplier_invoice_total),
    },
    {
      // What the supplier wrote (the total with VAT, 0243); empty when not typed.
      key: 'invoice_supplier_amount',
      group: invoice,
      header: t('supplierExportInvSupplierAmount'),
      width: 18,
      value: (row) => amount(row.supplier_invoice_supplier_amount),
    },
    // «السداد» (0246): the invoice's state, the payment date, the hold note.
    {
      key: 'payment_status',
      group: payment,
      header: t('supplierExportPayStatus'),
      width: 18,
      value: (row) =>
        row.supplier_invoice_payment_status
          ? t(
              SUPPLIER_PAYMENT_LABEL_KEYS[
                paymentStatusOf(row.supplier_invoice_payment_status)
              ],
            )
          : '',
    },
    {
      key: 'paid_on',
      group: payment,
      header: t('supplierExportPaidOn'),
      width: 14,
      align: 'center',
      value: (row) =>
        row.supplier_invoice_paid_on
          ? formatDate(row.supplier_invoice_paid_on)
          : '',
    },
    {
      key: 'hold_note',
      group: payment,
      header: t('supplierExportHoldNote'),
      width: 36,
      value: (row) => row.supplier_invoice_hold_note?.trim() ?? '',
    },
  ]
}
