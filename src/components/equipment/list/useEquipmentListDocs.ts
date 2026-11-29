'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentSummary } from '@/lib/equipmentDocuments'
import { fetchRequirements, fetchSummaries } from '@/lib/equipmentDocumentsData'
import type { EquipmentListDocs, RequirementsEntry } from './EquipmentListRows'

/**
 * The documents column of the equipment list (0216): the ring counts of the
 * units on screen in ONE read per page (`fetchSummaries`), and the rows of a
 * unit's tooltip read lazily the first time its cell is hovered or focused
 * (`fetchRequirements` for that unit). A failed read never breaks the list:
 * the cells show «—», the tooltip its error. `null` (the column hidden)
 * without equipment.documents.view.
 */
export function useEquipmentListDocs(
  enabled: boolean,
  ids: readonly string[],
): EquipmentListDocs | null {
  const [summaries, setSummaries] = useState<ReadonlyMap<
    string,
    DocumentSummary
  > | null>(null)
  const [requirements, setRequirements] = useState<
    ReadonlyMap<string, RequirementsEntry>
  >(() => new Map())
  const inFlight = useRef(new Set<string>())
  const key = ids.join(',')

  useEffect(() => {
    if (!enabled || !key) {
      setSummaries(null)
      return
    }
    const controller = new AbortController()
    setSummaries(null)
    fetchSummaries(key.split(','), controller.signal)
      .then((map) => {
        if (!controller.signal.aborted) setSummaries(map)
      })
      .catch(() => {
        // «—» in every cell; the list itself stays.
        if (!controller.signal.aborted) setSummaries(null)
      })
    // A new page reads its tooltips afresh (an upload may have happened).
    setRequirements(new Map())
    inFlight.current.clear()
    return () => controller.abort()
  }, [enabled, key])

  const onWantRequirements = useCallback(
    (id: string) => {
      const current = requirements.get(id)
      if (Array.isArray(current) || inFlight.current.has(id)) return
      inFlight.current.add(id)
      fetchRequirements([id])
        .then((rows) => setRequirements((map) => new Map(map).set(id, rows)))
        .catch(() => setRequirements((map) => new Map(map).set(id, 'error')))
        .finally(() => inFlight.current.delete(id))
    },
    [requirements],
  )

  return useMemo(
    () =>
      enabled
        ? {
            summaries,
            requirements: (id: string) => requirements.get(id),
            onWantRequirements,
          }
        : null,
    [enabled, summaries, requirements, onWantRequirements],
  )
}
