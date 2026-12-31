'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { FilePlus2, Files, Plus } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Skeleton,
  useConfirm,
  useToast,
} from '@/components/ui'
import { usePermissions } from '@/auth/PermissionsContext'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENT_CONDITION_SHORT_KEYS,
  DOCUMENT_STATE_KEYS,
  DOCUMENT_STATE_RANK,
  EQUIPMENT_DOCUMENTS_VIEW,
  daysBetween,
  documentState,
  groupUnitDocuments,
  isSupplierUnit,
  type DocumentRequirementRow,
  type DocumentState,
  type EquipmentCategory,
  type EquipmentDocument,
  type EquipmentDocumentType,
} from '@/lib/equipmentDocuments'
import {
  deleteEquipmentDocument,
  equipmentDocumentMessageKey,
  fetchDocumentTypes,
  fetchEquipmentCategories,
  fetchRequirements,
  fetchTypeCategoryId,
  fetchUnitDocuments,
} from '@/lib/equipmentDocumentsData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  EquipmentDocumentEditDialog,
  EquipmentDocumentVariantDialog,
} from './EquipmentDocumentDialogs'
import {
  EquipmentDocumentRow,
  toneStyle,
  type EquipmentDocumentTabRow,
} from './EquipmentDocumentRow'
import { useEquipmentDocumentViewer } from './EquipmentDocumentViewer'
import {
  UploadEquipmentDocumentDialog,
  type UploadEquipmentDocumentDialogProps,
} from './UploadEquipmentDocumentDialog'

/**
 * The documents tab of the unit page (approved in Figma 2026-11-28, «المعدات /
 * صفحة المعدة / المستندات»).
 */
export interface EquipmentDocumentsTabProps {
  equipmentId: string
  code: string
  /** The unit's equipment type name (the dialogs show «A205 · CRANE 50 TON»). */
  type: string
  ownershipStatus: string | null
  /** Holds equipment.documents.manage (upload, renew, dates, delete). */
  canManage: boolean
  /** After any change (the page refreshes its counts). */
  onChanged?: () => void
}

interface TabData {
  requirements: DocumentRequirementRow[]
  files: EquipmentDocument[]
  types: EquipmentDocumentType[]
  categoryId: string | null
  categories: EquipmentCategory[]
}

type UploadTarget = {
  documentType: UploadEquipmentDocumentDialogProps['documentType']
  current: EquipmentDocument | null
}

/** The four count cards, in their order (worst first, as the rows). */
const COUNT_STATES: readonly DocumentState[] = ['expired', 'expiring', 'missing', 'valid']
const COUNT_TONE: Readonly<Record<DocumentState, 'danger' | 'warning' | 'neutral' | 'success'>> = {
  expired: 'danger',
  expiring: 'warning',
  missing: 'neutral',
  valid: 'success',
}

/** «مستند واحد» / «مستندين» / «3 مستندات» / «11 مستندا». */
export function documentCountWords(
  t: (key: TranslationKey) => string,
  count: number,
): string {
  if (count === 1) return t('eqDocTabCountOne')
  if (count === 2) return t('eqDocTabCountTwo')
  const key: TranslationKey = count >= 3 && count <= 10 ? 'eqDocTabCountFew' : 'eqDocTabCountMany'
  return t(key).replace('{count}', String(count))
}

/** Worst first: expired, expiring, missing, valid; then the type's order. */
export function sortRequirementsWorstFirst<
  T extends Pick<DocumentRequirementRow, 'state' | 'position'>,
>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      DOCUMENT_STATE_RANK[a.state] - DOCUMENT_STATE_RANK[b.state] || a.position - b.position,
  )
}

/**
 * «المستندات» of a unit: four light count cards, the documents the unit
 * needs worst first (expired, expiring, missing, valid), then «مستندات اخرى»
 * (the optional types with a file and the named documents). Read with
 * equipment.documents.view; every write needs canManage (the database
 * decides). A unit of «مالك اخر» has no documents.
 */
