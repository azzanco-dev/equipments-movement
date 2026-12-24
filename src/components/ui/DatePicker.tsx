import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  X,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import {
  translations,
  type Language,
  type TranslationKey,
} from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  addDaysToDateKey,
  addMonths,
  addMonthsToDateKey,
  buildMonthGrid,
  compareDateKeys,
  endOfWeek,
  isValidDateKey,
  parseDateKey,
  startOfWeek,
} from '@/lib/calendar'
import { parseTypedDate, type TypedDateResult } from '@/lib/typedDate'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from './FloatingPopover'
import { cn } from './cn'

// Gregorian calendar with Latin digits regardless of the interface language,
// matching the rest of the app's date handling (never a Hijri calendar).
const LOCALE: Record<Language, string> = {
  ar: 'ar-SA-u-ca-gregory-nu-latn',
  en: 'en-US-u-ca-gregory-nu-latn',
}

function monthYearLabel(year: number, month: number, lang: Language): string {
  return new Intl.DateTimeFormat(LOCALE[lang], {
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, 1)))
}

// 1970-01-04 was a Sunday; UTC keeps this free of local DST quirks.
function weekdayShortLabels(lang: Language): string[] {
  const formatter = new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'short' })
  return Array.from({ length: 7 }, (_, i) =>
    formatter.format(new Date(Date.UTC(1970, 0, 4 + i))),
  )
}

function dayLongLabel(dateKey: string, lang: Language): string {
  const parts = parseDateKey(dateKey)
  if (!parts) return dateKey
  return new Intl.DateTimeFormat(LOCALE[lang], {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(parts.year, parts.month - 1, parts.day)))
}

// Resolves this control's own labels (clear, today, month/year nav) from the
// same `lang` used for month/day names, instead of the ambient i18n context.
// Both default to the ambient language, but an explicit `lang` override (for
// side-by-side locale previews) then affects labels and dates together.
function translateFor(lang: Language) {
  return (key: TranslationKey) =>
    translations[lang][key] ?? translations.ar[key] ?? key
}

function inRange(dateKey: string, min?: string, max?: string): boolean {
  if (min && compareDateKeys(dateKey, min) < 0) return false
  if (max && compareDateKeys(dateKey, max) > 0) return false
  return true
}

export interface DatePickerProps {
  /** Selected date key (YYYY-MM-DD), or '' for no selection. */
  value: string
  onChange: (value: string) => void
  /** Inclusive bounds as date keys. */
  min?: string
  max?: string
  placeholder?: string
  disabled?: boolean
  /** Marks the field invalid; Field sets this automatically. */
  invalid?: boolean
  id?: string
  name?: string
  className?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-required'?: boolean
  /**
   * Overrides the ambient interface language for month/day names and this
   * control's own labels. Defaults to the current i18n language; mainly
   * useful for side-by-side locale previews.
   */
  lang?: Language
  /**
   * Opt-in typed mode (owner 2026-12-24, «اكتب التاريخ بصيغة يوم/شهر/سنة»):
   * the field is a text box; a press or focus opens the same calendar under
   * it, and the user may type day/month/year in any of the forms of
   * `parseTypedDate` or pick a day. See `TypedDateField`.
   */
  allowTyping?: boolean
}

/**
 * Single-date picker: token-styled trigger + calendar grid in a Popover, or,
 * with `allowTyping`, a text box over the same calendar.
 */
export function DatePicker({ allowTyping, ...props }: DatePickerProps) {
  return allowTyping ? <TypedDateField {...props} /> : <ButtonDatePicker {...props} />
}

