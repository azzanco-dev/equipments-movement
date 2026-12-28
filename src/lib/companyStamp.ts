import { supabase } from '@/lib/supabase'

/**
 * The company stamp of «مصادقة حساب» (owner 2026-12-28, migration 0303): one
 * PNG in a PRIVATE bucket, never a file of the site (the repository is public
 * and `public/` opens with no sign-in). Only a `receivables.view` holder can
 * read it, and only the confirmation letter prints it («خليه فقط على
 * المصادقة»), when «مع ختم الشركة» is ticked.
 */
export const COMPANY_PRIVATE_BUCKET = 'company-private'
export const COMPANY_STAMP_PATH = 'stamp.png'

/**
 * The stamp as a data URL: it is fully in memory before the sheet mounts, so
 * the print never waits on the network. Throws when it cannot be read.
 */
export async function fetchCompanyStamp(): Promise<string> {
  const { data, error } = await supabase.storage
    .from(COMPANY_PRIVATE_BUCKET)
    .download(COMPANY_STAMP_PATH)
  if (error || !data) throw new Error('company_stamp_unavailable')
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('company_stamp_unavailable'))
    reader.onerror = () => reject(new Error('company_stamp_unavailable'))
    reader.readAsDataURL(data)
  })
}
