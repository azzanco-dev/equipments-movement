'use client'

import { useCallback, useEffect, useState } from 'react'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  fetchUnitPhotos,
  type EquipmentPhotoView,
} from '@/lib/equipmentPhotosData'

export type UnitPhotosRead =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; photos: EquipmentPhotoView[] }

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
      if (!signal.aborted) setRead({ status: 'ready', photos })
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
