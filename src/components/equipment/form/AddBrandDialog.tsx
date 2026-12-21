'use client'

import { useRef, useState } from 'react'
import { Button, Dialog, Field, Input } from '@/components/ui'
import { LTR_VALUE_ALIGN } from './ltrValue'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  EQUIPMENT_BRAND_NAME_MAX,
  EquipmentBrandError,
  createEquipmentBrand,
} from '@/lib/equipmentFormData'

/**
 * «اضافة براند جديد» from the equipment form (owner 2026-11-29: «بيكون
 * select واخر شي اضافة جديد, ويضيف في dialog حقل واحد البراند»): one field,
 * the brand is added to the list (0218) and comes back to the form, picked.
 * A name the list holds in another case is not added again; its stored
 * spelling is picked.
 */
export interface AddBrandDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What the user had typed in the selector's search. */
  initialName: string
  onCreated: (name: string) => void
}

export function AddBrandDialog(props: AddBrandDialogProps) {
  // Mounted only while open, so every opening starts from its own text.
  if (!props.open) return null
  return <AddBrandForm {...props} />
}

function AddBrandForm({ onOpenChange, initialName, onCreated }: AddBrandDialogProps) {
  const { t } = useI18n()
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const close = () => {
    if (!saving) onOpenChange(false)
  }

  const submit = async () => {
    if (!name.trim()) {
      setError('eqBrandErrRequired')
      inputRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      const saved = await createEquipmentBrand(name)
      setSaving(false)
      onCreated(saved)
      onOpenChange(false)
    } catch (caught) {
      setSaving(false)
      setError(caught instanceof EquipmentBrandError ? caught.key : 'eqBrandErrSave')
      inputRef.current?.focus()
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      size="sm"
      title={t('eqBrandAddTitle')}
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            {t('eqBrandAddSubmit')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Field
          name="brand_name"
          label={t('eqBrandName')}
          required
          error={error ? t(error) : undefined}
        >
          {(control) => (
            <Input
              {...control}
              ref={inputRef}
              dir="ltr"
              // the brand reads left to right, aligned like the Arabic
              // fields in the Arabic page (owner 2026-12-21)
              className={LTR_VALUE_ALIGN}
              autoFocus
              value={name}
              maxLength={EQUIPMENT_BRAND_NAME_MAX}
              placeholder={t('brandPlaceholder')}
              disabled={saving}
              onChange={(event) => {
                setName(event.target.value)
                setError(null)
              }}
            />
          )}
        </Field>
      </form>
    </Dialog>
  )
}
