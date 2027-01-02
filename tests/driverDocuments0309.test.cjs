const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Driver documents (migration 0309, owner 2026-12-29: «نبغى نضيف مستندات
// للسائقين، صورة الهوية صورة الرخصة مبدئيا»): the two keys, the kinds, the
// files, the private bucket, the replace order and the card.

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const SQL = read('supabase/migrations/20261229140000_0309_driver_documents.sql')
  .replace(/--[^\n]*/g, '')
const DATA_SRC = read('src/lib/driverDocumentsData.ts')
const CARD = read('src/components/drivers/DriverDocumentsCard.tsx')
const DIALOG = read('src/screens/drivers/DriverDetailDialog.tsx')

// 2027-01-02: the card calls useToast and the drivers list mounts no
// provider, so opening a driver failed the whole page on the live site.
test('the dialog that holds the card mounts its own ToastProvider', () => {
  assert.match(read('src/components/drivers/DriverDocumentsCard.tsx'), /\buseToast\(\)/)
  assert.match(DIALOG, /export function DriverDetailDialog\(props: DriverDetailDialogProps\) \{[\s\S]*?<ToastProvider>\s*<DriverDetailDialogBody \{\.\.\.props\} \/>\s*<\/ToastProvider>/)
  assert.match(DIALOG, /function DriverDetailDialogBody\([\s\S]*<DriverDocumentsCard\b/)
  assert.match(DIALOG, /value: copyable\(driver\.id_number, t\('idNumber'\)\)/)
  assert.match(DIALOG, /value: copyable\(driver\.mobile_number, t\('mobileNumber'\)\)/)
})

function fnBlock(name) {
  const start = SQL.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, `missing ${name}`)
  return SQL.slice(start, SQL.indexOf('$$;', start))
}

function load(file, modules, globals = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    { exports, require: (id) => modules[id] ?? {}, ...globals },
    { filename: file },
  )
  return exports
}
const RULES = load('src/lib/driverDocuments.ts', {})

test('0309: two keys of the drivers group, both held by the admin role', () => {
  assert.match(SQL, /'drivers\.documents\.view', 'drivers'/)
  assert.match(SQL, /'drivers\.documents\.manage', 'drivers'/)
  assert.match(SQL, /'\{drivers\.read\}', false, 'database', 560/)
  assert.match(SQL, /'\{drivers\.documents\.view\}', false, 'database', 565/)
  assert.match(SQL, /\('admin', 'drivers\.documents\.view', NULL\)/)
  assert.match(SQL, /\('admin', 'drivers\.documents\.manage', NULL\)/)
})

test('0309: view follows drivers.read, manage follows drivers.edit with drivers.read', () => {
  assert.match(SQL, /SELECT rp\.role_key, 'drivers\.documents\.view', NULL\s+FROM public\.role_permissions rp\s+WHERE rp\.permission_key = 'drivers\.read'/)
  assert.match(SQL, /SELECT rp\.role_key, 'drivers\.documents\.manage', NULL\s+FROM public\.role_permissions rp\s+WHERE rp\.permission_key = 'drivers\.edit'\s+AND EXISTS \([\s\S]*?r\.permission_key = 'drivers\.read'/)
})

test('0309: the two kinds, in order, with no client write', () => {
  const rows = [...SQL.matchAll(/\('([a-z_]+)', '([^']+)', '([^']+)', (\d)\)/g)].map((m) => m.slice(1, 5))
  assert.deepEqual(rows, [
    ['identity', 'صورة الهوية', 'ID image', '1'],
    ['licence', 'صورة الرخصة', 'Licence image', '2'],
  ])
  assert.match(SQL, /GRANT SELECT ON public\.driver_document_kinds TO authenticated;/)
  assert.doesNotMatch(SQL, /CREATE POLICY (insert|update|delete)_driver_document_kinds/)
})

test('0309: the files: cascade with the driver, limits, updated_at, never edited', () => {
  assert.match(SQL, /driver_id uuid NOT NULL REFERENCES public\.drivers\(id\) ON DELETE CASCADE/)
  assert.match(SQL, /kind_id uuid NOT NULL REFERENCES public\.driver_document_kinds\(id\) ON DELETE RESTRICT/)
  assert.match(SQL, /CHECK \(size_bytes BETWEEN 1 AND 10485760\)/)
  assert.match(SQL, /CHECK \(mime_type IN \('application\/pdf', 'image\/jpeg', 'image\/png', 'image\/webp'\)\)/)
  for (const table of ['driver_document_kinds', 'driver_documents']) {
    assert.match(SQL, new RegExp(`CREATE TRIGGER set_${table}_updated_at\\s+BEFORE UPDATE ON public\\.${table}\\s+FOR EACH ROW EXECUTE FUNCTION public\\.update_updated_at\\(\\)`))
    assert.match(SQL, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`))
    assert.match(SQL, new RegExp(`REVOKE ALL ON public\\.${table} FROM PUBLIC, anon, authenticated;`))
  }
  assert.match(SQL, /GRANT SELECT, INSERT, DELETE ON public\.driver_documents TO authenticated;/)
  assert.doesNotMatch(SQL, /CREATE POLICY update_/)
  assert.match(SQL, /CREATE POLICY select_driver_documents ON public\.driver_documents\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('drivers\.documents\.view'\)\)\)/)
  assert.match(SQL, /CREATE POLICY insert_driver_documents ON public\.driver_documents\s+FOR INSERT TO authenticated\s+WITH CHECK \(\(SELECT public\.has_permission\('drivers\.documents\.manage'\)\)\)/)
  assert.match(SQL, /CREATE POLICY delete_driver_documents ON public\.driver_documents\s+FOR DELETE TO authenticated\s+USING \(\(SELECT public\.has_permission\('drivers\.documents\.manage'\)\)\)/)
  const row = fnBlock('enforce_driver_document_row')
  assert.match(row, /NEW\.uploaded_by := auth\.uid\(\)/)
  assert.match(row, /NEW\.created_at := clock_timestamp\(\)/)
  assert.match(row, /'driver_document_path_invalid'/)
})

test('0309: a private bucket of 10 MB, its policies on this bucket only', () => {
  assert.match(SQL, /'driver-documents',\s+'driver-documents',\s+false,\s+10485760/)
  for (const op of ['select', 'insert', 'delete'])
    assert.match(SQL, new RegExp(`CREATE POLICY ${op}_driver_documents_objects ON storage\\.objects[^;]*?bucket_id = 'driver-documents'\\s+AND public\\.can_`))
  for (const name of ['can_upload_driver_document_object', 'can_read_driver_document_object', 'can_delete_driver_document_object']) {
    const body = fnBlock(name)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
    assert.match(body, /auth\.uid\(\) IS (NOT )?NULL/)
    assert.match(body, /has_permission\('drivers\.documents\.manage'\)/)
    assert.match(SQL, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\(text\\) FROM PUBLIC, anon;\\s+GRANT EXECUTE ON FUNCTION public\\.${name}\\(text\\) TO authenticated;`))
  }
  assert.match(fnBlock('can_delete_driver_document_object'), /NOT EXISTS \(\s*SELECT 1 FROM public\.driver_documents d WHERE d\.storage_path = p_name/)
})

test('the file rules match the bucket (20 MB since 0313)', () => {
  const size = 20 * 1024 * 1024
  assert.equal(RULES.driverDocumentFileError({ type: 'image/png', size }), null)
  assert.equal(RULES.driverDocumentFileError({ type: 'image/png', size: size + 1 }), 'driverDocErrFileTooLarge')
  assert.equal(RULES.driverDocumentFileError({ type: 'application/pdf', size: 0 }), 'driverDocErrFileEmpty')
  assert.equal(RULES.driverDocumentFileError({ type: 'image/heic', size: 5 }), 'driverDocErrFileType')
  assert.equal(RULES.driverDocumentPath('d1', 'image/jpeg', 'u1'), 'd1/u1.jpg')
})

test('the newest file of a kind is the current one', () => {
  const current = RULES.currentDriverDocuments([
    { id: 'new', kind_id: 'a' },
    { id: 'old', kind_id: 'a' },
    { id: 'b1', kind_id: 'b' },
  ])
  assert.equal(current.get('a').id, 'new')
  assert.equal(current.get('b').id, 'b1')
})

test('a database error is never shown raw', () => {
  const key = (message, code) => RULES.driverDocumentErrorKey({ message, code }, 'driverDocErrUploadFailed')
  assert.equal(key('new row violates row-level security policy'), 'driverDocErrNotAllowed')
  assert.equal(key('denied', '42501'), 'driverDocErrNotAllowed')
  assert.equal(key('violates foreign key constraint "driver_documents_driver_id_fkey"'), 'driverDocErrDriverGone')
  assert.equal(key('something internal'), 'driverDocErrUploadFailed')
})

// A small Supabase double: each table call answers the next queued result and
// every step is written to `log`.
function dataModule({ results, remove, uploadError = null }) {
  const log = []
  const query = (table) => {
    const steps = []
    const builder = new Proxy({}, {
      get(_, name) {
        if (name === 'then') {
          const answer = results.shift()
          log.push(`${table}:${steps.map((s) => s[0]).join('.')}`)
          log.last = steps
          return (resolve) => resolve(answer)
        }
        return (...args) => {
          steps.push([name, ...args])
          return builder
        }
      },
    })
    return builder
  }
  const supabase = {
    from: query,
    storage: {
      from: () => ({
        upload: async () => {
          log.push('upload')
          return { error: uploadError }
        },
        remove: async (paths) => {
          log.push(`remove:${paths.join(',')}`)
          return remove(paths)
        },
      }),
    },
  }
  const mod = load('src/lib/driverDocumentsData.ts', {
    '@/lib/supabase': { supabase },
    '@/lib/supabaseResult': load('src/lib/supabaseResult.ts', {}),
    '@/lib/partyDocuments': { storedFileName: (name) => name },
    '@/lib/driverDocuments': RULES,
  }, { crypto: { randomUUID: () => 'u1' } })
  return { mod, log }
}
const FILE = { name: 'a.png', type: 'image/png', size: 10 }
const SAVED = { id: 'new', driver_id: 'd1', kind_id: 'k1', storage_path: 'd1/u1.png', created_at: '2' }
const removeAll = (paths) => ({ data: paths.map((name) => ({ name })), error: null })

test('replace: the new file and its row first, then the older rows, then their files', async () => {
  const { mod, log } = dataModule({
    results: [
      { data: [SAVED], error: null },
      { data: [{ id: 'old' }], error: null },
      { data: [{ storage_path: 'd1/old.png' }], error: null },
    ],
    remove: removeAll,
  })
  const done = await mod.uploadDriverDocument({ driverId: 'd1', kindId: 'k1', file: FILE })
  assert.equal(done.olderRemoved, true)
  assert.deepEqual([...log], [
    'upload',
    'driver_documents:insert.select',
    'driver_documents:select.eq.eq.neq.lt.limit',
    'driver_documents:delete.in.select',
    'remove:d1/old.png',
  ])
})

test('replace: a failed removal keeps the new file and is told', async () => {
  for (const [older, remove] of [
    [[{ data: null, error: { message: 'x' } }], removeAll],
    [[{ data: [{ id: 'old' }], error: null }, { data: null, error: { message: 'x' } }], removeAll],
    [[{ data: [{ id: 'old' }], error: null }, { data: [{ storage_path: 'p' }], error: null }], () => ({ data: null, error: {} })],
    // a refused removal: no error, and no file in the answer
    [[{ data: [{ id: 'old' }], error: null }, { data: [{ storage_path: 'p' }], error: null }], () => ({ data: [], error: null })],
  ]) {
    const { mod, log } = dataModule({ results: [{ data: [SAVED], error: null }, ...older], remove })
    const done = await mod.uploadDriverDocument({ driverId: 'd1', kindId: 'k1', file: FILE })
    assert.equal(done.document.id, 'new')
    assert.equal(done.olderRemoved, false)
    assert.ok(!log.some((step) => step.includes('d1/u1.png')))
  }
})

test('a refused row removes the file just uploaded and touches nothing older', async () => {
  const { mod, log } = dataModule({
    results: [{ data: null, error: { message: 'row-level security' } }],
    remove: removeAll,
  })
  await assert.rejects(
    mod.uploadDriverDocument({ driverId: 'd1', kindId: 'k1', file: FILE }),
    (error) => error.key === 'driverDocErrNotAllowed',
  )
  assert.deepEqual([...log], ['upload', 'driver_documents:insert.select', 'remove:d1/u1.png'])
})

test('delete takes the older files of the kind too, and never a newer one', async () => {
  const ok = dataModule({ results: [{ data: [{ storage_path: 'p' }], error: null }], remove: removeAll })
  assert.equal(await ok.mod.deleteDriverDocument(SAVED), true)
  assert.deepEqual([...ok.log], ['driver_documents:delete.eq.eq.lte.select', 'remove:p'])
  const none = dataModule({ results: [{ data: [], error: null }], remove: removeAll })
  await assert.rejects(none.mod.deleteDriverDocument(SAVED), (error) => error.key === 'driverDocErrDeleteNone')
})

test('a failed read throws, it is never an empty list', async () => {
  const { mod } = dataModule({ results: [{ data: null, error: { message: 'x' } }], remove: removeAll })
  await assert.rejects(mod.fetchDriverDocuments('d1', {}), /load_failed/)
  assert.equal((DATA_SRC.match(/unwrapRows</g) ?? []).length, 2)
})

test('the card: by permission, with a visible load error and uncropped images', () => {
  assert.match(DIALOG, /<DriverDocumentsCard driverId=\{driver\.id\} \/>/)
  assert.match(CARD, /if \(!can\(DRIVER_DOCUMENTS_VIEW\)\) return null/)
  assert.match(CARD, /canManage=\{can\(DRIVER_DOCUMENTS_MANAGE\)\}/)
  assert.match(CARD, /<ErrorState title=\{t\('driverDocErrLoadFailed'\)\} onRetry/)
  assert.match(CARD, /object-contain/)
  assert.doesNotMatch(CARD, /object-cover|getPublicUrl|#[0-9a-f]{3,6}\b|(gray|emerald|red)-\d/)
  assert.match(CARD, /driverDocOlderLeft/)
})

test('the copy: Arabic and English together, no hamza on alif', () => {
  const text = read('src/i18n/translations.ts')
  const keys = new Set([...(CARD + DATA_SRC + read('src/lib/driverDocuments.ts')).matchAll(/'(driverDoc[A-Z]\w+|driverDocs[A-Z]\w+)'/g)].map((m) => m[1]))
  assert.ok(keys.size >= 20)
  for (const key of keys) {
    const found = [...text.matchAll(new RegExp(`^    ${key}:\\s+(.+)$`, 'gm'))].map((m) => m[1])
    assert.equal(found.length, 2, key)
    assert.doesNotMatch(found[0], /[أإآ]|بنجاح|يرجى|حدث خطا|(^|\s|')تم /)
  }
})
