import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useI18n } from '@/i18n/I18nContext'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import type { SelectOption } from '@/components/Select'
import {
  buildSearchFilter,
  COMPANY_PROJECT_SEARCH_FIELDS,
  EQUIPMENT_CODE_TYPE_SEARCH_FIELDS,
  sanitizeSearchTerm,
} from '@/lib/search'
import { unwrapRows } from '@/lib/supabaseResult'
import { roleKeysHolding } from '@/lib/rolePermissionHolders'
import { localizedName } from '@/lib/localizedName'
import type { Company, EntryExitLog, Project } from '@/lib/types'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  MOVEMENT_CONTRACTOR_CODE_MAX_LENGTH,
  MOVEMENT_EDIT_FIELD_ORDER,
  MOVEMENT_NOTES_MAX_LENGTH,
  buildMovementEditPayload,
  correctsVisitDriver,
  localDateKey,
  movementAdminErrorText,
  movementEditFieldErrors,
  movementEditKeepsDriver,
  movementEditUnchanged,
  validateMovementEdit,
  type MovementDriverEditMode,
  type MovementEditValues,
} from '@/lib/movementAdmin'
import {
  loadMovementPoNumbers,
  movementFollowedDocuments,
  movementPoWarningFor,
  type MovementFollowedDocuments,
  type MovementPoFollowLine,
  type MovementPoNumbers,
  type MovementPoWarning,
} from '@/lib/movementPoWarning'
import { formatDate } from '@/lib/dateFormat'
import {
  Button,
  ConfirmDialog,
  DatePicker,
  Dialog,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from '@/components/ui'
import {
  EXIT_PURPOSES,
  EXIT_PURPOSE_LABEL_KEYS,
  isExitPurpose,
} from '@/lib/exitPurpose'
import {
  correctVisitDriver,
  driverCorrectionError,
} from '@/lib/driverCorrection'

export interface MovementEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  movement: EntryExitLog
  company: Company | null
  project: Project | null
  /** The driver shown as current: the latest append on an open visit. */
  driverId: string | null
  driverName: string | null
  /** Which driver path applies — see `movementDriverEditMode`. */
  driverMode: MovementDriverEditMode
  /**
   * The ENTRY that owns the visit's driver chain; required when `driverMode`
   * is `driver_change` or `entry`.
   */
  driverEntryId: string | null
  /**
   * The chain link the driver field shows (0166): the latest change on an
   * open visit, null for the entry driver.
   */
  driverChangeId: string | null
  /**
   * The project ENTRY whose equipment card may sit on a PO (this row for an
   * entry, the entry it closes for an exit; `movementPoEntryId`). When set,
   * every save press reads the visit's PO numbers first and, when there is a
   * PO, asks «الحركة عليها امر شراء» before storing anything. Null = no read,
   * no warning (workshop rows).
   */
  poEntryId: string | null
  loadDrivers: (query: string) => Promise<SelectOption[]>
  /**
   * Called after something was stored, so the page refetches. `warning` is a
   * translated message when only part of the edit could be stored.
   */
  /**
   * After something was stored: `warning` = the partial-success message when
   * part of the edit failed; `followed` = the PO / contract the confirmed
   * warning said would move with the movement (for the success alert).
   */
  onSaved: (
    warning?: string,
    followed?: MovementFollowedDocuments | null,
  ) => void | Promise<void>
}

/**
 * wave6-J4 — the ONE admin correction dialog of a movement.
 *
 * Every field except an entry's driver is written by a single
 * `PATCH /api/movements/:id`, i.e. one `admin_update_movement` call (migration
 * 0105) in one transaction; the database re-checks the admin role, the
 * ENTRY/EXIT sequence and the driver rules. An entry's driver is corrected in
 * place through `admin_correct_visit_driver` (0166, owner 2026-10-31) after
 * the correction was stored, so a failure there is reported as a partial
 * success — never as a total failure.
 */
