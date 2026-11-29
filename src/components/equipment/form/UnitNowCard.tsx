'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { FileText } from 'lucide-react'
import {
  AppLink,
  Button,
  Card,
  ErrorState,
  Skeleton,
  isPlainLeftClick,
} from '@/components/ui'
import { EquipmentStateBadge } from '@/components/equipment/EquipmentStateBadge'
import { DocsRing } from '@/components/equipmentDocuments/DocsRing'
import { useI18n } from '@/i18n/I18nContext'
import { supabase } from '@/lib/supabase'
import { localizedName } from '@/lib/localizedName'
import {
  parseEquipmentPresence,
  type EquipmentPresence,
} from '@/lib/equipmentPresence'
import {
  equipmentStateFromPresence,
  type EquipmentState,
} from '@/lib/equipmentState'
import { saudiDay } from '@/lib/inquiryYear'
import { isSupplierUnit, type DocumentSummary } from '@/lib/equipmentDocuments'
import { fetchSummaries } from '@/lib/equipmentDocumentsData'

type Loaded =
  | { status: 'loading' }
  | { status: 'failed' }
  | {
      status: 'ready'
      presence: EquipmentPresence
      state: EquipmentState
      /** null: no document permission or a unit of «مالك اخر». */
      summary: DocumentSummary | null | undefined
      summaryFailed: boolean
    }

/** Whole Saudi days from an instant to now, the first day counted. */
function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null
  const start = Date.parse(iso)
  return Number.isFinite(start) ? saudiDay(now) - saudiDay(start) + 1 : null
}

/**
 * «المعدة الان» beside the edit page (approved in Figma 2026-11-28): the
 * state and the place from the movements (`get_equipment_presence`, as the
 * unit page reads them) and, for a reader of the documents, the ring of its
 * required documents with a link to its documents tab. Documents are never
 * edited from the form.
 */
export function UnitNowCard({
  equipmentId,
  ownership,
  assetStatus,
  showDocuments,
  confirmLeave,
}: {
  equipmentId: string
  ownership: string
  assetStatus: string | null | undefined
  /** `equipment.documents.view`. */
  showDocuments: boolean
  /** Asked before the documents link leaves the page. */
  confirmLeave: () => Promise<boolean>
}) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const docs = showDocuments && !isSupplierUnit(ownership)

  useEffect(() => {
    const controller = new AbortController()
    setLoaded({ status: 'loading' })
    void (async () => {
      const [presenceResult, summary] = await Promise.all([
        supabase
          .rpc('get_equipment_presence', { p_equipment_id: equipmentId })
          .abortSignal(controller.signal),
        docs
          ? fetchSummaries([equipmentId], controller.signal).then(
              (map) => ({ value: map.get(equipmentId) ?? null, failed: false }),
              () => ({ value: undefined, failed: true }),
            )
          : Promise.resolve({ value: null, failed: false }),
      ])
      if (controller.signal.aborted) return
      const presence = presenceResult.error
        ? null
        : parseEquipmentPresence(presenceResult.data)
      if (!presence) return setLoaded({ status: 'failed' })
      setLoaded({
        status: 'ready',
        presence,
        state:
          presence.state ??
          equipmentStateFromPresence({
            workshop_open: presence.workshopOpen,
            workshop_purpose: presence.workshopPurpose,
            site_open: presence.siteOpen,
          }),
        summary: summary.value,
        summaryFailed: summary.failed,
      })
    })()
    return () => controller.abort()
  }, [equipmentId, docs, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const href = `/equipment/${encodeURIComponent(equipmentId)}?tab=documents`

  let body: ReactNode
  if (loaded.status === 'loading')
    body = (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-5 w-full" />
        <Skeleton className="h-5 w-full" />
        {docs && <Skeleton className="h-10 w-full" />}
      </div>
    )
  else if (loaded.status === 'failed')
    body = (
      <ErrorState
        title={t('eqFormUnitNowLoadError')}
        onRetry={retry}
        className="p-4"
      />
    )
  else {
    const { presence, state, summary } = loaded
    const now = Date.now()
    const project =
      localizedName(lang, presence.siteProjectNameAr, presence.siteProjectNameEn) ||
      localizedName(lang, presence.siteCompanyNameAr, presence.siteCompanyNameEn)
    const [place, since] = presence.workshopOpen
      ? [t('workshopLocation'), presence.workshopEntryAt]
      : presence.siteOpen
        ? [project || t('inquiryStateSite'), presence.siteEntryAt]
        : [null, null]
    const days = daysSince(since, now)
    body = (
      <>
        <dl className="space-y-3 text-[13px]">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted">{t('eqFormUnitNowState')}</dt>
            <dd>
              <EquipmentStateBadge
                size="sm"
                state={state}
                assetStatus={assetStatus}
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted">{t('eqFormUnitNowPlace')}</dt>
            <dd className="min-w-0 truncate font-semibold">
              {place
                ? days !== null
                  ? t('eqFormUnitNowSince')
                      .replace('{place}', place)
                      .replace('{days}', String(days))
                  : place
                : t('eqFormUnitNowOutside')}
            </dd>
          </div>
        </dl>
        {docs && (
          <div className="space-y-3 border-t pt-3">
            <div className="flex items-center justify-between gap-3 text-[13px]">
              <span className="text-muted">{t('eqFormUnitNowDocs')}</span>
              {loaded.summaryFailed ? (
                <span className="text-xs text-danger">
                  {t('eqDocErrLoadFailed')}
                </span>
              ) : summary && summary.required_count > 0 ? (
                <span className="flex items-center gap-2">
                  {summary.expired_count > 0 && (
                    <span className="text-xs font-semibold text-danger">
                      {t('eqDocExpiredCount').replace(
                        '{count}',
                        String(summary.expired_count),
                      )}
                    </span>
                  )}
                  <DocsRing
                    size={40}
                    required={summary.required_count}
                    uploaded={summary.uploaded_count}
                    expired={summary.expired_count}
                  />
                </span>
              ) : (
                <span className="text-xs text-muted">
                  {t('eqFormDocsNoneRequired')}
                </span>
              )}
            </div>
            <Button asChild variant="outline" size="sm">
              <AppLink
                href={href}
                onClick={(event) => {
                  if (!isPlainLeftClick(event)) return
                  event.preventDefault()
                  void confirmLeave().then((leave) => {
                    if (leave) router.push(href)
                  })
                }}
              >
                <FileText size={14} aria-hidden="true" />
                {t('eqFormManageDocs')}
              </AppLink>
            </Button>
            <p className="text-[11px] text-muted">{t('eqFormDocsNotHere')}</p>
          </div>
        )}
      </>
    )
  }

  return (
    <Card className="space-y-3 p-5 max-sm:p-4">
      <h2 className="text-sm font-semibold">{t('eqFormUnitNowTitle')}</h2>
      {body}
    </Card>
  )
}
