/**
 * The company letterhead («قالب 1», Figma page «المستندات الرسمية», sheet
 * `668:21224`, approved by the owner on 2026-12-27): its values in ONE place.
 * The header carries the logo and the commercial register; the dark footer
 * bar carries the phone, the email, the website and the short national
 * address. The owner took the VAT number and the unified national number off
 * it («شيل الرقم الضريبي والرقم الوطني الموحد»). The other print sheets keep
 * `COMPANY_PROFILE` (`src/lib/companyProfile.ts`) until he moves them.
 */
export const LETTERHEAD = {
  /** «C.R.» at the right end of the header. */
  commercialRegister: '1010190305',
  phone: '+966 53 331 5222',
  email: 'info@azzanco.com',
  website: 'www.azzanco.com',
  /** The short national address. */
  shortAddress: 'REFA8064',
  /** The company as the letter names it («السادة: …» of the reply part):
   *  the Arabic of the printed sheets and the English of the logo. */
  nameAr: 'شركة عبدالله احمد العزاني للمقاولات',
  nameEn: 'Abdullah A. Al Azzani Cont. Co.',
} as const

/** The full logo of the header (in `public/`) and its size in pixels. */
export const LETTERHEAD_LOGO = {
  src: '/azzanco-logo-full.png',
  width: 2920,
  height: 1320,
} as const

/** The footer bar, left to right as drawn: phone, email, website, address. */
export const LETTERHEAD_CONTACTS = [
  { key: 'phone', value: LETTERHEAD.phone },
  { key: 'email', value: LETTERHEAD.email },
  { key: 'website', value: LETTERHEAD.website },
  { key: 'shortAddress', value: LETTERHEAD.shortAddress },
] as const
