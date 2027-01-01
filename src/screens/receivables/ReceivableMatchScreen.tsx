import { useCallback, useMemo, useRef, useState } from 'react'
import {
  Building2,
  Download,
  FileSpreadsheet,
  Scale,
  Upload,
  Users,
  Wallet,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { PAGE_SIZE_OPTIONS } from '@/components/data-list/types'
import { useLoad } from '@/components/installments/useLoad'
import { Price } from '@/components/purchasing/Price'
import { ReceivableAccountLink } from '@/components/receivables/openingAccount'
import {
  clientName,
  ReceivableChips,
  type ReceivableChip,
} from '@/components/receivables/parts'
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  FigureCard,
  PageHeader,
  Skeleton,
  ToastProvider,
  cn,
  useToast,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  defaultMatchChip,
  isDifferent,
  MATCH_CHIP_LABEL,
  MATCH_CHIPS,
  matchBalances,
  matchChipCounts,
  matchExcelColumns,
  matchTotals,
  rowsOfChip,
  type FileBalance,
  type MatchChip,
  type MatchRow,
} from '@/lib/receivableMatch'
import { fetchCustomerNumbers } from '@/lib/partyData'
import { receivableAccountPath, type ReceivableTone } from '@/lib/receivables'
import { fetchReceivableBalances } from '@/lib/receivablesData'

const CHIP_TONE: Record<MatchChip, ReceivableTone> = {
  all: 'neutral',
  different: 'danger',
  same: 'success',
  missing: 'info',
  file_only: 'neutral',
}

type FileState =
  | { status: 'none' | 'reading' | 'failed' | 'empty' }
  | { status: 'ready'; balances: FileBalance[] }

/**
 * «مطابقة الارصدة» (/receivables/match, owner 2026-12-31): the balances file
 * of the accounting program against what the receivables hold, by «رقم
 * العميل», else by the company name. The file is read in the browser and kept nowhere: it is
 * never uploaded, and nothing is written. For `receivables.manage` only.
 */
export function ReceivableMatchScreen({ onBack }: { onBack: () => void }) {
  const { can } = usePermissions()
  // Fail closed: `can` answers false until the permissions are ready.
  if (!can('receivables.manage')) return null
  return (
    <ToastProvider>
      <MatchPage onBack={onBack} />
    </ToastProvider>
  )
}

function MatchPage({ onBack }: { onBack: () => void }) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  // Only the last file chosen counts, however long an earlier one takes.
  const latest = useRef(0)
  const [file, setFile] = useState<FileState>({ status: 'none' })
  // null = the default chip of the result.
  const [chosen, setChosen] = useState<MatchChip | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[0])
  const [exporting, setExporting] = useState(false)

  const balances = file.status === 'ready' ? file.balances : null
  const clients = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        if (!balances) return null
        const [rows, numbers] = await Promise.all([
          fetchReceivableBalances(signal),
          fetchCustomerNumbers(signal),
        ])
        return rows.map((row) => ({
          ...row,
          customer_number: numbers.get(row.company_id) ?? null,
        }))
      },
      [balances],
    ),
  )
  const rows = useMemo(
    () =>
      balances && clients.status === 'ready' && clients.data
        ? matchBalances(balances, clients.data)
        : null,
    [balances, clients.data, clients.status],
  )

  const choose = () => input.current?.click()
  const readFile = async (picked: File) => {
    const run = ++latest.current
    setFile({ status: 'reading' })
    setChosen(null)
    setPage(1)
    try {
      const [{ readBalancesWorkbook }, data] = await Promise.all([
        import('@/lib/receivableMatchWorkbook'),
        picked.arrayBuffer(),
      ])
      const read = readBalancesWorkbook(data)
      if (run !== latest.current) return
      setFile(
        read.length > 0
          ? { status: 'ready', balances: read }
          : { status: 'empty' },
      )
    } catch {
      if (run === latest.current) setFile({ status: 'failed' })
    }
  }

  const nameOf = (row: MatchRow) =>
    row.client ? clientName(lang, row.client) : (row.fileName ?? '—')
  const chip = chosen ?? (rows ? defaultMatchChip(rows) : 'all')
  const shown = rows ? rowsOfChip(rows, chip) : []

  const exportShown = async () => {
    setExporting(true)
    try {
      const { exportRowsToExcel } = await import('@/lib/excelExport')
      exportRowsToExcel(
        t('rcvMatchTitle'),
        matchExcelColumns(t, nameOf),
        shown,
        { fileName: t('rcvMatchTitle'), rtl: lang === 'ar' },
      )
    } catch {
      toast({ title: t('exportFailed'), tone: 'danger' })
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('rcvMatchTitle')}
        onBack={onBack}
        backLabel={t('receivables')}
        actions={
          file.status === 'ready' ? (
            <>
              <Button
                variant="outline"
                icon={<Upload size={16} aria-hidden="true" />}
                onClick={choose}
              >
                {t('rcvMatchOtherFile')}
              </Button>
              <Button
                variant="outline"
                icon={<Download size={16} aria-hidden="true" />}
                loading={exporting}
                disabled={shown.length === 0}
                onClick={() => void exportShown()}
              >
                {t('exportExcel')}
              </Button>
            </>
          ) : undefined
        }
      />
      <input
        ref={input}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        aria-label={t('rcvMatchUpload')}
        onChange={(event) => {
          const picked = event.target.files?.[0]
          // The same file can be chosen again.
          event.target.value = ''
          if (picked) void readFile(picked)
        }}
      />

      {file.status === 'none' ? (
        <div
          className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            const dropped = event.dataTransfer.files[0]
            if (dropped) void readFile(dropped)
          }}
        >
          <FileSpreadsheet
            size={28}
            aria-hidden="true"
            className="text-muted"
          />
          <Button
            variant="primary"
            icon={<Upload size={16} aria-hidden="true" />}
            onClick={choose}
          >
            {t('rcvMatchUpload')}
          </Button>
          <p className="text-sm text-muted">{t('rcvMatchUploadHint')}</p>
        </div>
      ) : file.status === 'failed' || file.status === 'empty' ? (
        <ErrorState
          title={t(
            file.status === 'failed' ? 'rcvMatchReadError' : 'rcvMatchNoClients',
          )}
          onRetry={choose}
          retryLabel={t('rcvMatchOtherFile')}
        />
      ) : file.status === 'ready' && clients.status === 'failed' ? (
        <ErrorState
          title={t('rcvListLoadError')}
          onRetry={clients.reload}
        />
      ) : !rows ? (
        <div className="space-y-4" aria-busy="true">
          <span className="sr-only" role="status">
            {t('loading')}
          </span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          <MatchFigures rows={rows} />
          <MatchChips
            rows={rows}
            value={chip}
            onChange={(next) => {
              setChosen(next)
              setPage(1)
            }}
          />
          {shown.length === 0 ? (
            <EmptyState
              icon={<Users size={28} aria-hidden="true" />}
              title={t('noResults')}
            />
          ) : (
            <>
              <MatchTable
                rows={shown.slice((page - 1) * pageSize, page * pageSize)}
                nameOf={nameOf}
              />
              <DataListPagination
                page={page}
                pageSize={pageSize}
                total={shown.length}
                onPage={setPage}
                onPageSize={(size) => {
                  setPageSize(size)
                  setPage(1)
                }}
              />
            </>
          )}
        </>
      )}
    </div>
  )
}

