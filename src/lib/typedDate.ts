/**
 * A date typed by hand in the shared date field (`DatePicker` with
 * `allowTyping`; owner 2026-12-24, «اكتب التاريخ بصيغة يوم/شهر/سنة, مع جميع
 * الاحتمالات ... المهم التنسيق يوم شهر سنة», then «اقبل وكملها بالسنة
 * الحالية»).
 *
 * The order is ALWAYS day, then month, then year:
 * - parts split by `-`, `/`, `.`, `\`, a space, or their Arabic-keyboard and
 *   look-alike forms (`،` `٫` `٬` `؍` `۔` `ـ` `⁄` `∕` dashes; `ظ` and `ز`, which
 *   the `/` and `.` keys type on the Arabic desktop layout); runs of them count
 *   as one;
 * - a day and a month of one or two digits, a year of four digits (1900 on)
 *   or two digits read as 20YY; no year → the year of `today`;
 * - with no separator: 4 digits = ddmm (the year of `today`), 6 = ddmmyy,
 *   8 = ddmmyyyy; any other length is not a date;
 * - Arabic-Indic (٠-٩) and Persian (۰-۹) digits count as 0-9.
 * An impossible day (31-2-2026, month 13, day 0) is refused, and so is a day
 * outside `min` / `max`. Pure: the caller passes `today` (Saudi time).
 */

export type TypedDateResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'format' | 'before_min' | 'after_max' }

const SEPARATORS = /[\s\-/.\\،٫٬؍۔ـ⁄∕‐‑‒–—―−ظز]+/

function latinDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0)
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660)
  })
}

function dateKey(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1) return null
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function readYear(text: string): number | null {
  if (text.length === 4) return Number(text)
  if (text.length === 2) return 2000 + Number(text)
  return null
}

/** The parts day / month / year of a typed text, before checking the day. */
function typedParts(
  text: string,
  currentYear: number,
): { day: number; month: number; year: number } | null {
  const parts = latinDigits(text.trim())
    .split(SEPARATORS)
    .filter(Boolean)
  if (!parts.length || parts.some((part) => !/^\d+$/.test(part))) return null
  if (parts.length === 1) {
    const [digits] = parts
    if (digits.length !== 4 && digits.length !== 6 && digits.length !== 8) return null
    const year = digits.length === 4 ? currentYear : readYear(digits.slice(4))
    if (year === null) return null
    return { day: Number(digits.slice(0, 2)), month: Number(digits.slice(2, 4)), year }
  }
  if (parts.length > 3) return null
  const [day, month, yearText] = parts
  if (day.length > 2 || month.length > 2) return null
  const year = yearText === undefined ? currentYear : readYear(yearText)
  if (year === null) return null
  return { day: Number(day), month: Number(month), year }
}

/**
 * The date key (YYYY-MM-DD) of a typed text, or why it is refused. `today` is
 * a date key whose year fills a text with no year.
 */
export function parseTypedDate(
  text: string,
  { today, min, max }: { today: string; min?: string; max?: string },
): TypedDateResult {
  const parts = typedParts(text, Number(today.slice(0, 4)))
  const key = parts && dateKey(parts.year, parts.month, parts.day)
  if (!key) return { ok: false, reason: 'format' }
  if (min && key < min) return { ok: false, reason: 'before_min' }
  if (max && key > max) return { ok: false, reason: 'after_max' }
  return { ok: true, value: key }
}
