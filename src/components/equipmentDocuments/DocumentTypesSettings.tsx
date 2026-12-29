import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  CircleCheck,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useListRequest } from '@/components/data-list/useListRequest'
import { DocumentTypeFormDialog } from '@/components/equipmentDocuments/DocumentTypeFormDialog'
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Notice,
  PageHeader,
  useConfirm,
  useToast,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENT_EXPIRY_KEYS,
  EQUIPMENT_DOCUMENTS_MANAGE,
  type DocumentCondition,
  type DocumentTypeKey,
  type EquipmentCategory,
  type EquipmentDocumentType,
} from '@/lib/equipmentDocuments'
import {
  deleteDocumentType,
  equipmentDocumentMessageKey,
  fetchDocumentTypes,
  fetchEquipmentCategories,
} from '@/lib/equipmentDocumentsData'

/** The condition as the table names it (shorter than the dialog's). */
export const DOCUMENT_TYPE_CONDITION_TABLE_KEYS: Readonly<
  Record<DocumentCondition, TranslationKey>
> = {
  registration_istimara: 'docTypesConditionIstimara',
  public_transport: 'docTypesConditionPublicTransport',
}

/**
 * Why a type cannot be deleted, or null: the nine seeded types (they carry a
 * key; the condition of the inspection names the registration) and a type
 * that still has files (the database refuses both).
 */
export function documentTypeDeleteBlocker(
  type: Pick<EquipmentDocumentType, 'key' | 'file_count'>,
): TranslationKey | null {
  if (type.key) return 'eqDocTypeErrSystem'
  if (type.file_count > 0) return 'eqDocTypeErrInUse'
  return null
}

function typeIcon(key: DocumentTypeKey | null) {
  switch (key) {
    case 'registration':
      return Truck
    case 'periodic_inspection':
      return CircleCheck
    case 'operating_card':
    case null:
      return FileText
    default:
      return ShieldCheck
  }
}

/**
 * Settings › «انواع المستندات» (/settings/document-types, migration 0216;
 * the design approved in Figma): the documents a unit needs — by its category,
 * a condition, or optional — and their expiry rule, with the active fleet
 * units missing each. Opened by link only (no card on the Settings hub, the
 * owner's word). Written through save_equipment_document_type /
 * delete_equipment_document_type (equipment.documents.manage).
 */