export function MovementEditDialog({
  open,
  onOpenChange,
  movement,
  company,
  project,
  driverId,
  driverName,
  driverMode,
  driverEntryId,
  driverChangeId,
  poEntryId,
  loadDrivers,
  onSaved,
}: MovementEditDialogProps) {
  const { t, lang } = useI18n()
  const context = movement.movement_context === 'workshop' ? 'workshop' : 'site'
  const site = context === 'site'
  const driverEditable = driverMode !== 'unsupported'
  // 0186: only a SITE exit carries a purpose, and the admin may correct it.
  const siteExit = site && movement.movement_type === 'exit'

  const initial = useMemo<MovementEditValues>(
    () => ({
      equipment_id: movement.equipment_id ?? '',
      supervisor_id: movement.supervisor_id ?? '',
      movement_date: localDateKey(movement.recorded_at),
      company_id: site ? (company?.id ?? '') : '',
      project_id: site ? (project?.id ?? '') : '',
      contractor_code: site ? (movement.contractor_equipment_code ?? '') : '',
      driver_id: driverEditable ? (driverId ?? '') : '',
      notes: movement.notes ?? '',
      exit_purpose:
        siteExit && isExitPurpose(movement.exit_purpose)
          ? movement.exit_purpose
          : '',
    }),
    [movement, company, project, site, siteExit, driverEditable, driverId],
  )

  const [values, setValues] = useState<MovementEditValues>(initial)
  const [options, setOptions] = useState<
    Partial<Record<keyof MovementEditValues, SelectOption | null>>
  >({})
  const [errors, setErrors] = useState<FieldErrors<MovementEditValues>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Owner 2026-12-10: the warning before saving a movement that has a PO.
  const [poWarning, setPoWarning] = useState<MovementPoWarning | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  // Reset from the movement every time the dialog opens, so a cancelled edit
  // never leaves stale values behind.
  useEffect(() => {
    if (!open) return
    setValues(initial)
    setOptions({
      equipment_id: movement.equipment
        ? {
            value: movement.equipment.id,
            label: `${movement.equipment.code} — ${movement.equipment.type}`,
          }
        : null,
      supervisor_id: movement.supervisor
        ? {
            value: movement.supervisor.id,
            label: movement.supervisor.full_name,
          }
        : null,
      company_id: company
        ? {
            value: company.id,
            label: localizedName(lang, company.name_ar, company.name_en),
          }
        : null,
      project_id: project
        ? {
            value: project.id,
            label: localizedName(lang, project.name_ar, project.name_en),
          }
        : null,
      driver_id:
        driverId && driverName ? { value: driverId, label: driverName } : null,
    })
    setErrors({})
    setError(null)
    setPoWarning(null)
    // `initial` already depends on the movement; labels are refreshed with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial])

  /** Editing a field clears its message; nothing is validated while typing. */
  const update = (patch: Partial<MovementEditValues>) => {
    setValues((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof MovementEditValues)[],
      ),
    )
  }

  const selectField = (
    key: keyof MovementEditValues,
    value: string,
    option: SelectOption | null,
  ) => {
    setOptions((current) => ({ ...current, [key]: option }))
    update({ [key]: value } as Partial<MovementEditValues>)
  }

  const loadEquipment = useCallback(async (query: string) => {
    const searchFilter = buildSearchFilter(
      EQUIPMENT_CODE_TYPE_SEARCH_FIELDS,
      query,
    )
    let request = supabase
      .from('equipment')
      .select('id,code,type')
      .order('code')
      .limit(20)
    if (searchFilter) request = request.or(searchFilter)
    return unwrapRows(await request).map((item) => ({
      value: item.id,
      label: `${item.code} — ${item.type}`,
    }))
  }, [])

  const loadSupervisors = useCallback(
    async (query: string) => {
      const term = sanitizeSearchTerm(query)
      // The users whose assigned role may record this context (roles stage
      // 3, owner 2026-10-27); for the original roles that is the admin and
      // the foreman for a project, the admin and the three workshop roles
      // for the workshop, as the role lists here were.
      const roleKeys = await roleKeysHolding(
        supabase,
        site ? 'movements.site.create' : 'movements.workshop.create',
      )
      if (!roleKeys.length) return []
      let request = supabase
        .from('profile_names')
        .select('id,full_name')
        .in('role', roleKeys)
        .order('full_name')
        .limit(20)
      if (term) request = request.ilike('full_name', `%${term}%`)
      return unwrapRows(await request).map((item) => ({
        value: item.id,
        label: item.full_name,
      }))
    },
    [site],
  )

  const loadNamed = useCallback(
    async (table: 'companies' | 'projects', query: string) => {
      const searchFilter = buildSearchFilter(
        COMPANY_PROJECT_SEARCH_FIELDS,
        query,
      )
      let request = supabase
        .from(table)
        .select('id,name_ar,name_en')
        .order('name_ar')
        .limit(20)
      if (searchFilter) request = request.or(searchFilter)
      return unwrapRows(await request).map((item) => ({
        value: item.id,
        label: localizedName(lang, item.name_ar, item.name_en),
      }))
    },
    [lang],
  )
  const loadCompanies = useCallback(
    (query: string) => loadNamed('companies', query),
    [loadNamed],
  )
  const loadProjects = useCallback(
    (query: string) => loadNamed('projects', query),
    [loadNamed],
  )

  // wave-13-drivers: a site entry with a driver cannot be saved without one.
  // Clearing it enables Save so the field message can explain why, instead of
  // the database silently keeping the driver.
  const keepDriver = movementEditKeepsDriver({
    movementType: movement.movement_type,
    movementContext: movement.movement_context,
    currentDriverId: initial.driver_id,
  })
  const driverCleared = keepDriver && !values.driver_id.trim()
  const unchanged = movementEditUnchanged(values, initial) && !driverCleared

  const save = async () => {
    const invalid = validateMovementEdit(
      values,
      context,
      undefined,
      keepDriver,
      siteExit,
    )
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setError(null)
      focusFirstError(invalid, MOVEMENT_EDIT_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }

    // Owner 2026-12-10: a movement with a PO asks first, on every save press.
    // The numbers are read now, so the warning matches the PO as it is; a
    // failed read warns without numbers instead of skipping the warning.
    if (poEntryId) {
      setBusy(true)
      setError(null)
      let numbers: MovementPoNumbers | null = null
      try {
        numbers = await loadMovementPoNumbers(supabase, poEntryId)
      } catch (cause) {
        console.error('Movement PO numbers failed to load', cause)
      } finally {
        setBusy(false)
      }
      // 0238: every save asks, the unit, company, project and day included;
      // the lines under the numbers say what the database moves with it.
      const warning = movementPoWarningFor(
        numbers,
        {
          values,
          initial,
          isEntry: movement.movement_type === 'entry',
        },
        {
          company: options.company_id?.label ?? null,
          project: options.project_id?.label ?? null,
          equipmentCode:
            options.equipment_id?.label.split(' — ')[0]?.trim() || null,
        },
      )
      if (warning) {
        setPoWarning(warning)
        return
      }
    }
    await store()
  }

  /** The correction itself (after the PO warning, when there is one). */
  const store = async (followed: MovementFollowedDocuments | null = null) => {
    // An entry's driver is corrected by its own call (0166), so it never makes
    // the movement correction call necessary by itself.
    const correctDriver =
      correctsVisitDriver(driverMode) &&
      Boolean(values.driver_id) &&
      values.driver_id !== initial.driver_id
    const correctionNeeded = !movementEditUnchanged(
      correctDriver ? { ...values, driver_id: initial.driver_id } : values,
      initial,
    )

    setBusy(true)
    setError(null)
    let stored = false
    let failure: string | null = null
    let fieldFailure: FieldErrors<MovementEditValues> | null = null

    try {
      if (correctionNeeded) {
        const { data: session } = await supabase.auth.getSession()
        const response = await fetch(`/api/movements/${movement.id}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${session.session?.access_token ?? ''}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(
            buildMovementEditPayload(values, {
              context,
              originalRecordedAt: movement.recorded_at,
              currentDriverId: initial.driver_id,
              driverMode,
              siteExit,
              originalExitPurpose: initial.exit_purpose,
            }),
          ),
        })
        if (response.ok) {
          stored = true
        } else {
          const result = (await response.json().catch(() => null)) as {
            error?: string
            po_numbers?: unknown[]
          } | null
          // A refusal about one field goes under it; the rest is form-level.
          fieldFailure = movementEditFieldErrors(result?.error)
          if (!fieldFailure)
            failure = movementAdminErrorText(
              t,
              result?.error,
              'update',
              result?.po_numbers,
            )
        }
      }

      if (!failure && !fieldFailure && correctDriver && driverEntryId) {
        const { error: changeError } = await correctVisitDriver(supabase, {
          entryId: driverEntryId,
          changeId: driverChangeId,
          driverId: values.driver_id,
        })
        // Raw PostgreSQL text never reaches the user.
        if (changeError) {
          const refused = driverCorrectionError(changeError.message)
          if (stored) failure = t('movementEditDriverPartial')
          else if (refused.target === 'driver_id')
            fieldFailure = { driver_id: refused.key }
          else failure = t(refused.key)
        } else stored = true
      }
    } catch (cause) {
      console.error('Movement edit request failed', cause)
      failure = stored
        ? t('movementEditDriverPartial')
        : t('movementEditFailed')
    } finally {
      setBusy(false)
    }

    if (fieldFailure) {
      setErrors(fieldFailure)
      focusFirstError(fieldFailure, MOVEMENT_EDIT_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    if (failure && !stored) {
      setError(failure)
      return
    }
    // Something was stored: close and let the page refetch, carrying the
    // partial-success message when part of the edit failed.
    onOpenChange(false)
    await onSaved(failure ?? undefined, followed)
  }

  const fieldError = (key: keyof MovementEditValues) =>
    errors[key] ? t(errors[key]) : undefined

  // Each number on its own line with its label, LTR-isolated.
  // 0238: an approved supplier PO is named as approved.
  const poLine = (label: string, numbers: string[], approved?: string[]) =>
    numbers.length ? (
      <span className="block text-fg">
        {label}:{' '}
        {numbers.map((number, index) => (
          <span key={number}>
            {index > 0 && '، '}
            <bdi dir="ltr" className="font-medium">
              {number}
            </bdi>
            {approved?.includes(number) &&
              ` (${t('movementEditPoWarningApproved')})`}
          </span>
        ))}
      </span>
    ) : null

  // 0238: «يتغير مشروع الامر الى …»; a code or a date in an LTR isolate.
  const followLine = (line: MovementPoFollowLine) => {
    const [before, after = ''] = t(line.key).split('{value}')
    const value = line.kind === 'date' ? formatDate(line.value) : line.value
    return (
      <>
        {before}
        {line.kind === 'name' ? (
          <bdi className="font-medium">{value}</bdi>
        ) : (
          <bdi dir="ltr" className="font-medium">
            {value}
          </bdi>
        )}
        {after}
      </>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
      title={t('editMovement')}
      description={t('movementCorrectionDialogDesc')}
      size="lg"
      footer={
        <>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={unchanged}
            onClick={save}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t('equipmentNameLabel')}
            name="equipment_id"
            required
            error={fieldError('equipment_id')}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={values.equipment_id}
                selectedOption={options.equipment_id}
                onChange={(value, option) =>
                  selectField('equipment_id', value, option)
                }
                loadOptions={loadEquipment}
              />
            )}
          </Field>
          <Field
            label={t('supervisorName')}
            name="supervisor_id"
            required
            error={fieldError('supervisor_id')}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={values.supervisor_id}
                selectedOption={options.supervisor_id}
                onChange={(value, option) =>
                  selectField('supervisor_id', value, option)
                }
                loadOptions={loadSupervisors}
              />
            )}
          </Field>
          <Field
            label={t('movementDate')}
            name="movement_date"
            required
            hint={t('movementEditDateHint')}
            error={fieldError('movement_date')}
          >
            {(control) => (
              <DatePicker
                {...control}
                value={values.movement_date}
                max={localDateKey(new Date())}
                onChange={(value) => update({ movement_date: value })}
              />
            )}
          </Field>
          {site && (
            <>
              <Field
                label={t('company')}
                name="company_id"
                required
                error={fieldError('company_id')}
              >
                {(control) => (
                  <AsyncSearchSelect
                    {...control}
                    value={values.company_id}
                    selectedOption={options.company_id}
                    onChange={(value, option) =>
                      selectField('company_id', value, option)
                    }
                    loadOptions={loadCompanies}
                  />
                )}
              </Field>
              <Field
                label={t('project')}
                name="project_id"
                required
                error={fieldError('project_id')}
              >
                {(control) => (
                  <AsyncSearchSelect
                    {...control}
                    value={values.project_id}
                    selectedOption={options.project_id}
                    onChange={(value, option) =>
                      selectField('project_id', value, option)
                    }
                    loadOptions={loadProjects}
                  />
                )}
              </Field>
              <Field
                label={t('contractorEquipmentCode')}
                name="contractor_code"
                error={fieldError('contractor_code')}
              >
                {(control) => (
                  <Input
                    {...control}
                    dir="ltr"
                    value={values.contractor_code}
                    maxLength={MOVEMENT_CONTRACTOR_CODE_MAX_LENGTH}
                    placeholder={t('contractorCodePlaceholder')}
                    onChange={(event) =>
                      update({ contractor_code: event.target.value })
                    }
                  />
                )}
              </Field>
            </>
          )}
          {driverEditable && (
            <Field
              label={t('driverName')}
              name="driver_id"
              required={keepDriver}
              error={fieldError('driver_id')}
              className="sm:col-span-2"
            >
              {(control) => (
                <AsyncSearchSelect
                  {...control}
                  value={values.driver_id}
                  selectedOption={options.driver_id}
                  onChange={(value, option) =>
                    selectField('driver_id', value, option)
                  }
                  loadOptions={loadDrivers}
                  placeholder={t('selectDriver')}
                />
              )}
            </Field>
          )}
          {siteExit && (
            <Field
              label={t('exitPurpose')}
              name="exit_purpose"
              required
              error={fieldError('exit_purpose')}
            >
              {(control) => (
                <Select
                  {...control}
                  value={values.exit_purpose}
                  onValueChange={(value) =>
                    update({ exit_purpose: isExitPurpose(value) ? value : '' })
                  }
                  placeholder={t('exitPurposePlaceholder')}
                  options={EXIT_PURPOSES.map((purpose) => ({
                    value: purpose,
                    label: t(EXIT_PURPOSE_LABEL_KEYS[purpose]),
                  }))}
                />
              )}
            </Field>
          )}
        </div>
        {driverMode === 'driver_change' && (
          <Notice tone="info" size="compact">
            {t('movementEditOpenVisitDriverHint')}
          </Notice>
        )}
        <Field label={t('notes')} name="notes" error={fieldError('notes')}>
          {(control) => (
            <Textarea
              {...control}
              value={values.notes}
              maxLength={MOVEMENT_NOTES_MAX_LENGTH}
              placeholder={t('notesPlaceholder')}
              onChange={(event) => update({ notes: event.target.value })}
            />
          )}
        </Field>
      </div>
      <ConfirmDialog
        open={poWarning !== null}
        onOpenChange={(next) => {
          if (!next) setPoWarning(null)
        }}
        title={
          poWarning?.kind === 'unknown'
            ? t('movementEditPoWarningUnknownTitle')
            : t('movementEditPoWarningTitle')
        }
        description={
          poWarning?.kind === 'linked' ? (
            <>
              {poLine(
                t('movementEditPoWarningSupplier'),
                poWarning.supplier,
                poWarning.supplierPos
                  ?.filter((po) => po.approved)
                  .map((po) => po.number),
              )}
              {poLine(t('movementEditPoWarningClient'), poWarning.client)}
              {poWarning.follow?.length ? (
                <span className="mt-2 block">
                  {poWarning.follow.map((line) => (
                    <span key={line.key} className="block text-fg">
                      {followLine(line)}
                    </span>
                  ))}
                </span>
              ) : null}
              <span className="mt-2 block">
                {t('movementEditPoWarningBody')}
              </span>
            </>
          ) : (
            t('movementEditPoWarningUnknownBody')
          )
        }
        confirmLabel={t('edit')}
        onConfirm={async () => {
          const followed = movementFollowedDocuments(poWarning)
          setPoWarning(null)
          await store(followed)
        }}
      />
    </Dialog>
  )
}
