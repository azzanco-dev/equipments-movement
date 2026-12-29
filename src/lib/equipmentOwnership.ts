import type { OwnershipStatus } from '@/lib/types'

export function usesExternalSupplier(status: OwnershipStatus): boolean {
  return status === 'external_supplier'
}

/** The takween branch: only Takween's own units are owned. */
export function isOwnedEquipment(status: OwnershipStatus): boolean {
  return status === 'takween'
}

export function inferOwnershipFromCode(code: string): OwnershipStatus | null {
  const normalized = code.trim().toUpperCase()
  if (!normalized) return 'external_supplier'
  if (normalized.startsWith('TK')) return 'takween'
  return 'external_supplier'
}
