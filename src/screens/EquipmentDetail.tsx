import { useState, useEffect, useCallback, useMemo } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useI18n } from '@/i18n/I18nContext'
import { useTabTitle } from '@/components/TabTitle'
import { usePermissions } from '@/auth/PermissionsContext'
import { equipmentListActions } from '@/lib/actionPermissions'
import type { Equipment, OwnershipStatus } from '@/lib/types'
import {
  isOwnedEquipment,
  usesExternalSupplier,
} from '@/lib/equipmentOwnership'
import { equipmentStatusBadge } from '@/lib/equipmentForm'
import { EquipmentStateBadge } from '@/components/equipment/EquipmentStateBadge'
import { EquipmentNewBadge } from '@/components/equipment/EquipmentNewBadge'
import { formatDate } from '@/lib/dateFormat'
import { localizedName } from '@/lib/localizedName'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  Notice,
  PageTrailBar,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Skeleton,
  ToastProvider,
} from '@/components/ui'
import { PreviousCodesLine } from '@/components/inquiry/PreviousCodes'
import {
  InquiryJourney,
  inquiryVisitAnchor,
} from '@/components/inquiry/InquiryJourney'
import { inquiryKeyOfEquipmentState } from '@/components/inquiry/inquiryStyle'
import { EquipmentLocationCard } from '@/components/afaqy/EquipmentLocationCard'
import { EquipmentPurchasingCard } from '@/components/purchasing/EquipmentPurchasingCard'
import { EquipmentSalesCard } from '@/components/sales/EquipmentSalesCard'
import { EquipmentDocumentsTab } from '@/components/equipmentDocuments/EquipmentDocumentsTab'
import { EquipmentPhotosTab } from '@/components/equipmentPhotos/EquipmentPhotosTab'
import { useEquipmentPhotos } from '@/components/equipmentPhotos/useEquipmentPhotos'
import { EQUIPMENT_PHOTOS_MANAGE } from '@/lib/equipmentPhotos'
import {
  EQUIPMENT_CODE_CHANGES_LIMIT,
  EQUIPMENT_CODE_CHANGE_SELECT,
  type EquipmentCodeChange,
} from '@/lib/equipmentCodeHistory'
import {
  EQUIPMENT_DOCUMENTS_MANAGE,
  EQUIPMENT_DOCUMENTS_VIEW,
  isSupplierUnit,
} from '@/lib/equipmentDocuments'
import {
  fetchDocumentTypes,
  fetchRequirements,
  fetchUnitDocuments,
} from '@/lib/equipmentDocumentsData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  UNIT_PAGE_TAB_PARAM,
  documentsAttentionCount,
  readUnitPageTab,
  unitDocumentTiles,
  unitPageTabQuery,
  visibleUnitPageTabs,
  type UnitPageTab,
} from '@/components/equipment/detail/unitPage'
import { useUnitActivity } from '@/components/equipment/detail/useUnitActivity'
import { useAfaqyLastSignal } from '@/components/equipment/detail/useAfaqyLastSignal'
import {
  AfaqySignalValue,
  UnitFactsCard,
  UnitProfileCard,
  UnitTabsNav,
  type UnitFact,
} from '@/components/equipment/detail/UnitProfile'
import {
  UnitOverview,
  type UnitDocumentsRead,
} from '@/components/equipment/detail/UnitOverview'

interface EquipmentDetailProps {
  equipmentId: string
  onBack: () => void
  onEdit: (eq: Equipment) => void
  onSelectMovement?: (id: string) => void
  /** Opens a supplier PO from the «المشتريات» card (purchasing.view). */
  onOpenPo?: (poId: string) => void
  /** Sales phase 1 (0169): opens a client PO (/sales/:id); omitted when
   *  the shell cannot open that page. */
  onOpenClientPo?: (poId: string) => void
}

/**
 * The unit page /equipment/:id in the approved «نموذج 4: الملف + اللوحة»
 * (owner «اعتمد 4», 2026-11-22; the documents approved 2026-11-28): the
 * unit's profile column — its card, the tabs, «البيانات» — beside the open
 * tab. The open tab is the URL's `?tab=` (overview by default; documents,
 * movements, purchasing), written with `history.replaceState` so a switch
 * adds no history entry.
 */
