'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  AppLink,
  Button,
  Card,
  DataTable,
  ErrorState,
  InfoGrid,
  Notice,
  SectionHeader,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDateTime } from '@/lib/dateFormat'
import { supabase } from '@/lib/supabase'
import {
  parseWorkshopLinkStatus,
  runWorkshopLinkPass,
  type WorkshopLinkError,
  type WorkshopLinkFailure,
  type WorkshopLinkStatus,
} from '@/lib/workshopLink'

/** Passes of about half a minute: more than the first copy of every old
 *  movement needs, and an end if the server never says it is done. */
const MAX_PASSES = 60

const ERROR_KEYS: Record<WorkshopLinkError | 'unknown', TranslationKey> = {
  unit_not_found: 'workshopLinkErrorUnitNotFound',
  unit_ambiguous: 'workshopLinkErrorUnitAmbiguous',
  unit_other_owner: 'workshopLinkErrorUnitOtherOwner',
  unit_not_confirmed: 'workshopLinkErrorUnitNotConfirmed',
  unit_mismatch: 'workshopLinkErrorUnitMismatch',
  unit_already_linked: 'workshopLinkErrorUnitMismatch',
  recorder_not_found: 'workshopLinkErrorRecorder',
  sequence_conflict: 'workshopLinkErrorSequence',
  movement_in_other_unit: 'workshopLinkErrorOtherUnit',
  future_time: 'workshopLinkErrorFutureTime',
  company_not_set: 'workshopLinkErrorCompany',
  project_not_found: 'workshopLinkErrorProjectNotFound',
  project_ambiguous: 'workshopLinkErrorProjectAmbiguous',
  unit_in_workshop: 'workshopLinkErrorUnitInWorkshop',
  movement_in_use: 'workshopLinkErrorMovementInUse',
  photo_download_failed: 'workshopLinkErrorPhoto',
  photo_upload_failed: 'workshopLinkErrorPhoto',
  photo_failed: 'workshopLinkErrorPhoto',
  photo_limit: 'workshopLinkErrorPhoto',
  photo_invalid: 'workshopLinkErrorPhotoInvalid',
  target_unreachable: 'workshopLinkErrorUnreachable',
  target_sign_in_failed: 'workshopLinkErrorSignIn',
  source_sign_in_failed: 'workshopLinkErrorSignIn',
  target_refused: 'workshopLinkErrorRefused',
  source_refused: 'workshopLinkErrorRefused',
  misconfigured: 'workshopLinkErrorSettings',
  unknown: 'workshopLinkErrorUnknown',
}

type View =
  | { kind: 'loading' }
  | { kind: 'hidden' }
  | { kind: 'error' }
  | { kind: 'ready'; status: Extract<WorkshopLinkStatus, { configured: true }> }

/**
 * The workshop link on the integrations page (migration 0311, owner
 * 2026-12-29): what was copied to Takween's site, what is waiting, and which
 * units stopped and why, with «اعادة المحاولة». Shows nothing until the link
 * is set up, so it never appears on the site that receives the copies.
 */
