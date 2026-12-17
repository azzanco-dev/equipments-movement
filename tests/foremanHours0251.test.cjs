const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// Migration 0251 and the foremen's «ساعات التشغيل» (owner 2026-12-16: «رقم
// واحد بالشهر», «يظهر له الاساسي والاضافي لانه ممكن الPO ماوصل لسى»,
// «الاولى» — sales' word is final —, «الشركات والمشاريع تظهر فقط المسندة
// له», the Figma section «2ب · ساعات التشغيل للفورمان» approved).
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261216140000_0251_foreman_hours_entry.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8')

function fn(name) {
  const start = SQL.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return SQL.slice(start, SQL.indexOf('\n$$;', start))
}

/** Values from the vm realm, compared by their JSON. */
const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b)

function loadModule(relative, cache = new Map()) {
  const file = path.join(ROOT, 'src', `${relative}.ts`)
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file, exports)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'es2020' },
  }).outputText
  const localRequire = (specifier) => {
    if (!specifier.startsWith('@/')) throw new Error(`Unexpected import ${specifier}`)
    return loadModule(specifier.slice(2), cache)
  }
  vm.runInNewContext(code, { exports, require: localRequire }, { filename: file })
  return exports
}

test('0251 is one migration after 0250, LF only, no data rewrite', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0251_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0250_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  const outside = SQL.split('$$').filter((_, i) => i % 2 === 0).join('\n')
  // Only the catalogue row and its grants are inserted; no row is updated.
  assert.doesNotMatch(outside, /^\s*(UPDATE|DELETE FROM)\b/m)
  assert.match(outside, /INSERT INTO public\.permissions/)
  assert.match(outside, /WHERE r\.key IN \('supervisor', 'foreman_lead'\)/)
  // The new columns are nullable with no default: no row rewritten.
  assert.doesNotMatch(outside, /ADD COLUMN foreman_[a-z_]+ [^,\n]*DEFAULT/)
})

