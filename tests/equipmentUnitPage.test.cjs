const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The unit page /equipment/:id in the approved «نموذج 4: الملف + اللوحة»
// (owner «اعتمد 4», 2026-11-22; the documents 2026-11-28): the pure rules of
// src/components/equipment/detail/unitPage.ts on made-up rows, then source
// checks of the screen. No database and no DOM are reached.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

function loadUnitPage() {
  const code = ts.transpileModule(
    read('src', 'components', 'equipment', 'detail', 'unitPage.ts'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  ).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, URLSearchParams })
  return exports
}

const page = loadUnitPage()
const DETAIL = read('src', 'screens', 'EquipmentDetail.tsx')
const DIR = path.join(ROOT, 'src', 'components', 'equipment', 'detail')
const OWN = [
  DETAIL,
  ...fs.readdirSync(DIR).map((name) => fs.readFileSync(path.join(DIR, name), 'utf8')),
]

test('the tabs a reader sees and the open tab', () => {
  const all = { documents: true, supplierUnit: false, purchasing: true, sales: false }
  assert.deepEqual(
    [...page.visibleUnitPageTabs(all)],
    ['overview', 'movements', 'documents', 'photos', 'purchasing'],
  )
  // «مالك اخر» takes no documents (photos yes, 0219); no purchasing or sales key, no orders tab.
  assert.deepEqual(
    [
      ...page.visibleUnitPageTabs({
        documents: true,
        supplierUnit: true,
        purchasing: false,
        sales: false,
      }),
    ],
    ['overview', 'movements', 'photos'],
  )
  assert.deepEqual(
    [...page.visibleUnitPageTabs({ ...all, documents: false, purchasing: false, sales: true })],
    ['overview', 'movements', 'photos', 'purchasing'],
  )
  const tabs = page.visibleUnitPageTabs(all)
  assert.equal(page.readUnitPageTab('documents', tabs), 'documents')
  assert.equal(page.readUnitPageTab(null, tabs), 'overview')
  assert.equal(page.readUnitPageTab('nonsense', tabs), 'overview')
  // a tab the reader does not see falls back to the overview
  assert.equal(page.readUnitPageTab('documents', ['overview', 'movements']), 'overview')
  assert.equal(page.unitPageTabQuery('', 'documents'), 'tab=documents')
  assert.equal(page.unitPageTabQuery('tab=documents&x=1', 'overview'), 'x=1')
  assert.equal(page.unitPageTabQuery('tab=movements', 'purchasing'), 'tab=purchasing')
})

test('the red count and the words of a document tile', () => {
  const rows = [
    { state: 'valid', days_left: 112, position: 1 },
    { state: 'expired', days_left: -7, position: 2 },
    { state: 'missing', days_left: null, position: 3 },
    { state: 'expiring', days_left: 18, position: 4 },
    { state: 'valid', days_left: null, position: 5 },
  ]
  assert.equal(page.documentsAttentionCount(rows), 2)
  assert.equal(page.documentsAttentionCount([]), 0)
  assert.deepEqual({ ...page.documentTileStatus(rows[0]) }, { kind: 'days_left', days: 112 })
  assert.deepEqual({ ...page.documentTileStatus(rows[1]) }, { kind: 'expired', days: 7 })
  assert.deepEqual({ ...page.documentTileStatus(rows[2]) }, { kind: 'missing' })
  assert.deepEqual({ ...page.documentTileStatus(rows[3]) }, { kind: 'days_left', days: 18 })
  assert.deepEqual({ ...page.documentTileStatus(rows[4]) }, { kind: 'valid' })
  assert.deepEqual(
    [...page.sortDocumentTiles(rows).map((row) => row.position)],
    [2, 4, 3, 1, 5],
  )
  assert.equal(page.stayDays(100, 100), 1)
  assert.equal(page.stayDays(100, 204), 105)
})

