'use client'

/**
 * «فترة الانتهاء»: the ready periods of the open card, then a custom one with
 * either end open. The trigger is the shared select trigger; the choice and
 * the two dates sit in one popover, so the row of filters never grows.
 *
 * One period, one load (owner 2026-12-24, «حل مشاكل الدروبداون»): an edit of
 * the custom dates is held in the popover until both ends have been picked,
 * or both cleared (`customRangeReady`), and otherwise given when the popover
 * closes, so a lone «من» or «الى», or one end changed, still filters. A ready
 * period applies at once and closes the popover.
 */

import { useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  DatePicker,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { customRangeReady, type DateKeyRange } from '@/lib/calendar'
import { formatDate } from '@/lib/dateFormat'
import type { DocumentPeriod } from '@/lib/equipmentDocumentList'

type Translate = (key: TranslationKey) => string

/** «خلال 7 ايام» / «خلال 14 يوم». */
export function periodDaysLabel(t: Translate, days: number): string {
  return t(
    days <= 10 ? 'eqDocsListPeriodFew' : 'eqDocsListPeriodMany',
  ).replace('{days}', String(days))
}

function periodLabel(t: Translate, period: DocumentPeriod): string | null {
  if (period.kind === 'days') return periodDaysLabel(t, period.days)
  if (period.kind !== 'custom') return null
  const from = period.from ? formatDate(period.from) : ''
  const to = period.to ? formatDate(period.to) : ''
  if (from && to) return `${from} – ${to}`
  return from
    ? t('eqDocsListPeriodFrom').replace('{date}', from)
    : t('eqDocsListPeriodTo').replace('{date}', to)
}

export function DocumentPeriodFilter({
  value,
  days,
  onChange,
}: {
  value: DocumentPeriod
  /** The ready periods of the open card. */
  days: readonly number[]
  onChange: (next: DocumentPeriod) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  // An edit of the custom dates not yet given, and the ends picked in it.
  const [draft, setDraft] = useState<DateKeyRange | null>(null)
  const picked = useRef(new Set<'from' | 'to'>())
  const label = periodLabel(t, value)
  const applied: DateKeyRange =
    value.kind === 'custom' ? { from: value.from, to: value.to } : { from: '', to: '' }
  const custom = draft ?? applied
  const give = (next: DateKeyRange) => {
    setDraft(null)
    picked.current = new Set()
    onChange(next.from || next.to ? { kind: 'custom', ...next } : { kind: 'all' })
  }
  const setCustomEnd = (end: 'from' | 'to', key: string) => {
    const next = { ...custom, [end]: key }
    picked.current.add(end)
    if (customRangeReady(next, picked.current)) give(next)
    else setDraft(next)
  }
  const openChange = (next: boolean) => {
    // closing with a held end gives it; opening starts a fresh edit
    if (!next && draft) give(draft)
    if (next) {
      setDraft(null)
      picked.current = new Set()
    }
    setOpen(next)
  }
  // A period picked under another card stays visible here, so it can be seen
  // and changed.
  const offered =
    value.kind === 'days' && !days.includes(value.days)
      ? [...days, value.days].sort((a, b) => a - b)
      : days
  const choice = (key: string, text: string, next: DocumentPeriod, on: boolean) => (
    <li key={key}>
      <button
        type="button"
        aria-pressed={on}
        onClick={() => {
          setDraft(null)
          picked.current = new Set()
          onChange(next)
          setOpen(false)
        }}
        className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start text-sm hover:bg-surface-hover"
      >
        {text}
        {on && <Check size={15} aria-hidden="true" />}
      </button>
    </li>
  )

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={
            label ? `${t('eqDocsListPeriod')}: ${label}` : t('eqDocsListPeriod')
          }
          className="input select-trigger flex h-10 w-full items-center justify-between gap-2 text-start md:h-9"
        >
          <span className="min-w-0 truncate-safe" title={label ?? undefined}>
            {label ?? t('eqDocsListPeriod')}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className="shrink-0 text-muted"
          />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(17rem,90vw)] p-0">
        <ul className="p-1">
          {choice(
            'all',
            t('eqDocsListPeriodAll'),
            { kind: 'all' },
            value.kind === 'all',
          )}
          {offered.map((count) =>
            choice(
              String(count),
              periodDaysLabel(t, count),
              { kind: 'days', days: count },
              value.kind === 'days' && value.days === count,
            ),
          )}
        </ul>
        <div className="space-y-2 border-t p-3">
          <p
            className={cn(
              'text-xs',
              value.kind === 'custom' ? 'font-semibold text-fg' : 'text-muted',
            )}
          >
            {t('customPeriod')}
          </p>
          <DatePicker
            aria-label={`${t('eqDocsListPeriod')}: ${t('eqDocTabFrom')}`}
            placeholder={t('eqDocTabFrom')}
            value={custom.from}
            max={custom.to || undefined}
            onChange={(from) => setCustomEnd('from', from)}
          />
          <DatePicker
            aria-label={`${t('eqDocsListPeriod')}: ${t('eqDocTabTo')}`}
            placeholder={t('eqDocTabTo')}
            value={custom.to}
            min={custom.from || undefined}
            onChange={(to) => setCustomEnd('to', to)}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
