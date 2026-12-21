'use client'

import { useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { Info, RectangleEllipsis, ScanBarcode } from 'lucide-react'
import {
  Card,
  Field,
  Input,
  Notice,
  RadioGroup,
  RadioGroupItem,
  SectionHeader,
  Select,
  cn,
} from '@/components/ui'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { PlateNumberInput } from '@/components/PlateNumberInput'
import {
  RadioCard,
  RadioCardGroup,
} from '@/components/data-list/ExportFileTypeCards'
import {
  CHANGED_CONTROL_CLASS,
  ChangedLabel,
} from '@/components/parties/changedField'
import { useI18n } from '@/i18n/I18nContext'
import {
  applyEquipmentCode,
  applyOwnershipStatus,
  equipmentStatusesFor,
  equipmentStatusKey,
  ownershipBadge,
  type EquipmentFormValues,
} from '@/lib/equipmentForm'
import {
  loadEquipmentBrandOptions,
  loadEquipmentTypeOptions,
  loadLessorOptions,
} from '@/lib/equipmentFormData'
import { usesExternalSupplier } from '@/lib/equipmentOwnership'
import { CODE_CHANGE_REASON_MAX } from '@/lib/equipmentCodeHistory'
import {
  EQUIPMENT_EXTRA_NUMBER_MAX,
  type FieldErrors,
} from '@/lib/formValidation'
import type { EquipmentStatus, OwnershipStatus } from '@/lib/types'
import type { useTrackerLink } from './useTrackerLink'
import { AddBrandDialog } from './AddBrandDialog'
import { LTR_VALUE_ALIGN } from './ltrValue'

/** The selector's trigger has no tint of its own: a ring marks it changed. */
/** A unit is «اشغال عامة» unless picked otherwise (0218, owner «وخل كل
 *  المعدات اشغال عامة»); the select has no empty choice. */
const DEFAULT_REGISTRATION_TYPE = 'heavy_equipment'
const CHANGED_RING =
  'rounded-lg ring-2 ring-[color-mix(in_srgb,var(--info)_55%,transparent)]'
const SECTION = 'space-y-4 p-5 max-sm:p-4'

/** The code-change reason's place in the changed set (not a form value). */
export const CODE_REASON_FIELD = 'code_change_reason'
/** The tracker selection's place in the changed set. */
export const TRACKER_FIELD = 'tracker_unit_id'

export interface EquipmentFormCardsProps {
  form: EquipmentFormValues
  setForm: Dispatch<SetStateAction<EquipmentFormValues>>
  errors: FieldErrors<EquipmentFormValues>
  clearErrors: (...fields: (keyof EquipmentFormValues)[]) => void
  /** The changed fields (edit only; empty on a new unit). */
  changed: ReadonlySet<string>
  isEdit: boolean
  /** The stored code of the unit being edited. */
  storedCode: string | null
  /** An existing unit's code is read-only without `equipment.change_code`. */
  codeLocked: boolean
  codeChanged: boolean
  /** The owner the new code suggests (edit, a real code change). */
  suggestedOwner: OwnershipStatus | null
  codeReason: string
  onCodeReason: (value: string) => void
  lessorOption: AsyncSearchSelectOption | null
  setLessorOption: (option: AsyncSearchSelectOption | null) => void
  /** null without the tracker permissions. */
  tracker: ReturnType<typeof useTrackerLink> | null
}

/**
 * The cards of the equipment add / edit pages (approved in Figma 2026-11-28,
 * changed on the owner's word 2026-12-20): الهوية, المواصفات, الملكية
 * والحالة, التتبع. Every rule of the former EquipmentFormDialog stays: the
 * code prefix suggests the owner, a non-supplier owner clears the supplier,
 * «منتهية» only for «مالك اخر», the code locked without
 * `equipment.change_code` and its change carrying a reason.
 *
 * 2026-12-20 (owner): no «اختياري» on a label (a * marks a required field,
 * the rest are optional), no description under a field («شيل الاوصاف اللي
 * تحت الحقول»; kept: why the code is locked, what «منتهية» / «مباعة» do, and
 * an Afaqy link that is not set up), «التعريف» is «رقم لوحة» (the plate
 * required, the chassis optional) or «رقم الهيكل» (the chassis required),
 * the registration type and the two numbers of 0264 sit in «المواصفات»,
 * the QR value is hidden («مبدئيا شيل حقل QR»: a new unit gets a generated
 * one), and «التتبع» holds the Afaqy unit only (no card without its gate).
 */
export function EquipmentFormCards({
  form,
  setForm,
  errors,
  clearErrors,
  changed,
  storedCode,
  codeLocked,
  codeChanged,
  suggestedOwner,
  codeReason,
  onCodeReason,
  lessorOption,
  setLessorOption,
  tracker,
}: EquipmentFormCardsProps) {
  const { t } = useI18n()
  const has = (field: string) => changed.has(field)
  /** The «اضافة شركة مصنعة جديدة» dialog and the field it fills. */
  const [brandDialog, setBrandDialog] = useState<{
    name: string
    field: 'brand' | 'mounted_brand'
  } | null>(null)
  /** 0269: «لا» opens the equipment's own maker and model under the
   *  question; the two fields above keep their names. */
  const twoMakers = form.same_maker === 'no'
  const tint = (field: string) => (has(field) ? CHANGED_CONTROL_CLASS : undefined)
  const label = (field: string, text: ReactNode) => (
    <ChangedLabel label={text} changed={has(field)} />
  )
  const errorOf = (field: keyof EquipmentFormValues) =>
    errors[field] ? t(errors[field]) : undefined
  const set = <K extends keyof EquipmentFormValues>(
    key: K,
    value: EquipmentFormValues[K],
  ) => {
    clearErrors(key)
    setForm((current) => ({ ...current, [key]: value }))
  }

  /** The code prefix suggests the owner; a non-supplier owner clears the
   *  supplier selection as well as the stored `lessor_id`. */
  const updateCode = (code: string) => {
    clearErrors('code')
    setForm((current) => {
      const next = applyEquipmentCode(current, code)
      if (!usesExternalSupplier(next.ownership_status)) setLessorOption(null)
      return next
    })
  }

  const updateOwnership = (status: OwnershipStatus) =>
    setForm((current) => {
      if (!usesExternalSupplier(status)) setLessorOption(null)
      const next = applyOwnershipStatus(current, status)
      // 0163: «منتهية» is for «مالك اخر» only; another owner makes the unit
      // active again rather than leave a status the database refuses.
      return status !== 'external_supplier' && next.status === 'rental_ended'
        ? { ...next, status: 'active' }
        : next
    })

  const statusHint =
    form.status === 'rental_ended'
      ? t('equipmentStatusRentalEndedHint')
      : form.status === 'sold'
        ? t('equipmentStatusHint')
        : undefined

  return (
    <>
      <Card className={SECTION}>
        <SectionHeader as="h2" title={t('eqFormIdentityTitle')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={label('code', t('eqFormCode'))}
            name="code"
            required
            hint={codeLocked ? t('equipmentCodeChangeNotAllowed') : undefined}
            error={errorOf('code')}
          >
            {(control) => (
              <Input
                {...control}
                dir="ltr"
                className={cn(tint('code'), LTR_VALUE_ALIGN)}
                placeholder={t('equipmentCodePlaceholder')}
                value={form.code}
                readOnly={codeLocked}
                onChange={(event) => updateCode(event.target.value)}
              />
            )}
          </Field>
          <Field
            label={label('type', t('equipmentType'))}
            name="type"
            required
            error={errorOf('type')}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                className={has('type') ? CHANGED_RING : undefined}
                value={form.type}
                selectedOption={
                  form.type ? { value: form.type, label: form.type } : null
                }
                onChange={(value) => set('type', value)}
                loadOptions={loadEquipmentTypeOptions}
                placeholder={t('selectEquipmentType')}
              />
            )}
          </Field>
          {codeChanged && (
            <div className="space-y-3 sm:col-span-2">
              <Notice tone="info" size="compact" icon={<Info size={16} />}>
                {t('eqFormCodeChangeNotice').replace(
                  '{code}',
                  storedCode ?? '',
                )}
              </Notice>
              {suggestedOwner && (
                <Notice tone="info" size="compact">
                  {t('codeChangeOwnerNotice').replace(
                    '{owner}',
                    t(ownershipBadge(suggestedOwner).key),
                  )}
                </Notice>
              )}
              <Field
                label={label(CODE_REASON_FIELD, t('eqFormCodeReason'))}
                name="code_change_reason"
              >
                {(control) => (
                  <Input
                    {...control}
                    className={tint(CODE_REASON_FIELD)}
                    placeholder={t('codeChangeReasonPlaceholder')}
                    maxLength={CODE_CHANGE_REASON_MAX}
                    value={codeReason}
                    onChange={(event) => onCodeReason(event.target.value)}
                  />
                )}
              </Field>
            </div>
          )}
          {/* «التعريف» as two selectable cards on its own row, then the plate
              (like the Saudi one) beside the chassis (owner 2026-12-21,
              option «ا» drawn in Figma); «رقم الهيكل» hides the plate. */}
          <div className="sm:col-span-2">
            <Field
              label={label('numbering_status', t('eqFormIdentification'))}
              name="numbering_status"
              required
            >
              {(control) => (
                <RadioCardGroup
                  {...control}
                  aria-label={t('eqFormIdentification')}
                  value={form.numbering_status}
                  onValueChange={(value) => {
                    clearErrors('plate_number', 'chassis_number')
                    setForm((current) =>
                      value === 'unnumbered'
                        ? {
                            ...current,
                            numbering_status: 'unnumbered',
                            plate_number: '',
                          }
                        : { ...current, numbering_status: 'numbered' },
                    )
                  }}
                >
                  <RadioCard
                    value="numbered"
                    icon={<RectangleEllipsis size={16} />}
                    title={t('eqFormHasPlate')}
                    hint={t('eqFormHasPlateHint')}
                  />
                  <RadioCard
                    value="unnumbered"
                    icon={<ScanBarcode size={16} />}
                    title={t('eqFormNoPlate')}
                    hint={t('eqFormNoPlateHint')}
                  />
                </RadioCardGroup>
              )}
            </Field>
          </div>
          {form.numbering_status === 'numbered' && (
            <Field
              label={label('plate_number', t('plateNumber'))}
              name="plate_number"
              required
              error={errorOf('plate_number')}
            >
              {(control) => (
                <div className={has('plate_number') ? CHANGED_RING : undefined}>
                  <PlateNumberInput
                    {...control}
                    hideHint
                    look="real"
                    value={form.plate_number}
                    onChange={(value) => set('plate_number', value)}
                  />
                </div>
              )}
            </Field>
          )}
          <Field
            label={label('chassis_number', t('chassisNumber'))}
            name="chassis_number"
            required={form.numbering_status === 'unnumbered'}
            error={errorOf('chassis_number')}
          >
            {(control) => (
              <Input
                {...control}
                dir="ltr"
                className={cn(tint('chassis_number'), LTR_VALUE_ALIGN)}
                placeholder={t('chassisNumberPlaceholder')}
                value={form.chassis_number}
                onChange={(event) => set('chassis_number', event.target.value)}
              />
            )}
          </Field>
        </div>
      </Card>

      <Card className={SECTION}>
        <SectionHeader as="h2" title={t('eqFormSpecsTitle')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {/* The brand is one of the list (0218, owner «عشان ماتتكرر
              الاسماء»); the list's last row adds a new one in a dialog. */}
          <Field
            label={label('brand', t('eqFormBrand'))}
            name="brand"
            error={errorOf('brand')}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                className={has('brand') ? CHANGED_RING : undefined}
                value={form.brand}
                selectedOption={
                  form.brand ? { value: form.brand, label: form.brand } : null
                }
                onChange={(value) => set('brand', value)}
                loadOptions={loadEquipmentBrandOptions}
                placeholder={t('eqBrandSelect')}
                createLabel={t('eqBrandAddNew')}
                alwaysShowCreate
                onCreate={(query) =>
                  setBrandDialog({ name: query, field: 'brand' })
                }
              />
            )}
          </Field>
          <Field label={label('model', t('model'))} name="model">
            {(control) => (
              <Input
                {...control}
                className={tint('model')}
                placeholder={t('modelPlaceholder')}
                value={form.model}
                onChange={(event) => set('model', event.target.value)}
              />
            )}
          </Field>
          <Field
            label={label('manufacture_year', t('manufactureYear'))}
            name="manufacture_year"
            error={errorOf('manufacture_year')}
          >
            {(control) => (
              <Input
                {...control}
                type="number"
                className={tint('manufacture_year')}
                placeholder={t('manufactureYearPlaceholder')}
                value={form.manufacture_year}
                onChange={(event) =>
                  set('manufacture_year', event.target.value)
                }
              />
            )}
          </Field>
          {/* 0269 (owner 2026-12-21, «لاتخليها الزامية»): a crane on a truck
              may come from another maker than the truck. Not stored: «لا»
              when either equipment field has a value; on «نعم» the two are
              saved empty. Both optional. The question and the two fields
              take the card's whole width (owner «خليهم ياخذون كامل العرض»). */}
          <div className="sm:col-span-3">
            <Field
              label={label('same_maker', t('eqFormSameMaker'))}
              name="same_maker"
            >
              {(control) => (
                <RadioGroup
                  aria-describedby={control['aria-describedby']}
                  aria-label={t('eqFormSameMaker')}
                  value={form.same_maker}
                  onValueChange={(value) =>
                    set('same_maker', value === 'no' ? 'no' : 'yes')
                  }
                  className="!flex-row flex-wrap !gap-x-6 !gap-y-0"
                >
                  <RadioGroupItem value="yes" label={t('yes')} />
                  <RadioGroupItem value="no" label={t('no')} />
                </RadioGroup>
              )}
            </Field>
            {/* Slides open and shut (owner «اضف انيميشن لظهور واختفاء
                الحقول»), the sidebar tree's way in Layout.tsx: always
                rendered, the rows go from 0fr to 1fr with the opacity;
                `invisible` keeps the closed fields out of the tab order and
                from screen readers and flips only after they have closed. A
                value typed before closing stays in the form and is saved
                empty on «نعم» (buildEquipmentPayload). The 1 px margin around
                the clipped box keeps the focus ring whole. */}
            <div
              data-mounted-fields
              aria-hidden={!twoMakers}
              className={cn(
                'grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out motion-reduce:transition-none',
                twoMakers
                  ? 'visible grid-rows-[1fr] opacity-100'
                  : 'invisible grid-rows-[0fr] opacity-0',
              )}
            >
              <div className="-mx-1 min-h-0 overflow-hidden px-1">
                <div className="grid grid-cols-1 gap-4 pb-1 pt-4 sm:grid-cols-2">
                  <Field
                    label={label('mounted_brand', t('eqFormMountedBrand'))}
                    name="mounted_brand"
                    error={errorOf('mounted_brand')}
                  >
                    {(control) => (
                      <AsyncSearchSelect
                        {...control}
                        className={has('mounted_brand') ? CHANGED_RING : undefined}
                        value={form.mounted_brand}
                        selectedOption={
                          form.mounted_brand
                            ? {
                                value: form.mounted_brand,
                                label: form.mounted_brand,
                              }
                            : null
                        }
                        onChange={(value) => set('mounted_brand', value)}
                        loadOptions={loadEquipmentBrandOptions}
                        placeholder={t('eqBrandSelect')}
                        createLabel={t('eqBrandAddNew')}
                        alwaysShowCreate
                        onCreate={(query) =>
                          setBrandDialog({ name: query, field: 'mounted_brand' })
                        }
                      />
                    )}
                  </Field>
                  <Field
                    label={label('mounted_model', t('eqFormMountedModel'))}
                    name="mounted_model"
                  >
                    {(control) => (
                      <Input
                        {...control}
                        className={tint('mounted_model')}
                        placeholder={t('modelPlaceholder')}
                        value={form.mounted_model}
                        onChange={(event) =>
                          set('mounted_model', event.target.value)
                        }
                      />
                    )}
                  </Field>
                </div>
              </div>
            </div>
          </div>
          <Field
            label={label('serial_number', t('serialNumber'))}
            name="serial_number"
            error={errorOf('serial_number')}
          >
            {(control) => (
              <Input
                {...control}
                dir="ltr"
                className={cn(tint('serial_number'), LTR_VALUE_ALIGN)}
                maxLength={EQUIPMENT_EXTRA_NUMBER_MAX}
                value={form.serial_number}
                onChange={(event) => set('serial_number', event.target.value)}
              />
            )}
          </Field>
          <Field
            label={label(
              'saso_registration_number',
              t('sasoRegistrationNumber'),
            )}
            name="saso_registration_number"
            error={errorOf('saso_registration_number')}
          >
            {(control) => (
              <Input
                {...control}
                dir="ltr"
                className={cn(tint('saso_registration_number'), LTR_VALUE_ALIGN)}
                maxLength={EQUIPMENT_EXTRA_NUMBER_MAX}
                value={form.saso_registration_number}
                onChange={(event) =>
                  set('saso_registration_number', event.target.value)
                }
              />
            )}
          </Field>
          <Field
            label={label('registration_type', t('registrationType'))}
            name="registration_type"
          >
            {(control) => (
              <Select
                {...control}
                className={tint('registration_type')}
                value={form.registration_type || DEFAULT_REGISTRATION_TYPE}
                onValueChange={(value) => set('registration_type', value)}
                options={[
                  { value: 'private_transport', label: t('privateTransport') },
                  { value: 'public_transport', label: t('publicTransport') },
                  { value: 'heavy_equipment', label: t('heavyEquipment') },
                ]}
              />
            )}
          </Field>
        </div>
      </Card>

      <Card className={SECTION}>
        <SectionHeader as="h2" title={t('eqFormOwnershipTitle')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={label('ownership_status', t('ownershipStatus'))}
            name="ownership_status"
            required
          >
            {(control) => (
              <Select
                {...control}
                className={tint('ownership_status')}
                value={form.ownership_status}
                onValueChange={(value) =>
                  updateOwnership(value as OwnershipStatus)
                }
                options={[
                  { value: 'alazani', label: t('ownershipAlazani') },
                  { value: 'takween', label: t('ownershipTakween') },
                  { value: 'third_party_f', label: t('ownershipThirdPartyF') },
                  {
                    value: 'third_party_partnership_b',
                    label: t('ownershipThirdPartyPartnershipB'),
                  },
                  {
                    value: 'external_supplier',
                    label: t('ownershipExternalSupplier'),
                  },
                ]}
              />
            )}
          </Field>
          {/* Asset status (0102; active / sold since 0125, «منتهية» 0163):
              the only place a record leaves or rejoins the fleet. The
              operational state is derived from the movements. */}
          <Field
            label={label('status', t('eqFormAssetStatus'))}
            name="status"
            required
            hint={statusHint}
            error={errorOf('status')}
          >
            {(control) => (
              <Select
                {...control}
                className={tint('status')}
                value={form.status}
                onValueChange={(value) =>
                  set('status', value as EquipmentStatus)
                }
                options={equipmentStatusesFor(form.ownership_status).map(
                  (value) => ({
                    value,
                    label: t(equipmentStatusKey(value)),
                  }),
                )}
              />
            )}
          </Field>
          {usesExternalSupplier(form.ownership_status) && (
            <Field
              label={label('lessor_id', t('eqFormSupplier'))}
              name="lessor_id"
              error={errorOf('lessor_id')}
              className="sm:col-span-2"
            >
              {(control) => (
                <AsyncSearchSelect
                  {...control}
                  className={has('lessor_id') ? CHANGED_RING : undefined}
                  value={form.lessor_id}
                  selectedOption={lessorOption}
                  onChange={(value, option) => {
                    set('lessor_id', value)
                    setLessorOption(option)
                  }}
                  loadOptions={loadLessorOptions}
                  placeholder="—"
                />
              )}
            </Field>
          )}
        </div>
      </Card>

      {tracker && (
        <Card className={SECTION}>
          <SectionHeader as="h2" title={t('eqFormTrackingTitle')} />
          <Field
            label={label(TRACKER_FIELD, t('eqFormTracker'))}
            name="tracker_unit_id"
            hint={
              tracker.notConfigured ? t('afaqyStatusNotConfigured') : undefined
            }
            error={
              tracker.error ??
              (tracker.link.state === 'error'
                ? t('afaqyTrackerLoadError')
                : undefined)
            }
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                className={cn(has(TRACKER_FIELD) && CHANGED_RING)}
                value={tracker.unitId}
                selectedOption={tracker.option}
                disabled={tracker.link.state !== 'ready'}
                onChange={tracker.select}
                loadOptions={tracker.loadUnits}
                placeholder={t('afaqyNoUnit')}
              />
            )}
          </Field>
        </Card>
      )}

      <AddBrandDialog
        open={brandDialog !== null}
        onOpenChange={(open) => {
          if (!open) setBrandDialog(null)
        }}
        initialName={brandDialog?.name ?? ''}
        onCreated={(name) => set(brandDialog?.field ?? 'brand', name)}
      />
    </>
  )
}
