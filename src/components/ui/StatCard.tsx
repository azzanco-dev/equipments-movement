import type { CSSProperties, ReactNode } from 'react'
import { useI18n } from '@/i18n/I18nContext'
import { cn } from './cn'
import type { BadgeTone } from './Badge'

export type StatCardTone = BadgeTone

/**
 * The accent colour of a card in the accented look. The functional tones use
 * their own token pair (`--success` / `--success-soft`, ...), `primary` is the
 * monochrome foreground, and `chart-N` borrows the light chart pair
 * (`--chart-stroke-N` / `--chart-N`) for a hue that carries no status meaning.
 */
export type StatCardAccent =
  | StatCardTone
  | 'primary'
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'chart-4'
  | 'chart-5'
  | 'chart-6'

export interface StatCardProps {
  /** Short label above the number. */
  label: ReactNode
  /** The number itself; callers format it. */
  value: ReactNode
  /** Optional supporting line under the value. */
  hint?: ReactNode
  /** Decorative icon: on the end side, or before the label when `accent` is set. */
  icon?: ReactNode
  /** Colors the value only; `neutral` keeps it on the text token. */
  tone?: StatCardTone
  /**
   * Opts into the accented look (admin home, owner request 2026-09-30): the
   * icon sits in a small soft tinted circle before the label and the number is
   * bold. The card border stays the normal token border. Without it the card
   * is exactly the plain card every other screen already uses.
   */
  accent?: StatCardAccent
  /**
   * Opts into the tinted look (the documents page, owner 2026-12-23, his
   * picture «لوحة المعدات»): the whole card in the tone's soft fill with no
   * border («شيل الحدود حق الكروت»), the label bold in the tone and the icon
   * at the end. Not combined with `accent`.
   */
  tinted?: StatCardTone
  /** With `onClick`: the card is a filter that is on (`aria-pressed`); a
   *  tinted card is marked by a stronger fill. Leave it out for a card that only opens something. */
  pressed?: boolean
  /** Makes the whole card a button, for example to open a filtered list. */
  onClick?: () => void
  /** With `onClick`: the id of the region the button reveals
   *  (`aria-controls`). */
  ariaControls?: string
  /** Replaces the value with a skeleton and announces a busy state. */
  loading?: boolean
  /** `sm`: a tighter card with a smaller number (the installments contract
   *  page, owner 2026-11-23). Every other screen keeps `md`. */
  size?: 'md' | 'sm'
  className?: string
}

function valueStyle(tone: StatCardTone): CSSProperties | undefined {
  if (tone === 'neutral') return undefined
  return { color: `var(--${tone})` }
}

/** The strong (icon) and soft (circle fill) token of an accent. */
function accentColors(accent: StatCardAccent): {
  strong: string
  soft: string
} {
  if (accent === 'neutral')
    return { strong: 'var(--muted)', soft: 'var(--surface-hover)' }
  if (accent === 'primary')
    return { strong: 'var(--primary)', soft: 'var(--surface-hover)' }
  if (accent.startsWith('chart-')) {
    const index = accent.slice('chart-'.length)
    return {
      strong: `var(--chart-stroke-${index})`,
      soft: `var(--chart-${index})`,
    }
  }
  return { strong: `var(--${accent})`, soft: `var(--${accent}-soft)` }
}

/** Muted, a little darker: muted alone is too faint on a soft fill. */
const TINT_MUTED = 'color-mix(in srgb, var(--muted) 80%, var(--fg))'

/** The colours of a tinted card for its classes. It has no border, so the
 *  pressed one is told apart by a stronger fill, under a deeper ink that
 *  stays readable on it. */
function tintStyle(tone: StatCardTone, pressed = false): CSSProperties {
  const { strong: accent, soft } = accentColors(tone)
  const strong = tone === 'neutral' ? TINT_MUTED : accent
  const fill = (percent: number) =>
    `color-mix(in srgb, ${strong} ${percent}%, ${soft})`
  return {
    '--card-tone': pressed
      ? `color-mix(in srgb, ${strong} 75%, var(--fg))`
      : strong,
    '--card-fill': pressed ? fill(14) : soft,
    '--card-fill-hover': fill(pressed ? 18 : 6),
    '--card-hint': TINT_MUTED,
  } as CSSProperties
}

/**
 * One number on a dashboard. It never fetches: the caller owns the value and
 * the loading state, so the same card works for live data and for review.
 */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  accent,
  tinted,
  pressed,
  onClick,
  ariaControls,
  loading = false,
  size = 'md',
  className,
}: StatCardProps) {
  const small = size === 'sm'
  const { t } = useI18n()
  const colors = accent ? accentColors(accent) : null
  const classes = cn(
    'flex w-full items-start justify-between gap-2 rounded-xl text-start transition-colors',
    tinted ? 'bg-[var(--card-fill)]' : 'border bg-bg',
    small ? 'p-2.5' : 'p-3',
    onClick &&
      (tinted ? 'hover:bg-[var(--card-fill-hover)]' : 'hover:bg-surface-hover'),
    onClick &&
      'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    className,
  )
  const body = (
    <>
      <span className="min-w-0 flex-1">
        {colors ? (
          <span className="flex items-center gap-2">
            {icon && (
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                style={{ color: colors.strong, backgroundColor: colors.soft }}
              >
                {icon}
              </span>
            )}
            <span className="truncate-safe block min-w-0 flex-1 text-xs text-muted">
              {label}
            </span>
          </span>
        ) : (
          <span
            className={cn(
              'truncate-safe block',
              tinted
                ? 'text-sm font-bold text-[var(--card-tone)]'
                : cn('text-muted', small ? 'text-[11px]' : 'text-xs'),
            )}
          >
            {label}
          </span>
        )}
        {loading ? (
          <>
            <span className="mt-1.5 block h-6 w-12 animate-pulse rounded bg-surface-hover" />
            <span className="sr-only">{t('loading')}</span>
          </>
        ) : (
          <span
            className={cn(
              'block leading-tight tabular-nums',
              small ? 'text-lg' : 'text-2xl',
              colors || tinted ? 'mt-1 font-bold' : 'mt-0.5 font-semibold',
            )}
            style={valueStyle(tone)}
          >
            {value}
          </span>
        )}
        {/* A tinted card keeps its line while it loads: it says what the
            number will be, and the card does not grow. */}
        {hint && (!loading || tinted) && (
          <span
            className={cn(
              'mt-0.5 block',
              tinted
                ? 'break-words text-[var(--card-hint)]'
                : 'truncate-safe text-muted',
              small ? 'text-[11px]' : 'text-xs',
            )}
          >
            {hint}
          </span>
        )}
      </span>
      {icon && !colors && (
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0',
            tinted ? 'text-[var(--card-tone)]' : 'text-muted',
          )}
        >
          {icon}
        </span>
      )}
    </>
  )
  if (onClick)
    return (
      <button
        type="button"
        onClick={onClick}
        aria-controls={ariaControls}
        aria-pressed={pressed}
        aria-busy={loading || undefined}
        className={classes}
        style={tinted && tintStyle(tinted, pressed)}
      >
        {body}
      </button>
    )
  return (
    <div
      aria-busy={loading || undefined}
      className={classes}
      style={tinted && tintStyle(tinted, pressed)}
    >
      {body}
    </div>
  )
}
