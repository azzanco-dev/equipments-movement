import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import { toNumber, type SupplierPaymentStatus } from '@/lib/supplierInvoices'
import { SUPPLIER_INVOICE_BUCKET } from '@/lib/supplierInvoicesData'
import { SHOW_VOUCHER_NUMBER, type VoucherLine, type VoucherTotals } from '@/lib/supplierPaymentVoucher'

/**
 * «مستخلص السداد» — the DATA side: everything is read again when the button
 * is pressed, nothing is read with the invoice page, so the page works before
 * migration 0250 (the number's column) is applied.
 */

/** The supplier box: the name, the official numbers and the bank account. */
export interface VoucherSupplier {
  name: string | null
  tax_number: string | null
  commercial_register: string | null
  bank_name: string | null
  iban: string | null
}

export type VoucherHeadResult =
  | {
      kind: 'ok'
      /** Null while SHOW_VOUCHER_NUMBER is off (not read). */
      number: string | null
      status: SupplierPaymentStatus
      filePath: string | null
      fileType: string | null
      /** The invoice's own stored totals (frozen when it was saved). */
      totals: VoucherTotals
    }
  /** No number: 0250 not applied yet (the column is missing), or a paid
   *  invoice whose number is still empty. */
  | { kind: 'no_number' }
  /** «موقوف عن السداد»: no sheet while held (owner 2026-12-17, «ابغى اقدر
   *  اطبع مستخلص السداد بدون ماسوي سداد»: unpaid and paid print). */
  | { kind: 'held' }
  | { kind: 'missing' }

const VOUCHER_HEAD_SELECT: string = 'payment_status,file_path,file_type,subtotal,vat_rate,vat_amount,total'
const VOUCHER_HEAD_WITH_NUMBER: string =
  'payment_status,voucher_number,file_path,file_type,subtotal,vat_rate,vat_amount,total'

/** The payment state, the file and the invoice's stored totals, read on
 *  their own; the number too only while it is shown (`SHOW_VOUCHER_NUMBER`). */
export async function fetchVoucherHead(
  invoiceId: string,
  withNumber: boolean = SHOW_VOUCHER_NUMBER,
): Promise<VoucherHeadResult> {
  const { data, error } = await supabase
    .from('supplier_invoice_list')
    .select(withNumber ? VOUCHER_HEAD_WITH_NUMBER : VOUCHER_HEAD_SELECT)
    .eq('id', invoiceId)
    .maybeSingle()
  if (error) {
    // 42703: the column does not exist (a database without 0250).
    if (withNumber && (error as { code?: string }).code === '42703') return { kind: 'no_number' }
    throw error
  }
  if (!data) return { kind: 'missing' }
  const row = data as unknown as {
    payment_status: SupplierPaymentStatus
    voucher_number?: string | null
    file_path: string | null
    file_type: string | null
    subtotal: number | string | null
    vat_rate: number | string | null
    vat_amount: number | string | null
    total: number | string | null
  }
  if (row.payment_status === 'held') return { kind: 'held' }
  if (withNumber && !row.voucher_number) return { kind: 'no_number' }
  return {
    kind: 'ok',
    number: withNumber ? (row.voucher_number ?? null) : null,
    status: row.payment_status,
    filePath: row.file_path,
    fileType: row.file_type,
    totals: {
      subtotal: toNumber(row.subtotal) ?? 0,
      vatRate: toNumber(row.vat_rate),
      vat: toNumber(row.vat_amount) ?? 0,
      total: toNumber(row.total) ?? 0,
    },
  }
}

const VOUCHER_LINE_SELECT = [
  'id',
  'card_month_id',
  'equipment_card_id',
  'month',
  'equipment_code',
  'company_id',
  'project_id',
  'supplier_po_id',
  'supplier_po_number',
  'rate_unit',
  'price',
  'standard_hours',
  'hours',
  'days',
  'additional_hours',
  'additional_days',
  'additional_amount',
  'amount_basic',
  'amount_additional',
  'amount',
  'po_price',
  'month_price',
  'month_price_reason',
  'amount_basic_at_po_price',
  // 0261 «ايجار الشهر للاضافي», frozen.
  'po_additional_amount',
  'month_additional_price',
  'amount_additional_at_po_price',
  'equipment:equipment_id(type,plate_number,chassis_number)',
  'project:project_id(name_ar,name_en)',
  'company:company_id(name_ar)',
].join(',')

