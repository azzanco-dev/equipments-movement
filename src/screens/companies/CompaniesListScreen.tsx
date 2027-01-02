import { useCallback, useEffect, useState } from 'react'
import { Download, Plus, Upload } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { Button, PageHeader, useConfirm } from '@/components/ui'
import { DataListActions } from '@/components/data-list/DataListActions'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { useI18n } from '@/i18n/I18nContext'
import {
  companiesProjectsActions,
  refusedByPolicy,
} from '@/lib/actionPermissions'
import { applyListFilters } from '@/lib/applyListFilters'
import { databaseErrorKind } from '@/lib/formValidation'
import {
  blockedByPartyDocuments,
  type SavedDocumentUploads,
} from '@/lib/partyDocuments'
import {
  COMPANY_STATUS_COLUMN,
  companyStatusColumnMissing,
} from '@/lib/companyStatus'
import { companiesListConfig } from '@/lib/listConfigs'
import {
  CUSTOMER_NUMBER_COLUMN,
  customerNumberColumnMissing,
} from '@/lib/partyFields'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import type { Company } from '@/lib/types'
import { CompaniesTable } from './CompaniesTable'
import { CompanyDetailsDialog } from './CompanyDetailsDialog'
import { CompanyExportDialog } from './CompanyExportDialog'
import { CompanyFormDialog } from './CompanyFormDialog'
import { CompanyImportDialog } from './CompanyImportDialog'
import { CompanyProjectsDialog } from './CompanyProjectsDialog'

// EM-260 (0175): the edit and details dialogs read their record from the
// list row, so the row carries every field the form saves (a field left out
// here would be saved back as empty).
const LIST_SELECT =
  'id,name_ar,name_en,tax_number,commercial_register,address,short_address,email,contact_person,contact_number,created_at,updated_at'
// 0289: the status «نشط» / «غير نشط» (read only; the form never sends it).
const STATUS_LIST_SELECT = `${LIST_SELECT},${COMPANY_STATUS_COLUMN}`
const NO_FILTERS: typeof companiesListConfig.filterFields = []
// «الحالة» is a select beside the search, not inside the filter dialog
// (owner 2026-12-27).
const INLINE_FILTERS = [COMPANY_STATUS_COLUMN] as const

/** Orchestrator for the companies list; same shape as the equipment and
 *  drivers screens. */
