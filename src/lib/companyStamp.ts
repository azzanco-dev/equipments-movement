import { supabase } from '@/lib/supabase'

/**
 * The company stamp of «مصادقة حساب» (owner 2026-12-28, migration 0303) and
 * the ONE signature beside it, the finance manager's (migration 0304): two
 * PNGs in a PRIVATE bucket, never files of the site (the repository is public
 * and `public/` opens with no sign-in). Only a `receivables.view` holder can
 * read them, and only the confirmation letter prints them («خليه فقط على
 * المصادقة»), each when its own tick is on. Whoever may print the letter may
 * print it with the signature (his decision: «اي احد عنده صلاحية طباعة
 * المصادقة يطلع له التوقيع»).
 */
export const COMPANY_PRIVATE_BUCKET = 'company-private'
export const COMPANY_STAMP_PATH = 'stamp.png'
export const COMPANY_SIGNATURE_PATH = 'signature.png'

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

/** The signature. Throws when it cannot be read. */
export function fetchCompanySignature(): Promise<string> {
  return privateImage(COMPANY_SIGNATURE_PATH, 'company_signature_unavailable')
}
