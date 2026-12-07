import type { OwnershipStatus, PermissionScope } from '@/lib/types'

/**
 * The equipment owner a reader is limited to (migration 0226, owner
 * 2026-12-07): a `movements.read` scope of `takween` reads only the movements
 * of Takween-owned equipment (RLS), and the equipment screens follow it — the
 * equipment list, the unit page, the inquiry and the general search show only
 * units of that owner. Those four are a SCREEN restriction (the owner's
 * choice: the equipment table stays readable in the database).
 *
 * Decided by the scope, never by a role name. `null` = no limit. While the
 * permissions are not ready `usePermissions().permissions` is empty, so the
 * answer is `null`; the shell renders no page until they are ready.
 *
 * This file has no runtime imports so the node tests can load it directly.
 */
export function equipmentOwnerLock(
  permissions: ReadonlyMap<string, PermissionScope>,
): OwnershipStatus | null {
  return permissions.get('movements.read') === 'takween' ? 'takween' : null
}
