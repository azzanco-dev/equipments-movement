import { useCallback } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

/**
 * The page-level state of «مديونيات العملاء» in its URL (the open tab, the
 * chip of «الفواتير»), so Back restores it; written with
 * `history.replaceState` like the unified lists, so a change never adds a
 * history entry. The two lists keep their own state through
 * `useDataListState` (prefixes `i` and `c`).
 */
export function useReceivablesUrl() {
  const pathname = usePathname()
  const params = useSearchParams()
  const get = useCallback((name: string) => params.get(name), [params])

  const update = useCallback(
    (values: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString())
      Object.entries(values).forEach(([key, value]) =>
        value === null || value === ''
          ? next.delete(key)
          : next.set(key, value),
      )
      const query = next.toString()
      if (query !== params.toString())
        window.history.replaceState(
          null,
          '',
          query ? `${pathname}?${query}` : pathname,
        )
    },
    [params, pathname],
  )

  return { get, update }
}