function MatchFigures({ rows }: { rows: readonly MatchRow[] }) {
  const { t } = useI18n()
  const totals = matchTotals(rows)
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <FigureCard
        tone="info"
        icon={<Building2 />}
        title={t('rcvMatchAccounting')}
        value={<Price value={totals.accounting} />}
      />
      <FigureCard
        tone="info"
        icon={<Wallet />}
        title={t('rcvMatchOurs')}
        value={<Price value={totals.ours} />}
      />
      <FigureCard
        tone={isDifferent(totals.difference) ? 'danger' : 'success'}
        icon={<Scale />}
        title={t('rcvMatchDifference')}
        value={<Price value={totals.difference} />}
      />
      <FigureCard
        tone={totals.different > 0 ? 'danger' : 'success'}
        icon={<Users />}
        title={t('rcvMatchDifferentClients')}
        value={<bdi dir="ltr">{totals.different}</bdi>}
      />
    </div>
  )
}

function MatchChips({
  rows,
  value,
  onChange,
}: {
  rows: readonly MatchRow[]
  value: MatchChip
  onChange: (value: MatchChip) => void
}) {
  const { t } = useI18n()
  const counts = matchChipCounts(rows)
  const chips = MATCH_CHIPS.map(
    (chip): ReceivableChip<MatchChip> => ({
      value: chip,
      label: MATCH_CHIP_LABEL[chip],
      tone: CHIP_TONE[chip],
      count: counts[chip],
    }),
  )
  return (
    <ReceivableChips
      chips={chips}
      value={value}
      onChange={onChange}
      label={t('rcvMatchTitle')}
    />
  )
}

function MatchTable({
  rows,
  nameOf,
}: {
  rows: MatchRow[]
  nameOf: (row: MatchRow) => string
}) {
  const { t } = useI18n()
  const amount = (value: number | null) =>
    value === null ? (
      <span className="text-muted">—</span>
    ) : (
      <Price value={value} />
    )
  const columns: DataTableColumn<MatchRow>[] = [
    {
      key: 'client',
      header: t('rcvMatchClient'),
      // A long name wraps, so the difference stays in view.
      width: '40%',
      cell: (row) =>
        row.client ? (
          <ReceivableAccountLink
            href={receivableAccountPath(row.client.company_id)}
            companyId={row.client.company_id}
            className="block min-w-32 whitespace-normal font-semibold hover:underline"
          >
            {nameOf(row)}
          </ReceivableAccountLink>
        ) : (
          <span className="block min-w-32 whitespace-normal font-semibold">
            {nameOf(row)}
          </span>
        ),
    },
    {
      key: 'accounting',
      header: t('rcvMatchAccounting'),
      align: 'end',
      cell: (row) => amount(row.accounting),
    },
    {
      key: 'ours',
      header: t('rcvMatchOurs'),
      align: 'end',
      cell: (row) => amount(row.ours),
    },
    {
      key: 'difference',
      header: t('rcvMatchDifference'),
      align: 'end',
      cell: (row) => (
        <Price
          value={row.difference}
          className={cn(
            'font-semibold',
            isDifferent(row.difference) && 'text-danger',
          )}
        />
      ),
    },
  ]
  return (
    <DataTable
      size="md"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.key}
      caption={t('rcvMatchTitle')}
      cellTextClassName="text-[13px]"
      cellClassName="py-2"
    />
  )
}
