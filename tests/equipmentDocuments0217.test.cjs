// 0217: the storage folder of an equipment document is the unit's CODE
// (owner 2026-11-29, «المجلد حقها يكون باسم رقم المعدة»; on a code change the
// old files keep their folder, «اعتمد الاقتراح الاول»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const SQL = read(
  'supabase/migrations/20261129100000_0217_equipment_documents_code_folder.sql',
)
const fnBody = (name) => {
  const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return SQL.slice(start, SQL.indexOf('$$;', start))
}

test('the row trigger checks <code>/ on insert only', () => {
  const body = fnBody('enforce_equipment_document_row')
  assert.match(body, /SELECT e\.ownership_status, e\.code INTO v_owner, v_code/)
  assert.match(body, /IF TG_OP = 'INSERT' THEN\s+v_folder := v_code \|\| '\/';/)
  assert.doesNotMatch(body, /NEW\.equipment_id::text \|\| '\/'/)
  // the identity lock of 0216 stays
  assert.match(body, /equipment_document_identity_locked/)
  assert.match(body, /NEW\.created_at := clock_timestamp\(\);/)
  assert.match(body, /equipment_document_supplier_unit/)
})

test('the storage upload rule takes the code as the folder', () => {
  const body = fnBody('can_upload_equipment_document_object')
  assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(body, /WHERE e\.code = v_parts\[1\] AND e\.ownership_status <> 'external_supplier'/)
  assert.doesNotMatch(body, /::uuid/)
  assert.match(body, /has_permission\('equipment\.documents\.manage'\)/)
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.can_upload_equipment_document_object\(text\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.can_upload_equipment_document_object\(text\) TO authenticated;/,
  )
  // no policy, table or view is touched
  assert.doesNotMatch(SQL, /CREATE POLICY|ALTER TABLE|CREATE (OR REPLACE )?VIEW/)
})

test('the screens build the path from the unit code read just before upload', () => {
  const lib = read('src/lib/equipmentDocuments.ts')
  assert.match(lib, /return `\$\{equipmentCode\}\/\$\{uuid\}\.\$\{EXTENSIONS\[mime\]\}`/)
  const data = read('src/lib/equipmentDocumentsData.ts')
  const upload = data.slice(data.indexOf('export async function uploadEquipmentDocument('))
  assert.match(upload, /\.from\('equipment'\)\s*\.select\('code'\)\s*\.eq\('id', input\.equipmentId\)/)
  assert.match(upload, /equipmentDocumentPath\(\s*equipmentCode,/)
  assert.ok(
    upload.indexOf(".select('code')") < upload.indexOf('.upload(path'),
    'the code is read before the upload',
  )
})