test('the readers carry no price and check the key first', () => {
  for (const name of ['foreman_hours_units', 'foreman_hours_counts', 'foreman_hours_options']) {
    const body = fn(name)
    assert.match(body, /PERFORM public\.assert_foreman_hours\(\);/)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
    assert.match(SQL, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon;`))
  }
  const slots = fn('foreman_hours_slots')
  assert.doesNotMatch(slots, /price|_due|margin|amount/)
  assert.match(slots, /foreman_card_allowed\(pr\.uid, c\.company_id, c\.project_id\)/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.foreman_hours_slots\(date\) FROM PUBLIC, anon, authenticated;/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.foreman_card_allowed\(uuid, uuid, uuid\) FROM PUBLIC, anon, authenticated;/)
})

test('the writer: his units only, under review, approved closed, stale refused', () => {
  const body = fn('foreman_record_card_months')
  assert.match(body, /PERFORM public\.assert_foreman_hours\(\);/)
  assert.match(body, /NOT public\.foreman_card_allowed\(v_uid, v_card\.company_id, v_card\.project_id\)/)
  assert.match(body, /'card_not_assigned'/)
  assert.match(body, /v_old\.status IN \('ready', 'invoiced'\)[\s\S]*'card_month_approved_locked'/)
  assert.match(body, /'card_month_changed'/)
  assert.ok((body.match(/'under_review'/g) ?? []).length >= 2)
  // The additional figure needs no contract rate here (0235's check is sales').
  assert.doesNotMatch(body, /additional_shift_pct_missing|card_month_effective_additional/)
  // The cards are locked in id order before the records.
  assert.match(body, /ORDER BY c\.id\s+FOR UPDATE/)
})

test('the return to the foreman needs sales.approve and a reason', () => {
  const body = fn('return_card_months_to_foreman')
  assert.match(body, /PERFORM public\.assert_sales_approve\(\);/)
  assert.match(body, /'return_reason_required'/)
  assert.match(body, /'card_month_not_from_foreman'/)
  assert.match(body, /status = 'draft'/)
  assert.match(SQL, /CREATE TRIGGER equipment_card_months_clear_return/)
})

test('the assignment rule is 0176: a company without project rows = all its projects', () => {
  const body = SQL.slice(SQL.indexOf('CREATE FUNCTION public.foreman_card_allowed('))
  assert.match(body, /NOT EXISTS \(\s+SELECT 1\s+FROM public\.profile_projects pp/)
  assert.match(body, /pp\.project_id = p_project_id/)
})

test('the helpers: drafts, items, the sales change and the errors', () => {
  const lib = loadModule('lib/foremanHours')
  const base = {
    card_id: 'c1', month: '2026-11-01', month_id: null, updated_at: null,
    foreman_status: 'pending', hours: null, days: null, additional_hours: null,
    additional_days: null, note: null, foreman_hours: null, foreman_days: null,
    foreman_additional_hours: null, foreman_additional_days: null, return_reason: null,
    card_rate_unit: 'month', equipment_code: 'A1',
  }
  assert.equal(lib.FOREMAN_HOURS_PAGE_SIZE, 50)
  // Nothing typed: nothing to send.
  assert.equal(lib.foremanSaveItem(base, { basic: '', extra: '', note: '' }), null)
  const item = lib.foremanSaveItem(base, { basic: '220', extra: '30', note: ' مطر ' })
  assert.equal(item.hours, 220)
  assert.equal(item.additional_hours, 30)
  assert.equal(item.note, 'مطر')
  assert.equal(item.expected_updated_at, null)
  // A day unit sends days and keeps hours 0 on a new record.
  const days = lib.foremanSaveItem({ ...base, card_rate_unit: 'day' }, { basic: '14', extra: '2', note: '' })
  assert.equal(days.hours, 0)
  assert.equal(days.days, 14)
  assert.equal(days.additional_days, 2)
  // Over 31 days is refused on the page.
  assert.equal(lib.foremanSaveItem({ ...base, card_rate_unit: 'day' }, { basic: '40', extra: '', note: '' }), null)
  // An approved month never sends; a sales change shows the foreman's figure.
  const approved = { ...base, month_id: 'm1', updated_at: 't', foreman_status: 'approved', hours: 220, foreman_hours: 240 }
  assert.equal(lib.foremanSaveItem(approved, { basic: '1', extra: '', note: '' }), null)
  assert.equal(lib.foremanSalesChangedFrom(approved), 240)
  assert.equal(lib.foremanSalesChangedFrom({ ...approved, foreman_hours: 220 }), null)
  // A returned month may be sent again as it is, with its timestamp.
  const returned = { ...base, month_id: 'm2', updated_at: '2026-12-16T10:00:00.123456+00:00', foreman_status: 'returned', hours: 260, return_reason: 'x' }
  const again = lib.foremanSaveItem(returned, lib.foremanInitialDraft(returned))
  assert.equal(again.hours, 260)
  assert.equal(again.expected_updated_at, '2026-12-16T10:00:00.123456+00:00')
  // Under review, unchanged: nothing to send.
  const review = { ...returned, foreman_status: 'review' }
  assert.equal(lib.foremanSaveItem(review, lib.foremanInitialDraft(review)), null)
  // The tokens.
  same(lib.foremanHoursErrorMessage({ message: 'card_month_changed', details: 'A094' }), { key: 'foremanHoursErrChanged', code: 'A094' })
  assert.equal(lib.foremanHoursErrorMessage({ message: 'boom' }).key, 'foremanHoursErrSave')
  // The filters: his pairs only, the projects narrowed to the company.
  const lists = lib.foremanFilterLists(
    [
      { company_id: 'a', company_name_ar: 'أ', company_name_en: null, project_id: 'p1', project_name_ar: '1', project_name_en: null, units: 3 },
      { company_id: 'b', company_name_ar: 'ب', company_name_en: null, project_id: 'p2', project_name_ar: '2', project_name_en: null, units: 1 },
    ],
    'a',
  )
  assert.equal(lists.companies.length, 2)
  same(lists.projects.map((p) => p.id), ['p1'])
})

test('the page is gated, listed for the foremen and wired', () => {
  const nav = read('src/lib/navPermissions.ts')
  assert.match(nav, /\{ key: 'hours', requires: \[\{ key: 'hours\.foreman_entry' \}\] \}/)
  assert.match(read('src/lib/navGroups.ts'), /items: \['dashboard', 'logs', 'inquiry', 'hours'\]/)
  const app = read('src/App.tsx')
  assert.match(app, /\{page === 'hours' && <ForemanHoursScreen \/>\}/)
  const screen = read('src/screens/operations/ForemanHoursScreen.tsx')
  assert.match(screen, /can\('hours\.foreman_entry'\)/)
  // No money on the foreman's page.
  assert.doesNotMatch(screen, /SalePrice|RiyalSign|client_due|estimateDue/)
  // The sales page: «ارجاع للفورمان» and the marks.
  const hub = read('src/screens/operations/OperationsHoursHubScreen.tsx')
  assert.match(hub, /returnCardMonthsToForeman\(\[row\.month_id\], reason\)/)
  assert.match(hub, /fetchForemanMarks\(ids, controller\.signal\)/)
  const hours = loadModule('lib/operationsHours')
  same(hours.hoursMenuActions('under_review', { manage: true, approve: true }, true), ['hold', 'return_foreman'])
  same(hours.hoursMenuActions('under_review', { manage: true, approve: true }), ['hold'])
  same(hours.hoursMenuActions('ready', { manage: true, approve: true }, true), ['hold', 'return', 'return_foreman'])
})

test('the new Arabic copy has no hamza on alif and the keys exist in both languages', () => {
  const tr = read('src/i18n/translations.ts')
  const keys = tr.match(/^\s+(foremanHours\w+|foremanReturn\w+|foremanEnteredBy|opsHubStatusReturnedToForeman):/gm) ?? []
  assert.equal(keys.length % 2, 0)
  assert.ok(keys.length >= 90)
  const arStart = tr.indexOf('foremanHoursStatusPending')
  const arBlock = tr.slice(arStart, tr.indexOf('opsHubStatusReturnedToForeman', arStart))
  assert.doesNotMatch(arBlock, /[أإآ]/)
})

test('each unit shows «ترقيم الشركة» and its plate or chassis (owner 2026-12-17)', () => {
  const screen = read('src/screens/operations/ForemanHoursScreen.tsx')
  assert.match(screen, /import \{ CompanyNumberChip, PlateOrChassis \} from '@\/components\/sales\/UnitIdentityCell'/)
  // The phone card: the chip and the plate beside the code.
  assert.equal((screen.match(/<CompanyNumberChip value=\{row\.contractor_equipment_code\} \/>/g) ?? []).length, 1)
  assert.equal((screen.match(/plate=\{row\.equipment_plate_number\}\s+chassis=\{row\.equipment_chassis_number\}/g) ?? []).length, 2)
  // The desktop table (owner «اضف عمود لترقيم الشركة», «وعمود للوحة او
  // الشاصي»): two columns of their own after the unit, a dash when empty;
  // the table from xl, the cards below it.
  assert.match(screen, /\{t\('foremanHoursColUnit'\)\}<\/th>\s+\{\/\*[^*]*\*\/\}\s+<th className=\{head\}>\{t\('contractorEquipmentCode'\)\}<\/th>\s+<th className=\{head\}>\{t\('eqListColPlate'\)\}<\/th>/)
  assert.match(screen, /const companyNumber = displayCompanyNumber\(row\.contractor_equipment_code\)/)
  assert.equal((screen.match(/<div className="text-muted">—<\/div>/g) ?? []).length >= 2, true)
  assert.match(screen, /className="flex flex-col gap-3 xl:hidden"/)
  assert.match(screen, /className="hidden overflow-hidden xl:block"/)
  // The widths are percentages summing to 100 (no empty room after the note),
  // and no LTR code carries text-start (it put the codes on the far side).
  const widths = [...screen.matchAll(/<col className="w-\[(\d+)%\]" \/>/g)].map((m) => Number(m[1]))
  assert.equal(widths.length, 9)
  assert.equal(widths.reduce((a, b) => a + b, 0), 100)
  assert.doesNotMatch(screen, /dir="ltr" className="[^"]*text-start/)
  // One rule for the cells: top-aligned on their header's edge (owner
  // 2026-12-17, the ragged rows).
  assert.match(screen, /const cell = 'px-2 py-2 text-start align-top'/)
  assert.doesNotMatch(screen, /align-middle/)
  // The reader already returns both facts; the search matches them.
  const sql = SQL.slice(SQL.indexOf('CREATE FUNCTION public.foreman_hours_units('))
  assert.match(sql, /contractor_equipment_code text/)
  assert.match(sql, /strpos\(lower\(COALESCE\(s\.contractor_equipment_code, ''\)\), lower\(v_search\)\) > 0/)
  assert.match(sql, /strpos\(lower\(COALESCE\(s\.equipment_plate_number, ''\)\), lower\(v_search\)\) > 0/)
})

test('the note is typed in its editor and reaches the row only with «تم» (owner 2026-12-17)', () => {
  const screen = read('src/screens/operations/ForemanHoursScreen.tsx')
  const start = screen.indexOf('function NoteControl(')
  const body = screen.slice(start, screen.indexOf('\nfunction ', start + 10))
  // The textarea writes the editor's own text, never the row's draft.
  assert.match(body, /value=\{text\}\s+onChange=\{\(event\) => setText\(event\.target\.value\)\}/)
  assert.doesNotMatch(body, /onChange=\{\(event\) => onDraft/)
  // Opening starts from the row's note; «تم» commits and closes; the other
  // ways out only close.
  assert.match(body, /if \(next\) setText\(draft\.note\)/)
  assert.match(body, /onDraft\(\{ note: text \}\)\s+setOpen\(false\)/)
  assert.match(body, /<PopoverClose asChild>\s+<Button size="sm" variant="outline">\s+\{t\('cancel'\)\}/)
})