function ButtonDatePicker({
  value,
  onChange,
  min,
  max,
  placeholder,
  disabled,
  invalid,
  id,
  name,
  className,
  lang: langOverride,
  ...aria
}: Omit<DatePickerProps, 'allowTyping'>) {
  const { lang: ambientLang } = useI18n()
  const lang = langOverride ?? ambientLang
  const t = translateFor(lang)
  const [open, setOpen] = useState(false)
  // Remounts CalendarPanel (via key) on every open, so its initial view and
  // focus target are always computed fresh from the current value/today
  // during the mount render itself — no effect-ordering race with Radix's
  // own open-focus handling.
  const openKeyRef = useRef(0)

  const handleOpenChange = (next: boolean) => {
    if (next) openKeyRef.current += 1
    setOpen(next)
  }

  const displayValue = isValidDateKey(value) ? formatDate(value) : ''

  return (
    <div className={cn('relative min-w-0', className)}>
      {name && <input type="hidden" name={name} value={value} readOnly />}
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            aria-invalid={invalid || undefined}
            className={cn(
              'input select-trigger flex h-10 w-full items-center gap-2 text-start md:h-9',
              value && !disabled && 'pe-8',
            )}
            {...aria}
          >
            <Calendar size={15} className="shrink-0 text-muted" />
            <span
              className={cn(
                'min-w-0 flex-1 truncate-safe',
                !value && 'text-placeholder text-[13px]',
              )}
            >
              {displayValue || placeholder || t('selectDatePlaceholder')}
            </span>
          </button>
        </PopoverTrigger>
        {value && !disabled && (
          <button
            type="button"
            aria-label={t('clear')}
            title={t('clear')}
            onClick={(event) => {
              event.stopPropagation()
              onChange('')
            }}
            className="absolute end-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
          >
            <X size={14} />
          </button>
        )}
        <PopoverContent
          className="w-[280px]"
          align="start"
          // CalendarPanel's own mount-time ref callback already focuses the
          // right day cell (see pendingFocusRef); suppress Radix's default
          // open-focus so it does not steal focus back afterward.
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          {open && (
            <CalendarPanel
              key={openKeyRef.current}
              value={value}
              min={min}
              max={max}
              lang={lang}
              t={t}
              onSelect={(dateKey) => {
                onChange(dateKey)
                setOpen(false)
              }}
              onClear={() => {
                onChange('')
                setOpen(false)
              }}
            />
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

type TypedDateRefusal = Exclude<TypedDateResult, { ok: true }>['reason']

/**
 * The typed mode of `DatePicker` (`allowTyping`). The text box is the field:
 * a press or focus opens the calendar under it (anchored, not a trigger), and
 * focus stays in the box, so the phone keeps its keyboard and nothing is
 * scrolled by code. While typing, a text that already reads as a date moves
 * the calendar to its month and marks its day, without saving it. Enter, Tab
 * or leaving the box saves a valid text, which then shows in the field's
 * normal format; an invalid one (or one outside `min` / `max`) is not saved,
 * the stored date stays, and a short message under the box says what is
 * wrong (`role="alert"`). An emptied box clears the date. Escape closes the
 * calendar and puts the text back. ArrowDown moves into the calendar, whose
 * keys are as in the button mode. `inputMode="decimal"`: the digits keypad
 * with a separator key («.» or «٫») on phones; the forms with no separator
 * (ddmmyy) mean digits alone are enough too.
 */
function TypedDateField({
  value,
  onChange,
  min,
  max,
  placeholder,
  disabled,
  invalid,
  id,
  name,
  className,
  lang: langOverride,
  'aria-describedby': describedBy,
  ...aria
}: Omit<DatePickerProps, 'allowTyping'>) {
  const { lang: ambientLang } = useI18n()
  const lang = langOverride ?? ambientLang
  const t = translateFor(lang)
  const display = isValidDateKey(value) ? formatDate(value) : ''
  const [text, setText] = useState(display)
  const [error, setError] = useState<TypedDateRefusal | null>(null)
  // A new value from the caller (a pick, the X, a reset) replaces the text.
  const [shownValue, setShownValue] = useState(value)
  if (value !== shownValue) {
    setShownValue(value)
    setText(display)
    setError(null)
  }
  const [open, setOpen] = useState(false)
  const [openKey, setOpenKey] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // Focus given back to the box by code must not reopen the calendar.
  const quietFocus = useRef(false)
  const returnFocus = useRef(false)
  const escaping = useRef(false)
  const errorId = useId()

  const typed =
    text.trim() && text !== display
      ? parseTypedDate(text, { today: saudiDateKey() })
      : null
  const preview = typed?.ok ? typed.value : ''

  const openPanel = () => {
    if (disabled || open) return
    setOpenKey((key) => key + 1)
    setOpen(true)
  }

  /** Saves the text when it is a date; false when it is refused. */
  const commitText = (): boolean => {
    const trimmed = text.trim()
    if (!trimmed) {
      setText('')
      setError(null)
      if (value) onChange('')
      return true
    }
    if (text === display) {
      setError(null)
      return true
    }
    const result = parseTypedDate(trimmed, { today: saudiDateKey(), min, max })
    if (!result.ok) {
      setError(result.reason)
      return false
    }
    setError(null)
    setText(formatDate(result.value))
    if (result.value !== value) onChange(result.value)
    return true
  }

  const restore = () => {
    setText(display)
    setError(null)
  }

  const focusInPanel = () =>
    !!contentRef.current?.contains(document.activeElement)

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'Enter':
        if (open || text !== display) event.preventDefault()
        if (commitText()) setOpen(false)
        break
      case 'Escape':
        // when the calendar is open, Radix closes it and onEscapeKeyDown
        // below puts the text back
        if (!open) restore()
        break
      case 'ArrowDown':
        event.preventDefault()
        if (!open) openPanel()
        else
          contentRef.current
            ?.querySelector<HTMLElement>('[data-day-grid] button[tabindex="0"]')
            ?.focus()
        break
    }
  }

  const message = error
    ? error === 'before_min' && min
      ? t('typedDateBeforeMin').split('{date}').join(formatDate(min))
      : error === 'after_max' && max
        ? t('typedDateAfterMax').split('{date}').join(formatDate(max))
        : t('typedDateInvalid')
    : null
  const shownInvalid = invalid || !!error

  return (
    <div ref={wrapRef} className={cn('min-w-0', className)}>
      {name && <input type="hidden" name={name} value={value} readOnly />}
      <Popover
        open={open}
        onOpenChange={(next) => {
          // Radix closes it (Escape, a press outside, focus leaving the
          // calendar). Focus that left from inside the calendar saves the text
          // here, as leaving the box does.
          if (!next && !escaping.current && document.activeElement !== inputRef.current)
            commitText()
          escaping.current = false
          setOpen(next)
        }}
      >
        <PopoverAnchor asChild>
          <div className="relative min-w-0">
            <Calendar
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              ref={inputRef}
              id={id}
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              value={text}
              placeholder={placeholder || t('typedDatePlaceholder')}
              aria-invalid={shownInvalid || undefined}
              aria-describedby={
                [message ? errorId : null, describedBy].filter(Boolean).join(' ') ||
                undefined
              }
              aria-haspopup="dialog"
              aria-expanded={open}
              data-state={open ? 'open' : 'closed'}
              className={cn(
                'input select-trigger h-10 w-full ps-[35px] text-start placeholder:text-[13px] md:h-9',
                value && !disabled && 'pe-8',
              )}
              onChange={(event) => {
                setText(event.target.value)
                if (error) setError(null)
                openPanel()
              }}
              onFocus={() => {
                if (quietFocus.current) quietFocus.current = false
                else openPanel()
              }}
              onClick={openPanel}
              onBlur={(event) => {
                // moving into the calendar (ArrowDown) is not leaving the field
                const next = event.relatedTarget as Node | null
                if (next && contentRef.current?.contains(next)) return
                commitText()
                setOpen(false)
              }}
              onKeyDown={handleKeyDown}
              {...aria}
            />
            {value && !disabled && (
              <button
                type="button"
                aria-label={t('clear')}
                title={t('clear')}
                onClick={() => {
                  setText('')
                  setError(null)
                  setOpen(false)
                  onChange('')
                }}
                className="absolute end-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </PopoverAnchor>
        <PopoverContent
          ref={contentRef}
          className="w-[280px]"
          align="start"
          // focus stays in the box; ArrowDown moves into the calendar
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (returnFocus.current) {
              returnFocus.current = false
              quietFocus.current = true
              inputRef.current?.focus()
            }
          }}
          // a press on a day keeps focus (and the phone keyboard) in the box
          onMouseDown={(event) => event.preventDefault()}
          // the box and its X are part of the field, not "outside"
          onInteractOutside={(event) => {
            if (wrapRef.current?.contains(event.target as Node)) event.preventDefault()
          }}
          onEscapeKeyDown={() => {
            escaping.current = true
            returnFocus.current = focusInPanel()
            restore()
          }}
        >
          {open && (
            <CalendarPanel
              key={openKey}
              value={value}
              preview={preview}
              focusDayOnOpen={false}
              min={min}
              max={max}
              lang={lang}
              t={t}
              onSelect={(dateKey) => {
                returnFocus.current = focusInPanel()
                setText(formatDate(dateKey))
                setError(null)
                onChange(dateKey)
                setOpen(false)
              }}
              onClear={() => {
                returnFocus.current = focusInPanel()
                setText('')
                setError(null)
                onChange('')
                setOpen(false)
              }}
            />
          )}
        </PopoverContent>
      </Popover>
      {message && (
        <p
          id={errorId}
          role="alert"
          className="mt-1 flex items-center gap-1 text-xs text-danger"
        >
          <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
          {message}
        </p>
      )}
    </div>
  )
}

interface CalendarPanelProps {
  value: string
  /** A typed day not saved yet: shown and marked, never selected. */
  preview?: string
  /** False in the typed mode: focus stays in the text box. */
  focusDayOnOpen?: boolean
  min?: string
  max?: string
  lang: Language
  t: (key: TranslationKey) => string
  onSelect: (dateKey: string) => void
  onClear: () => void
}

function CalendarPanel({
  value,
  preview = '',
  focusDayOnOpen = true,
  min,
  max,
  lang,
  t,
  onSelect,
  onClear,
}: CalendarPanelProps) {
  const todayKey = saudiDateKey()
  const startKey = isValidDateKey(preview)
    ? preview
    : isValidDateKey(value)
      ? value
      : todayKey
  const startParts = parseDateKey(startKey)!

  const [view, setView] = useState({
    year: startParts.year,
    month: startParts.month,
  })
  const [focusedKey, setFocusedKey] = useState(startKey)
  // Seeded with the starting cell so its own ref callback focuses it as soon
  // as it mounts (see registerCell) — ref callbacks run during the commit
  // phase, ahead of any useEffect, including Radix's own open-focus effect.
  const pendingFocusRef = useRef<string | null>(focusDayOnOpen ? startKey : null)
  const cellRefs = useRef(new Map<string, HTMLButtonElement>())

  // A newly typed day moves the calendar to its month (focus stays put).
  const [shownPreview, setShownPreview] = useState(preview)
  if (preview !== shownPreview) {
    setShownPreview(preview)
    const parts = isValidDateKey(preview) ? parseDateKey(preview) : null
    if (parts) {
      setView({ year: parts.year, month: parts.month })
      setFocusedKey(preview)
    }
  }

  const grid = useMemo(
    () => buildMonthGrid(view.year, view.month),
    [view.year, view.month],
  )
  const weekdayLabels = useMemo(() => weekdayShortLabels(lang), [lang])
  const monthLabel = monthYearLabel(view.year, view.month, lang)

  const shiftMonth = useCallback((delta: number) => {
    setView((current) => addMonths(current.year, current.month, delta))
  }, [])

  // Ref callback fires during the commit phase, right after the grid above
  // renders the new month's cells, so the target button already exists by
  // the time we ask for it here — no extra effect/render round-trip needed.
  const registerCell = useCallback(
    (dateKey: string) => (el: HTMLButtonElement | null) => {
      if (el) {
        cellRefs.current.set(dateKey, el)
        if (pendingFocusRef.current === dateKey) {
          el.focus()
          pendingFocusRef.current = null
        }
      } else {
        cellRefs.current.delete(dateKey)
      }
    },
    [],
  )

  const moveFocus = (nextKey: string | null) => {
    if (!nextKey) return
    const parts = parseDateKey(nextKey)
    if (!parts) return
    const el = cellRefs.current.get(nextKey)
    if (el) {
      // Already rendered in the current month: focus it directly.
      setFocusedKey(nextKey)
      el.focus()
    } else {
      // Crossing into a different month: the cell will mount only once the
      // grid below re-renders, so ask its ref callback to focus it then.
      pendingFocusRef.current = nextKey
      setFocusedKey(nextKey)
      setView({ year: parts.year, month: parts.month })
    }
  }

  const commit = (dateKey: string) => {
    if (!inRange(dateKey, min, max)) return
    onSelect(dateKey)
  }

  const handleGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = lang === 'ar'
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault()
        moveFocus(addDaysToDateKey(focusedKey, rtl ? -1 : 1))
        break
      case 'ArrowLeft':
        event.preventDefault()
        moveFocus(addDaysToDateKey(focusedKey, rtl ? 1 : -1))
        break
      case 'ArrowDown':
        event.preventDefault()
        moveFocus(addDaysToDateKey(focusedKey, 7))
        break
      case 'ArrowUp':
        event.preventDefault()
        moveFocus(addDaysToDateKey(focusedKey, -7))
        break
      case 'PageDown':
        event.preventDefault()
        moveFocus(addMonthsToDateKey(focusedKey, 1))
        break
      case 'PageUp':
        event.preventDefault()
        moveFocus(addMonthsToDateKey(focusedKey, -1))
        break
      case 'Home':
        event.preventDefault()
        moveFocus(startOfWeek(focusedKey))
        break
      case 'End':
        event.preventDefault()
        moveFocus(endOfWeek(focusedKey))
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        commit(focusedKey)
        break
      // Escape is handled by the Popover itself; nothing to do here.
    }
  }

  return (
    // floatingPanel sets p-1 for menu-style content; cancel it here so this
    // calendar's own section padding (border + p-2 blocks) lines up flush
    // with the panel edges.
    <div className="-m-1">
      <div className="flex items-center justify-between gap-0.5 border-b p-2">
        <button
          type="button"
          aria-label={t('previousYear')}
          onClick={() => shiftMonth(-12)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
        >
          <ChevronsLeft size={15} className="rtl-flip" />
        </button>
        <button
          type="button"
          aria-label={t('previousMonth')}
          onClick={() => shiftMonth(-1)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
        >
          <ChevronLeft size={15} className="rtl-flip" />
        </button>
        <span className="flex-1 text-center text-sm font-medium">
          {monthLabel}
        </span>
        <button
          type="button"
          aria-label={t('nextMonth')}
          onClick={() => shiftMonth(1)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
        >
          <ChevronRight size={15} className="rtl-flip" />
        </button>
        <button
          type="button"
          aria-label={t('nextYear')}
          onClick={() => shiftMonth(12)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
        >
          <ChevronsRight size={15} className="rtl-flip" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-0.5 px-2 pt-2">
        {weekdayLabels.map((label, i) => (
          <div
            key={i}
            aria-hidden="true"
            className="py-1 text-center text-[11px] font-medium text-muted"
          >
            {label}
          </div>
        ))}
      </div>

      <div
        data-day-grid=""
        className="grid grid-cols-7 gap-0.5 p-2"
        onKeyDown={handleGridKeyDown}
      >
        {grid.map((cell, i) => {
          if (!cell) return <div key={`blank-${i}`} />
          const isSelected = value === cell.dateKey
          const isPreview = !isSelected && preview === cell.dateKey
          const isToday = cell.dateKey === todayKey
          const isFocusTarget = cell.dateKey === focusedKey
          const disabledCell = !inRange(cell.dateKey, min, max)
          return (
            <button
              key={cell.dateKey}
              type="button"
              ref={registerCell(cell.dateKey)}
              tabIndex={isFocusTarget ? 0 : -1}
              aria-current={isToday ? 'date' : undefined}
              aria-pressed={isSelected}
              aria-disabled={disabledCell || undefined}
              aria-label={dayLongLabel(cell.dateKey, lang)}
              onFocus={() => setFocusedKey(cell.dateKey)}
              onClick={() => commit(cell.dateKey)}
              className={cn(
                'mx-auto flex h-8 w-8 items-center justify-center rounded-md text-sm transition-colors',
                disabledCell
                  ? 'cursor-not-allowed text-placeholder'
                  : isSelected
                    ? 'bg-primary text-primary-contrast font-medium'
                    : isToday
                      ? 'bg-surface font-medium'
                      : 'hover:bg-surface-hover',
                isPreview && 'ring-1 ring-inset ring-primary',
              )}
            >
              {cell.day}
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between border-t p-2">
        <button
          type="button"
          onClick={onClear}
          className="rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-hover hover:text-fg"
        >
          {t('clear')}
        </button>
        <button
          type="button"
          onClick={() => commit(todayKey)}
          className="rounded-md px-2 py-1 text-xs font-medium hover:bg-surface-hover"
        >
          {t('todayBadge')}
        </button>
      </div>
    </div>
  )
}
