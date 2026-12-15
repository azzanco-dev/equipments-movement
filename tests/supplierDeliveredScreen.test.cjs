// «تم التسليم» on the supplier invoices' «بانتظار الفوترة» (owner 2026-12-13,
// «اخر عمود يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم»; migration
// 0242; since 2026-12-14 the second model, the frames 492:49316 / 493:51613):
// the last column «التسليم» in its states, the bar's bulk action, the undo
// through the mark's menu and a confirm, the marks read beside the list with the presser's name, and a safe
// message for every token of the writer.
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
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports, Map, Set, Array, Object, JSON, Math, Number, String, Date, Intl, URLSearchParams,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('supplierInvoices')
const row = (overrides = {}) => ({
  card_month_id: 'm1',
  supplier_invoice_id: null,
  blocked_reason: null,
  delivered_at: null,
  ...overrides,
})

test('the button: a row the «مستخلص» prints, not marked yet', () => {
  assert.equal(lib.canDeliver(row()), true)
  assert.equal(lib.canDeliver(row({ blocked_reason: 'additional_missing' })), true)
  for (const reason of ['not_approved', 'po_not_approved', 'no_timesheet', 'no_supplier_price'])
    assert.equal(lib.canDeliver(row({ blocked_reason: reason })), false, reason)
  assert.equal(lib.canDeliver(row({ delivered_at: '2026-12-13T08:00:00Z' })), false)
  assert.equal(lib.canDeliver(row({ supplier_invoice_id: 'i1' })), false)
  // The bar marks the ticked rows not marked yet.
  assert.deepEqual(
    [...lib.deliveryTargets([
      row({ card_month_id: 'a' }),
      row({ card_month_id: 'b', delivered_at: '2026-12-13T08:00:00Z' }),
      row({ card_month_id: 'c', blocked_reason: 'additional_missing' }),
    ])],
    ['a', 'c'],
  )
})

test('every token of set_card_month_supplier_delivered has its own safe message', () => {
  const sql = read('supabase', 'migrations', '20261213100000_0242_supplier_month_delivered.sql')
  const writer = sql.slice(sql.indexOf('CREATE FUNCTION public.set_card_month_supplier_delivered('))
  const raised = [...writer.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)].map((m) => m[1])
  for (const token of [...raised, 'purchasing_manage_required'])
    assert.ok(lib.SUPPLIER_DELIVERED_ERROR_MESSAGES[token], token)
  const message = (text, code) => lib.supplierDeliveredErrorMessage({ message: text, code })
  assert.equal(message('card_month_not_deliverable'), 'supplierDelivErrNotDeliverable')
  assert.equal(message('card_month_supplier_invoiced'), 'supplierDelivErrInvoiced')
  assert.equal(message('card_month_owned'), 'supplierDelivErrOwned')
  assert.equal(message('card_month_no_supplier_po'), 'supplierDelivErrNoPo')
  assert.equal(message('card_month_not_found', 'P0002'), 'supplierDelivErrMonthGone')
  assert.equal(message('invalid_items'), 'supplierDelivErrItems')
  assert.equal(message('invalid_delivered'), 'supplierDelivErrItems')
  assert.equal(message('purchasing_manage_required', '42501'), 'supplierDelivErrManage')
  assert.equal(message('permission denied', '42501'), 'supplierDelivErrManage')
  assert.equal(message('something else'), 'supplierDelivFailed')
  assert.equal(lib.supplierDeliveredErrorMessage(null), 'supplierDelivFailed')
})

