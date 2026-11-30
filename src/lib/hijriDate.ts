/**
 * Hijri dates on the Um al-Qura calendar (owner 2026-11-30: «الاستمارات
 * تاريخ الانتهاء حقها بالهجري», then «اضف حقل الهجري فقط, وخليه يحوله
 * لميلادي وياخذ الميلادي بدون مايخزن الهجري»). The registration's expiry is
 * TYPED in Hijri and only its GREGORIAN day is stored (`expires_on`); nothing
 * Hijri is stored or shown elsewhere. The browser's own Intl calendar
 * `islamic-umalqura` does the work; no library. Pure, no imports at run time.
 */

export interface HijriParts {
  year: number
  month: number
  day: number
}

/** The Hijri range the field accepts (Intl's Um al-Qura tables cover it). */
export const HIJRI_MIN_YEAR = 1400
export const HIJRI_MAX_YEAR = 1500

let formatter: Intl.DateTimeFormat | null = null
function umalqura(): Intl.DateTimeFormat {
  formatter ??= new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
  return formatter
}

const DAY_MS = 86_400_000
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

function partsAt(ms: number): HijriParts {
  const parts = umalqura().formatToParts(new Date(ms))
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? NaN)
  return { year: read('year'), month: read('month'), day: read('day') }
}

/** A Gregorian YYYY-MM-DD as its Hijri day (to fill the field), or null. */
export function toHijri(iso: string | null | undefined): HijriParts | null {
  const match = iso ? ISO.exec(iso) : null
  if (!match) return null
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (Number.isNaN(ms)) return null
  const parts = partsAt(ms)
  return Number.isFinite(parts.year) ? parts : null
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * The Gregorian YYYY-MM-DD of a Hijri day, or null when that day does not
 * exist (day 30 of a 29-day month, out of range).
 */
export function fromHijri(year: number, month: number, day: number): string | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < HIJRI_MIN_YEAR ||
    year > HIJRI_MAX_YEAR ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 30
  )
    return null
  // 1 Muharram 1 AH ≈ 16 July 622; a Hijri year ≈ 354.367 days.
  const epoch = Date.UTC(622, 6, 16)
  let ms =
    epoch + Math.round((year - 1) * 354.367 + (month - 1) * 29.5306 + (day - 1)) * DAY_MS
  for (let step = 0; step < 8; step += 1) {
    const at = partsAt(ms)
    const gap = (year - at.year) * 354 + (month - at.month) * 29.5 + (day - at.day)
    if (gap === 0) return isoOf(ms)
    ms += Math.round(gap) * DAY_MS || Math.sign(gap) * DAY_MS
  }
  // Close by now: look a few days around for the exact day.
  for (let offset = -3; offset <= 3; offset += 1) {
    const at = partsAt(ms + offset * DAY_MS)
    if (at.year === year && at.month === month && at.day === day)
      return isoOf(ms + offset * DAY_MS)
  }
  return null
}
