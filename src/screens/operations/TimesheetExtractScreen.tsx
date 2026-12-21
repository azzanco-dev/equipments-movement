'use client'

import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Download, FileSpreadsheet, RotateCcw, ScanLine, Upload } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  Button,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  Spinner,
  StatCard,
  cn,
} from '@/components/ui'
import { countRows } from '@/lib/timesheetRead'
import type {
  ExtractErrorCode,
  ExtractJob,
  ExtractProgress,
  ExtractResult,
} from '@/lib/timesheetExtractRun'

/**
 * «استخراج كروت الساعات» (/timesheet-extract, owner 2026-12-21, migration
 * 0266): upload a client's timesheet (a PDF of any number of pages, or
 * pictures), the program reads it tile by tile with Mistral OCR and gives an
 * Excel file. The summary names every row whose days do not sum to its
 * printed total, and an incomplete reading says so and offers a retry of the
 * tiles that failed. Gated by `timesheets.extract` (fail closed); the route
 * checks the key again. Nothing is written to the database.
 */
export function TimesheetExtractScreen() {
  const { t } = useI18n()
  const { can } = usePermissions()
  if (!can('timesheets.extract'))
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={t('timesheetExtractTitle')} />
        <EmptyState title={t('timesheetExtractNotAllowed')} />
      </div>
    )
  return <TimesheetExtract />
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'reading'; progress: ExtractProgress }
  | { kind: 'done'; result: ExtractResult }
  | { kind: 'failed'; code: ExtractErrorCode }

const ERROR_KEYS: Record<ExtractErrorCode, TranslationKey> = {
  file_unsupported: 'timesheetExtractErrFileType',
  file_too_large: 'timesheetExtractErrFileSize',
  pdf_unreadable: 'timesheetExtractErrPdf',
  too_many_pages: 'timesheetExtractErrPages',
  render_failed: 'timesheetExtractErrRender',
  unauthorized: 'timesheetExtractErrSession',
  forbidden: 'timesheetExtractNotAllowed',
  ocr_not_configured: 'timesheetExtractErrNotConfigured',
  ocr_auth_failed: 'timesheetExtractErrNotConfigured',
  ocr_rate_limited: 'timesheetExtractErrBusy',
  ocr_timeout: 'timesheetExtractErrService',
  ocr_connection_failed: 'timesheetExtractErrService',
  ocr_provider_unavailable: 'timesheetExtractErrService',
  ocr_invalid_response: 'timesheetExtractErrService',
  network: 'timesheetExtractErrService',
  failed: 'timesheetExtractErrService',
  ocr_image_rejected: 'timesheetExtractErrTileRejected',
  image_too_large: 'timesheetExtractErrTileRejected',
  no_table: 'timesheetExtractErrNoTable',
}

