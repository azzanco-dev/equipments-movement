import { forwardRef } from 'react'
import { AppLink, type AppLinkProps } from '@/components/ui'
import { fetchReceivableClient, fetchReceivableProjects } from '@/lib/receivablesData'
import { startCachedLoad } from './useCachedLoad'

/**
 * A press on a company of «مديونيات العملاء» lands on its page AT ONCE
 * (owner 2026-12-24, «لما اضغط على الشركة يصير تحميل بس ماعرف انه يحمل»,
 * then «بس هو ليه مايروح مباشرة ثم يحمل هناك؟»), and the page shows its own
 * skeleton while it loads.
 *
 * Why it waited: `router.push` keeps the old screen until Next answers the
 * server request for the new path (there is no `loading.tsx` under `app/`;
 * on `next dev` the request compiles on demand, on Vercel it is a function
 * call), and only then does the app swap the screen, load its chunk and
 * read. The whole site is one client app under `app/[[...path]]` that
 * fetches nothing from that server request, so this link changes the URL
 * with `window.history.pushState`, which Next 15 syncs into `usePathname` /
 * `useSearchParams` without a server request: App renders the company
 * screen in the same moment (its chunk fallback, then its skeleton). It is
 * opt-in for these links only; the rest of the site keeps `router.push`.
 *
 * Checked on the running dev server with a test page (not signed in): the
 * path follows at once, the page is not remounted, and Back, Forward and a
 * later `router.push` from such an entry work. Since App is not remounted,
 * its own effects on the path (the scroll to the top, the page trail, the
 * tab title, the sidebar's reset) run as on any path change.
 *
 * The press also starts the screen's chunk and the company's first read at
 * once (the page takes that read instead of reading again). The link stays
 * a real link: Ctrl / middle clicks open a new tab as before.
 */

/** The key of the company page's top read (`useCachedLoad`). */
export const receivableCompanyKey = (companyId: string) =>
  `receivable-company:${companyId}`

/** The company page's top read: the client and his lines. */
export async function loadReceivableCompany(
  companyId: string,
  signal?: AbortSignal,
) {
  const [client, lines] = await Promise.all([
    fetchReceivableClient(companyId, signal),
    fetchReceivableProjects([companyId], signal),
  ])
  return { client, lines }
}

/** Goes to a company page at once; its chunk and first read start now. */
export function openReceivableAccount(companyId: string, href: string) {
  // The same chunk as App's dynamic() screen; a failed warm-up is ignored
  // (the screen's own import reports a real failure).
  void import('@/screens/receivables/ReceivableAccountScreen').catch(() => undefined)
  startCachedLoad(receivableCompanyKey(companyId), () =>
    loadReceivableCompany(companyId),
  )
  window.history.pushState(null, '', href)
}

export interface ReceivableAccountLinkProps
  extends Omit<AppLinkProps, 'onNavigate' | 'keepScroll'> {
  /** The company the link opens (its first read starts at the press). */
  companyId: string
}

/** An AppLink to a company page that lands there at once. */
export const ReceivableAccountLink = forwardRef<
  HTMLAnchorElement,
  ReceivableAccountLinkProps
>(function ReceivableAccountLink({ companyId, href, ...props }, ref) {
  return (
    <AppLink
      ref={ref}
      href={href}
      onNavigate={() => openReceivableAccount(companyId, href)}
      {...props}
    />
  )
})
