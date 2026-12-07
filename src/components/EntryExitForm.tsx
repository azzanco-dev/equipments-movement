import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '@/lib/supabase'
import { useI18n } from '@/i18n/I18nContext'
import { useAuth } from '@/auth/AuthContext'
import { usePermissions } from '@/auth/PermissionsContext'
import { movementFormActions } from '@/lib/actionPermissions'
import { AlertTriangle } from 'lucide-react'
import type { Driver, Equipment, MovementType } from '@/lib/types'
import {
  Notice,
  BackButton,
  Button,
  DatePicker,
  Field,
  Input,
  Textarea,
} from '@/components/ui'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { driverOption } from '@/lib/driverOptions'
import { useMovementFormOptions } from '@/components/movement/useMovementFormOptions'
import { LastEntrySummary } from '@/components/movement/LastEntrySummary'
import { EquipmentStep } from '@/components/movement/EquipmentStep'
import { MovementFormShell } from '@/components/movement/MovementFormShell'
import { MovementPhotosSection } from '@/components/movement/MovementPhotosSection'
import { MovementStatusCard } from '@/components/movement/MovementStatusCard'
import {
  EMPTY_QUICK_DRIVER,
  QuickDriverForm,
} from '@/components/movement/QuickDriverForm'
import {
  EMPTY_QUICK_EQUIPMENT,
  QuickEquipmentForm,
} from '@/components/movement/QuickEquipmentForm'
import {
  EMPTY_QUICK_LESSOR,
  QuickLessorDialog,
} from '@/components/movement/QuickLessorDialog'
import { sanitizeSearchTerm } from '@/lib/search'
import { toLatinDigits } from '@/lib/plate'
import { siteExitEquipmentArgs } from '@/lib/exitEquipmentSearch'
import { pickLinkedExitEquipment } from '@/lib/movementExitLink'
import {
  entryEquipmentArgs,
  type EntryEquipmentStateFields,
} from '@/lib/entryEquipmentSearch'
import { localizedName } from '@/lib/localizedName'
import {
  movementDateKey,
  resolveMovementInstant,
  toLocalDateTimeInput,
  withCurrentLocalTime,
} from '@/lib/movementFormTime'
import { movementSaveErrorKey } from '@/lib/movementSaveErrors'
import {
  decideMovement,
  parseEquipmentPresence,
  presenceMode,
  type EquipmentPresence,
} from '@/lib/equipmentPresence'
import { loadDriverNames } from '@/lib/exportFields'
import { preferRecordName } from '@/lib/driverDisplayName'
import {
  QUICK_DRIVER_FIELD_ORDER,
  quickDriverSaveFieldErrors,
  validateQuickDriverForm,
  type QuickDriverFormValues,
} from '@/lib/driverForm'
import {
  QUICK_LESSOR_FIELD_ORDER,
  buildQuickLessorArgs,
  quickLessorSaveFieldErrors,
  validateQuickLessorForm,
  type QuickLessorFormValues,
} from '@/lib/lessorForm'
import {
  QUICK_EQUIPMENT_FIELD_ORDER,
  quickEquipmentSaveFieldErrors,
  validateQuickEquipmentForm,
  type QuickEquipmentFormValues,
} from '@/lib/equipmentForm'
import {
  clearFieldErrors,
  fieldErrors,
  focusFirstError,
  hasErrors,
  normalizeQuickNumber,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  useMovementPhotoStaging,
  type StagedPhotoError,
} from '@/components/useMovementPhotoStaging'

/**
 * The movement fields validated on save. `photos` is not a `Field`, so the
 * photos section is wrapped in its own `data-field` container.
 *
 * wave-13-drivers (owner decision 2026-10-05, reversing 2026-09-23): every
 * SITE entry needs a driver again. The API refuses a site entry without one
 * (`site_entry_driver_required`) and the database rule follows in migration
 * 0120 once this form is live. Workshop movements never carry a driver.
 *
 * A new SITE exit has no purpose field any more (nested workshop stays,
 * 2026-11-14): it is always `work_completed`, sent by this form.
 */
interface MovementFields {
  company: string
  project: string
  driver: string
  recorded_at: string
  photos: string
}

const MOVEMENT_FIELD_ORDER = [
  'company',
  'project',
  'driver',
  'recorded_at',
  'photos',
] as const

interface EntryExitFormProps {
  open: boolean
  onClose: () => void
  movementType: MovementType
  onSaved: () => void
  pageMode?: boolean
  onViewMovement?: (id: string) => void
  onGoHome?: () => void
  /** An EXIT opened from the «ابلاغ الفورمان» link: the code is searched
   *  first, and the unit is selected when the search finds exactly it. */
  initialEquipmentCode?: string | null
  /**
   * The workshop home asks for the workshop form (2026-10-28: the shell
   * decides): it is used whenever the user holds
   * `movements.workshop.create`, even together with `movements.site.create`.
   */
  forceWorkshopForm?: boolean
}

