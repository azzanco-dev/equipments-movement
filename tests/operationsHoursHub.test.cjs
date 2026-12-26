// «ساعات التشغيل» stage 3 (owner 2026-12-06, the Figma frames «ساعات
// التشغيل / الصفحة» and «/ الجوال»): the hub over migration 0225. Static
// checks of the calls, the screen and the translations, and the pure
// helpers of src/lib/operationsHours.ts.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const code = (source) => source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    out,
    {
      exports,
      Intl,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('operationsHours')
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const DATA = code(read('src', 'lib', 'operationsHoursData.ts'))
const SCREEN = read(
  'src',
  'screens',
  'operations',
  'OperationsHoursHubScreen.tsx',
)
const APP = read('src', 'App.tsx')
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261206100000_0225_card_month_review.sql',
)
const HAMZA_ALIF = /[أإآ]/

const rpcCall = (name) => {
  const start = DATA.indexOf(`rpc('${name}'`)
  assert.ok(start >= 0, `${name} is called`)
  const next = DATA.indexOf("rpc('", start + 5)
  const body = DATA.slice(start, next < 0 ? undefined : next)
  return [
    ...new Set([...body.matchAll(/(p_[a-z_]+)\s*:/g)].map((m) => m[1])),
  ].sort()
}
const migrationParams = (name) => {
  const match = MIGRATION.match(
    new RegExp(
      `CREATE FUNCTION public\\.${name}\\(([\\s\\S]*?)\\)\\s*\\n?RETURNS`,
    ),
  )
  assert.ok(match, `${name} exists in 0225`)
  return [...match[1].matchAll(/(p_[a-z_]+)\s/g)].map((m) => m[1]).sort()
}

test('the three readers and every writer use the named parameters of 0225', () => {
  for (const name of [
    'sales_hours_hub',
    'sales_hours_attention',
    'sales_hours_rows',
    'record_equipment_card_months',
    'set_project_month_standard_hours',
    'submit_card_months',
    'approve_card_months',
    'return_card_months',
    'hold_card_month',
    'release_card_month_hold',
  ])
    assert.deepEqual(rpcCall(name), migrationParams(name), name)
})

test('the batch items carry the 0225 keys', () => {
  for (const key of [
    'card_id',
    'hours',
    'days',
    'additional_hours',
    'additional_days',
    'note',
    'submit',
  ])
    assert.match(DATA, new RegExp(`${key}:\\s*item\\.`), key)
})

test('statuses → badge and action', () => {
  const badge = (status) => plain(lib.HOURS_STATUS_BADGE[status])
  assert.deepEqual(badge('pending'), {
    tone: 'neutral',
    label: 'opsHubStatusPending',
  })
  // Saved hours not sent yet read «محفوظة، لم ترسل», not like an empty row.
  assert.deepEqual(badge('draft'), {
    tone: 'neutral',
    label: 'opsHubStatusDraft',
  })
  assert.deepEqual(badge('under_review'), {
    tone: 'info',
    label: 'opsHubStatusReview',
  })
  assert.deepEqual(badge('ready'), {
    tone: 'warning',
    label: 'opsHubStatusReady',
  })
  assert.deepEqual(badge('held'), { tone: 'danger', label: 'opsHubStatusHeld' })
  assert.deepEqual(badge('invoiced'), {
    tone: 'success',
    label: 'opsHubStatusInvoiced',
  })

  const all = { manage: true, approve: true }
  // 0229: hours typed by sales are ready at once, so a unit with no record
  // has no action; «ارسال للمراجعة» is left for a stored draft.
  assert.equal(lib.hoursPrimaryAction('pending', all), null)
  assert.equal(lib.hoursPrimaryAction('draft', all), 'submit')
  assert.equal(lib.hoursPrimaryAction('under_review', all), 'approve')
  // A ready month shows its badge alone: the hold lives in the row menu
  // (owner 2026-12-07).
  assert.equal(lib.hoursPrimaryAction('ready', all), null)
  assert.equal(lib.hoursPrimaryAction('held', all), null)
  assert.equal(lib.hoursPrimaryAction('invoiced', all), null)
  // The permissions: manage sends, approve approves and holds.
  assert.equal(
    lib.hoursPrimaryAction('draft', { manage: false, approve: true }),
    null,
  )
  assert.equal(
    lib.hoursPrimaryAction('under_review', { manage: true, approve: false }),
    null,
  )
  assert.deepEqual(plain(lib.hoursMenuActions('held', all)), ['release'])
  assert.deepEqual(plain(lib.hoursMenuActions('ready', all)), [
    'hold',
    'return',
  ])
  assert.deepEqual(plain(lib.hoursMenuActions('under_review', all)), ['hold'])
  assert.deepEqual(plain(lib.hoursMenuActions('pending', all)), ['hold'])
  assert.deepEqual(plain(lib.hoursMenuActions('draft', all)), ['hold'])
  assert.deepEqual(plain(lib.hoursMenuActions('invoiced', all)), [])
  assert.deepEqual(
    plain(lib.hoursMenuActions('ready', { manage: true, approve: false })),
    [],
  )
})

test('the due breakdown of an hourly, a monthly and a daily unit (the frame)', () => {
  // Hourly: 220 h × 100 + 100 h × 100 × 70%.
  assert.equal(lib.estimateDue(100, 'hour', 220, 260), 22000)
  assert.equal(lib.estimateAdditionalDue(100, 'hour', 100, 260, 70), 7000)
  assert.equal(
    lib.dueBreakdownText(
      lib.dueBreakdown({
        unit: 'hour',
        price: 100,
        basic: 22000,
        additional: 7000,
      }),
      'شهر',
    ),
    '22,000 + 7,000',
  )
  // Monthly: 62,000 / month, 248 of 260 hours.
  assert.equal(lib.estimateDue(62000, 'month', 248, 260), 59138.46)
  assert.equal(
    lib.dueBreakdownText(
      lib.dueBreakdown({
        unit: 'month',
        price: 62000,
        basic: 59138.46,
        additional: 0,
      }),
      'شهر',
    ),
    '62,000 / شهر',
  )
  // Daily: 24 days × 1,200 + 6 days × 1,200 × 70%.
  assert.equal(lib.estimateDue(1200, 'day', 24, 260), 28800)
  assert.equal(lib.estimateAdditionalDue(1200, 'day', 6, 260, 70), 5040)
  assert.equal(
    lib.dueBreakdownText(
      lib.dueBreakdown({
        unit: 'day',
        price: 1200,
        basic: 28800,
        additional: 5040,
      }),
      'شهر',
    ),
    '28,800 + 5,040',
  )
  // No extra: the basic alone; an extra without a percentage: null.
  assert.equal(
    lib.dueBreakdownText(
      lib.dueBreakdown({
        unit: 'hour',
        price: 100,
        basic: 22000,
        additional: 0,
      }),
      'شهر',
    ),
    '22,000',
  )
  assert.equal(lib.estimateAdditionalDue(100, 'hour', 30, 260, null), null)
})

