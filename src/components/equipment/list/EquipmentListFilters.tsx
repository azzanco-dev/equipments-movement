'use client'

/**
 * The equipment list's filters BESIDE the search (owner 2026-11-28: «نقدر
 * نخلي الفلاتر لحال برا؟ بدال ماهي في dialog؟ بحكم انه قليل اصلا», approved
 * on the local preview), in the order of «قائمة المستندات». The search is
 * back at the start edge since 2026-12-24 («في قائمة المعدات رجع البحث
 * يمين»; it sat at the far end for a day): from the start edge the search,
 * المالك (a `MultiSelect`), الحالة التشغيلية (a `Select`, empty = all),
 * المورد (an `AsyncMultiSelect`, only while «مالك اخر» is picked), حالة الاصل
 * (a `Select`, «نشطة» by default), «جديدة» and a ghost X to clear in the free
 * room after them («زر الاكس … يدف الصف يمين»: it moves nothing there); the
 * sort alone at the far end. Every value lives in the unified list state
 * (URL); this component only maps the controls (`equipmentListState.ts`).
 */

import type { ReactNode } from 'react'
import {
  Building2,
  Gauge,
  Tag,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { ownershipBadge } from '@/lib/equipmentForm'
import type { OwnershipStatus } from '@/lib/types'
import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import { AsyncMultiSelect } from '@/components/data-list/AsyncMultiSelect'
import { SortMenu } from '@/components/data-list/SortMenu'
import { Checkbox, IconButton, MultiSelect, Select } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { INQUIRY_STATE_COLORS } from '@/components/inquiry/inquiryStyle'
import {
  ASSET_STATUS_CHOICES,
  EQUIPMENT_SORT_FIELDS,
  EXTERNAL_OWNER,
  LIST_OWNERS,
  STATE_CHOICES,
  equipmentListFiltersActive,
  type AssetStatusChoice,
  type EquipmentListFilterValues,
  type EquipmentSortField,
  type StateChoice,
} from './equipmentListState'

const STATUS_LABEL: Record<AssetStatusChoice, TranslationKey> = {
  all: 'all',
  active: 'equipmentStatusActive',
  sold: 'equipmentStatusSold',
  rental_ended: 'equipmentStatusRentalEnded',
}
const STATE_LABEL: Record<StateChoice, TranslationKey> = {
  site: 'eqListStateSite',
  maintenance: 'eqListStateMaintenance',
  parking: 'eqListStateParking',
  out: 'eqListStateOut',
  available: 'eqListStateAvailable',
}
/** The dot of each state, the light tint of its colour (as on the inquiry). */
const STATE_DOT: Record<StateChoice, string> = {
  site: INQUIRY_STATE_COLORS.site.tint,
  maintenance: INQUIRY_STATE_COLORS.maintenance.tint,
  parking: INQUIRY_STATE_COLORS.parking.tint,
  out: INQUIRY_STATE_COLORS.out_of_service.tint,
  available: INQUIRY_STATE_COLORS.unrecorded.tint,
}
const SORT_LABEL: Record<EquipmentSortField, TranslationKey> = {
  code: 'eqListSortCode',
  type: 'eqListSortType',
  created_at: 'eqListSortCreated',
  updated_at: 'eqListSortUpdated',
}
/** The row: 32 px controls, the select triggers in the sort button's look. */
const ROW_CLASS = cn(
  'flex flex-wrap items-center gap-2 md:justify-between',
  '[&_.input]:!h-8 [&_.input]:bg-bg',
  '[&_.select-trigger]:!text-sm [&_.select-trigger]:!text-fg',
  '[&_.select-trigger:hover]:bg-surface-hover',
)
/** The «الكل» entry of the state select (Radix reserves '' for "none"). */
const ALL_STATES = 'all'

/** A field's icon at its start edge; the control makes room with `ps-9`. No
 *  label above it: the field shows its own name while nothing is picked. */
function WithIcon({
  icon: Icon,
  className,
  children,
}: {
  icon: LucideIcon
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('relative', className)}>
      <Icon
        size={15}
        className="pointer-events-none absolute start-3 top-1/2 z-10 -translate-y-1/2 text-fg"
        aria-hidden="true"
      />
      {children}
    </div>
  )
}

export interface EquipmentListFiltersProps {
  value: EquipmentListFilterValues
  onChange: (next: EquipmentListFilterValues) => void
  /** Clears every filter back to a fresh visit (the defaults). */
  onClear: () => void
  /** The owners of a fresh visit for this user (the role default). */
  freshOwners?: readonly OwnershipStatus[]
  search: ReactNode
  /** How many units each state choice holds under the other filters
   *  (undefined while loading or after a failed count: no number shown). */
  stateCounts?: Partial<Record<StateChoice | typeof ALL_STATES, number>>
  supplierOptions: AsyncSearchSelectOption[]
  onSupplierOptions: (options: AsyncSearchSelectOption[]) => void
  loadSuppliers: (query: string) => Promise<AsyncSearchSelectOption[]>
  sort: string
  direction: 'asc' | 'desc'
  onSort: (field: string, direction: 'asc' | 'desc') => void
}

