'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import { useI18n } from '@/i18n/I18nContext'
import {
  loadAfaqyUnits,
  searchUnitList,
  type AfaqyUnitsAnswer,
} from '@/lib/afaqy'
import { supabase } from '@/lib/supabase'
import { fetchTrackerLink, type TrackerLink } from '@/lib/equipmentFormData'

/** The «بدون وحدة» option of the tracker unit selector (wave 17). */
export const NO_TRACKER_UNIT = 'none'

/**
 * The Afaqy tracker field of the equipment pages (wave 17; the gate is
 * `equipment.tracker_link` plus `settings.integrations`, wave 24): the
 * stored link read once, the selection, and the units loader — one units
 * request per page (the route caches the list five minutes; the few
 * hundred units are searched in the browser).
 */
export function useTrackerLink(enabled: boolean, equipmentId: string | null) {
  const { t } = useI18n()
  const [link, setLink] = useState<TrackerLink>({ state: 'loading' })
  const [unitId, setUnitId] = useState('')
  const [option, setOption] = useState<AsyncSearchSelectOption | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notConfigured, setNotConfigured] = useState(false)
  const unitsRef = useRef<Promise<AfaqyUnitsAnswer | null> | null>(null)

  useEffect(() => {
    if (!enabled) return
    setError(null)
    setNotConfigured(false)
    unitsRef.current = null
    setUnitId('')
    setOption(null)
    if (!equipmentId) {
      setLink({ state: 'ready', unitId: null, unitName: null })
      return
    }
    const controller = new AbortController()
    setLink({ state: 'loading' })
    fetchTrackerLink(equipmentId, controller.signal).then(
      (row) => {
        if (controller.signal.aborted) return
        setLink({ state: 'ready', ...row })
        setUnitId(row.unitId ?? '')
        setOption(
          row.unitId
            ? { value: row.unitId, label: row.unitName || row.unitId }
            : null,
        )
      },
      () => {
        if (!controller.signal.aborted) setLink({ state: 'error' })
      },
    )
    return () => controller.abort()
  }, [enabled, equipmentId])

  const loadUnits = useCallback(
    async (query: string): Promise<AsyncSearchSelectOption[]> => {
      unitsRef.current ??= loadAfaqyUnits(supabase)
      const answer = await unitsRef.current
      const none = { value: NO_TRACKER_UNIT, label: t('afaqyNoUnit') }
      if (answer?.kind === 'not_configured') {
        setNotConfigured(true)
        return [none]
      }
      if (!answer || answer.kind !== 'ok') {
        unitsRef.current = null
        throw new Error('afaqy_units_failed')
      }
      return [
        none,
        ...searchUnitList(answer.units, query, 19).map((unit) => ({
          value: unit.unitId,
          label: unit.name || unit.unitId,
          description: unit.imei ?? undefined,
        })),
      ]
    },
    [t],
  )

  const select = useCallback(
    (value: string, picked: AsyncSearchSelectOption | null) => {
      setError(null)
      if (!value || value === NO_TRACKER_UNIT) {
        setUnitId('')
        setOption(null)
      } else {
        setUnitId(value)
        setOption(picked)
      }
    },
    [],
  )

  /** True when the selection differs from the stored link. */
  const changed =
    enabled && link.state === 'ready' && unitId !== (link.unitId ?? '')

  /** After a save: the selection is now the stored link. */
  const markSaved = useCallback(() => {
    setLink((current) =>
      current.state === 'ready'
        ? { state: 'ready', unitId: unitId || null, unitName: option?.label ?? null }
        : current,
    )
  }, [unitId, option])

  return {
    link,
    unitId,
    option,
    error,
    setError,
    notConfigured,
    loadUnits,
    select,
    changed,
    markSaved,
  }
}