test('the count words', () => {
  assert.equal(lib.projectsWords(1, 'ar'), 'مشروع واحد')
  assert.equal(lib.projectsWords(3, 'ar'), '3 مشاريع')
  assert.equal(lib.projectsWords(26, 'ar'), '26 مشروعا')
  assert.equal(lib.otherProjectsWords(19, 'ar'), '19 مشروعا اخر')
  assert.equal(lib.unitsNoun(212, 'ar'), 'معدة')
  assert.equal(lib.unitsNoun(4, 'ar'), 'معدات')
})

test('the changed-rows payload: one figure by the price unit', () => {
  const base = {
    slot_id: 's',
    card_id: 'c',
    recorded: true,
    hours: 220,
    days: null,
    additional_hours: 100,
    additional_days: null,
    note: 'n',
    status: 'under_review',
    card_rate_unit: 'hour',
  }
  assert.equal(lib.slotSaveItem(base, { basic: '220', extra: '100' }), null)
  assert.deepEqual(plain(lib.slotSaveItem(base, { basic: '230', extra: '' })), {
    card_id: 'c',
    hours: 230,
    days: null,
    additional_hours: 0,
    additional_days: null,
    note: 'n',
  })
  const day = {
    ...base,
    recorded: false,
    hours: null,
    additional_hours: null,
    note: null,
    card_rate_unit: 'day',
  }
  assert.deepEqual(plain(lib.slotSaveItem(day, { basic: '24', extra: '6' })), {
    card_id: 'c',
    hours: 0,
    days: 24,
    additional_hours: null,
    additional_days: 6,
    note: null,
  })
  assert.equal(
    lib.slotSaveItem(
      { ...base, status: 'invoiced' },
      { basic: '1', extra: '' },
    ),
    null,
  )
  assert.equal(lib.slotDraftInvalid(day, { basic: '40', extra: '' }), true)
  assert.equal(lib.isValidStandardHours('260'), true)
  assert.equal(lib.isValidStandardHours('745'), false)
})

test('the error tokens map to keys, never the raw text', () => {
  assert.equal(
    lib.hoursHubErrorMessage({ message: 'additional_shift_pct_missing' }),
    'opsHubErrPctMissing',
  )
  assert.equal(
    lib.hoursHubErrorMessage({ message: 'invalid_additional_hours' }),
    'opsHubErrAdditionalHours',
  )
  assert.equal(
    lib.hoursHubErrorMessage({ message: 'boom' }),
    'opsHubActionFailed',
  )
  for (const token of Object.keys(lib.HOURS_HUB_ERROR_MESSAGES))
    if (
      ![
        'invalid_card',
        'invalid_month',
        'invalid_hours',
        'invalid_days',
        'invalid_note',
        'invalid_items',
        'month_outside_card',
        'month_in_future',
        'sales_manage_required',
        'sales_approve_required',
        // 0254: the «التشغيل» keys replaced the two above in the writers.
        'hours_manage_required',
        'hours_approve_required',
        'card_month_not_found',
        // Raised by the note-only save of the later migration.
        'card_month_recorded',
      ].includes(token)
    )
      assert.ok(MIGRATION.includes(`'${token}'`), `${token} is raised by 0225`)
})

