'use client'

/**
 * The row of filters of «قائمة المستندات». The search is at the start edge
 * since 2026-12-24 (owner, «في قائمة المعدات رجع البحث يمين» / «والمستندات»;
 * it sat at the far end for a day): the search, the filters and the X in the
 * free room after them (it was moved there on 2026-12-23 because it pushed
 * the row), the sort alone at the far end, so nothing moves when the X shows.
 * On a phone the search takes the first line, then two controls a line, the X
 * always in its place (off until something is filtered). A missing document
 * has no expiry, so «ناقصة» has no period and no sort.
 */

import { X } from 'lucide-react'
import { SortMenu } from '@/components/data-list/SortMenu'
import { IconButton, MultiSelect, SearchInput } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENT_OWNERS,
  DOCUMENT_PERIOD_DAYS,
  OTHER_DOCUMENTS,
  equipmentDocumentListConfig,
  type DocumentFilterValues,
  type DocumentsCard,
} from '@/lib/equipmentDocumentList'
import type { DocumentTypeOption } from '@/lib/equipmentDocumentListData'
import type { OwnershipStatus } from '@/lib/types'
import { DocumentPeriodFilter } from './DocumentPeriodFilter'

/** The owners by their short names, as the home shows them. */
export const DOCUMENT_OWNER_LABEL: Record<OwnershipStatus, TranslationKey> = {
  alazani: 'adminHomeOwnerAlazani',
  takween: 'adminHomeOwnerTakween',
  third_party_f: 'adminHomeOwnerThirdPartyF',
  third_party_partnership_b: 'adminHomeOwnerThirdPartyB',
  external_supplier: 'adminHomeOwnerExternal',
}

/** The triggers in the sort button's look: the page background, the text
 *  colour even while nothing is picked, the same hover. */
const ROW_CLASS = cn(
  'grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center md:justify-between',
  '[&_.input]:bg-bg [&_.select-trigger]:!text-fg md:[&_.select-trigger]:!text-sm',
  '[&_.select-trigger:hover]:bg-surface-hover',
)

export interface DocumentsFiltersProps {
  /** The pressed card above the row. */
  card: DocumentsCard | null
  value: DocumentFilterValues
  onChange: (next: DocumentFilterValues) => void
  /** Something differs from a fresh visit. */
  active: boolean
  onClear: () => void
  types: readonly DocumentTypeOption[]
  searchInput: string
  onSearch: (value: string) => void
  sort: string
  direction: 'asc' | 'desc'
  onSort: (field: string, direction: 'asc' | 'desc') => void
}

export function DocumentsFilters({
  card,
  value,
  onChange,
  active,
  onClear,
  types,
  searchInput,
  onSearch,
  sort,
  direction,
  onSort,
}: DocumentsFiltersProps) {
  const { t } = useI18n()
  const set = (patch: Partial<DocumentFilterValues>) =>
    onChange({ ...value, ...patch })
  const clear = (className: string, disabled = false) => (
    <IconButton
      variant="ghost"
      label={t('eqListClear')}
      title={t('eqListClear')}
      icon={<X size={16} />}
      className={className}
      disabled={disabled}
      onClick={onClear}
    />
  )
  // A named document is never missing; the choice stays while it is picked.
  const missing = card === 'missing'
  const withOther = !missing || value.typeIds.includes(OTHER_DOCUMENTS)

  return (
    <div className={ROW_CLASS}>
      <div className="contents md:flex md:flex-wrap md:items-center md:gap-2">
        <div className="col-span-2 flex min-w-0 items-center gap-2 md:w-60 min-[1400px]:w-72">
          <div className="min-w-0 flex-1">
            <SearchInput
              value={searchInput}
              onValueChange={onSearch}
              placeholder={t('eqDocsListSearch')}
              aria-label={t('eqDocsListSearch')}
            />
          </div>
          {missing && clear('md:hidden', !active)}
        </div>
        <MultiSelect
          className="md:w-44 min-[1400px]:w-[236px]"
          aria-label={t('eqDocsListColDocument')}
          allLabel={t('eqDocsListColDocument')}
          heading={t('eqDocsListColDocument')}
          rowToggle
          applyOnDone
          summaryAfter={1}
          summaryLabel={(count) =>
            t('eqDocsListTypesCount').replace('{count}', String(count))
          }
          value={value.typeIds}
          options={[
            ...types.map((type) => ({ value: type.id, label: type.name })),
            ...(withOther
              ? [{ value: OTHER_DOCUMENTS, label: t('eqDocOther') }]
              : []),
          ]}
          onValueChange={(typeIds) => set({ typeIds })}
        />
        <MultiSelect
          className="md:w-[152px]"
          contentClassName="!w-[240px]"
          aria-label={t('ownershipStatus')}
          allLabel={t('ownershipStatus')}
          heading={t('ownershipStatus')}
          rowToggle
          applyOnDone
          summaryLabel={(count) =>
            t('eqListOwnersCount').replace('{count}', String(count))
          }
          value={value.owners}
          options={DOCUMENT_OWNERS.map((owner) => ({
            value: owner,
            label: t(DOCUMENT_OWNER_LABEL[owner]),
          }))}
          onValueChange={(owners) =>
            set({ owners: owners as OwnershipStatus[] })
          }
        />
        {card !== 'missing' && (
          <div className="min-w-0 md:w-40">
            <DocumentPeriodFilter
              value={value.period}
              days={DOCUMENT_PERIOD_DAYS[card ?? 'all']}
              onChange={(period) => set({ period })}
            />
          </div>
        )}
        {active && clear('hidden md:inline-flex')}
      </div>

      {/* ms-auto keeps the sort at the far end on a wrapped second line. */}
      <div className="contents md:ms-auto md:flex md:flex-wrap md:items-center md:gap-2">
        {/* On a phone the sort (or nothing) and the X share a cell. */}
        <div
          className={cn(
            'flex min-w-0 items-center justify-between gap-2',
            missing && 'hidden',
          )}
        >
          <SortMenu
            fields={equipmentDocumentListConfig.sortableFields.map((field) => ({
              key: field.key,
              label: t(field.label as TranslationKey),
            }))}
            sort={sort}
            direction={direction}
            onSort={onSort}
            // the field's name shows on a phone too, as drawn
            buttonClassName="[&>span]:!inline"
          />
          {clear('md:hidden', !active)}
        </div>
      </div>
    </div>
  )
}