test('the data layer reads the marks with the row (0245) and writes through the function', () => {
  const source = read('src', 'lib', 'supplierInvoicesData.ts')
  // Stage 3: the mark and its presser's name come with the row of
  // supplier_dues_units; no second read beside the list.
  assert.doesNotMatch(source, /attachDeliveries|card_month_supplier_deliveries/)
  const select = source.slice(source.indexOf('const DUES_SELECT'), source.indexOf("].join(',')", source.indexOf('const DUES_SELECT')))
  for (const column of ['delivered_at', 'delivered_by_name', 'can_deliver', 'not_delivered'])
    assert.match(select, new RegExp(`'${column}'`), column)
  const write = source.slice(source.indexOf('export async function setSupplierDelivered'))
  assert.match(write, /supabase\.rpc\('set_card_month_supplier_delivered', \{\s+p_month_ids: \[\.\.\.monthIds\],\s+p_delivered: delivered,/)
})

// The second model (owner 2026-12-14, «معتمد» on the frames 492:49316 /
// 493:51613; «خلي فيقما يسوي نموذج ثاني لفواتير الموردين, يستوعب البيانات
// ويكون فيه زر تم التسليم مايكون في المزيد»): the button in the row, the mark
// opening «بواسطة» and the undo, no three dots.
test('«التسليم»: the button in the row, the mark with its menu, «—» or «؟»', () => {
  const cell = read('src', 'components', 'supplierInvoices', 'DeliveredCell.tsx')
  assert.doesNotMatch(cell, /MoreHorizontal|DeliveredMenu|DeliveredMark/)
  const notMarked = cell.slice(cell.indexOf('if (!row.delivered_at) {'), cell.indexOf('const undo = canManage'))
  // The marks could not be read: «؟», never a button.
  assert.match(notMarked, /if \(failed\) return <span className="text-muted">؟<\/span>/)
  assert.ok(notMarked.indexOf('if (failed)') < notMarked.indexOf('<Button'))
  assert.match(notMarked, /if \(canManage && canDeliver\(row\)\)\s+return \(\s+<Button\s+variant="outline"\s+size="sm"\s+icon=\{<Check size=\{14\} aria-hidden="true" \/>\}\s+loading=\{busy\}/)
  assert.match(notMarked, /onClick=\{\(\) => onDeliver\(row\)\}\s+>\s+\{t\('supplierWaitDeliver'\)\}/)
  assert.match(notMarked, /return <span className="text-muted">—<\/span>/)
  const marked = cell.slice(cell.indexOf('const undo = canManage'))
  // «سُلم في {date}» (owner 2026-12-14, «تم التسليم (بعد) = سُلمت في ززز»): one
  // line in the mark, no check icon and no date line under it; a narrow column
  // moves the whole date to a second line inside the mark.
  assert.match(marked, /t\('supplierWaitDeliveredOn'\)\.split\('\{date\}'\)/)
  assert.match(marked, /const deliveredOn = formatDate\(saudiDateKey\(row\.delivered_at\)\)/)
  assert.match(marked, /<bdi dir="ltr" className="whitespace-nowrap tabular-nums">\s+\{deliveredOn\}/)
  assert.match(marked, /tone="success"\s+className="min-w-0 !shrink !whitespace-normal text-start"/)
  assert.doesNotMatch(marked, /<Check|flex-col/)
  // Nothing to offer: the mark alone, no menu.
  assert.match(marked, /if \(!undo && !by\) return mark\(false\)/)
  assert.match(marked, /<DropdownMenuTrigger asChild>\s+<button[\s\S]*?label=\{t\('supplierDelivOptionsFor'\)|aria-label=\{t\('supplierDelivOptionsFor'\)/)
  assert.match(marked, /\{mark\(true\)\}/)
  assert.match(marked, /ChevronDown/)
  assert.match(marked, /t\('supplierDelivBy'\)\.replace\('\{name\}', by\)/)
  assert.match(marked, /\{undo && \([\s\S]*?onSelect=\{\(\) => onUndo\(row\)\}[\s\S]*?\{t\('supplierDelivUndo'\)\}/)
  assert.doesNotMatch(marked, /onDeliver/)
})

test('the screen: six grouped columns, «التسليم» last, the bar button before «طباعة مستخلص», the confirm, a reload after each write', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const waitingColumns: DataTableColumn'), screen.indexOf('const invoicedColumns'))
  const keys = [...columns.matchAll(/^    \{\n      key: '([a-z_]+)'|^    (unitColumn|projectColumn|hoursColumn),$/gm)].map((m) => m[1] ?? m[2])
  assert.deepEqual(keys, ['select', 'unitColumn', 'projectColumn', 'hoursColumn', 'due_amount', 'sales_invoice', 'delivered'])
  assert.doesNotMatch(screen, /DeliveredMenu|DeliveredMark|key: 'actions'|key: 'po'|key: 'status'|key: 'supplier_price'/)
  assert.match(columns, /header: t\('supplierWaitDeliveryColumn'\)/)
  // A month with no hours record has no delivery: a dash.
  assert.match(columns, /isRecordedRow\(row\) \? \(\s+<DeliveredCell\s+row=\{row\}\s+failed=\{false\}\s+canManage=\{canManage\}\s+busy=\{delivering\.has\(row\.card_month_id\)\}\s+onDeliver=\{\(target\) => void deliver\(\[target\.card_month_id\]\)\}/)
  const bar = screen.slice(screen.indexOf('{!invoicedTab && summary.count > 0 && ('))
  const button = bar.indexOf("{t('supplierWaitDeliver')}")
  assert.ok(button > 0 && button < bar.indexOf("{t('supplierStmtPrint')}"))
  assert.match(bar, /\{canManage &&\s+\(toDeliver\.length \? \(/)
  assert.match(bar, /onClick=\{\(\) => void deliver\(toDeliver\)\}/)
  assert.match(bar, /t\('supplierDelivNothing'\)/)
  assert.match(screen, /const toDeliver = deliveryTargets\(picked\)/)
  assert.match(screen, /await setSupplierDelivered\(ids, true\)/)
  assert.match(screen, /await setSupplierDelivered\(\[undoRow\.card_month_id\], false\)/)
  // Each write reads the rows, the counts and the strip again.
  const writes = screen.slice(screen.indexOf('const deliver = async'), screen.indexOf('const hoursCell'))
  assert.equal((writes.match(/\breload\(\)/g) ?? []).length, 2)
  assert.match(screen, /<ConfirmDialog\s+open=\{undoRow !== null\}/)
  assert.match(screen, /title=\{t\('supplierDelivUndoTitle'\)\}/)
  assert.match(screen, /confirmLabel=\{t\('supplierDelivUndoConfirm'\)\}/)
  assert.match(screen, /title: t\(supplierDeliveredErrorMessage\(error\)\)/)
})

test('the grouped cells hold every piece of the list, and the sorts stay on the headers', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const part = (from, to) => screen.slice(screen.indexOf(from), screen.indexOf(to, screen.indexOf(from)))
  const unit = part('const unitColumn', 'const projectColumn')
  const project = part('const projectColumn', 'const hoursColumn')
  const waiting = part('const waitingColumns: DataTableColumn', 'const invoicedColumns')
  const col = (key) => {
    const from = waiting.indexOf(`key: '${key}'`)
    const next = waiting.indexOf('\n    {\n      key:', from)
    return waiting.slice(from, next < 0 ? undefined : next)
  }
  // «المعدة»: the identity, the type, the supplier; sorts by the number.
  assert.match(unit, /key: 'equipment_code',[\s\S]*?sortable: true/)
  assert.match(unit, /<UnitIdentityCell[\s\S]*?wrapType[\s\S]*?partyNameOf\(row, t\)/)
  // «المشروع وامر الشراء»: project, company, the PO pill (a real link).
  assert.match(project, /header: t\('supplierWaitProjectPo'\)/)
  assert.match(project, /row\.project_name_ar[\s\S]*?row\.company_name_ar[\s\S]*?<PoPill[\s\S]*?href=\{\s+onOpenPo && row\.supplier_po_id\s+\? `\/purchasing\/\$\{row\.supplier_po_id\}`/)
  // «الساعات والسعر»: hours, additional, then in a fixed order the
  // adjusted-hours mark, the operations note and the pencil (purchasing.manage,
  // «بانتظار الفوترة», a recorded month not on an invoice); the price and its
  // additional. A month with no record shows a dash.
  const hours = part('const hoursCell', 'const unitColumn')
  for (const piece of [
    /<SupplierQuantity value=\{figures\.supplier\} days=\{figures\.days\} \/>/,
    /template=\{t\('supplierWaitAdditional'\)\}\s+value=\{supplierAdditional\}/,
    /\{canManage && !invoicedTab && recorded && !row\.supplier_invoice_id && \(\s+<IconButton/,
    /onClick=\{\(\) => setEditing\(recorded\)\}/,
    // Stage 2 (0244): the price through SupplierPrice, with the struck PO
    // price while a month price applies.
    /<SupplierPrice\s+price=\{row\.supplier_price\}\s+unit=\{row\.supplier_rate_unit\}\s+poPrice=\{shownMonthPrice\(row\)\?\.poPrice \?\? null\}/,
    /t\('supplierWaitAdditionalPrice'\)[\s\S]*?value=\{row\.supplier_additional_amount\}/,
  ])
    assert.match(hours, piece)
  const mark = hours.indexOf('<AdjustedHoursMark row={recorded} />')
  const note = hours.indexOf('<MessageSquareText')
  const pencil = hours.indexOf('<IconButton')
  assert.ok(mark > 0 && mark < note && note < pencil)
  // «المستحق والحالة»: the amount first, its note, the badge and the hold;
  // sorts by the due.
  const due = col('due_amount')
  assert.match(due, /header: t\('supplierWaitDueStatus'\),\s+sortLabel: t\('supplierWaitDue'\),\s+sortable: true/)
  assert.ok(due.indexOf('<Price value={row.due_amount} />') < due.indexOf("t('supplierWaitWithoutAdditional')"))
  assert.ok(due.indexOf("t('supplierWaitWithoutAdditional')") < due.indexOf('<Badge tone={SUPPLIER_STATUS_TONES[status]} size="sm">'))
  assert.match(due, /const status = duesBadgeStatus\(row\)/)
  assert.match(due, /t\('supplierWaitHeld'\)/)
  // Only the unit and the due sort on «بانتظار الفوترة».
  assert.equal((waiting.match(/sortable: true/g) ?? []).length, 1)
  // «فاتورة المبيعات»: the green box, a press opens the file.
  assert.match(screen, /<WaitingSalesInvoiceCell[\s\S]*?filePath=\{row\.sales_invoice_file_path \?\? null\}[\s\S]*?wrap/)
  assert.match(col('sales_invoice'), /salesInvoiceOf\(row\) \?\? <span className="text-muted">—<\/span>/)
})

// --- No sideways scroll from the 976 content width up (owner 2026-12-13,
// «في فواتير الموردين ابغى الجدول يكون كامل العرض بدون سكرول», and the second
// model's 976 frame). Measured in headless Chrome with the site's fonts and
// worst-case rows: the seven columns need about 737 px; at 976 they take
// 165 / 181 / 151 / 155 / 141 / 152 beside the tick (the frame: 160 / 170 /
// 150 / 150 / 150 / 154), at 1136 196 / 211 / 177 / 179 / 165 / 177.
test('«بانتظار الفوترة» fits the content width: the frame\'s shares, wrapping names, numbers on one line', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const unitColumn'), screen.indexOf('const invoicedColumns'))
  // unit, project, hours (shared), then the tick, the due, the sales invoice,
  // the delivery of «بانتظار الفوترة».
  assert.deepEqual(
    [...columns.matchAll(/width: '([^']+)'/g)].map((m) => m[1]),
    ['18%', '19%', '16%', '2.5rem', '16%', '15%', '16%'],
  )
  assert.doesNotMatch(columns, /min-w-|minWidth|truncate-safe|max-w-\[/)
  const table = screen.slice(screen.indexOf('<DataTable\n          size="md"'))
  const props = table.slice(0, table.indexOf('/>'))
  assert.doesNotMatch(props, /\sclassName=|min-w|overflow/)
  assert.match(props, /cellTextClassName="text-\[13px\]"\s+cellClassName="py-2"/)
  const hours = screen.slice(screen.indexOf('const hoursCell'), screen.indexOf('const unitColumn'))
  // Names wrap; the figures, amounts and pills stay on one line.
  assert.match(columns, /<span className="flex flex-col whitespace-normal text-start">\s+<UnitIdentityCell/)
  assert.match(columns, /<PoPill\s+className="mt-0\.5 whitespace-nowrap"/)
  assert.match(columns, /<span className="whitespace-nowrap font-semibold">\s+<Price value=\{row\.due_amount\} \/>/)
  assert.match(hours, /<span className="whitespace-nowrap">\s+<SupplierQuantity/)
  assert.match(hours, /<SupplierPrice\s+price=\{row\.supplier_price\}/)
  assert.match(
    read('src', 'components', 'supplierInvoices', 'SupplierPrice.tsx'),
    /<span className="whitespace-nowrap">\s+<Price value=\{price\}/,
  )
  assert.doesNotMatch(columns, /!whitespace-normal/)
  assert.match(screen, /canOpenPage=\{canOpenSalesInvoice\}\s+wrap\s+\/>/)
  // The tick without end padding.
  assert.match(columns, /width: '2\.5rem',[\s\S]*?className: 'pe-0',\s+headerClassName: 'pe-0',/)
  // The shared parts wrap only where this table asks.
  const unit = read('src', 'components', 'sales', 'UnitIdentityCell.tsx')
  assert.match(unit, /wrapType\s+\? 'whitespace-normal text-xs text-muted'\s+: 'truncate-safe max-w-\[12rem\] text-xs text-muted'/)
  const badge = read('src', 'components', 'salesInvoices', 'SalesInvoiceNumberBadge.tsx')
  assert.match(badge, /className=\{wrap \? '!whitespace-normal text-start' : undefined\}/)
  assert.match(badge, /wrap = false/)
  const hoursRow = read('src', 'components', 'operations', 'hours', 'HoursUnitRow.tsx')
  assert.match(hoursRow, /<SalesInvoiceNumberBadge number=\{invoice\.number\} \/>/)
})

test('Arabic and English keys together, his wording kept, no hamza alif in the new Arabic', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const keys = [
    'supplierWaitDeliver', 'supplierWaitDeliveredOn', 'supplierDelivOptionsFor', 'supplierDelivBy',
    'supplierWaitProjectPo', 'supplierWaitHoursPrice', 'supplierWaitDueStatus', 'supplierWaitDeliveryColumn',
    'supplierDelivUndo', 'supplierDelivUndoTitle', 'supplierDelivUndoBody', 'supplierDelivUndoConfirm',
    'supplierDelivDone', 'supplierDelivUndone', 'supplierDelivNothing', 'supplierDelivFailed',
    'supplierDelivErrManage', 'supplierDelivErrItems', 'supplierDelivErrMonthGone', 'supplierDelivErrInvoiced',
    'supplierDelivErrOwned', 'supplierDelivErrNoPo', 'supplierDelivErrNotDeliverable',
  ]
  for (const key of keys) {
    const lines = tr.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]/, key)
  }
  // His wording of 2026-12-14: «تم التسليم = تسليم الكرت», «تم التسليم (بعد) = سُلمت في ززز», then «سلمت = سلم».
  assert.ok(tr.includes("supplierWaitDeliver: 'تسليم الكرت',"))
  assert.ok(tr.includes("supplierWaitDeliveredOn: 'سُلم في {date}',"))
  assert.ok(tr.includes("supplierWaitDeliver: 'Deliver card',"))
  assert.ok(tr.includes("supplierWaitDeliveredOn: 'Delivered on {date}',"))
  assert.ok(tr.includes("supplierDelivUndoBody: 'ترجع {code} الى زر «تسليم الكرت»."))
  assert.doesNotMatch(tr, /supplierWaitDelivered:/)
  for (const [key, ar] of [
    ['supplierWaitProjectPo', 'المشروع وامر الشراء'],
    ['supplierWaitHoursPrice', 'الساعات والسعر'],
    ['supplierWaitDueStatus', 'المستحق والحالة'],
    ['supplierWaitDeliveryColumn', 'التسليم'],
  ])
    assert.ok(tr.includes(`${key}: '${ar}',`), key)
  for (const key of keys.filter((k) => k.startsWith('supplierDelivErr')))
    assert.ok(Object.values(lib.SUPPLIER_DELIVERED_ERROR_MESSAGES).includes(key), key)
})

test('«المفوتر» fits too: the shared unit, project and hours columns, then the due and the two invoices', () => {
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  const columns = screen.slice(screen.indexOf('const invoicedColumns: DataTableColumn'), screen.indexOf('const banded'))
  assert.deepEqual(
    [...columns.matchAll(/width: '([^']+)'/g)].map((m) => m[1]),
    ['14%', '17%'],
  )
  assert.match(columns, /^    unitColumn,\n    projectColumn,\n    hoursColumn,$/m)
  assert.doesNotMatch(columns, /min-w-|truncate-safe|max-w-\[|<Checkbox/)
  // No tick, no pencil, no «التسليم» on «المفوتر».
  assert.doesNotMatch(columns, /key: 'select'|key: 'delivered'/)
})

// The adjusted-hours mark (owner 2026-12-14: «مو شرط كلمة معدلة تظهر … بحيث
// ماتاخذ مساحة», «خليها ايقونة تعجب», «برتقالي فاتح», then «علامة التعجب مو
// موجودة» / «ابنيها محليا»): the library part «علامة ساعات معدلة» (`501:58954`)
// in place of the «معدلة» badge and the client's lines under it.
test('the adjusted-hours mark: «!» in warning tokens, the same content, a label, a tap opens it', () => {
  const mark = read('src', 'components', 'supplierInvoices', 'AdjustedHoursMark.tsx')
  // The drawing: a 14 px circle on warning-soft, a 1 px warning outline, the «!».
  assert.match(mark, /<svg\s+width="14"\s+height="14"\s+viewBox="0 0 14 14"\s+aria-hidden="true"\s+className="text-warning"/)
  assert.match(mark, /r="6\.5"\s+className="fill-warning-soft"\s+stroke="currentColor"\s+strokeWidth="1"/)
  assert.match(mark, /strokeWidth="1\.5"\s+strokeLinecap="round"/)
  assert.doesNotMatch(mark, /#[0-9a-fA-F]{3,6}\b|(amber|orange|yellow)-\d/)
  // Nothing lost: the client's figure, the client's additional, the mark lines.
  assert.match(mark, /const lines = markLines\(row, t, lang\)/)
  assert.match(mark, /template=\{t\('supplierFigClientShort'\)\}\s+value=\{figures\.client\}/)
  assert.match(mark, /template=\{t\('supplierWaitAdditional'\)\}\s+value=\{clientAdditional\}/)
  assert.match(mark, /\{lines\.map\(\(line\) => \(/)
  // The label reads «معدلة» and the same lines.
  assert.match(mark, /const spoken = \[\s+t\('supplierFigChanged'\),/)
  assert.match(mark, /\.\.\.lines,\s+\]\s+\.filter\(Boolean\)\s+\.join\('\. '\)/)
  assert.match(mark, /aria-label=\{spoken\}/)
  // Hover / focus: the tooltip; a press (a tap on a phone, Enter): the popover.
  assert.match(mark, /<Popover>\s+<Tooltip content=\{content\}>\s+<PopoverTrigger asChild>\s+<button\s+type="button"/)
  assert.match(mark, /<PopoverContent[^>]*>\s+\{content\}\s+<\/PopoverContent>/)
  // The screen: no «معدلة» badge any more.
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.doesNotMatch(screen, /t\('supplierFigChanged'\)|supplierFigClientShort/)
})
