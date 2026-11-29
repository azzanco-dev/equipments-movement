'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Button,
  Card,
  Dialog,
  ErrorState,
  Notice,
  PageHeader,
  Skeleton,
  useConfirm,
} from '@/components/ui'
import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import { useTabTitle } from '@/components/TabTitle'
import {
  CODE_REASON_FIELD,
  EquipmentFormCards,
  TRACKER_FIELD,
} from '@/components/equipment/form/EquipmentFormCards'
import {
  AddDocumentsCard,
  useAddPageDocuments,
} from '@/components/equipment/form/AddDocumentsCard'
import { UnitNowCard } from '@/components/equipment/form/UnitNowCard'
import { useTrackerLink } from '@/components/equipment/form/useTrackerLink'
import { usePermissions } from '@/auth/PermissionsContext'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { equipmentFormActions } from '@/lib/actionPermissions'
import {
  EMPTY_EQUIPMENT_FORM,
  EQUIPMENT_FIELD_ORDER,
  buildEquipmentPagePayload,
  equipmentFormValues,
  genQrValue,
  validateEquipmentForm,
  type EquipmentFormValues,
} from '@/lib/equipmentForm'
import {
  equipmentSaveOutcome,
  fetchEquipmentForEdit,
  saveEquipmentRecord,
  trackerFields,
} from '@/lib/equipmentFormData'
import {
  draftDocumentName,
  draftsToUpload,
} from '@/lib/equipmentFormDocuments'
import {
  EQUIPMENT_DOCUMENTS_MANAGE,
  EQUIPMENT_DOCUMENTS_VIEW,
} from '@/lib/equipmentDocuments'
import {
  uploadDraftEquipmentDocuments,
  type DraftEquipmentDocument,
} from '@/lib/equipmentDocumentsData'
import {
  isEquipmentCodeChanged,
  ownerSuggestedByNewCode,
} from '@/lib/equipmentCodeHistory'
import { changedFields } from '@/lib/formChanges'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  type FieldErrors,
} from '@/lib/formValidation'
import type { Equipment } from '@/lib/types'

/**
 * The equipment ADD and EDIT pages (/equipment/new, /equipment/:id/edit),
 * approved in Figma 2026-11-28. They replaced EquipmentFormDialog and keep
 * every rule it had (validation, the owner suggested by the code, the plate
 * or chassis identification, the supplier only for «مالك اخر», the asset
 * status with «منتهية», the QR value, the Afaqy unit for its gate, the code
 * change through `admin_change_equipment_code` with its reason, the database
 * error mapping). The project and the three dates are no longer shown
 * («المكان يجي من الحركات، والتواريخ من المستندات»): an edit keeps them.
 */
export interface EquipmentFormPageProps {
  /** null = a new unit. */
  equipmentId: string | null
  onBack: () => void
  /** After a save: the unit's id (the page then opens it). */
  onSaved: (id: string) => void
}

type RecordState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'missing' }
  | { status: 'ready'; equipment: Equipment | null }

const MAIN_GRID =
  'grid items-start gap-4 xl:grid-cols-[minmax(0,744px)_376px]'

