const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Migration 0313 (owner 2026-12-31): 20 MB for the documents of equipment,
// clients, suppliers and drivers and for «ملف الحوالة»; no limit for the
// equipment document «كتاب المواصفات». Read as source; the file rules run.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261231110000_0313_document_file_limits.sql'
const RAW = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
const strip = (sql) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ')
const FLAT = strip(RAW)
const MB = 1024 * 1024
const MB20 = 20 * MB

function load(name) {
  const code = ts.transpileModule(read('src', 'lib', `${name}.ts`), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, {
    exports,
    require: (id) => load(id.replace('@/lib/', '')),
  })
  return exports
}

/** The body of a function in a migration, comments out, spaces folded. */
function body(sql, name) {
  const from = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(from >= 0, name)
  return strip(sql.slice(from, sql.indexOf('\n$$;', from)))
}
const migration = (number) =>
  read('supabase', 'migrations', fs.readdirSync(MIGRATIONS).find((f) => f.includes(`_${number}_`)))

const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const texts = (key) =>
  [...TRANSLATIONS.matchAll(new RegExp(`\\n    ${key}:\\s*'([^']*)'`, 'g'))].map((m) => m[1])

test('0313 sorts after 0312, is LF only and ends with the schema reload', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261231100000_0312_receivables_tab_permissions.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  // No policy, table grant or permission key.
  assert.doesNotMatch(FLAT, /POLICY|public\.permissions|role_permissions|ROW LEVEL SECURITY/)
})

test('three buckets and their checks are 20 MB; the equipment bucket has no limit', () => {
  assert.equal(MB20, 20971520)
  assert.match(
    FLAT,
    /UPDATE storage\.buckets SET file_size_limit = 20971520 WHERE id IN \('party-documents', 'driver-documents', 'installment-receipts'\);/,
  )
  assert.match(FLAT, /UPDATE storage\.buckets SET file_size_limit = NULL WHERE id = 'equipment-documents';/)
  assert.equal((FLAT.match(/UPDATE storage\.buckets/g) ?? []).length, 2)
  for (const table of ['party_documents', 'driver_documents', 'installment_payment_receipts'])
    assert.match(
      FLAT,
      new RegExp(`ALTER TABLE public\\.${table} ADD CONSTRAINT ${table}_size_bytes_check CHECK \\(size_bytes BETWEEN 1 AND 20971520\\);`),
    )
  assert.match(FLAT, /ADD CONSTRAINT equipment_documents_size_bytes_check CHECK \(size_bytes >= 1\);/)
})

test('set_installment_payment_receipt is 0206 with 20 MB and nothing else', () => {
  const now = body(RAW, 'set_installment_payment_receipt')
  assert.equal(now, body(migration('0206'), 'set_installment_payment_receipt').replace('5242880', '20971520'))
  assert.match(FLAT, /REVOKE ALL ON FUNCTION public\.set_installment_payment_receipt\(uuid, text, text, text, integer\) FROM PUBLIC, anon;/)
})

test('the type carries the limit: 20 MB by default, none for «كتاب المواصفات»', () => {
  assert.match(FLAT, /ADD COLUMN IF NOT EXISTS max_file_bytes bigint DEFAULT 20971520;/)
  assert.match(FLAT, /CHECK \(max_file_bytes IS NULL OR max_file_bytes >= 1\)/)
  // The one data change, with the updated_at trigger off around it.
  assert.match(
    FLAT,
    /DISABLE TRIGGER set_equipment_document_types_updated_at; UPDATE public\.equipment_document_types SET max_file_bytes = NULL WHERE btrim\(name\) = 'كتاب المواصفات'; ALTER TABLE public\.equipment_document_types ENABLE TRIGGER set_equipment_document_types_updated_at;/,
  )
  // Saving a type from Settings never writes the limit.
  assert.doesNotMatch(FLAT, /save_equipment_document_type/)
})

test('the row trigger is 0221 plus the size of a new file', () => {
  const now = body(RAW, 'enforce_equipment_document_row')
  const size =
    "IF TG_OP = 'INSERT' THEN IF NEW.document_type_id IS NULL THEN v_max_bytes := 20971520; ELSE v_max_bytes := v_type.max_file_bytes; END IF; IF v_max_bytes IS NOT NULL AND NEW.size_bytes > v_max_bytes THEN RAISE EXCEPTION 'equipment_document_file_too_large' USING ERRCODE = '22023'; END IF; END IF; "
  assert.ok(now.includes(size))
  assert.equal(
    now.replace(size, '').replace('v_max_bytes bigint; ', ''),
    body(migration('0221'), 'enforce_equipment_document_row'),
  )
  assert.match(FLAT, /REVOKE ALL ON FUNCTION public\.enforce_equipment_document_row\(\) FROM PUBLIC, anon, authenticated;/)
})