export function EquipmentDocumentsTab({
  equipmentId,
  code,
  type,
  ownershipStatus,
  canManage,
  onChanged,
}: EquipmentDocumentsTabProps) {
  const { t } = useI18n()
  const { can } = usePermissions()
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const canView = can(EQUIPMENT_DOCUMENTS_VIEW)
  const supplier = isSupplierUnit(ownershipStatus)

  const [data, setData] = useState<TabData | null>(null)
  const [loadError, setLoadError] = useState<TranslationKey | null>(null)
  const [actionError, setActionError] = useState<TranslationKey | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [upload, setUpload] = useState<UploadTarget | null>(null)
  const [editing, setEditing] = useState<{ row: EquipmentDocumentTabRow; file: EquipmentDocument } | null>(null)
  const [variantOf, setVariantOf] = useState<EquipmentDocument | null>(null)
  const viewer = useEquipmentDocumentViewer(setActionError)
  const today = saudiDateKey()

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoadError(null)
      try {
        const [requirements, files, types, categoryId, categories] = await Promise.all([
          fetchRequirements([equipmentId], signal),
          fetchUnitDocuments(equipmentId, signal),
          fetchDocumentTypes(signal),
          // The category only names the line above the list: never fatal.
          type ? fetchTypeCategoryId(type).catch(() => null) : Promise.resolve(null),
          fetchEquipmentCategories(signal).catch(() => [] as EquipmentCategory[]),
        ])
        if (signal?.aborted) return
        setData({ requirements, files, types, categoryId, categories })
      } catch (error) {
        if (signal?.aborted) return
        setLoadError(equipmentDocumentMessageKey(error, 'eqDocErrLoadFailed'))
      }
    },
    [equipmentId, type],
  )

  useEffect(() => {
    if (!canView || supplier) return
    const controller = new AbortController()
    setData(null)
    void load(controller.signal)
    return () => controller.abort()
  }, [canView, supplier, load])

  const changed = useCallback(async () => {
    await load()
    onChanged?.()
  }, [load, onChanged])

  const view = useMemo(() => {
    if (!data) return null
    const { current, history, other } = groupUnitDocuments(data.files)
    const typesById = new Map(data.types.map((row) => [row.id, row]))
    const filesById = new Map(data.files.map((file) => [file.id, file]))
    // The categories read in English in both languages (owner 2026-11-29,
    // as on Settings › «انواع المستندات»).
    const categoriesById = new Map(data.categories.map((row) => [row.id, row]))
    const category = data.categoryId ? (categoriesById.get(data.categoryId) ?? null) : null
    const categoryName = category ? category.name_en : null
    const typeCategoryNames = (type: EquipmentDocumentType | undefined) =>
      type
        ? type.category_ids
            .map((id, index) => categoriesById.get(id)?.name_en ?? type.category_names[index])
            .filter(Boolean)
            .join(', ')
        : ''

    const reasonOf = (row: DocumentRequirementRow): EquipmentDocumentTabRow['reason'] => {
      if (row.requirement === 'categories') {
        const names = categoryName ?? typeCategoryNames(typesById.get(row.document_type_id))
        return names
          ? { text: t('eqDocCategoryLabel').replace('{names}', names), tone: 'info' }
          : null
      }
      if (row.requirement === 'condition' && row.condition)
        return { text: t(DOCUMENT_CONDITION_SHORT_KEYS[row.condition]), tone: 'warning' }
      return null
    }

    const required: EquipmentDocumentTabRow[] = sortRequirementsWorstFirst(data.requirements).map(
      (row) => ({
        key: row.document_type_id,
        typeId: row.document_type_id,
        typeKey: row.document_type_key,
        name: row.document_type_name,
        expiry: row.expiry,
        state: row.state,
        daysLeft: row.days_left,
        file:
          (row.document_id ? filesById.get(row.document_id) : undefined) ??
          current.get(row.document_type_id) ??
          null,
        olderLeft: history.has(row.document_type_id),
        reason: reasonOf(row),
        optional: false,
      }),
    )

    const requiredIds = new Set(data.requirements.map((row) => row.document_type_id))
    const loose = (file: EquipmentDocument) => ({
      state: file.expires_on ? documentState(file, today) : ('uploaded' as const),
      daysLeft: file.expires_on ? daysBetween(today, file.expires_on) : null,
    })
    const others: EquipmentDocumentTabRow[] = [
      ...data.types
        .filter((row) => !requiredIds.has(row.id) && current.has(row.id))
        .map((row) => {
          const file = current.get(row.id)!
          return {
            key: row.id,
            typeId: row.id,
            typeKey: row.key,
            name: row.name,
            expiry: row.expiry,
            ...loose(file),
            file,
            olderLeft: history.has(row.id),
            reason: null,
            optional: row.requirement === 'optional',
          }
        }),
      ...other.map((file) => ({
        key: file.id,
        typeId: null,
        typeKey: null,
        name: file.title ?? t('eqDocUpOtherName'),
        expiry: 'optional' as const,
        ...loose(file),
        file,
        olderLeft: false,
        reason: null,
        optional: false,
      })),
    ]

    const counts: Record<DocumentState, number> = { expired: 0, expiring: 0, missing: 0, valid: 0 }
    for (const row of data.requirements) counts[row.state] += 1
    // «مستندات اخرى» count too (owner 2026-11-29, «وفي الاحصاءات»): a file
    // without an expiry is «ساري».
    for (const row of others) counts[row.state === 'uploaded' ? 'valid' : row.state] += 1

    const addable = data.types.filter(
      (row) => row.requirement === 'optional' && !current.has(row.id),
    )
    return { required, others, counts, addable, categoryName }
  }, [data, t, today])

  if (!canView) return null

  if (supplier)
    return (
      <EmptyState
        icon={<Files size={28} />}
        title={t('eqDocSupplierNotice')}
      />
    )

  if (loadError)
    return <ErrorState description={t(loadError)} onRetry={() => void load()} />

  if (!view)
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {COUNT_STATES.map((state) => (
            <Skeleton key={state} className="h-14 rounded-xl" />
          ))}
        </div>
        <div className="space-y-2 rounded-xl border p-4">
          <Skeleton variant="text" className="w-48" />
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} className="h-16 rounded-xl" />
          ))}
        </div>
      </div>
    )

  const openUpload = (row: EquipmentDocumentTabRow) =>
    setUpload({
      documentType: row.typeId
        ? {
            id: row.typeId,
            key: row.typeKey,
            name: row.name,
            expiry: row.expiry,
            max_file_bytes: data?.types.find((type) => type.id === row.typeId)
              ?.max_file_bytes,
          }
        : null,
      current: row.file,
    })

  const remove = async (row: EquipmentDocumentTabRow, file: EquipmentDocument) => {
    setActionError(null)
    const description: TranslationKey =
      row.typeId === null
        ? 'eqDocTabDeleteOther'
        : row.olderLeft
          ? 'eqDocTabDeleteOlderLeft'
          : 'eqDocTabDeleteLast'
    const ok = await confirm({
      title: t('eqDocTabDeleteTitle').replace('{name}', row.name),
      description: t(description),
      confirmLabel: t('eqDocTabDelete'),
      tone: 'danger',
    })
    if (!ok) return
    setBusyId(file.id)
    try {
      await deleteEquipmentDocument(file)
      toast({ title: t('eqDocTabDeletedToast').replace('{name}', row.name), tone: 'success' })
      await changed()
    } catch (error) {
      setActionError(equipmentDocumentMessageKey(error))
    }
    setBusyId(null)
  }

  const rowProps = (row: EquipmentDocumentTabRow) => ({
    row,
    today,
    canManage,
    busy: !!row.file && (busyId === row.file.id || viewer.opening === row.file.id),
    onUpload: () => openUpload(row),
    onView: () => {
      setActionError(null)
      if (row.file) void viewer.view(row.file)
    },
    onEdit: () => {
      if (row.file) setEditing({ row, file: row.file })
    },
    onDelete: () => {
      if (row.file) void remove(row, row.file)
    },
    onChangeVariant: () => setVariantOf(row.file),
  })

  const line = t('eqDocTabRequiredLine')
    .replace('{type}', type)
    .replace(
      '{category}',
      view.categoryName ? t('eqDocTabCategoryPart').replace('{name}', view.categoryName) : '',
    )
    .replace('{count}', documentCountWords(t, view.required.length))

  return (
    <div className="space-y-4">
      <div
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
        role="group"
        aria-label={t('eqDocTabCountsLabel')}
      >
        {COUNT_STATES.map((state) => {
          const tone = COUNT_TONE[state]
          return (
            <div
              key={state}
              style={toneStyle(tone)}
              className={
                tone === 'neutral'
                  ? 'flex items-center justify-between rounded-xl bg-surface-hover px-4 py-3 text-muted'
                  : 'flex items-center justify-between rounded-xl px-4 py-3'
              }
            >
              <span className="flex items-center gap-1.5 text-sm">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'currentColor' }}
                />
                {t(DOCUMENT_STATE_KEYS[state])}
              </span>
              <span className="text-lg font-semibold tabular-nums">{view.counts[state]}</span>
            </div>
          )
        })}
      </div>

      <section className="rounded-xl border bg-bg p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{t('eqDocTabRequiredTitle')}</h2>
            <p className="mt-0.5 text-xs text-muted">
              {view.required.length > 0 ? line : t('eqDocTabNoneRequired')}
            </p>
          </div>
          {canManage && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" icon={<Plus size={14} aria-hidden="true" />}>
                  {t('eqDocTabAddOther')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {view.addable.map((row) => (
                  <DropdownMenuItem
                    key={row.id}
                    icon={<FilePlus2 size={15} />}
                    onSelect={() =>
                      setUpload({
                        documentType: row,
                        current: null,
                      })
                    }
                  >
                    {row.name}
                  </DropdownMenuItem>
                ))}
                {view.addable.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem
                  icon={<Plus size={15} />}
                  onSelect={() => setUpload({ documentType: null, current: null })}
                >
                  {t('eqDocTabAddNamed')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {actionError && (
          <p role="alert" className="mb-3 text-sm text-danger">
            {t(actionError)}
          </p>
        )}

        <div className="space-y-2">
          {view.required.map((row) => (
            <EquipmentDocumentRow key={row.key} {...rowProps(row)} />
          ))}
        </div>

        {view.others.length > 0 && (
          <div className="mt-4 border-t pt-4">
            <h3 className="mb-2 text-sm font-semibold">{t('eqDocOther')}</h3>
            <div className="space-y-2">
              {view.others.map((row) => (
                <EquipmentDocumentRow key={row.key} {...rowProps(row)} />
              ))}
            </div>
          </div>
        )}
      </section>

      <UploadEquipmentDocumentDialog
        open={upload !== null}
        onOpenChange={(open) => {
          if (!open) setUpload(null)
        }}
        unit={{ id: equipmentId, code, type }}
        documentType={upload?.documentType ?? null}
        mode="upload"
        current={upload?.current ?? null}
        onUploaded={(document) => {
          const name =
            upload?.documentType?.name ?? document.title ?? t('eqDocUpOtherName')
          if (upload?.current && document.olderLeft > 0)
            toast({ title: t('eqDocUpOldNotRemoved').replace('{name}', name), tone: 'warning' })
          else
            toast({ title: t('eqDocTabUploadedToast').replace('{name}', name), tone: 'success' })
          void changed()
        }}
      />
      <EquipmentDocumentEditDialog
        document={editing?.file ?? null}
        name={editing?.row.name ?? ''}
        expiry={editing?.row.expiry ?? 'optional'}
        onClose={() => setEditing(null)}
        onSaved={(document) => {
          const name = editing?.row.typeId === null ? (document.title ?? '') : (editing?.row.name ?? '')
          setEditing(null)
          toast({ title: t('eqDocTabSavedToast').replace('{name}', name), tone: 'success' })
          void changed()
        }}
      />
      <EquipmentDocumentVariantDialog
        document={variantOf}
        onClose={() => setVariantOf(null)}
        onSaved={() => {
          setVariantOf(null)
          void changed()
        }}
      />
      {viewer.lightbox}
      {confirmDialog}
    </div>
  )
}