export function DocumentTypesSettings({
  onBack,
  backLabel,
}: {
  onBack: () => void
  backLabel?: string
}) {
  const { t } = useI18n()
  const { can } = usePermissions()
  const canManage = can(EQUIPMENT_DOCUMENTS_MANAGE)
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const startRequest = useListRequest()
  const [rows, setRows] = useState<EquipmentDocumentType[]>([])
  const [categories, setCategories] = useState<EquipmentCategory[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<EquipmentDocumentType | null>(null)

  const load = useCallback(
    async (quiet = false) => {
      const signal = startRequest()
      if (!quiet) setLoading(true)
      setLoadError(false)
      try {
        const [types, cats] = await Promise.all([
          fetchDocumentTypes(signal),
          fetchEquipmentCategories(signal),
        ])
        if (signal.aborted) return
        setRows(types)
        setCategories(cats)
      } catch {
        if (signal.aborted) return
        setLoadError(true)
      }
      setLoading(false)
    },
    [startRequest],
  )

  useEffect(() => {
    void load()
  }, [load])

  // The categories read in English in both languages (owner 2026-11-29,
  // «خلي تصنيفات المعدات بالانقليزي في اعدادات المستندات»).
  const categoryName = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category]))
    return (type: EquipmentDocumentType, index: number) => {
      const category = byId.get(type.category_ids[index])
      if (!category) return type.category_names[index] ?? ''
      return category.name_en
    }
  }, [categories])

  const openForm = (type: EquipmentDocumentType | null) => {
    setError(null)
    setEditing(type)
    setDialogOpen(true)
  }

  async function remove(type: EquipmentDocumentType) {
    setError(null)
    if (
      !(await confirm({
        title: t('docTypesDeleteTitle').replace('{name}', type.name),
        description: t('docTypesDeleteDesc'),
        confirmLabel: t('delete'),
        tone: 'danger',
      }))
    )
      return
    try {
      await deleteDocumentType(type.id)
    } catch (failure) {
      setError(equipmentDocumentMessageKey(failure, 'eqDocTypeErrGeneric'))
      void load(true)
      return
    }
    toast({ title: t('docTypesDeleted'), tone: 'success' })
    void load(true)
  }

  const requiredFor = (type: EquipmentDocumentType): ReactNode => {
    const categoryBadges = (tone: 'info' | 'neutral') =>
      type.category_ids.map((id, index) => (
        <Badge key={id} tone={tone} size="sm">
          <bdi dir="ltr">{categoryName(type, index)}</bdi>
        </Badge>
      ))
    switch (type.requirement) {
      case 'all':
        return (
          <Badge tone="success" size="sm">
            {t('eqDocRequirementAll')}
          </Badge>
        )
      case 'all_except_categories':
        return (
          <>
            <Badge tone="success" size="sm">
              {t('eqDocRequirementAll')}
            </Badge>
            <span className="text-xs text-muted">{t('docTypesExceptPrefix')}</span>
            {categoryBadges('neutral')}
          </>
        )
      case 'categories':
        return (
          <>
            <span className="text-xs text-muted">
              {t('docTypesCategoriesPrefix')}
            </span>
            {categoryBadges('info')}
          </>
        )
      case 'condition':
        return (
          <>
            <span className="text-xs text-muted">
              {t('docTypesConditionPrefix')}
            </span>
            {type.condition && (
              <Badge tone="warning" size="sm">
                {t(DOCUMENT_TYPE_CONDITION_TABLE_KEYS[type.condition])}
              </Badge>
            )}
          </>
        )
      default:
        return (
          <Badge tone="neutral" size="sm">
            {t('eqDocRequirementOptional')}
          </Badge>
        )
    }
  }

  const columns: DataTableColumn<EquipmentDocumentType>[] = [
    {
      key: 'name',
      header: t('docTypesColDocument'),
      cell: (row) => {
        const Icon = typeIcon(row.key)
        return (
          <span className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted"
            >
              <Icon size={16} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">{row.name}</span>
              {row.key === 'registration' && (
                <span className="text-xs text-muted">
                  {t('docTypesRegistrationAlt')}
                </span>
              )}
            </span>
          </span>
        )
      },
    },
    {
      key: 'requirement',
      header: t('docTypesColRequiredFor'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1.5">
          {requiredFor(row)}
        </span>
      ),
    },
    {
      key: 'expiry',
      header: t('docTypesColExpiry'),
      cell: (row) => (
        <span className={row.expiry === 'required' ? undefined : 'text-muted'}>
          {t(DOCUMENT_EXPIRY_KEYS[row.expiry])}
        </span>
      ),
    },
    {
      key: 'missing_count',
      header: t('docTypesColMissing'),
      className: 'tabular-nums',
      cell: (row) =>
        row.requirement === 'optional' ? (
          <span className="text-muted">—</span>
        ) : (
          row.missing_count.toLocaleString('en-US')
        ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('actions')}</span>,
            width: '3rem',
            cell: (row: EquipmentDocumentType) => (
              <DocumentTypeOptionsMenu
                type={row}
                onEdit={() => openForm(row)}
                onDelete={() => void remove(row)}
              />
            ),
          },
        ]
      : []),
  ]

  const addButton = canManage ? (
    <Button
      variant="primary"
      icon={<Plus size={16} aria-hidden="true" />}
      onClick={() => openForm(null)}
      disabled={loading || loadError}
    >
      {t('docTypesAdd')}
    </Button>
  ) : undefined

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('documentTypesTitle')}
        description={t('docTypesDesc')}
        onBack={onBack}
        backLabel={backLabel}
        actions={addButton}
      />
      <Notice tone="info" size="compact">
        {t('docTypesSupplierNoticeTakween')}
      </Notice>
      {error && (
        <Notice tone="danger" size="compact" onDismiss={() => setError(null)}>
          {t(error)}
        </Notice>
      )}
      {loadError ? (
        <ErrorState
          description={t('docTypesLoadError')}
          onRetry={() => void load()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<FileText size={28} aria-hidden="true" />}
          title={t('docTypesEmpty')}
          action={addButton}
        />
      ) : (
        <DataTable
          size="md"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={loading}
          loadingRows={9}
          caption={t('documentTypesTitle')}
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
        />
      )}
      <DocumentTypeFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        type={editing}
        categories={categories}
        onSaved={(created) => {
          setDialogOpen(false)
          toast({
            title: t(created ? 'docTypeCreated' : 'docTypeSaved'),
            tone: 'success',
          })
          void load(true)
        }}
      />
      {confirmDialog}
    </div>
  )
}

/** «...»: تعديل, and حذف disabled with its reason when the type stays. */
function DocumentTypeOptionsMenu({
  type,
  onEdit,
  onDelete,
}: {
  type: EquipmentDocumentType
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useI18n()
  const blocker = documentTypeDeleteBlocker(type)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="sm"
          label={t('docTypesOptions').replace('{name}', type.name)}
          icon={<MoreHorizontal size={16} aria-hidden="true" />}
          className="text-muted"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem icon={<Pencil size={15} />} onSelect={onEdit}>
          {t('edit')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Trash2 size={15} />}
          tone={blocker ? 'default' : 'danger'}
          disabled={!!blocker}
          onSelect={onDelete}
        >
          {blocker ? (
            <span className="flex min-w-0 flex-col">
              <span>{t('delete')}</span>
              <span className="max-w-56 whitespace-normal text-xs text-muted">
                {t(blocker)}
              </span>
            </span>
          ) : (
            t('delete')
          )}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
