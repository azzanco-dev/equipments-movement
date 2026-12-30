import { usePermissions } from '@/auth/PermissionsContext'
import { AppLink } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  completenessPercent,
  fetchDocumentCompleteness,
} from '@/lib/adminHomeDocuments'
import { EQUIPMENT_DOCUMENTS_PATH } from '@/lib/equipmentDocumentList'
import { EQUIPMENT_DOCUMENTS_VIEW } from '@/lib/equipmentDocuments'
import { CountUp } from './CountUp'
import { HomeBlock, ShareBar } from './HomeBlock'
import { CompletenessSkeleton } from './HomeSkeletons'
import { useAdminHomeSection } from './useAdminHomeSection'

export interface DocumentsCardProps {
  /** The shell opens «قائمة المستندات»: the block's body links to it. */
  canOpenDocuments: boolean
}

/**
 * «نسبة اكتمال مستندات المعدات» (owner 2026-12-29; on this branch since
 * 2026-12-30, «اضف لهم برضه قسم المستندات المكتملة», BESIDE «الدخول والخروج
 * اليومي», which stays here): the share of the units with every document they need
 * entered, and the share of the needed documents that are entered, each over
 * its two counts and a thin light bar. Entry, not validity: an expired
 * document counts as entered. Shown with `equipment.documents.view` only; the
 * database checks it again (0307, here `supabase/takween/t0004`).
 */
export function DocumentsCard(props: DocumentsCardProps) {
  const permissions = usePermissions()
  if (!permissions.can(EQUIPMENT_DOCUMENTS_VIEW)) return null
  return <DocumentsCardContent {...props} />
}

function DocumentsCardContent({ canOpenDocuments }: DocumentsCardProps) {
  const { t } = useI18n()
  const { data, loading, failed, retry } = useAdminHomeSection(
    fetchDocumentCompleteness,
  )

  const figures: {
    label: TranslationKey
    counts: TranslationKey
    done: number
    total: number
    shade: number
  }[] = data
    ? [
        {
          label: 'homeV2DocsUnits',
          counts: 'homeV2DocsUnitsCount',
          done: data.completeUnits,
          total: data.units,
          shade: 1,
        },
        {
          label: 'homeV2DocsEntered',
          counts: 'homeV2DocsEnteredCount',
          done: data.enteredDocuments,
          total: data.requiredDocuments,
          shade: 6,
        },
      ]
    : []

  const body = (
    <span className="block space-y-3">
      {figures.map((figure) => {
        const percent = completenessPercent(figure.done, figure.total)
        return (
          <span key={figure.label} className="block rounded-lg bg-surface p-3">
            <span className="block text-sm text-fg">{t(figure.label)}</span>
            <span className="mt-1 block text-2xl font-bold leading-tight tabular-nums">
              {percent === null ? (
                '—'
              ) : (
                <bdi dir="ltr">
                  <CountUp value={percent} />%
                </bdi>
              )}
            </span>
            <span className="mt-0.5 block text-xs tabular-nums text-muted">
              {percent === null
                ? t('homeV2DocsNone')
                : t(figure.counts)
                    .replace('{done}', figure.done.toLocaleString('en-US'))
                    .replace('{total}', figure.total.toLocaleString('en-US'))}
            </span>
            <ShareBar
              value={figure.done}
              total={figure.total}
              shade={figure.shade}
              className="mt-2 w-full"
            />
          </span>
        )
      })}
    </span>
  )

  return (
    <HomeBlock
      title="homeV2Docs"
      state={failed ? 'failed' : loading && !data ? 'loading' : 'ready'}
      onRetry={retry}
      skeleton={<CompletenessSkeleton />}
    >
      {canOpenDocuments ? (
        <AppLink
          href={EQUIPMENT_DOCUMENTS_PATH}
          className="block rounded-lg transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {body}
        </AppLink>
      ) : (
        body
      )}
    </HomeBlock>
  )
}
