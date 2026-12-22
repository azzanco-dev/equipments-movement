// «ساعات التشغيل», the Excel export (owner 2026-12-16, «وفيه حاجة, تصدير
// اكسل للساعات»): the columns of src/lib/operationsHoursExport.ts, their
// order and values, and the screen's dialog.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name, modules = {}) {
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
        if (request in modules) return modules[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const hours = loadLib('operationsHours')
const lib = loadLib('operationsHoursExport', {
  '@/lib/operationsHours': hours,
  '@/lib/companyNumber': loadLib('companyNumber'),
})

// The translation of a key is the key itself: the test reads which key.
const t = (key) => key
const helpers = {
  monthText: (month) => `month:${month}`,
  ownerOf: (row) => row.equipment_lessor_name ?? 'owner',
  rateUnitText: (unit) => `unit:${unit}`,
  invoiceNumberOf: (row) => (row.month_id === 'm-inv' ? 'SI-0007' : null),
}
const columns = lib.operationsHoursExportColumns(t, 'ar', helpers)
const cell = (key, row) => columns.find((column) => column.key === key).value(row)

const base = {
  month: '2026-11-01',
  month_id: 'm1',
  recorded: true,
  display_status: 'ready',
  status: 'ready',
  company_name_ar: 'شركة',
  company_name_en: 'Company',
  project_name_ar: 'مشروع',
  project_name_en: null,
  equipment_code: 'A12',
  equipment_plate_number: '1234',
  contractor_equipment_code: ' c-7 ',
  equipment_type: 'رافعة',
  equipment_lessor_name: 'مورد',
  card_rate_unit: 'month',
  hours: '220',
  days: null,
  additional_hours: '10',
  additional_days: null,
  effective_standard_hours: 260,
  effective_client_price: '15000',
  effective_client_price_unit: 'month',
  client_due_basic: '12692.31',
  client_due_additional: '576.92',
  client_due_total: '13269.23',
  hold_reason_name_ar: null,
  hold_reason_name_en: null,
  note: ' ملاحظة ',
  pending_note: null,
}

test('the columns and their order', () => {
  assert.deepEqual(
    [...columns.map((column) => column.key)],
    [
      'month',
      'company',
      'project',
      'equipment_code',
      'plate',
      'contractor_code',
      'type',
      'supplier',
      'unit',
      'basic',
      'additional',
      'standard_hours',
      'client_price',
      'client_price_unit',
      'due',
      'status',
      'sales_invoice',
      'note',
    ],
  )
  assert.deepEqual(
    [...columns.filter((column) => column.mandatory).map((column) => column.key)],
    ['month', 'equipment_code', 'basic', 'status'],
  )
})

test('a recorded unit by the hour: numbers as numbers', () => {
  assert.equal(cell('month', base), 'month:2026-11')
  assert.equal(cell('company', base), 'شركة')
  assert.equal(cell('project', base), 'مشروع')
  // «ترقيم الشركة» through the one display helper, in capitals.
  assert.equal(cell('contractor_code', base), 'C-7')
  assert.equal(cell('supplier', base), 'مورد')
  assert.equal(cell('unit', base), 'opsHubUnitHour')
  assert.equal(cell('basic', base), 220)
  assert.equal(cell('additional', base), 10)
  assert.equal(cell('standard_hours', base), 260)
  assert.equal(cell('client_price', base), 15000)
  assert.equal(cell('client_price_unit', base), 'unit:month')
  assert.equal(cell('due', base), 13269.23)
  assert.equal(cell('note', base), 'ملاحظة')
})

test('the status word of each display status, the hold reason beside it', () => {
  for (const status of ['pending', 'draft', 'under_review', 'ready', 'invoiced'])
    assert.equal(
      cell('status', { ...base, display_status: status }),
      hours.HOURS_STATUS_BADGE[status].label,
    )
  assert.equal(
    cell('status', {
      ...base,
      display_status: 'held',
      hold_reason_name_ar: 'نقص مستندات',
    }),
    'opsHubStatusHeld — نقص مستندات',
  )
  assert.equal(cell('status', { ...base, display_status: 'held' }), 'opsHubStatusHeld')
})

test('the sales invoice number of an invoiced month only', () => {
  const invoiced = { ...base, month_id: 'm-inv', display_status: 'invoiced' }
  assert.equal(cell('sales_invoice', invoiced), 'SI-0007')
  assert.equal(cell('sales_invoice', { ...base, month_id: 'm-inv' }), '')
  assert.equal(cell('sales_invoice', { ...invoiced, month_id: 'm2' }), '')
})

test('an unpriced unit: no price, no unit, no due', () => {
  const row = {
    ...base,
    effective_client_price: null,
    effective_client_price_unit: null,
    client_due_basic: null,
    client_due_additional: null,
    client_due_total: null,
  }
  assert.equal(cell('client_price', row), null)
  assert.equal(cell('client_price_unit', row), '')
  assert.equal(cell('due', row), null)
  assert.equal(cell('basic', row), 220)
})

test('a unit by the day takes days; a month with no hours has no figure', () => {
  const byDay = {
    ...base,
    card_rate_unit: 'day',
    hours: null,
    days: '26',
    additional_days: '2',
    additional_hours: null,
    effective_client_price_unit: 'day',
  }
  assert.equal(cell('unit', byDay), 'opsHubUnitDay')
  assert.equal(cell('basic', byDay), 26)
  assert.equal(cell('additional', byDay), 2)
  assert.equal(cell('client_price_unit', byDay), 'unit:day')
  const pending = {
    ...base,
    recorded: false,
    display_status: 'pending',
    hours: null,
    additional_hours: null,
    client_due_basic: null,
    client_due_additional: null,
    note: null,
    pending_note: 'لم تصل',
  }
  assert.equal(cell('basic', pending), null)
  assert.equal(cell('additional', pending), null)
  assert.equal(cell('due', pending), null)
  assert.equal(cell('note', pending), 'لم تصل')
})

test('the screen: the shared dialog, Excel only, the two scopes and «المحدد فقط»', () => {
  const screen = read('src', 'screens', 'operations', 'OperationsHoursHubScreen.tsx')
  assert.match(screen, /<ExportDialog<HoursExportRow>/)
  assert.match(screen, /fileTypes=\{EXCEL_ONLY\}/)
  assert.match(screen, /const EXCEL_ONLY: readonly ExportFileType\[\] = \['xlsx'\]/)
  // «كل السجلات» = every project of the month, read with the page's reader.
  // 0273: in the panel's chosen sort.
  assert.match(screen, /fetchHoursSlots\(\{\s*companyId: project\.company_id,\s*projectId: project\.project_id,\s*month,\s*sort,\s*direction,\s*\}\)/)
  assert.match(screen, /scope === 'current'\s*\?\s*visibleRows\.length/)
  assert.match(screen, /`\$\{OPERATIONS_HOURS_EXPORT_FILE_NAME\} \$\{month\}/)
  assert.match(screen, /selectedOnly=\{\s*selection\.size > 0/)
  assert.match(screen, /exportAction=\{exportButton\}/)
  assert.equal(lib.OPERATIONS_HOURS_EXPORT_FILE_NAME, 'ساعات التشغيل')
})

test('the export wording in both languages, no hamza', () => {
  const source = read('src', 'i18n', 'translations.ts')
  for (const key of [
    'opsHoursExportMonth',
    'opsHoursExportContractorCode',
    'opsHoursExportStandard',
    'opsHoursExportInvoice',
    'opsHoursExportNote',
  ])
    assert.equal(source.split(`    ${key}: `).length, 3, key)
  const block = source.slice(
    source.indexOf("    opsHoursExportContext: 'ساعات"),
    source.indexOf("    opsHoursExportNote: 'ملاحظة',"),
  )
  assert.doesNotMatch(block, /[أإآ]/)
})