export function EntryExitForm({
  open,
  onClose,
  movementType,
  onSaved,
  pageMode = false,
  onViewMovement,
  onGoHome,
  initialEquipmentCode = null,
  forceWorkshopForm = false,
}: EntryExitFormProps) {
  const { t, lang } = useI18n()
  const { user } = useAuth()
  const permissionState = usePermissions()

  const [step, setStep] = useState<'select' | 'details'>('select')
  const [search, setSearch] = useState(
    movementType === 'exit' ? (initialEquipmentCode ?? '') : '',
  )
  const [ownerFilter, setOwnerFilter] = useState('')
  // The site ENTRY search and the workshop search add the current state of
  // each row; the site EXIT search leaves those fields undefined. `EquipmentStep`
  // maps every row through `equipmentStateOption`, so a row without the state
  // columns simply gets no badge and no secondary line.
  const [equipment, setEquipment] = useState<
    (Equipment & EntryEquipmentStateFields)[]
  >([])
  const [selected, setSelected] = useState<Equipment | null>(null)
  // Starts true: the equipment search always runs when the form opens, and a
  // false start would flash the "no equipment found" state before it.
  const [loadingEquipment, setLoadingEquipment] = useState(true)
  const [equipmentError, setEquipmentError] = useState(false)
  // Where the selected unit is now (`get_equipment_presence`): the open
  // project visit and the open workshop visit, not the latest movement.
  const [presence, setPresence] = useState<EquipmentPresence | null>(null)
  // The CURRENT name of the open project visit's driver (his record), looked
  // up after the presence read; the snapshot in `presence` is the fallback.
  const [siteDriverFullName, setSiteDriverFullName] = useState<string | null>(
    null,
  )
  const [loadingMovement, setLoadingMovement] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [driverId, setDriverId] = useState('')
  const [selectedDriver, setSelectedDriver] =
    useState<AsyncSearchSelectOption | null>(null)
  const [notes, setNotes] = useState('')
  const [photoIndex, setPhotoIndex] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveWarning, setSaveWarning] = useState<string | null>(null)
  const [movementSaved, setMovementSaved] = useState(false)
  const [savedMovementId, setSavedMovementId] = useState('')
  const [selectedCompanyId, setSelectedCompanyId] = useState('')
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [selectedCompany, setSelectedCompany] =
    useState<AsyncSearchSelectOption | null>(null)
  const [selectedProject, setSelectedProject] =
    useState<AsyncSearchSelectOption | null>(null)
  const [contractorCode, setContractorCode] = useState('')
  const [recordedAt, setRecordedAt] = useState('')
  const [quickDriver, setQuickDriver] = useState(EMPTY_QUICK_DRIVER)
  const [quickEquipment, setQuickEquipment] = useState(EMPTY_QUICK_EQUIPMENT)
  const [selectedQuickLessor, setSelectedQuickLessor] =
    useState<AsyncSearchSelectOption | null>(null)
  const [quickLessor, setQuickLessor] = useState(EMPTY_QUICK_LESSOR)
  const [quickSaving, setQuickSaving] = useState(false)
  const [movementErrors, setMovementErrors] = useState<
    FieldErrors<MovementFields>
  >({})
  const [quickDriverErrors, setQuickDriverErrors] = useState<
    FieldErrors<QuickDriverFormValues>
  >({})
  const [quickLessorErrors, setQuickLessorErrors] = useState<
    FieldErrors<QuickLessorFormValues>
  >({})
  const [quickEquipmentErrors, setQuickEquipmentErrors] = useState<
    FieldErrors<QuickEquipmentFormValues>
  >({})
  // Counts the presence reads, so a driver-name lookup of an older read
  // never lands on a newer one.
  const presenceReadRef = useRef(0)
  const detailsRef = useRef<HTMLDivElement>(null)
  const quickDriverRef = useRef<HTMLDivElement>(null)
  const quickLessorRef = useRef<HTMLDivElement>(null)
  const equipmentListRef = useRef<HTMLDivElement>(null)
  const quickEquipmentRef = useRef<HTMLDivElement>(null)
  const successRef = useRef<HTMLDivElement>(null)
  // The linked code still waiting for its first search result; cleared once
  // that result is in (or the user changed the search), so it acts once only.
  const linkedCodeRef = useRef<string | null>(
    movementType === 'exit' ? initialEquipmentCode : null,
  )

  const {
    loadDrivers,
    loadCompanies,
    loadProjects,
    loadEquipmentTypes,
    loadLessors,
  } = useMovementFormOptions({ userId: user?.id ?? null })

  const photoErrorMessage = (error: StagedPhotoError) => {
    if (error === 'invalid_type') return t('invalidPhotoType')
    if (error === 'too_large') return t('photoTooLargeMulti')
    if (error === 'session_expired') return t('sessionExpiredError')
    return t('photoUploadFailed')
  }
  const photoStaging = useMovementPhotoStaging({
    onError: (error) => setSaveError(error ? photoErrorMessage(error) : null),
  })
  const stagedPhotos = photoStaging.photos
  const uploadingPhotos = photoStaging.uploading
  const { reset: resetPhotoStaging } = photoStaging

  const isEntry = movementType === 'entry'
  // wave 24: which form, which list and which quick-create controls follow
  // the permissions (src/lib/actionPermissions.ts); the role is the fallback
  // only while they load or after a failed load. The workshop form is for a
  // holder of `movements.workshop.create` without `movements.site.create`.
  const formActions = movementFormActions(permissionState)
  // On the workshop home the shell decides (`forceWorkshopForm`): the
  // workshop form for any holder of `movements.workshop.create`.
  const forcedWorkshopForm =
    forceWorkshopForm && permissionState.can('movements.workshop.create')
  const workshopMode = forcedWorkshopForm || formActions.workshopMode
  // The quick equipment of the form's context: the same rule as
  // movementFormActions, for the workshop form when the shell forced it.
  const quickEquipmentScope = permissionState.scope('equipment.quick_create')
  const quickCreateEquipment =
    forcedWorkshopForm && !formActions.workshopMode
      ? quickEquipmentScope === 'all' || quickEquipmentScope === 'workshop'
      : formActions.quickCreateEquipment
  // A site EXIT may only be registered by the foreman who registered the open
  // ENTRY, or by an admin, so its equipment list is filtered in the database.
  const siteExitMode = !workshopMode && !isEntry
  const currentLocalDateTime = toLocalDateTimeInput(new Date())
  const movementDate = movementDateKey(recordedAt)

  /** Editing a field clears its message; nothing is validated while typing. */
  const clearMovementErrors = (...fields: (keyof MovementFields)[]) =>
    setMovementErrors((current) => clearFieldErrors(current, fields))

  const updateMovementDate = (date: string) => {
    clearMovementErrors('recorded_at')
    if (!date) {
      setRecordedAt('')
      return
    }
    setRecordedAt(withCurrentLocalTime(date, new Date()))
  }

  const reset = useCallback(() => {
    setStep('select')
    setSearch('')
    setOwnerFilter('')
    setEquipmentError(false)
    setSelected(null)
    setPresence(null)
    setSiteDriverFullName(null)
    setLoadingMovement(false)
    setValidationError(null)
    setDriverId('')
    setSelectedDriver(null)
    setNotes('')
    resetPhotoStaging()
    setPhotoIndex(0)
    setSaveError(null)
    setSaveWarning(null)
    setMovementSaved(false)
    setSavedMovementId('')
    setSelectedCompanyId('')
    setSelectedProjectId('')
    setSelectedCompany(null)
    setSelectedProject(null)
    setContractorCode('')
    setRecordedAt('')
    setQuickDriver(EMPTY_QUICK_DRIVER)
    setQuickEquipment(EMPTY_QUICK_EQUIPMENT)
    setSelectedQuickLessor(null)
    setQuickLessor(EMPTY_QUICK_LESSOR)
    setQuickLessorErrors({})
    setMovementErrors({})
    setQuickDriverErrors({})
    setQuickEquipmentErrors({})
  }, [resetPhotoStaging])

  useEffect(() => {
    if (open) {
      setRecordedAt(toLocalDateTimeInput(new Date()))
    } else {
      reset()
    }
  }, [open, reset])

  useEffect(() => {
    if (!quickEquipment.open) return
    const frame = window.requestAnimationFrame(() => {
      quickEquipmentRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [quickEquipment.open])

  useEffect(() => {
    if (!movementSaved) return
    const frame = window.requestAnimationFrame(() => {
      successRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'end',
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [movementSaved])

  // Search equipment
  useEffect(() => {
    if (!open || step !== 'select') return
    let active = true
    setLoadingEquipment(true)

    const term = toLatinDigits(sanitizeSearchTerm(search))
    const timer = window.setTimeout(
      async () => {
        let result
        if (workshopMode) {
          // Workshop ENTRY and EXIT. Since migration 0100 this returns the
          // same state columns as the site ENTRY search below, so the list
          // shows where each piece currently is; migration 0098 already lets
          // the workshop roles read site movements. The EXIT list still comes
          // scoped from the database: only equipment whose latest workshop
          // movement is an entry.
          result = await supabase.rpc('search_workshop_equipment', {
            p_movement_type: movementType,
            p_search: term || null,
            p_ownership_status: ownerFilter || null,
          })
        } else if (siteExitMode) {
          result = await supabase.rpc(
            'search_site_exit_equipment',
            siteExitEquipmentArgs(term, ownerFilter),
          )
        } else {
          // Site ENTRY. Equipment that is already inside a site (entered by any
          // foreman) stays listed with its state, so a foreman does not assume
          // it is missing and quick-create a duplicate. The state comes from a
          // narrowly scoped SECURITY DEFINER function because `entry_exit_logs`
          // RLS hides other foremen's movements.
          result = await supabase.rpc(
            'search_entry_equipment',
            entryEquipmentArgs(term, ownerFilter),
          )
        }
        const { data, error } = result
        if (!active) return
        if (error) console.error(error)
        setEquipmentError(Boolean(error))
        setEquipment(
          (data as unknown as (Equipment & EntryEquipmentStateFields)[]) ?? [],
        )
        setLoadingEquipment(false)
      },
      search ? 300 : 0,
    )

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [
    open,
    step,
    search,
    ownerFilter,
    workshopMode,
    siteExitMode,
    movementType,
  ])

  // Where the unit is, read once when it is selected (and again after a
  // failed save). The database trigger stays authoritative; this only tells
  // the user before the save what the rule will say.
  const checkPresence = useCallback(
    async (eq: Equipment): Promise<EquipmentPresence | null> => {
      setLoadingMovement(true)
      setValidationError(null)
      presenceReadRef.current += 1

      const { data, error } = await supabase.rpc('get_equipment_presence', {
        p_equipment_id: eq.id,
      })
      const next = error ? null : parseEquipmentPresence(data)

      setLoadingMovement(false)

      if (!next) {
        if (error) console.error(error)
        setPresence(null)
        setSaveError(t('saveFailed'))
        return null
      }

      setPresence(next)
      setSiteDriverFullName(null)
      const readId = ++presenceReadRef.current
      // wave 19: the summary names the current driver by his record's
      // CURRENT name; the presence row returns the snapshot with the id.
      // Secondary and non-blocking: on failure the snapshot stays.
      const siteDriverId = next.siteDriverId
      if (siteDriverId) {
        loadDriverNames(supabase, [siteDriverId])
          .then((nameByDriver) => {
            const name = nameByDriver.get(siteDriverId)
            if (!name) return
            if (presenceReadRef.current === readId) setSiteDriverFullName(name)
          })
          .catch(() => {
            // The stored snapshot stays.
          })
      }
      // An EXIT carries no driver field: the database inherits the latest
      // current driver of the open visit when the exit row is written.

      const decision = decideMovement(
        next,
        presenceMode(workshopMode, isEntry ? 'entry' : 'exit'),
      )
      setValidationError(decision.allowed ? null : t(decision.messageKey))

      return next
    },
    [isEntry, t, workshopMode],
  )

  // Quick supplier (0228, owner 2026-12-07): the name, the contact person
  // and his mobile are all required; a rejection the database ties to a
  // field goes under that field, anything else stays the safe message under
  // the name.
  const createQuickLessor = async () => {
    const invalid = validateQuickLessorForm(quickLessor)
    if (hasErrors(invalid)) {
      setQuickLessorErrors(invalid)
      focusFirstError(invalid, QUICK_LESSOR_FIELD_ORDER, {
        root: quickLessorRef.current,
      })
      return
    }
    setQuickSaving(true)
    setQuickLessorErrors({})
    const { data, error } = await supabase.rpc(
      'quick_create_lessor_by_name',
      buildQuickLessorArgs(quickLessor),
    )
    setQuickSaving(false)
    if (error || !data) {
      const attributed: FieldErrors<QuickLessorFormValues> =
        quickLessorSaveFieldErrors(error) ?? { name: 'saveFailed' }
      setQuickLessorErrors(attributed)
      focusFirstError(attributed, QUICK_LESSOR_FIELD_ORDER, {
        root: quickLessorRef.current,
      })
      return
    }
    const lessor = data as { id: string; name: string }
    const option = { value: lessor.id, label: lessor.name }
    setQuickEquipment((current) => ({ ...current, lessorId: lessor.id }))
    setSelectedQuickLessor(option)
    setQuickLessor(EMPTY_QUICK_LESSOR)
    setQuickLessorErrors({})
  }

  const handleSelectEquipment = (eq: Equipment) => {
    setSelected(eq)
    setSaveError(null)
    setValidationError(null)
    setStep('details')
    // Fire async; don't block UI
    checkPresence(eq)
  }

  // An EXIT opened from the «ابلاغ الفورمان» link (owner request 2026-10-15):
  // the search above ran with the linked code, exactly as if the user had
  // typed it. Exactly one result with that CURRENT code is selected through
  // the normal handler (get_equipment_presence, then the save through the API and
  // the database decide as always); otherwise the list stays for the user.
  useEffect(() => {
    const linkedCode = linkedCodeRef.current
    if (!linkedCode || !open || step !== 'select' || loadingEquipment) return
    linkedCodeRef.current = null
    if (search !== linkedCode || equipmentError) return
    const match = pickLinkedExitEquipment(equipment, linkedCode)
    if (match) handleSelectEquipment(match)
  })

  const createQuickDriver = async () => {
    const invalid = validateQuickDriverForm(quickDriver)
    if (hasErrors(invalid)) {
      setQuickDriverErrors(invalid)
      focusFirstError(invalid, QUICK_DRIVER_FIELD_ORDER, {
        root: quickDriverRef.current,
      })
      return
    }
    setQuickSaving(true)
    setSaveError(null)
    const { data, error } = await supabase.rpc('quick_create_driver', {
      p_full_name: quickDriver.fullName.trim(),
      p_mobile_number: normalizeQuickNumber(quickDriver.mobile),
      // wave-13-drivers (migration 0119): the database reads this unit's
      // owner and gives a NEW driver the «مورد خارجي» employment type when
      // it is the external supplier. An existing driver is returned as is.
      p_equipment_id: selected?.id ?? null,
      // 0228 (owner 2026-12-07): the ID number is required; with it the
      // database also holds the 05 / 10-digit mobile rule.
      p_id_number: normalizeQuickNumber(quickDriver.idNumber),
    })
    setQuickSaving(false)
    if (error || !data) {
      // A rejection the database ties to a field goes under that field;
      // anything else stays the safe form-level message.
      const attributed = quickDriverSaveFieldErrors(error)
      if (attributed) {
        setQuickDriverErrors(attributed)
        focusFirstError(attributed, QUICK_DRIVER_FIELD_ORDER, {
          root: quickDriverRef.current,
        })
        return
      }
      setSaveError(t('saveFailed'))
      return
    }
    const driver = data as Driver
    clearMovementErrors('driver')
    setDriverId(driver.id)
    setSelectedDriver(driverOption(driver))
    setQuickDriver(EMPTY_QUICK_DRIVER)
    setQuickDriverErrors({})
  }

  const createQuickEquipment = async () => {
    const invalid = validateQuickEquipmentForm(quickEquipment, workshopMode)
    if (hasErrors(invalid)) {
      setQuickEquipmentErrors(invalid)
      focusFirstError(invalid, QUICK_EQUIPMENT_FIELD_ORDER, {
        root: quickEquipmentRef.current,
      })
      return
    }
    setQuickSaving(true)
    setSaveError(null)
    const { data, error } = workshopMode
      ? await supabase.rpc('quick_create_workshop_equipment', {
          p_numbering_status: quickEquipment.numberingStatus,
          p_code: quickEquipment.code.trim(),
          p_plate_number: quickEquipment.plate.trim(),
        })
      : await supabase.rpc('quick_create_foreman_equipment', {
          p_plate_number:
            quickEquipment.identifierType === 'plate'
              ? quickEquipment.plate.trim()
              : null,
          p_chassis_number: quickEquipment.chassis.trim() || null,
          p_type: quickEquipment.type,
          p_lessor_id: quickEquipment.lessorId,
        })
    setQuickSaving(false)
    if (error || !data) {
      const attributed = quickEquipmentSaveFieldErrors(error)
      if (attributed) {
        setQuickEquipmentErrors(attributed)
        focusFirstError(attributed, QUICK_EQUIPMENT_FIELD_ORDER, {
          root: quickEquipmentRef.current,
        })
        return
      }
      setSaveError(t('saveFailed'))
      return
    }
    setQuickEquipment(EMPTY_QUICK_EQUIPMENT)
    setQuickEquipmentErrors({})
    setSelectedQuickLessor(null)
    handleSelectEquipment(data as Equipment)
  }

  const handleAddPhotos = (files: FileList | null) => {
    clearMovementErrors('photos')
    // Only the newly selected files are staged; photos already uploaded keep
    // their state and their staged storage objects.
    const firstNewIndex = stagedPhotos.length
    if (photoStaging.addPhotos(files) > 0) setPhotoIndex(firstNewIndex)
  }

  const handleRemovePhoto = (index: number) => {
    photoStaging.removePhoto(index)
    setPhotoIndex((prev) =>
      Math.max(0, Math.min(prev, stagedPhotos.length - 2)),
    )
  }

  const handleSave = async () => {
    if (!selected || !user) return
    if (validationError) return

    // Exactly the checks this form ran before, reported per field so the user
    // sees where each problem is instead of one message at the bottom.
    const siteEntry = !workshopMode && isEntry
    const movementInstant = resolveMovementInstant(
      movementDate,
      new Date(),
      presence?.lastMovementAt,
    )
    const invalid = fieldErrors<MovementFields>({
      company:
        siteEntry && !selectedCompanyId ? 'companyRequiredForEntry' : undefined,
      project:
        siteEntry && !selectedProjectId ? 'projectRequiredForEntry' : undefined,
      // wave-13-drivers: required on every site entry again (2026-10-05).
      driver: siteEntry && !driverId ? 'driverRequired' : undefined,
      recorded_at: !recordedAt.trim()
        ? 'movementDateRequired'
        : isNaN(movementInstant.getTime()) ||
            movementInstant.getTime() > Date.now()
          ? 'movementTimeCannotBeFuture'
          : undefined,
      photos:
        workshopMode && stagedPhotos.length === 0
          ? 'workshopPhotoRequired'
          : stagedPhotos.length > 0 && !photoStaging.ready
            ? 'photosMustFinishUploading'
            : undefined,
    })
    if (hasErrors(invalid)) {
      setMovementErrors(invalid)
      setSaveError(null)
      // Every validated field lives on the details step, which is the step
      // the save button belongs to, so only focus is needed here.
      focusFirstError(invalid, MOVEMENT_FIELD_ORDER, {
        root: detailsRef.current,
      })
      return
    }
    setMovementErrors({})

    setSaving(true)
    setSaveError(null)

    try {
      const { data: sessionData } = await supabase.auth.getSession()
      let accessToken = sessionData.session?.access_token
      if (!accessToken) throw new Error('Missing session')

      const payload: Record<string, unknown> = {
        equipment_id: selected.id,
        movement_type: movementType,
        movement_context: workshopMode ? 'workshop' : 'site',
        registration_method: 'manual',
        recorded_at: movementInstant.toISOString(),
        photo_count: stagedPhotos.length,
      }
      const uploadBatchIds = photoStaging.uploadBatchIds()
      if (uploadBatchIds.length) payload.upload_batch_ids = uploadBatchIds
      if (notes) payload.notes = notes
      if (!workshopMode && isEntry) {
        // Required on a site entry (wave-13-drivers); validated above.
        if (driverId) payload.driver_id = driverId
        if (selectedCompanyId) payload.company_id = selectedCompanyId
        if (selectedProjectId) payload.project_id = selectedProjectId
        if (contractorCode.trim())
          payload.contractor_equipment_code = contractorCode.trim()
      }
      // A new project exit is always «انتهاء عمل» (nested workshop stays): the
      // workshop stop is a nested visit, not a reason to leave the project.
      if (siteExitMode) payload.exit_purpose = 'work_completed'

      const submitMovement = (token: string) =>
        fetch('/api/movements', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        })
      let response = await submitMovement(accessToken)
      if (response.status === 401) {
        const { data: refreshed, error: refreshError } =
          await supabase.auth.refreshSession()
        accessToken = refreshed.session?.access_token
        if (refreshError || !accessToken) throw new Error('unauthorized')
        response = await submitMovement(accessToken)
      }
      if (!response.ok) {
        const result = await response.json()
        throw new Error(result.error ?? 'movement_save_failed')
      }
      const result = (await response.json()) as {
        id: string
        photoFailures?: number
      }

      onSaved()
      setSavedMovementId(result.id)
      onViewMovement?.(result.id)
      // The saved movement now owns the staged objects, so they must not be
      // discarded when the form resets.
      photoStaging.releaseUploads()
      const photoFailures = result.photoFailures ?? 0
      if (photoFailures) {
        setSaveWarning(t('movementSavedPhotosFailed'))
      }
      setMovementSaved(true)
      if (!photoFailures && !pageMode) {
        onClose()
        reset()
      }
    } catch (err) {
      console.error(err)
      const code = err instanceof Error ? err.message : 'movement_save_failed'
      setSaveError(t(movementSaveErrorKey(code, isEntry)))
      checkPresence(selected)
    } finally {
      setSaving(false)
    }
  }

  // Nested workshop stays (2026-11-14): a workshop ENTRY is allowed while the
  // unit's project visit is open, so the old «ابلاغ الفورمان» panel is gone.
  // The form says what happens instead; the foreman is told by the server.
  const nestedWorkshopEntry =
    workshopMode &&
    isEntry &&
    !validationError &&
    !loadingMovement &&
    presence?.siteOpen === true
  const siteExitInWorkshop =
    siteExitMode &&
    !validationError &&
    !loadingMovement &&
    presence?.workshopOpen === true

  // The notice of a workshop entry nested in an open project visit: the
  // project and, when known, its foreman.
  const nestedWorkshopEntryText = (visit: EquipmentPresence): string => {
    const project = optionalLocalizedName(
      visit.siteProjectNameAr,
      visit.siteProjectNameEn,
    )
    const foreman = visit.siteSupervisorName?.trim() || null
    const key = project
      ? foreman
        ? 'workshopEntryNestedNotice'
        : 'workshopEntryNestedNoticeNoForeman'
      : foreman
        ? 'workshopEntryNestedNoticeNoProject'
        : 'workshopEntryNestedNoticeBare'
    return t(key)
      .replace('{project}', project ?? '')
      .replace('{foreman}', foreman ?? '')
  }

  // `localizedName` falls back to an em dash, but the last-entry summary needs
  // a missing name to stay empty so it does not render "— - project".
  const optionalLocalizedName = (
    nameAr?: string | null,
    nameEn?: string | null,
  ) =>
    nameAr?.trim() || nameEn?.trim()
      ? localizedName(lang, nameAr, nameEn)
      : null

  return (
    <>
      <MovementFormShell
        open={open}
        onClose={onClose}
        pageMode={pageMode}
        title={isEntry ? t('registerEntry') : t('registerExit')}
      >
        {step === 'select' && (
          <EquipmentStep
            search={search}
            onSearchChange={setSearch}
            ownerFilter={ownerFilter}
            onOwnerFilterChange={setOwnerFilter}
            equipment={equipment}
            loading={loadingEquipment}
            loadError={equipmentError}
            isEntry={isEntry}
            siteExitMode={siteExitMode}
            exitAnyVisit={formActions.exitAnyVisit}
            onSelect={handleSelectEquipment}
            onAddEquipment={
              quickCreateEquipment
                ? () =>
                    setQuickEquipment((value) => ({
                      ...value,
                      open: true,
                      plate: search,
                    }))
                : undefined
            }
            listRef={equipmentListRef}
            quickCreateSlot={
              quickEquipment.open ? (
                <QuickEquipmentForm
                  ref={quickEquipmentRef}
                  value={quickEquipment}
                  onChange={(next) => {
                    setQuickEquipmentErrors((current) =>
                      clearFieldErrors(
                        current,
                        QUICK_EQUIPMENT_FIELD_ORDER.filter(
                          (field) => next[field] !== quickEquipment[field],
                        ),
                      ),
                    )
                    setQuickEquipment(next)
                  }}
                  errors={quickEquipmentErrors}
                  workshopMode={workshopMode}
                  saving={quickSaving}
                  selectedLessor={selectedQuickLessor}
                  onSelectLessor={setSelectedQuickLessor}
                  loadEquipmentTypes={loadEquipmentTypes}
                  loadLessors={loadLessors}
                  onCreateLessor={
                    formActions.quickCreateLessor
                      ? (query) =>
                          setQuickLessor({
                            ...EMPTY_QUICK_LESSOR,
                            open: true,
                            name: query,
                          })
                      : undefined
                  }
                  onCancel={() => {
                    setQuickEquipment(EMPTY_QUICK_EQUIPMENT)
                    setQuickEquipmentErrors({})
                    setSelectedQuickLessor(null)
                  }}
                  onSave={createQuickEquipment}
                />
              ) : null
            }
          />
        )}

        {step === 'details' && selected && (
          <div ref={detailsRef} className="space-y-4">
            {/* Selected equipment info */}
            <div className="rounded-lg border p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-bold">{selected.code}</h3>
                <BackButton
                  onClick={() => {
                    setStep('select')
                    setSelected(null)
                  }}
                />
              </div>
              <p className="text-sm text-muted">{selected.type}</p>
              {selected.plate_number && (
                <p className="text-sm text-muted">
                  {t('plateNumber')}: {selected.plate_number}
                </p>
              )}
              {selected.project && (
                <p className="text-sm text-muted">
                  {t('project')}:{' '}
                  {localizedName(
                    lang,
                    selected.project.name_ar,
                    selected.project.name_en,
                  )}
                </p>
              )}
            </div>

            <MovementStatusCard
              loading={loadingMovement}
              presence={presence}
              isEntry={isEntry}
              blocked={!!validationError}
            />

            {/* Validation warning. */}
            {validationError && (
              <Notice tone="danger">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <span>{validationError}</span>
                </div>
              </Notice>
            )}

            {/* A workshop entry for a unit that belongs to an open project
                visit: nothing to close, and the foreman is told by the server. */}
            {nestedWorkshopEntry && presence && (
              <Notice tone="info">{nestedWorkshopEntryText(presence)}</Notice>
            )}

            {/* A project exit while the unit is inside the workshop. */}
            {siteExitInWorkshop && (
              <Notice tone="info">{t('siteExitWhileInWorkshopNotice')}</Notice>
            )}

            {/* Form fields */}
            {!workshopMode &&
              !isEntry &&
              (loadingMovement || (presence?.siteOpen && !validationError)) && (
                <LastEntrySummary
                  loading={loadingMovement}
                  recordedAt={presence?.siteEntryAt}
                  driverName={preferRecordName(
                    siteDriverFullName,
                    presence?.siteDriverName,
                  )}
                  driverMobile={presence?.siteDriverMobileNumber}
                  contractorCode={presence?.siteContractorEquipmentCode}
                  companyName={optionalLocalizedName(
                    presence?.siteCompanyNameAr,
                    presence?.siteCompanyNameEn,
                  )}
                  projectName={optionalLocalizedName(
                    presence?.siteProjectNameAr,
                    presence?.siteProjectNameEn,
                  )}
                />
              )}

            <div className="space-y-4">
              {!workshopMode && isEntry ? (
                <>
                  <Field
                    label={t('company')}
                    name="company"
                    required
                    error={movementErrors.company && t(movementErrors.company)}
                  >
                    {(control) => (
                      <AsyncSearchSelect
                        {...control}
                        phoneInline
                        size="md"
                        value={selectedCompanyId}
                        selectedOption={selectedCompany}
                        onChange={(value, option) => {
                          clearMovementErrors('company')
                          setSelectedCompanyId(value)
                          setSelectedCompany(option)
                        }}
                        placeholder={t('selectCompany')}
                        loadOptions={loadCompanies}
                      />
                    )}
                  </Field>

                  <Field
                    label={t('project')}
                    name="project"
                    required
                    error={movementErrors.project && t(movementErrors.project)}
                  >
                    {(control) => (
                      <AsyncSearchSelect
                        {...control}
                        phoneInline
                        size="md"
                        value={selectedProjectId}
                        selectedOption={selectedProject}
                        onChange={(value, option) => {
                          clearMovementErrors('project')
                          setSelectedProjectId(value)
                          setSelectedProject(option)
                        }}
                        placeholder={t('selectProject')}
                        loadOptions={loadProjects}
                      />
                    )}
                  </Field>

                  <Field label={t('contractorEquipmentCode')}>
                    {(control) => (
                      <Input
                        {...control}
                        type="text"
                        value={contractorCode}
                        placeholder={t('contractorCodePlaceholder')}
                        onChange={(e) => setContractorCode(e.target.value)}
                        dir="ltr"
                      />
                    )}
                  </Field>
                </>
              ) : null}

              {/* Site EXIT has no driver field: the exit inherits the latest
                  current driver of the open visit server-side. */}
              {/* wave-13-drivers: required on every site ENTRY again
                  (2026-10-05); Quick Create stays available. */}
              {!workshopMode && isEntry && (
                <Field
                  label={t('driverName')}
                  name="driver"
                  required
                  error={movementErrors.driver && t(movementErrors.driver)}
                >
                  {(control) => (
                    <AsyncSearchSelect
                      {...control}
                      phoneInline
                      size="md"
                      value={driverId}
                      selectedOption={selectedDriver}
                      onChange={(value, option) => {
                        clearMovementErrors('driver')
                        setDriverId(value)
                        setSelectedDriver(option)
                      }}
                      loadOptions={loadDrivers}
                      placeholder={t('selectDriver')}
                      createLabel={`${t('addNewDriver')} +`}
                      onCreate={
                        formActions.quickCreateDriver
                          ? (query) =>
                              setQuickDriver({
                                ...EMPTY_QUICK_DRIVER,
                                open: true,
                                fullName: query,
                              })
                          : undefined
                      }
                      alwaysShowCreate
                    />
                  )}
                </Field>
              )}
              {!workshopMode && isEntry && quickDriver.open && (
                <div ref={quickDriverRef}>
                  <QuickDriverForm
                    value={quickDriver}
                    onChange={(next) => {
                      setQuickDriverErrors((current) =>
                        clearFieldErrors(
                          current,
                          QUICK_DRIVER_FIELD_ORDER.filter(
                            (field) => next[field] !== quickDriver[field],
                          ),
                        ),
                      )
                      setQuickDriver(next)
                    }}
                    errors={quickDriverErrors}
                    saving={quickSaving}
                    onCancel={() => {
                      setQuickDriver(EMPTY_QUICK_DRIVER)
                      setQuickDriverErrors({})
                    }}
                    onSave={createQuickDriver}
                  />
                </div>
              )}

              <Field
                label={t('actualMovementTime')}
                name="recorded_at"
                error={
                  movementErrors.recorded_at && t(movementErrors.recorded_at)
                }
              >
                {(control) => (
                  <DatePicker
                    {...control}
                    value={movementDate}
                    onChange={updateMovementDate}
                    max={currentLocalDateTime.slice(0, 10)}
                    placeholder={t('date')}
                  />
                )}
              </Field>

              <Field label={t('notes')} name="notes">
                {(control) => (
                  <Textarea
                    {...control}
                    value={notes}
                    placeholder={t('notesPlaceholder')}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={3}
                  />
                )}
              </Field>

              {/* The photos section is not a `Field`, so it carries its own
                  `data-field` container and message. */}
              <div data-field="photos">
                <MovementPhotosSection
                  photos={stagedPhotos}
                  selectedIndex={photoIndex}
                  onSelectIndex={setPhotoIndex}
                  uploading={uploadingPhotos}
                  required={workshopMode}
                  invalid={!!movementErrors.photos}
                  onAddFiles={handleAddPhotos}
                  onRemoveIndex={handleRemovePhoto}
                  onRetryPhoto={photoStaging.retryPhoto}
                />
                {movementErrors.photos && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-danger">
                    <AlertTriangle
                      size={13}
                      aria-hidden="true"
                      className="shrink-0"
                    />
                    {t(movementErrors.photos)}
                  </p>
                )}
              </div>
            </div>

            <div ref={successRef} className="space-y-3">
              {saveError && <Notice tone="danger">{saveError}</Notice>}
              {saveWarning && <Notice tone="warning">{saveWarning}</Notice>}
              {movementSaved && (
                <Notice tone="success">{t('movementSavedSuccess')}</Notice>
              )}

              {/* Actions */}
              {!movementSaved ? (
                <div className="flex gap-3 pt-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={onClose}
                  >
                    {t('cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    onClick={handleSave}
                    loading={saving}
                    disabled={
                      saving ||
                      uploadingPhotos ||
                      !!validationError ||
                      loadingMovement ||
                      (stagedPhotos.length > 0 && !photoStaging.ready)
                    }
                  >
                    {saving ? t('saving') : t('save')}
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 pt-2">
                  {onViewMovement && (
                    <Button
                      variant="primary"
                      onClick={() => onViewMovement(savedMovementId)}
                    >
                      {t('viewMovement')}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      reset()
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                    }}
                  >
                    {t('registerAnotherMovement')}
                  </Button>
                  {onGoHome && (
                    <Button
                      variant="outline"
                      className="col-span-2"
                      onClick={onGoHome}
                    >
                      {t('dashboard')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </MovementFormShell>

      <QuickLessorDialog
        value={quickLessor}
        onChange={(next) => {
          setQuickLessorErrors((current) =>
            clearFieldErrors(
              current,
              QUICK_LESSOR_FIELD_ORDER.filter(
                (field) => next[field] !== quickLessor[field],
              ),
            ),
          )
          setQuickLessor(next)
        }}
        errors={quickLessorErrors}
        fieldsRef={quickLessorRef}
        saving={quickSaving}
        onClose={() => {
          setQuickLessor(EMPTY_QUICK_LESSOR)
          setQuickLessorErrors({})
        }}
        onSave={createQuickLessor}
      />
    </>
  )
}
