import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Plus, UserRound } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { CompanyContactFormDialog } from '@/components/companies/CompanyContactFormDialog'
import { Button, DescriptionList, Skeleton } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { CompanyContact } from '@/lib/companyContacts'
import { fetchCompanyContacts } from '@/lib/companyContactsData'
import { accountsPersonsFor, telHref } from '@/lib/receivables'

/**
 * «مسؤول الحسابات» in «بيانات الحساب» of a client + project page (owner
 * 2026-12-23, «ايوه»): the client's persons of the accounts department
 * (0285) — the name, the number as a `tel:` link, the email as a `mailto:`
 * link — read through the company's persons reader. Shown only to whom
 * `company_contacts` RLS lets read (0204: `sales.view` or the companies
 * keys); a user without them («مسؤول التحصيل» holds the receivables keys
 * only) gets no part and no read. No person: nothing for a reader, and for
 * whom may manage the persons (`sales.manage` or `companies_projects.edit`,
 * the gate of `save_company_contact`) «اضافة مسؤول حسابات», which opens
 * the persons dialog set to the accounts department. A failed read is a
 * small error line with a retry, never an empty part.
 */
export function ReceivableAccountsPerson({
  companyId,
  projectId,
}: {
  companyId: string
  projectId: string | null
}) {
  const { can } = usePermissions()
  // Fail closed: `can` answers false until the permissions are ready.
  const canRead =
    can('sales.view') ||
    can('companies_projects.read') ||
    can('companies_projects.edit')
  const canManage = can('sales.manage') || can('companies_projects.edit')
  const [persons, setPersons] = useState<CompanyContact[]>([])
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading')
  const [adding, setAdding] = useState(false)
  const request = useRef(0)

  const load = useCallback(
    async (quiet = false) => {
      const current = ++request.current
      if (!quiet) setState('loading')
      try {
        const rows = await fetchCompanyContacts(companyId)
        if (current !== request.current) return
        setPersons(accountsPersonsFor(rows, projectId))
        setState('ready')
      } catch {
        if (current !== request.current) return
        setState('error')
      }
    },
    [companyId, projectId],
  )

  useEffect(() => {
    if (canRead) void load()
  }, [canRead, load])

  if (!canRead) return null
  if (state === 'ready' && persons.length === 0 && !canManage) return null

  return (
    <>
      <ReceivableAccountsPersonRow
        state={state}
        persons={persons}
        onAdd={() => setAdding(true)}
        onRetry={() => void load()}
      />
      {canManage && (
        <CompanyContactFormDialog
          open={adding}
          onOpenChange={setAdding}
          companyId={companyId}
          department="accounts"
          onSaved={() => {
            setAdding(false)
            void load(true)
          }}
        />
      )}
    </>
  )
}

/**
 * The row itself, one more row of the facts list: a skeleton while it
 * reads, the error line with its retry, the persons, or (none, for a
 * manager) «اضافة مسؤول حسابات».
 */
export function ReceivableAccountsPersonRow({
  state,
  persons,
  onAdd,
  onRetry,
}: {
  state: 'loading' | 'error' | 'ready'
  persons: readonly CompanyContact[]
  onAdd: () => void
  onRetry: () => void
}) {
  const { t } = useI18n()
  const value =
    state === 'loading' ? (
      <Skeleton className="mt-1 h-5 w-40" />
    ) : state === 'error' ? (
      <span className="flex flex-wrap items-center gap-x-2 text-xs font-normal text-danger">
        <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
        {t('rcvAccountsPersonLoadError')}
        <button
          type="button"
          className="rounded text-xs font-medium underline underline-offset-2"
          onClick={onRetry}
        >
          {t('retry')}
        </button>
      </span>
    ) : persons.length === 0 ? (
      <Button
        variant="ghost"
        size="sm"
        className="-ms-2.5"
        icon={<Plus size={14} aria-hidden="true" />}
        onClick={onAdd}
      >
        {t('rcvAddAccountsPerson')}
      </Button>
    ) : (
      <ul className="space-y-1.5">
        {persons.map((person) => {
          const tel = person.contact_number
            ? telHref(person.contact_number)
            : null
          const email = person.email?.trim() || null
          return (
            <li key={person.id}>
              <span className="block">{person.name}</span>
              {(person.contact_number || email) && (
                <span className="flex flex-wrap gap-x-3 text-[13px] font-normal text-muted">
                  {person.contact_number &&
                    (tel ? (
                      <a
                        href={tel}
                        dir="ltr"
                        className="hover:text-fg hover:underline"
                      >
                        {person.contact_number}
                      </a>
                    ) : (
                      <bdi dir="ltr">{person.contact_number}</bdi>
                    ))}
                  {email && (
                    <a
                      href={`mailto:${email}`}
                      dir="ltr"
                      className="break-all hover:text-fg hover:underline"
                    >
                      {email}
                    </a>
                  )}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    )

  return (
    // One more row of the facts list above it: no gap of the card.
    <DescriptionList
      className="!mt-0"
      items={[
        {
          key: 'accounts-person',
          icon: <UserRound size={16} />,
          label: t('companyContactDeptAccountsTitle'),
          value,
        },
      ]}
    />
  )
}
