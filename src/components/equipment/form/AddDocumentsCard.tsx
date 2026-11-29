'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BadgeCheck,
  CircleCheck,
  FileText,
  IdCard,
  Plus,
  ShieldCheck,
  Truck,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ErrorState,
  IconButton,
  Notice,
  SectionHeader,
  Skeleton,
} from '@/components/ui'
import { UploadEquipmentDocumentDialog } from '@/components/equipmentDocuments/UploadEquipmentDocumentDialog'
import { useI18n } from '@/i18n/I18nContext'
import {
  isSupplierUnit,
  type DocumentTypeKey,
} from '@/lib/equipmentDocuments'
import {
  equipmentDocumentMessageKey,
  fetchDocumentTypes,
  fetchTypeCategoryId,
  type DraftEquipmentDocument,
} from '@/lib/equipmentDocumentsData'
import {
  addPageDocumentRows,
  documentHintKey,
  documentReason,
  type FormDocumentRow,
  type FormDocumentType,
} from '@/lib/equipmentFormDocuments'
import type { TranslationKey } from '@/i18n/translations'

const TYPE_ICONS: Partial<Record<DocumentTypeKey, LucideIcon>> = {
  registration: Truck,
  insurance: ShieldCheck,
  periodic_inspection: CircleCheck,
  operating_card: IdCard,
  saso: BadgeCheck,
}

function iconOf(key: DocumentTypeKey | null): LucideIcon {
  if (!key) return FileText
  return TYPE_ICONS[key] ?? ShieldCheck
}

type Load<T> =
  | { status: 'loading' }
  | { status: 'failed'; key: TranslationKey }
  | { status: 'ready'; value: T }

/**
 * The documents the unit being added will need (the add page's side card):
 * the types once, the chosen type's category on every change of the type.
 */
export function useAddPageDocuments(input: {
  enabled: boolean
  type: string
  ownership: string
  registrationType: string
  drafts: ReadonlyMap<string, DraftEquipmentDocument>
}) {
  const { enabled, type, ownership, registrationType, drafts } = input
  const [types, setTypes] = useState<Load<FormDocumentType[]>>({
    status: 'loading',
  })
  const [category, setCategory] = useState<Load<string | null>>({
    status: 'ready',
    value: null,
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    setTypes({ status: 'loading' })
    fetchDocumentTypes(controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setTypes({ status: 'ready', value: rows })
      },
      (error) => {
        if (!controller.signal.aborted)
          setTypes({
            status: 'failed',
            key: equipmentDocumentMessageKey(error, 'eqDocErrLoadFailed'),
          })
      },
    )
    return () => controller.abort()
  }, [enabled, attempt])

  useEffect(() => {
    if (!enabled) return
    if (!type) {
      setCategory({ status: 'ready', value: null })
      return
    }
    let active = true
    setCategory({ status: 'loading' })
    fetchTypeCategoryId(type).then(
      (id) => {
        if (active) setCategory({ status: 'ready', value: id })
      },
      (error) => {
        if (active)
          setCategory({
            status: 'failed',
            key: equipmentDocumentMessageKey(error, 'eqDocErrLoadFailed'),
          })
      },
    )
    return () => {
      active = false
    }
  }, [enabled, type, attempt])

  const typeList = useMemo(
    () => (types.status === 'ready' ? types.value : []),
    [types],
  )
  const rows = useMemo<FormDocumentRow[]>(
    () =>
      types.status === 'ready' && category.status === 'ready'
        ? addPageDocumentRows(
            typeList,
            {
              ownership_status: ownership,
              category_id: category.value,
              registration_type: registrationType,
            },
            drafts,
          )
        : [],
    [types.status, category, typeList, ownership, registrationType, drafts],
  )
  const status: 'loading' | 'failed' | 'ready' =
    types.status === 'failed' || category.status === 'failed'
      ? 'failed'
      : types.status === 'loading' || category.status === 'loading'
        ? 'loading'
        : 'ready'
  const errorKey =
    types.status === 'failed'
      ? types.key
      : category.status === 'failed'
        ? category.key
        : null
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { status, errorKey, retry, types: typeList, rows }
}

export interface AddDocumentsCardProps {
  documents: ReturnType<typeof useAddPageDocuments>
  ownership: string
  unit: { code: string; type: string }
  /** `equipment.documents.manage`: files may be picked. */
  canPick: boolean
  others: readonly DraftEquipmentDocument[]
  onDraft: (draft: DraftEquipmentDocument) => void
  onRemove: (draft: DraftEquipmentDocument) => void
  disabled?: boolean
}

/**
 * «المستندات» of the add page (approved in Figma 2026-11-28): every document
 * this unit will need, live from its type, owner and registration; a picked
 * file waits in the browser and goes up right after the unit is saved.
 */
