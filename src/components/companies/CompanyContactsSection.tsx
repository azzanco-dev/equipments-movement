import { useCallback, useEffect, useRef, useState } from 'react'
import { Pencil, Plus, Trash2, UserRound } from 'lucide-react'
import { CompanyContactFormDialog } from '@/components/companies/CompanyContactFormDialog'
import {
  Button,
  ErrorState,
  IconButton,
  Notice,
  Skeleton,
  useConfirm,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  COMPANY_CONTACT_DEPARTMENT_TITLE_KEYS,
  companyContactErrorOutcome,
  companyContactSummary,
  groupCompanyContacts,
  type CompanyContact,
  type CompanyContactDepartment,
} from '@/lib/companyContacts'
import {
  deleteCompanyContact,
  fetchCompanyContacts,
} from '@/lib/companyContactsData'
import { localizedName } from '@/lib/localizedName'

/**
 * «الاشخاص المسؤولون» of a client company (migration 0204, owner
 * 2026-11-19): the list of its responsible persons — the name, the contact
 * number and the email, with the projects a person is assigned to («كل
 * المشاريع» when none) — and, for `canEdit`, add / edit / delete. Every
 * change is saved at once through its own function, apart from the company
 * form's Save button; a quotation that copied a person keeps its copy. A
 * failed load is an error with a retry, never «no persons».
 *
 * «مسؤولو الاقسام» (0285, owner 2026-12-23, «ليش مايكون: مسؤول الحسابات / +
 * اضافة شخص مسؤول / مسؤول المشتريات وهكذا»): the persons are shown in four
 * groups — «مسؤول المشاريع», «مسؤول المشتريات», «مسؤول الحسابات», then
 * «اخرون» (no department) only when it holds a person. Each department has
 * its own «اضافة شخص مسؤول», which opens the dialog already set to it; an
 * empty department shows its heading and its button only (read-only:
 * «لا يوجد»). Several persons per department are allowed.
 */
export function CompanyContactsSection({
  companyId,
  canEdit,
}: {
  companyId: string
  canEdit: boolean
}) {
  const { t } = useI18n()
  const { confirm, confirmDialog } = useConfirm()
  const [contacts, setContacts] = useState<CompanyContact[]>([])
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading')
  // The dialog: a person to edit, a new person of a department, or closed.
  const [editing, setEditing] = useState<
    CompanyContact | { department: CompanyContactDepartment } | null
  >(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const request = useRef(0)

  const load = useCallback(
    async (quiet = false) => {
      const current = ++request.current
      if (!quiet) setState('loading')
      try {
        const rows = await fetchCompanyContacts(companyId)
        if (current !== request.current) return
        setContacts(rows)
        setState('ready')
      } catch {
        if (current !== request.current) return
        setState('error')
      }
    },
    [companyId],
  )

  useEffect(() => {
    void load()
  }, [load])

  const remove = async (contact: CompanyContact) => {
    if (
      !(await confirm({
        title: t('companyContactDeleteTitle').replace('{name}', contact.name),
        description: t('companyContactDeleteDesc'),
        confirmLabel: t('companyContactDelete'),
        tone: 'danger',
      }))
    )
      return
    setMessage(null)
    setDeleting(contact.id)
    const result = await deleteCompanyContact(contact.id)
    setDeleting(null)
    if (result.error) {
      const outcome = companyContactErrorOutcome(result.error)
      setMessage(
        'message' in outcome ? outcome.message : 'companyContactSaveFailed',
      )
    }
    void load(true)
  }

  return (
    <section className="space-y-3 border-t pt-4">
      <div>
        <p className="text-sm font-medium">{t('companyContactsTitle')}</p>
        {canEdit && (
          <p className="text-xs text-muted">{t('companyContactsHint')}</p>
        )}
      </div>
      {message && (
        <Notice tone="danger" size="compact" onDismiss={() => setMessage(null)}>
          {t(message)}
        </Notice>
      )}
      {state === 'loading' ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      ) : state === 'error' ? (
        <ErrorState
          description={t('companyContactsLoadError')}
          onRetry={() => void load()}
          className="p-4"
        />
      ) : (
        <div className="space-y-4">
          {groupCompanyContacts(contacts).map((group) => {
            const headingId = `company-contacts-${companyId}-${group.key}`
            const department = group.key === 'other' ? null : group.key
            return (
              <div
                key={group.key}
                role="group"
                aria-labelledby={headingId}
                className="space-y-2"
              >
                <p id={headingId} className="text-sm font-semibold">
                  {department
                    ? t(COMPANY_CONTACT_DEPARTMENT_TITLE_KEYS[department])
                    : t('companyContactDeptOtherTitle')}
                </p>
                {group.contacts.length > 0 ? (
                  <ul className="space-y-2">
                    {group.contacts.map((contact) => (
                      <ContactRow
                        key={contact.id}
                        contact={contact}
                        canEdit={canEdit}
                        deleting={deleting === contact.id}
                        onEdit={() => {
                          setMessage(null)
                          setEditing(contact)
                        }}
                        onDelete={() => void remove(contact)}
                      />
                    ))}
                  </ul>
                ) : (
                  !canEdit && (
                    <p className="text-xs text-muted">
                      {t('companyContactDeptEmpty')}
                    </p>
                  )
                )}
                {canEdit && department && (
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<Plus size={14} aria-hidden="true" />}
                    onClick={() => {
                      setMessage(null)
                      setEditing({ department })
                    }}
                  >
                    {t('companyContactAdd')}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      )}
      {canEdit && (
        <CompanyContactFormDialog
          open={editing !== null}
          onOpenChange={(next) => {
            if (!next) setEditing(null)
          }}
          companyId={companyId}
          contact={editing && 'id' in editing ? editing : null}
          department={
            editing && !('id' in editing) ? editing.department : undefined
          }
          onSaved={() => {
            setEditing(null)
            void load(true)
          }}
        />
      )}
      {confirmDialog}
    </section>
  )
}

/** One person: the name, the number and email, the projects, the actions. */
function ContactRow({
  contact,
  canEdit,
  deleting,
  onEdit,
  onDelete,
}: {
  contact: CompanyContact
  canEdit: boolean
  deleting: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const { t, lang } = useI18n()
  const summary = companyContactSummary(contact)
  const projects = contact.projects
    .map((project) => localizedName(lang, project.name_ar, project.name_en))
    .filter(Boolean)
  return (
    <li className="flex items-start gap-3 rounded-xl border bg-bg p-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-muted"
      >
        <UserRound size={16} />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="break-words text-sm font-semibold">{contact.name}</p>
        {summary.length > 0 && (
          <p className="flex flex-wrap gap-x-3 text-xs text-muted">
            {summary.map((part) => (
              <bdi key={part} dir="ltr">
                {part}
              </bdi>
            ))}
          </p>
        )}
        <p className="break-words text-xs text-muted">
          {t('companyContactProjects')}:{' '}
          {projects.length
            ? projects.join('، ')
            : t('companyContactAllProjects')}
        </p>
      </div>
      {canEdit && (
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            label={`${t('companyContactEdit')} ${contact.name}`}
            title={t('companyContactEdit')}
            icon={<Pencil size={15} />}
            onClick={onEdit}
          />
          <IconButton
            label={`${t('companyContactDelete')} ${contact.name}`}
            title={t('companyContactDelete')}
            icon={<Trash2 size={15} />}
            disabled={deleting}
            onClick={onDelete}
          />
        </div>
      )}
    </li>
  )
}