export function WorkshopLinkSettings() {
  const { t } = useI18n()
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [running, setRunning] = useState(false)
  const [sent, setSent] = useState(0)
  const [runError, setRunError] = useState<TranslationKey | null>(null)
  const mounted = useRef(true)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('workshop_link_status')
    if (!mounted.current) return
    if (error) {
      // PGRST202: the migration is not applied yet, so there is no link.
      setView({ kind: error.code === 'PGRST202' ? 'hidden' : 'error' })
      return
    }
    const status = parseWorkshopLinkStatus(data)
    if (!status) setView({ kind: 'error' })
    else if (!status.configured) setView({ kind: 'hidden' })
    else setView({ kind: 'ready', status })
  }, [])

  useEffect(() => {
    mounted.current = true
    void load()
    return () => {
      mounted.current = false
    }
  }, [load])

  const retry = async () => {
    setRunning(true)
    setRunError(null)
    setSent(0)
    let startedAt: string | null = null
    let total = 0
    for (let pass = 0; pass < MAX_PASSES && mounted.current; pass += 1) {
      const answer = await runWorkshopLinkPass(supabase, startedAt)
      if (!mounted.current) return
      if (answer.kind !== 'ok') {
        setRunError(
          answer.kind === 'not_configured'
            ? 'workshopLinkErrorSettings'
            : ERROR_KEYS[answer.error],
        )
        break
      }
      startedAt = answer.startedAt
      total += answer.sent
      setSent(total)
      await load()
      if (!answer.more) break
    }
    if (!mounted.current) return
    await load()
    if (mounted.current) setRunning(false)
  }

  if (view.kind === 'loading' || view.kind === 'hidden') return null
  if (view.kind === 'error')
    return (
      <Card className="max-w-3xl">
        <ErrorState
          title={t('workshopLinkLoadFailed')}
          onRetry={() => void load()}
          className="p-4"
        />
      </Card>
    )

  const { status } = view
  const columns: DataTableColumn<WorkshopLinkFailure>[] = [
    {
      key: 'code',
      header: t('equipmentCode'),
      cell: (row) => (
        <AppLink href={`/equipment/${row.equipmentId}`} className="font-semibold">
          <bdi dir="ltr">{row.code}</bdi>
        </AppLink>
      ),
    },
    {
      key: 'reason',
      header: t('workshopLinkReason'),
      cell: (row) => (
        <span className="whitespace-normal">{t(ERROR_KEYS[row.error])}</span>
      ),
    },
    {
      key: 'movement',
      header: t('workshopLinkMovement'),
      cell: (row) =>
        row.movementId && row.movementAt ? (
          <AppLink href={`/movements/${row.movementId}`}>
            <bdi dir="ltr">{formatDateTime(row.movementAt, false)}</bdi>
          </AppLink>
        ) : (
          '—'
        ),
    },
    {
      key: 'last',
      header: t('workshopLinkLastAttempt'),
      cell: (row) =>
        row.lastAttemptAt ? (
          <bdi dir="ltr">{formatDateTime(row.lastAttemptAt, false)}</bdi>
        ) : (
          '—'
        ),
    },
  ]

  return (
    <Card className="max-w-3xl space-y-4">
      <SectionHeader
        as="h2"
        title={t('workshopLinkTitle')}
        description={t('workshopLinkDescription')}
      />
      <InfoGrid
        columns={3}
        items={[
          {
            key: 'waiting',
            label: t('workshopLinkWaiting'),
            value: <span className="tabular-nums">{status.waitingUnits}</span>,
          },
          {
            key: 'failed',
            label: t('workshopLinkFailed'),
            value: <span className="tabular-nums">{status.failedUnits}</span>,
          },
          {
            key: 'last',
            label: t('workshopLinkLastSent'),
            value: status.lastSentAt ? (
              <bdi dir="ltr">{formatDateTime(status.lastSentAt, false)}</bdi>
            ) : (
              '—'
            ),
          },
        ]}
      />
      {status.lastRunError && !running && !runError && (
        <Notice tone="warning" size="compact">
          {t(ERROR_KEYS[status.lastRunError])}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          icon={<RefreshCw size={16} aria-hidden="true" />}
          loading={running}
          disabled={status.waitingUnits + status.failedUnits === 0}
          onClick={() => void retry()}
        >
          {t('retry')}
        </Button>
        {running && (
          <span role="status" className="text-xs text-muted">
            {t('workshopLinkSending').replace('{count}', String(sent))}
          </span>
        )}
      </div>
      {runError && <Notice tone="danger">{t(runError)}</Notice>}
      {status.failures.length > 0 && (
        <DataTable
          columns={columns}
          rows={status.failures}
          rowKey={(row) => row.equipmentId}
        />
      )}
    </Card>
  )
}
