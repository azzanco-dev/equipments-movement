// «ساعات التشغيل», the state chips (owner 2026-12-16, «يقدر يفلتر بالحالات
// بالمقيد والغير مقيد والمفوتر والغير مفوتر, بس لو تلاحظ فيه الشي ونقيضه»,
// then «مش كويسة الفلترة بهذا الشكل» and «بس خليها في صف واحد, بدال الي
// موجود»): one row of chips in place of the bar's legend, one chosen at a
// time, in the URL as `state`; and the standard hours beside the project's
// name («خلي صف الساعات القياسية يكون جنب عمود الشركة والمشروع»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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
const plain = (value) => JSON.parse(JSON.stringify(value))

// One row per display status; a hold on a month with no hours is `held`
// but not recorded (the view: «held when a hold exists without hours»).
const rows = [
  { recorded: false, display_status: 'pending' },
  { recorded: true, display_status: 'draft' },
  { recorded: true, display_status: 'under_review' },
  { recorded: true, display_status: 'ready' },
  { recorded: true, display_status: 'held' },
  { recorded: false, display_status: 'held' },
  { recorded: true, display_status: 'invoiced' },
]

test('the predicate of each chip, for every display status', () => {
  const shown = (state) =>
    rows
      .map((row, index) => (lib.slotMatchesState(row, state) ? index : null))
      .filter((index) => index !== null)
  assert.deepEqual(shown(null), [0, 1, 2, 3, 4, 5, 6])
  // «مقيّدة» = the month has an hours record (the panel's own rule).
  assert.deepEqual(shown('recorded'), [1, 2, 3, 4, 6])
  assert.deepEqual(shown('unrecorded'), [0, 5])
  assert.deepEqual(shown('invoiced'), [6])
  assert.deepEqual(shown('uninvoiced'), [0, 1, 2, 3, 4, 5])
})

test('the counts: the project units, whichever chip is chosen', () => {
  assert.deepEqual(plain(lib.hoursStateCounts(rows)), {
    all: 7,
    recorded: 5,
    unrecorded: 2,
    invoiced: 1,
    uninvoiced: 6,
  })
  assert.deepEqual(plain(lib.hoursStateCounts([])), {
    all: 0,
    recorded: 0,
    unrecorded: 0,
    invoiced: 0,
    uninvoiced: 0,
  })
  assert.deepEqual(plain(lib.HOURS_STATE_FILTERS), [
    'recorded',
    'unrecorded',
    'invoiced',
    'uninvoiced',
  ])
})

test('the URL value: the four states, anything else is «الكل»', () => {
  for (const state of ['recorded', 'unrecorded', 'invoiced', 'uninvoiced'])
    assert.equal(lib.parseHoursStateFilter(state), state)
  for (const other of [null, undefined, '', 'all', 'yes', 'Recorded', 'held'])
    assert.equal(lib.parseHoursStateFilter(other), null)
})

test('the screen keeps the chip in the URL and select-all follows it', () => {
  const screen = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(screen, /const PARAM_STATE = 'state'/)
  assert.match(screen, /parseHoursStateFilter\(params\.get\(PARAM_STATE\)\)/)
  assert.match(screen, /setParams\(\{ \[PARAM_STATE\]: value \}\)/)
  // A change of PROJECT opens on «الكل» again (owner 2026-12-16, «الاختيار
  // يصير الكل لما اغير المشروع»): both project changes clear it; a change of
  // month keeps it.
  assert.equal(
    (screen.match(/\[PARAM_PROJECT\]: (?:row|next)\.project_id,\s+\[PARAM_STATE\]: null,/g) ?? []).length,
    2,
  )
  assert.doesNotMatch(screen, /\[PARAM_MONTH\]: next,?\s+\[PARAM_STATE\]/)
  assert.match(screen, /slotSelectable\(row\) &&\s+slotMatchesState\(row, stateChoice\)/)
  assert.doesNotMatch(screen, /PARAM_RECORDED|PARAM_INVOICED/)
})

