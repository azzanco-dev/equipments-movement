import { AlertCircle, Check, Copy } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { useI18n } from '@/i18n/I18nContext'
import { copyText } from '@/lib/clipboard'
import { IconButton } from './Button'
import { cn } from './cn'
import { useOptionalToast } from './Toast'

export interface CopyButtonProps {
  /** The text that goes to the clipboard (a PO number, a company number). */
  value: string
  /** What is copied, in words, for the button's name: «رقم PO المورد». */
  what: string
  className?: string
}

/** How long the check (or the failure mark) stays before the copy icon
 *  comes back: the 1.5 s of the details dialogs' copy buttons. */
const FEEDBACK_MS = 1500

/**
 * A small copy button beside a value (owner 2026-12-12, «زر النسخ … لpo
 * المورد و po العميل», «زر نسخ للترقيم, لرقم الPO»). The look and the
 * behaviour of the copy buttons of the details dialogs (`PartyDetailsDialog`,
 * `BankAccountFields`): a ghost 28 px icon button, the copy icon turning
 * into a green check for a moment. A failed copy says so: a toast where the
 * screen has a `ToastProvider`, and always the button's own name and a red
 * mark. The click never reaches a clickable card or row around it.
 */
export function CopyButton({ value, what, className }: CopyButtonProps) {
  const { t } = useI18n()
  const toast = useOptionalToast()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), FEEDBACK_MS)
    return () => window.clearTimeout(timer)
  }, [state])

  const onClick = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const ok = await copyText(value)
    setState(ok ? 'copied' : 'failed')
    if (!ok)
      toast?.({ title: t('copyFailed').replace('{what}', what), tone: 'danger' })
  }

  const label =
    state === 'copied'
      ? t('copyDone').replace('{what}', what)
      : state === 'failed'
        ? t('copyFailed').replace('{what}', what)
        : t('copyAction').replace('{what}', what)

  return (
    <>
      <IconButton
        size="sm"
        label={label}
        className={cn('shrink-0 text-muted', className)}
        icon={
          state === 'copied' ? (
            <Check size={14} aria-hidden="true" className="text-success" />
          ) : state === 'failed' ? (
            <AlertCircle size={14} aria-hidden="true" className="text-danger" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )
        }
        onClick={onClick}
      />
      {/* Read out by a screen reader: the button's name alone changes
          silently while it keeps the focus. */}
      <span className="sr-only" role="status" aria-live="polite">
        {state === 'idle' ? '' : label}
      </span>
    </>
  )
}
