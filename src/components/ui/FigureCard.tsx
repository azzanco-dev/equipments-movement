import type { ReactNode } from 'react'
import { cn } from './cn'

/**
 * The tinted figure card, first built for the installments page (owner
 * 2026-11-21, the Figma frames «الاقساط / الصفحة الموحدة», design 1) and
 * shared since 2026-12-15 for the supplier page's strip (owner: «هل نقدر
 * نسوي الكروت حق الموردين نفس تبع الاقساط؟ الوان هادية»): a soft box in
 * the tone, the icon in a white tile, the title (and its count) in the
 * tone, the amount large and bold, a muted line under it. Colours come from
 * the tokens only.
 */

export type FigureTone = 'danger' | 'warning' | 'info' | 'success' | 'neutral'

const TONE_CLASS: Record<FigureTone, { box: string; ink: string }> = {
  danger: { box: 'bg-danger-soft', ink: 'text-danger' },
  warning: { box: 'bg-warning-soft', ink: 'text-warning' },
  info: { box: 'bg-info-soft', ink: 'text-info' },
  success: { box: 'bg-success-soft', ink: 'text-success' },
  neutral: { box: 'border bg-surface', ink: 'text-fg' },
}

export const toneInk = (tone: FigureTone) => TONE_CLASS[tone].ink
export const toneBox = (tone: FigureTone) => TONE_CLASS[tone].box

export interface FigureCardProps {
  tone: FigureTone
  icon: ReactNode
  title: ReactNode
  sub?: ReactNode
  value: ReactNode
  foot?: ReactNode
  /** While the figure loads: a bar in the value's place and one in the
   *  foot's, so the card keeps its height. Off by default. */
  loading?: boolean
  /** Extra classes on the value line (a smaller amount in a narrow grid). */
  valueClassName?: string
  /** How many lines the foot takes once loaded (the loading bar keeps that
   *  height). Default 1. */
  footLines?: number
}

/** A tinted figure card (design 1): the icon in a white tile, the title and
 *  its count in the tone, the amount large, a muted line under it. */
export function FigureCard({
  tone,
  icon,
  title,
  sub,
  value,
  foot,
  loading = false,
  valueClassName,
  footLines = 1,
}: FigureCardProps) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1.5 rounded-xl p-3',
        toneBox(tone),
      )}
      aria-busy={loading || undefined}
    >
      <div className="flex items-start gap-2">
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md bg-bg [&>svg]:size-4',
            toneInk(tone),
          )}
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <p className={cn('text-xs font-semibold', toneInk(tone))}>{title}</p>
          {sub && <p className={cn('text-[11px]', toneInk(tone))}>{sub}</p>}
        </div>
      </div>
      {loading ? (
        <>
          <div className="flex h-6 items-center">
            <span
              aria-hidden="true"
              className="block h-5 w-24 animate-pulse rounded bg-bg opacity-70"
            />
          </div>
          <p
            className="flex items-start pt-[3px]"
            style={{ height: `${16.5 * footLines}px` }}
          >
            <span
              aria-hidden="true"
              className="block h-2.5 w-28 animate-pulse rounded bg-bg opacity-70"
            />
          </p>
        </>
      ) : (
        <>
          <div
            className={cn(
              'whitespace-nowrap text-base font-bold tabular-nums',
              valueClassName,
            )}
          >
            {value}
          </div>
          {foot && <p className="text-[11px] text-muted">{foot}</p>}
        </>
      )}
    </div>
  )
}