export function EquipmentFormPage({
  equipmentId,
  onBack,
  onSaved,
}: EquipmentFormPageProps) {
  const { t, lang } = useI18n()
  const permissions = usePermissions()
  const formActions = equipmentFormActions(permissions)
  const canLinkTracker = formActions.trackerLink
  const canChangeCode = formActions.changeCode
  const canViewDocs =
    permissions.can(EQUIPMENT_DOCUMENTS_VIEW) ||
    permissions.can(EQUIPMENT_DOCUMENTS_MANAGE)
  const canManageDocs = permissions.can(EQUIPMENT_DOCUMENTS_MANAGE)
  const isNew = equipmentId === null
  const { confirm, confirmDialog } = useConfirm()

  const [record, setRecord] = useState<RecordState>(
    isNew ? { status: 'ready', equipment: null } : { status: 'loading' },
  )
  const [attempt, setAttempt] = useState(0)
  const [initial, setInitial] = useState<EquipmentFormValues>(() => ({
    ...EMPTY_EQUIPMENT_FORM,
    qr_value: genQrValue(),
  }))
  const [form, setForm] = useState<EquipmentFormValues>(initial)
  const [lessorOption, setLessorOption] =
    useState<AsyncSearchSelectOption | null>(null)
  const [errors, setErrors] = useState<FieldErrors<EquipmentFormValues>>({})
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [codeReason, setCodeReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState<{
    done: number
    total: number
  } | null>(null)
  const [drafts, setDrafts] = useState<Map<string, DraftEquipmentDocument>>(
    () => new Map(),
  )
  const [others, setOthers] = useState<DraftEquipmentDocument[]>([])
  const [savedWithFailures, setSavedWithFailures] = useState<{
    id: string
    names: string[]
  } | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const equipment = record.status === 'ready' ? record.equipment : null
  useTabTitle(equipment?.code)

  // The unit to edit.
  useEffect(() => {
    if (!equipmentId) return
    const controller = new AbortController()
    setRecord({ status: 'loading' })
    fetchEquipmentForEdit(equipmentId, controller.signal).then(
      (row) => {
        if (controller.signal.aborted) return
        if (!row) return setRecord({ status: 'missing' })
        const values = equipmentFormValues(row)
        setInitial(values)
        setForm(values)
        setLessorOption(
          row.lessor ? { value: row.lessor.id, label: row.lessor.name } : null,
        )
        setErrors({})
        setFormError(null)
        setCodeReason('')
        setRecord({ status: 'ready', equipment: row })
      },
      () => {
        if (!controller.signal.aborted) setRecord({ status: 'failed' })
      },
    )
    return () => controller.abort()
  }, [equipmentId, attempt])

  const tracker = useTrackerLink(
    canLinkTracker && record.status === 'ready',
    equipment?.id ?? null,
  )

  const documents = useAddPageDocuments({
    enabled: isNew && canViewDocs,
    type: form.type,
    ownership: form.ownership_status,
    registrationType: form.registration_type,
    drafts,
  })

  // Editing only: a real code change (not case or spaces) keeps the same
  // equipment and records the previous code in the history (0114).
  const codeChanged =
    equipment !== null && isEquipmentCodeChanged(equipment.code, form.code)
  const codeLocked = equipment !== null && !canChangeCode
  const suggestedOwner =
    equipment && codeChanged
      ? ownerSuggestedByNewCode(equipment.ownership_status, form.code)
      : null

  // The supplier form's way (owner 2026-11-05): on an EDIT the changed
  // fields are coloured, counted in the bar, and leaving asks first; a new
  // unit asks only when files were picked.
  const changed = useMemo(() => {
    if (!equipment) return new Set<string>()
    const set = new Set<string>(changedFields(initial, form))
    if (codeChanged && codeReason.trim()) set.add(CODE_REASON_FIELD)
    if (tracker.changed) set.add(TRACKER_FIELD)
    return set
  }, [equipment, initial, form, codeChanged, codeReason, tracker.changed])
  const draftCount = drafts.size + others.length
  const dirty = equipment ? changed.size > 0 : draftCount > 0
  const busy = saving || uploading !== null

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const confirmLeave = useCallback(async () => {
    // A save under way finishes on this page.
    if (busy) return false
    return (
      !dirty ||
      confirm({
        title: t('unsavedChanges'),
        description: t('dialogDescUnsavedChanges'),
        tone: 'danger',
      })
    )
  }, [busy, dirty, confirm, t])
  const leave = async () => {
    if (await confirmLeave()) onBack()
  }

  const clearErrors = useCallback(
    (...fields: (keyof EquipmentFormValues)[]) => {
      setErrors((current) => clearFieldErrors(current, fields))
      setFormError(null)
    },
    [],
  )

  const putDraft = (draft: DraftEquipmentDocument) => {
    if (draft.documentTypeId) {
      const typeId = draft.documentTypeId
      setDrafts((current) => new Map(current).set(typeId, draft))
    } else
      setOthers((current) =>
        current.some((item) => item.key === draft.key)
          ? current.map((item) => (item.key === draft.key ? draft : item))
          : [...current, draft],
      )
  }
  const removeDraft = (draft: DraftEquipmentDocument) => {
    if (draft.documentTypeId) {
      const typeId = draft.documentTypeId
      setDrafts((current) => {
        const next = new Map(current)
        next.delete(typeId)
        return next
      })
    } else setOthers((current) => current.filter((item) => item.key !== draft.key))
  }

  const handleSave = async () => {
    if (busy) return
    const invalid = validateEquipmentForm(form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setFormError(null)
      focusFirstError(invalid, EQUIPMENT_FIELD_ORDER, { root: bodyRef.current })
      return
    }
    setSaving(true)
    setFormError(null)
    tracker.setError(null)
    let savedId: string
    try {
      const payload = {
        ...buildEquipmentPagePayload(form, !equipment),
        ...(canLinkTracker
          ? trackerFields(tracker.link, tracker.unitId, tracker.option?.label)
          : {}),
      }
      savedId = await saveEquipmentRecord({
        equipmentId: equipment?.id ?? null,
        payload,
        codeChange:
          equipment && codeChanged
            ? { code: form.code.trim(), reason: codeReason }
            : null,
      })
    } catch (failure) {
      console.error(failure)
      const outcome = equipmentSaveOutcome(failure, !!equipment)
      if (outcome.kind === 'codeSavedPartially') {
        // The code is saved: it is the stored code from now on.
        const code = form.code.trim()
        setFormError('equipmentCodeSavedPartially')
        setInitial((current) => ({ ...current, code }))
        setForm((current) => ({ ...current, code }))
        setCodeReason('')
        setRecord((current) =>
          current.status === 'ready' && current.equipment
            ? { status: 'ready', equipment: { ...current.equipment, code } }
            : current,
        )
      } else if (outcome.kind === 'tracker')
        tracker.setError(t('afaqyTrackerUnitTaken'))
      else if (outcome.kind === 'fields') {
        setErrors(outcome.errors)
        focusFirstError(outcome.errors, EQUIPMENT_FIELD_ORDER, {
          root: bodyRef.current,
        })
      } else setFormError(outcome.key)
      setSaving(false)
      return
    }

    // A new unit: the picked files go up one by one; a failed file never
    // undoes the unit.
    const uploads =
      !equipment && canManageDocs
        ? draftsToUpload(documents.rows, others, form.ownership_status)
        : []
    if (uploads.length > 0) {
      setUploading({ done: 0, total: uploads.length })
      const result = await uploadDraftEquipmentDocuments(
        savedId,
        uploads,
        (done) => setUploading({ done, total: uploads.length }),
      )
      setUploading(null)
      if (result.failed.length > 0) {
        setSaving(false)
        setSavedWithFailures({
          id: savedId,
          names: result.failed.map(
            ({ draft }) =>
              draftDocumentName(draft, documents.types) || draft.file.name,
          ),
        })
        return
      }
    }
    tracker.markSaved()
    onSaved(savedId)
  }

  const title = isNew
    ? t('equipmentNewTitle')
    : `${t('equipmentEditTitle')} ${equipment?.code ?? ''}`.trim()

  let content
  if (record.status === 'loading')
    content = (
      <div className={MAIN_GRID} aria-busy="true">
        <div className="space-y-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-40 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    )
  else if (record.status === 'failed')
    content = (
      <ErrorState
        title={t('equipmentLoadError')}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    )
  else if (record.status === 'missing')
    content = <ErrorState title={t('eqFormNotFound')} />
  else
    content = (
      <>
        <div className={MAIN_GRID}>
          <div ref={bodyRef} className="min-w-0 space-y-4">
            {formError && <Notice tone="danger">{t(formError)}</Notice>}
            <EquipmentFormCards
              form={form}
              setForm={setForm}
              errors={errors}
              clearErrors={clearErrors}
              changed={changed}
              isEdit={!!equipment}
              storedCode={equipment?.code ?? null}
              codeLocked={codeLocked}
              codeChanged={codeChanged}
              suggestedOwner={suggestedOwner}
              codeReason={codeReason}
              onCodeReason={setCodeReason}
              lessorOption={lessorOption}
              setLessorOption={setLessorOption}
              tracker={canLinkTracker ? tracker : null}
            />
          </div>
          <aside className="min-w-0 space-y-4 xl:sticky xl:top-20">
            {equipment ? (
              <UnitNowCard
                equipmentId={equipment.id}
                ownership={equipment.ownership_status}
                assetStatus={equipment.status}
                showDocuments={canViewDocs}
                confirmLeave={confirmLeave}
              />
            ) : canViewDocs ? (
              <AddDocumentsCard
                documents={documents}
                ownership={form.ownership_status}
                unit={{ code: form.code.trim(), type: form.type }}
                canPick={canManageDocs}
                others={others}
                onDraft={putDraft}
                onRemove={removeDraft}
                disabled={busy}
              />
            ) : null}
          </aside>
        </div>

        <div
          className="sticky bottom-0 z-10 max-w-[1136px] pb-3 pt-1"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <Card className="flex flex-wrap items-center gap-3 p-3 shadow-sm">
            {uploading ? (
              <span
                role="status"
                className="text-sm font-medium text-[var(--info)]"
              >
                {t('partyDocUploadingProgress')
                  .replace(
                    '{done}',
                    String(Math.min(uploading.done + 1, uploading.total)),
                  )
                  .replace('{total}', String(uploading.total))}
              </span>
            ) : equipment && dirty ? (
              <span
                role="status"
                className="flex items-center gap-2 text-sm font-medium text-[var(--warning)]"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--warning)]"
                />
                {t('unsavedFieldsCount').replace(
                  '{count}',
                  String(changed.size),
                )}
              </span>
            ) : null}
            <div className="ms-auto flex gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void leave()}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!!equipment && !dirty}
                onClick={() => void handleSave()}
              >
                {equipment ? t('saveChanges') : t('eqFormSaveNew')}
              </Button>
            </div>
          </Card>
        </div>
      </>
    )

  return (
    <div className="max-w-[1136px] space-y-4">
      <PageHeader
        title={title}
        description={isNew ? t('eqFormNewDesc') : undefined}
        onBack={() => void leave()}
        confirmLeave={confirmLeave}
      />
      {content}
      <Dialog
        open={savedWithFailures !== null}
        onOpenChange={(open) => {
          if (!open && savedWithFailures) onSaved(savedWithFailures.id)
        }}
        title={t('eqFormSavedTitle')}
        footer={
          <Button
            variant="primary"
            onClick={() => savedWithFailures && onSaved(savedWithFailures.id)}
          >
            {t('eqFormOpenUnit')}
          </Button>
        }
      >
        <Notice tone="warning">
          {t('eqFormSavedDocsFailed')
            .replace('{count}', String(savedWithFailures?.names.length ?? 0))
            .replace(
              '{names}',
              (savedWithFailures?.names ?? []).join(lang === 'ar' ? '، ' : ', '),
            )}
        </Notice>
      </Dialog>
      {confirmDialog}
    </div>
  )
}
