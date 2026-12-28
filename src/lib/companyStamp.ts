import { supabase } from '@/lib/supabase'

/**
 * The company stamp of «مصادقة حساب» (owner 2026-12-28, migration 0303): one
 * PNG in a PRIVATE bucket, never a file of the site (the repository is public
 * and `public/` opens with no sign-in). Only a `receivables.view` holder can
 * read it, and only the confirmation letter prints it («خليه فقط على
 * المصادقة»), when «مع ختم الشركة» is ticked.
 *
 * A person's signature (migration 0304, «خليه مربوط بحسابهم») sits beside it
 * at `signatures/<the account's id>.png`. The database lets an account read
 * its OWN file only, so a letter can carry the signature of whoever issues
 * it and of nobody else.
 */
export const COMPANY_PRIVATE_BUCKET = 'company-private'
export const COMPANY_STAMP_PATH = 'stamp.png'
export const SIGNATURES_FOLDER = 'signatures'

export const signaturePath = (userId: string) => `${SIGNATURES_FOLDER}/${userId}.png`

/** An object of the private bucket as a data URL: it is fully in memory
 *  before the sheet mounts, so the print never waits on the network. */
async function privateImage(path: string, failure: string): Promise<string> {
  const { data, error } = await supabase.storage.from(COMPANY_PRIVATE_BUCKET).download(path)
  if (error || !data) throw new Error(failure)
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(failure))
    reader.onerror = () => reject(new Error(failure))
    reader.readAsDataURL(data)
  })
}

/** The stamp. Throws when it cannot be read. */
export function fetchCompanyStamp(): Promise<string> {
  return privateImage(COMPANY_STAMP_PATH, 'company_stamp_unavailable')
}

/**
 * Whether this account has a signature of its own. Never throws: an account
 * without one, a failed read, or a database before 0304 all answer false, and
 * the dialog then offers no signature.
 */
export async function hasOwnSignature(userId: string): Promise<boolean> {
  const { data, error } = await supabase.storage
    .from(COMPANY_PRIVATE_BUCKET)
    .list(SIGNATURES_FOLDER, { search: userId, limit: 5 })
  if (error || !data) return false
  return data.some((object) => object.name === `${userId}.png`)
}

/** This account's own signature. Throws when it cannot be read. */
export function fetchOwnSignature(userId: string): Promise<string> {
  return privateImage(signaturePath(userId), 'signature_unavailable')
}
