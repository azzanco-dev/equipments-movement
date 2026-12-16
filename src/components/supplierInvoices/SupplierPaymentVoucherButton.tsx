import { useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { translations, type TranslationKey } from '@/i18n/translations'
import { supplierPoSupplierNames } from '@/lib/purchasing'
import type { SupplierInvoiceRow } from '@/lib/supplierInvoices'
import { SHOW_VOUCHER_NUMBER, type VoucherLine } from '@/lib/supplierPaymentVoucher'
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
  number: string | null
  names: { ar: string; en: string | null }
  supplier: VoucherSupplier | null
  lines: VoucherLine[]
  picture: VoucherPicture | null
}

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

/**
 * «طباعة مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني»; the
 * button of the paid invoice page `527:74805`): on press it reads the
 * payment state and the file on their own, the frozen lines and the
 * supplier, makes the picture (a PDF's first page through PDF.js, loaded
 * only now), then mounts the sheet, which prints. The voucher number (0250)
 * is read only while SHOW_VOUCHER_NUMBER is on (hidden for now, owner
 * 2026-12-16); then a paid invoice still without one is a toast and nothing
 * prints. A file that cannot be read or rendered is a toast too, never a
 * sheet with a broken picture. An invoice with no file prints without the
 * picture box (the owner's decision with the approval).
 */
export function SupplierPaymentVoucherButton({
  invoice,
  onStale,
}: {
  invoice: SupplierInvoiceRow
  /** The invoice is no longer paid: the page reads it again. */
  onStale: () => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // The picture's memory is freed once the sheet is gone.
  useEffect(() => () => prepared?.picture?.release(), [prepared])

  const fail = (key: TranslationKey) => toast({ title: t(key), tone: 'danger' })

  const start = async () => {
    if (busy || prepared) return
    setBusy(true)
    let picture: VoucherPicture | null = null
    try {
      const head = await fetchVoucherHead(invoice.id)
      if (SHOW_VOUCHER_NUMBER && head.kind === 'no_number') return fail('supplierVoucherNoNumber')
      if (head.kind !== 'ok') {
        fail('supplierVoucherNotPaid')
        onStale()
        return
      }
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
        return
      }
      setPrepared({ number: head.number, names, supplier, lines, picture })
      picture = null
    } catch (error) {
      picture?.release()
      fail(error instanceof VoucherFileError ? 'supplierVoucherFileFailed' : 'supplierVoucherFailed')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={busy || Boolean(prepared)}
        icon={<Printer size={14} aria-hidden="true" />}
        onClick={() => void start()}
      >
        {t('supplierVoucherPrint')}
      </Button>
      {prepared && (
        <SupplierPaymentVoucherPrintSheet
          number={prepared.number}
          invoiceNumber={invoice.invoice_number}
          names={prepared.names}
          supplier={prepared.supplier}
          lines={prepared.lines}
          picture={prepared.picture}
          onDone={() => setPrepared(null)}
        />
      )}
    </>
  )
}
