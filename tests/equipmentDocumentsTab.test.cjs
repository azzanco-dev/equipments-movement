const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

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
    'onUploaded?: (document: EquipmentDocument) => void',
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
  assert.match(ROW, /eqDocTabHistoryCount/)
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
