'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useI18n } from '@/i18n/I18nContext'
import { usePermissions } from '@/auth/PermissionsContext'
import { useListRequest } from '@/components/data-list/useListRequest'
import { localizedName } from '@/lib/localizedName'
import { preferRecordName } from '@/lib/driverDisplayName'
import type { EquipmentCodeChange } from '@/lib/equipmentCodeHistory'
import {
  parseEquipmentPresence,
  type EquipmentPresence,
} from '@/lib/equipmentPresence'
import {
  equipmentStateFromPresence,
  type EquipmentState,
} from '@/lib/equipmentState'
import {
  inquiryCountFrom,
  inquiryOpenVisitLine,
  inquirySoldOf,
  inquiryYearChoices,
  inquiryYearDays,
  inquiryYearMarkers,
  inquiryYearMonths,
  inquiryYearRange,
  saudiYear,
  summarizeInquiryYear,
} from '@/lib/inquiryYear'
import {
  buildEquipmentVisits,
  groupWorkshopStops,
  type TimelineMovement,
} from '@/lib/visitTimeline'

/**
 * The movement side of the unit page (ported from the approved preview of
 * 2026-11-22): where the unit is now (`get_equipment_presence`), its history
 * in pages of 40 from `movement_log_search` (the open visits' entries always
 * included), the calendar year of the strip and the ring, and the POs of the
 * open project visit. SELECTs and the read-only presence function only; RLS
 * decides the rows, as on the inquiry page.
 */

const MOVEMENT_SELECT =
  'id,movement_type,movement_context,workshop_purpose,recorded_at,company_name_ar,company_name_en,project_name_ar,project_name_en,supervisor_name,contractor_equipment_code,driver_name,exit_purpose,driver_full_name'
const PAGE_SIZE = 40
const YEAR_LIMIT = 1000

interface MovementRow {
  id: string
  movement_type: 'entry' | 'exit'
  movement_context: 'site' | 'workshop'
  workshop_purpose: 'maintenance' | 'parking' | 'out_of_service' | null
  recorded_at: string
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  supervisor_name: string | null
  contractor_equipment_code: string | null
  driver_name: string | null
  driver_full_name: string | null
  exit_purpose: string | null
}

/** `null`: none. `undefined`: the reader cannot see that side. */
export interface VisitOrders {
  supplier?: { id: string; number: string } | null
  client?: { id: string; number: string } | null
  failed: boolean
}

export type UnitPresence =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready'
      presence: EquipmentPresence
      state: EquipmentState
      /** The first movement ever (NaN without one). */
      firstAt: number
      now: number
    }

const mergeById = (current: MovementRow[], more: MovementRow[]) => {
  const known = new Set(current.map((row) => row.id))
  return [...current, ...more.filter((row) => !known.has(row.id))]
}

