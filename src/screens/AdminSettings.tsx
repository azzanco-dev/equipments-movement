import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  CalendarPlus,
  ChevronRight,
  Download,
  Edit2,
  List,
  Plus,
  Satellite,
  ScanText,
  ShieldCheck,
  Trash2,
  Upload,
  History,
  Landmark,
  ScrollText,
  Briefcase,
  Users,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { readWorkbookSafely, workbookReadErrorKey } from '@/lib/safeWorkbook'
import { useI18n } from '@/i18n/I18nContext'
import {
  AppLink,
  Button,
  buttonClasses,
  cn,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  PageHeader,
  SearchInput,
  ToastProvider,
  useConfirm,
  usePageTrail,
} from '@/components/ui'
import type { DataTableColumn } from '@/components/ui'
// Imported directly: Notice is not yet wired into the `ui` barrel
// (src/components/ui/index.ts), which is owned separately.
import { Notice } from '@/components/ui/Notice'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import type { SelectOption } from '@/lib/selectOption'
import {
  buildSearchFilter,
  NAME_SEARCH_FIELDS,
  sanitizeSearchTerm,
} from '@/lib/search'
import { unwrapRows } from '@/lib/supabaseResult'
import type { TranslationKey } from '@/i18n/translations'
import {
  equipmentTypeFormSchema,
  focusFieldControl,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  validateWithSchema,
  workshopOpeningFormSchema,
  type DatabaseFieldRule,
  type FieldErrors,
} from '@/lib/formValidation'
import { useListRequest } from '@/components/data-list/useListRequest'
import { useUrlSearchPage } from '@/components/data-list/useUrlSearchPage'
import { RelativeTime } from '@/components/RelativeTime'
import { usePermissions } from '@/auth/PermissionsContext'
import { canOpenPage, type RoutePage } from '@/lib/navPermissions'
import { AfaqySettings } from '@/components/afaqy/AfaqySettings'
import { WorkshopLinkSettings } from '@/components/workshopLink/WorkshopLinkSettings'
import { BanksSettings } from '@/components/banks/BanksSettings'
import { QuotationTermsSettings } from '@/components/quotations/QuotationTermsSettings'
import { UserAssignmentsSettings } from '@/components/assignments/UserAssignmentsSettings'
import { DocumentTypesSettings } from '@/components/equipmentDocuments/DocumentTypesSettings'
import { AddPastVisitDialog } from '@/components/movement/AddPastVisitDialog'
import { PAST_VISIT_PERMISSION } from '@/lib/pastVisit'

type EquipmentTypeRow = {
  id: string
  name: string
  equipment_count: number
  updated_at: string
}
type EquipmentTypeQueryRow = {
  id: string
  name: string
  updated_at: string
  equipment: Array<{ count: number }>
}
const PAGE_SIZE = 20

/** The equipment-type dialog holds a single field. */
type TypeFormValues = { name: string }
const TYPE_FIELD_ORDER = ['name'] as const
/** `equipment_types` (0039): unique on the name (and its lowercase), and a
 *  check that the name is not blank. */
const TYPE_DATABASE_RULES: readonly DatabaseFieldRule<TypeFormValues>[] = [
  {
    on: 'unique',
    match: 'equipment_types_name',
    field: 'name',
    key: 'duplicateEquipmentType',
  },
  {
    on: 'check',
    match: 'equipment_types_name',
    field: 'name',
    key: 'equipmentTypeRequired',
  },
]

