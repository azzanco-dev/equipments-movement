'use client'

import { useRef, useState } from 'react'
import { Eye, FileText, ImageIcon, Trash2 } from 'lucide-react'
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  Notice,
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  EQUIPMENT_DOCUMENT_TITLE_MAX,
  REGISTRATION_VARIANTS,
  REGISTRATION_VARIANT_KEYS,
  documentExpiryFor,
  isImageEquipmentDocument,
  type DocumentExpiry,
  type EquipmentDocument,
  type RegistrationVariant,
} from '@/lib/equipmentDocuments'
import {
  equipmentDocumentMessageKey,
  updateEquipmentDocument,
} from '@/lib/equipmentDocumentsData'
import {
  equipmentDocumentFormSchema,
  validateWithSchema,
} from '@/lib/formValidation'
import { formatDocumentSize } from '@/lib/partyDocuments'
import {
  EquipmentDocumentDateFields,
  focusFirstInvalid,
} from './EquipmentDocumentDateFields'

type EditField = 'title' | 'issued_on' | 'expires_on'
const EDIT_ORDER: readonly EditField[] = ['title', 'expires_on', 'issued_on']
const EDIT_ERROR_FIELDS: Partial<Record<TranslationKey, EditField>> = {
  eqDocErrTitle: 'title',
  eqDocErrExpiryRequired: 'expires_on',
  eqDocErrExpiryNotAllowed: 'expires_on',
  eqDocErrDates: 'expires_on',
}

/**
 * «تعديل التواريخ» of a stored file (and the name of an «other» document):
 * updateEquipmentDocument changes the dates only, never the file.
 */
