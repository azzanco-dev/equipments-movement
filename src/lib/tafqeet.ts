import { toCurrency } from 'to-words/ar-SA'
import { toCurrency as toCurrencyEn } from 'to-words/en-SA'

/**
 * «مبلغ الرصيد كتابة» of «مصادقة حساب» (owner 2026-12-26: «مافي اداة في
 * النت؟», then «خلها بالهمزات»): an amount in riyals and halalas in Arabic
 * words, WITH hamzas and the standard spelling (his decision for this text
 * only; the rest of the sheet keeps the no-hamza rule), wrapped by us in
 * «فقط … لا غير».
 *
 * The words come from the open-source library `to-words` (MIT, its ar-SA
 * locale: riyal and halala with the gender, the dual and the plural rules),
 * tried on 2026-12-26 against `tafgeetjs` and `tafqit` and right in every
 * case of `tests/tafqeet.test.cjs`. Two spelling touches make it read as the
 * approved sheet (Figma 630:6523): the tanween is written on the alif
 * («ريالاً», «ألفاً») rather than before it («ريالًا»), and «هللة» keeps no
 * tanween. A whole amount has no halalas, a pure halala amount no riyals.
 * Load it with `import()` where it prints: the locale is not small.
 */
export function amountInWordsAr(amount: number): string {
  const value = Math.round(amount * 100) / 100
  const words = toCurrency(value, { ignoreZeroCurrency: true, doNotAddOnly: true })
  return `فقط ${tidyTafqeet(words)} لا غير`
}

/**
 * The same amount in English words, printed under the Arabic (owner
 * 2026-12-28, «اضف التفقيط الانجليزي تحت العربي»): the library's Saudi
 * English locale (`to-words/en-SA`: Riyals and Halalas), closed with its own
 * «Only» as the Arabic is wrapped in «فقط … لا غير».
 */
export function amountInWordsEn(amount: number): string {
  const value = Math.round(amount * 100) / 100
  return toCurrencyEn(value, { ignoreZeroCurrency: true }).replace(/\s+/g, ' ').trim()
}

/** The two spelling touches, alone (the tests read them). */
export function tidyTafqeet(words: string): string {
  return words
    .replace(/\u064Bا/g, 'ا\u064B')
    .replace(/(هللة)\u064B/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
