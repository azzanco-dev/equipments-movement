import { forwardRef, useEffect, useSyncExternalStore } from 'react'
import { AppLink, Spinner, cn, isPlainLeftClick, type AppLinkProps } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { fetchReceivableClient, fetchReceivableProjects } from '@/lib/receivablesData'
import { startCachedLoad } from './useCachedLoad'

/**
 * A press on a company of «مديونيات العملاء» (owner 2026-12-24, «لما اضغط
 * على الشركة يصير تحميل بس ماعرف انه يحمل»). After a press, `router.push`
 * leaves the old page untouched until Next answers the server request for
 * the new URL (on Vercel a function call, slow when it starts cold); only
 * then the app remounts, the screen's chunk loads and the company page
 * reads, one after the other. So from the press on: the pressed link is
 * marked busy (with a spinner where it has room), a thin bar runs at the
 * top of the page, and the chunk and the company's first read start at
 * once, in parallel with the router (the page takes that read instead of
 * reading again). The link stays a real link (AppLink): Ctrl / middle
 * clicks open a new tab and mark nothing.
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

/** If the page never arrives (an error, a back press), the marks go. */
const GIVE_UP_MS = 20_000

let opening: string | null = null
let giveUp: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

function setOpening(next: string | null) {
  if (opening === next) return
  opening = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** A plain press on a link to a company page: mark it and start early. */
export function startOpeningAccount(companyId: string, href: string) {
  setOpening(href)
  clearTimeout(giveUp)
  giveUp = setTimeout(() => setOpening(null), GIVE_UP_MS)
  // The same chunk as App's dynamic() screen; a failed warm-up is ignored
  // (the screen's own import reports a real failure).
  void import('@/screens/receivables/ReceivableAccountScreen').catch(() => undefined)
  startCachedLoad(receivableCompanyKey(companyId), () =>
    loadReceivableCompany(companyId),
  )
}

/** The page is there (or another one): no link is opening any more. */
export function finishOpeningAccount() {
  clearTimeout(giveUp)
  setOpening(null)
}

/** The href being opened, or null. */
export function useOpeningAccount(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => opening,
    () => null,
  )
}

/** Clears the marks once the screen that renders it is mounted. */
export function useFinishOpeningAccount() {
  useEffect(() => {
    finishOpeningAccount()
  }, [])
}

/** The thin bar at the top while a company page is on its way. */
export function OpeningAccountBar() {
  const { t } = useI18n()
  if (!useOpeningAccount()) return null
  return (
    <div
      className="fixed inset-x-0 top-0 z-[70] h-0.5 overflow-hidden"
      role="status"
      aria-label={t('loading')}
    >
      <div className="h-full w-1/3 animate-nav-progress bg-primary" />
    </div>
  )
}

export interface ReceivableAccountLinkProps extends AppLinkProps {
  /** The company the link opens (its first read starts at the press). */
  companyId: string
  /** A small spinner after the content while this link is opening. */
  spinner?: boolean
}

/** An AppLink to a company page that answers the press at once. */
export const ReceivableAccountLink = forwardRef<
  HTMLAnchorElement,
  ReceivableAccountLinkProps
>(function ReceivableAccountLink(
  { companyId, spinner = false, href, onClick, className, children, target, ...props },
  ref,
) {
  const busy = useOpeningAccount() === href
  return (
    <AppLink
      ref={ref}
      href={href}
      target={target}
      aria-busy={busy || undefined}
      className={cn(className, busy && 'cursor-progress')}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || target || !isPlainLeftClick(event)) return
        startOpeningAccount(companyId, href)
      }}
      {...props}
    >
      {children}
      {spinner && busy && <Spinner size="sm" className="shrink-0" />}
    </AppLink>
  )
})