export function EquipmentDocumentEditDialog({
  document,
  name,
  expiry,
  onClose,
  onSaved,
}: {
  /** null = closed. */
  document: EquipmentDocument | null
  name: string
  expiry: DocumentExpiry
  onClose: () => void
  onSaved: (document: EquipmentDocument) => void
}) {
  if (!document) return null
  return (
    <EditForm
      key={document.id}
      document={document}
      name={name}
      expiry={expiry}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
}

function EditForm({
  document,
  name,
  expiry: typeExpiry,
  onClose,
  onSaved,
}: {
  document: EquipmentDocument
  name: string
  expiry: DocumentExpiry
  onClose: () => void
  onSaved: (document: EquipmentDocument) => void
}) {
  const { t } = useI18n()
  const other = document.document_type_id === null
  // A customs card's expiry is optional (0221).
  const expiry = documentExpiryFor(typeExpiry, document.variant)
  const [title, setTitle] = useState(document.title ?? '')
  const [issuedOn, setIssuedOn] = useState(document.issued_on ?? '')
  const [expiresOn, setExpiresOn] = useState(document.expires_on ?? '')
  const [errors, setErrors] = useState<Partial<Record<EditField, TranslationKey>>>({})
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const close = () => {
    if (!saving) onClose()
  }

  const save = async () => {
    setFormError(null)
    const found = validateWithSchema(
      equipmentDocumentFormSchema({ expiry, registration: false, other, needsFile: false }),
      { variant: '', title, issued_on: issuedOn, expires_on: expiresOn, file: false },
    ) as Partial<Record<EditField, TranslationKey>>
    setErrors(found)
    if (Object.values(found).some(Boolean)) {
      focusFirstInvalid(bodyRef.current, EDIT_ORDER, found)
      return
    }
    setSaving(true)
    try {
      const saved = await updateEquipmentDocument(document.id, {
        issuedOn: issuedOn || null,
        expiresOn: expiry === 'none' ? null : expiresOn || null,
        ...(other ? { title: title.trim() } : {}),
      })
      setSaving(false)
      onSaved(saved)
    } catch (error) {
      setSaving(false)
      const key = equipmentDocumentMessageKey(error)
      const field = EDIT_ERROR_FIELDS[key]
      if (field) setErrors({ [field]: key })
      else setFormError(key)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      size="md"
      title={t(other ? 'eqDocTabEditTitle' : 'eqDocTabDatesTitle').replace('{name}', name)}
      description={<bdi dir="ltr">{document.file_name}</bdi>}
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-4">
        {other && (
          <Field
            name="title"
            label={t('eqDocUpTitleLabel')}
            required
            error={errors.title ? t(errors.title) : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={title}
                maxLength={EQUIPMENT_DOCUMENT_TITLE_MAX}
                disabled={saving}
                onChange={(event) => {
                  setTitle(event.target.value)
                  setErrors((now) => ({ ...now, title: undefined }))
                }}
              />
            )}
          </Field>
        )}
        <EquipmentDocumentDateFields
          expiry={expiry}
          issuedOn={issuedOn}
          expiresOn={expiresOn}
          onIssuedOn={(value) => {
            setIssuedOn(value)
            setErrors((now) => ({ ...now, issued_on: undefined, expires_on: undefined }))
          }}
          onExpiresOn={(value) => {
            setExpiresOn(value)
            setErrors((now) => ({ ...now, expires_on: undefined }))
          }}
          issuedError={errors.issued_on}
          expiresError={errors.expires_on}
          disabled={saving}
          hijriExpiry={document.variant === 'istimara'}
        />
        {formError && (
          <p role="alert" className="text-sm text-danger">
            {t(formError)}
          </p>
        )}
      </div>
    </Dialog>
  )
}

/** «تغيير النوع» of the registration: استمارة or بطاقة جمركية. */
export function EquipmentDocumentVariantDialog({
  document,
  onClose,
  onSaved,
}: {
  /** null = closed. */
  document: EquipmentDocument | null
  onClose: () => void
  onSaved: (document: EquipmentDocument) => void
}) {
  if (!document) return null
  return (
    <VariantForm key={document.id} document={document} onClose={onClose} onSaved={onSaved} />
  )
}

function VariantForm({
  document,
  onClose,
  onSaved,
}: {
  document: EquipmentDocument
  onClose: () => void
  onSaved: (document: EquipmentDocument) => void
}) {
  const { t } = useI18n()
  const [variant, setVariant] = useState<RegistrationVariant | ''>(document.variant ?? '')
  const [error, setError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  const close = () => {
    if (!saving) onClose()
  }

  const save = async () => {
    if (variant !== 'istimara' && variant !== 'customs_card') {
      setError('eqDocErrVariantRequired')
      return
    }
    if (variant === document.variant) {
      onClose()
      return
    }
    setSaving(true)
    setError(null)
    try {
      const saved = await updateEquipmentDocument(document.id, { variant })
      setSaving(false)
      onSaved(saved)
    } catch (caught) {
      setSaving(false)
      setError(equipmentDocumentMessageKey(caught))
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      size="sm"
      title={t('eqDocTabVariantTitle')}
      description={<bdi dir="ltr">{document.file_name}</bdi>}
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field
          name="variant"
          label={t('eqDocUpKind')}
          required
          error={error === 'eqDocErrVariantRequired' ? t(error) : undefined}
        >
          {(control) => (
            <RadioGroup
              id={control.id}
              aria-describedby={control['aria-describedby']}
              invalid={control.invalid}
              aria-required
              value={variant}
              disabled={saving}
              onValueChange={(value) => {
                setVariant(value as RegistrationVariant)
                setError(null)
              }}
              className="flex-row flex-wrap gap-x-6 gap-y-0"
            >
              {REGISTRATION_VARIANTS.map((option) => (
                <RadioGroupItem
                  key={option}
                  value={option}
                  label={t(REGISTRATION_VARIANT_KEYS[option])}
                />
              ))}
            </RadioGroup>
          )}
        </Field>
        <Notice tone="info" size="compact">
          {t('eqDocTabVariantHint')}
        </Notice>
        {error && error !== 'eqDocErrVariantRequired' && (
          <p role="alert" className="text-sm text-danger">
            {t(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}

/** «نسخ سابقة»: the older files of a type, newest first, to view or delete. */
export function EquipmentDocumentHistoryDialog({
  open,
  name,
  versions,
  canManage,
  busyId,
  error,
  onView,
  onDelete,
  onClose,
}: {
  open: boolean
  name: string
  versions: readonly EquipmentDocument[]
  canManage: boolean
  busyId: string | null
  error: TranslationKey | null
  onView: (document: EquipmentDocument) => void
  onDelete: (document: EquipmentDocument) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      size="md"
      title={t('eqDocTabHistoryTitle').replace('{name}', name)}
      footer={<Button onClick={onClose}>{t('close')}</Button>}
    >
      {error && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {t(error)}
        </p>
      )}
      {versions.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted">
          {t('eqDocTabHistoryEmpty')}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {versions.map((version) => (
            <li key={version.id} className="flex items-center gap-3 px-3 py-2.5">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-muted"
              >
                {isImageEquipmentDocument(version) ? (
                  <ImageIcon size={16} />
                ) : (
                  <FileText size={16} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={version.file_name}>
                  <bdi dir="ltr">{version.file_name}</bdi>
                </p>
                <p className="text-xs text-muted">
                  {t('eqDocTabUploadedOn').replace('{date}', formatDate(version.created_at))}
                  {' · '}
                  {formatDocumentSize(version.size_bytes, t)}
                  {version.expires_on && (
                    <>
                      {' · '}
                      {t('eqDocTabTo')} {formatDate(version.expires_on)}
                    </>
                  )}
                </p>
              </div>
              <IconButton
                size="sm"
                label={t('eqDocTabView')}
                title={t('eqDocTabView')}
                icon={<Eye size={15} />}
                disabled={busyId === version.id}
                onClick={() => onView(version)}
              />
              {canManage && (
                <IconButton
                  size="sm"
                  label={t('eqDocTabDelete')}
                  title={t('eqDocTabDelete')}
                  icon={<Trash2 size={15} />}
                  className="text-danger"
                  disabled={busyId === version.id}
                  onClick={() => onDelete(version)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