export function EquipmentListFilters({
  value,
  onChange,
  onClear,
  freshOwners = [],
  search,
  stateCounts,
  supplierOptions,
  onSupplierOptions,
  loadSuppliers,
  sort,
  direction,
  onSort,
}: EquipmentListFiltersProps) {
  const { t } = useI18n()
  const set = (patch: Partial<EquipmentListFilterValues>) =>
    onChange({ ...value, ...patch })
  const active = equipmentListFiltersActive(value, freshOwners)
  // a small X so the row keeps to one line; its name on hover
  const clear = (className: string, disabled = false) => (
    <IconButton
      variant="ghost"
      label={t('eqListClear')}
      title={t('eqListClear')}
      icon={<X size={16} />}
      className={cn('!h-8 !w-8', className)}
      disabled={disabled}
      onClick={onClear}
    />
  )
  const count = (key: StateChoice | typeof ALL_STATES) => {
    const n = stateCounts?.[key]
    return n === undefined ? null : (
      // on a phone the half-width field has no room for it beside the label
      <span className="text-xs text-muted max-sm:[.select-trigger_&]:hidden">
        {n.toLocaleString('en-US')}
      </span>
    )
  }

  return (
    // One row (owner 2026-11-29, «في صف واحد, بس اقصد justify-content-space»):
    // the search with the filters as one group at the start, the sort at the
    // end, the room between them, where the X shows without moving anything.
    // On a phone the search takes the first line, the controls flow under it
    // and the X keeps its place beside the sort, off until something is
    // filtered.
    // Every control of the row is 32 px high (owner 2026-11-29, «قلل الارتفاع
    // حق الكل الى 32»): the field triggers through their shared `.input`
    // class, the buttons through their own class. The select triggers look
    // like the sort button («وخلي شكلهم زي شكل حقل السورت»): the page
    // background, the text colour at 14 px even while nothing is picked (no
    // grey placeholder), the same hover.
    <div className={ROW_CLASS}>
      <div className="contents md:flex md:flex-wrap md:items-center md:gap-2">
        <div className="w-full sm:w-72">{search}</div>

        <WithIcon icon={UserRound} className="w-full sm:w-48">
          <MultiSelect
            triggerClassName="ps-9"
            aria-label={t('ownershipStatus')}
            allLabel={t('ownershipStatus')}
            heading={t('ownershipStatus')}
            contentClassName="!w-[280px]"
            rowToggle
            applyOnDone
            summaryLabel={(n) =>
              t('eqListOwnersCount').replace('{count}', String(n))
            }
            value={value.owners}
            options={LIST_OWNERS.map((owner) => ({
              value: owner,
              label: t(ownershipBadge(owner).key),
            }))}
            onValueChange={(next) => {
              const owners = next as OwnershipStatus[]
              // the supplier filter lives only while «مالك اخر» is picked
              set(
                owners.includes(EXTERNAL_OWNER)
                  ? { owners }
                  : { owners, suppliers: [] },
              )
              if (!owners.includes(EXTERNAL_OWNER)) onSupplierOptions([])
            }}
          />
        </WithIcon>

        {/* 208 px: the icon, the dot, «خارج الخدمة» and its count on one line */}
        <WithIcon icon={Gauge} className="w-[calc(50%-4px)] sm:w-52">
          <Select
            className="ps-9"
            aria-label={t('eqListFilterState')}
            heading={t('eqListFilterState')}
            placeholder={t('eqListFilterState')}
            value={value.state ?? ''}
            onValueChange={(next) =>
              set({ state: next === ALL_STATES ? null : (next as StateChoice) })
            }
            options={[
              {
                value: ALL_STATES,
                label: (
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    {t('all')}
                    {count(ALL_STATES)}
                  </span>
                ),
              },
              ...STATE_CHOICES.map((choice) => ({
                value: choice,
                label: (
                  <span className="inline-flex items-center gap-2 whitespace-nowrap">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: STATE_DOT[choice] }}
                      aria-hidden="true"
                    />
                    {t(STATE_LABEL[choice])}
                    {count(choice)}
                  </span>
                ),
              })),
            ]}
          />
        </WithIcon>

        {value.owners.includes(EXTERNAL_OWNER) && (
          <WithIcon icon={Building2} className="w-full sm:w-44">
            <AsyncMultiSelect
              className="[&_button]:ps-9"
              aria-label={t('supplierFilter')}
              allLabel={t('supplierFilter')}
              applyOnDone
              value={value.suppliers}
              selectedOptions={supplierOptions}
              onValueChange={(suppliers, options) => {
                onSupplierOptions(options)
                set({ suppliers })
              }}
              loadOptions={loadSuppliers}
            />
          </WithIcon>
        )}

        <WithIcon icon={Tag} className="w-[calc(50%-4px)] sm:w-32">
          <Select
            className="ps-9"
            aria-label={t('eqListFilterStatus')}
            heading={t('eqListFilterStatus')}
            value={value.status}
            onValueChange={(next) => set({ status: next as AssetStatusChoice })}
            options={ASSET_STATUS_CHOICES.map((status) => ({
              value: status,
              label: t(STATUS_LABEL[status]),
            }))}
          />
        </WithIcon>

        <div className="flex h-8 shrink-0 items-center whitespace-nowrap px-1">
          <Checkbox
            label={t('equipmentStateNew')}
            checked={value.isNew}
            onCheckedChange={(checked) => set({ isNew: checked === true })}
          />
        </div>

        {active && clear('hidden md:inline-flex')}
      </div>

      <div className="contents md:ms-auto md:flex md:flex-wrap md:items-center md:gap-2">
        {/* The site's own sort menu with «تصاعدي» / «تنازلي». */}
        <div className="shrink-0">
          <SortMenu
            fields={EQUIPMENT_SORT_FIELDS.map((field) => ({
              key: field,
              label: t(SORT_LABEL[field]),
            }))}
            sort={sort}
            direction={direction}
            onSort={onSort}
            buttonClassName="!h-8"
          />
        </div>
        {clear('md:hidden', !active)}
      </div>
    </div>
  )
}
