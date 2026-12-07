import { useEffect, useState } from 'react'
import { Button, Dialog, Field, Input, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { rentalContractDisplayNumber } from '@/lib/rentalContracts'
import { clientPoFormMessage } from '@/lib/sales'
import { closeClientPo, type ClientPoRow } from '@/lib/salesData'

/** The typed number matches the PO's, whatever the case, spaces or dashes.
 *  It lived in the supplier PO's close dialog until migration 0189 removed
 *  closing from the supplier side (owner 2026-11-11). */
export function closeConfirmationMatches(
  typed: string,
  poNumber: string,
): boolean {
  const bare = (value: string) => value.replace(/[\s-]+/g, '').toUpperCase()
  return bare(typed) !== '' && bare(typed) === bare(poNumber)
}

/**
 * «اقفال PO العميل»: closing is final (no further line or price change), so
 * the dialog asks for the client's PO NUMBER to be typed and keeps the
 * danger button disabled until it matches. Saves through `close_client_po`
 * (0169), which re-checks `sales.manage`.
 */
export function CloseClientPoDialog({
  po,
  open,
  onOpenChange,
  onClosed,
}: {
  po: Pick<ClientPoRow, 'id' | 'po_number'> &
    Partial<Pick<ClientPoRow, 'contract_number'>>
  open: boolean
  onOpenChange: (open: boolean) => void
  onClosed: () => void
}) {
  const { t } = useI18n()
  const [typed, setTyped] = useState('')
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  // 0227: the number the user sees (the reference, else the internal one).
  const shownNumber = rentalContractDisplayNumber(po)
  const matches = closeConfirmationMatches(typed, shownNumber)

  useEffect(() => {
    if (!open) return
    setTyped('')
    setMessage(null)
    setSaving(false)
  }, [open])

  const close = async () => {
    if (!matches || saving) return
    setSaving(true)
    setMessage(null)
    const result = await closeClientPo(po.id)
    setSaving(false)
    if (result.error) {
      setMessage(clientPoFormMessage(result.error))
      return
    }
    onClosed()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('clientPoCloseConfirmTitle')}
      description={t('clientPoCloseConfirmDesc')}
      size="sm"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            loading={saving}
            disabled={!matches}
            onClick={close}
          >
            {t('clientPoClose')}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          void close()
        }}
      >
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        <Field
          label={t('clientPoCloseTypeNumber')}
          name="po_number"
          required
          hint={
            <span>
              {t('supplierPoCloseTypeNumberHint')}{' '}
              <bdi dir="ltr" className="font-semibold text-fg">
                {shownNumber}
              </bdi>
            </span>
          }
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              placeholder={shownNumber}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          )}
        </Field>
      </form>
    </Dialog>
  )
}
