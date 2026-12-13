import { useI18n } from '@/i18n/I18nContext'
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
