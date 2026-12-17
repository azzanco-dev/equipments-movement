import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { translations, type TranslationKey } from '@/i18n/translations'
import { formatSupplierPoPrice, supplierPoSupplierNames } from '@/lib/purchasing'
import { renderSheetPdf, shareSheetPdf } from '@/lib/sheetPdf'
import { ltr, sheetShareText, type SheetShareOutcome } from '@/lib/sheetShare'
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
import { useSheetReady } from './useSheetFile'

interface Prepared {
  invoiceNumber: string
  number: string | null
  names: { ar: string; en: string | null }
  supplier: VoucherSupplier | null
  lines: VoucherLine[]
  totals: VoucherTotals
  picture: VoucherPicture | null
  /** Printed, or laid out for «مشاركة عبر الواتس». */
  mode: 'print' | 'file'
}

/** Why a sheet was not printed or shared: the invoice is no longer paid
 *  (`stale`), it has no voucher number while the number shows, its file
 *  could not be read or rendered, the PDF could not be made (`pdf`), or
 *  anything else. */
export type VoucherFailure = 'stale' | 'no_number' | 'file' | 'pdf' | 'other'

export type VoucherOutcome = { ok: true } | { ok: false; reason: VoucherFailure }

export type VoucherShareOutcome =
  | { ok: true; share: SheetShareOutcome }
  | { ok: false; reason: VoucherFailure }

/** The message of a failure printed or shared on its own. */
export const VOUCHER_FAILURE_KEYS: Readonly<Record<VoucherFailure, TranslationKey>> = {
  stale: 'supplierVoucherNotPaid',
  no_number: 'supplierVoucherNoNumber',
  file: 'supplierVoucherFileFailed',
  pdf: 'sheetShareFailed',
  other: 'supplierVoucherFailed',
}

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

/**
 * The preparation of «مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج
 * الثاني»), shared by the print button of a paid invoice, by «مستخلص
 * السداد», which pays first and prints after (owner 2026-12-16, «مستخلص
 * السداد بيصير قبل السداد ومن صف الفاتورة»), and by «مشاركة عبر الواتس»
 * (owner 2026-12-17, «طيب زر مشاركة المستخلص عبر الواتس»). `print` reads the
 * payment state and the file on their own, the frozen lines and the
 * supplier, makes the picture (a PDF's first page through PDF.js, loaded
 * only now), then mounts the sheet (`sheet`), which prints. `share` prepares
 * the same sheet, lays it out off screen, draws it to a PDF file
 * (`renderSheetPdf`) and hands the file to the phone's share sheet, or
 * downloads it (`shareSheetPdf`); it resolves once that is done. Neither
 * shows a message: the caller says what failed. The voucher number (0250)
 * is read only while SHOW_VOUCHER_NUMBER is on (hidden for now); a file that
 * cannot be read or rendered fails the sheet, never a sheet with a broken
 * picture; an invoice with no file has the totals box alone.
 */
export function useSupplierVoucher(): {
  /** A sheet is being prepared, printed or shared. */
  busy: boolean
  /** The id of the invoice being prepared, printed or shared. */
  busyId: string | null
  /** What the running work is. */
  busyMode: 'print' | 'share' | null
  print: (invoice: SupplierInvoiceRow) => Promise<VoucherOutcome>
  share: (invoice: SupplierInvoiceRow) => Promise<VoucherShareOutcome>
  sheet: ReactNode
} {
  const [busy, setBusy] = useState<{ id: string; mode: 'print' | 'share' } | null>(null)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const mounted = useRef(true)
  const running = useRef(false)
  const ready = useSheetReady()

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The picture's memory is freed once the sheet is gone.
  useEffect(() => () => prepared?.picture?.release(), [prepared])

  /** Reads everything the sheet shows; the picture is owned by the caller
   *  until it hands it to the sheet. */
  const prepare = async (
    invoice: SupplierInvoiceRow,
    mode: Prepared['mode'],
  ): Promise<Prepared | VoucherFailure> => {
    let picture: VoucherPicture | null = null
    try {
      const head = await fetchVoucherHead(invoice.id)
      if (SHOW_VOUCHER_NUMBER && head.kind === 'no_number') return 'no_number'
      if (head.kind !== 'ok') return 'stale'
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
        return 'other'
      }
      return {
        invoiceNumber: invoice.invoice_number,
        number: head.number,
        names,
        supplier,
        lines,
        totals: head.totals,
        picture,
        mode,
      }
    } catch (error) {
      picture?.release()
      return error instanceof VoucherFileError ? 'file' : 'other'
    }
  }

  const finish = () => {
    running.current = false
    if (mounted.current) setBusy(null)
  }

  const print = useCallback(async (invoice: SupplierInvoiceRow): Promise<VoucherOutcome> => {
    if (running.current) return { ok: false, reason: 'other' }
    running.current = true
    setBusy({ id: invoice.id, mode: 'print' })
    const next = await prepare(invoice, 'print')
    if (typeof next === 'string') {
      finish()
      return { ok: false, reason: next }
    }
    // While the sheet is up the work is not over: it ends with its print.
    setPrepared(next)
    return { ok: true }
  }, [])

  const share = useCallback(
    async (invoice: SupplierInvoiceRow): Promise<VoucherShareOutcome> => {
      if (running.current) return { ok: false, reason: 'other' }
      running.current = true
      setBusy({ id: invoice.id, mode: 'share' })
      try {
        const next = await prepare(invoice, 'file')
        if (typeof next === 'string') return { ok: false, reason: next }
        let pdf: Blob
        let title: string
        try {
          const waiting = ready.wait()
          setPrepared(next)
          const { root, info } = await waiting
          pdf = await renderSheetPdf(root, info.issuedAt)
          title = info.title
        } catch {
          return { ok: false, reason: 'pdf' }
        } finally {
          if (mounted.current) setPrepared(null)
        }
        const text = sheetShareText(translations.ar.supplierShareVoucherText, {
          supplier: next.names.ar,
          reference: ltr(next.number ?? next.invoiceNumber),
          amount: formatSupplierPoPrice(next.totals.total),
        })
        return { ok: true, share: await shareSheetPdf(pdf, title, text) }
      } finally {
        finish()
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready.wait],
  )

  const sheet = prepared ? (
    <SupplierPaymentVoucherPrintSheet
      number={prepared.number}
      invoiceNumber={prepared.invoiceNumber}
      names={prepared.names}
      supplier={prepared.supplier}
      lines={prepared.lines}
      totals={prepared.totals}
      picture={prepared.picture}
      onReady={prepared.mode === 'file' ? ready.onReady : undefined}
      onDone={() => {
        // Only the print ends here; a file's sheet is unmounted by `share`.
        if (prepared.mode !== 'print') return
        setPrepared(null)
        finish()
      }}
    />
  ) : null

  return {
    busy: busy !== null,
    busyId: busy?.id ?? null,
    busyMode: busy?.mode ?? null,
    print,
    share,
    sheet,
  }
}