test('the screen keeps its props, title, trail and every old part', () => {
  for (const prop of [
    'equipmentId',
    'onBack',
    'onEdit',
    'onSelectMovement',
    'onOpenPo',
    'onOpenClientPo',
  ])
    assert.match(DETAIL, new RegExp(`\\b${prop}\\b`), prop)
  assert.match(DETAIL, /useTabTitle\(equipment\?\.code\)/)
  assert.match(DETAIL, /<PageTrailBar\b/)
  assert.match(DETAIL, /<PreviousCodesLine\b/)
  assert.match(DETAIL, /<EquipmentLocationCard\s+equipmentId=\{equipment\.id\}/)
  assert.match(DETAIL, /<EquipmentPurchasingCard equipmentId=\{equipment\.id\} onOpenPo=\{onOpenPo\} \/>/)
  assert.match(DETAIL, /<EquipmentSalesCard equipmentId=\{equipment\.id\} onOpenPo=\{onOpenClientPo\} \/>/)
  // «الحركات» is «سجل الزيارات» only (owner 2026-11-29): no movement log.
  assert.doesNotMatch(DETAIL, /onViewAllMovements|<MiniTable|from\('entry_exit_logs'\)/)
  assert.match(DETAIL, /tab === 'movements' && \(\s*<>\s*\{activity\.presence\.status === 'loading'/)
  assert.match(DETAIL, /onEdit=\{canEdit \? \(\) => onEdit\(equipment\) : undefined\}/)
  // The owner excluded the change log card from the page.
  assert.doesNotMatch(DETAIL, /equipment_audit_logs|سجل التعديلات/)
})

test('the open tab lives in the URL and the documents tab gets its props', () => {
  assert.match(DETAIL, /readUnitPageTab\(params\.get\(UNIT_PAGE_TAB_PARAM\), tabs\)/)
  assert.match(DETAIL, /window\.history\.replaceState\(/)
  assert.match(DETAIL, /<EquipmentDocumentsTab\s+equipmentId=\{equipment\.id\}\s+code=\{equipment\.code\}\s+type=\{equipment\.type\}\s+ownershipStatus=\{equipment\.ownership_status\}\s+canManage=\{canUpload\}\s+onChanged=\{\(\) => void loadDocuments\(\)\}/)
  // documents: view key for the tab and the tiles, manage key for upload,
  // never a unit of «مالك اخر».
  assert.match(DETAIL, /can\(EQUIPMENT_DOCUMENTS_VIEW\) && !supplierUnit/)
  assert.match(DETAIL, /const canUpload = can\(EQUIPMENT_DOCUMENTS_MANAGE\) && !supplierUnit/)
  assert.match(DETAIL, /onUpload=\{canUpload \? \(\) => selectTab\('documents'\) : undefined\}/)
  assert.match(DETAIL, /fetchRequirements\(\[equipmentId\], signal\)/)
  assert.match(DETAIL, /documents=\{seesDocuments \? documents : null\}/)
})

test('light fills, tokens, logical sides, failures shown', () => {
  const overview = read('src', 'components', 'equipment', 'detail', 'UnitOverview.tsx')
  // the hero is the state's light fill, never its strong colour behind white text
  assert.match(overview, /style=\{\{ backgroundColor: colors\.fill \}\}/)
  assert.doesNotMatch(overview, /backgroundColor: colors\.stroke/)
  assert.doesNotMatch(overview, /text-bg\b/)
  for (const source of OWN) {
    assert.ok(!/(gray|emerald|blue|sky|amber|red|green|slate)-\d{2,3}/.test(source))
    assert.ok(!/#[0-9a-fA-F]{6}\b/.test(source))
    assert.ok(!/\b(ml|mr|pl|pr|left|right)-\d/.test(source))
    assert.ok(!/[أإآ]/.test(source), 'no hamza in new copy')
  }
  // every load failure is an ErrorState with retry, never an empty list
  assert.match(overview, /description=\{t\('eqDocErrLoadFailed'\)\}\s+onRetry=\{onRetry\}/)
  assert.match(overview, /description=\{t\('eqUnitActivityFailed'\)\}/)
  assert.match(overview, /description=\{t\('eqUnitOrdersFailed'\)\}/)
})

test('the translation block is in both languages, without hamza', () => {
  const file = read('src', 'i18n', 'translations.ts')
  const blocks = file
    .split('// equipment-unit-page (2026-11-28)')
    .slice(1)
    .map((part) => part.split('// equipment-unit-page — end')[0])
  assert.equal(blocks.length, 2)
  const keys = (block) => [...block.matchAll(/^\s+(eqUnit\w+):/gm)].map((m) => m[1])
  assert.deepEqual(keys(blocks[0]), keys(blocks[1]))
  assert.ok(!/[أإآ]/.test(blocks[0]))
  const used = new Set(
    OWN.flatMap((source) => [...source.matchAll(/t\('(eqUnit\w+)'\)/g)].map((m) => m[1])),
  )
  for (const key of used) assert.ok(keys(blocks[0]).includes(key), key)
})

test('the overview: activity, latest movements, then documents; richer moves (owner 2026-11-29)', () => {
  const overview = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'equipment', 'detail', 'UnitOverview.tsx'),
    'utf8',
  )
  const body = overview.slice(overview.indexOf('export function UnitOverview('))
  const at = (needle) => body.indexOf(needle)
  assert.ok(at('<Activity') > 0 && at('<Activity') < at('<RecentMoves'))
  assert.ok(at('<RecentMoves') < at('<DocumentTiles'))
  assert.match(overview, /const RECENT_MOVES = 5/)
  for (const key of ['eqUnitForeman', 'eqUnitDriver', 'eqUnitCompanyCode', 'eqUnitWorkshopOfficer'])
    assert.match(overview.slice(overview.indexOf('function RecentMoves(')), new RegExp(`t\\('${key}'\\)`), key)
  // the date only, no time under it (owner 2026-11-29)
  assert.doesNotMatch(overview, /saudiClockLabel/)
})

test('the overview documents: a card like the other sections, two columns (model 1, 2026-11-29)', () => {
  const overview = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'components', 'equipment', 'detail', 'UnitOverview.tsx'),
    'utf8',
  )
  const tiles = overview.slice(overview.indexOf('function DocumentTiles('), overview.indexOf('// ---------- the year'))
  assert.match(tiles, /<Card className="min-w-0 p-3">/)
  assert.match(tiles, /md:grid-cols-2/)
  assert.match(tiles, /<ul className="divide-y">/)
  assert.match(tiles, /t\('eqUnitDocMissing'\)/)
  assert.match(overview, /\['expired', 'eqDocStateExpired', 'danger'\]/)
})