export function CompaniesListScreen() {
  const { t } = useI18n()
  // Add, edit, delete, the Excel import and the project links follow
  // `companies_projects.edit` (the row policies re-check it); the export and
  // the read-only list of linked projects stay for every reader.
  const canEdit = companiesProjectsActions(usePermissions()).edit
  const list = useDataListState(companiesListConfig)
  const [companies, setCompanies] = useState<Company[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Company | null>(null)
  const [viewing, setViewing] = useState<Company | null>(null)
  // A new record opens on its documents; `uploads` says what became of
  // the files picked in the add form (owner 2026-11-08).
  const [justCreated, setJustCreated] = useState<{ uploads?: SavedDocumentUploads } | null>(
    null,
  )
  const [importOpen, setImportOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [projectsCompany, setProjectsCompany] = useState<Company | null>(null)
  // Until 0289 is applied the column is missing: the list then reads again
  // without it, and the status column and filter stay hidden.
  const [statusReady, setStatusReady] = useState(true)
  // 0315: «رقم العميل» of the form and the details, the same way.
  const [numberReady, setNumberReady] = useState(true)
  const baseSelect: string = statusReady ? STATUS_LIST_SELECT : LIST_SELECT
  const select: string = numberReady
    ? `${baseSelect},${CUSTOMER_NUMBER_COLUMN}`
    : baseSelect
  const filterFields = statusReady ? companiesListConfig.filterFields : NO_FILTERS
  const { confirm, confirmDialog } = useConfirm()

  const startListRequest = useListRequest()
  const fetchCompanies = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(null)
    let query = supabase
      .from('companies')
      .select(select, { count: 'exact' })
      .order(list.sort, { ascending: list.direction === 'asc' })
      .order('id', { ascending: list.direction === 'asc' })
      .range((list.page - 1) * list.pageSize, list.page * list.pageSize - 1)
    const searchFilter = buildSearchFilter(
      companiesListConfig.searchFields,
      list.search,
    )
    if (searchFilter) query = query.or(searchFilter)
    query = applyListFilters(
      query,
      list.filters,
      new Set(filterFields.map((field) => field.key)),
    )
    const { data, error, count } = await query.abortSignal(signal)
    if (signal.aborted) return
    if (statusReady && companyStatusColumnMissing(error)) {
      // Read again without the status (the effect follows `select`).
      setStatusReady(false)
      return
    }
    if (numberReady && customerNumberColumnMissing(error)) {
      setNumberReady(false)
      return
    }
    if (error) setLoadError(t('companiesLoadError'))
    setCompanies((data as unknown as Company[] | null) ?? [])
    setTotal(count ?? 0)
    setLoading(false)
  }, [
    filterFields,
    list.direction,
    numberReady,
    select,
    startListRequest,
    statusReady,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    t,
  ])

  useEffect(() => {
    fetchCompanies()
  }, [fetchCompanies])

  const openAdd = () => {
    setEditing(null)
    setFormOpen(true)
  }
  const openEdit = (company: Company) => {
    setViewing(null)
    setEditing(company)
    setFormOpen(true)
  }

  const remove = async (company: Company) => {
    if (
      !(await confirm({
        title: t('confirmDeleteTitle'),
        description: `${t('confirmDeleteQuestion')} ${t('dialogDescCompanyDelete')}`,
        tone: 'danger',
      }))
    )
      return
    // Without the key the delete matches no row and PostgREST answers with
    // no error, so the deleted rows are read back.
    const { data, error } = await supabase
      .from('companies')
      .delete()
      .eq('id', company.id)
      .select('id')
    if (refusedByPolicy(error, data)) {
      setLoadError(t('companiesProjectsDeleteNotAllowed'))
      return
    }
    if (error) {
      // 0134: a company referenced by a movement is refused by the database
      // (foreign key, ON DELETE RESTRICT); never show the raw error text.
      // 0182: its documents block the delete too (RESTRICT), with their own
      // message.
      setLoadError(
        t(
          blockedByPartyDocuments(error)
            ? 'partyDeleteHasDocuments'
            : databaseErrorKind(error) === 'foreignKey'
              ? 'companyDeleteBlocked'
              : 'deleteFailed',
        ),
      )
      return
    }
    fetchCompanies()
  }

  // 0182 (owner «الاولى»): a new company is saved first, then its details
  // open on «المستندات» so its files can be uploaded at once.
  const saved = async (createdId?: string, uploads?: SavedDocumentUploads) => {
    void fetchCompanies()
    if (!createdId) return
    const { data } = await supabase
      .from('companies')
      .select(select)
      .eq('id', createdId)
      .maybeSingle()
    if (data) {
      setJustCreated({ uploads })
      setViewing(data as unknown as Company)
    }
  }

  const addButton = canEdit ? (
    <Button
      variant="primary"
      icon={<Plus size={16} aria-hidden="true" />}
      onClick={openAdd}
    >
      {t('addCompany')}
    </Button>
  ) : undefined

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('companies')}
        description={t('companiesDesc')}
        actions={
          <DataListActions
            menuActions={
              <>
                <Button
                  variant="ghost"
                  icon={<Download size={16} aria-hidden="true" />}
                  onClick={() => setExportOpen(true)}
                >
                  {t('exportExcel')}
                </Button>
                {canEdit && (
                  <Button
                    variant="ghost"
                    icon={<Upload size={16} aria-hidden="true" />}
                    onClick={() => setImportOpen(true)}
                  >
                    {t('importExcel')}
                  </Button>
                )}
              </>
            }
            primaryAction={addButton}
          />
        }
      />
      <DataListToolbar
        config={companiesListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filterFields={filterFields}
        filters={list.filters}
        onFilters={list.setFilters}
        inlineFilters={INLINE_FILTERS}
      />

      <CompaniesTable
        rows={companies}
        loading={loading}
        error={loadError}
        onRetry={fetchCompanies}
        sort={list.sort}
        direction={list.direction}
        onSortChange={list.setSort}
        showStatus={statusReady}
        onOpen={(company) => {
          setJustCreated(null)
          setViewing(company)
        }}
        onEdit={canEdit ? openEdit : undefined}
        onManageProjects={setProjectsCompany}
        onDelete={canEdit ? remove : undefined}
        emptyAction={addButton}
      />
      {!loadError && total > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={total}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      )}

      <CompanyFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        company={editing}
        showCustomerNumber={numberReady}
        onSaved={(createdId, uploads) => void saved(createdId, uploads)}
      />
      <CompanyImportDialog
        open={importOpen && canEdit}
        onOpenChange={setImportOpen}
        existingCompanies={companies}
        onImported={fetchCompanies}
      />
      <CompanyExportDialog open={exportOpen} onOpenChange={setExportOpen} />
      <CompanyDetailsDialog
        company={viewing}
        showCustomerNumber={numberReady}
        onOpenChange={(open) => {
          if (!open) {
            setViewing(null)
            setJustCreated(null)
          }
        }}
        onEdit={canEdit && viewing ? () => openEdit(viewing) : undefined}
        canEditDocuments={canEdit}
        justCreated={justCreated !== null}
        createdUploads={justCreated?.uploads}
      />
      <CompanyProjectsDialog
        open={projectsCompany !== null}
        onOpenChange={(open) => {
          if (!open) setProjectsCompany(null)
        }}
        company={projectsCompany}
      />
      {confirmDialog}
    </div>
  )
}
