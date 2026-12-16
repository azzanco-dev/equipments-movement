import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Calendar,
  Clock,
  Coins,
  Edit2,
  FileText,
  Lock,
  MapPin,
  Percent,
  Plus,
  Receipt,
  StickyNote,
  Trash2,
  Truck,
  User,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useListRequest } from '@/components/data-list/useListRequest'
import { fetchProfileNames } from '@/components/details/profileNames'
import { PurchasingUnitCell } from '@/components/purchasing/PurchasingUnitCell'
import { MovementNoteMark } from '@/components/movement/MovementNoteMark'
import { useCardMovementNotes } from '@/components/movement/useMovementNotes'
import { AddContractCardsDialog } from '@/components/sales/AddContractCardsDialog'
import { ClientPoOptionsMenu } from '@/components/sales/ClientPoOptionsMenu'
import { ClientPoStatusBadge } from '@/components/sales/ClientPoStatusBadge'
import { CloseClientPoDialog } from '@/components/sales/CloseClientPoDialog'
import { EditClientPoDialog } from '@/components/sales/EditClientPoDialog'
import { EditClientPoLineDialog } from '@/components/sales/EditClientPoLineDialog'
import { ClientPoEventsTimeline } from '@/components/sales/EventTimeline'
import { QuantityCell } from '@/components/sales/QuantityCell'
import { SalePrice, SalePricesByUnit } from '@/components/sales/SalePrice'
import {
  PageTrailBar,
  Badge,
  Button,
  Card,
  DescriptionList,
  DetailHeader,
  EmptyState,
  ErrorState,
  IconButton,
  Notice,
  SectionHeader,
  Select,
  Skeleton,
  StatCard,
  ToastProvider,
  useConfirm,
  useToast,
  type DescriptionListItem,
} from '@/components/ui'
import { InfoGridSkeleton } from '@/components/ui/InfoGrid'
import { useI18n } from '@/i18n/I18nContext'
import { CompanyNumberChip } from '@/components/sales/UnitIdentityCell'
import { useTabTitle } from '@/components/TabTitle'
import { formatDate, formatDateTime } from '@/lib/dateFormat'
import { localizedName } from '@/lib/localizedName'
import { vatOf, withVat } from '@/lib/purchasing'
import {
  RENTAL_CONTRACTS_LIST_HREF,
  rentalContractDisplayNumber,
  rentalContractSecondaryNumber,
} from '@/lib/rentalContracts'
import {
  CLIENT_PO_EVENTS_LIMIT,
  clientPoFormMessage,
  clientPoTotalsByUnit,
  saleRateUnitOf,
} from '@/lib/sales'
import {
  CLIENT_PO_EVENT_SELECT,
  CLIENT_PO_LINE_SELECT,
  fetchRentalContract,
  removeContractLine,
  type ClientPoEventRow,
  type ClientPoLineRow,
  type RentalContractRow,
} from '@/lib/salesData'
import { supabase } from '@/lib/supabase'

export interface ClientPoDetailProps {
  poId: string
  onBack: () => void
  onOpenEquipment?: (equipmentId: string) => void
}

type SortKey = 'equipment' | 'price'
type SortDirection = 'asc' | 'desc'

/** The list the page returns to («عقود التاجير» › «حسب العقود»). */
export const CLIENT_POS_PATH = RENTAL_CONTRACTS_LIST_HREF

function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      <Skeleton className="h-7 w-40" />
      <div className="card space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-[26px] w-16 rounded-full" />
        </div>
        <Skeleton variant="text" className="w-56" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-[72px] w-full rounded-xl" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="card space-y-3 p-4 xl:col-start-3 xl:row-start-1">
          <Skeleton variant="text" className="w-24" />
          <InfoGridSkeleton count={6} columns={2} withIcon />
        </div>
        <div className="card space-y-3 p-4 xl:col-span-2 xl:col-start-1 xl:row-start-1">
          <Skeleton variant="text" className="w-28" />
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * The rental contract page (/sales/:id), the approved detail-page pattern as the
 * owner approved it on /ui-kit (2026-11-02): header card (the client's
 * number, status, the CLIENT company on its own line with the project under
 * it, «خيارات» for `sales.manage`), the summary strip (one amount per
 * price unit), the lines as wide cards with a sort select and a total
 * card, the facts card (above the lines below `xl`) and the event timeline
 * beside them from `xl`, and a bottom action bar on mobile. Reads through
 * RLS (`sales.view`); every write goes through the 0169 functions, which
 * check `sales.manage` again. No approval and no PDF on this side.
 */
