/**
 * A navigation that keeps the page where it is (owner 2026-12-24, «لما تضغط
 * مشروع يبقى السكرول مكانه ماينط فوق»): choosing another project of a
 * receivables company changes the path, and every path change sends the page
 * to its top (App's own effect, and the router's default scroll).
 *
 * The link remembers the scroll position for the path it opens; App reads it
 * for the path it lands on instead of going to the top. The router remounts
 * the whole app on a path change, so this lives in the module, not in a ref,
 * and it is READ, not consumed: React's strict mode runs an effect twice.
 * Any other navigation drops it.
 */

interface KeptScroll {
  path: string
  top: number
  at: number
}

/** A kept position older than this is a navigation that never landed. */
export const KEEP_SCROLL_MAX_AGE_MS = 10_000
/** How long the position is held while the new page lays itself out. */
export const HOLD_SCROLL_MS = 1_500

let kept: KeptScroll | null = null

/** The path of an app href, without its query or hash. */
export function pathOfHref(href: string): string {
  const end = href.search(/[?#]/)
  return end === -1 ? href : href.slice(0, end)
}

/** Called by a link right before it navigates to `href`. */
export function keepScrollFor(href: string, top: number, now: number): void {
  kept = { path: pathOfHref(href), top: Math.max(0, top), at: now }
}

/**
 * The position to keep on arriving at `pathname`, or null for a navigation
 * that goes to the top. Arriving anywhere else, or too late, drops it.
 */
export function keptScrollOf(pathname: string, now: number): number | null {
  if (!kept) return null
  if (kept.path !== pathname || now - kept.at > KEEP_SCROLL_MAX_AGE_MS) {
    kept = null
    return null
  }
  return kept.top
}

const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/**
 * Puts the window at `top` and keeps it there while the new page grows (a
 * page shorter than `top` for a moment would otherwise leave the window
 * higher up). It lets go on the user's first scroll gesture or after
 * HOLD_SCROLL_MS. Returns the function that lets go.
 */
export function holdScroll(top: number, win: Window = window): () => void {
  const apply = () => {
    if (Math.abs(win.scrollY - top) > 1) {
      win.scrollTo({ top, left: 0, behavior: 'instant' })
    }
  }
  let released = false
  const observer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
  const release = () => {
    if (released) return
    released = true
    observer?.disconnect()
    win.clearTimeout(timer)
    for (const name of USER_SCROLL_EVENTS) win.removeEventListener(name, release)
  }
  const timer = win.setTimeout(release, HOLD_SCROLL_MS)
  for (const name of USER_SCROLL_EVENTS) {
    win.addEventListener(name, release, { passive: true })
  }
  observer?.observe(win.document.body)
  apply()
  return release
}
