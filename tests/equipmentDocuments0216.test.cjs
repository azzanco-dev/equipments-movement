const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Equipment documents (migration 0216, owner 2026-11-22 to 2026-11-28; every
// drawing approved in Figma, then «ابدا»): the 14 categories in the database
// only, the nine document types with their «مطلوب لـ» and expiry rules, the
// files of a unit, the private bucket, and the views of the state.

const ROOT = path.join(__dirname, '..')
const MIGRATION = fs.readFileSync(
  path.join(ROOT, 'supabase', 'migrations', '20261128100000_0216_equipment_documents.sql'),
  'utf8',
)
// The SQL without its comments, so a rule is found in code only.
const SQL = MIGRATION.replace(/--[^\n]*/g, '')

function block(startPattern) {
  const start = SQL.search(startPattern)
  assert.ok(start >= 0, `missing ${startPattern}`)
  const end = SQL.indexOf('$$;', SQL.indexOf('$$', start) + 2)
  return SQL.slice(start, end > 0 ? end : undefined)
}

test('0216: two keys of the equipment group, held by the admin role', () => {
  for (const key of ['equipment.documents.view', 'equipment.documents.manage']) {
    assert.match(SQL, new RegExp(`'${key.replace(/\./g, '\\.')}', 'equipment'`))
    assert.match(SQL, new RegExp(`\\('admin', '${key.replace(/\./g, '\\.')}', NULL\\)`))
  }
  assert.match(SQL, /'\{equipment\.read\}', false, 'database', 490/)
  assert.match(SQL, /'\{equipment\.documents\.view\}', false, 'database', 495/)
})

test('0216: fourteen categories, every type gets one by its words', () => {
  const keys = [...SQL.matchAll(/\('([a-z_]+)', '[^']+', '[^']+', (\d+)\)/g)].map((m) => m[1])
  assert.deepEqual(keys, [
    'cranes', 'boom_trucks', 'excavators', 'loaders', 'dump_trucks', 'forklifts',
    'dozers_graders', 'rollers', 'tankers', 'man_lifts', 'trailers', 'sweepers',
    'buses', 'light_vehicles',
  ])
  const rule = block(/CREATE OR REPLACE FUNCTION public\.equipment_category_key_for_type/)
  // first match wins: a man lift before a boom truck before a crane
  assert.ok(rule.indexOf("'man_lifts'") < rule.indexOf("'boom_trucks'"))
  assert.ok(rule.indexOf("'boom_trucks'") < rule.indexOf("'cranes'"))
  assert.match(rule, /ELSE 'light_vehicles'/)
  assert.match(SQL, /BEFORE INSERT OR UPDATE OF name ON public\.equipment_types/)
  assert.match(SQL, /IF NEW\.category_id IS NULL THEN/)
  // no client writes the categories
  assert.match(SQL, /GRANT SELECT ON public\.equipment_categories TO authenticated;/)
  assert.doesNotMatch(SQL, /GRANT [A-Z, ]*(INSERT|UPDATE|DELETE)[A-Z, ]* ON public\.equipment_categories/)
})

test('0216: the owner\'s nine documents with their rules', () => {
  const rows = [...SQL.matchAll(/\('([a-z_]+)', '([^']+)', '(all|categories|all_except_categories|condition|optional)', (NULL|'[a-z_]+'), '(required|optional|none)', (\d)\)/g)]
    .map((m) => [m[1], m[3], m[4].replace(/'/g, ''), m[5]])
  assert.deepEqual(rows, [
    ['registration', 'all', 'NULL', 'required'],
    ['insurance', 'all', 'NULL', 'required'],
    ['periodic_inspection', 'condition', 'registration_istimara', 'optional'],
    ['operating_card', 'condition', 'public_transport', 'optional'],
    ['saso', 'all_except_categories', 'NULL', 'none'],
    ['tuv_equipment', 'all_except_categories', 'NULL', 'required'],
    ['tuv_chains', 'categories', 'NULL', 'required'],
    ['tuv_webbing', 'categories', 'NULL', 'required'],
    ['tuv_shackle', 'categories', 'NULL', 'required'],
  ])
  const links = [...SQL.matchAll(/\('(saso|tuv_[a-z]+)', '([a-z_]+)'\)/g)].map((m) => m[1] + ':' + m[2])
  assert.deepEqual(links, [
    'saso:tankers', 'tuv_equipment:tankers',
    'tuv_chains:cranes', 'tuv_chains:boom_trucks',
    'tuv_webbing:cranes', 'tuv_webbing:boom_trucks',
    'tuv_shackle:cranes',
  ])
})

test('0216: document types are written only by the two functions', () => {
  assert.match(SQL, /GRANT SELECT ON public\.equipment_document_types TO authenticated;/)
  assert.doesNotMatch(SQL, /GRANT [A-Z, ]*(INSERT|UPDATE|DELETE)[A-Z, ]* ON public\.equipment_document_type/)
  const save = block(/CREATE OR REPLACE FUNCTION public\.save_equipment_document_type/)
  assert.match(save, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(save, /has_permission\('equipment\.documents\.manage'\)/)
  for (const token of ['equipment_documents_manage_required', 'invalid_name', 'duplicate_document_type_name', 'invalid_requirement', 'invalid_condition', 'invalid_expiry', 'categories_required', 'invalid_category']) {
    assert.match(save, new RegExp(`'${token}'`))
  }
  const del = block(/CREATE OR REPLACE FUNCTION public\.delete_equipment_document_type/)
  assert.match(del, /'document_type_system'/)
  assert.match(del, /'document_type_in_use'/)
  for (const fn of ['save_equipment_document_type(uuid, text, text, text, text, uuid[], integer)', 'delete_equipment_document_type(uuid)']) {
    const name = fn.replace(/[()[\]]/g, '\\$&')
    assert.match(SQL, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name} FROM PUBLIC, anon;`))
    assert.match(SQL, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name} TO authenticated;`))
  }
})

test('0216: the files follow the unit, the type and its expiry rule', () => {
  const row = block(/CREATE OR REPLACE FUNCTION public\.enforce_equipment_document_row/)
  assert.match(row, /v_owner = 'external_supplier'/)
  assert.match(row, /'equipment_document_supplier_unit'/)
  assert.match(row, /'equipment_document_identity_locked'/)
  assert.match(row, /v_type\.key = 'registration'/)
  assert.match(row, /'equipment_document_variant_required'/)
  assert.match(row, /'equipment_document_variant_not_allowed'/)
  assert.match(row, /v_type\.expiry = 'required' AND NEW\.expires_on IS NULL/)
  assert.match(row, /v_type\.expiry = 'none' AND NEW\.expires_on IS NOT NULL/)
  assert.match(row, /'equipment_document_path_invalid'/)
  assert.match(row, /NEW\.uploaded_by := auth\.uid\(\)/)
  // found in the rehearsal: two uploads in one transaction shared one time
  assert.match(row, /NEW\.created_at := clock_timestamp\(\)/)
  // found in the rehearsal: the column CHECK of condition took the default name
  assert.match(SQL, /CONSTRAINT equipment_document_types_requirement_condition_check/)
  assert.match(SQL, /equipment_id uuid NOT NULL REFERENCES public\.equipment\(id\) ON DELETE RESTRICT/)
  assert.match(SQL, /CHECK \(size_bytes BETWEEN 1 AND 5242880\)/)
  // read with the view key, written with the manage key
  assert.match(SQL, /CREATE POLICY select_equipment_documents ON public\.equipment_documents\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('equipment\.documents\.view'\)\)\)/)
  for (const op of ['insert', 'update', 'delete']) {
    assert.match(SQL, new RegExp(`CREATE POLICY ${op}_equipment_documents ON public\\.equipment_documents[\\s\\S]*?equipment\\.documents\\.manage`))
  }
})

test('0216: a private bucket of 5 MB, its policies on this bucket only', () => {
  assert.match(SQL, /'equipment-documents',\s+'equipment-documents',\s+false,\s+5242880/)
  for (const op of ['select', 'insert', 'delete']) {
    assert.match(SQL, new RegExp(`CREATE POLICY ${op}_equipment_documents_objects ON storage\\.objects[\\s\\S]*?bucket_id = 'equipment-documents'`))
  }
  assert.doesNotMatch(SQL, /CREATE POLICY update_equipment_documents_objects/)
  const upload = block(/CREATE OR REPLACE FUNCTION public\.can_upload_equipment_document_object/)
  assert.match(upload, /ownership_status <> 'external_supplier'/)
  const remove = block(/CREATE OR REPLACE FUNCTION public\.can_delete_equipment_document_object/)
  assert.match(remove, /NOT EXISTS \(\s*SELECT 1 FROM public\.equipment_documents d WHERE d\.storage_path = p_name/)
})

test('0216: the views say what each unit needs, for the view key only', () => {
  for (const view of ['equipment_document_requirements', 'equipment_document_summary', 'equipment_document_type_list']) {
    assert.match(SQL, new RegExp(`CREATE OR REPLACE VIEW public\\.${view}\\s+WITH \\(security_invoker = true\\)`))
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${view} FROM PUBLIC, anon;`))
  }
  const req = SQL.slice(SQL.indexOf('CREATE OR REPLACE VIEW public.equipment_document_requirements'), SQL.indexOf('CREATE OR REPLACE VIEW public.equipment_document_summary'))
  assert.match(req, /e\.ownership_status <> 'external_supplier'/)
  assert.match(req, /has_permission\('equipment\.documents\.view'\)/)
  // document 3 until the registration is uploaded as a customs card
  assert.match(req, /coalesce\(r\.variant, 'istimara'\) <> 'customs_card'/)
  assert.match(req, /u\.registration_type = 'public_transport'/)
  // the newest upload is the current one, ties broken by id
  assert.match(req, /ORDER BY d\.created_at DESC, d\.id DESC\s+LIMIT 1/)
  assert.match(req, /cur\.expires_on < public\.saudi_today\(\) THEN 'expired'/)
  assert.match(SQL, /AS \$\$ SELECT 30 \$\$/)
})
