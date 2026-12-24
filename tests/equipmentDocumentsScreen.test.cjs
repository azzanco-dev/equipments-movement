// «قائمة المستندات» (/equipment/documents), the screen over 0283 and 0288 (owner
// 2026-12-23, approved in Figma): one query for the rows and every number,
// the state in the URL, a visible error, the unit page's own dialogs, and the
// wording. Source checks only: no database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
const strip = (code) => code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, '')
const DIR = 'src/components/equipment/documents'
const FILES = fs.readdirSync(path.join(ROOT, DIR)).map((name) => `${DIR}/${name}`)
const SCREEN = 'src/screens/equipment/EquipmentDocumentsScreen.tsx'
const screen = strip(read(SCREEN))
const rows = strip(read(`${DIR}/DocumentRows.tsx`))
const filters = strip(read(`${DIR}/DocumentsFilters.tsx`))
const cards = strip(read(`${DIR}/DocumentCards.tsx`))
const actions = strip(read(`${DIR}/useDocumentRowActions.tsx`))

test('the rows, the numbers and the export share one query; paging is server-side', () => {
  assert.equal((screen.match(/documentListQuery\(/g) ?? []).length, 1)
  for (const call of ['fetchDocumentRows({\n      query,', 'fetchDocumentCounts(query,', 'fetchMissingByType(query,', 'fetchAllDocumentRows({\n          query,'])
    assert.ok(screen.includes(call), call)
  assert.match(screen, /const from = \(list\.page - 1\) \* list\.pageSize/)
  // The counts are not read again on a card, sort or page change.
  assert.match(screen, /setCounts\([\s\S]{0,260}\}, \[canView, query, reloadKey\]\)/)
  assert.doesNotMatch(screen, /supabase/)
})

test('a failed read shows the error with a retry, never an empty list', () => {
  const error = screen.indexOf('{loadError ? (')
  assert.ok(error > 0)
  assert.ok(error < screen.indexOf(') : empty ? ('))
  assert.match(screen, /<ErrorState title=\{t\('eqDocsListLoadError'\)\} onRetry=\{reload\} \/>/)
  assert.equal((screen.match(/setFailedKey\(queryKey\)/g) ?? []).length, 4)
  assert.match(screen, /if \(!canView\) return null/)
})

test('the last page emptied by a renewal goes to the one before', () => {
  assert.match(screen, /list\.page > Math\.max\(1, pages\)/)
  assert.match(screen, /if \(pastEnd && pages !== null\) setPage\(Math\.max\(1, pages\)\)/)
})

test('the search at the start, the filters with the X after them, the sort at the end', () => {
  const order = ['<SearchInput', "t('eqDocsListColDocument')", "t('ownershipStatus')", '<DocumentPeriodFilter', "clear('hidden md:inline-flex')", '<SortMenu']
  const at = order.map((part) => filters.indexOf(part))
  assert.ok(at.every((index) => index > 0), String(at))
  assert.deepEqual([...at].sort((a, b) => a - b), at)
  assert.match(filters, /clear\('md:hidden', !active\)/)
})

test('four cards of units over the shared StatCard, the only way to pick a state', () => {
  assert.match(screen, /<DocumentCards\s+units=\{loadError \? 'failed' : \(counts\?\.value\.units \?\? null\)\}\s+pressed=\{view\.card\}/)
  assert.doesNotMatch(screen, /Tabs|DocumentFigure/)
  assert.ok(screen.indexOf('<DocumentCards') < screen.indexOf('<DocumentsFilters'))
  // A second press clears; a failed read shows «—», never a zero.
  assert.match(cards, /onPress\(pressed === card \? null : card\)/)
  assert.match(cards, /units === 'failed'\s*\? '—'/)
  assert.match(cards, /<StatCard[\s\S]*tinted=\{tone\}[\s\S]*pressed=\{pressed === card\}/)
  assert.deepEqual([...cards.matchAll(/tone: '(\w+)'/g)].map((match) => match[1]), ['danger', 'warning', 'neutral', 'success'])
  // The opened «ناقصة» keeps the table by type.
  assert.match(screen, /openTypes \? \(\s*<MissingByTypeTable/)
  const stat = read('src/components/ui/StatCard.tsx')
  assert.match(stat, /aria-pressed=\{pressed\}/)
  // Owner 2026-12-23, «شيل الحدود حق الكروت»: a tinted card has no border, the
  // pressed one a stronger fill; every other StatCard keeps its border.
  assert.match(stat, /tinted \? 'bg-\[var\(--card-fill\)\]' : 'border bg-bg'/)
  assert.match(stat, /'--card-fill': pressed \? fill\(14\) : soft/)
  assert.doesNotMatch(stat, /--card-line|ring-inset|border-\[/)
  // «خلي الصفحة بيضاء»: by the path, `activePage` is the parent «المعدات».
  assert.match(read('src/components/Layout.tsx'), /pathname === '\/equipment\/documents'\s*\? 'var\(--bg\)'/)
})

test('writes need the manage key and go through the unit page dialogs', () => {
  assert.match(screen, /permissions\.can\(EQUIPMENT_DOCUMENTS_MANAGE\)/)
  assert.match(rows, /\{canManage && \(\s*<Button/)
  assert.match(rows, /\{canManage && \(\s*<>\s*<DropdownMenuItem/)
  for (const part of ['UploadEquipmentDocumentDialog', 'EquipmentDocumentEditDialog', 'useEquipmentDocumentViewer', 'deleteEquipmentDocument'])
    assert.ok(actions.includes(part), part)
  // Both deletes ask first.
  assert.equal((actions.match(/if \(ok\) await removeFile\(row\)/g) ?? []).length, 2)
  // Keys the unit page is about to drop are not used here.
  assert.doesNotMatch(actions, /eqDocTab(History|DeleteWithHistory|DeleteVersion)/)
})

test('a row is a real link to the unit on its documents tab', () => {
  assert.match(rows, /\/equipment\/\$\{encodeURIComponent\(row\.equipment_id\)\}\?tab=documents/)
  assert.match(rows, /rowHref=\{unitDocumentsHref\}/)
  assert.match(rows, /cellTextClassName="text-\[13px\]"/)
  assert.doesNotMatch(rows, /ownershipStatus|eqListColOwner/)
})

test('tokens and logical utilities only', () => {
  for (const file of [SCREEN, ...FILES]) {
    const code = strip(read(file))
    assert.doesNotMatch(code, /\b(?:ml|mr|pl|pr|left|right)-\d|text-(?:left|right)\b/, file)
    assert.doesNotMatch(code, /#[0-9a-fA-F]{3,6}\b|\b(?:gray|emerald|red|green|amber|blue)-\d{2,3}/, file)
    assert.doesNotMatch(code, /[؀-ۿ]/, file)
  }
})

test('the two translation blocks hold the same keys; no hamza letters', () => {
  const blocks = [
    ...read('src/i18n/translations.ts').matchAll(
      /\/\/ equipment-documents-list \(2026-12-23\)\n([\s\S]*?)\/\/ end equipment-documents-list/g,
    ),
  ].map((match) => match[1])
  assert.equal(blocks.length, 2)
  const keys = (block) => [...block.matchAll(/^ {4}(\w+):/gm)].map((match) => match[1])
  assert.deepEqual(keys(blocks[0]), keys(blocks[1]))
  assert.ok(keys(blocks[0]).length > 40)
  assert.doesNotMatch(blocks[0], /[أإآ]|بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر|تم /)
})

test('the two multi-select filters apply on «تم» only (owner 2026-12-24)', () => {
  assert.equal(filters.split('applyOnDone').length - 1, 2)
})