/** The invoice's frozen lines in the page's order (unit, month). */
export async function fetchVoucherLines(invoiceId: string): Promise<VoucherLine[]> {
  return unwrapRows<VoucherLine>(
    (await supabase
      .from('supplier_invoice_lines')
      .select(VOUCHER_LINE_SELECT)
      .eq('invoice_id', invoiceId)
      .order('equipment_code', { ascending: true, nullsFirst: false })
      .order('month', { ascending: true })
      .order('id', { ascending: true })) as unknown as {
      data: VoucherLine[] | null
      error: unknown
    },
  )
}

/** The lessor's box; null when it cannot be read (the name then comes from
 *  the invoice, no bank box). */
export async function fetchVoucherSupplier(lessorId: string): Promise<VoucherSupplier | null> {
  const { data, error } = await supabase
    .from('lessors')
    .select('name,tax_number,commercial_register,bank_name,iban')
    .eq('id', lessorId)
    .maybeSingle()
  if (error) throw error
  return (data as VoucherSupplier | null) ?? null
}

/** The picture of the supplier's invoice, ready to print. */
export interface VoucherPicture {
  src: string
  width: number
  height: number
  /** Frees the picture's memory once the sheet is gone. */
  release: () => void
}

export class VoucherFileError extends Error {}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** A picture that decodes, with its size; fails on a broken image. */
async function decoded(blob: Blob): Promise<VoucherPicture> {
  const src = URL.createObjectURL(blob)
  const image = new Image()
  image.src = src
  try {
    await image.decode()
  } catch {
    URL.revokeObjectURL(src)
    throw new VoucherFileError('voucher_image')
  }
  if (!image.naturalWidth || !image.naturalHeight) {
    URL.revokeObjectURL(src)
    throw new VoucherFileError('voucher_image')
  }
  return {
    src,
    width: image.naturalWidth,
    height: image.naturalHeight,
    release: () => URL.revokeObjectURL(src),
  }
}

/**
 * Reads the private file through a five-minute link and makes its picture:
 * an image as it is, a PDF's first page rendered by PDF.js (loaded only
 * now). Any file that cannot be read or rendered is a VoucherFileError, so
 * no sheet prints with a broken picture.
 */
export async function loadVoucherPicture(
  path: string,
  type: string | null,
): Promise<VoucherPicture> {
  const { data, error } = await supabase.storage
    .from(SUPPLIER_INVOICE_BUCKET)
    .createSignedUrl(path, 300)
  if (error || !data?.signedUrl) throw new VoucherFileError('voucher_url')
  let blob: Blob
  try {
    const response = await fetch(data.signedUrl)
    if (!response.ok) throw new Error(String(response.status))
    blob = await response.blob()
  } catch {
    throw new VoucherFileError('voucher_fetch')
  }
  return voucherPictureOf(blob, type)
}

/** The picture of a file already read (the sheet's preparation, and the
 *  fixture of the visual check). */
export async function voucherPictureOf(blob: Blob, type: string | null): Promise<VoucherPicture> {
  const kind = type || blob.type
  if (IMAGE_TYPES.includes(kind)) return decoded(blob)
  if (kind === 'application/pdf') {
    try {
      const { renderPdfFirstPage } = await import('@/lib/pdfFirstPage')
      const page = await renderPdfFirstPage(await blob.arrayBuffer())
      return await decoded(page.blob)
    } catch (cause) {
      if (cause instanceof VoucherFileError) throw cause
      throw new VoucherFileError('voucher_pdf')
    }
  }
  throw new VoucherFileError('voucher_type')
}