/** The page mounts its own ToastProvider: the documents tab confirms its
 *  uploads, saves and deletes with a Toast (there is no app-wide provider). */
export function EquipmentDetail(props: EquipmentDetailProps) {
  return (
    <ToastProvider>
      <EquipmentDetailInner {...props} />
    </ToastProvider>
  )
}

function EquipmentDetailInner({
  equipmentId,
  onBack,
  onEdit,
  onSelectMovement,
  onOpenPo,
  onOpenClientPo,
}: EquipmentDetailProps) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const permissions = usePermissions()
  const { can } = permissions
  // The edit button follows `equipment.edit`, as on the list.
  const canEdit = equipmentListActions(permissions).edit
  const [equipment, setEquipment] = useState<Equipment | null>(null)
  // The tab reads «A291 · المعدات» (owner 2026-10-25).
  useTabTitle(equipment?.code)
  const [codeChanges, setCodeChanges] = useState<EquipmentCodeChange[]>([])
  const [codeChangesError, setCodeChangesError] = useState(false)
  const [loading, setLoading] = useState(true)
  // The `equipmentId` the data on screen belongs to (null until a load ends).
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const startRequest = useListRequest()
  const startDocuments = useListRequest()

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    const signal = startRequest()
    // Owner 2026-11-29: the «الحركات» tab shows «سجل الزيارات» only, so the
    // page reads no movement log of its own.
    const [equipmentResult, codeChangesResult] = await Promise.all([
      supabase
        .from('equipment')
        // wave 20: `equipment_state` / `equipment_is_new` are computed
        // fields (migration 0125); `*` does not include them.
        .select(
          '*, equipment_state, equipment_is_new, project:projects(id,name_ar,name_en), lessor:lessors(id,name)',
        )
        .eq('id', equipmentId)
        .abortSignal(signal)
        .maybeSingle(),
      // Previous codes (EM-196, migration 0114) for the «ارقام سابقة» line.
      supabase
        .from('equipment_code_changes')
        .select(EQUIPMENT_CODE_CHANGE_SELECT)
        .eq('equipment_id', equipmentId)
        .order('changed_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(EQUIPMENT_CODE_CHANGES_LIMIT)
        .abortSignal(signal),
    ])
    if (signal.aborted) return
    if (equipmentResult.error) setError(t('equipmentLoadError'))
    setEquipment(equipmentResult.data as Equipment | null)
    // A failed history read is said on its own line, not as "no previous
    // codes", and does not take the rest of the page down with it.
    setCodeChangesError(Boolean(codeChangesResult.error))
    setCodeChanges(
      (codeChangesResult.data as EquipmentCodeChange[] | null) ?? [],
    )
    setLoadedId(equipmentId)
    setLoading(false)
  }, [equipmentId, startRequest, t])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const activity = useUnitActivity(equipmentId, equipment, codeChanges)
  // The photos (0219): the cover in the unit card and the «الصور» tab.
  const photos = useEquipmentPhotos(equipmentId)
  const afaqySignal = useAfaqyLastSignal(
    equipmentId,
    Boolean(
      (equipment as { tracker_unit_id?: string | null } | null)
        ?.tracker_unit_id,
    ),
  )

  // The documents the unit needs (0216): the overview's tiles and the red
  // count on the tab. Never for a unit of «مالك اخر», which takes none.
  const supplierUnit = isSupplierUnit(equipment?.ownership_status)
  const seesDocuments =
    Boolean(equipment) && can(EQUIPMENT_DOCUMENTS_VIEW) && !supplierUnit
  const [documents, setDocuments] = useState<UnitDocumentsRead>({
    status: 'loading',
  })
  const loadDocuments = useCallback(async () => {
    if (!seesDocuments) return
    const signal = startDocuments()
    setDocuments((current) =>
      current.status === 'ready' ? current : { status: 'loading' },
    )
    try {
      // The needed ones and «مستندات اخرى» (owner 2026-11-29).
      const [rows, files, types] = await Promise.all([
        fetchRequirements([equipmentId], signal),
        fetchUnitDocuments(equipmentId, signal),
        fetchDocumentTypes(signal),
      ])
      if (!signal.aborted)
        setDocuments({
          status: 'ready',
          rows,
          tiles: unitDocumentTiles(rows, files, types, saudiDateKey()),
        })
    } catch {
      if (!signal.aborted) setDocuments({ status: 'error' })
    }
  }, [equipmentId, seesDocuments, startDocuments])
  useEffect(() => {
    void loadDocuments()
  }, [loadDocuments])

  const tabs = useMemo(
    () =>
      visibleUnitPageTabs({
        documents: can(EQUIPMENT_DOCUMENTS_VIEW),
        supplierUnit,
        purchasing: can('purchasing.view'),
        sales: can('sales.view'),
      }),
    [can, supplierUnit],
  )
  const tab = readUnitPageTab(params.get(UNIT_PAGE_TAB_PARAM), tabs)
  const selectTab = useCallback(
    (next: UnitPageTab) => {
      setHighlighted(null)
      const query = unitPageTabQuery(params.toString(), next)
      if (query !== params.toString())
        window.history.replaceState(
          null,
          '',
          query ? `${pathname}?${query}` : pathname,
        )
    },
    [params, pathname],
  )
  const openMovements = (visitKey?: string) => {
    selectTab('movements')
    setHighlighted(visitKey ?? null)
    if (!visitKey) return
    window.setTimeout(
      () =>
        document
          .getElementById(inquiryVisitAnchor(visitKey))
          ?.scrollIntoView({ block: 'center' }),
      80,
    )
  }
  const openMovement =
    onSelectMovement ?? ((id: string) => router.push(`/movements/${id}`))

  const ownLabel = (s: OwnershipStatus) =>
    s === 'alazani'
      ? t('ownershipAlazani')
      : s === 'takween'
        ? t('ownershipTakween')
        : s === 'third_party_f'
          ? t('ownershipThirdPartyF')
          : s === 'third_party_partnership_b'
            ? t('ownershipThirdPartyPartnershipB')
            : t('ownershipExternalSupplier')
  const regLabel = (s: string | null) =>
    s === 'private_transport'
      ? t('privateTransport')
      : s === 'public_transport'
        ? t('publicTransport')
        : s === 'heavy_equipment'
          ? t('heavyEquipment')
          : null
  const dateOrNull = (value: string | null) =>
    value ? formatDate(value) : null

  const statusBadge = equipmentStatusBadge(equipment?.status)

  // Skeleton only while there is nothing to show for this equipment yet. A
  // refetch of the equipment already on screen (retry, language switch) keeps
  // the page in place instead of swapping it for the placeholder.
  if (loading && (loadedId !== equipmentId || !equipment))
    return <EquipmentDetailSkeleton label={t('loading')} />
  if (!equipment)
    return (
      <div className="space-y-4">
        <PageTrailBar onBack={onBack} fallbackLabel={t('backToEquipment')} />
        {error ? (
          <ErrorState description={error} onRetry={fetchData} />
        ) : (
          <EmptyState title={t('noEquipment')} />
        )}
      </div>
    )

  const sold = equipment.status === 'sold'
  const liveState =
    activity.presence.status === 'ready'
      ? activity.presence.state
      : equipment.equipment_state
  const colorKey = sold
    ? 'sold'
    : equipment.status === 'rental_ended'
      ? 'unrecorded'
      : (inquiryKeyOfEquipmentState(liveState) ?? 'unrecorded')
  const canUpload = can(EQUIPMENT_DOCUMENTS_MANAGE) && !supplierUnit
  const attention =
    seesDocuments && documents.status === 'ready'
      ? documentsAttentionCount(documents.rows)
      : 0

  const twoMakers = Boolean(equipment.mounted_brand || equipment.mounted_model)
  const facts: UnitFact[] = [
    {
      key: 'chassis',
      label: t('eqUnitChassis'),
      value: equipment.chassis_number,
      ltr: true,
    },
    // 0269 (owner 2026-12-21): when the equipment's maker differs from the
    // vehicle's, the unit's brand / model name the vehicle and the equipment's
    // own pair follows them; a unit without them reads as before.
    {
      key: 'brand',
      label: t(twoMakers ? 'eqFormVehicleBrand' : 'brand'),
      value: equipment.brand,
    },
    {
      key: 'model',
      label: t(twoMakers ? 'eqFormVehicleModel' : 'model'),
      value: equipment.model,
    },
    ...(equipment.mounted_brand
      ? [
          {
            key: 'mountedBrand',
            label: t('eqFormMountedBrand'),
            value: equipment.mounted_brand,
          },
        ]
      : []),
    ...(equipment.mounted_model
      ? [
          {
            key: 'mountedModel',
            label: t('eqFormMountedModel'),
            value: equipment.mounted_model,
          },
        ]
      : []),
    {
      key: 'manufactureYear',
      label: t('manufactureYear'),
      value: equipment.manufacture_year?.toString(),
      ltr: true,
    },
    // 0264 (owner 2026-12-20): two optional numbers of the unit.
    {
      key: 'serialNumber',
      label: t('serialNumber'),
      value: equipment.serial_number,
      ltr: true,
    },
    {
      key: 'sasoRegistrationNumber',
      label: t('sasoRegistrationNumber'),
      value: equipment.saso_registration_number,
      ltr: true,
    },
    {
      key: 'registrationType',
      label: t('registrationType'),
      value: regLabel(equipment.registration_type),
    },
    {
      key: 'ownershipState',
      label: t('ownershipState'),
      value: isOwnedEquipment(equipment.ownership_status)
        ? t('owned')
        : t('rented'),
    },
    // The supplier only exists for "Other owner"; every other owner clears
    // `lessor_id`, so the row is hidden there instead of showing "—".
    ...(usesExternalSupplier(equipment.ownership_status)
      ? [
          {
            key: 'externalSupplier',
            label: t('externalSupplier'),
            value: equipment.lessor?.name,
          },
        ]
      : []),
    // The older single fields stay readable on the units that carry them.
    ...(
      [
        [
          'project',
          t('project'),
          equipment.project
            ? localizedName(
                lang,
                equipment.project.name_ar,
                equipment.project.name_en,
              )
            : null,
          false,
        ],
        [
          'registrationExpiry',
          t('registrationExpiry'),
          dateOrNull(equipment.registration_expiry),
          true,
        ],
        [
          'insuranceExpiry',
          t('insuranceExpiry'),
          dateOrNull(equipment.insurance_expiry),
          true,
        ],
        [
          'lastMaintenanceDate',
          t('lastMaintenanceDate'),
          dateOrNull(equipment.last_maintenance_date),
          true,
        ],
      ] as const
    )
      .filter(([, , value]) => Boolean(value))
      .map(([key, label, value, ltr]) => ({ key, label, value, ltr })),
    ...(afaqySignal.kind === 'hidden'
      ? []
      : [
          {
            key: 'afaqy',
            label: t('eqUnitLastSignal'),
            value: <AfaqySignalValue signal={afaqySignal} />,
          },
        ]),
  ]

  return (
    <div className="space-y-3">
      <PageTrailBar onBack={onBack} fallbackLabel={t('backToEquipment')} />

      {error && <Notice tone="danger">{error}</Notice>}

      {/* Phone: the card and the tabs, the tab, then the facts. From lg: the
          profile column beside the tab. */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[240px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] 2xl:grid-cols-[264px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3 lg:col-start-1 lg:row-start-1">
          <UnitProfileCard
            code={equipment.code}
            type={equipment.type}
            colorKey={colorKey}
            badges={
              <>
                {/* «جديدة» first, right next to the code (owner decision
                    2026-10-14). */}
                <EquipmentNewBadge isNew={equipment.equipment_is_new} />
                {sold ? (
                  <Badge tone={statusBadge.tone} size="sm">
                    {t(statusBadge.key)}
                  </Badge>
                ) : (
                  <EquipmentStateBadge
                    size="sm"
                    state={equipment.equipment_state}
                    assetStatus={equipment.status}
                  />
                )}
                <Badge tone="neutral" size="sm">
                  {ownLabel(equipment.ownership_status)}
                </Badge>
              </>
            }
            plate={equipment.plate_number}
            chassis={equipment.chassis_number}
            onEdit={canEdit ? () => onEdit(equipment) : undefined}
            onUpload={canUpload ? () => selectTab('documents') : undefined}
            coverUrl={photos.cover?.url ?? null}
            onOpenCover={() => selectTab('photos')}
          />
          <UnitTabsNav
            label={equipment.code}
            tabs={tabs}
            active={tab}
            onSelect={selectTab}
            documentsAttention={attention}
          />
        </div>

        <div className="min-w-0 space-y-3 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {tab === 'overview' && (
            <>
              <UnitOverview
                data={activity}
                status={equipment.status}
                documents={seesDocuments ? documents : null}
                onRetryDocuments={() => void loadDocuments()}
                onOpenDocuments={() => selectTab('documents')}
                onOpenMovements={openMovements}
                onSelectMovement={onSelectMovement}
                onOpenPo={onOpenPo}
                onOpenClientPo={onOpenClientPo}
              />
              {/* wave 17: renders nothing without equipment.location.view
                  and never requests the position then. */}
              <EquipmentLocationCard
                equipmentId={equipment.id}
                equipmentCode={equipment.code}
                className="p-3"
              />
            </>
          )}

          {tab === 'documents' && (
            <EquipmentDocumentsTab
              equipmentId={equipment.id}
              code={equipment.code}
              type={equipment.type}
              ownershipStatus={equipment.ownership_status}
              canManage={canUpload}
              onChanged={() => void loadDocuments()}
            />
          )}

          {tab === 'photos' && (
            <EquipmentPhotosTab
              equipmentId={equipment.id}
              unitLabel={`${equipment.code}${equipment.type ? ` · ${equipment.type}` : ''}`}
              read={photos.read}
              canManage={can(EQUIPMENT_PHOTOS_MANAGE)}
              onChanged={() => void photos.reload()}
            />
          )}

          {tab === 'movements' && (
            <>
              {activity.presence.status === 'loading' ? (
                <Skeleton className="h-64 w-full rounded-xl" />
              ) : activity.presence.status === 'error' ? (
                <ErrorState
                  description={t('eqUnitActivityFailed')}
                  onRetry={() => void activity.reload()}
                />
              ) : (
                <div className="min-w-0 rounded-xl border [&>section]:p-3">
                  <InquiryJourney
                    visits={activity.visits}
                    now={activity.presence.now}
                    index={0}
                    highlightedKey={highlighted}
                    codeChanges={codeChanges}
                    sold={activity.sold}
                    onSelectMovement={openMovement}
                    footer={
                      (activity.hasMore || activity.more === 'error') && (
                        <div className="mt-4 space-y-2 text-center">
                          {activity.more === 'error' && (
                            <Notice tone="danger" size="compact">
                              {t('eqUnitMoreFailed')}
                            </Notice>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={activity.more === 'loading'}
                            onClick={() => void activity.loadMore()}
                          >
                            {activity.more === 'loading'
                              ? t('loading')
                              : t('inquiryShowMoreVisits')}
                          </Button>
                        </div>
                      )
                    }
                  />
                </div>
              )}
            </>
          )}

          {tab === 'purchasing' && (
            <>
              {/* Purchasing (2026-10-19): renders nothing without purchasing.view. */}
              <EquipmentPurchasingCard equipmentId={equipment.id} onOpenPo={onOpenPo} />
              {/* Sales phase 1 (2026-11-02): under «المشتريات»; renders
                  nothing without sales.view. */}
              <EquipmentSalesCard equipmentId={equipment.id} onOpenPo={onOpenClientPo} />
            </>
          )}
        </div>

        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <UnitFactsCard
            facts={facts}
            footer={
              <PreviousCodesLine
                changes={codeChanges}
                currentCode={equipment.code}
                error={codeChangesError}
                className="pt-1.5 text-xs"
              />
            }
          />
        </div>
      </div>
    </div>
  )
}

/** First-load placeholder that mirrors the page: the trail, the profile
 *  column (card, tabs, facts) and the overview beside it. */
function EquipmentDetailSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-3" aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      <Skeleton className="h-7 w-28" />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[264px_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="card space-y-2.5 p-3">
            <Skeleton className="hidden h-14 w-full rounded-lg lg:block" />
            <div className="flex flex-col items-center gap-1.5">
              <Skeleton className="h-6 w-20" />
              <Skeleton variant="text" className="w-24" />
              <div className="flex gap-1.5">
                <Skeleton className="h-5 w-14 rounded-md" />
                <Skeleton className="h-5 w-14 rounded-md" />
              </div>
            </div>
            <Skeleton className="h-9 w-full" />
          </div>
          <Skeleton className="h-12 w-full rounded-xl lg:h-40" />
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Skeleton className="h-[164px] w-full rounded-xl" />
            <Skeleton className="h-[164px] w-full rounded-xl" />
          </div>
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      </div>
    </div>
  )
}
