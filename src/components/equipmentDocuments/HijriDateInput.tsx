'use client'

import { useState } from 'react'
import { Input, Select } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { fromHijri, toHijri } from '@/lib/hijriDate'

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1)

/**
 * The registration's expiry typed as a Hijri day · month · year (Um al-Qura;
 * owner 2026-11-30, «اضف حقل الهجري فقط, وخليه يحوله لميلادي»). The value in
 * and out is the GREGORIAN YYYY-MM-DD the database stores ('' while incomplete
 * or for a day that does not exist); the Gregorian day shows under the boxes.
 */
export function HijriDateInput({
  id,
  value,
  onChange,
  disabled,
  invalid,
  describedBy,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const { t } = useI18n()
  const start = toHijri(value)
  const [day, setDay] = useState(start ? String(start.day) : '')
  const [month, setMonth] = useState(start ? String(start.month) : '')
  const [year, setYear] = useState(start ? String(start.year) : '')

  const gregorianOf = (d: string, m: string, y: string) =>
    d !== '' && m !== '' && y.length === 4 ? fromHijri(Number(y), Number(m), Number(d)) : null
  const complete = day !== '' && month !== '' && year.length === 4
  const gregorian = gregorianOf(day, month, year)

  const update = (next: { day?: string; month?: string; year?: string }) => {
    const d = next.day ?? day
    const m = next.month ?? month
    const y = next.year ?? year
    setDay(d)
    setMonth(m)
    setYear(y)
    onChange(gregorianOf(d, m, y) ?? '')
  }
  // Arabic-Indic digits are accepted and read as Latin ones.
  const digits = (text: string, max: number) =>
    text
      .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
      .replace(/\D/g, '')
      .slice(0, max)
  const [before, after = ''] = t('eqHijriEquals').split('{date}')

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          aria-label={t('eqHijriDay')}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          dir="ltr"
          className="w-[4.5rem] text-center"
          placeholder={t('eqHijriDay')}
          value={day}
          disabled={disabled}
          onChange={(event) => update({ day: digits(event.target.value, 2) })}
        />
        <Select
          aria-label={t('eqHijriMonth')}
          placeholder={t('eqHijriMonth')}
          // As wide as the month's name (owner 2026-11-30, «خلي عرض الشهر fit للنص»).
          className="w-auto whitespace-nowrap"
          invalid={invalid}
          value={month}
          disabled={disabled}
          onValueChange={(next) => update({ month: next })}
          options={MONTHS.map((number) => ({
            value: String(number),
            label: `${number} - ${t(`hijriMonth${number}` as TranslationKey)}`,
          }))}
        />
        <Input
          aria-label={t('eqHijriYear')}
          aria-invalid={invalid || undefined}
          inputMode="numeric"
          dir="ltr"
          className="w-[5.5rem] text-center"
          placeholder="1448"
          value={year}
          disabled={disabled}
          onChange={(event) => update({ year: digits(event.target.value, 4) })}
        />
      </div>
      {gregorian ? (
        <p className="text-xs text-muted">
          {before}
          <bdi dir="ltr" className="font-medium text-fg">
            {formatDate(gregorian)}
          </bdi>
          {after}
        </p>
      ) : complete ? (
        <p className="text-xs text-danger">{t('eqHijriInvalid')}</p>
      ) : null}
    </div>
  )
}
