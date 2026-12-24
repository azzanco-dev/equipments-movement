'use client'

/**
 * The general filter of «قائمة المستندات» (owner 2026-12-23, his Figma frame
 * «لوحة المعدات»): four tinted cards that count UNITS. A press lists the
 * documents of that state, a second press clears it. The line under each
 * number says what is counted (0288).
 */

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  type LucideIcon,
} from 'lucide-react'
import { StatCard, type StatCardTone } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENTS_CARDS,
  type DocumentsCard,
} from '@/lib/equipmentDocumentList'

const LOOK: Record<
  DocumentsCard,
  {
    icon: LucideIcon
    tone: StatCardTone
    label: TranslationKey
    hint: TranslationKey
  }
> = {
  expired: {
    icon: AlertTriangle,
    tone: 'danger',
    label: 'eqDocsListCardExpired',
    hint: 'eqDocsListCardExpiredHint',
  },
  expiring: {
    icon: Clock,
    tone: 'warning',
    label: 'eqDocsListCardExpiring',
    hint: 'eqDocsListCardExpiringHint',
  },
  missing: {
    icon: FileText,
    tone: 'neutral',
    label: 'eqDocsListCardMissing',
    hint: 'eqDocsListCardMissingHint',
  },
  complete: {
    icon: CheckCircle2,
    tone: 'success',
    label: 'eqDocsListCardComplete',
    hint: 'eqDocsListCardCompleteHint',
  },
}

export function DocumentCards({
  units,
  pressed,
  onPress,
}: {
  /** null while the numbers load, «—» after a failed read. */
  units: Record<DocumentsCard, number> | 'failed' | null
  pressed: DocumentsCard | null
  /** The card to show; null clears the pressed one. */
  onPress: (card: DocumentsCard | null) => void
}) {
  const { t } = useI18n()
  return (
    <div
      role="group"
      aria-label={t('eqDocsListCardsLabel')}
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {DOCUMENTS_CARDS.map((card) => {
        const { icon: Icon, tone, label, hint } = LOOK[card]
        return (
          <StatCard
            key={card}
            tinted={tone}
            icon={<Icon size={18} />}
            label={t(label)}
            value={
              units === 'failed' ? '—' : units?.[card].toLocaleString('en-US')
            }
            hint={t(hint)}
            loading={units === null}
            pressed={pressed === card}
            onClick={() => onPress(pressed === card ? null : card)}
          />
        )
      })}
    </div>
  )
}
