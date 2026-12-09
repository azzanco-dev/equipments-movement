// Migration 0147 and «المعدات في المشاريع» (owner 2026-10-24): every unit
// inside a project now with its open PO number, or «اضافة الى PO» — to the open PO
// of its party there when one exists, else a new PO with the unit ticked.
//
// Source checks only.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')

const MIGRATION = '20261024100000_0147_purchasing_site_units.sql'
const PREVIOUS = '20261022160000_0146_supplier_po_updated_at.sql'

const migrations = fs
  .readdirSync(path.join(root, 'supabase', 'migrations'))
  .filter((file) => file.endsWith('.sql'))
  .sort()
const norm = (text) =>
  text
    .replace(/--[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
const sql = norm(read('supabase', 'migrations', MIGRATION))

test('0147 is the single 0147 migration, right after 0146', () => {
  const at = migrations.indexOf(MIGRATION)
  assert.ok(at > 0, 'migration 0147 present')
  assert.equal(migrations[at - 1], PREVIOUS)
  assert.equal(migrations.filter((file) => /_0147_/.test(file)).length, 1)
})

test('the view: open site visits, read as the caller, select only', () => {
  assert.match(
    sql,
    /CREATE OR REPLACE VIEW public\.purchasing_site_units WITH \(security_invoker = true\) AS/,
  )
  assert.match(sql, /FROM public\.movement_visits v/)
  assert.match(sql, /WHERE v\.is_open AND v\.movement_context = 'site';/)
  assert.match(
    sql,
    /REVOKE ALL ON public\.purchasing_site_units FROM PUBLIC, anon;/,
  )
  assert.match(
    sql,
    /GRANT SELECT ON public\.purchasing_site_units TO authenticated;/,
  )
  // Read-only: no function, no trigger, no write.
  assert.doesNotMatch(
    sql,
    /CREATE (OR REPLACE )?FUNCTION|CREATE TRIGGER|INSERT INTO|UPDATE public|DELETE FROM/,
  )
})

test("the unit's open PO there, else its party's open PO there", () => {
  // The PO the unit sits on: its card, an open PO, the same company and project.
  assert.match(
    sql,
    /WHERE c\.equipment_id = v\.equipment_id AND p\.status = 'open' AND p\.company_id = v\.company_id AND p\.project_id = v\.project_id ORDER BY p\.created_at DESC, p\.id DESC LIMIT 1 \) po ON true/,
  )
  assert.match(sql, /\(po\.id IS NOT NULL\) AS has_po/)
  // Only without one: the party's open PO there (lessor or owner class).
  assert.match(sql, /WHERE po\.id IS NULL AND p\.status = 'open'/)
  assert.match(
    sql,
    /v\.equipment_ownership_status = 'external_supplier' AND p\.lessor_id IS NOT NULL AND p\.lessor_id = v\.equipment_lessor_id/,
  )
  assert.match(
    sql,
    /v\.equipment_ownership_status <> 'external_supplier' AND p\.owner_class = v\.equipment_ownership_status/,
  )
  assert.match(
    sql,
    /party_po\.id AS party_po_id, party_po\.po_number AS party_po_number/,
  )
})

test('the page reads the view server-side and adds through the existing dialogs', () => {
  const screen = read('src', 'screens', 'purchasing', 'SiteUnitsScreen.tsx')
  // 0188: the page reads every visit, open or closed (purchasing_site_visits).
  assert.match(screen, /\.from\(SITE_VISITS_VIEW\)/)
  assert.match(
    read('src', 'lib', 'purchasingData.ts'),
    /export const SITE_VISITS_VIEW = 'purchasing_site_visits'/,
  )
  // The supplier columns only: the client stub of 0169 was removed on the
  // owner's word (2026-11-04), so the client columns are never selected here.
  assert.match(screen, /\.select\(SITE_UNITS_SELECT, \{ count: 'exact' \}\)/)
  assert.doesNotMatch(screen, /client_po|SITE_UNITS_CLIENT_SELECT|sales\./)
  assert.match(screen, /\.range\(/)
  assert.match(
    screen,
    /buildSearchFilter\(\s+siteUnitsListConfig\.searchFields,/,
  )
  assert.match(screen, /applyListFilters\(/)
  // Deterministic paging after the chosen sort.
  assert.match(screen, /\.order\('entry_id', \{ ascending: true \}\)/)
  // No direct write: the dialogs call the purchasing functions.
  assert.doesNotMatch(screen, /\.insert\(|\.update\(|\.delete\(|\.rpc\(/)
  // Owner 2026-11-12 («خلي الزر يعرض اضافة PO جديد فقط, بدون اضافة لPO
  // موجود»): the button always opens a NEW PO preset to the unit; it added to
  // the party's draft PO of that day before.
  assert.match(screen, /setPreset\(\{\s+ownerClass,/)
  assert.match(screen, /equipmentId: row\.equipment_id,\s+startDate: saudiDateKey\(row\.entry_at\),/)
  assert.match(screen, /<CreateSupplierPoDialog\s+open=\{preset !== null\}/)
  assert.doesNotMatch(screen, /AddEquipmentDialog|party_po_id|kind: 'existing'/)
  assert.match(
    screen,
    /<CreateSupplierPoDialog[\s\S]*?preset=\{preset\}/,
  )
  // The add needs purchasing.manage; readers see the state only.
  assert.match(screen, /const canManage = can\('purchasing\.manage'\)/)
  // Tickets (owner 2026-10-25, the «تذكرة» design of /ui-kit): white
  // ticket, dashed perforation with no side notches, a stub in the state's
  // tone with the round PO pill or «+»; no badge; at most three columns.
  assert.match(
    screen,
    /const toneOf = \(row: SiteUnitRow\) => \(row\.has_po \? 'success' : 'warning'\)/,
  )
  assert.match(
    screen,
    /className="flex flex-col rounded-xl border bg-bg text-\[13px\]"/,
  )
  assert.match(
    screen,
    /<div className="mx-3 mt-auto border-t border-dashed" \/>/,
  )
  assert.match(
    screen,
    /style=\{\{ backgroundColor: `var\(--\$\{toneOf\(row\)\}-soft\)` \}\}/,
  )
  assert.match(screen, /rounded-full px-2\.5 text-xs font-semibold/)
  // `!` because the shared button's rounded-lg wins over a plain rounded-full.
  // 2026-10-25: the «+» says what it will do. 2026-11-12 (owner: «ينعرض كامل
  // بدون انيماشن»): the label is always shown, it no longer widens on hover.
  assert.doesNotMatch(screen, /group-hover\/add|group-focus-visible\/add/)
  assert.match(screen, /<span className="whitespace-nowrap pe-1 ps-2 text-xs font-normal">/)
  assert.doesNotMatch(screen, /siteUnitsAddTo/)
  assert.match(screen, /\{t\('siteUnitsNewPo'\)\}/)
  // 0188: «خرجت» on a closed visit; 0195 (nested workshop stays): «في الورشة»
  // on an open visit whose unit is in the workshop. No other badge.
  assert.equal((screen.match(/<Badge/g) ?? []).length, 2)
  assert.match(
    screen,
    /\{row\.visit_state === 'exited' && \(\s+<Badge tone="neutral" size="sm">\s+\{t\('siteUnitsExited'\)\}/,
  )
  // One column below 380 px (Break UI, 2026-11-18), two up to sm, then three.
  assert.match(
    screen,
    /grid grid-cols-1 min-\[380px\]:grid-cols-2 gap-4 sm:grid-cols-3/,
  )
  assert.doesNotMatch(screen, /bg-surface p-3 sm:grid-cols-3/)
  assert.doesNotMatch(screen, /lg:grid-cols-4|xl:grid-cols-4/)
  // 2026-10-25: a button at the end of the code's row to the unit's entry
  // movement, only when the shell can open the movement page.
  assert.match(screen, /onSelectMovement\?: \(movementId: string\) => void/)
  // 2026-10-25: real links (right click › new tab, Ctrl click).
  assert.match(
    screen,
    /\{onSelectMovement && \(\s+<AppLink\s+href=\{`\/movements\/\$\{row\.entry_id\}`\}\s+onNavigate=\{\(\) => onSelectMovement\(row\.entry_id\)\}/,
  )
  assert.match(
    screen,
    /<AppLink\s+href=\{`\/purchasing\/\$\{row\.supplier_po_id\}`\}/,
  )
  // 2026-10-25 trial: it widens on hover / focus to show its label, and the
  // motion runs only when the device allows motion.
  assert.match(screen, /group-hover\/move:max-w-32/)
  assert.match(screen, /group-focus-visible\/move:max-w-32/)
  assert.match(screen, /motion-safe:transition-all/)
  // 2026-10-27: the two counts (without a PO / on one), head-only counts
  // with the search and every filter but the PO one, refreshed after an add.
  assert.match(
    screen,
    /\.select\('entry_id', \{ count: 'exact', head: true \}\)\s+\.eq\('has_po', hasPo\)/,
  )
  assert.match(screen, /\.filter\(\(key\) => key !== 'has_po'\)/)
  assert.match(screen, /countOf\(false\), countOf\(true\)/)
  assert.match(
    screen,
    /\{ key: 'siteUnitsNoPo', tone: 'warning', value: poCounts\.noPo \}/,
  )
  assert.match(
    screen,
    /\{ key: 'siteUnitsHasPo', tone: 'success', value: poCounts\.withPo \}/,
  )
  assert.match(screen, /\{poCounts && !loadError && \(/)
  assert.match(screen, /setPreset\(null\)\s+refresh\(\)/)
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /onSelectMovement=\{\s+shell\.pages\.has\('movements\/:id'\) \? openMovement : undefined\s+\}/,
  )
})

test('the dialogs take the preset only when they open', () => {
  const add = read('src', 'components', 'purchasing', 'AddEquipmentDialog.tsx')
  assert.match(add, /initialUnit = null,/)
  assert.match(
    add,
    /setForm\(\{ \.\.\.EMPTY_FORM, equipment_id: initialUnit\?\.value \?\? '' \}\)/,
  )
  const create = read(
    'src',
    'components',
    'purchasing',
    'CreateSupplierPoDialog.tsx',
  )
  assert.match(create, /export interface CreateSupplierPoPreset \{/)
  assert.match(create, /preset = null,/)
  // 0157: the preset unit's line also carries the default price unit;
  // owner 2026-12-09: and an empty additional-shift amount.
  assert.match(
    create,
    /setPicked\(\s+preset\s+\? \{\s+\[preset\.equipmentId\]: \{\s+price: '',\s+additional_shift_amount: '',\s+note: '',\s+rate_unit: SUPPLIER_PO_DEFAULT_RATE_UNIT,\s+entry_day: preset\.startDate,\s+\},\s+\}\s+: \{\},\s+\)/,
  )
})

test('the list config allowlists its filters and sorts, units without a PO first', () => {
  const source = read('src', 'lib', 'listConfigs.ts')
  const start = source.indexOf('export const siteUnitsListConfig')
  assert.ok(start > 0)
  // The sales configs (0169) follow it in the file (the cards list first since
  // 2026-12-06, when the old client PO lists were deleted).
  const end = source.indexOf('export const equipmentCardsListConfig')
  assert.ok(end > start)
  const config = source.slice(start, end)
  assert.match(config, /defaultSort: 'has_po',\s+defaultDirection: 'asc',/)
  const keys = [...config.matchAll(/^\s{6}key: '(\w+)',$/gm)].map((m) => m[1])
  assert.deepEqual(keys, [
    'has_po',
    'equipment_ownership_status',
    'company_id',
    'project_id',
    'entry_supervisor_id',
    'visit_state',
  ])
  // 0188: the 60-day window, a visible removable default (not a column).
  assert.match(config, /key: SITE_UNITS_RECENT_FILTER_KEY,/)
  assert.match(config, /defaultFilters: \[SITE_UNITS_RECENT_DEFAULT_FILTER\],/)
  assert.match(config, /SUPPLIER_FILTER_FIELD,/)
  assert.doesNotMatch(config, /pageSizeOptions/)
})

test('the route, the sidebar section and the translations', () => {
  const nav = read('src', 'lib', 'navPermissions.ts')
  assert.match(
    nav,
    /\{ key: 'purchasing\/units', requires: \[\{ key: 'purchasing\.view' \}\] \}/,
  )
  assert.match(nav, /if \(second === 'units'\) return 'purchasing\/units'/)
  const app = read('src', 'App.tsx')
  assert.match(app, /'purchasing\/units': 'siteUnits',/)
  assert.match(app, /page === 'purchasing\/units' && \(\s+<SiteUnitsScreen/)
  const translations = read('src', 'i18n', 'translations.ts')
  for (const key of [
    'siteUnits',
    'siteUnitsAddToPo',
    'siteUnitsNoPo',
    'siteUnitsHasPo',
  ]) {
    const matches =
      translations.match(new RegExp(`^    ${key}: '([^']*)',$`, 'gm')) ?? []
    assert.equal(matches.length, 2, key)
    // New Arabic copy: plain alif only.
    assert.doesNotMatch(matches[0], /[أإآ]/, key)
  }
})

test('the create dialog reloads the party visits on every open (owner 2026-10-31)', () => {
  // «اذا قفلت الـdialog وفتحت نفس المعدة معاد يظهر لي شي»: the same unit is
  // the same party, so the visits effect must run on `open` too, and the
  // reset effect must not clear the visits without a reload.
  const create = read(
    'src',
    'components',
    'purchasing',
    'CreateSupplierPoDialog.tsx',
  )
  const effect = create.slice(
    create.indexOf('const partyKey ='),
    create.indexOf('const update = '),
  )
  assert.match(effect, /if \(!open\) return/)
  // 0193: the units load has a retry counter in its dependencies.
  assert.match(effect, /\}, \[open, partyKey, visitsRetry\]\)/)
  const reset = create.slice(
    create.indexOf('useEffect(() => {\n    if (!open) return\n    setForm('),
    create.indexOf('const partyKey ='),
  )
  assert.doesNotMatch(reset, /setVisits\(\[\]\)/)
})

test('the party visits are read whole, page by page, not capped (owner 2026-10-31)', () => {
  // «لما اختار معدة معينة ماتكون ظاهرة ضمن المعدات المتاحة»: a 200-row cap
  // dropped the units after the 200th code of a large owner class.
  const data = read('src', 'lib', 'purchasingData.ts')
  const fetch = data.slice(
    data.indexOf('export async function fetchPartyVisits'),
    data.indexOf('/** Distinct companies of some visits'),
  )
  assert.ok(fetch.length > 0)
  assert.doesNotMatch(fetch, /\.limit\(/)
  assert.match(fetch, /\.range\(from, from \+ PARTY_VISITS_PAGE - 1\)/)
  // 0188: one visit per unit, project and entry day.
  assert.match(
    fetch,
    /if \(page\.length < PARTY_VISITS_PAGE\) return latestVisitPerUnitDay\(rows\)/,
  )
  assert.match(data, /export const PARTY_VISITS_PAGE = 500/)
})

test('the ticket shows the entry date under the foreman (owner 2026-10-31)', () => {
  const screen = read('src', 'screens', 'purchasing', 'SiteUnitsScreen.tsx')
  const ticket = screen.slice(
    screen.indexOf("{t('logsColForeman')}"),
    screen.indexOf('{/* The perforation'),
  )
  assert.match(ticket, /\{t\('supplierPoEntryDate'\)\}/)
  assert.match(ticket, /\{formatDate\(row\.entry_at\)\}/)
  assert.match(screen, /import \{ formatDate \} from '@\/lib\/dateFormat'/)
})