export function ClientPoDetail(props: ClientPoDetailProps) {
  return (
    <ToastProvider>
      <ClientPoDetailInner {...props} />
    </ToastProvider>
  )
}

function ClientPoDetailInner({
  poId,
  onBack,
  onOpenEquipment,
}: ClientPoDetailProps) {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canManage = can('sales.manage')
  const [po, setPo] = useState<RentalContractRow | null>(null)
  useTabTitle(po ? rentalContractDisplayNumber(po) : undefined)
  const [lines, setLines] = useState<ClientPoLineRow[]>([])
  const [events, setEvents] = useState<ClientPoEventRow[]>([])
  const [createdByName, setCreatedByName] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [editing, setEditing] = useState<ClientPoLineRow | null>(null)
  const [removeMessage, setRemoveMessage] = useState<string | null>(null)
  const { confirm, confirmDialog } = useConfirm()
  const toast = useToast()
  const [editOpen, setEditOpen] = useState(false)
  const [closeOpen, setCloseOpen] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: 'equipment',
    direction: 'asc',
  })
  const startRequest = useListRequest()

  const fetchData = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    const signal = startRequest()
    const [poResult, linesResult, eventsResult] = await Promise.all([
      fetchRentalContract(poId).then(
        (row) => ({ data: row, error: null }),
        () => ({ data: null, error: true }),
      ),
      supabase
        .from('client_po_equipment')
        .select(CLIENT_PO_LINE_SELECT)
        .eq('client_po_id', poId)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .abortSignal(signal),
      supabase
        .from('client_po_events')
        .select(CLIENT_PO_EVENT_SELECT)
        .eq('client_po_id', poId)
        // Events of one transaction share created_at; seq keeps their order.
        .order('created_at', { ascending: false })
        .order('seq', { ascending: false })
        .limit(CLIENT_PO_EVENTS_LIMIT)
        .abortSignal(signal),
    ])
    if (signal.aborted) return
    const poRow = poResult.data
    // The events carry the actor's name; only the creator is looked up.
    const names = await fetchProfileNames(supabase, [poRow?.created_by], signal)
    if (signal.aborted) return
    setLoadError(
      Boolean(poResult.error || linesResult.error || eventsResult.error) ||
        names.failed,
    )
    setPo(poRow)
    setLines((linesResult.data as unknown as ClientPoLineRow[] | null) ?? [])
    setEvents((eventsResult.data as unknown as ClientPoEventRow[] | null) ?? [])
    setCreatedByName(
      (poRow?.created_by && names.names.get(poRow.created_by)) || null,
    )
    setLoadedId(poId)
    setLoading(false)
  }, [poId, startRequest])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // The movement notes of the lines' visits (owner 2026-12-16), read after
  // the lines through their cards; a failed read is no mark.
  const lineNotes = useCardMovementNotes(
    lines.map((line) => line.equipment_card_id),
  )

  if (loading && (loadedId !== poId || !po))
    return <PageSkeleton label={t('loading')} />
  if (!po)
    return (
      <div className="space-y-4">
        <PageTrailBar onBack={onBack} fallbackLabel={t('clientPoBackToList')} />
        {loadError ? (
          <ErrorState
            description={t('clientPoLoadError')}
            onRetry={fetchData}
          />
        ) : (
          <EmptyState
            icon={<FileText size={28} aria-hidden="true" />}
            title={t('clientPoNotFound')}
          />
        )}
      </div>
    )

  const open = po.status === 'open'
  const showActions = open && canManage
  const companyName = po.company
    ? localizedName(lang, po.company.name_ar, po.company.name_en)
    : '—'
  const projectName = po.project
    ? localizedName(lang, po.project.name_ar, po.project.name_en)
    : '—'
  // One total per price unit (a month, a day and an hour are never added).
  const { parts: totalsByUnit, unpriced } = clientPoTotalsByUnit(lines)
  // The rent unit every line shares, or null (none, or several).
  const lineUnits = new Set(lines.map((line) => saleRateUnitOf(line.rate_unit)))
  const sharedRateUnit =
    lineUnits.size === 1 ? ([...lineUnits][0] ?? null) : null
  // «نسبة {pct}%»: the digits and the sign after them as one LTR run.
  const [shiftPctBefore, shiftPctAfter = ''] =
    t('rentalFactShiftPct').split('{pct}')
  const codeOf = (equipmentId: string) =>
    lines.find((line) => line.card?.equipment?.id === equipmentId)?.card
      ?.equipment?.code ?? null

  const sortValue = (line: ClientPoLineRow): string | number => {
    switch (sort.key) {
      case 'price':
        return line.price === null ? -1 : Number(line.price)
      default:
        return line.card?.equipment?.code ?? ''
    }
  }
  // One PO holds a handful of lines (not a major list): sorted here.
  const sortedLines = [...lines].sort((a, b) => {
    const va = sortValue(a)
    const vb = sortValue(b)
    const cmp =
      typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), lang)
    return sort.direction === 'asc' ? cmp : -cmp
  })

  const facts: DescriptionListItem[] = [
    {
      key: 'company',
      icon: <Building2 size={16} />,
      label: t('clientPoCompany'),
      value: companyName,
    },
    {
      key: 'project',
      icon: <MapPin size={16} />,
      label: t('project'),
      value: projectName,
    },
    {
      key: 'reference',
      icon: <FileText size={16} />,
      label: t('rentalReferenceNumber'),
      value: po.po_number ?? '—',
      dir: 'ltr',
    },
    {
      key: 'internalNumber',
      icon: <FileText size={16} />,
      label: t('rentalInternalNumber'),
      value: po.contract_number,
      dir: 'ltr',
    },
    {
      key: 'issue',
      icon: <Calendar size={16} />,
      label: t('rentalStartDate'),
      value: formatDate(po.issue_date),
      dir: 'ltr',
    },
    {
      key: 'shiftPct',
      icon: <Percent size={16} />,
      label: t('rentalShift'),
      // 0235: «نسبة 20%», or «مبلغ ثابت» with the amount (and « / <unit> »
      // when every unit of the contract shares one rent unit).
      value:
        po.additional_shift_mode === 'amount' ? (
          <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
            <span>{t('rentalFactShiftAmount')}</span>
            {po.additional_shift_amount === null ? (
              '—'
            ) : (
              <SalePrice
                value={po.additional_shift_amount}
                unit={sharedRateUnit}
              />
            )}
          </span>
        ) : po.additional_shift_pct === null ? (
          '—'
        ) : (
          <span>
            {shiftPctBefore}
            <bdi dir="ltr" className="tabular-nums">
              {po.additional_shift_pct}
              {shiftPctAfter}
            </bdi>
          </span>
        ),
    },
    {
      key: 'createdBy',
      icon: <User size={16} />,
      label: t('supplierPoCreatedBy'),
      value: createdByName ?? '—',
    },
    {
      key: 'createdAt',
      icon: <Clock size={16} />,
      label: t('supplierPoCreatedAt'),
      value: formatDateTime(po.created_at),
      dir: 'ltr',
    },
    ...(po.closed_at
      ? [
          {
            key: 'closedAt',
            icon: <Lock size={16} />,
            label: t('supplierPoClosedAt'),
            value: formatDateTime(po.closed_at),
            dir: 'ltr' as const,
          },
        ]
      : []),
    {
      key: 'notes',
      icon: <StickyNote size={16} />,
      label: t('notes'),
      value: po.notes,
    },
  ]

  const optionsMenu = (className?: string) => (
    <ClientPoOptionsMenu
      className={className}
      onEdit={() => setEditOpen(true)}
      onClose={() => setCloseOpen(true)}
    />
  )

  const removeLine = async (line: ClientPoLineRow) => {
    const confirmed = await confirm({
      title: t('rentalRemoveLineTitle'),
      description: t('rentalRemoveLineDesc'),
      confirmLabel: t('rentalRemove'),
      tone: 'danger',
    })
    if (!confirmed) return
    setRemoveMessage(null)
    const result = await removeContractLine(line.id)
    if (result.error) {
      setRemoveMessage(
        clientPoFormMessage(result.error) === 'supplierPoSaveFailed'
          ? t('rentalRemoveLineFailed')
          : t(clientPoFormMessage(result.error)),
      )
      return
    }
    toast({ title: t('rentalLineRemoved'), tone: 'success' })
    fetchData()
  }

  const sortOptions: { value: SortKey; label: string }[] = [
    { value: 'equipment', label: t('supplierPoEquipmentField') },
    { value: 'price', label: t('salePrice') },
  ]
  const sortControls = (
    <div className="flex items-center gap-1.5">
      <Select
        size="sm"
        aria-label={t('sortBy')}
        className="w-[150px]"
        value={sort.key}
        onValueChange={(key) =>
          setSort((current) => ({ ...current, key: key as SortKey }))
        }
        options={sortOptions}
      />
      <IconButton
        size="sm"
        variant="outline"
        label={
          sort.direction === 'asc' ? t('sortDescending') : t('sortAscending')
        }
        icon={
          sort.direction === 'asc' ? (
            <ArrowUp size={14} aria-hidden="true" />
          ) : (
            <ArrowDown size={14} aria-hidden="true" />
          )
        }
        onClick={() =>
          setSort((current) => ({
            ...current,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
          }))
        }
      />
    </div>
  )

  const addButton = (
    <Button
      variant="primary"
      size="sm"
      icon={<Plus size={14} aria-hidden="true" />}
      onClick={() => setAddOpen(true)}
    >
      {t('rentalLinkUnits')}
    </Button>
  )

  return (
    <div className="space-y-4">
      <PageTrailBar onBack={onBack} fallbackLabel={t('clientPoBackToList')} />

      {loadError && (
        <Notice tone="danger" size="compact">
          {t('clientPoLoadError')}
        </Notice>
      )}
      {removeMessage && (
        <Notice tone="danger" size="compact">
          {removeMessage}
        </Notice>
      )}

      {/* 1. Header card: the client's number, the CLIENT, the project,
          actions, then the summary strip (no meta line). */}
      <div className="card space-y-4 p-4">
        <DetailHeader
          as="h1"
          identifier={rentalContractDisplayNumber(po)}
          identifierLtr
          subtitle={
            <span className="flex flex-col gap-0.5">
              {/* 0227: the internal number under a reference number. */}
              {rentalContractSecondaryNumber(po) && (
                <span
                  className="text-xs text-muted"
                  title={t('rentalInternalNumber')}
                >
                  <bdi dir="ltr">{rentalContractSecondaryNumber(po)}</bdi>
                </span>
              )}
              <span className="flex items-center gap-1.5 text-base font-semibold text-fg">
                <Building2
                  size={16}
                  aria-hidden="true"
                  className="text-muted"
                />
                {companyName}
              </span>
              <span className="flex items-center gap-1.5 text-sm text-muted">
                <MapPin size={14} aria-hidden="true" />
                {projectName}
              </span>
            </span>
          }
          badges={
            <>
              <ClientPoStatusBadge status={po.status} />
              {unpriced > 0 && (
                <Badge tone="warning">
                  {t('supplierPoNeedsPrices')} ({unpriced})
                </Badge>
              )}
            </>
          }
          actions={
            showActions ? (
              /* The same menu sits in the mobile bar. */
              <div className="hidden sm:flex">{optionsMenu()}</div>
            ) : undefined
          }
        />
        {/* 2. Summary strip: one amount per price unit. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label={t('supplierPoSummaryTotal')}
            value={<SalePricesByUnit parts={totalsByUnit} />}
            icon={<Coins size={18} />}
          />
          <StatCard
            label={t('supplierPoSummaryVat')}
            hint="15%"
            value={<SalePricesByUnit parts={totalsByUnit} amount={vatOf} />}
            icon={<Percent size={18} />}
          />
          <StatCard
            label={t('supplierPoSummaryTotalWithVat')}
            value={<SalePricesByUnit parts={totalsByUnit} amount={withVat} />}
            icon={<Receipt size={18} />}
          />
          <StatCard
            label={t('supplierPoEquipmentCount')}
            value={lines.length}
            hint={
              unpriced > 0
                ? `${unpriced} ${t('supplierPoUnpricedTotalNote')}`
                : undefined
            }
            icon={<Truck size={18} />}
          />
        </div>
      </div>

      {!open && (
        <Notice tone="neutral" size="compact" icon={<Lock size={16} />}>
          {t('clientPoClosedNotice')}
        </Notice>
      )}

      {/* 3. Body: below xl the facts, the lines, the timeline; from xl the
          lines over two columns beside the facts and the timeline. */}
      <div className="grid gap-4 xl:grid-cols-3 xl:grid-rows-[auto_1fr]">
        <Card className="space-y-3 p-4 xl:col-start-3 xl:row-start-1 xl:self-start">
          <SectionHeader title={t('clientPoDetails')} />
          <DescriptionList items={facts} className="-my-2" />
        </Card>
        <Card
          padded={false}
          className="flex min-w-0 flex-col xl:col-span-2 xl:col-start-1 xl:row-span-2 xl:row-start-1"
        >
          <div className="p-4 pb-0">
            <SectionHeader
              title={
                <span className="flex items-center gap-2">
                  {t('supplierPoEquipment')}
                  <Badge size="sm">{lines.length}</Badge>
                </span>
              }
              description={t('rentalLinesDesc')}
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {lines.length > 1 && sortControls}
                  {showActions && addButton}
                </div>
              }
            />
          </div>
          {lines.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title={t('clientPoNoEquipment')}
                className="p-6"
                action={showActions ? addButton : undefined}
              />
            </div>
          ) : (
            /* 4. One wide card per line: identity at the start, the period,
               hours and note in the middle, and at the end a fixed-width
               block with the price, the quantity and the remaining bar. */
            <ul className="space-y-2 p-4 pt-3">
              {sortedLines.map((line) => {
                const unit = line.card?.equipment ?? null
                const companyNumber =
                  line.card?.entry?.contractor_equipment_code ?? null
                // No dates on the line: one grey mark after the unit holds
                // the entry's and the exit's notes (2026-12-16).
                const notes = lineNotes.get(line.equipment_card_id) ?? null
                return (
                  <li
                    key={line.id}
                    className="rounded-xl border bg-bg p-3 sm:p-4"
                  >
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 sm:flex-nowrap">
                      <div className="min-w-0 flex-1 sm:basis-2/5">
                        {unit && onOpenEquipment ? (
                          <div className="flex items-start">
                            <button
                              type="button"
                              className="min-w-0 text-start underline-offset-2 hover:underline"
                              onClick={() => onOpenEquipment(unit.id)}
                            >
                              <PurchasingUnitCell unit={unit} withType />
                            </button>
                            {/* A control never sits inside the button: the
                                mark follows it on the code's line. */}
                            {notes && (
                              <span className="flex h-5 shrink-0 items-center">
                                <MovementNoteMark notes={notes} />
                              </span>
                            )}
                          </div>
                        ) : (
                          <PurchasingUnitCell
                            unit={unit}
                            withType
                            mark={
                              notes ? <MovementNoteMark notes={notes} /> : null
                            }
                          />
                        )}
                        {/* 0227: «ترقيم الشركة» of the card's entry. */}
                        <CompanyNumberChip
                          value={companyNumber}
                          className="mt-1"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1 sm:basis-3/5">
                        {line.note && (
                          <p className="flex items-start gap-1.5 text-xs text-muted">
                            <StickyNote
                              size={12}
                              aria-hidden="true"
                              className="mt-0.5 shrink-0"
                            />
                            <span className="min-w-0 break-words">
                              {line.note}
                            </span>
                          </p>
                        )}
                      </div>
                      <div className="flex w-full flex-col gap-2 border-t pt-3 sm:w-48 sm:shrink-0 sm:items-end sm:border-t-0 sm:pt-0">
                        <div className="flex w-full items-start justify-between gap-3 sm:flex-col sm:items-end">
                          <div className="text-start sm:text-end">
                            <p className="text-xs text-muted">
                              {t('salePrice')}
                            </p>
                            <p className="text-lg font-semibold">
                              {line.price === null ? (
                                <Badge tone="warning">
                                  {t('poUnitsNeedsPrice')}
                                </Badge>
                              ) : (
                                <SalePrice
                                  value={line.price}
                                  unit={saleRateUnitOf(line.rate_unit)}
                                />
                              )}
                            </p>
                          </div>
                          {showActions && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                icon={<Edit2 size={14} aria-hidden="true" />}
                                onClick={() => setEditing(line)}
                              >
                                {t('edit')}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                icon={<Trash2 size={14} aria-hidden="true" />}
                                onClick={() => removeLine(line)}
                              >
                                {t('rentalRemove')}
                              </Button>
                            </div>
                          )}
                        </div>
                        <QuantityCell
                          quantity={line.quantity}
                          unit={line.rate_unit}
                        />
                      </div>
                    </div>
                  </li>
                )
              })}
              {/* The total card closing the list. */}
              <li className="rounded-xl border bg-surface p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap">
                  <p className="text-sm font-medium">
                    {t('supplierPoSummaryTotal')}
                    {unpriced > 0 && (
                      <span className="ms-1 font-normal text-muted">
                        ({unpriced} {t('supplierPoUnpricedTotalNote')})
                      </span>
                    )}
                  </p>
                  <p className="text-lg font-semibold sm:w-48 sm:shrink-0">
                    <SalePricesByUnit parts={totalsByUnit} alignEnd />
                  </p>
                </div>
              </li>
            </ul>
          )}
        </Card>

        <Card className="space-y-3 p-4 xl:col-start-3 xl:row-start-2 xl:self-start">
          <SectionHeader
            title={t('supplierPoEvents')}
            description={t('clientPoEventsDesc')}
          />
          <ClientPoEventsTimeline events={events} codeOf={codeOf} />
        </Card>
      </div>

      {/* 5. Mobile action bar. */}
      {showActions && (
        <div
          className="sticky bottom-0 z-10 -mx-4 flex gap-2 border-t bg-bg p-3 sm:hidden"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <Button
            variant="primary"
            className="h-11 flex-1"
            icon={<Plus size={16} aria-hidden="true" />}
            onClick={() => setAddOpen(true)}
          >
            {t('rentalLinkUnits')}
          </Button>
          {optionsMenu('h-11')}
        </div>
      )}

      <AddContractCardsDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        contract={po}
        onLinked={() => {
          setAddOpen(false)
          fetchData()
        }}
      />
      {confirmDialog}
      <EditClientPoLineDialog
        line={editing}
        onOpenChange={(next) => {
          if (!next) setEditing(null)
        }}
        onSaved={() => {
          setEditing(null)
          fetchData()
        }}
      />
      <EditClientPoDialog
        po={po}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSaved={() => {
          setEditOpen(false)
          fetchData()
        }}
      />
      <CloseClientPoDialog
        po={po}
        open={closeOpen}
        onOpenChange={setCloseOpen}
        onClosed={() => {
          setCloseOpen(false)
          fetchData()
        }}
      />
    </div>
  )
}
