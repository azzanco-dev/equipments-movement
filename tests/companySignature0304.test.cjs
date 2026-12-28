// A person's signature on «مصادقة حساب» (owner 2026-12-28: «اضف التوقيعين …
// وخليه مربوط بحسابهم»): migration 0304 lets an account read its OWN
// signature only, and the dialog offers it only to an account that has one.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
const flat = (text) => text.replace(/\s+/g, ' ')

const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261228110000_0304_company_signatures.sql'

function withoutComments(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
}

test('0304 sorts right after 0303 and is one read policy bound to the caller', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.match(files[files.indexOf(FILE) - 1], /_0303_company_stamp_bucket\.sql$/)
  const raw = fs.readFileSync(path.join(DIR, FILE), 'utf8')
  assert.ok(!raw.includes('\r'))
  const sql = flat(withoutComments(raw))
  assert.match(
    sql,
    /CREATE POLICY select_own_signature_object ON storage\.objects FOR SELECT TO authenticated USING \( bucket_id = 'company-private' AND name = 'signatures\/' \|\| \(SELECT auth\.uid\(\)\)::text \|\| '\.png' AND \(SELECT public\.has_permission\('receivables\.view'\)\) \);/,
  )
  // Nothing but that policy: no upload, replace or delete, no table, function or data.
  assert.equal((sql.match(/CREATE POLICY/g) || []).length, 1)
  assert.doesNotMatch(sql, /FOR (INSERT|UPDATE|DELETE|ALL)\b/)
  assert.doesNotMatch(sql, /\banon\b|TO public\b|USING \(true\)/i)
  assert.doesNotMatch(sql, /CREATE (OR REPLACE )?(FUNCTION|TABLE|VIEW)|INSERT INTO/)
  // The path is built from the caller's own id: no argument, no other id.
  assert.doesNotMatch(sql, /has_permission\('equipment|profiles|profile_names/)
})

test('the readers build the path from the account and never fail the dialog', () => {
  const lib = read('src/lib/companyStamp.ts')
  assert.match(lib, /signaturePath = \(userId: string\) => `\$\{SIGNATURES_FOLDER\}\/\$\{userId\}\.png`/)
  assert.match(lib, /SIGNATURES_FOLDER = 'signatures'/)
  const has = lib.slice(lib.indexOf('export async function hasOwnSignature('), lib.indexOf('/** This account'))
  assert.match(flat(has), /\.list\(SIGNATURES_FOLDER, \{ search: userId, limit: 5 \}\)/)
  assert.match(has, /if \(error \|\| !data\) return false/)
  assert.match(has, /object\.name === `\$\{userId\}\.png`/)
  assert.match(lib, /privateImage\(signaturePath\(userId\), 'signature_unavailable'\)/)
  assert.doesNotMatch(lib, /getPublicUrl|createSignedUrl/)
})

test('the dialog offers «مع توقيعي» only to an account with a signature, and reads its own', () => {
  const dialog = read('src/components/receivables/AccountConfirmationDialog.tsx')
  assert.match(dialog, /const \{ user \} = useAuth\(\)/)
  assert.match(dialog, /void hasOwnSignature\(userId\)\.then\(/)
  assert.match(flat(dialog), /\{canSign && \( <Checkbox checked=\{withSignature\}/)
  assert.match(dialog, /label=\{t\('rcvConfirmWithSignature'\)\}/)
  // Off again every time the dialog opens.
  const reset = dialog.slice(dialog.indexOf('if (!open) return'), dialog.indexOf('}, [open])'))
  assert.match(reset, /setWithSignature\(false\)/)
  // Read before the number is taken; only this account's own id is ever passed.
  const print = dialog.slice(dialog.indexOf('const print = async'), dialog.indexOf('const scope ='))
  const at = print.indexOf('await fetchOwnSignature(userId)')
  assert.ok(at > 0 && at < print.indexOf('await issueAccountConfirmation('))
  assert.match(flat(print), /if \(withSignature && canSign && userId\) \{ try \{ signature = await fetchOwnSignature\(userId\)/)
  assert.match(print, /setMessage\('rcvConfirmSignatureLoadError'\)/)
  assert.equal((dialog.match(/fetchOwnSignature\(/g) || []).length, 1)
  assert.match(dialog, /signature=\{sheet\.signature\}/)
})

test('the sheet draws it inside our signature box only and waits for it', () => {
  const sheet = read('src/components/receivables/AccountConfirmationSheet.tsx')
  assert.match(sheet, /key === 'rcvConfirmSignature' && signature && \(/)
  assert.match(sheet, /max-h-\[52px\] max-w-\[70%\]/)
  assert.match(sheet, /if \(signature && !signatureSettled\) return/)
  const body = sheet.slice(sheet.indexOf('{/* 2. Our part. */}'))
  assert.equal((body.match(/signature=\{signature\}/g) || []).length, 1)
  assert.ok(body.indexOf('signature={signature}') < body.indexOf('{/* 4. Their part. */}'))
})

test('the two keys exist in both languages, with no hamza', () => {
  const tr = read('src/i18n/translations.ts')
  for (const key of ['rcvConfirmWithSignature', 'rcvConfirmSignatureLoadError']) {
    const lines = tr.match(new RegExp(`^\\s+${key}: .*$`, 'gm')) || []
    assert.equal(lines.length, 2, key)
    for (const line of lines) assert.doesNotMatch(line, /[أإآ]/, line)
  }
})
