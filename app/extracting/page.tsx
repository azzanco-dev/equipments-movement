import { redirect } from 'next/navigation'

/**
 * The identity-extraction page is a Settings page since 2026-12-10 (owner
 * «ابغاها تكون في الاعدادات»): the old address keeps working by sending the
 * visitor to /settings/extracting, where the app shell and the
 * `extracting.view` gate render it.
 */
export default function ExtractingRedirect() {
  redirect('/settings/extracting')
}
