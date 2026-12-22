import { AlertCircle, Check } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { useOptionalToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { copyText } from '@/lib/clipboard'
import { displayCompanyNumber } from '@/lib/companyNumber'
import { splitPlateForDisplay } from '@/lib/plate'

/**
 * «ترقيم الشركة» of the unit's entry (`contractor_equipment_code`, 0227;
 * owner 2026-12-07, «اظهار ترقيم الشركات في جميع صفحات التشغيل»): a small
 * muted chip right after the equipment code, in capitals through
 * `displayCompanyNumber`, LTR, named for screen readers
 * and in its tooltip. Nothing when there is none. It never grows past its
 * cap: a long number is cut (the full one in the tooltip), so the identity
 * column keeps its width.
 */
export function CompanyNumberChip({
  value,
  className,
}: {
  value: string | null | undefined
  className?: string
}) {
  const { t } = useI18n()
  const text = displayCompanyNumber(value)
  if (!text) return null
  const label = t('contractorEquipmentCode')
  return (
    <span
      title={`${label}: ${text}`}
      className={`inline-flex min-w-0 max-w-[6rem] shrink items-center rounded border bg-surface px-1 text-[11px] font-normal leading-4 text-muted ${className ?? ''}`}
    >
      <span className="sr-only">{label}: </span>
      <bdi dir="ltr" className="min-w-0 truncate-safe">
        {text}
      </bdi>
    </span>
  )
}

/** How long the «copied» mark stays beside the chip (the copy buttons'
 *  1.5 s). */
const COPY_FEEDBACK_MS = 1500

/**
 * «ترقيم الشركة» as a button (owner 2026-12-22, on «ساعات التشغيل»: «شيل زر
 * النسخ, خلي مجرد اضغط على مربع الR يسوي نسخ, ويطلع جنب ايقونة انه انتسخ
 * بانيميشن»): the chip's own look, a press copies the number, and a green
 * check grows in beside it for a moment (a red mark and a toast when the copy
 * fails). No copy button beside it. The press never reaches a clickable card
 * or row around it. The mark is a solid green disc that FLOATS beside the chip and takes no room in the
 * line (his report the same day: with a long chassis beside the chip, the
 * mark pushed the chassis down to the next line while it showed).
 */
export function CompanyNumberCopyChip({
  value,
  className,
}: {
  value: string | null | undefined
  className?: string
}) {
  const { t } = useI18n()
  const toast = useOptionalToast()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (state === 'idle') return
    const timer = window.setTimeout(() => setState('idle'), COPY_FEEDBACK_MS)
    return () => window.clearTimeout(timer)
  }, [state])

  const text = displayCompanyNumber(value)
  if (!text) return null
  const name = t('contractorEquipmentCode')
  const what = t('copyWhatCompanyNumber')
  const action =
    state === 'copied'
      ? t('copyDone').replace('{what}', what)
      : state === 'failed'
        ? t('copyFailed').replace('{what}', what)
        : t('copyAction').replace('{what}', what)

  const onClick = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const ok = await copyText(text)
    setState(ok ? 'copied' : 'failed')
    if (!ok)
      toast?.({ title: t('copyFailed').replace('{what}', what), tone: 'danger' })
  }

  return (
    <span
      className={`relative inline-flex shrink-0 items-center ${className ?? ''}`}
    >
      <button
        type="button"
        title={`${name}: ${text}`}
        aria-label={`${name}: ${text}. ${action}`}
        onClick={onClick}
        // The 18 px chip takes presses from a taller area around it.
        className="relative inline-flex min-w-0 max-w-[6rem] cursor-pointer items-center rounded border bg-surface px-1 text-[11px] font-normal leading-4 text-muted transition-[background-color,color,transform] duration-150 before:absolute before:-inset-x-1 before:-inset-y-2 hover:bg-surface-hover hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:scale-95 motion-reduce:transition-none"
      >
        <bdi dir="ltr" className="min-w-0 truncate-safe">
          {text}
        </bdi>
      </button>
      {/* The mark grows in beside the chip and shrinks away again. It is
          out of the flow, so nothing in the line moves, and a SOLID disc
          (owner the same day, «خل لها لون واضح»): green with the check in
          the page colour, red when the copy failed, ringed in the page
          colour so it reads over whatever stands after the chip. */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute start-full top-1/2 z-[1] ms-0.5 inline-flex h-[18px] w-[18px] -translate-y-1/2 items-center justify-center rounded-full text-bg shadow-sm ring-2 ring-bg transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${
          state === 'failed' ? 'bg-danger' : 'bg-success'
        } ${state === 'idle' ? 'scale-50 opacity-0' : 'scale-100 opacity-100'}`}
      >
        {state === 'failed' ? (
          <AlertCircle size={12} strokeWidth={2.5} className="shrink-0" />
        ) : (
          <Check size={12} strokeWidth={3.5} className="shrink-0" />
        )}
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {state === 'idle' ? '' : action}
      </span>
    </span>
  )
}

/**
 * The plate («5429 DRA»: the digits, a space, the letters) or the chassis
 * as it is; nothing without either. ONE line that never breaks, with no
 * letter-spacing (owner 2026-12-06: the plate broke into «5429» and a
 * spaced «D R A» off the code's edge). The outer span keeps the page's
 * direction, so the line sits on the same start edge as the code; the
 * `bdi` keeps the digits and the letters in their LTR order inside it.
 */
export function PlateOrChassis({
  plate,
  chassis,
  className,
}: {
  plate: string | null
  chassis: string | null
  className?: string
}) {
  const parts = plate ? splitPlateForDisplay(plate) : null
  const text = parts
    ? `${parts.digits} ${parts.letters}`.trim()
    : plate?.trim() || chassis?.trim()
  if (!text) return null
  return (
    <span
      className={`whitespace-nowrap text-start text-xs text-muted ${className ?? ''}`}
    >
      <bdi dir="ltr">{text}</bdi>
    </span>
  )
}

/**
 * The identity cell of the sales lists (the purchasing lists' look): the
 * bold code with the plate («1128 XVV») or the chassis beside it, the type
 * under them, and «ترقيم الشركة» after the code when there is one. Shared
 * by «حسب المعدات», the batch screen and «الشهور».
 */
export function UnitIdentityCell({
  code,
  type,
  plate,
  chassis,
  companyNumber,
  wrapType = false,
}: {
  code: string | null
  type: string | null
  plate: string | null
  chassis: string | null
  /** «ترقيم الشركة» (0227), shown as a chip after the code. */
  companyNumber?: string | null
  /** The type wraps onto more lines instead of being cut at 12rem (the
   *  supplier invoices' table, «بدون سكرول»). */
  wrapType?: boolean
}) {
  return (
    <span className="flex flex-col text-start">
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <span dir="ltr" className="font-semibold">
          {code ?? '—'}
        </span>
        <CompanyNumberChip value={companyNumber} />
        <PlateOrChassis plate={plate} chassis={chassis} />
      </span>
      {type && (
        <span
          className={
            wrapType
              ? 'whitespace-normal text-xs text-muted'
              : 'truncate-safe max-w-[12rem] text-xs text-muted'
          }
        >
          {type}
        </span>
      )}
    </span>
  )
}
