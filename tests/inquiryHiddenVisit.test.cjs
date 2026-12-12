const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// «الوضع الحالي» of the inquiry for a reader whose access hides the open visit
// (owner 2026-12-12, «نبغى يظهر لهم تفاصيل مثل المشروع والفورمين فقط لاخر
// حركة», then «اظهره» for the date): the project, the foreman and since when,
// read from the row of get_equipment_presence, and nothing more. No database
// change: 0195 already answers those to a holder of a movement create key.
// Made-up rows, no network.
const root = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name) {
  const file = path.join(root, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(
    `(function (exports, require) {${output}\n})`,
    vm.createContext({}),
    { filename: file },
  )(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const hidden = load('inquiryHiddenVisit')
const plain = (value) => JSON.parse(JSON.stringify(value))

// A presence row as a reader who MAY read both visits gets it: every field.
const fullRow = {
  state: 'maintenance',
  siteOpen: true,
  workshopOpen: true,
  siteEntryId: 'site-entry',
  siteEntryAt: '2026-12-10T12:52:00.000Z',
  siteSupervisorId: 'foreman-id',
  siteSupervisorName: 'Foreman A',
  siteCompanyId: 'company-id',
  siteCompanyNameAr: 'شركة',
  siteCompanyNameEn: 'Company',
  siteProjectId: 'project-id',
  siteProjectNameAr: 'مشروع ا',
  siteProjectNameEn: 'Project A',
  siteContractorEquipmentCode: 'C-17',
  siteDriverId: 'driver-id',
  siteDriverName: 'Driver',
  siteDriverMobileNumber: '0500000000',
  workshopEntryId: 'workshop-entry',
  workshopEntryAt: '2026-12-11T06:00:00.000Z',
  workshopPurpose: 'maintenance',
  workshopSupervisorId: 'owner-id',
  workshopSupervisorName: 'Workshop B',
  lastMovementId: 'workshop-entry',
  lastMovementType: 'entry',
  lastMovementContext: 'workshop',
  lastMovementAt: '2026-12-11T06:00:00.000Z',
}

test('the hidden project visit: project, foreman and since when, nothing else', () => {
  assert.deepEqual(plain(hidden.inquiryHiddenSiteVisit(fullRow)), {
    projectNameAr: 'مشروع ا',
    projectNameEn: 'Project A',
    foremanName: 'Foreman A',
    since: '2026-12-10T12:52:00.000Z',
  })
  // No company, driver, «ترقيم الشركة» or id leaves the row through it.
  const leaked = JSON.stringify(hidden.inquiryHiddenSiteVisit(fullRow))
  for (const secret of ['شركة', 'Company', 'C-17', 'Driver', '0500000000', 'site-entry', 'foreman-id', 'project-id'])
    assert.equal(leaked.includes(secret), false, secret)
})

test('the hidden workshop visit: who is responsible and since when', () => {
  assert.deepEqual(plain(hidden.inquiryHiddenWorkshopVisit(fullRow)), {
    ownerName: 'Workshop B',
    since: '2026-12-11T06:00:00.000Z',
  })
  const leaked = JSON.stringify(hidden.inquiryHiddenWorkshopVisit(fullRow))
  for (const secret of ['workshop-entry', 'owner-id'])
    assert.equal(leaked.includes(secret), false, secret)
})

test('no open visit, or no row: nothing to show', () => {
  assert.equal(hidden.inquiryHiddenSiteVisit(null), null)
  assert.equal(hidden.inquiryHiddenSiteVisit(undefined), null)
  assert.equal(hidden.inquiryHiddenWorkshopVisit(null), null)
  // The names of a closed visit are never shown, even if a row carried them.
  assert.equal(hidden.inquiryHiddenSiteVisit({ ...fullRow, siteOpen: false }), null)
  assert.equal(hidden.inquiryHiddenWorkshopVisit({ ...fullRow, workshopOpen: false }), null)
})

test('a reader the database gives no names: the time alone', () => {
  // get_equipment_presence masks the names for a reader with no create key.
  const masked = {
    ...fullRow,
    siteSupervisorName: null,
    siteProjectNameAr: null,
    siteProjectNameEn: null,
    workshopSupervisorName: null,
  }
  assert.deepEqual(plain(hidden.inquiryHiddenSiteVisit(masked)), {
    projectNameAr: null,
    projectNameEn: null,
    foremanName: null,
    since: '2026-12-10T12:52:00.000Z',
  })
  assert.deepEqual(plain(hidden.inquiryHiddenWorkshopVisit(masked)), {
    ownerName: null,
    since: '2026-12-11T06:00:00.000Z',
  })
})

test('«الوضع الحالي» draws the hidden visit from those facts only', () => {
  const now = read('src', 'components', 'inquiry', 'InquiryNow.tsx')
  assert.match(now, /const hiddenSite = inquiryHiddenSiteVisit\(presence\)/)
  assert.match(now, /const hiddenWorkshop = inquiryHiddenWorkshopVisit\(presence\)/)
  // Inside a project: its name in the title, since when, the foreman.
  assert.match(
    now,
    /\} else if \(hiddenKey === 'site'\) \{\s+key = 'site'[\s\S]*?\{presenceProject \?\? t\('inquiryStateSite'\)\}[\s\S]*?since = hiddenSite\?\.since \?\? null\s+if \(hiddenSite\?\.foremanName\)\s+people\.push\(\{\s+icon: <UserCheck size=\{13\} \/>,\s+label: t\('inquiryForeman'\),\s+value: hiddenSite\.foremanName,\s+\}\)\s+\} else if \(hiddenKey\) \{/,
  )
  // Inside the workshop: who is responsible, since when, and the project the
  // stay is nested in.
  assert.match(
    now,
    /since = hiddenWorkshop\?\.since \?\? null\s+if \(hiddenWorkshop\?\.ownerName\)\s+people\.push\(\{\s+icon: <UserCheck size=\{13\} \/>,\s+label: t\('inquiryMovementOwner'\),\s+value: hiddenWorkshop\.ownerName,\s+\}\)\s+nestedSite = presenceNestedSite\s+\} else if \(hiddenExit && hiddenExitPlace\) \{/,
  )
  // The nested project box of a hidden visit: no company, the foreman alone.
  assert.match(
    now,
    /const presenceNestedSite: InquiryNestedSite \| null =\s+hiddenSite && presenceProject\s+\? \{\s+project: presenceProject,\s+company: null,\s+since: hiddenSite\.since,\s+people: hiddenSite\.foremanName\s+\? \[\s+\{\s+icon: <UserCheck size=\{13\} \/>,\s+label: t\('inquiryForeman'\),\s+value: hiddenSite\.foremanName,\s+\},\s+\]\s+: \[\],\s+\}\s+: null/,
  )
  // The card reads the presence row ONLY through the two helpers: no driver,
  // company, «ترقيم الشركة» or movement id of it reaches the screen.
  assert.doesNotMatch(now, /\bpresence\??\.\w/)
  // The old one-line «تابعة لمشروع» is gone: the box above replaces it.
  assert.doesNotMatch(now, /underProject/)
})

test('the helper picks its fields from the presence type, with no runtime import', () => {
  const lib = read('src', 'lib', 'inquiryHiddenVisit.ts')
  assert.match(lib, /import type \{ EquipmentPresence \} from '@\/lib\/equipmentPresence'/)
  assert.doesNotMatch(lib, /^import (?!type )/m)
  assert.match(
    lib,
    /'siteOpen' \| 'siteEntryAt' \| 'siteSupervisorName' \| 'siteProjectNameAr' \| 'siteProjectNameEn'/,
  )
  assert.match(lib, /'workshopOpen' \| 'workshopEntryAt' \| 'workshopSupervisorName'/)
  // The latest movement's id is read only to know it is masked
  // (tests/inquiryLastExit0240.test.cjs).
  assert.doesNotMatch(lib, /Driver|Company|Contractor|EntryId/)
})

test('the database already answers these names: no migration belongs to this change', () => {
  // get_equipment_presence (0195): the names also for a recorder, the entry
  // times for everyone it serves, the company masked. Whoever re-creates the
  // function keeps these lines, or the card falls back to «داخل مشروع» alone.
  const sql = read('supabase', 'migrations', '20261114120000_0195_nested_workshop_visits.sql')
  assert.match(sql, /CASE WHEN acc\.site_read OR \(s\.id IS NOT NULL AND v_can_record\) THEN ssup\.full_name END/)
  assert.match(sql, /CASE WHEN acc\.site_read OR \(s\.id IS NOT NULL AND v_can_record\) THEN pr\.name_ar END/)
  assert.match(sql, /CASE WHEN acc\.workshop_read OR \(w\.id IS NOT NULL AND v_can_record\) THEN wsup\.full_name END/)
  assert.match(sql, /CASE WHEN acc\.site_read THEN co\.name_ar END/)
})
