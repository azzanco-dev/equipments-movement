/**
 * The company a site belongs to (owner 2026-12-28, «ايوه سوه» on Takween's
 * logo): the same setting family as the hidden sections
 * (src/lib/siteSections.ts). A second company's Vercel project sets ONE
 * build-time value, `NEXT_PUBLIC_SITE_BRAND` (for example `takween`); ours
 * sets nothing and keeps the Al-Azani logo.
 *
 * Where the brand shows: the header's full logo and its mark, the sign-in
 * page, the movement export's print page and the browser tab icon. The
 * printed sheets of purchasing, sales, quotations, receivables and
 * installments keep the Al-Azani letterhead (their company data is ours);
 * the Takween site hides those sections.
 *
 * Fail safe: an unknown or empty value is our own brand.
 *
 * This file has no runtime imports so the node tests can load it directly;
 * the setting itself is read once, in src/lib/currentSiteBrand.ts.
 */
export interface SiteBrand {
  key: string
  /** The wide logo of the header (on the white logo tile). */
  logoFull: string
  /** The square mark: the header on small screens, the sign-in page, the
   *  print page and the tab icon. */
  logoMark: string
  /** The logo's accessible name. */
  logoAlt: { ar: string; en: string }
}

export const SITE_BRANDS = {
  azzanco: {
    key: 'azzanco',
    logoFull: '/azzanco-logo-full.png',
    logoMark: '/azzanco-logo.png',
    logoAlt: { ar: 'شعار شركة العزاني', en: 'Al-Azani logo' },
  },
  takween: {
    key: 'takween',
    logoFull: '/takween-logo-full.png',
    logoMark: '/takween-logo.png',
    logoAlt: { ar: 'شعار شركة تكوين', en: 'Takween logo' },
  },
} as const satisfies Record<string, SiteBrand>

export type SiteBrandKey = keyof typeof SITE_BRANDS

/** The brand a setting value names; our own for anything else. */
export function siteBrand(raw: string | null | undefined): SiteBrand {
  const key = (raw ?? '').trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(SITE_BRANDS, key)
    ? SITE_BRANDS[key as SiteBrandKey]
    : SITE_BRANDS.azzanco
}
