import { useCallback, useEffect, useState } from 'react'
import type { LoadState } from '@/components/installments/useLoad'

/** How long a kept answer is shown while it is read again. */
const KEEP_MS = 5 * 60_000
/** At most this many answers are kept (the oldest goes first). */
const KEEP_COUNT = 30

const kept = new Map<string, { at: number; data: unknown }>()
/** Reads started before their screen is there (a press on a company). */
const started = new Map<string, { at: number; promise: Promise<unknown> }>()
/** An early read older than this is not taken (its page never came). */
const EARLY_MS = 30_000

function keptData<T>(key: string): T | null {
  const entry = kept.get(key)
  if (!entry) return null
  if (Date.now() - entry.at > KEEP_MS) {
    kept.delete(key)
    return null
  }
  return entry.data as T
}

function keep(key: string, data: unknown) {
  kept.delete(key)
  kept.set(key, { at: Date.now(), data })
  while (kept.size > KEEP_COUNT) {
    const oldest = kept.keys().next().value
    if (oldest === undefined) break
    kept.delete(oldest)
  }
}

/**
 * Starts the read of `key` now, before the screen that shows it is mounted
 * (a press on a company: the read runs while the router fetches the page);
 * that screen's `useCachedLoad` of the same key takes it instead of reading
 * again. A failed early read is dropped: the screen reads itself.
 */
export function startCachedLoad<T>(key: string, run: () => Promise<T>) {
  const before = started.get(key)
  if (before && Date.now() - before.at <= EARLY_MS) return
  const promise = run().then(
    (data) => {
      keep(key, data)
      return data
    },
    (error: unknown) => {
      started.delete(key)
      throw error
    },
  )
  promise.catch(() => undefined)
  started.set(key, { at: Date.now(), promise })
}

/**
 * `useLoad` with its last answer kept by the module (owner 2026-12-24, «ليش
 * التحميل في صفحة الشركة بهذا الطريقة؟ مفروض الي فوق تبقى بس الي تحت يتغير»):
 * the router remounts the whole app on every path change, so a press on
 * another project of the company page would read its top part from nothing
 * and skeleton it. Here the kept answer of the same `key` (at most five
 * minutes old) shows at once while the read runs again, and the fresh one
 * replaces it. A failed read keeps what is on screen (status `failed`); only
 * a read with nothing kept shows its error. Pass a `loader` made with
 * `useCallback`.
 */
export function useCachedLoad<T>(
  key: string,
  loader: (signal: AbortSignal) => Promise<T>,
  version = 0,
): LoadState<T> {
  const [state, setState] = useState<{
    key: string
    status: LoadState<T>['status']
    data: T | null
  }>(() => ({ key, status: 'loading', data: keptData<T>(key) }))
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setState((current) => ({
      key,
      status: 'loading',
      data: current.key === key ? current.data : keptData<T>(key),
    }))
    // A read started at the press is taken once; later runs read anew.
    const entry = started.get(key)
    started.delete(key)
    const early =
      entry && Date.now() - entry.at <= EARLY_MS
        ? (entry.promise as Promise<T>)
        : undefined
    const run = early
      ? early.catch(() => loader(controller.signal))
      : loader(controller.signal)
    run
      .then((data) => {
        if (controller.signal.aborted) return
        keep(key, data)
        setState({ key, status: 'ready', data })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setState((current) => ({
          key,
          status: 'failed',
          data: current.key === key ? current.data : null,
        }))
      })
    return () => controller.abort()
  }, [key, loader, version, retry])

  const reload = useCallback(() => setRetry((count) => count + 1), [])
  // A new key shows its kept answer (or nothing) before the effect runs.
  const data = state.key === key ? state.data : keptData<T>(key)
  return { status: state.key === key ? state.status : 'loading', data, reload }
}
