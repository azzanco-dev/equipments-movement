const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The unit's documents tab and the upload dialog (approved in Figma
// 2026-11-28, «المعدات / صفحة المعدة / المستندات», and the upload dialog of
// the nine documents: the registration's kind is استمارة / بطاقة جمركية only,
// no «بطاقة المبايعة», no document number).

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const DIR = ['src', 'components', 'equipmentDocuments']
const TAB = read(...DIR, 'EquipmentDocumentsTab.tsx')
const ROW = read(...DIR, 'EquipmentDocumentRow.tsx')
const DIALOG = read(...DIR, 'UploadEquipmentDocumentDialog.tsx')
const DIALOGS = read(...DIR, 'EquipmentDocumentDialogs.tsx')
const DATES = read(...DIR, 'EquipmentDocumentDateFields.tsx')
const VIEWER = read(...DIR, 'EquipmentDocumentViewer.tsx')
const LIST_ACTIONS = read('src', 'components', 'equipment', 'documents', 'useDocumentRowActions.tsx')
const VALIDATION = read('src', 'lib', 'formValidation.ts')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')

function between(text, start, end) {
  const from = text.indexOf(start)
  assert.ok(from >= 0, `missing ${start}`)
  const to = text.indexOf(end, from + start.length)
  assert.ok(to > from, `missing ${end}`)
  return text.slice(from, to)
}

