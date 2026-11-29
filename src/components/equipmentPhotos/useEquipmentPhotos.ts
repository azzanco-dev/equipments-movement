'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useListRequest } from '@/components/data-list/useListRequest'
import { fetchProfileNames } from '@/components/details/profileNames'
import {
  fetchUnitPhotos,
  type EquipmentPhotoView,
} from '@/lib/equipmentPhotosData'

export type UnitPhotosRead =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready'
      photos: EquipmentPhotoView[]
      /** uploaded_by → the uploader's name (empty when the lookup failed). */
      names: Map<string, string>
    }

/**
 * The unit's photos for its page (0219): read once by the page, shared by the
 * cover in the unit card and the «الصور» tab; `reload()` after a change.
 */
export function useEquipmentPhotos(equipmentId: string) {
  const [read, setRead] = useState<UnitPhotosRead>({ status: 'loading' })
  const start = useListRequest()
  const reload = useCallback(async () => {
    const signal = start()
    setRead((now) => (now.status === 'ready' ? now : { status: 'loading' }))
    try {
      const photos = await fetchUnitPhotos(equipmentId, signal)
      if (signal.aborted) return
      // A failed name lookup only leaves the names out.
      const names = await fetchProfileNames(
        supabase,
        photos.map((photo) => photo.uploaded_by),
        signal,
      ).catch(() => ({ names: new Map<string, string>(), failed: true }))
      if (signal.aborted) return
      setRead({ status: 'ready', photos, names: names.names })
    } catch {
      if (!signal.aborted) setRead({ status: 'error' })
    }
  }, [equipmentId, start])
  useEffect(() => {
    void reload()
  }, [reload])
  const cover =
    read.status === 'ready' ? (read.photos.find((photo) => photo.is_cover) ?? null) : null
  return { read, reload, cover }
}
