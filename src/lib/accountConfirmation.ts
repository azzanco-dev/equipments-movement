import type { TranslationKey } from '@/i18n/translations'

/**
 * «مصادقة حساب» (migration 0297, Figma 630:6523 approved 2026-12-26): one
 * request of `issue_receivable_confirmation`, as the server stores it.
 */
export interface AccountConfirmationRow {
  id: string
  confirmation_number: string
  year: number
  serial: number
  company_id: string
  project_id: string | null
  whole_company: boolean
  /** «تاريخ الطلب», a Saudi day. */
  issued_on: string
  /** «تاريخ الرصيد». */
  balance_date: string
  amount: number | string
  created_at: string
}

/**
 * «تاريخ الرصيد» may be a coming day (owner 2026-12-29, migration 0306):
 * the latest day the dialog and the database accept, a year after today.
 */
export const CONFIRMATION_FUTURE_DAYS = 366

/** `today` (a `YYYY-MM-DD` Saudi day) plus the allowed coming days. */
export function confirmationLatestDate(today: string): string {
  const [year, month, day] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + CONFIRMATION_FUTURE_DAYS))
    .toISOString()
    .slice(0, 10)
}

/**
 * The message of a failed request: the refusals of 0297 by their token, and
 * «غير متاحة بعد» while 0297 is not applied (PostgREST answers PGRST202 for
 * a function it does not know, the database 42883).
 */
export function accountConfirmationErrorKey(
  error: { code?: string | null; message?: string | null } | null | undefined,
): TranslationKey {
  const code = error?.code ?? ''
  const message = error?.message ?? ''
  if (/confirmation_balance_not_due/.test(message)) return 'rcvConfirmNotDue'
  if (/invalid_balance_date/.test(message)) return 'rcvConfirmDateInvalid'
  if (/receivables_view_required/.test(message) || code === '42501')
    return 'rcvConfirmDenied'
  if (
    code === 'PGRST202' ||
    code === '42883' ||
    code === '42P01' ||
    /issue_receivable_confirmation/.test(message)
  )
    return 'rcvConfirmUnavailable'
  return 'rcvConfirmFailed'
}

/** The suggested PDF name: «مصادقة حساب - العميل - المشروع - BC-2026-001». */
export function accountConfirmationFileName(
  title: string,
  client: string,
  project: string,
  number: string,
): string {
  return [title, client, project, number]
    .map((part) => part.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' - ')
}