test('the panel: one row of chips in place of the legend, the export at its end', () => {
  const panel = read('src', 'components', 'operations', 'hours', 'HoursProjectPanel.tsx')
  assert.match(panel, /<TabsList\s+variant="chips"\s+aria-label=\{t\('opsHubFilterState'\)\}\s+className="flex-nowrap"/)
  assert.match(panel, /\(\['all', \.\.\.HOURS_STATE_FILTERS\] as const\)/)
  assert.match(panel, /max-md:group-data-\[variant=chips\]\/tabs:h-10/)
  // «مفوترة» is the bar's green part; the others stay neutral.
  assert.match(panel, /key === 'invoiced' \? 'bg-success' : 'bg-muted'/)
  // The legend row is gone; the bar stays from md.
  assert.doesNotMatch(panel, /opsHubLegendWritten|legend\.map/)
  assert.match(panel, /<div className="hidden md:block">\s*<HoursProgressBar \{\.\.\.counts\} \/>/)
  assert.match(
    panel,
    /data-hours-state-row\s+className="flex items-center justify-between gap-3"[\s\S]*?className="min-w-0 flex-1 overflow-x-auto[^"]*"[\s\S]*?\{stateChips\}[\s\S]*?className="flex shrink-0 items-center gap-2"\s+>\s+\{sortMenu\}\s+\{exportAction\}/,
  )
  // The list, the phone preview and select-all read the visible rows; the
  // selection line keeps every selected unit.
  assert.match(panel, /rows\.filter\(\(row\) => slotMatchesState\(row, stateFilter\.value\)\)/)
  assert.match(panel, /\{!sorting && visibleRows\.map\(\(row, index\) =>/)
  assert.match(panel, /visibleRows\.length - PHONE_UNITS_PREVIEW/)
  assert.match(panel, /disabled=\{saving \|\| bulkBusy \|\| visibleSelectable\.length === 0\}/)
  assert.match(panel, /selection && selectedCount > 0 &&/)
  assert.match(panel, /rows\.length > 0 && visibleRows\.length === 0 && \(\s*<EmptyState\s+title=\{t\('opsHubFilterEmpty'\)\}/)
})

test('the standard hours share one row with the company and project from md', () => {
  const panel = read('src', 'components', 'operations', 'hours', 'HoursProjectPanel.tsx')
  const start = panel.indexOf('data-hours-head-row')
  const end = panel.indexOf('{/* The progress (from `md`)')
  assert.ok(start > 0 && end > start)
  const row = panel.slice(start, end)
  assert.match(row, /className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"/)
  assert.match(row, /<div className="flex min-w-0 flex-col items-start gap-0\.5">/)
  assert.match(row, /<h2 className="text-lg font-bold text-fg">\{projectName\}<\/h2>/)
  assert.match(row, /<div className="flex flex-col items-start gap-1 md:shrink-0">/)
  assert.match(row, /id="hours-standard"/)
  assert.match(row, /t\('opsHubStandardInvalid'\)/)
})

test('the wording: Arabic and English together, no hamza in the new Arabic', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const arabic = {
    opsHubFilterState: 'فلتر الحالة',
    opsHubFilterRecorded: 'مقيّدة',
    opsHubFilterUnrecorded: 'غير مقيّدة',
    opsHubFilterInvoiced: 'مفوترة',
    opsHubFilterUninvoiced: 'غير مفوترة',
    opsHubFilterEmpty: 'لا توجد معدات بهذا الفلتر',
  }
  for (const [key, text] of Object.entries(arabic)) {
    assert.ok(source.includes(`    ${key}: '${text}',`), key)
    assert.doesNotMatch(text, /[أإآ]/, key)
    assert.equal(source.split(`    ${key}: `).length, 3, `${key} in both languages`)
  }
  assert.ok(source.includes("    opsHubFilterUnrecorded: 'Not recorded',"))
  assert.ok(source.includes("    opsHubFilterUninvoiced: 'Not invoiced',"))
})