export function AddDocumentsCard({
  documents,
  ownership,
  unit,
  canPick,
  others,
  onDraft,
  onRemove,
  disabled,
}: AddDocumentsCardProps) {
  const { t } = useI18n()
  const [dialog, setDialog] = useState<{
    type: FormDocumentType | null
    draft: DraftEquipmentDocument | null
  } | null>(null)
  const supplier = isSupplierUnit(ownership)
  const requiredCount = documents.rows.filter((row) => row.required).length

  const description = supplier
    ? null
    : requiredCount === 0
      ? t('eqFormDocsNoneNeeded')
      : requiredCount === 1
        ? t('eqFormDocsNeededOne')
        : t('eqFormDocsNeeded').replace('{count}', String(requiredCount))

  return (
    <Card className="space-y-3 p-5 max-sm:p-4">
      <SectionHeader
        as="h2"
        title={t('eqFormDocsTitle')}
        description={documents.status === 'ready' ? description : undefined}
      />
      {supplier ? (
        <Notice tone="info" size="compact">
          {t('eqDocSupplierNotice')}
        </Notice>
      ) : documents.status === 'failed' ? (
        <ErrorState
          title={t(documents.errorKey ?? 'eqDocErrLoadFailed')}
          onRetry={documents.retry}
          className="p-4"
        />
      ) : documents.status === 'loading' ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <>
          {!canPick && (
            <p className="text-xs text-muted">{t('eqFormDocsNoManage')}</p>
          )}
          <ul className="divide-y">
            {documents.rows.map((row) => (
              <DocumentLine
                key={row.type.id}
                icon={iconOf(row.type.key)}
                name={row.type.name}
                hint={
                  row.type.key === 'registration'
                    ? t('eqFormDocHintRegistration').replace(
                        '{hint}',
                        t(documentHintKey(row.type)),
                      )
                    : t(documentHintKey(row.type))
                }
                reason={row.required ? documentReason(row.type) : null}
                draft={row.draft}
                canPick={canPick}
                disabled={disabled}
                onPick={() => setDialog({ type: row.type, draft: row.draft })}
                onRemove={row.draft ? () => onRemove(row.draft!) : undefined}
              />
            ))}
            {others.map((draft) => (
              <DocumentLine
                key={draft.key}
                icon={FileText}
                name={(draft.title ?? '').trim() || t('eqDocOther')}
                hint={t('eqFormDocHintOther')}
                reason={null}
                draft={draft}
                canPick={canPick}
                disabled={disabled}
                onPick={() => setDialog({ type: null, draft })}
                onRemove={() => onRemove(draft)}
              />
            ))}
          </ul>
          {canPick && (
            <div className="border-t pt-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => setDialog({ type: null, draft: null })}
              >
                <Plus size={14} aria-hidden="true" />
                {t('eqFormDocAddOther')}
              </Button>
            </div>
          )}
        </>
      )}
      {canPick && (
        <UploadEquipmentDocumentDialog
          open={dialog !== null}
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
          unit={{ id: null, code: unit.code, type: unit.type }}
          documentType={dialog?.type ?? null}
          mode="draft"
          draft={dialog?.draft ?? null}
          onDraft={(draft) => {
            onDraft(draft)
            setDialog(null)
          }}
        />
      )}
    </Card>
  )
}

function DocumentLine({
  icon: Icon,
  name,
  hint,
  reason,
  draft,
  canPick,
  disabled,
  onPick,
  onRemove,
}: {
  icon: LucideIcon
  name: string
  hint: string
  reason: ReturnType<typeof documentReason>
  draft: DraftEquipmentDocument | null
  canPick: boolean
  disabled?: boolean
  onPick: () => void
  onRemove?: () => void
}) {
  const { t } = useI18n()
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span
        aria-hidden="true"
        className={
          draft
            ? 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--success-soft)] text-success'
            : 'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface text-muted'
        }
      >
        <Icon size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold">{name}</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
          {draft ? (
            <>
              <span className="min-w-0 truncate" dir="auto" title={draft.file.name}>
                {draft.file.name}
              </span>
              <span className="text-success">{t('eqFormDocPicked')}</span>
            </>
          ) : (
            <span>{hint}</span>
          )}
          {reason && (
            <Badge size="sm" tone={reason.tone}>
              {reason.names === null
                ? t(reason.key)
                : t(reason.key).replace('{names}', reason.names)}
            </Badge>
          )}
        </div>
      </div>
      {canPick && (
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="outline" size="sm" disabled={disabled} onClick={onPick}>
            {draft ? (
              t('eqFormDocChange')
            ) : (
              <>
                <Plus size={14} aria-hidden="true" />
                {t('eqFormDocPick')}
              </>
            )}
          </Button>
          {draft && onRemove && (
            <IconButton
              size="sm"
              label={t('eqFormDocRemove')}
              icon={<X size={14} aria-hidden="true" />}
              disabled={disabled}
              onClick={onRemove}
            />
          )}
        </div>
      )}
    </li>
  )
}

