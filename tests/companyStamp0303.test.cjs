// The company stamp of «مصادقة حساب» (owner 2026-12-28: «عندي ختم png نبغى
// نضيفه», «باختيار», «خليه فقط على المصادقة»): a private bucket read only at
// print time (migration 0303), never a public file of the site or the repo.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
const flat = (text) => text.replace(/\s+/g, ' ')

const MIGRATION = 'supabase/migrations/20261228100000_0303_company_stamp_bucket.sql'

function withoutComments(sql) {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
}

test('0303 adds a private bucket and one read policy, nothing else', () => {
  const sql = flat(withoutComments(read(MIGRATION)))
  assert.match(
    sql,
    /INSERT INTO storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\) VALUES \( 'company-private', 'company-private', false, 2097152, ARRAY\['image\/png'\] \)/,
  )
  assert.match(sql, /ON CONFLICT \(id\) DO UPDATE SET public = false,/)
  assert.match(
    sql,
    /CREATE POLICY select_company_stamp_object ON storage\.objects FOR SELECT TO authenticated USING \( bucket_id = 'company-private' AND name = 'stamp\.png' AND \(SELECT public\.has_permission\('receivables\.view'\)\) \);/,
  )
  // One policy, for reading only: no screen uploads, replaces or removes it.
  assert.equal((sql.match(/CREATE POLICY/g) || []).length, 1)
  assert.doesNotMatch(sql, /FOR (INSERT|UPDATE|DELETE|ALL)\b/)
  assert.doesNotMatch(sql, /\banon\b|TO public\b|USING \(true\)/i)
  // No table, function, key or data.
  assert.doesNotMatch(sql, /CREATE (OR REPLACE )?(FUNCTION|TABLE|VIEW)|INSERT INTO public\./)
})

test('the stamp is read from the private bucket, as a data URL', () => {
  const lib = read('src/lib/companyStamp.ts')
  assert.match(lib, /COMPANY_PRIVATE_BUCKET = 'company-private'/)
  assert.match(lib, /COMPANY_STAMP_PATH = 'stamp\.png'/)
  assert.match(lib, /supabase\.storage\.from\(COMPANY_PRIVATE_BUCKET\)\.download\(path\)/)
  assert.match(lib, /privateImage\(COMPANY_STAMP_PATH, 'company_stamp_unavailable'\)/)
  assert.match(lib, /readAsDataURL/)
  assert.doesNotMatch(lib, /getPublicUrl/)
})

test('the dialog offers it by choice and reads it before the number', () => {
  const dialog = read('src/components/receivables/AccountConfirmationDialog.tsx')
  assert.match(dialog, /const \[withStamp, setWithStamp\] = useState\(false\)/)
  // Off again every time the dialog opens.
  const reset = dialog.slice(dialog.indexOf('if (!open) return'), dialog.indexOf('}, [open])'))
  assert.match(reset, /setWithStamp\(false\)/)
  assert.match(flat(dialog), /<Checkbox checked=\{withStamp\}/)
  assert.match(dialog, /label=\{t\('rcvConfirmWithStamp'\)\}/)
  // Nothing is read unless it is ticked, and the read comes before the issue.
  const print = dialog.slice(dialog.indexOf('const print = async'), dialog.indexOf('const scope ='))
  const readAt = print.indexOf('fetchCompanyStamp()')
  assert.ok(readAt > 0 && readAt < print.indexOf('await issueAccountConfirmation('))
  assert.match(
    flat(print),
    /if \(withStamp\) \{ try \{ ;\[stamp, signature\] = await Promise\.all\(\[fetchCompanyStamp\(\), fetchCompanySignature\(\)\]\)/,
  )
  assert.match(print, /setMessage\('rcvConfirmStampLoadError'\)/)
  assert.match(dialog, /stamp=\{sheet\.stamp\}/)
})

test('the sheet prints it over our stamp box only, without taking room', () => {
  const sheet = read('src/components/receivables/AccountConfirmationSheet.tsx')
  assert.match(sheet, /key === 'rcvConfirmStamp' && stamp && \(/)
  const boxes = sheet.slice(sheet.indexOf('function SignatureBoxes('), sheet.indexOf('/** One sentence'))
  assert.match(boxes, /pointer-events-none absolute left-1\/2 top-1\/2/)
  // Tilted a little, as a hand stamp sits (owner «خليه مائل شوي»).
  assert.match(boxes, /-rotate-\[8deg\]/)
  // Ours gets the stamp, theirs never.
  const body = sheet.slice(sheet.indexOf('{/* 2. Our part. */}'))
  assert.equal(body.split('<SignatureBoxes').length - 1, 2)
  const ours = body.search(/<SignatureBoxes\s+boxed=\{false\}\s+stamp=\{stamp\}/)
  const theirs = body.indexOf('<SignatureBoxes />')
  assert.ok(ours > 0 && theirs > ours, 'ours with the stamp, then theirs without')
  assert.ok(theirs > body.indexOf('{/* 4. Their part. */}'))
  // The print waits for the stamp to be drawn.
  assert.match(sheet, /if \(stamp && !stampSettled\) return/)
})

test('only the confirmation letter knows the stamp, and no stamp file is public', () => {
  const users = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(ts|tsx)$/.test(entry.name) && /companyStamp|company-private/.test(read(rel)))
        users.push(rel)
    }
  }
  walk('src')
  walk('app')
  assert.deepEqual(users.sort(), [
    'src/components/receivables/AccountConfirmationDialog.tsx',
    'src/lib/companyStamp.ts',
  ])
  const publicFiles = fs.readdirSync(path.join(ROOT, 'public'))
  assert.equal(publicFiles.filter((name) => /stamp|ختم/i.test(name)).length, 0)
})

test('the two keys exist in both languages, with no hamza', () => {
  const tr = read('src/i18n/translations.ts')
  for (const key of ['rcvConfirmWithStamp', 'rcvConfirmStampLoadError']) {
    const lines = tr.match(new RegExp(`^\\s+${key}: .*$`, 'gm')) || []
    assert.equal(lines.length, 2, key)
    for (const line of lines) assert.doesNotMatch(line, /[أإآ]/, line)
  }
})