test('the types view is 0216 with the limit at its end', () => {
  const view = (sql) => {
    const from = sql.indexOf('CREATE OR REPLACE VIEW public.equipment_document_type_list')
    return strip(sql.slice(from, sql.indexOf(';', from)))
  }
  assert.match(view(RAW), /WITH \(security_invoker = true\)/)
  assert.equal(view(RAW).replace(', dt.max_file_bytes', ''), view(migration('0216')))
})

test('the file rules: 20 MB everywhere, none for a type without a limit', () => {
  const eq = load('equipmentDocuments')
  const pdf = (size) => ({ type: 'application/pdf', size })
  assert.equal(eq.EQUIPMENT_DOCUMENT_MAX_BYTES, MB20)
  assert.equal(load('partyDocuments').PARTY_DOCUMENT_MAX_BYTES, MB20)
  assert.equal(load('driverDocuments').DRIVER_DOCUMENT_MAX_BYTES, MB20)
  assert.equal(load('installmentReceipts').INSTALLMENT_RECEIPT_MAX_BYTES, MB20)
  // A named document, or a type whose limit is not loaded: the default.
  assert.equal(eq.equipmentDocumentMaxBytes(null), MB20)
  assert.equal(eq.equipmentDocumentMaxBytes({}), MB20)
  assert.equal(eq.equipmentDocumentMaxBytes({ max_file_bytes: 5 * MB }), 5 * MB)
  assert.equal(eq.equipmentDocumentMaxBytes({ max_file_bytes: null }), null)
  assert.equal(eq.equipmentDocumentFileError(pdf(MB20), MB20), null)
  assert.equal(eq.equipmentDocumentFileError(pdf(MB20 + 1), MB20), 'eqDocErrFileTooLarge')
  assert.equal(eq.equipmentDocumentFileError(pdf(400 * MB), null), null)
  assert.equal(eq.equipmentDocumentFileError(pdf(0), null), 'eqDocErrFileType')
  assert.equal(eq.equipmentDocumentLimitText(MB20), '20')
  // The row's refusal names the limit; Storage's own refusal is another one.
  assert.equal(eq.equipmentDocumentErrorKey({ message: 'equipment_document_file_too_large' }), 'eqDocErrFileTooLarge')
  assert.equal(
    eq.equipmentDocumentErrorKey({ message: 'The object exceeded the maximum allowed size' }),
    'eqDocErrFileStorageLimit',
  )
})

test('every upload dialog gets the limit of its type from the types already read', () => {
  const dialog = read('src', 'components', 'equipmentDocuments', 'UploadEquipmentDocumentDialog.tsx')
  assert.match(dialog, /equipmentDocumentMaxBytes\(documentType\)/)
  assert.match(dialog, /t\(errors\.file\)\.replace\('\{limit\}', limitText\)/)
  assert.match(dialog, /t\('eqDocUpLimits'\)\.replace\('\{limit\}', limitText\)/)
  assert.match(read('src', 'lib', 'equipmentDocuments.ts'), /missing_count,max_file_bytes,updated_at'/)
  assert.match(read('src', 'lib', 'equipmentDocumentListData.ts'), /\.select\('id,name,key,max_file_bytes'\)/)
  assert.match(read('src', 'screens', 'equipment', 'EquipmentDocumentsScreen.tsx'), /useDocumentRowActions\(reload, types\)/)
})

test('the texts name 20 MB, or the limit of the type, in both languages', () => {
  for (const key of ['driverDocsLimits', 'driverDocErrFileTooLarge', 'partyDocLimits', 'partyDocFileTooLarge', 'instReceiptLimits', 'instReceiptTooLarge']) {
    const [ar, en, ...rest] = texts(key)
    assert.match(ar, /20 ميغا/, key)
    assert.match(en, /20 MB/, key)
    assert.equal(rest.length, 0, key)
  }
  for (const key of ['eqDocErrFileTooLarge', 'eqDocUpLimits']) {
    assert.equal(texts(key).length, 2, key)
    for (const text of texts(key)) assert.match(text, /\{limit\} (ميقا|MB)/, key)
  }
  for (const key of ['eqDocUpNoLimit', 'eqDocErrFileStorageLimit']) {
    assert.equal(texts(key).length, 2, key)
    assert.doesNotMatch(texts(key)[0], /[أإآ]|\d/, key)
  }
})
