// 0241 (owner 2026-12-12, «بالنسبة لرفع الفواتير, شيل قيد المساحة, خليه يرفع
// زي مايبغى»): the file of a sales invoice has no size limit of ours.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const FILE = '20261212150000_0241_sales_invoice_file_no_size_limit.sql'
const SQL = read('supabase', 'migrations', FILE)
// The statements, without the comment lines.
const CODE = SQL.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n')

test('0241: forward only, LF only, after 0240', () => {
  assert.ok(FILE > '20261212140000_0240_inquiry_last_exit.sql')
  assert.ok(!SQL.includes('\r'))
  assert.doesNotMatch(CODE, /DROP (TABLE|FUNCTION|POLICY)/)
  // The applied 0236 file is not edited: it still carries its 5 MB.
  assert.match(read('supabase', 'migrations', '20261209140000_0236_sales_invoices.sql'), /p_size > 5242880/)
})

test('0241: the three caps go, the other rules stay', () => {
  // The column: not empty, no ceiling.
  assert.match(CODE, /DROP CONSTRAINT sales_invoices_file_size_check;/)
  assert.match(CODE, /ADD CONSTRAINT sales_invoices_file_size_check\s+CHECK \(file_size IS NULL OR file_size >= 1\);/)
  // The function: same signature, definer, fixed search_path, sales.manage.
  assert.match(CODE, /CREATE OR REPLACE FUNCTION public\.set_sales_invoice_file\(\s+p_invoice_id uuid,\s+p_path text,\s+p_name text DEFAULT NULL,\s+p_size integer DEFAULT NULL,\s+p_type text DEFAULT NULL\s+\)/)
  assert.match(CODE, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(CODE, /PERFORM public\.assert_sales_manage\(\);/)
  assert.match(CODE, /OR p_size IS NULL OR p_size < 1\s+OR p_type IS NULL OR p_type NOT IN \('application\/pdf', 'image\/jpeg', 'image\/png', 'image\/webp'\)/)
  assert.match(CODE, /v_parts\[1\] <> p_invoice_id::text/)
  assert.match(CODE, /char_length\(v_name\) > 200/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.set_sales_invoice_file\(uuid, text, text, integer, text\) FROM PUBLIC, anon;/)
  // The bucket: its own limit cleared, nothing else touched.
  assert.match(CODE, /UPDATE storage\.buckets\s+SET file_size_limit = NULL\s+WHERE id = 'sales-invoices';/)
  assert.doesNotMatch(CODE, /allowed_mime_types\s*=/)
  assert.doesNotMatch(CODE, /public\s*=\s*true/)
  // No ceiling is written anywhere but inside the closing guard's search.
  const beforeGuard = CODE.slice(0, CODE.indexOf('DO $$'))
  assert.doesNotMatch(beforeGuard, /5242880/)
  assert.match(CODE, /RAISE EXCEPTION '0241: a 5 MB ceiling is still in place';/)
})

test('the screen checks the type and an empty file, never the size', () => {
  const lib = read('src', 'lib', 'salesInvoices.ts')
  assert.doesNotMatch(lib, /SALES_INVOICE_FILE_MAX_BYTES/)
  const rule = lib.slice(lib.indexOf('export function salesInvoiceFileError('))
  const body = rule.slice(0, rule.indexOf('\n}\n'))
  assert.match(body, /salesInvoiceErrFileType/)
  assert.match(body, /salesInvoiceErrFileEmpty/)
  assert.doesNotMatch(body, /salesInvoiceErrFileSize/)
  // A Storage refusal for size is named, not shown as a plain failure.
  const data = read('src', 'lib', 'salesInvoicesData.ts')
  assert.match(data, /isStorageSizeRefusal\(uploaded\.error\)\s+\? 'salesInvoiceErrFileSize'\s+: 'salesInvoiceErrUploadFailed'/)
})

test('the texts promise no size', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  for (const key of ['salesInvoiceFileHint', 'salesInvoiceErrFile', 'salesInvoiceErrFileSize']) {
    const lines = tr.split('\n').filter((l) => l.trimStart().startsWith(key + ':'))
    assert.equal(lines.length, 2, key)
    for (const line of lines) {
      assert.doesNotMatch(line, /5 ميقا|5 MB/, key)
      assert.doesNotMatch(line, /[أإآ]/, key)
    }
  }
})