test('the agreed props of the two components are kept', () => {
  const tabProps = between(TAB, 'export interface EquipmentDocumentsTabProps', '\n}')
  for (const prop of ['equipmentId: string', 'code: string', 'type: string', 'ownershipStatus: string | null', 'canManage: boolean', 'onChanged?: () => void'])
    assert.ok(tabProps.includes(prop), prop)
  const dialogProps = between(DIALOG, 'export interface UploadEquipmentDocumentDialogProps', '\n}')
  for (const prop of [
    'open: boolean',
    'onOpenChange: (open: boolean) => void',
    'unit: { id: string | null; code: string; type: string }',
    "documentType: Pick<EquipmentDocumentType, 'id' | 'key' | 'name' | 'expiry'> | null",
    "mode: 'upload' | 'draft'",
    "current?: Pick<EquipmentDocument, 'variant' | 'issued_on' | 'expires_on'> | null",
    'draft?: DraftEquipmentDocument | null',
    'onUploaded?: (document: UploadedEquipmentDocument) => void',
    'onDraft?: (draft: DraftEquipmentDocument) => void',
  ])
    assert.ok(dialogProps.includes(prop), prop)
  assert.match(TAB, /export function EquipmentDocumentsTab\(/)
  assert.match(DIALOG, /export function UploadEquipmentDocumentDialog\(/)
})

test('the tab reads the requirements and every file of the unit, behind the view key', () => {
  assert.match(TAB, /fetchRequirements\(\[equipmentId\]/)
  assert.match(TAB, /fetchUnitDocuments\(equipmentId/)
  assert.match(TAB, /groupUnitDocuments\(data\.files\)/)
  assert.match(TAB, /can\(EQUIPMENT_DOCUMENTS_VIEW\)/)
  assert.match(TAB, /if \(!canView\) return null/)
  // «مالك اخر»: one empty state, nothing read.
  assert.match(TAB, /isSupplierUnit\(ownershipStatus\)/)
  assert.match(TAB, /t\('eqDocSupplierNotice'\)/)
  assert.match(TAB, /if \(!canView \|\| supplier\) return/)
  // A failed load is an error with retry, never an empty list.
  assert.match(TAB, /<ErrorState description=\{t\(loadError\)\} onRetry=/)
  assert.match(TAB, /aria-busy="true"/)
})

test('worst first: expired, expiring, missing, valid, then the type order', () => {
  assert.match(TAB, /DOCUMENT_STATE_RANK\[a\.state\] - DOCUMENT_STATE_RANK\[b\.state\] \|\| a\.position - b\.position/)
  assert.match(TAB, /COUNT_STATES: readonly DocumentState\[\] = \['expired', 'expiring', 'missing', 'valid'\]/)
})

test('writes only for canManage, every change reported to the page', () => {
  assert.match(TAB, /\{canManage && \(\s*<DropdownMenu>/)
  assert.match(TAB, /await load\(\)\s*onChanged\?\.\(\)/)
  assert.match(TAB, /deleteEquipmentDocument\(file\)/)
  assert.match(TAB, /tone: 'danger'/)
  assert.match(TAB, /mode="upload"/)
  for (const flag of ['canManage && row.typeId !== null', 'canManage && (', '{missing ? (\n            canManage &&'])
    assert.ok(ROW.includes(flag), flag)
  // updateEquipmentDocument changes dates, kind and title only.
  assert.match(DIALOGS, /updateEquipmentDocument\(document\.id, \{\s*issuedOn/)
  assert.match(DIALOGS, /updateEquipmentDocument\(document\.id, \{ variant \}\)/)
})

test('a row: renew is primary when expired or expiring, «استبدال» without an expiry, a missing row is dashed', () => {
  assert.match(ROW, /const urgent = row\.state === 'expired' \|\| row\.state === 'expiring'/)
  assert.match(ROW, /variant=\{urgent \? 'primary' : 'outline'\}/)
  assert.match(ROW, /row\.expiry === 'none' \|\| !file\?\.expires_on/)
  assert.match(ROW, /missing \? 'border-dashed bg-surface' : 'bg-bg'/)
  assert.match(ROW, /t\('eqDocTabNoFile'\)/)
  assert.match(ROW, /t\('eqDocTabChangeVariant'\)/)
  // No «نسخ سابقة» (owner 2026-12-03, «كذا بتتكسد عندنا المستندات, نبغاها تنحذف»).
  assert.doesNotMatch(ROW, /eqDocTabHistory|onHistory/)
})

// The writes run for real over an in-memory table and bucket that keep the
// database's rules: a new row is the newest, a file a row stores is not removed.
const SAVED_AT = '2026-12-29T10:00:00.000005+00:00'
function documentStore({ rows = [], fail = {} } = {}) {
  const table = rows.map((row) => ({ equipment_id: 'e1', document_type_id: 't1', ...row }))
  const files = new Set(rows.map((row) => row.storage_path))
  const log = []
  const failing = (step) => {
    const left = fail[step] ?? 0
    if (left > 0) fail[step] = left - 1
    if (left > 0 && fail.throws) throw new TypeError('network down')
    return left > 0
  }
  const error = { message: 'raw database text' }
  const query = (name) => {
    const filters = []
    let action = 'select'
    let values = null
    const run = () => {
      if (name === 'equipment') return { data: { code: 'X1' }, error: null }
      log.push(action)
      if (failing(action)) return { data: null, error }
      if (action === 'insert') {
        const row = { id: 'new', created_at: SAVED_AT, ...values }
        table.push(row)
        return { data: [row], error: null }
      }
      const found = table.filter((row) => filters.every((keep) => keep(row)))
      if (action === 'delete') for (const row of found) table.splice(table.indexOf(row), 1)
      return { data: found, error: null }
    }
    const builder = {
      select: () => builder,
      limit: () => builder,
      insert: (row) => ((action = 'insert'), (values = row), builder),
      delete: () => ((action = 'delete'), builder),
      eq: (key, value) => (filters.push((row) => row[key] === value), builder),
      neq: (key, value) => (filters.push((row) => row[key] !== value), builder),
      lt: (key, value) => (filters.push((row) => row[key] < value), builder),
      in: (key, list) => (filters.push((row) => list.includes(row[key])), builder),
      maybeSingle: () => builder,
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    }
    return builder
  }
  const bucket = {
    upload: async (file) => {
      log.push('upload')
      if (failing('upload')) return { data: null, error }
      files.add(file)
      return { data: {}, error: null }
    },
    remove: async (paths) => {
      log.push('remove')
      if (failing('remove')) return { data: null, error }
      for (const file of paths)
        if (!table.some((row) => row.storage_path === file)) files.delete(file)
      return { data: [], error: null }
    },
  }
  const supabase = { from: query, storage: { from: () => bucket } }
  const load = (name) => {
    const module = { exports: {} }
    const code = ts.transpileModule(read('src', 'lib', `${name}.ts`), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(code, {
      module,
      exports: module.exports,
      crypto: { randomUUID: () => 'uuid' },
      require: (request) =>
        request === '@/lib/supabase' ? { supabase } : load(request.replace('@/lib/', '')),
    })
    return module.exports
  }
  return { data: load('equipmentDocumentsData'), table, files, log }
}
const upload = (store, extra) =>
  store.data.uploadEquipmentDocument({
    equipmentId: 'e1',
    documentTypeId: 't1',
    file: { name: 'a.pdf', type: 'application/pdf', size: 10 },
    ...extra,
  })
const OLD = { id: 'old', storage_path: 'X1/old.pdf', created_at: '2026-12-01T10:00:00+00:00' }
const ids = (store) => store.table.map((row) => row.id).sort()

test('a renewal: the new file and its row first, then the older row, then the older file', async () => {
  const store = documentStore({ rows: [OLD, { ...OLD, id: 'older', storage_path: 'X0/older.pdf' }] })
  const saved = await upload(store)
  assert.equal(saved.id, 'new')
  assert.equal(saved.olderLeft, 0)
  assert.deepEqual(store.log, ['upload', 'insert', 'select', 'delete', 'remove'])
  assert.deepEqual(ids(store), ['new'])
  assert.deepEqual([...store.files], ['X1/uuid.pdf'])
})

test('a renewal leaves the other types, the other units, the named files and a newer upload alone', async () => {
  const store = documentStore({
    rows: [
      { ...OLD, id: 'type', storage_path: 'a', document_type_id: 't2' },
      { ...OLD, id: 'unit', storage_path: 'b', equipment_id: 'e2' },
      { ...OLD, id: 'named', storage_path: 'c', document_type_id: null },
      // Uploaded by someone else right after ours: it is the current one, and
      // each upload deletes only what is older, so the two never both go.
      { ...OLD, id: 'newer', storage_path: 'd', created_at: '2026-12-29T10:00:00.000009+00:00' },
    ],
  })
  assert.equal((await upload(store)).olderLeft, 0)
  assert.deepEqual(ids(store), ['named', 'new', 'newer', 'type', 'unit'])
  assert.equal(store.files.size, 5)
  // A named document replaces nothing by itself.
  const named = documentStore({ rows: [{ ...OLD, document_type_id: null }] })
  await upload(named, { documentTypeId: null, title: 'x' })
  assert.deepEqual(named.log, ['upload', 'insert'])
})

test('a failed upload or a refused row leaves the old file as it was', async () => {
  for (const step of ['upload', 'insert']) {
    const store = documentStore({ rows: [OLD], fail: { [step]: 1 } })
    await assert.rejects(upload(store), (error) => {
      // A message key, never the raw text.
      assert.match(error.key, /^eqDocErr/)
      return true
    })
    assert.deepEqual(ids(store), ['old'], step)
    assert.deepEqual([...store.files], ['X1/old.pdf'], step)
  }
})

test('a failed removal keeps the new file and is counted, never thrown', async () => {
  for (const throws of [false, true])
    for (const step of ['select', 'delete']) {
      const store = documentStore({ rows: [OLD], fail: { [step]: 1, throws } })
      const saved = await upload(store)
      assert.equal(saved.olderLeft, 1, step)
      // The old row still has its file.
      assert.deepEqual(ids(store), ['new', 'old'], step)
      assert.equal(store.files.size, 2, step)
    }
  // The file: tried twice, then reported.
  const once = documentStore({ rows: [OLD], fail: { remove: 1 } })
  assert.equal((await upload(once)).olderLeft, 0)
  assert.deepEqual([...once.files], ['X1/uuid.pdf'])
  const twice = documentStore({ rows: [OLD], fail: { remove: 2, throws: true } })
  assert.equal((await upload(twice)).olderLeft, 1)
  assert.deepEqual(ids(twice), ['new'])
})

test('both screens say when the old file stayed, and a delete says when an older one shows', () => {
  assert.doesNotMatch(TAB + DIALOGS, /EquipmentDocumentHistoryDialog|historyKey/)
  assert.match(TAB, /upload\?\.current && document\.olderLeft > 0\)\s*toast\(\{ title: t\('eqDocUpOldNotRemoved'\)[^\n]*tone: 'warning'/)
  assert.match(LIST_ACTIONS, /row\.document_id && saved\.olderLeft > 0\)\s*done\('eqDocUpOldNotRemoved', row, 'warning'\)/)
  assert.match(TAB, /row\.olderLeft\s*\? 'eqDocTabDeleteOlderLeft'\s*: 'eqDocTabDeleteLast'/)
  assert.match(DIALOG, /\{renewal && \(\s*<p[^>]*>\{t\('eqDocUpRenewHint'\)\}/)
})

test('files open through a five-minute link: an image in the Lightbox, a PDF in a tab', () => {
  assert.match(VIEWER, /equipmentDocumentUrl\(document\)/)
  assert.match(VIEWER, /<Lightbox/)
  assert.match(VIEWER, /window\.open\('', '_blank'\)/)
})

test('the dialog: two kinds only, the expiry by the type, the file checked before sending', () => {
  assert.match(DIALOG, /REGISTRATION_VARIANTS\.map/)
  assert.doesNotMatch(DIALOG + DIALOGS, /مبايعة|document_number|رقم المستند/)
  assert.match(DIALOG, /documentType\?\.key === 'registration'/)
  assert.match(DIALOG, /equipmentDocumentFileError\(picked\)/)
  assert.match(DIALOG, /accept=\{EQUIPMENT_DOCUMENT_ACCEPT\}/)
  assert.match(DIALOG, /onDrop=\{drop\}/)
  assert.match(DIALOG, /maxLength=\{EQUIPMENT_DOCUMENT_TITLE_MAX\}/)
  // Draft mode sends nothing: onDraft returns before the upload.
  const draftAt = DIALOG.indexOf("if (mode === 'draft')")
  const uploadAt = DIALOG.indexOf('await uploadEquipmentDocument(')
  assert.ok(draftAt > 0 && uploadAt > draftAt)
  assert.match(DIALOG.slice(draftAt, uploadAt), /onDraft\?\.\(/)
  // The date fields follow the type's expiry rule.
  assert.match(DATES, /expiry !== 'none' &&/)
  assert.match(DATES, /required=\{expiry === 'required'\}/)
  assert.match(DATES, /t\('eqDocUpExpiryNoneNote'\)/)
})

test('the form schema mirrors the row trigger', () => {
  const schema = between(VALIDATION, 'export function equipmentDocumentFormSchema', '// equipment-documents-tab — end')
  assert.match(schema, /'eqDocErrVariantRequired'/)
  assert.match(schema, /title\.length > 100/)
  assert.match(schema, /options\.expiry === 'required' && !form\.expires_on/)
  assert.match(schema, /options\.expiry === 'none' && form\.expires_on/)
  assert.match(schema, /form\.issued_on > form\.expires_on/)
  assert.match(schema, /'eqDocUpFileRequired'/)
  assert.match(DIALOG, /equipmentDocumentFormSchema\(/)
})

test('translations: one block in each language, same keys, no hamza in the Arabic', () => {
  const blocks = [...TRANSLATIONS.matchAll(/\/\/ equipment-documents-tab \(2026-11-28\)\n([\s\S]*?)\/\/ equipment-documents-tab — end/g)]
  assert.equal(blocks.length, 2)
  const keys = (text) => [...text.matchAll(/^\s+(\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keys(blocks[0][1]), keys(blocks[1][1]))
  assert.doesNotMatch(blocks[0][1], /[أإآ]/)
  const used = new Set(
    [TAB, ROW, DIALOG, DIALOGS, DATES]
      .join('\n')
      .match(/eqDoc(?:Tab|Up)\w+/g),
  )
  for (const key of used) assert.ok(keys(blocks[0][1]).includes(key), key)
})