export function useUnitActivity(
  equipmentId: string,
  unit: { status?: string | null; created_at: string } | null,
  codeChanges: readonly EquipmentCodeChange[],
) {
  const { lang } = useI18n()
  const { can } = usePermissions()
  const seesPurchasing = can('purchasing.view')
  const seesSales = can('sales.view')

  const startMain = useListRequest()
  const startMore = useListRequest()
  const startYear = useListRequest()
  const startOrders = useListRequest()

  const [presence, setPresence] = useState<UnitPresence>({ status: 'loading' })
  const [rows, setRows] = useState<MovementRow[]>([])
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [more, setMore] = useState<'idle' | 'loading' | 'error'>('idle')
  const [year, setYear] = useState(() => saudiYear(Date.now()))
  const [yearRows, setYearRows] = useState<MovementRow[]>([])
  const [yearStatus, setYearStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  )
  const [orders, setOrders] = useState<VisitOrders | null>(null)

  const load = useCallback(async () => {
    const signal = startMain()
    setPresence({ status: 'loading' })
    const [presenceResult, history, first] = await Promise.all([
      supabase
        .rpc('get_equipment_presence', { p_equipment_id: equipmentId })
        .abortSignal(signal),
      supabase
        .from('movement_log_search')
        .select(MOVEMENT_SELECT)
        .eq('equipment_id', equipmentId)
        .order('recorded_at', { ascending: false })
        .order('id', { ascending: false })
        .range(0, PAGE_SIZE - 1)
        .abortSignal(signal),
      supabase
        .from('movement_log_search')
        .select('recorded_at')
        .eq('equipment_id', equipmentId)
        .order('recorded_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(1)
        .abortSignal(signal),
    ])
    if (signal.aborted) return
    const parsed = presenceResult.error
      ? null
      : parseEquipmentPresence(presenceResult.data)
    if (!parsed || history.error || first.error)
      return setPresence({ status: 'error' })

    const page = (history.data as MovementRow[] | null) ?? []
    let all = page
    // An open visit's entry is always in the history, however old it is.
    const missing = [parsed.siteEntryId, parsed.workshopEntryId].filter(
      (entry): entry is string =>
        Boolean(entry) && !page.some((row) => row.id === entry),
    )
    if (missing.length) {
      const open = await supabase
        .from('movement_log_search')
        .select(MOVEMENT_SELECT)
        .eq('equipment_id', equipmentId)
        .in('id', missing)
        .abortSignal(signal)
      if (signal.aborted) return
      if (open.error) return setPresence({ status: 'error' })
      all = mergeById(page, (open.data as MovementRow[] | null) ?? [])
    }
    const firstAt = (first.data as { recorded_at: string }[] | null)?.[0]
      ?.recorded_at
    setRows(all)
    setOffset(page.length)
    setHasMore(page.length === PAGE_SIZE)
    setMore('idle')
    setPresence({
      status: 'ready',
      presence: parsed,
      state:
        parsed.state ??
        equipmentStateFromPresence({
          workshop_open: parsed.workshopOpen,
          workshop_purpose: parsed.workshopPurpose,
          site_open: parsed.siteOpen,
        }),
      firstAt: firstAt ? Date.parse(firstAt) : Number.NaN,
      now: Date.now(),
    })
  }, [equipmentId, startMain])

  useEffect(() => {
    void load()
  }, [load])

  const loadMore = useCallback(async () => {
    const signal = startMore()
    setMore('loading')
    const { data, error } = await supabase
      .from('movement_log_search')
      .select(MOVEMENT_SELECT)
      .eq('equipment_id', equipmentId)
      .order('recorded_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1)
      .abortSignal(signal)
    if (signal.aborted) return
    if (error) return setMore('error')
    const page = (data as MovementRow[] | null) ?? []
    setRows((current) => mergeById(current, page))
    setOffset(offset + page.length)
    setHasMore(page.length === PAGE_SIZE)
    setMore('idle')
  }, [equipmentId, offset, startMore])

  const loadYear = useCallback(async () => {
    const signal = startYear()
    setYearStatus('loading')
    const range = inquiryYearRange(year, Date.now())
    const start = new Date(range.startMs).toISOString()
    // The stay that runs into 1 January, per context.
    const before = (context: 'site' | 'workshop') =>
      supabase
        .from('movement_log_search')
        .select(MOVEMENT_SELECT)
        .eq('equipment_id', equipmentId)
        .eq('movement_context', context)
        .lt('recorded_at', start)
        .order('recorded_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .abortSignal(signal)
    const results = await Promise.all([
      before('site'),
      before('workshop'),
      supabase
        .from('movement_log_search')
        .select(MOVEMENT_SELECT)
        .eq('equipment_id', equipmentId)
        .gte('recorded_at', start)
        .lt('recorded_at', new Date(range.endMs).toISOString())
        .order('recorded_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(YEAR_LIMIT)
        .abortSignal(signal),
    ])
    if (signal.aborted) return
    if (results.some((result) => result.error)) return setYearStatus('error')
    setYearRows(
      results.flatMap((result) => (result.data as MovementRow[] | null) ?? []),
    )
    setYearStatus('ready')
  }, [equipmentId, year, startYear])

  useEffect(() => {
    void loadYear()
  }, [loadYear])

  // The POs of the open project visit, each side for its own readers.
  const siteEntryId =
    presence.status === 'ready' ? presence.presence.siteEntryId : null
  const loadOrders = useCallback(() => {
    setOrders(null)
    if (!siteEntryId || (!seesPurchasing && !seesSales)) return
    const signal = startOrders()
    void Promise.all([
      seesPurchasing
        ? supabase
            .from('purchasing_site_units')
            .select('supplier_po_id,po_number')
            // the open project visits only: a unit has one at most
            .eq('equipment_id', equipmentId)
            .limit(1)
            .abortSignal(signal)
        : null,
      seesSales
        ? supabase
            .from('sales_equipment_cards')
            .select('client_po_id,client_po_number')
            .eq('entry_log_id', siteEntryId)
            .not('client_po_id', 'is', null)
            .limit(1)
            .abortSignal(signal)
        : null,
    ]).then(([supplier, client]) => {
      if (signal.aborted) return
      const supplierRow = supplier?.data?.[0] as
        | { supplier_po_id: string | null; po_number: string | null }
        | undefined
      const clientRow = client?.data?.[0] as
        | { client_po_id: string | null; client_po_number: string | null }
        | undefined
      setOrders({
        failed: Boolean(supplier?.error || client?.error),
        supplier: supplier
          ? supplierRow?.supplier_po_id && supplierRow.po_number
            ? { id: supplierRow.supplier_po_id, number: supplierRow.po_number }
            : null
          : undefined,
        client: client
          ? clientRow?.client_po_id && clientRow.client_po_number
            ? { id: clientRow.client_po_id, number: clientRow.client_po_number }
            : null
          : undefined,
      })
    })
  }, [equipmentId, siteEntryId, seesPurchasing, seesSales, startOrders])

  useEffect(() => {
    loadOrders()
  }, [loadOrders])

  const toTimeline = useCallback(
    (row: MovementRow): TimelineMovement => ({
      id: row.id,
      movement_context: row.movement_context,
      movement_type: row.movement_type,
      recorded_at: row.recorded_at,
      company_name: localizedName(
        lang,
        row.company_name_ar,
        row.company_name_en,
      ),
      project_name: localizedName(
        lang,
        row.project_name_ar,
        row.project_name_en,
      ),
      workshop_purpose: row.workshop_purpose,
      exit_purpose: row.exit_purpose,
      supervisor_name: row.supervisor_name,
      contractor_equipment_code: row.contractor_equipment_code,
      driver_name: preferRecordName(row.driver_full_name, row.driver_name),
    }),
    [lang],
  )

  const movements = useMemo(
    () =>
      rows
        .map(toTimeline)
        .sort(
          (a, b) =>
            Date.parse(b.recorded_at) - Date.parse(a.recorded_at) ||
            b.id.localeCompare(a.id),
        ),
    [rows, toTimeline],
  )
  const visits = useMemo(() => buildEquipmentVisits(movements), [movements])

  const sold = useMemo(() => {
    if (presence.status !== 'ready' || !unit) return null
    const last = presence.presence.lastMovementAt
    return inquirySoldOf(unit.status, last ? Date.parse(last) : null)
  }, [presence, unit])

  const activity = useMemo(() => {
    if (presence.status !== 'ready' || !unit) return null
    const { firstAt, now } = presence
    const from = inquiryCountFrom(firstAt, Date.parse(unit.created_at))
    const days = inquiryYearDays(
      buildEquipmentVisits(yearRows.map(toTimeline)),
      from,
      now,
      year,
      sold,
    )
    return {
      days,
      months: inquiryYearMonths(days),
      summary: summarizeInquiryYear(days),
      markers: inquiryYearMarkers(codeChanges, days),
      openVisitLine: inquiryOpenVisitLine(
        days,
        visits,
        groupWorkshopStops(visits).stopsByVisit,
        now,
      ),
      years: inquiryYearChoices(
        Number.isFinite(from) ? saudiYear(from) : null,
        now,
      ),
    }
  }, [presence, unit, yearRows, year, sold, visits, toTimeline, codeChanges])

  return {
    presence,
    reload: load,
    movements,
    visits,
    sold,
    hasMore,
    more,
    loadMore,
    year,
    setYear,
    yearStatus,
    retryYear: loadYear,
    activity,
    orders,
    retryOrders: loadOrders,
  }
}

export type UnitActivity = ReturnType<typeof useUnitActivity>
