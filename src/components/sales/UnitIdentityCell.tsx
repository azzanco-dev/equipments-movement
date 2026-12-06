import { splitPlateForDisplay } from '@/lib/plate'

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
 * under them. Shared by «حسب المعدات», the batch screen and «الشهور».
 */
export function UnitIdentityCell({
  code,
  type,
  plate,
  chassis,
}: {
  code: string | null
  type: string | null
  plate: string | null
  chassis: string | null
}) {
  return (
    <span className="flex flex-col text-start">
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <span dir="ltr" className="font-semibold">
          {code ?? '—'}
        </span>
        <PlateOrChassis plate={plate} chassis={chassis} />
      </span>
      {type && (
        <span className="truncate-safe max-w-[12rem] text-xs text-muted">
          {type}
        </span>
      )}
    </span>
  )
}
