/**
 * The Excel columns of the supplier page (owner 2026-12-14, «مهمة زيادة,
 * استخراج اكسل للفواتير» then «مبدئيا التصدير في فواتير الموردين»; the
 * approved dialogs `510:67131` «بانتظار الفوترة» and `510:68433` «المفوتر»):
 * one row per unit of the month, in the drawing's groups and order.
 *
 * Stage 1 writes only the columns whose data exists today. Left out until
 * their stages: «سعر الشهر» (the one-month price), «ملاحظة التشغيل» (the
 * operations note) and the payment group («حالة السداد», «تاريخ السداد»,
 * «سبب الايقاف»). Pure: no spreadsheet library, no client.
 */
import type { Language, TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { ExcelColumn } from '@/lib/excelSheet'
import { SUPPLIER_PO_RATE_UNIT_LABEL_KEYS } from '@/lib/purchasing'
import { monthLabel, type MonthKey } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  partyNameOf,
  rowFigures,
  rowStatus,
  shownDue,
  SUPPLIER_STATUS_LABEL_KEYS,
  type SupplierInvoiceRow,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'

type Translate = (key: TranslationKey) => string

/** A unit of «الفواتير» with the supplier invoice it is on. */
export type SupplierInvoicedExportRow = SupplierWaitingRow & {
  invoice: SupplierInvoiceRow | null
}

export const SUPPLIER_WAITING_EXPORT_FILE_NAME = 'supplier-dues-waiting'
export const SUPPLIER_INVOICED_EXPORT_FILE_NAME = 'supplier-dues-invoiced'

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
function unitColumns<T extends SupplierWaitingRow>(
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
      value: (row) => rowFigures(row).supplier,
    },
    {
      key: 'additional',
      group: due,
      header: t('supplierExportAdditional'),
      width: 10,
      value: (row) => rowFigures(row).supplierAdditional,
    },
    {
      key: 'price',
      group: due,
      header: t('supplierExportPrice'),
      width: 14,
      value: (row) => amount(row.supplier_price),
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
      // The amount the list shows: the basic alone while the additional
      // amount is missing.
      key: 'due',
      mandatory: true,
      group: due,
      header: t('supplierExportDue'),
      width: 16,
      value: (row) => shownDue(row).value,
    },
  ]
}

/** «فاتورة المبيعات» and «تاريخ التسليم» of «المتابعة». */
function followColumns<T extends SupplierWaitingRow>(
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
  ]
}

/** «بانتظار الفوترة»: 16 columns (the drawing's 18 less the two to come). */
export function supplierWaitingExportColumns(
  t: Translate,
  lang: Language,
): ExcelColumn<SupplierWaitingRow>[] {
  const follow = t('supplierExportGroupFollow')
  return [
    ...unitColumns<SupplierWaitingRow>(t, lang),
    {
      key: 'status',
      group: follow,
      header: t('supplierExportStatus'),
      width: 22,
      value: (row) => t(SUPPLIER_STATUS_LABEL_KEYS[rowStatus(row)]),
    },
    ...followColumns<SupplierWaitingRow>(t),
  ]
}

/** «الفواتير», one row per unit: 21 columns (the drawing's 26 less the
 *  five to come). The invoice's figures repeat on each of its units. */
export function supplierInvoicedExportColumns(
  t: Translate,
  lang: Language,
): ExcelColumn<SupplierInvoicedExportRow>[] {
  const invoice = t('supplierExportGroupInvoice')
  return [
    ...unitColumns<SupplierInvoicedExportRow>(t, lang),
    ...followColumns<SupplierInvoicedExportRow>(t),
    {
      key: 'invoice_number',
      mandatory: true,
      group: invoice,
      header: t('supplierExportInvNumber'),
      width: 20,
      value: (row) =>
        row.invoice?.invoice_number ?? row.supplier_invoice_number ?? '',
    },
    {
      key: 'invoice_date',
      group: invoice,
      header: t('supplierExportInvDate'),
      width: 14,
      align: 'center',
      value: (row) =>
        row.invoice?.invoice_date ? formatDate(row.invoice.invoice_date) : '',
    },
    {
      key: 'invoice_subtotal',
      group: invoice,
      header: t('supplierExportInvSubtotal'),
      width: 16,
      value: (row) => amount(row.invoice?.subtotal),
    },
    {
      key: 'invoice_vat',
      group: invoice,
      header: t('supplierExportInvVat'),
      width: 14,
      value: (row) => amount(row.invoice?.vat_amount),
    },
    {
      key: 'invoice_total',
      group: invoice,
      header: t('supplierExportInvTotal'),
      width: 16,
      value: (row) => amount(row.invoice?.total),
    },
    {
      // What the supplier wrote (the total with VAT, 0243); empty when not typed.
      key: 'invoice_supplier_amount',
      group: invoice,
      header: t('supplierExportInvSupplierAmount'),
      width: 18,
      value: (row) => amount(row.invoice?.supplier_amount),
    },
  ]
}