test('the screen: permissions, URL state, mounted on the hours route', () => {
  assert.match(SCREEN, /can\('sales\.view'\)/)
  // 0254: typing / approving the hours are the «التشغيل» keys; the
  // invoice from the hours stays sales.manage.
  assert.match(SCREEN, /const canManage = can\('hours\.manage'\)/)
  assert.match(SCREEN, /const canApprove = can\('hours\.approve'\)/)
  assert.match(SCREEN, /const canInvoice = can\('sales\.manage'\)/)
  assert.match(SCREEN, /!canView \? null/)
  for (const key of ["'month'", "'company'", "'project'"])
    assert.ok(SCREEN.includes(key), key)
  assert.match(SCREEN, /<ToastProvider>/)
  // Mounted since 0225 was applied (2026-12-07): the hours route loads the hub.
  assert.match(
    APP,
    /import\('@\/screens\/operations\/OperationsHoursHubScreen'\)\.then\(\s*\(module\) => module\.OperationsHoursHubScreen/,
  )
  assert.match(
    APP,
    /\{page === 'operations\/hours' && <OperationsHoursScreen \/>\}/,
  )
  assert.match(SCREEN, /window\.history\.replaceState\(/)
  assert.doesNotMatch(SCREEN, /pushState/)
})

test('the two translation blocks exist and the Arabic one has no hamza letters', () => {
  const blocks = [
    ...read('src', 'i18n', 'translations.ts').matchAll(
      /\/\/ operations-hours-hub \(2026-12-06\)\n([\s\S]*?)\/\/ end operations-hours-hub/g,
    ),
  ].map((match) => match[1])
  assert.equal(blocks.length, 2)
  const keys = (block) =>
    [...block.matchAll(/^\s+(\w+):/gm)].map((match) => match[1]).sort()
  assert.deepEqual(keys(blocks[0]), keys(blocks[1]))
  assert.doesNotMatch(blocks[0], HAMZA_ALIF)
  for (const banned of ['بنجاح', 'يرجى', 'حدث خطا', 'لم يتم', 'اضغط', 'انقر'])
    assert.ok(!blocks[0].includes(banned), banned)
})

// The owner's notes of 2026-12-07 (the hub tried on localhost).
const HOURS_DIR = path.join('src', 'components', 'operations', 'hours')
const component = (name) => read(HOURS_DIR, `${name}.tsx`)

test('the search by equipment is server-side, narrow and limited', () => {
  const start = DATA.indexOf('export async function searchHoursUnits')
  assert.ok(start >= 0, 'searchHoursUnits exists')
  const body = DATA.slice(start, DATA.indexOf('\n}\n', start))
  assert.match(body, /\.from\('sales_card_month_slots'\)/)
  assert.match(body, /\.eq\('month', monthStartOf\(month\)\)/)
  assert.match(body, /buildSearchFilter\(HOURS_UNIT_SEARCH_FIELDS/)
  assert.match(body, /\.limit\(HOURS_UNIT_SEARCH_LIMIT\)/)
  assert.match(body, /unwrapRows/)
  assert.match(
    DATA,
    // 0227: «ترقيم الشركة» too, to show why a unit matched.
    /HOURS_UNIT_SEARCH_SELECT =\s*'card_id,equipment_code,company_id,project_id,contractor_equipment_code'/,
  )
  assert.match(DATA, /HOURS_UNIT_SEARCH_LIMIT = 20/)
  const hook = read(HOURS_DIR, 'useHoursUnitSearch.ts')
  assert.match(hook, /HOURS_UNIT_SEARCH_DEBOUNCE_MS = 300/)
  assert.match(hook, /controller\.abort\(\)/)
  // The matches by project, each unit once.
  const byProject = lib.unitMatchesByProject([
    { card_id: 'a', equipment_code: 'A1', company_id: 'c', project_id: 'p' },
    { card_id: 'a', equipment_code: 'A1', company_id: 'c', project_id: 'p' },
    { card_id: 'b', equipment_code: 'A12', company_id: 'c', project_id: 'p' },
    { card_id: 'd', equipment_code: 'A13', company_id: 'c', project_id: 'q' },
  ])
  assert.deepEqual(
    plain(
      byProject
        .get(lib.hubRowKey({ company_id: 'c', project_id: 'p' }))
        .map((unit) => unit.card_id),
    ),
    ['a', 'b'],
  )
  assert.equal(byProject.size, 2)
})

test('the layout: no description, tabs on the title row, no page scroll from lg', () => {
  assert.doesNotMatch(SCREEN, /description=\{t\('opsHubPageDesc'\)\}/)
  assert.match(SCREEN, /actions=\{\s*canView \? \(\s*<HoursMonthBar/)
  // Owner 2026-12-08: the page is as tall as the window under the header
  // and only the projects list and the units scroll, inside their cards.
  assert.match(SCREEN, /lg:h-\[calc\(100dvh-8rem\)\] lg:min-h-\[30rem\]/)
  assert.match(
    SCREEN,
    /flex min-h-0 flex-1 flex-col gap-4 min-\[1380px\]:flex-row/,
  )
  assert.doesNotMatch(SCREEN, /sticky/)
  assert.match(component('HoursProjectsList'), /max-h-full min-h-0/)
  assert.match(component('HoursProjectsList'), /overflow-y-auto/)
  const panel = component('HoursProjectPanel')
  assert.match(panel, /lg:max-h-full lg:min-h-0/)
  assert.match(panel, /lg:min-h-0 lg:overflow-y-auto/)
  assert.match(panel, /<HoursUnitsHead\s+className="sticky top-0/)
  // «يحتاج انتباهك» left the page the same day and is no longer read.
  assert.doesNotMatch(SCREEN, /HoursAttention\b|fetchHoursAttention/)
  assert.match(component('HoursFigures'), /h-12/)
})

test('the keyboard: one handler, data attributes on the figure fields', () => {
  const row = component('HoursUnitRow')
  assert.match(row, /export function moveFigureFocus/)
  assert.match(row, /data-hours-figure=\{kind\}/)
  assert.match(row, /data-hours-layout=\{layout\}/)
  for (const key of ["'ArrowDown'", "'ArrowUp'", "'Enter'"])
    assert.ok(row.includes(key), key)
  assert.match(component('HoursProjectPanel'), /onKeyDown=\{moveFigureFocus\}/)
})

test('every loading state is a skeleton', () => {
  assert.match(
    component('HoursProjectPanel'),
    /if \(loading\) return <HoursProjectPanelSkeleton \/>/,
  )
  assert.match(
    SCREEN,
    /hubState === 'loading' \? \(\s*<HoursProjectPanelSkeleton \/>/,
  )
  assert.match(
    component('HoursProjectsList'),
    /<HoursProjectPickerSkeleton \/>/,
  )
  assert.match(component('HoursMonthBar'), /<PageBar/)
  for (const name of [
    'HoursProjectPanel',
    'HoursProjectsList',
    'HoursMonthBar',
  ])
    assert.doesNotMatch(component(name), /Spinner/, name)
})

// The owner's notes of 2026-12-08: a note for each unit's hours, and the
// multi-select of the units.
test('the note of a unit: the draft note in the item, a note-only change, the 500 limit', () => {
  const base = {
    slot_id: 's',
    card_id: 'c',
    month_id: 'm',
    recorded: true,
    hours: 220,
    days: null,
    additional_hours: null,
    additional_days: null,
    note: 'old',
    status: 'draft',
    display_status: 'draft',
    card_rate_unit: 'hour',
  }
  assert.equal(lib.HOURS_NOTE_MAX, 500)
  assert.equal(lib.initialDraft(base).note, 'old')
  assert.equal(lib.initialDraft({ ...base, note: null }).note, '')
  // Unchanged (the stored note, or the same note with spaces).
  assert.equal(
    lib.slotSaveItem(base, { basic: '220', extra: '', note: ' old ' }),
    null,
  )
  // A note-only change makes an item with the draft note.
  assert.deepEqual(
    plain(lib.slotSaveItem(base, { basic: '220', extra: '', note: ' new ' })),
    {
      card_id: 'c',
      hours: 220,
      days: null,
      additional_hours: null,
      additional_days: null,
      note: 'new',
    },
  )
  // A cleared note is sent as none.
  assert.equal(
    plain(lib.slotSaveItem(base, { basic: '220', extra: '', note: '  ' })).note,
    null,
  )
  // A figure change sends the draft note, not the stored one.
  assert.equal(
    plain(lib.slotSaveItem(base, { basic: '230', extra: '', note: 'x' })).note,
    'x',
  )
  // A note alone on a month with no record is a NOTE-ONLY item (owner
  // 2026-12-08): no hours, the unit stays pending.
  const pending = {
    ...base,
    recorded: false,
    hours: null,
    note: null,
    pending_note: null,
    status: null,
    display_status: 'pending',
  }
  assert.deepEqual(
    plain(lib.slotSaveItem(pending, { basic: '', extra: '', note: ' x ' })),
    {
      card_id: 'c',
      hours: null,
      days: null,
      additional_hours: null,
      additional_days: null,
      note: 'x',
    },
  )
  // The draft starts from the pending note of an unrecorded row, from the
  // record's note of a recorded one.
  const withPending = { ...pending, pending_note: 'why' }
  assert.equal(lib.initialDraft(withPending).note, 'why')
  assert.equal(lib.initialDraft({ ...base, pending_note: 'z' }).note, 'old')
  // Unchanged pending note: no save. Cleared: note null.
  assert.equal(
    lib.slotSaveItem(withPending, { basic: '', extra: '', note: ' why ' }),
    null,
  )
  assert.equal(
    plain(lib.slotSaveItem(withPending, { basic: '', extra: '', note: '  ' }))
      .note,
    null,
  )
  assert.equal(
    plain(lib.slotSaveItem(withPending, { basic: '', extra: '', note: '  ' }))
      .hours,
    null,
  )
  // No note, an extra without a basic, or a recorded row with a cleared
  // basic: no save.
  assert.equal(
    lib.slotSaveItem(pending, { basic: '', extra: '', note: '  ' }),
    null,
  )
  assert.equal(
    lib.slotSaveItem(pending, { basic: '', extra: '5', note: 'x' }),
    null,
  )
  assert.equal(
    lib.slotSaveItem(base, { basic: '', extra: '', note: 'x' }),
    null,
  )
  // An empty basic with a note is not invalid.
  assert.equal(
    lib.slotDraftInvalid(pending, { basic: '', extra: '', note: 'x' }),
    false,
  )
  assert.equal(
    lib.HOURS_HUB_ERROR_MESSAGES.card_month_recorded,
    'opsHubErrMonthRecorded',
  )
  assert.equal(lib.slotNoteWritable, undefined)
  // Longer than 500: invalid and not saved; exactly 500 is fine.
  const long = 'a'.repeat(501)
  assert.equal(
    lib.slotDraftInvalid(base, { basic: '220', extra: '', note: long }),
    true,
  )
  assert.equal(
    lib.slotSaveItem(base, { basic: '220', extra: '', note: long }),
    null,
  )
  assert.equal(
    lib.slotDraftInvalid(base, {
      basic: '220',
      extra: '',
      note: 'a'.repeat(500),
    }),
    false,
  )
  // An invoiced month never saves.
  assert.equal(
    lib.slotSaveItem(
      { ...base, status: 'invoiced', display_status: 'invoiced' },
      { basic: '220', extra: '', note: 'new' },
    ),
    null,
  )
})

test('the bulk actions take only the units each one may act on', () => {
  const unit = (id, status, display, monthId = `m-${id}`) => ({
    card_id: id,
    month_id: status ? monthId : null,
    status,
    display_status: display,
  })
  const rows = [
    unit('pending', null, 'pending'),
    unit('pendingTyped', null, 'pending'),
    unit('draft', 'draft', 'draft'),
    unit('draftTyped', 'draft', 'draft'),
    unit('draftHeld', 'draft', 'held'),
    unit('review', 'under_review', 'under_review'),
    unit('reviewTyped', 'under_review', 'under_review'),
    unit('reviewHeld', 'under_review', 'held'),
    unit('ready', 'ready', 'ready'),
    unit('readyHeld', 'ready', 'held'),
    unit('invoiced', 'invoiced', 'invoiced'),
    unit('notSelected', 'draft', 'draft'),
  ]
  const selected = new Set(
    rows.map((row) => row.card_id).filter((id) => id !== 'notSelected'),
  )
  const changed = new Set(['pendingTyped', 'draftTyped', 'reviewTyped'])
  const all = { manage: true, approve: true }

  // 0229: the send takes the stored drafts only (a typed change is saved
  // as ready, a unit with no record has nothing to send).
  assert.deepEqual(plain(lib.bulkSubmitIds(rows, selected, changed, all)), [
    'm-draft',
  ])
  assert.deepEqual(
    plain(
      lib.bulkSubmitIds(rows, selected, changed, {
        manage: false,
        approve: true,
      }),
    ),
    [],
  )

  assert.deepEqual(plain(lib.bulkApproveIds(rows, selected, changed, all)), [
    'm-review',
  ])
  assert.deepEqual(
    plain(
      lib.bulkApproveIds(rows, selected, changed, {
        manage: true,
        approve: false,
      }),
    ),
    [],
  )

  assert.deepEqual(plain(lib.bulkReturnIds(rows, selected, all)), ['m-ready'])
  assert.deepEqual(
    plain(lib.bulkReturnIds(rows, selected, { manage: true, approve: false })),
    [],
  )

  assert.equal(lib.slotSelectable(unit('x', 'invoiced', 'invoiced')), false)
  assert.equal(lib.slotSelectable(unit('x', 'ready', 'held')), true)
})

test('the row renders the checkbox and the note control; the panel the bulk line', () => {
  const row = component('HoursUnitRow')
  assert.match(row, /<Checkbox\b/)
  assert.match(row, /disabled=\{busy \|\| !slotSelectable\(row\)\}/)
  assert.match(row, /MessageSquareText/)
  assert.match(row, /<Textarea\b[\s\S]*?maxLength=\{HOURS_NOTE_MAX\}/)
  assert.match(row, /noteControl\('wide'\)/)
  assert.match(row, /noteControl\('phone'\)/)
  // Owner 2026-12-22 («بوردر للصف الي عليه ملاحظة», then «جرب تعطي الصف لون
  // خفيف»): the card of a row with a note has the note's blue as a thin
  // border and a light fill, red while the note is too long; the fill alone
  // was tried and the border came back («رجع البوردر»). The mark of a
  // searched unit (the thicker ring) still wins.
  assert.match(
    row,
    /highlighted\s+\? 'bg-info-soft ring-2 ring-info'\s+: noteText\s+\? noteInvalid\s+\? 'border-danger bg-danger-soft'\s+: 'border-info bg-info-soft'\s+: 'bg-bg',/,
  )
  // No new fixed column: the checkbox sits inside the unit column and the
  // note under the «…» menu, so the unit column keeps its room at 1440 px
  // (a 20 px select column and a 60 px menu column pushed the row out).
  // 2026-12-22: only where the row itself is at least 1130 px wide the note
  // stands BESIDE the menu (a 60 px column), so the row is one button tall.
  assert.doesNotMatch(row, /HOURS_COLS\.select/)
  assert.match(
    row,
    /menu: 'xl:w-7 xl:shrink-0 \[@container\(min-width:1130px\)\]:!w-\[60px\]'/,
  )
  assert.match(
    row,
    /'flex flex-col items-center gap-1 \[@container\(min-width:1130px\)\]:flex-row \[@container\(min-width:1130px\)\]:items-start',\s+HOURS_COLS\.menu,[\s\S]*?rowMenu\(false\)\}\s*\{noteControl\('wide'\)/,
  )
  // The phone card reads the note on its own line; the «…» stays small.
  assert.match(row, /noteText \|\| t\('opsHubNoteAdd'\)/)
  assert.doesNotMatch(row, /phonePrimary \? 'md'/)
  const panel = component('HoursProjectPanel')
  assert.match(panel, /selectAll=\{selectAllBox\(\)\}/)
  assert.match(panel, /opsHubClearSelection/)
  // One call per bulk action in the screen.
  assert.match(SCREEN, /submitCardMonths\(submitIds\)/)
  // 0229: nothing is saved with `submit` any more.
  assert.doesNotMatch(SCREEN, /submit: true/)
  assert.match(SCREEN, /approveCardMonths\(approveIds\)/)
  assert.match(SCREEN, /returnCardMonths\(ids\)/)
  assert.match(
    SCREEN,
    /setSelection\(new Set\(\)\)\n\s*\}, \[companyId, projectId, month\]\)/,
  )
})

test('the visit dates of a row: the entry in every month, the exit whenever it left', () => {
  const month = '2026-11'
  // Entered in an earlier month and still inside (owner 2026-12-15: the
  // entry date shows in every month, not only in its own).
  assert.deepEqual(plain(lib.slotVisitMarks('2026-09-03', null, month)), {
    entered: '03/09/2026',
    exited: null,
  })
  // No entry date known: nothing to show.
  assert.deepEqual(plain(lib.slotVisitMarks(null, null, month)), {
    entered: null,
    exited: null,
  })
  // Entered and left inside the month: both, the exit marked as partial.
  assert.deepEqual(
    plain(lib.slotVisitMarks('2026-11-05', '2026-11-15', month)),
    {
      entered: '05/11/2026',
      exited: { date: '15/11/2026', inMonth: true },
    },
  )
  // Left in a later month (owner 2026-12-08: the exit date shows whenever
  // the unit has left): the same date look («وحّد عرض التاريخ»), not a
  // partial month.
  assert.deepEqual(
    plain(lib.slotVisitMarks('2026-09-03', '2026-12-03', month)),
    {
      entered: '03/09/2026',
      exited: { date: '03/12/2026', inMonth: false },
    },
  )
  const row = component('HoursUnitRow')
  assert.match(row, /slotVisitMarks\(/)
  assert.match(row, /visitMarks\.exited\.inMonth && 'font-medium text-warning'/)
})

test('the section heads of the projects list are tinted rectangles by status', () => {
  const list = component('HoursProjectsList')
  assert.match(list, /entry: 'bg-surface-hover text-fg'/)
  assert.match(list, /review: 'bg-info-soft text-info'/)
  assert.match(list, /billing: 'bg-warning-soft text-warning'/)
  assert.match(list, /done: 'bg-success-soft text-success'/)
  assert.match(list, /rounded-md px-2.5 py-1.5 text-.13px. font-bold/)
  assert.match(list, /HOURS_STAGE_HEAD.group.stage./)
})

// Owner 2026-12-12: «اضف اسم المورد تحت رقم المعدة والنوع واللوحة خليه جنب
// الرقم في ساعات التشغيل».
test('the unit cell: the plate beside the code, the type, then the supplier', () => {
  const row = component('HoursUnitRow')
  const start = row.indexOf('const identity = (')
  const cell = row.slice(start, row.indexOf('</div>', start))
  // The plate sits in the code's line. Owner 2026-12-22 («ظهور رقم الR اهم
  // من اللوحة والشاصي»): «ترقيم الشركة» and its copy button come right after
  // the code, the plate or the chassis after them, and the line wraps, so
  // the plate is what moves down when the room is short.
  const firstLine = cell.slice(0, cell.indexOf('</span>\n      {row.equipment_type'))
  assert.match(firstLine, /<PlateOrChassis\s+plate=\{row\.equipment_plate_number\}/)
  // A press on the chip copies it: no copy button beside it.
  const chipAt = firstLine.indexOf('<CompanyNumberCopyChip value={row.contractor_equipment_code} />')
  assert.ok(chipAt > 0 && chipAt < firstLine.indexOf('<PlateOrChassis'))
  assert.match(
    firstLine,
    /className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1\.5 gap-y-0\.5 self-start"/,
  )
  // Then the type on its own line, then the supplier.
  const type = cell.indexOf('{row.equipment_type}')
  const supplier = cell.indexOf('{supplierLine}')
  assert.ok(type > 0 && supplier > type)
  assert.equal((cell.match(/<PlateOrChassis/g) ?? []).length, 1)
  // Owner 2026-12-22 («شيلها من ساعات التشغيل, فاتورة جديدة, فواتير
  // الموردين», «باستثناء اسماء الموردين»): the supplier's name only; the fixed
  // owner names (Al-Azani, Takween, F, B) are not written under the unit.
  assert.match(row, /const supplierLine = row\.equipment_lessor_name\?\.trim\(\) \?\? ''/)
  assert.match(cell, /\{supplierLine && \(/)
  assert.doesNotMatch(row, /ownershipBadge|ownerLine/)
  // Arabic letters that hang below the line are not cut: the safe truncation.
  assert.match(
    cell,
    /className="truncate-safe w-full min-w-0 text-xs leading-5 text-muted \[@container\(min-width:1130px\)\]:hidden"/,
  )
  assert.doesNotMatch(cell, /[" ]truncate[" ]/)
  // The name comes with the row's read: no extra query.
  const data = read('src', 'lib', 'operationsHoursData.ts')
  assert.match(data, /pending_note,entry_log_id,equipment_lessor_name'/)
  const types = read('src', 'lib', 'operationsHours.ts')
  assert.match(types, /equipment_lessor_name: string \| null/)
})

// Owner 2026-12-22 («نبغى نقلل ارتفاع الصف, فممكن نوزع البيانات على اعمدة؟»,
// then «ابنيه مباشرة على اللوكل»): where the row has the room, the unit
// column's five lines stand in columns. The room is the row's own width (a
// container query), because the projects list beside the panel takes 340 px.
test('a wide row spreads the unit column: unit, supplier, rental contract', () => {
  const row = component('HoursUnitRow')
  assert.match(row, /export const HOURS_ROW_CONTAINER = '\[container-type:inline-size\]'/)
  // Two columns from 930 px (unit | contract), three from 1130 px. 930 and
  // not 980: inside the 1700 px page frame a row is 976 px wide at most, and
  // the two columns must show there.
  assert.match(
    row,
    /export const HOURS_UNIT_GRID =\s+'\[@container\(min-width:930px\)\]:grid \[@container\(min-width:930px\)\]:grid-cols-\[minmax\(0,1fr\)_148px\] \[@container\(min-width:930px\)\]:items-start \[@container\(min-width:930px\)\]:gap-x-3 \[@container\(min-width:1130px\)\]:!grid-cols-\[minmax\(0,1fr\)_140px_156px\]'/,
  )
  // The card and the header row are the containers, of the same width.
  assert.match(row, /duration-1000 ease-out',\s+HOURS_ROW_CONTAINER,/)
  assert.match(
    row,
    /'hidden px-\[15px\] text-xs text-muted xl:block',\s+HOURS_ROW_CONTAINER,\s+className,/,
  )
  // The wide row: the identity, the supplier's own cell (kept for a unit
  // with no supplier, so the contracts line up; it holds a dash there, owner
  // 2026-12-22 «حط placeholder للعزاني و f and b and tk في الساعات»), then
  // the contract with the visit dates under it.
  const wide = row.slice(
    row.indexOf('{/* From xl: one row, the columns of the header. */}'),
    row.indexOf('{/* Below xl: the phone card of the frame. */}'),
  )
  assert.match(
    wide,
    /'flex min-w-0 flex-1 flex-col items-start gap-1\.5',\s+HOURS_UNIT_GRID,\s+\)\}\s+>\s+\{identity\}[\s\S]*?SUPPLIER_COLUMN_ONLY,\s+\)\}\s+>\s+\{supplierLine \|\| <span aria-hidden="true">—<\/span>\}\s+<\/span>\s+<div className="flex min-w-0 flex-col items-start gap-1\.5">\s+\{contract\}\s+\{visitLine\}/,
  )
  assert.match(
    row,
    /const SUPPLIER_COLUMN_ONLY = 'hidden \[@container\(min-width:1130px\)\]:block'/,
  )
  // The header names the columns the row shows, with existing words.
  const head = row.slice(
    row.indexOf('export function HoursUnitsHead'),
    row.indexOf('export interface HoursUnitRowProps'),
  )
  assert.match(head, /<span className=\{cn\('min-w-0 flex-1', HOURS_UNIT_GRID\)\}>/)
  assert.match(
    head,
    /\{t\('opsHubHeadUnit'\)\}[\s\S]*?\{t\('equipmentNameLabel'\)\}[\s\S]*?<span className=\{SUPPLIER_COLUMN_ONLY\}>\{t\('supplierFilter'\)\}<\/span>[\s\S]*?\{t\('opsCardsContract'\)\}/,
  )
  // The phone card is unchanged: the identity, the dates, the contract.
  const phone = row.slice(row.indexOf('{/* Below xl: the phone card of the frame. */}'))
  assert.match(phone, /\{identity\}\s+\{visitLine\}/)
  // The skeleton row is a container too.
  const skeletons = component('HoursSkeletons')
  assert.match(
    skeletons,
    /'rounded-xl border bg-bg px-\[14px\] py-3',\s+HOURS_ROW_CONTAINER,/,
  )
})

// «فرز» of the units (owner 2026-12-22, «اضف فرز للساعات للمعدات, حسب رقم
// المعدة, ترقم الشركة, تاريخ الدخول, تاريخ الخروج, الانشاء, اخر تعديل
// والافتراضي اخر تعديل»), over the columns of migration 0273.
test('the sort: six fields in his order, «اخر تعديل» newest first by default', () => {
  assert.deepEqual(plain(lib.HOURS_SORTS), [
    'code',
    'company_number',
    'entry',
    'exit',
    'created',
    'updated',
  ])
  assert.equal(lib.HOURS_DEFAULT_SORT, 'updated')
  assert.deepEqual(plain(lib.HOURS_SORT_DEFAULT_DIRECTION), {
    code: 'asc',
    company_number: 'asc',
    entry: 'desc',
    exit: 'desc',
    created: 'desc',
    updated: 'desc',
  })
  assert.equal(lib.parseHoursSort(null), 'updated')
  assert.equal(lib.parseHoursSort('nonsense'), 'updated')
  assert.equal(lib.parseHoursSort('company_number'), 'company_number')
  assert.equal(lib.parseHoursSortDirection(null, 'code'), 'asc')
  assert.equal(lib.parseHoursSortDirection(null, 'updated'), 'desc')
  assert.equal(lib.parseHoursSortDirection('asc', 'updated'), 'asc')
  assert.equal(lib.parseHoursSortDirection('up', 'exit'), 'desc')
  // The labels: existing words where they exist, two new keys.
  assert.deepEqual(plain(lib.HOURS_SORT_LABEL), {
    code: 'opsHubSortCode',
    company_number: 'companyNumber',
    entry: 'entryDate',
    exit: 'exitDate',
    created: 'opsHubSortCreated',
    updated: 'updatedAt',
  })
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /opsHubSortCode: 'رقم المعدة',\n\s+opsHubSortCreated: 'الانشاء',/)
  assert.match(translations, /opsHubSortCode: 'Equipment code',\n\s+opsHubSortCreated: 'Created',/)
})

test('the sort: the orders of the read, empty values last, the card id last', () => {
  const orders = (sort, direction) => plain(lib.hoursSortOrders(sort, direction))
  const tie = { column: 'card_id', ascending: true, nullsFirst: false }
  assert.deepEqual(orders('updated', 'desc'), [
    { column: 'hours_updated_at', ascending: false, nullsFirst: false },
    tie,
  ])
  assert.deepEqual(orders('created', 'asc'), [
    { column: 'card_created_at', ascending: true, nullsFirst: false },
    tie,
  ])
  assert.deepEqual(orders('entry', 'desc'), [
    { column: 'entry_at', ascending: false, nullsFirst: false },
    tie,
  ])
  // A unit still inside (no exit) is last both ways.
  for (const direction of ['asc', 'desc'])
    assert.deepEqual(orders('exit', direction), [
      { column: 'exit_at', ascending: direction === 'asc', nullsFirst: false },
      tie,
    ])
  // The codes naturally: prefix, first digits, whole code (0262's rule).
  assert.deepEqual(orders('code', 'asc'), [
    { column: 'equipment_code_sort_prefix', ascending: true, nullsFirst: false },
    { column: 'equipment_code_sort_number', ascending: true, nullsFirst: true },
    { column: 'equipment_code', ascending: true, nullsFirst: false },
    tie,
  ])
  assert.deepEqual(orders('company_number', 'desc'), [
    { column: 'contractor_code_sort_prefix', ascending: false, nullsFirst: false },
    { column: 'contractor_code_sort_number', ascending: false, nullsFirst: false },
    { column: 'contractor_equipment_code', ascending: false, nullsFirst: false },
    tie,
  ])
  for (const sort of lib.HOURS_SORTS)
    for (const direction of ['asc', 'desc']) {
      const list = orders(sort, direction)
      assert.deepEqual(list.at(-1), tie, `${sort} ${direction}`)
      assert.equal(list.filter((o) => o.column === 'card_id').length, 1)
    }
})

test('the sort: the URL leaves out the default field and a field\'s own direction', () => {
  const params = (current, next, direction) =>
    plain(lib.hoursSortParams(current, next, direction))
  // A new field opens on its own direction (the menu passes the old one).
  assert.deepEqual(params('updated', 'code', 'desc'), { sort: 'code', dir: null })
  assert.deepEqual(params('code', 'exit', 'asc'), { sort: 'exit', dir: null })
  assert.deepEqual(params('code', 'updated', 'asc'), { sort: null, dir: null })
  // The direction buttons keep the field.
  assert.deepEqual(params('code', 'code', 'desc'), { sort: 'code', dir: 'desc' })
  assert.deepEqual(params('updated', 'updated', 'asc'), { sort: null, dir: 'asc' })
  assert.deepEqual(params('updated', 'updated', 'desc'), { sort: null, dir: null })
})

test('the sort: the panel reads in the chosen order on the server', () => {
  const start = DATA.indexOf('export async function fetchHoursSlots')
  const body = DATA.slice(start, DATA.indexOf('\n}\n', start))
  assert.match(body, /const sort = input\.sort \?\? HOURS_DEFAULT_SORT/)
  assert.match(
    body,
    /for \(const order of hoursSortOrders\(\s*sort,\s*input\.direction \?\? HOURS_SORT_DEFAULT_DIRECTION\[sort\],\s*\)\)\s*request = request\.order\(order\.column, \{\s*ascending: order\.ascending,\s*nullsFirst: order\.nullsFirst,\s*\}\)/,
  )
  assert.doesNotMatch(body, /\.order\('equipment_code'/)
  assert.match(body, /\.limit\(CARD_MONTH_BATCH_LIMIT\)/)
  // The screen: the URL, a quiet re-read that keeps what was typed, the
  // export of every project in the same order.
  assert.match(SCREEN, /const PARAM_SORT = 'sort'/)
  assert.match(SCREEN, /const PARAM_DIR = 'dir'/)
  assert.match(SCREEN, /const sort = parseHoursSort\(params\.get\(PARAM_SORT\)\)/)
  assert.match(
    SCREEN,
    /const direction = parseHoursSortDirection\(params\.get\(PARAM_DIR\), sort\)/,
  )
  assert.match(SCREEN, /\{ companyId, projectId, month, \.\.\.sortRef\.current \}/)
  assert.match(
    SCREEN,
    /if \(readSortKey\.current === sortKey\) return\s+readSortKey\.current = sortKey[\s\S]*?void loadRows\(true, true, true\)/,
  )
  assert.match(
    SCREEN,
    /const values = hoursSortParams\(sort, next, nextDirection\)\s+setParams\(\{ \[PARAM_SORT\]: values\.sort, \[PARAM_DIR\]: values\.dir \}\)/,
  )
  // The control: the site's sort button at the end of the chips row,
  // before «تصدير», 28 px from md and 40 px on a phone.
  const panel = component('HoursProjectPanel')
  assert.match(panel, /import \{ SortMenu \} from '@\/components\/data-list\/SortMenu'/)
  assert.match(panel, /size="sm"\s+buttonClassName="max-md:h-10 max-md:min-w-10"\s+align="end"/)
  assert.match(
    panel,
    /data-hours-toolbar-end\s+className="flex shrink-0 items-center gap-2"\s+>\s+\{sortMenu\}\s+\{exportAction\}/,
  )
  const menu = read('src', 'components', 'data-list', 'SortMenu.tsx')
  assert.match(menu, /align = 'start',/)
  assert.match(menu, /align === 'end' \? 'end-0' : 'start-0 sm:start-auto sm:end-0'/)
})

test('0273: the slots view of 0261 verbatim with six trailing columns', () => {
  const view = (file) => {
    const sql = read('supabase', 'migrations', file)
    const start = sql.indexOf('CREATE OR REPLACE VIEW public.sales_card_month_slots')
    return sql.slice(start, sql.indexOf(') u ON true;\n', start) + 13)
  }
  const before = view('20261220100000_0261_supplier_month_additional_price.sql')
  const after = view('20261222100000_0273_hours_sort_columns.sql')
  const added = after.slice(
    after.indexOf('  END AS supplier_month_additional_discount,\n'),
    after.indexOf('FROM public.sales_equipment_cards sc\n'),
  )
  assert.equal(
    after.replace(added, '  END AS supplier_month_additional_discount\n'),
    before,
  )
  assert.match(after, /WITH \(security_invoker = true\)/)
  const columns = [...added.matchAll(/ AS (\w+),?\n/g)].map((match) => match[1])
  assert.deepEqual(columns, [
    'supplier_month_additional_discount',
    'card_created_at',
    'hours_updated_at',
    'equipment_code_sort_prefix',
    'equipment_code_sort_number',
    'contractor_code_sort_prefix',
    'contractor_code_sort_number',
  ])
  assert.match(added, /sc\.created_at AS card_created_at/)
  assert.match(added, /COALESCE\(m\.updated_at, pn\.updated_at, sc\.updated_at\) AS hours_updated_at/)
  const sql = read('supabase', 'migrations', '20261222100000_0273_hours_sort_columns.sql')
  assert.ok(!sql.includes('\r'))
  assert.match(sql, /REVOKE ALL ON public\.sales_card_month_slots FROM PUBLIC, anon;\nGRANT SELECT ON public\.sales_card_month_slots TO authenticated;/)
  assert.match(sql.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

// «ربط مع عقد تاجير» (owner 2026-12-22, «وفي الساعات بدون عقد تأجير تصير زر
// صغير ربط مع عقد تأجير +»): the contracts page's own dialog, sales.manage.
test('a unit with no rental contract: the link button reuses the contracts dialog', () => {
  const row = component('HoursUnitRow')
  const contract = row.slice(
    row.indexOf('const contract = row.client_po_number ?'),
    row.indexOf('const entryLabel ='),
  )
  // The pill first, then the button for a user who may link (not on an
  // invoiced month), else today's text.
  assert.match(
    contract,
    /\) : onLinkContract && !locked && row\.card_rate_unit \? \([\s\S]*?<Button\s+size="sm"\s+variant="outline"\s+className="shrink-0 max-md:h-10"\s+icon=\{<Plus size=\{14\} aria-hidden="true" \/>\}\s+disabled=\{busy\}\s+aria-label=\{t\('opsHubLinkContractFor'\)\.replace\('\{code\}', code\)\}\s+onClick=\{\(\) => onLinkContract\(row\)\}\s+>\s+\{t\('opsHubLinkContract'\)\}\s+<\/Button>\s+\) : \(\s+<span className="inline-flex items-center gap-1 text-xs text-warning">\s+<Info size=\{13\} aria-hidden="true" \/>\s+\{t\('opsHubNoContract'\)\}/,
  )
  assert.match(row, /onLinkContract\?: \(\(row: HoursSlotRow\) => void\) \| null/)
  assert.match(row, /onLinkContract = null,\n(?:    \w+ = null,\n)*  \} = props/)
  // The panel hands it to every row.
  const panel = component('HoursProjectPanel')
  assert.match(panel, /onLinkContract=\{onLinkContract\}/)
  // The screen: sales.manage (canInvoice), the shared dialog with the row's
  // card, a quiet re-read after the link and the contracts page's toast.
  assert.match(SCREEN, /const canInvoice = can\('sales\.manage'\)/)
  assert.match(
    SCREEN,
    /import \{ LinkCardsToContractDialog \} from '@\/components\/sales\/LinkCardsToContractDialog'/,
  )
  assert.match(
    SCREEN,
    /onLinkContract=\{\s+canInvoice\s+\? \(row\) => \{\s+const card = linkableOf\(row\)\s+if \(!card\) return\s+linkingBulk\.current = false\s+setLinking\(\[card\]\)\s+\}\s+: null\s+\}/,
  )
  assert.match(
    SCREEN,
    /\{canInvoice && linking && linking\.length > 0 && \(\s+<LinkCardsToContractDialog\s+open\s+onOpenChange=\{\(next\) => \{\s+if \(!next\) setLinking\(null\)\s+\}\}\s+cards=\{linking\}\s+onLinked=\{onLinked\}/,
  )
  assert.match(
    SCREEN,
    /const onLinked = \(result: LinkCardsResult\) => \{[\s\S]*?setLinking\(null\)[\s\S]*?toast\(\{ title: rentalLinkedMessage\(result\.linked, lang\), tone: 'success' \}\)\s+loadRows\(true, true\)\s+\}/,
  )
  // No second link path: the hours files call neither RPC themselves.
  for (const source of [SCREEN, DATA, row, panel])
    assert.doesNotMatch(code(source), /link_cards_to_client_po|create_client_po/)
  // The words: his, without hamza; English beside.
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /opsHubLinkContract: 'ربط مع عقد تاجير',\n\s+opsHubLinkContractFor: 'ربط \{code\} مع عقد تاجير',/)
  assert.match(translations, /opsHubLinkContract: 'Link a rental contract',\n\s+opsHubLinkContractFor: 'Link \{code\} to a rental contract',/)
})

// «برضه حاجة لما احدد المعدات في الساعات يظهر زر ربط مع عقد تأجير» (owner
// 2026-12-22): the selection's bulk line links the ticked units with no
// contract in one go, through the same dialog.
test('the bulk line: «ربط مع عقد تاجير» takes the ticked units with no contract', () => {
  const unit = (id, extra = {}) => ({
    card_id: id,
    display_status: 'draft',
    client_po_number: null,
    card_rate_unit: 'hourly',
    ...extra,
  })
  const rows = [
    unit('free'),
    unit('freeMonthly', { card_rate_unit: 'monthly', display_status: 'ready' }),
    unit('linked', { client_po_number: 'CPO-0007' }),
    unit('invoiced', { display_status: 'invoiced' }),
    unit('noUnit', { card_rate_unit: null }),
    unit('notTicked'),
  ]
  const selected = new Set(
    rows.map((row) => row.card_id).filter((id) => id !== 'notTicked'),
  )
  // The same rule as the row's button: no contract, not invoiced, a unit.
  assert.deepEqual(plain(lib.bulkLinkCardIds(rows, selected, true)), [
    'free',
    'freeMonthly',
  ])
  assert.deepEqual(plain(lib.bulkLinkCardIds(rows, selected, false)), [])
  assert.deepEqual(plain(lib.bulkLinkCardIds(rows, new Set(), true)), [])
  assert.equal(lib.slotLinkable(unit('x')), true)
  assert.equal(lib.slotLinkable(unit('x', { client_po_number: 'CPO-1' })), false)

  // The panel: the bulk line's own button, after the invoice link.
  const panel = component('HoursProjectPanel')
  assert.match(panel, /linkCount: number \| null\n\s+onLink: \(\) => void/)
  assert.match(
    panel,
    /\{bulkButton\(\s+selection\.linkCount,\s+t\('opsHubLinkContract'\),\s+<Plus size=\{14\} aria-hidden="true" \/>,\s+selection\.onLink,\s+\)\}\s+<Button\s+variant="ghost"/,
  )
  // The screen: sales.manage, the ticked units into the same dialog, the
  // selection cleared after a bulk link as the other bulk actions do; a row
  // link drops that unit only.
  assert.match(SCREEN, /const linkIds = bulkLinkCardIds\(rows, selection, canInvoice\)/)
  assert.match(SCREEN, /linkCount: canInvoice \? linkIds\.length : null,\s+onLink: bulkLink,/)
  assert.match(
    SCREEN,
    /const bulkLink = \(\) => \{[\s\S]*?\.map\(linkableOf\)[\s\S]*?linkingBulk\.current = true\s+setLinking\(cards\)\s+\}/,
  )
  assert.match(
    SCREEN,
    /setSelection\(\(current\) =>\s+linkingBulk\.current\s+\? new Set\(\)\s+: new Set\(\[\.\.\.current\]\.filter\(\(id\) => !linkedIds\.has\(id\)\)\),\s+\)/,
  )
  // One dialog for both.
  assert.equal(code(SCREEN).match(/<LinkCardsToContractDialog\b/g).length, 1)
})

// «اضف تحميل لتغيير السورت» (owner 2026-12-22): a sort change shows it loads.
test('a sort change: skeleton rows in the list, a failure goes back', () => {
  // The read says how it ended; an aborted one (a newer read) changes
  // nothing, a failed sort read keeps the rows.
  assert.match(SCREEN, /keepOnError = false,\s+\): Promise<'ok' \| 'error' \| 'aborted'> => \{/)
  assert.match(SCREEN, /if \(signal\.aborted\) return 'aborted'\s+setRows\(slots\)/)
  assert.match(
    SCREEN,
    /if \(signal\.aborted\) return 'aborted'\s+setSorting\(false\)\s+if \(!keepOnError\) \{\s+setRows\(\[\]\)\s+setRowsState\('error'\)\s+\}\s+return 'error'/,
  )
  assert.match(SCREEN, /setSorting\(false\)\s+shownSort\.current = sortRef\.current\s+return 'ok'/)
  // The press: loading at once, a quiet read that keeps drafts and rows; a
  // failure goes back to the order on screen.
  assert.match(
    code(SCREEN),
    /setSortFailed\(null\)\s+setSorting\(true\)[\s\S]*?void loadRows\(true, true, true\)\.then\(\(result\) => \{\s+if \(result !== 'error'\) return\s+setSortFailed\(attempted\)\s+const back = hoursSortParams\(before\.sort, before\.sort, before\.direction\)\s+readSortKey\.current = .\$\{before\.sort\}:\$\{before\.direction\}.\s+setParams\(\{ \[PARAM_SORT\]: back\.sort, \[PARAM_DIR\]: back\.dir \}\)/,
  )
  // The control: the panel is told it loads; disabled while the page saves.
  assert.match(SCREEN, /loading: sorting,[\s\S]*?disabled: saving \|\| bulkBusy,/)
  // The failure: the list's message with «اعادة المحاولة», which chooses the
  // failed sort again.
  assert.match(
    SCREEN,
    /\{sortFailed && \(\s+<Notice\s+tone="danger"\s+size="compact"[\s\S]*?\{t\('retry'\)\}[\s\S]*?\{t\('opsHubRowsLoadError'\)\}\s+<\/Notice>/,
  )
  // The panel (owner «skeleton»): aria-busy on the list; the rows' block
  // keeps the height it had (measured after every render with the rows) and
  // is filled with skeleton rows (at most 60), so nothing jumps on any
  // screen; the head and the sort button stay.
  const panel = component('HoursProjectPanel')
  assert.match(panel, /export const SORT_SKELETON_ROWS = 60/)
  assert.match(panel, /const SORT_SKELETON_ROW_PX = 80/)
  assert.match(panel, /const sorting = sortControl\?\.loading \?\? false/)
  assert.match(panel, /data-hours-units\s+aria-busy=\{sorting \|\| undefined\}/)
  assert.match(
    panel,
    /useLayoutEffect\(\(\) => \{\s+if \(!sorting && rowsBlock\.current\)\s+rowsHeight\.current = rowsBlock\.current\.offsetHeight\s+\}\)\s+const heldHeight = sorting \? rowsHeight\.current : null/,
  )
  assert.match(
    panel,
    /Math\.min\(\s+SORT_SKELETON_ROWS,\s+heldHeight\s+\? Math\.ceil\(heldHeight \/ SORT_SKELETON_ROW_PX\)\s+: visibleRows\.length,\s+\)/,
  )
  assert.match(
    panel,
    /ref=\{rowsBlock\}\s+data-hours-rows\s+className=\{cn\('flex flex-col gap-2', heldHeight \? 'overflow-hidden' : null\)\}\s+style=\{heldHeight \? \{ height: heldHeight \} : undefined\}\s+>\s+\{sorting && visibleRows\.length > 0 &&\s+Array\.from\(\{ length: skeletonRows \}, \(_, index\) => \(\s+<div key=\{index\} data-hours-sort-skeleton aria-hidden="true">\s+<UnitRowSkeleton \/>/,
  )
  assert.match(panel, /\{!sorting && visibleRows\.map\(\(row, index\) => \(/)
  assert.doesNotMatch(panel, /opacity-50|pointer-events-none/)
  assert.match(panel, /<HoursUnitsHead\s+className="sticky top-0/)
  assert.match(panel, /align="end"\s+disabled=\{sortControl\.disabled \?\? false\}/)
  assert.match(component('HoursSkeletons'), /export function UnitRowSkeleton\(\)/)
  // A change of project or month keeps the whole-panel skeleton.
  assert.match(SCREEN, /loading=\{rowsState === 'loading' \|\| rowsState === 'idle'\}/)
  // The shared menu: an opt-in disabled, no spinner.
  const menu = read('src', 'components', 'data-list', 'SortMenu.tsx')
  assert.match(menu, /disabled = false,\s+\}: SortMenuProps\)/)
  assert.match(menu, /aria-expanded=\{open\}\s+disabled=\{disabled\}/)
  assert.doesNotMatch(menu, /Loader2|loading/)
})
