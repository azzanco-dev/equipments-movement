import type { Metadata } from 'next'
import '@/index.css'
import { Providers } from '@/Providers'
import { SITE_BRAND } from '@/lib/currentSiteBrand'

// No `title` here: the metadata title is re-applied on every navigation and
// would overwrite the per-page tab title App sets (owner 2026-10-25). The
// <title> below is only the first one, before the app runs.
export const metadata: Metadata = {
  description: 'Equipment entry and exit management',
  // The site's own mark (src/lib/siteBrand.ts; ours unless the build sets
  // NEXT_PUBLIC_SITE_BRAND).
  icons: {
    icon: SITE_BRAND.logoMark,
    shortcut: SITE_BRAND.logoMark,
    apple: SITE_BRAND.logoMark,
  },
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      data-brand={SITE_BRAND.key}
      suppressHydrationWarning
    >
      <head>
        <title>حركة المعدات</title>
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
