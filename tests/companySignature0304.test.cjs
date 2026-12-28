// The signature of «مصادقة حساب» (owner 2026-12-28): ONE signature, the
// finance manager's, for everyone who may print the letter («خليه توقيع واحد
// بس», «اي احد عنده صلاحية طباعة المصادقة يطلع له التوقيع»). It lives beside
// the stamp in the private bucket (migration 0304), never in the repository.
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

test('0304 sorts right after 0303 and is one read policy for the one object', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.match(files[files.indexOf(FILE) - 1], /_0303_company_stamp_bucket\.sql$/)
  const raw = fs.readFileSync(path.join(DIR, FILE), 'utf8')
  assert.ok(!raw.includes('\r'))
  const sql = flat(withoutComments(raw))
  assert.match(
    sql,
    /CREATE POLICY select_company_signature_object ON storage\.objects FOR SELECT TO authenticated USING \( bucket_id = 'company-private' AND name = 'signature\.png' AND \(SELECT public\.has_permission\('receivables\.view'\)\) \);/,
  )
  // Nothing but that policy: no upload, replace or delete, no table, function or data.
  assert.equal((sql.match(/CREATE POLICY/g) || []).length, 1)
  assert.doesNotMatch(sql, /FOR (INSERT|UPDATE|DELETE|ALL)\b/)
  assert.doesNotMatch(sql, /\banon\b|TO public\b|USING \(true\)/i)
  assert.doesNotMatch(sql, /CREATE (OR REPLACE )?(FUNCTION|TABLE|VIEW)|INSERT INTO/)
})

test('the signature is read from the private bucket like the stamp', () => {
  const lib = read('src/lib/companyStamp.ts')
  assert.match(lib, /COMPANY_SIGNATURE_PATH = 'signature\.png'/)
  assert.match(lib, /privateImage\(COMPANY_SIGNATURE_PATH, 'company_signature_unavailable'\)/)
  assert.doesNotMatch(lib, /getPublicUrl|createSignedUrl/)
})

test('one tick, «تضمين الختم والتوقيع», brings the stamp and the signature together', () => {
  const dialog = read('src/components/receivables/AccountConfirmationDialog.tsx')
  // His wording, 2026-12-28: one checkbox for both.
  assert.equal((dialog.match(/<Checkbox/g) || []).length, 1)
  assert.doesNotMatch(dialog, /withSignature|rcvConfirmWithSignature|rcvConfirmSignatureLoadError/)
  // Not bound to an account: no user id is read for it.
  assert.doesNotMatch(dialog, /useAuth|canSign|hasOwnSignature/)
  // Both are read before the number is taken, both or neither.
  const print = dialog.slice(dialog.indexOf('const print = async'), dialog.indexOf('const scope ='))
  const at = print.indexOf('fetchCompanySignature()')
  assert.ok(at > 0 && at < print.indexOf('await issueAccountConfirmation('))
  assert.match(print, /setMessage\('rcvConfirmStampLoadError'\)/)
  assert.match(dialog, /signature=\{sheet\.signature\}/)
})

test('the sheet draws it over our signature box only and waits for it', () => {
  const sheet = read('src/components/receivables/AccountConfirmationSheet.tsx')
  assert.match(sheet, /key === 'rcvConfirmSignature' && signature && \(/)
  assert.match(sheet, /max-h-\[100px\] max-w-\[70%\]/)
  assert.match(sheet, /if \(signature && !signatureSettled\) return/)
  const body = sheet.slice(sheet.indexOf('{/* 2. Our part. */}'))
  assert.equal((body.match(/signature=\{signature\}/g) || []).length, 1)
  assert.ok(body.indexOf('signature={signature}') < body.indexOf('{/* 4. Their part. */}'))
})

test('no signature or stamp image is a file of the repository', () => {
  const publicFiles = fs.readdirSync(path.join(ROOT, 'public'))
  assert.equal(publicFiles.filter((name) => /stamp|signature|توقيع|ختم/i.test(name)).length, 0)
})

test('the tick and its error read as he worded them, in both languages', () => {
  const tr = read('src/i18n/translations.ts')
  assert.match(tr, /rcvConfirmWithStamp: 'تضمين الختم والتوقيع',/)
  assert.match(tr, /rcvConfirmWithStamp: 'Include the stamp and signature',/)
  assert.doesNotMatch(tr, /rcvConfirmWithSignature|rcvConfirmSignatureLoadError/)
  for (const key of ['rcvConfirmWithStamp', 'rcvConfirmStampLoadError']) {
    const lines = tr.match(new RegExp(`^\\s+${key}: .*$`, 'gm')) || []
    assert.equal(lines.length, 2, key)
    for (const line of lines) assert.doesNotMatch(line, /[أإآ]/, line)
  }
})
