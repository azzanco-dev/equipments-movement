import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { translations, type TranslationKey } from '@/i18n/translations'
import { supplierPoSupplierNames } from '@/lib/purchasing'
import type { SupplierInvoiceRow } from '@/lib/supplierInvoices'
import { SHOW_VOUCHER_NUMBER, type VoucherLine, type VoucherTotals } from '@/lib/supplierPaymentVoucher'
import {
  fetchVoucherHead,
  fetchVoucherLines,
  fetchVoucherSupplier,
  loadVoucherPicture,
  VoucherFileError,
  type VoucherPicture,
  type VoucherSupplier,
} from '@/lib/supplierPaymentVoucherData'
import { SupplierPaymentVoucherPrintSheet } from './SupplierPaymentVoucherPrintSheet'

interface Prepared {
  invoiceNumber: string
  number: string | null
  names: { ar: string; en: string | null }
  supplier: VoucherSupplier | null
  lines: VoucherLine[]
  totals: VoucherTotals
  picture: VoucherPicture | null
}

/** Why a sheet was not printed: the invoice is no longer paid (`stale`), it
 *  has no voucher number while the number shows, its file could not be read
 *  or rendered, or anything else. */
export type VoucherFailure = 'stale' | 'no_number' | 'file' | 'other'

export type VoucherOutcome = { ok: true } | { ok: false; reason: VoucherFailure }

/** The message of a failure printed on its own («طباعة مستخلص السداد»). */
export const VOUCHER_FAILURE_KEYS: Readonly<Record<VoucherFailure, TranslationKey>> = {
  stale: 'supplierVoucherNotPaid',
  no_number: 'supplierVoucherNoNumber',
  file: 'supplierVoucherFileFailed',
  other: 'supplierVoucherFailed',
}

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

/**
 * The preparation of «مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج
 * الثاني»), shared by the print button of a paid invoice and by «مستخلص
 * السداد», which pays first and prints after (owner 2026-12-16, «مستخلص
 * السداد بيصير قبل السداد ومن صف الفاتورة»). `print` reads the payment state
 * and the file on their own, the frozen lines and the supplier, makes the
 * picture (a PDF's first page through PDF.js, loaded only now), then mounts
 * the sheet (`sheet`), which prints. It shows no message: the caller says
 * what failed. The voucher number (0250) is read only while
 * SHOW_VOUCHER_NUMBER is on (hidden for now); a file that cannot be read or
 * rendered fails the print, never a sheet with a broken picture; an invoice
 * with no file prints the totals box alone.
 */
export function useSupplierVoucher(): {
  /** A sheet is being prepared or printed. */
  busy: boolean
  /** The id of the invoice being prepared or printed. */
  busyId: string | null
  print: (invoice: SupplierInvoiceRow) => Promise<VoucherOutcome>
  sheet: ReactNode
} {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const mounted = useRef(true)
  const running = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The picture's memory is freed once the sheet is gone.
  useEffect(() => () => prepared?.picture?.release(), [prepared])

  const print = useCallback(async (invoice: SupplierInvoiceRow): Promise<VoucherOutcome> => {
    if (running.current) return { ok: false, reason: 'other' }
    running.current = true
    setBusyId(invoice.id)
    let picture: VoucherPicture | null = null
    let sheetUp = false
    try {
      const head = await fetchVoucherHead(invoice.id)
      if (SHOW_VOUCHER_NUMBER && head.kind === 'no_number') return { ok: false, reason: 'no_number' }
      if (head.kind !== 'ok') return { ok: false, reason: 'stale' }
      const [lines, supplier] = await Promise.all([
        fetchVoucherLines(invoice.id),
        invoice.lessor_id ? fetchVoucherSupplier(invoice.lessor_id) : Promise.resolve(null),
      ])
      if (head.filePath) picture = await loadVoucherPicture(head.filePath, head.fileType)
      const names = supplierPoSupplierNames(
        {
          is_internal: false,
          owner_class: invoice.owner_class,
          lessor: { name: supplier?.name ?? invoice.lessor_name ?? invoice.party_name },
        },
        ar,
        en,
      )
      if (!mounted.current) {
        picture?.release()
        return { ok: false, reason: 'other' }
      }
      setPrepared({
        invoiceNumber: invoice.invoice_number,
        number: head.number,
        names,
        supplier,
        lines,
        totals: head.totals,
        picture,
      })
      picture = null
      sheetUp = true
      return { ok: true }
    } catch (error) {
      picture?.release()
      return { ok: false, reason: error instanceof VoucherFileError ? 'file' : 'other' }
    } finally {
      // While the sheet is up the work is not over: it ends with its print.
      if (!sheetUp) {
        running.current = false
        if (mounted.current) setBusyId(null)
      }
    }
  }, [])

  const sheet = prepared ? (
    <SupplierPaymentVoucherPrintSheet
      number={prepared.number}
      invoiceNumber={prepared.invoiceNumber}
      names={prepared.names}
      supplier={prepared.supplier}
      lines={prepared.lines}
      totals={prepared.totals}
      picture={prepared.picture}
      onDone={() => {
        setPrepared(null)
        running.current = false
        setBusyId(null)
      }}
    />
  ) : null

  return { busy: busyId !== null, busyId, print, sheet }
}
