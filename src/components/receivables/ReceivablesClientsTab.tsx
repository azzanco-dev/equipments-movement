import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Minus, Plus, Users } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import { ReceivableFigureCards } from '@/components/receivables/ReceivableFigureCards'
import {
  DataTable,
  EmptyState,
  ErrorState,
  Spinner,
  cn,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { receivableClientsListConfig } from '@/lib/listConfigs'
import {
  ageWords,
  amountOf,
  CLIENT_COUNT_KEYS,
  countWords,
  INVOICE_COUNT_KEYS,
  PROJECT_COUNT_KEYS,
  RECEIVABLE_CLIENTS_PREFIX,
  receivableAccountPath,
  type ReceivableClientRow,
  type ReceivableProjectRow,
  type ReceivablesBoard,
} from '@/lib/receivables'
import {
  fetchReceivableClientPage,
  fetchReceivableProjects,
  fetchReceivableTotalsCounts,
} from '@/lib/receivablesData'
import { clientName, projectName } from './parts'
import { CompanyStatusBadge, useCompanyStatuses } from './companyStatus'
import {
  ReceivableAccountLink,
  startOpeningAccount,
  useOpeningAccount,
} from './openingAccount'

const ALLOWED_FILTERS = new Set(
  receivableClientsListConfig.filterFields.map((field) => field.key),
)

type Row =
  | { kind: 'client'; key: string; client: ReceivableClientRow; open: boolean }
  | { kind: 'project'; key: string; project: ReceivableProjectRow }
  | { kind: 'total'; key: string }

/** The figures a row shows in the money columns. */
interface Figures {
  invoices: number
  total: number | string
  paid: number | string
  remaining: number | string
  overdue: number | string
}

/**
 * «العملاء» of «مديونيات العملاء» (the Figma frame `570:27372`): one row per
 * client over `receivable_client_list` (searched by the client or one of his
 * projects, sorted — the remaining largest first — and paged in the
 * database); the plus opens his project lines (and his «بدون مشروع» line)
 * in the same columns, each opening its client + project page; a totals row
 * closes the table with the figures of `receivables_board()`.
 */
export function ReceivablesClientsTab({
  board,
  version,
}: {
  board: ReceivablesBoard
  version: number
}) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const opening = useOpeningAccount()
  const list = useDataListState(
    receivableClientsListConfig,
    RECEIVABLE_CLIENTS_PREFIX,
  )
  const relations = useCompanyProjectFilters()
  const [clients, setClients] = useState<ReceivableClientRow[]>([])
  const [projects, setProjects] = useState<ReceivableProjectRow[]>([])
  const [count, setCount] = useState(0)
  const [totals, setTotals] = useState<{
    clients: number
    projects: number
    invoices: number
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(false)
    try {
      const [page, totalsCounts] = await Promise.all([
        fetchReceivableClientPage(
          {
            search: list.search,
            searchFields: receivableClientsListConfig.searchFields,
            filters: list.filters,
            allowedFilterFields: ALLOWED_FILTERS,
            sort: list.sort,
            direction: list.direction,
            page: list.page,
            pageSize: list.pageSize,
          },
          signal,
        ),
        fetchReceivableTotalsCounts(signal),
      ])
      const lines = await fetchReceivableProjects(
        page.rows.map((row) => row.company_id),
        signal,
      )
      if (signal.aborted) return
      setClients(page.rows)
      setCount(page.count)
      setProjects(lines)
      setTotals(totalsCounts)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
      setClients([])
      setProjects([])
      setCount(0)
    }
    setLoading(false)
    // `version` reads the list again after a write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    list.direction,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    startListRequest,
    version,
  ])

  useEffect(() => {
    void fetchRows()
  }, [fetchRows])

  // 0289's «نشط» / «غير نشط» beside each client (no badge on a failed
  // read). A filter by it needs the view: not offered yet.
  const statuses = useCompanyStatuses(
    clients.map((client) => client.company_id),
    version,
  )

  const toggle = (companyId: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(companyId)) next.delete(companyId)
      else next.add(companyId)
      return next
    })

  const rows: Row[] = []
  for (const client of clients) {
    const isOpen = open.has(client.company_id)
    rows.push({ kind: 'client', key: client.company_id, client, open: isOpen })
    if (isOpen)
      for (const project of projects.filter(
        (line) => line.company_id === client.company_id,
      ))
        rows.push({
          kind: 'project',
          key: `${client.company_id}:${project.project_id ?? 'none'}`,
          project,
        })
  }
  if (clients.length > 0) rows.push({ kind: 'total', key: 'total' })

  const figures = (row: Row): Figures =>
    row.kind === 'client'
      ? row.client
      : row.kind === 'project'
        ? row.project
        : {
            invoices: totals?.invoices ?? 0,
            total: board.total,
            paid: board.paid,
            remaining: board.remaining,
            overdue: board.overdue,
          }

  const projectFoot = (project: ReceivableProjectRow) => {
    if (project.open_items === 0) return t('rcvAllPaid')
    if (project.oldest_open_age === null) return ''
    return (
      project.oldest_open_number
        ? t('rcvOldestOpenInvoice')
        : t('rcvOldestOpenBalance')
    ).replace('{age}', ageWords(project.oldest_open_age, t))
  }

  const nameCell = (row: Row) => {
    if (row.kind === 'total')
      return (
        <span className="flex flex-col text-start">
          <span className="font-bold">{t('rcvTotalRow')}</span>
          {totals && (
            <span className="text-xs text-muted">
              {countWords(totals.clients, CLIENT_COUNT_KEYS, t)} ·{' '}
              {countWords(totals.projects, PROJECT_COUNT_KEYS, t)}
            </span>
          )}
        </span>
      )
    if (row.kind === 'project')
      return (
        <span className="flex flex-col ps-8 text-start">
          <span className="font-semibold">
            {projectName(lang, t, row.project)}
          </span>
          <span className="text-xs text-muted">{projectFoot(row.project)}</span>
        </span>
      )
    const { client } = row
    const label = clientName(lang, client)
    return (
      <span className="flex items-center gap-2">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            toggle(client.company_id)
          }}
          aria-expanded={row.open}
          aria-label={(row.open ? t('rcvHideProjects') : t('rcvShowProjects')).replace(
            '{client}',
            label,
          )}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-fg hover:bg-surface-hover"
        >
          {row.open ? (
            <Minus size={12} aria-hidden="true" />
          ) : (
            <Plus size={12} aria-hidden="true" />
          )}
        </button>
        <span className="flex flex-col text-start">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{label}</span>
            <CompanyStatusBadge active={statuses.get(client.company_id)} />
          </span>
          <span className="text-xs text-muted">
            {[
              client.projects > 0
                ? countWords(client.projects, PROJECT_COUNT_KEYS, t)
                : t('rcvNoProject'),
              countWords(client.invoices, INVOICE_COUNT_KEYS, t),
            ].join(' · ')}
          </span>
        </span>
      </span>
    )
  }

  const strong = (row: Row) => row.kind !== 'project'

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'client',
      header: t('rcvClientProject'),
      cell: nameCell,
    },
    {
      key: 'invoices',
      header: t('rcvInvoicesColumn'),
      align: 'center',
      hideBelow: 'md',
      cell: (row) => {
        const value = figures(row).invoices
        return value > 0 ? (
          <span className="tabular-nums">{value}</span>
        ) : (
          <span className="text-muted">—</span>
        )
      },
    },
    {
      key: 'total',
      header: t('rcvTotal'),
      sortable: true,
      align: 'end',
      hideBelow: 'lg',
      cell: (row) => (
        <Price
          value={figures(row).total}
          className={cn(strong(row) && 'font-semibold')}
        />
      ),
    },
    {
      key: 'paid',
      header: t('rcvPaid'),
      sortable: true,
      align: 'end',
      hideBelow: 'lg',
      cell: (row) =>
        amountOf(figures(row).paid) > 0 ? (
          <Price value={figures(row).paid} className="text-success" />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'remaining',
      header: t('rcvRemaining'),
      sortable: true,
      align: 'end',
      cell: (row) => (
        <Price
          value={figures(row).remaining}
          className={cn(strong(row) && 'font-semibold')}
        />
      ),
    },
    {
      key: 'overdue',
      header: t('rcvOverdue'),
      sortable: true,
      align: 'end',
      cell: (row) =>
        amountOf(figures(row).overdue) > 0 ? (
          <Price
            value={figures(row).overdue}
            className={cn('text-danger', strong(row) && 'font-semibold')}
          />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'open',
      header: <span className="sr-only">{t('rcvOpenAccount')}</span>,
      align: 'center',
      width: '3rem',
      cell: (row) => {
        if (row.kind === 'total') return null
        const href =
          row.kind === 'client'
            ? receivableAccountPath(row.client.company_id)
            : receivableAccountPath(row.project.company_id, row.project.project_id)
        // A press answers at once (openingAccount.tsx): a spinner in place
        // of the arrow until the page is there.
        return (
          <ReceivableAccountLink
            href={href}
            companyId={
              row.kind === 'client' ? row.client.company_id : row.project.company_id
            }
            onClick={(event) => event.stopPropagation()}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg"
            aria-label={t('rcvOpenAccount')}
          >
            {opening === href ? (
              <Spinner size="sm" />
            ) : (
              <ChevronLeft size={16} aria-hidden="true" className="ltr:rotate-180" />
            )}
          </ReceivableAccountLink>
        )
      },
    },
  ]

  const filtered = Boolean(list.search.trim()) || list.filters.length > 0

  return (
    <div className="space-y-4">
      {/* Owner 2026-12-24, «تاب العملاء ممكن تخليه بعد كروت نفس نظرة
          عامة»: the cards of «نظرة عامة» above the table. */}
      <ReceivableFigureCards board={board} version={version} />
      <DataListToolbar
        config={receivableClientsListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={{ company_id: relations.company_id }}
      />

      {loadError ? (
        <ErrorState
          description={t('rcvListLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && clients.length === 0 ? (
        <EmptyState
          icon={<Users size={28} aria-hidden="true" />}
          title={filtered ? t('rcvEmptyFiltered') : t('rcvEmpty')}
        />
      ) : (
        <DataTable
          size="md"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          loading={loading}
          loadingRows={6}
          caption={t('rcvTabClients')}
          sort={{ key: list.sort, direction: list.direction }}
          onSortChange={list.setSort}
          onRowClick={(row) => {
            if (row.kind === 'client') toggle(row.client.company_id)
            else if (row.kind === 'project') {
              const href = receivableAccountPath(
                row.project.company_id,
                row.project.project_id,
              )
              startOpeningAccount(row.project.company_id, href)
              router.push(href)
            }
          }}
          rowHref={(row) =>
            row.kind === 'project'
              ? receivableAccountPath(
                  row.project.company_id,
                  row.project.project_id,
                )
              : null
          }
          rowClassName={(row) =>
            row.kind === 'total'
              ? 'bg-surface-hover'
              : row.kind === 'project'
                ? 'bg-surface'
                : undefined
          }
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
        />
      )}
      {!loadError && count > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={count}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      )}
    </div>
  )
}
