import { siteBrand } from '@/lib/siteBrand'

/** This site's brand (src/lib/siteBrand.ts): `NEXT_PUBLIC_SITE_BRAND`,
 *  written out so Next inlines it at build; unset on our site. */
export const SITE_BRAND = siteBrand(process.env.NEXT_PUBLIC_SITE_BRAND)
