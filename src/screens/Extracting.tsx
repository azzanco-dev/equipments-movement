import type { FormEvent } from 'react'
import { Send } from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { usePermissions } from '@/auth/PermissionsContext'
import { FullPageSpinner } from '@/components/Spinner'
import { EquipmentTypeLookup } from '@/components/extracting/EquipmentTypeLookup'
import { ExistingRecordCard } from '@/components/extracting/ExistingRecordCard'
import { ExtractionFieldsCard } from '@/components/extracting/ExtractionFieldsCard'
import { ImagePickerCard } from '@/components/extracting/ImagePickerCard'
import { PublishResultCard } from '@/components/extracting/PublishResultCard'
import { PublishTargetsCard } from '@/components/extracting/PublishTargetsCard'
import { useExtraction } from '@/components/extracting/useExtraction'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Notice } from '@/components/ui/Notice'
import { PageHeader } from '@/components/ui/PageHeader'
import { useI18n } from '@/i18n/I18nContext'
import type { ExtractionFieldKey, PublishTarget } from '@/lib/extracting/form'
import { AuthScreen } from '@/screens/AuthScreen'

const EXTRACTED_FIELDS: ExtractionFieldKey[] = [
  'full_name_ar',
  'full_name_en',
  'id_number',
  'date_of_birth',
  'residence_expiry_date',
  'nationality',
  'occupation',
]

const EMPLOYMENT_FIELDS: ExtractionFieldKey[] = [
  'gender',
  'language',
  'email',
  'password',
  'employee_number',
  'mobile_number',
  'company',
  'employment_type',
  'department',
  'date_of_joining',
  'ctc',
]

function ExtractingWorkspace({
  token,
  onBack,
}: {
  token: string | undefined
  onBack?: () => void
}) {
  const { t } = useI18n()
  const extraction = useExtraction(token)
  const { form, errors, targets, stage, notice, results, lookup, mode } =
    extraction
  const showReview = stage === 'review' || stage === 'publishing' || !!results

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void extraction.publish()
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* A Settings page since 2026-12-10: the trail «الاعدادات › ...». */}
      <PageHeader
        title={t('extractingTitle')}
        description={t('extractingSubtitle')}
        onBack={onBack}
        backLabel={t('backToSettings')}
      />

      <ImagePickerCard
        image={extraction.image}
        preview={extraction.preview}
        reading={stage === 'extracting'}
        disabled={stage === 'publishing'}
        onChoose={extraction.chooseImage}
        onRead={() => void extraction.extract()}
      />

      {showReview ? (
        <form onSubmit={submit} noValidate className="space-y-6">
          <ExtractionFieldsCard
            title="extractingExtractedSection"
            fields={EXTRACTED_FIELDS}
            form={form}
            errors={errors}
            targets={targets}
            onChange={extraction.updateField}
            onBlur={extraction.checkField}
          />
          <ExtractionFieldsCard
            title="extractingEmploymentSection"
            fields={EMPLOYMENT_FIELDS}
            form={form}
            errors={errors}
            targets={targets}
            onChange={extraction.updateField}
            onBlur={extraction.checkField}
          >
            {/* Keyed by the photo so a new driver starts with no equipment. */}
            <EquipmentTypeLookup key={extraction.preview} />
          </ExtractionFieldsCard>
          <PublishTargetsCard
            targets={targets}
            onChange={extraction.setTarget}
          />
          <ExistingRecordCard lookup={lookup} targets={targets} />
          <Button
            type="submit"
            variant="primary"
            icon={<Send size={17} aria-hidden="true" />}
            loading={stage === 'publishing'}
          >
            {t(
              mode === 'update' ? 'extractingUpdateSubmit' : 'extractingSubmit',
            )}
          </Button>
        </form>
      ) : null}

      {notice ? (
        <Notice tone={notice.tone}>
          {t(notice.message)}
          {notice.providerStatus ? (
            <span className="mt-1 block text-xs opacity-80">
              {t('extractingProviderStatus')}: {notice.providerStatus}
            </span>
          ) : null}
        </Notice>
      ) : null}

      {results ? (
        <section className="grid gap-4 sm:grid-cols-2">
          {(Object.keys(results) as PublishTarget[]).map((target) => (
            <PublishResultCard
              key={target}
              target={target}
              result={results[target]}
            />
          ))}
        </section>
      ) : null}
    </div>
  )
}

/**
 * Residence permit OCR and driver/ERPNext publishing, for users holding the
 * `extracting.view` permission (migration 0128; wave 23). While the
 * permissions load the page waits; after a failed load it fails closed to the
 * legacy admin role, as the shell does. The API routes check the same
 * permission server-side. A Settings page since 2026-12-10 (owner «ابغاها
 * تكون في الاعدادات»): App renders it at /settings/extracting behind the
 * `settings/extracting` page gate and passes the back rule.
 */
export function Extracting({ onBack }: { onBack?: () => void } = {}) {
  const { t } = useI18n()
  const { session, profile, loading } = useAuth()
  const permissions = usePermissions()

  if (loading) return <FullPageSpinner />
  if (!profile) return <AuthScreen />
  if (permissions.status === 'loading') return <FullPageSpinner />
  const allowed =
    permissions.status === 'ready'
      ? permissions.can('extracting.view')
      : profile.role === 'admin'
  if (!allowed)
    return (
      <div className="mx-auto max-w-3xl">
        <Card className="p-8 text-center">
          <h1 className="text-xl font-semibold">
            {t('extractingNotAuthorized')}
          </h1>
          <p className="mt-2 text-muted">{t('extractingAdminOnly')}</p>
        </Card>
      </div>
    )
  return <ExtractingWorkspace token={session?.access_token} onBack={onBack} />
}