// Owner 2026-11-29: «ليش ماتجي المستندات الاخرى في قسم المستندات», «وفي الاحصاءات».
test('the overview documents include «مستندات اخرى», and the tab counts them', () => {
  const req = [
    { document_type_id: 'r1', document_type_name: 'استمارة', state: 'missing', days_left: null, expires_on: null, position: 1 },
  ]
  const files = [
    { id: 'f1', document_type_id: 'opt', title: null, expires_on: '2026-12-10', created_at: '2026-11-01T00:00:00Z' },
    { id: 'f0', document_type_id: 'opt', title: null, expires_on: '2020-01-01', created_at: '2026-10-01T00:00:00Z' },
    { id: 'f2', document_type_id: null, title: 'عقد', expires_on: null, created_at: '2026-11-02T00:00:00Z' },
    { id: 'f3', document_type_id: null, title: '  ', expires_on: '2026-11-01', created_at: '2026-11-03T00:00:00Z' },
    { id: 'f4', document_type_id: 'r1', title: null, expires_on: null, created_at: '2026-11-03T00:00:00Z' },
  ]
  const types = [
    { id: 'r1', name: 'استمارة', position: 1 },
    { id: 'opt', name: 'تامين', position: 4 },
    { id: 'none', name: 'فحص', position: 5 },
  ]
  const tiles = page.unitDocumentTiles(req, files, types, '2026-11-29')
  assert.deepEqual(
    JSON.parse(JSON.stringify(tiles.map((t) => [t.key, t.name, t.state, t.days_left]))),
    [
      ['r1', 'استمارة', 'missing', null],
      ['opt', 'تامين', 'expiring', 11],
      ['f3', null, 'expired', -28],
      ['f2', 'عقد', 'valid', null],
    ],
  )
  assert.match(DETAIL, /unitDocumentTiles\(rows, files, types, saudiDateKey\(\)\)/)
  const tab = read('src', 'components', 'equipmentDocuments', 'EquipmentDocumentsTab.tsx')
  assert.match(tab, /for \(const row of others\) counts\[row\.state === 'uploaded' \? 'valid' : row\.state\] \+= 1/)
})
