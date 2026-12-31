'use client'

import { useRef, useState, type DragEvent } from 'react'
import { CheckCircle2, UploadCloud } from 'lucide-react'
import {
  Button,
  Dialog,
  Field,
  Input,
  RadioGroup,
  RadioGroupItem,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  EQUIPMENT_DOCUMENT_ACCEPT,
  EQUIPMENT_DOCUMENT_TITLE_MAX,
  REGISTRATION_VARIANTS,
  REGISTRATION_VARIANT_KEYS,
  documentExpiryFor,
  equipmentDocumentFileError,
  equipmentDocumentLimitText,
  equipmentDocumentMaxBytes,
  type DocumentExpiry,
  type EquipmentDocument,
  type EquipmentDocumentType,
  type RegistrationVariant,
} from '@/lib/equipmentDocuments'
import {
  equipmentDocumentMessageKey,
  uploadEquipmentDocument,
  type DraftEquipmentDocument,
  type UploadedEquipmentDocument,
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

/**
 * Upload (or renew) one document of a unit (approved in Figma: the upload
 * dialog of «المعدات / المستندات», on the nine documents of 2026-11-28; the
 * registration's kind is استمارة / بطاقة جمركية only and there is no
 * document number).
 */
export interface UploadEquipmentDocumentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The unit (id null in draft mode: the unit is not saved yet). */
  unit: { id: string | null; code: string; type: string }
  /** The type to upload; null = an «other» document (the dialog asks its name). */
  documentType:
    | (Pick<EquipmentDocumentType, 'id' | 'key' | 'name' | 'expiry'> &
        Partial<Pick<EquipmentDocumentType, 'max_file_bytes'>>)
    | null
  /**
   * upload: the file goes up at once (uploadEquipmentDocument).
   * draft:  nothing is sent; onDraft receives the picked file and its facts
   *         (the add page uploads them after the unit is saved).
   */
  mode: 'upload' | 'draft'
  /** A renewal / replacement: the current file of the type (pre-fills the kind). */
  current?: Pick<EquipmentDocument, 'variant' | 'issued_on' | 'expires_on'> | null
  /** A draft being changed (draft mode): its values pre-fill the form. */
  draft?: DraftEquipmentDocument | null
  onUploaded?: (document: UploadedEquipmentDocument) => void
  onDraft?: (draft: DraftEquipmentDocument) => void
}

type FormField = 'variant' | 'title' | 'issued_on' | 'expires_on' | 'file'
const FIELD_ORDER: readonly FormField[] = [
  'variant',
  'title',
  'expires_on',
  'issued_on',
  'file',
]

/** The field a refused save belongs to (the rest is a form message). */
const ERROR_FIELDS: Partial<Record<TranslationKey, FormField>> = {
  eqDocErrVariantRequired: 'variant',
  eqDocErrTitle: 'title',
  eqDocErrExpiryRequired: 'expires_on',
  eqDocErrExpiryNotAllowed: 'expires_on',
  eqDocErrDates: 'expires_on',
  eqDocErrFileType: 'file',
  eqDocErrFileTooLarge: 'file',
  eqDocErrFileStorageLimit: 'file',
}

export function UploadEquipmentDocumentDialog(
  props: UploadEquipmentDocumentDialogProps,
) {
  // Mounted only while open, so every opening starts from its own values.
  if (!props.open) return null
  return <UploadForm {...props} />
}

