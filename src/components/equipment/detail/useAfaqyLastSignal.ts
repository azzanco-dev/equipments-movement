'use client'

import { useEffect, useState } from 'react'
import { usePermissions } from '@/auth/PermissionsContext'
import { canViewEquipmentLocation } from '@/lib/actionPermissions'
import { supabase } from '@/lib/supabase'
import { lastSignalTime, loadEquipmentPosition } from '@/lib/afaqy'

/**
 * «اخر اشارة من افاقي» of the unit page's facts: the time of the linked
 * Afaqy unit's last signal, for a holder of equipment.location.view only
 * (the gate of «الموقع الحالي»; nobody else requests the route). `hidden`
 * when the reader may not see it or the unit is not linked; the position
 * route answers from its 60 s server cache, shared with the location card.
 */
export type AfaqyLastSignal =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ok'; at: string | null }

export function useAfaqyLastSignal(
  equipmentId: string,
  linked: boolean,
): AfaqyLastSignal {
  const allowed = canViewEquipmentLocation(usePermissions())
  const enabled = allowed && linked
  const [value, setValue] = useState<AfaqyLastSignal>({ kind: 'loading' })

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    setValue({ kind: 'loading' })
    void loadEquipmentPosition(supabase, equipmentId, controller.signal).then(
      (answer) => {
        if (!answer || controller.signal.aborted) return
        if (answer.kind === 'ok')
          setValue({ kind: 'ok', at: lastSignalTime(answer.unit.position) })
        else if (answer.kind === 'error') setValue({ kind: 'error' })
        // not linked any more, unknown to Afaqy, or not configured
        else setValue({ kind: 'hidden' })
      },
    )
    return () => controller.abort()
  }, [enabled, equipmentId])

  return enabled ? value : { kind: 'hidden' }
}
