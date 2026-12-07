import { useEffect, useState } from 'react'
import type { HoursUnitMatch } from '@/lib/operationsHours'
import { searchHoursUnits } from '@/lib/operationsHoursData'
import type { MonthKey } from '@/lib/sales'

/** The pause after the last key before the search by equipment asks. */
export const HOURS_UNIT_SEARCH_DEBOUNCE_MS = 300
/** The shortest text the search by equipment sends. */
export const HOURS_UNIT_SEARCH_MIN = 2

export type HoursUnitSearchState = 'idle' | 'loading' | 'error' | 'ready'

/**
 * The hub's search by equipment (owner 2026-12-07): about 300 ms after the
 * last key, the units of the month whose code, plate or «ترقيم الشركة» matches, read on the
 * server (`searchHoursUnits`); a newer text aborts the request before it.
 */
export function useHoursUnitSearch(month: MonthKey, query: string) {
  const [matches, setMatches] = useState<HoursUnitMatch[]>([])
  const [state, setState] = useState<HoursUnitSearchState>('idle')
  const term = query.trim()

  useEffect(() => {
    if (term.length < HOURS_UNIT_SEARCH_MIN) {
      setMatches([])
      setState('idle')
      return
    }
    setState('loading')
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const rows = await searchHoursUnits(month, term, controller.signal)
        if (controller.signal.aborted) return
        setMatches(rows)
        setState('ready')
      } catch {
        if (controller.signal.aborted) return
        setMatches([])
        setState('error')
      }
    }, HOURS_UNIT_SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [month, term])

  return { matches, state }
}