function UploadForm({
  onOpenChange,
  unit,
  documentType,
  mode,
  current,
  draft,
  onUploaded,
  onDraft,
}: UploadEquipmentDocumentDialogProps) {
  const { t } = useI18n()
  const other = documentType === null
  const registration = documentType?.key === 'registration'
  const typeExpiry: DocumentExpiry = documentType?.expiry ?? 'optional'
  // The size limit is the type's own (0313); null = none.
  const maxBytes = equipmentDocumentMaxBytes(documentType)
  const limitText = equipmentDocumentLimitText(maxBytes)
  const name = documentType?.name ?? draft?.title ?? t('eqDocUpOtherName')

  const [variant, setVariant] = useState<RegistrationVariant | ''>(
    draft?.variant ?? current?.variant ?? '',
  )
  // The registration shows its dates and file once its kind is picked.
  const kindPicked = !registration || variant !== ''
  // A customs card's expiry is optional (0221).
  const expiry = documentExpiryFor(typeExpiry, registration ? variant : null)
  const [title, setTitle] = useState(draft?.title ?? '')
  const [issuedOn, setIssuedOn] = useState(draft?.issuedOn ?? '')
  const [expiresOn, setExpiresOn] = useState(
    typeExpiry === 'none' ? '' : (draft?.expiresOn ?? ''),
  )
  const [file, setFile] = useState<File | null>(draft?.file ?? null)
  const [errors, setErrors] = useState<Partial<Record<FormField, TranslationKey>>>({})
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const [dragging, setDragging] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const clear = (field: FormField) => {
    setFormError(null)
    setErrors((now) => (now[field] ? { ...now, [field]: undefined } : now))
  }

  const pick = (picked: File | undefined) => {
    if (!picked || saving) return
    const problem = equipmentDocumentFileError(picked, maxBytes)
    setFormError(null)
    setErrors((now) => ({ ...now, file: problem ?? undefined }))
    if (!problem) setFile(picked)
  }

  const drop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    pick(event.dataTransfer.files?.[0])
  }

  const close = () => {
    if (!saving) onOpenChange(false)
  }

  const submit = async () => {
    setFormError(null)
    const found = validateWithSchema(
      equipmentDocumentFormSchema({
        expiry,
        registration,
        other,
        needsFile: true,
      }),
      {
        variant,
        title,
        issued_on: issuedOn,
        expires_on: expiresOn,
        file: file !== null,
      },
    ) as Partial<Record<FormField, TranslationKey>>
    if (errors.file && file === null) found.file = errors.file
    setErrors(found)
    if (Object.values(found).some(Boolean) || !file) {
      focusFirstInvalid(bodyRef.current, FIELD_ORDER, found)
      return
    }
    const facts = {
      documentTypeId: documentType?.id ?? null,
      title: other ? title.trim() : null,
      variant: registration ? (variant as RegistrationVariant) : null,
      issuedOn: issuedOn || null,
      expiresOn: expiry === 'none' ? null : expiresOn || null,
      file,
      maxBytes,
    }
    if (mode === 'draft') {
      onDraft?.({ key: draft?.key ?? crypto.randomUUID(), ...facts })
      onOpenChange(false)
      return
    }
    if (!unit.id) return
    setSaving(true)
    try {
      const saved = await uploadEquipmentDocument({ equipmentId: unit.id, ...facts })
      setSaving(false)
      onUploaded?.(saved)
      onOpenChange(false)
    } catch (error) {
      setSaving(false)
      const key = equipmentDocumentMessageKey(error, 'eqDocErrUploadFailed')
      const field = ERROR_FIELDS[key]
      if (field) {
        const next = { [field]: key }
        setErrors(next)
        focusFirstInvalid(bodyRef.current, FIELD_ORDER, next)
      } else setFormError(key)
    }
  }

  const renewal = !!current && !other
  const titleText = t(
    !renewal
      ? 'eqDocUpTitleUpload'
      : expiry === 'none'
        ? 'eqDocUpTitleReplace'
        : 'eqDocUpTitleRenew',
  ).replace('{name}', name)
  const lit = dragging || file !== null

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      size="md"
      title={titleText}
      description={
        <bdi dir="ltr">
          {unit.code}
          {unit.type ? ` · ${unit.type}` : ''}
        </bdi>
      }
      footer={
        <>
          <Button onClick={close} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            {mode === 'draft' ? t('eqDocUpDraftSubmit') : t('eqDocUpSubmit')}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-4">
        {registration && (
          <Field
            name="variant"
            label={t('eqDocUpKind')}
            required
            error={errors.variant ? t(errors.variant) : undefined}
          >
            {(control) => (
              <RadioGroup
                id={control.id}
                aria-describedby={control['aria-describedby']}
                invalid={control.invalid}
                aria-required
                value={variant}
                onValueChange={(value) => {
                  setVariant(value as RegistrationVariant)
                  clear('variant')
                }}
                disabled={saving}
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
        )}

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
                placeholder={t('eqDocUpTitlePlaceholder')}
                disabled={saving}
                onChange={(event) => {
                  setTitle(event.target.value)
                  clear('title')
                }}
              />
            )}
          </Field>
        )}

        {/* The registration asks its kind first: the dates and the file stay
            hidden until a kind is picked, then slide down (owner 2026-11-30). */}
        <div
          aria-hidden={!kindPicked || undefined}
          className={cn(
            'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
            kindPicked ? 'grid-rows-[1fr] opacity-100' : 'invisible !mt-0 grid-rows-[0fr] opacity-0',
          )}
        >
          {/* Clipped so the fields slide; the 4 px padding keeps focus rings whole. */}
          <div className="-m-1 min-h-0 space-y-4 overflow-hidden p-1">
            <EquipmentDocumentDateFields
              expiry={expiry}
              issuedOn={issuedOn}
              expiresOn={expiresOn}
              onIssuedOn={(value) => {
                setIssuedOn(value)
                clear('issued_on')
                clear('expires_on')
              }}
              onExpiresOn={(value) => {
                setExpiresOn(value)
                clear('expires_on')
              }}
              issuedError={errors.issued_on}
              expiresError={errors.expires_on}
              disabled={saving}
            />

            <div data-field="file" className="min-w-0">
              <span className="label">
                {t('eqDocUpFile')}
                <span aria-hidden="true" className="ms-0.5 text-danger">
                  *
                </span>
              </span>
              <label
                onDragOver={(event) => {
                  event.preventDefault()
                  if (!saving) setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={drop}
                className={cn(
                  'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed bg-surface px-4 py-6 text-center transition-colors duration-200 focus-within:border-primary',
                  lit && !errors.file && 'border-success bg-success-soft',
                  dragging && 'border-info bg-info-soft',
                  errors.file && 'border-danger',
                  saving && 'cursor-default opacity-70',
                )}
              >
                {file && !dragging ? (
                  <CheckCircle2 size={24} className="text-success" aria-hidden="true" />
                ) : (
                  <UploadCloud
                    size={24}
                    aria-hidden="true"
                    className={cn(
                      'text-muted transition-transform duration-200',
                      dragging && 'text-info motion-safe:-translate-y-1',
                    )}
                  />
                )}
                <span className="text-sm font-medium">
                  {dragging ? (
                    t('eqDocUpDrop')
                  ) : file ? (
                    <bdi dir="ltr" className="break-all">
                      {file.name}
                    </bdi>
                  ) : (
                    t('eqDocUpPick')
                  )}
                </span>
                <span className="text-xs text-muted">
                  {file && !dragging
                    ? t('eqDocUpPicked').replace('{size}', formatDocumentSize(file.size, t))
                    : maxBytes === null
                      ? t('eqDocUpNoLimit')
                      : t('eqDocUpLimits').replace('{limit}', limitText)}
                </span>
                <input
                  type="file"
                  accept={EQUIPMENT_DOCUMENT_ACCEPT}
                  className="sr-only"
                  disabled={saving}
                  aria-invalid={errors.file ? true : undefined}
                  onChange={(event) => {
                    pick(event.target.files?.[0])
                    event.target.value = ''
                  }}
                />
              </label>
              {errors.file && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {t(errors.file).replace('{limit}', limitText)}
                </p>
              )}
              {renewal && (
                <p className="mt-1.5 text-xs text-muted">{t('eqDocUpRenewHint')}</p>
              )}
            </div>
          </div>
        </div>

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {t(formError)}
          </p>
        )}
      </div>
    </Dialog>
  )
}