function TimesheetExtract() {
  const { t } = useI18n()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportFailed, setExportFailed] = useState(false)
  const jobRef = useRef<ExtractJob | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(
    () => () => {
      abortRef.current?.abort()
      jobRef.current?.close()
    },
    [],
  )

  const busy = phase.kind === 'preparing' || phase.kind === 'reading'

  async function read(job: ExtractJob) {
    const run = await import('@/lib/timesheetExtractRun')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const result = await run.runJob(
        job,
        (progress) => {
          if (!controller.signal.aborted) setPhase({ kind: 'reading', progress })
        },
        controller.signal,
      )
      if (!controller.signal.aborted) setPhase({ kind: 'done', result })
    } catch (error) {
      if (controller.signal.aborted) return
      setPhase({
        kind: 'failed',
        code: error instanceof run.ExtractError ? error.code : 'failed',
      })
    }
  }

  async function start(picked: File[]) {
    abortRef.current?.abort()
    jobRef.current?.close()
    jobRef.current = null
    setFiles(picked)
    setExportFailed(false)
    if (picked.length === 0) return
    setPhase({ kind: 'preparing' })
    const run = await import('@/lib/timesheetExtractRun')
    let job: ExtractJob
    try {
      job = await run.prepareJob(picked)
    } catch (error) {
      setPhase({
        kind: 'failed',
        code: error instanceof run.ExtractError ? error.code : 'render_failed',
      })
      return
    }
    jobRef.current = job
    await read(job)
  }

  function retry() {
    if (jobRef.current) void read(jobRef.current)
    else void start(files)
  }

  function cancel() {
    abortRef.current?.abort()
    jobRef.current?.close()
    jobRef.current = null
    setPhase({ kind: 'idle' })
    setFiles([])
  }

  async function download(result: ExtractResult) {
    setExporting(true)
    setExportFailed(false)
    try {
      const [{ buildTimesheetWorkbookSheets, timesheetFileName }, { exportStyledSheetsToExcel }] =
        await Promise.all([import('@/lib/timesheetExcel'), import('@/lib/excelExport')])
      const sheets = buildTimesheetWorkbookSheets(result.pages, {
        calculated: t('timesheetExtractColCalculated'),
        difference: t('timesheetExtractColDifference'),
        workedDays: t('timesheetExtractColWorkedDays'),
        total: t('timesheetExtractRowTotal'),
        page: (n) => t('timesheetExtractSheetPage').replace('{n}', String(n)),
        column: (n) => t('timesheetExtractColumnN').replace('{n}', String(n)),
        note: (fileName, page) =>
          t('timesheetExtractSheetNote')
            .replace('{file}', fileName)
            .replace('{page}', String(page)),
        lessCertain: t('timesheetExtractSheetLessCertain'),
        incomplete: t('timesheetExtractSheetIncomplete'),
      })
      exportStyledSheetsToExcel(sheets, timesheetFileName(result.pages))
    } catch {
      setExportFailed(true)
    } finally {
      setExporting(false)
    }
  }

  function pick(list: FileList | null) {
    if (!list || list.length === 0) return
    void start(Array.from(list))
  }

  function drop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    setDragging(false)
    if (!busy) pick(event.dataTransfer.files)
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('timesheetExtractTitle')}
        description={t('timesheetExtractDescription')}
      />

      {phase.kind === 'idle' && (
        <Card>
          <label
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={cn(
              'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed bg-surface px-4 py-10 text-center transition-colors duration-200 focus-within:border-primary',
              dragging && 'border-info bg-info-soft',
            )}
          >
            <Upload size={28} aria-hidden="true" className="text-muted" />
            <span className="text-sm font-medium">{t('timesheetExtractDrop')}</span>
            <span className="text-xs text-muted">{t('timesheetExtractFormats')}</span>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="application/pdf,.pdf,image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(event) => {
                pick(event.target.files)
                event.target.value = ''
              }}
            />
          </label>
        </Card>
      )}

      {phase.kind !== 'idle' && files.length > 0 && (
        <p className="text-sm text-muted">
          {t('timesheetExtractFiles')}{' '}
          {files.map((file, index) => (
            <bdi key={`${file.name}-${index}`} dir="ltr" className="font-medium text-fg">
              {index > 0 ? '، ' : ''}
              {file.name}
            </bdi>
          ))}
        </p>
      )}

      {phase.kind === 'preparing' && (
        <Card className="flex items-center gap-3">
          <Spinner size="sm" />
          <span className="text-sm">{t('timesheetExtractPreparing')}</span>
        </Card>
      )}

      {phase.kind === 'reading' && (
        <ReadingCard progress={phase.progress} onCancel={cancel} />
      )}

      {phase.kind === 'failed' && (
        <Notice
          tone="danger"
          title={t('timesheetExtractFailedTitle')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={retry} icon={<RotateCcw size={14} />}>
                {t('timesheetExtractRetry')}
              </Button>
              <Button size="sm" variant="ghost" onClick={cancel}>
                {t('timesheetExtractOtherFile')}
              </Button>
            </div>
          }
        >
          {t(ERROR_KEYS[phase.code])}
        </Notice>
      )}

      {phase.kind === 'done' && (
        <ResultView
          result={phase.result}
          exporting={exporting}
          exportFailed={exportFailed}
          onDownload={() => void download(phase.result)}
          onRetry={retry}
          onReset={cancel}
          errorText={(code) => t(ERROR_KEYS[code])}
        />
      )}
    </div>
  )
}

function ReadingCard({
  progress,
  onCancel,
}: {
  progress: ExtractProgress
  onCancel: () => void
}) {
  const { t } = useI18n()
  const total = Math.max(progress.total, progress.done, 1)
  const percent = Math.round((progress.done / total) * 100)
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <ScanLine size={20} aria-hidden="true" className="text-muted" />
        <span className="flex-1 text-sm font-medium">
          {t('timesheetExtractReading')
            .replace('{done}', String(progress.done))
            .replace('{total}', String(total))}
        </span>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-bg"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={progress.done}
        aria-label={t('timesheetExtractProgressLabel')}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-xs text-muted">{t('timesheetExtractReadingHint')}</p>
    </Card>
  )
}

