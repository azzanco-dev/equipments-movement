const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0255 (owner 2026-12-17, «50 ميقا»): a contract file of the
// installments goes up to 50 MB in the bucket, the column check and
// add_installment_contract_file; the receipts keep their 5 MB.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const SQL = read(
  'supabase',
  'migrations',
  '20261217110000_0255_installment_contract_files_50mb.sql',
)
const FLAT = SQL.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ')
const MB50 = 50 * 1024 * 1024

test('0255: the three places are 50 MB', () => {
  assert.equal(MB50, 52428800)
  assert.match(
    FLAT,
    /UPDATE storage\.buckets SET file_size_limit = 52428800 WHERE id = 'installment-contract-files';/,
  )
  assert.match(
    FLAT,
    /ADD CONSTRAINT installment_contract_files_size_check CHECK \(size_bytes BETWEEN 1 AND 52428800\)/,
  )
  const body = FLAT.slice(
    FLAT.indexOf('CREATE OR REPLACE FUNCTION public.add_installment_contract_file('),
    FLAT.indexOf('$$;'),
  )
  assert.match(body, /p_size_bytes NOT BETWEEN 1 AND 52428800/)
  assert.doesNotMatch(body, /\b5242880\b/)
})

test('0255: the function keeps its 0209 rules and grants', () => {
  assert.match(FLAT, /PERFORM public\.assert_installments_manage\(\);/)
  assert.match(FLAT, /IF c\.status = 'cancelled' THEN RAISE EXCEPTION 'contract_not_active'/)
  assert.match(FLAT, /SET search_path = public, pg_temp/)
  assert.match(
    FLAT,
    /REVOKE ALL ON FUNCTION public\.add_installment_contract_file\(uuid, text, text, text, integer, text, text\) FROM PUBLIC, anon, authenticated;/,
  )
  assert.match(
    FLAT,
    /GRANT EXECUTE ON FUNCTION public\.add_installment_contract_file\(uuid, text, text, text, integer, text, text\) TO authenticated;/,
  )
  assert.doesNotMatch(FLAT, /installment-receipts/)
})

test('0255: the screen says and checks 50 MB', () => {
  assert.match(
    read('src', 'lib', 'installmentFiles.ts'),
    /INSTALLMENT_FILE_MAX_BYTES = 50 \* 1024 \* 1024/,
  )
  const tr = read('src', 'i18n', 'translations.ts')
  assert.match(tr, /instFileTooLarge: 'الملف اكبر من 50 ميقا\.'/)
  assert.match(tr, /instFileLimits: 'ملف PDF او صورة لين 50 ميقا'/)
  assert.match(tr, /instFileTooLarge: 'The file is larger than 50 MB\.'/)
})
