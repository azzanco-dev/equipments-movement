'use client'

import { useEffect, useState } from 'react'
import { Button, Dialog, Field, Select } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  EQUIPMENT_PHOTO_KINDS,
  EQUIPMENT_PHOTO_KIND_LABEL,
  isEquipmentPhotoKind,
  type EquipmentPhotoKind,
} from '@/lib/equipmentPhotos'

/**
 * «تسمية الصورة» (0272): moves a photo of «صور اخرى» into a named slot. The
 * names in the owner's order; a slot that has a photo is offered disabled
 * with «فيها صورة» (replacing goes through the slot itself).
 */
export function NamePhotoDialog({
  open,
  onOpenChange,
  taken,
  saving,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  taken: ReadonlySet<EquipmentPhotoKind>
  saving: boolean
  onSave: (kind: EquipmentPhotoKind) => void
}) {
  const { t } = useI18n()
  const [kind, setKind] = useState<EquipmentPhotoKind | ''>('')
  const [error, setError] = useState(false)
  useEffect(() => {
    if (open) {
      setKind('')
      setError(false)
    }
  }, [open])

  const save = () => {
    if (!kind) {
      setError(true)
      return
    }
    onSave(kind)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
      size="sm"
      title={t('eqPhotoName')}
      description={t('eqPhotoNameDesc')}
      footer={
        <>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Field label={t('eqPhotoNameLabel')} required error={error ? t('eqPhotoNamePlaceholder') : undefined}>
        {(control) => (
        <Select
          {...control}
          value={kind}
          onValueChange={(value) => {
            if (isEquipmentPhotoKind(value)) {
              setKind(value)
              setError(false)
            }
          }}
          placeholder={t('eqPhotoNamePlaceholder')}
          options={EQUIPMENT_PHOTO_KINDS.map((value) => ({
            value,
            label: t(EQUIPMENT_PHOTO_KIND_LABEL[value]),
            description: taken.has(value) ? t('eqPhotoNameTaken') : undefined,
            disabled: taken.has(value),
          }))}
        />
        )}
      </Field>
    </Dialog>
  )
}