export function AdminSettings() {
  const { t } = useI18n()
  const router = useRouter()
  const pathname = usePathname()
  // The one back rule of the page trail (App), else the Settings hub.
  const pageTrail = usePageTrail()
  const backToSettings = pageTrail?.back ?? (() => router.push('/settings'))
  const showEquipmentTypes = pathname === '/settings/equipment-types'
  const showWorkshopOpening = pathname === '/settings/workshop-opening-balance'
  // wave 17: the Afaqy tracker link.
  const showAfaqy = pathname === '/settings/afaqy'
  // 0177 (owner 2026-11-05): the banks list of the supplier form.
  const showBanks = pathname === '/settings/banks'
  // 0199: the terms template of the quotations.
  const showQuotationTerms = pathname === '/settings/quotation-terms'
  // 0212 (owner 2026-11-24): the companies and projects of the users, apart
  // from the user page.
  const showAssignments = pathname === '/settings/assignments'
  // 0216 (owner 2026-11-28): the equipment document types — opened by link
  // only, no card on the hub («لاتسوي لها زر في الاعدادات, بس خليه كرابط»).
  const showDocumentTypes = pathname === '/settings/document-types'
  // Each hub card follows the gate of the page it opens (pageGate in
  // src/lib/navPermissions.ts, 2026-10-28), so a card never leads to a page
  // that sends the user back; «سجل النشاط» (owner 2026-10-22) is the
  // `activity` page, movements.activity.
  const { status: permissionStatus, permissions } = usePermissions()
  const opens = (page: RoutePage) =>
    permissionStatus === 'ready' && canOpenPage(permissions, page)
  const canSeeActivity = opens('activity')
  // «اضافة زيارة كاملة» (0197; owner 2026-11-15, «خلي الزر في الاعدادات»): a
  // hub card that opens the dialog, for the holders of its key only.
  const canAddPastVisit =
    permissionStatus === 'ready' && permissions.has(PAST_VISIT_PERMISSION)
  const [pastVisitOpen, setPastVisitOpen] = useState(false)
  const [rows, setRows] = useState<EquipmentTypeRow[]>([])
  const [total, setTotal] = useState(0)
  const [typesCount, setTypesCount] = useState<number | null>(null)
  // `q` and `page` live in the URL (EM-121), only while the equipment-types
  // section is the one shown: the other /settings/* sections own their URL.
  const { page, setPage, search, searchInput, setSearchInput } =
    useUrlSearchPage(showEquipmentTypes)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<EquipmentTypeRow | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  // The equipment-type dialog has a single field, so its messages sit under
  // that field; `error` stays for the page-level import and delete failures.
  const [nameErrors, setNameErrors] = useState<FieldErrors<TypeFormValues>>({})
  const typeFormRef = useRef<HTMLDivElement>(null)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const [openingEquipmentId, setOpeningEquipmentId] = useState('')
  const [openingEquipment, setOpeningEquipment] = useState<SelectOption | null>(
    null,
  )
  const [openingSaving, setOpeningSaving] = useState(false)
  const [openingMessage, setOpeningMessage] = useState<string | null>(null)
  const [openingFieldError, setOpeningFieldError] =
    useState<TranslationKey | null>(null)
  const openingFormRef = useRef<HTMLDivElement>(null)
  const { confirm, confirmDialog } = useConfirm()

  const startRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startRequest()
    setLoading(true)
    setLoadError(null)
    let query = supabase
      .from('equipment_types')
      .select('id,name,updated_at,equipment(count)', { count: 'exact' })
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)
    const searchFilter = buildSearchFilter(NAME_SEARCH_FIELDS, search)
    if (searchFilter) query = query.or(searchFilter)
    const { data, error: fetchError, count } = await query.abortSignal(signal)
    if (signal.aborted) return
    if (fetchError) setLoadError(t('equipmentTypesLoadError'))
    setRows(
      ((data as EquipmentTypeQueryRow[] | null) ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        equipment_count: row.equipment[0]?.count ?? 0,
        updated_at: row.updated_at,
      })),
    )
    setTotal(count ?? 0)
    setLoading(false)
  }, [page, search, startRequest, t])

  useEffect(() => {
    supabase
      .from('equipment_types')
      .select('id', { count: 'exact', head: true })
      .then(({ count }) => setTypesCount(count ?? 0))
  }, [])

  useEffect(() => {
    if (showEquipmentTypes) fetchRows()
  }, [fetchRows, showEquipmentTypes])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setError(null)
    setNameErrors({})
    setModalOpen(true)
  }
  const openEdit = (row: EquipmentTypeRow) => {
    setEditing(row)
    setName(row.name)
    setError(null)
    setNameErrors({})
    setModalOpen(true)
  }

  async function save() {
    const clean = name.trim()
    const invalid = validateWithSchema(equipmentTypeFormSchema, { name })
    if (hasErrors(invalid)) {
      setNameErrors(invalid)
      focusFirstError(invalid, TYPE_FIELD_ORDER, { root: typeFormRef.current })
      return
    }
    const result = editing
      ? await supabase
          .from('equipment_types')
          .update({ name: clean })
          .eq('id', editing.id)
      : await supabase.from('equipment_types').insert({ name: clean })
    if (result.error) {
      // The name is the only field: a duplicate or a blank name goes under
      // it; any other failure (permission, network) is a form-level message
      // instead of being reported as a duplicate.
      const attributed = mapDatabaseErrorToField(
        result.error,
        TYPE_DATABASE_RULES,
      )
      if (!attributed) {
        setError(t('saveFailed'))
        return
      }
      setNameErrors(attributed)
      focusFirstError(attributed, TYPE_FIELD_ORDER, {
        root: typeFormRef.current,
      })
      return
    }
    setModalOpen(false)
    await fetchRows()
  }

  async function remove(row: EquipmentTypeRow) {
    if (
      !(await confirm({
        title: t('confirmDeleteEquipmentType'),
        description: t('dialogDescEquipmentTypeDelete'),
        tone: 'danger',
      }))
    )
      return
    const { error: deleteError } = await supabase
      .from('equipment_types')
      .delete()
      .eq('id', row.id)
    if (deleteError) {
      setError(t('equipmentTypeInUse'))
      return
    }
    await fetchRows()
  }

  async function downloadTemplate() {
    const XLSX = await import('xlsx')
    const sheet = XLSX.utils.json_to_sheet([
      { [t('equipmentTypeName')]: 'حفار' },
    ])
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, sheet, 'Equipment Types')
    XLSX.writeFile(book, 'equipment-types-template.xlsx')
  }

  async function importExcel(file?: File) {
    if (!file) return
    setImporting(true)
    setError(null)
    let fileParsed = false
    try {
      const XLSX = await import('xlsx')
      const book = readWorkbookSafely(XLSX, await file.arrayBuffer(), {
        type: 'array',
      })
      const sheet = book.Sheets[book.SheetNames[0]]
      const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
      })
      const importedNames = data
        .map((row) => String(Object.values(row)[0] ?? '').trim())
        .filter(Boolean)
      if (!importedNames.length) throw new Error('empty')
      fileParsed = true

      const uniqueNames = new Map<string, string>()
      importedNames.forEach((item) =>
        uniqueNames.set(item.toLocaleLowerCase(), item),
      )

      const { data: existingRows, error: existingError } = await supabase
        .from('equipment_types')
        .select('name')
      if (existingError) throw existingError
      const existingNames = new Set(
        (existingRows ?? []).map((row) => row.name.trim().toLocaleLowerCase()),
      )
      const namesToInsert = [...uniqueNames.entries()]
        .filter(([normalizedName]) => !existingNames.has(normalizedName))
        .map(([, item]) => ({ name: item }))

      if (namesToInsert.length) {
        const { error: insertError } = await supabase
          .from('equipment_types')
          .insert(namesToInsert)
        if (insertError) throw insertError
      }
      setPage(1)
      await fetchRows()
    } catch (error) {
      setError(
        t(
          fileParsed
            ? 'saveFailed'
            : workbookReadErrorKey(error, 'invalidEquipmentTypesFile'),
        ),
      )
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const loadOpeningCandidates = useCallback(
    async (query: string): Promise<SelectOption[]> => {
      const result = await supabase.rpc('search_workshop_opening_candidates', {
        p_search: sanitizeSearchTerm(query) || null,
      })
      return unwrapRows(
        result as {
          data:
            | {
                id: string
                code: string
                type: string
                plate_number: string | null
              }[]
            | null
          error: unknown
        },
      ).map((item) => ({
        value: item.id,
        label: `${item.code} — ${item.type}`,
      }))
    },
    [],
  )

  async function addOpeningBalance() {
    setOpeningMessage(null)
    const invalid = validateWithSchema(workshopOpeningFormSchema, {
      equipment_id: openingEquipmentId,
    })
    if (invalid.equipment_id) {
      // The single field of this form: say what is missing under it.
      setOpeningFieldError(invalid.equipment_id)
      focusFieldControl('opening_equipment', openingFormRef.current)
      return
    }
    setOpeningFieldError(null)
    setOpeningSaving(true)
    const { error: openingError } = await supabase.rpc(
      'add_workshop_opening_balance',
      { p_equipment_id: openingEquipmentId },
    )
    setOpeningSaving(false)
    if (openingError) {
      // 0041 refuses a unit that already has a workshop movement; that is
      // about the selected equipment, so it goes under the field.
      if (openingError.message?.includes('workshop movement already exists')) {
        setOpeningFieldError('workshopOpeningHasMovement')
        return
      }
      setOpeningMessage(t('workshopOpeningFailed'))
      return
    }
    setOpeningEquipmentId('')
    setOpeningEquipment(null)
    setOpeningMessage(t('workshopOpeningSaved'))
  }

  if (showWorkshopOpening)
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('workshopOpeningBalance')}
          description={t('workshopOpeningBalanceDesc')}
          onBack={backToSettings}
          backLabel={t('backToSettings')}
        />
        {openingMessage && (
          <Notice
            tone={
              openingMessage === t('workshopOpeningSaved')
                ? 'success'
                : 'danger'
            }
          >
            {openingMessage}
          </Notice>
        )}
        <div ref={openingFormRef} className="card max-w-2xl space-y-4">
          <Field
            label={t('equipment')}
            name="opening_equipment"
            required
            error={openingFieldError && t(openingFieldError)}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={openingEquipmentId}
                selectedOption={openingEquipment}
                onChange={(value, option) => {
                  setOpeningEquipmentId(value)
                  setOpeningEquipment(option)
                  setOpeningMessage(null)
                  setOpeningFieldError(null)
                }}
                loadOptions={loadOpeningCandidates}
                placeholder={t('selectEquipment')}
              />
            )}
          </Field>
          <Button
            variant="primary"
            loading={openingSaving}
            onClick={addOpeningBalance}
          >
            {t('markInsideWorkshop')}
          </Button>
        </div>
      </div>
    )

  if (showAfaqy)
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('afaqySettingsTitle')}
          description={t('afaqySettingsDesc')}
          onBack={backToSettings}
          backLabel={t('backToSettings')}
        />
        <AfaqySettings />
        <WorkshopLinkSettings />
      </div>
    )

  if (showBanks)
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('banks')}
          description={t('banksDesc')}
          onBack={backToSettings}
          backLabel={t('backToSettings')}
        />
        <BanksSettings />
      </div>
    )

  if (showAssignments)
    return (
      <ToastProvider>
        <div className="space-y-4">
          <PageHeader
            title={t('userAssignments')}
            description={t('userAssignmentsDesc')}
            onBack={backToSettings}
            backLabel={t('backToSettings')}
          />
          <UserAssignmentsSettings />
        </div>
      </ToastProvider>
    )

  if (showDocumentTypes)
    return (
      <ToastProvider>
        <DocumentTypesSettings
          onBack={backToSettings}
          backLabel={t('backToSettings')}
        />
      </ToastProvider>
    )

  if (showQuotationTerms)
    return (
      <QuotationTermsSettings
        onBack={backToSettings}
        backLabel={t('backToSettings')}
      />
    )

  if (!showEquipmentTypes)
    return (
      <div className="space-y-4">
        <PageHeader title={t('settings')} description={t('settingsDesc')} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Owner 2026-12-05 («والمستخدمون داخل صفحة الاعدادات»): «المستخدمون»
              left the sidebar for this card, first on the hub; a real link
              to /users, shown only when the shell opens the page. */}
          {opens('users') && (
            <AppLink
              href="/users"
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Users size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('users')}</h2>
              <p className="mt-1 text-sm text-muted">{t('usersCardDesc')}</p>
            </AppLink>
          )}
          {opens('settings/equipment-types') && (
            <button
              type="button"
              onClick={() => router.push('/settings/equipment-types')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <List size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('equipmentTypes')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('equipmentTypesDesc')}
              </p>
              <p className="mt-auto pt-4 text-xs text-muted">
                {typesCount === null
                  ? t('loading')
                  : t('itemsCount').replace('{count}', String(typesCount))}
              </p>
            </button>
          )}
          {/* Owner 2026-10-22: the workshop opening balance card is gone (the
              page stays at /settings/workshop-opening-balance by link) and
              «سجل النشاط» moved here from the sidebar. */}
          {canSeeActivity && (
            <button
              type="button"
              onClick={() => router.push('/activity')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <History size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('activityLog')}</h2>
              <p className="mt-1 text-sm text-muted">{t('activityLogDesc')}</p>
            </button>
          )}
          {/* Opens a dialog, not a page: a plus instead of the chevron. */}
          {canAddPastVisit && (
            <button
              type="button"
              onClick={() => setPastVisitOpen(true)}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <CalendarPlus size={18} />
                </span>
                <Plus size={18} className="text-muted" aria-hidden="true" />
              </div>
              <h2 className="font-semibold">{t('pastVisitButton')}</h2>
              <p className="mt-1 text-sm text-muted">{t('pastVisitDesc')}</p>
            </button>
          )}
          {opens('settings/afaqy') && (
            <button
              type="button"
              onClick={() => router.push('/settings/afaqy')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Satellite size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('afaqySettingsTitle')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('afaqySettingsDesc')}
              </p>
            </button>
          )}
          {opens('settings/banks') && (
            <button
              type="button"
              onClick={() => router.push('/settings/banks')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Landmark size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('banks')}</h2>
              <p className="mt-1 text-sm text-muted">{t('banksDesc')}</p>
            </button>
          )}
          {opens('settings/quotation-terms') && (
            <button
              type="button"
              onClick={() => router.push('/settings/quotation-terms')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <ScrollText size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('quotationTermsSettings')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('quotationTermsSettingsDesc')}
              </p>
            </button>
          )}
          {opens('settings/assignments') && (
            <button
              type="button"
              onClick={() => router.push('/settings/assignments')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <Briefcase size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('userAssignments')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('userAssignmentsDesc')}
              </p>
            </button>
          )}
          {opens('settings/roles') && (
            <button
              type="button"
              onClick={() => router.push('/settings/roles')}
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <ShieldCheck size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('rolesSettingsTitle')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('rolesSettingsDesc')}
              </p>
            </button>
          )}
          {/* Owner 2026-12-10 («ابغاها تكون في الاعدادات»): the
              identity-extraction page, its own route before; a real link,
              shown only when the shell opens the page (extracting.view). */}
          {opens('settings/extracting') && (
            <AppLink
              href="/settings/extracting"
              className="card group flex min-h-36 flex-col items-start text-start transition-colors hover:bg-surface-hover"
            >
              <div className="mb-4 flex w-full items-start justify-between gap-3">
                <span
                  className="flex h-9 w-9 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <ScanText size={18} />
                </span>
                <ChevronRight
                  size={18}
                  className="text-muted transition-transform group-hover:translate-x-[-2px] rtl-flip"
                />
              </div>
              <h2 className="font-semibold">{t('extractingTitle')}</h2>
              <p className="mt-1 text-sm text-muted">
                {t('extractingCardDesc')}
              </p>
            </AppLink>
          )}
        </div>
        {canAddPastVisit && (
          <AddPastVisitDialog
            open={pastVisitOpen}
            onOpenChange={setPastVisitOpen}
            onSaved={(entryId) => router.push(`/movements/${entryId}`)}
          />
        )}
      </div>
    )

  const columns: DataTableColumn<EquipmentTypeRow>[] = [
    {
      key: 'name',
      header: t('equipmentTypeName'),
      className: 'font-semibold',
      cell: (row) => row.name,
    },
    {
      key: 'equipment_count',
      header: t('linkedEquipmentCount'),
      cell: (row) => row.equipment_count,
    },
    {
      key: 'actions',
      header: t('actions'),
      cell: (row) => (
        <span className="flex items-center gap-1">
          <IconButton
            size="sm"
            label={t('edit')}
            title={t('edit')}
            icon={<Edit2 size={15} />}
            onClick={() => openEdit(row)}
          />
          <IconButton
            size="sm"
            label={t('delete')}
            title={t('delete')}
            icon={<Trash2 size={15} />}
            onClick={() => remove(row)}
          />
        </span>
      ),
    },
    {
      key: 'updated_at',
      header: t('updatedAt'),
      className: 'text-muted',
      cell: (row) => <RelativeTime value={row.updated_at} />,
    },
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('equipmentTypes')}
        description={t('equipmentTypesDesc')}
        onBack={backToSettings}
        backLabel={t('backToSettings')}
        actions={
          <>
            <Button
              variant="outline"
              icon={<Download size={16} aria-hidden="true" />}
              onClick={downloadTemplate}
            >
              {t('downloadTemplate')}
            </Button>
            <label
              className={cn(
                buttonClasses({ variant: 'outline' }),
                'cursor-pointer',
              )}
            >
              <Upload size={16} aria-hidden="true" />
              {importing ? t('loading') : t('importExcel')}
              <input
                ref={fileRef}
                className="hidden"
                type="file"
                accept=".xlsx,.xls"
                disabled={importing}
                onChange={(event) => importExcel(event.target.files?.[0])}
              />
            </label>
            <Button
              variant="primary"
              icon={<Plus size={16} aria-hidden="true" />}
              onClick={openCreate}
            >
              {t('addEquipmentType')}
            </Button>
          </>
        }
      />
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="space-y-3">
        <SearchInput
          value={searchInput}
          onValueChange={setSearchInput}
          placeholder={t('searchEquipmentTypes')}
          className="max-w-md"
        />
        {loadError ? (
          <ErrorState description={loadError} onRetry={fetchRows} />
        ) : !loading && rows.length === 0 ? (
          <EmptyState
            icon={<List size={28} aria-hidden="true" />}
            title={t('noEquipmentTypes')}
            action={
              <Button
                variant="primary"
                icon={<Plus size={16} aria-hidden="true" />}
                onClick={openCreate}
              >
                {t('addEquipmentType')}
              </Button>
            }
          />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
            loading={loading}
            loadingRows={6}
            size="md"
            caption={t('equipmentTypes')}
            empty={t('noEquipmentTypes')}
          />
        )}
        {!loadError && total > 0 && (
          <DataListPagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={setPage}
          />
        )}
      </div>
      <Dialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? t('editEquipmentType') : t('addEquipmentType')}
        description={t('dialogDescEquipmentTypeForm')}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" onClick={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        <div ref={typeFormRef} className="space-y-4">
          {error && (
            <Notice tone="danger" size="compact">
              {error}
            </Notice>
          )}
          <Field
            label={t('equipmentTypeName')}
            name="name"
            required
            error={nameErrors.name && t(nameErrors.name)}
          >
            {(control) => (
              <Input
                {...control}
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setNameErrors({})
                }}
                placeholder={t('equipmentTypePlaceholder')}
              />
            )}
          </Field>
        </div>
      </Dialog>
      {confirmDialog}
    </div>
  )
}