function ResultView({
  result,
  exporting,
  exportFailed,
  onDownload,
  onRetry,
  onReset,
  errorText,
}: {
  result: ExtractResult
  exporting: boolean
  exportFailed: boolean
  onDownload: () => void
  onRetry: () => void
  onReset: () => void
  errorText: (code: ExtractErrorCode) => string
}) {
  const { t } = useI18n()
  const rows = result.pages.flatMap((page) =>
    page.rows.map((row) => ({ ...row, pageNumber: page.pageNumber, fileName: page.fileName })),
  )
  const counts = countRows(rows)
  const many = result.pages.length > 1
  const where = (row: { pageNumber: number }) =>
    many ? `${t('timesheetExtractSheetPage').replace('{n}', String(row.pageNumber))} · ` : ''
  const mismatched = rows.filter((row) => row.status === 'mismatch')
  const unread = rows.filter((row) => row.status === 'unread')
  const noTotal = rows.filter((row) => row.status === 'no_total' || row.status === 'no_days')
  const failedTiles = result.pages.reduce((sum, page) => sum + page.failedTiles, 0)
  const firstError = result.pages.find((page) => page.error)?.error ?? 'failed'
  const unruled = result.pages.filter((page) => !page.ruled)
  const format = (value: number) => String(Math.round(value * 100) / 100)

  return (
    <div className="flex flex-col gap-4">
      {!result.complete && (
        <Notice
          tone="danger"
          title={t('timesheetExtractIncompleteTitle')}
          action={
            <Button size="sm" onClick={onRetry} icon={<RotateCcw size={14} />}>
              {t('timesheetExtractRetry')}
            </Button>
          }
        >
          {t('timesheetExtractIncompleteBody')
            .replace('{count}', String(failedTiles))
            .replace('{reason}', errorText(firstError))}
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('timesheetExtractStatPages')} value={result.pages.length} />
        <StatCard label={t('timesheetExtractStatRows')} value={counts.rows} />
        <StatCard
          label={t('timesheetExtractStatOk')}
          value={counts.ok}
          tone={counts.ok > 0 ? 'success' : 'neutral'}
        />
        <StatCard
          label={t('timesheetExtractStatMismatch')}
          value={counts.mismatch + counts.unread}
          tone={counts.mismatch + counts.unread > 0 ? 'warning' : 'neutral'}
        />
      </div>

      {unruled.length > 0 && (
        <Notice tone="warning" title={t('timesheetExtractUnruledTitle')}>
          {t('timesheetExtractUnruledBody').replace(
            '{pages}',
            unruled.map((page) => String(page.pageNumber)).join('، '),
          )}
        </Notice>
      )}

      {mismatched.length > 0 && (
        <Notice tone="warning" title={t('timesheetExtractMismatchTitle')}>
          <ul className="flex flex-col gap-1">
            {mismatched.map((row) => (
              <li key={`${row.fileName}-${row.pageNumber}-${row.gridRow}`}>
                {where(row)}
                <bdi dir="ltr" className="font-medium">
                  {row.key}
                </bdi>
                {': '}
                {t('timesheetExtractMismatchLine')
                  .replace('{calculated}', format(row.calculated))
                  .replace('{printed}', format(row.printed ?? 0))}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {unread.length > 0 && (
        <Notice tone="danger" title={t('timesheetExtractUnreadTitle')}>
          <ul className="flex flex-col gap-1">
            {unread.map((row) => (
              <li key={`${row.fileName}-${row.pageNumber}-${row.gridRow}`}>
                {where(row)}
                <bdi dir="ltr" className="font-medium">
                  {row.key}
                </bdi>
                {': '}
                {row.keyConflict
                  ? t('timesheetExtractUnreadKey')
                  : t('timesheetExtractUnreadLine')}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {noTotal.length > 0 && (
        <Notice tone="info" title={t('timesheetExtractNoTotalTitle')}>
          {noTotal.map((row, index) => (
            <span key={`${row.fileName}-${row.pageNumber}-${row.gridRow}`}>
              {index > 0 ? '، ' : ''}
              {where(row)}
              <bdi dir="ltr">{row.key}</bdi>
            </span>
          ))}
        </Notice>
      )}

      {result.complete && mismatched.length === 0 && unread.length === 0 && counts.rows > 0 && (
        <Notice tone="success">{t('timesheetExtractAllMatch')}</Notice>
      )}

      {exportFailed && <Notice tone="danger">{t('timesheetExtractExportFailed')}</Notice>}

      <div className="flex flex-wrap gap-2">
        <Button
          variant={result.complete ? 'primary' : 'outline'}
          loading={exporting}
          disabled={counts.rows === 0}
          onClick={onDownload}
          icon={result.complete ? <Download size={16} /> : <FileSpreadsheet size={16} />}
        >
          {result.complete ? t('timesheetExtractDownload') : t('timesheetExtractDownloadPartial')}
        </Button>
        <Button variant="ghost" onClick={onReset}>
          {t('timesheetExtractNew')}
        </Button>
      </div>
    </div>
  )
}
