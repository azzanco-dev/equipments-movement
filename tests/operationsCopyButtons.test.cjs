const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-12: «سوي زر النسخ في صفحات العمليات والتشغيل لاهم البيانات»,
// then «في العقود, اضف زر النسخ لpo المورد و po العميل لكل واحد زر», «في
// ساعات التشغيل, زر نسخ للترقيم, لرقم الPO» and «في ساعات التشغيل اضف جنب
// اسم المشروع, اسم المشروع بالانقليزي».

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

/** `src/lib/clipboard.ts` run with the given browser globals. */
function loadClipboard(globals) {
  const code = ts.transpileModule(read('src/lib/clipboard.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: 'es2020' },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, ...globals })
  return exports
}

class FakeElement {}

/** A document whose `execCommand('copy')` answers `answer`. */
function fakeDocument(answer) {
  const calls = { appended: 0, removed: 0, commands: [], value: null }
  const area = Object.assign(new FakeElement(), {
    style: {},
    setAttribute() {},
    select() {},
    setSelectionRange() {},
    remove() {
      calls.removed += 1
    },
  })
  const document = {
    activeElement: null,
    body: {
      appendChild(node) {
        calls.appended += 1
        calls.value = node.value
      },
    },
    createElement: () => area,
    execCommand(command) {
      calls.commands.push(command)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { document, calls }
}

test('copyText uses the Clipboard API and trims the value', async () => {
  const written = []
  const { copyText } = loadClipboard({
    navigator: { clipboard: { writeText: async (text) => written.push(text) } },
    HTMLElement: FakeElement,
  })
  assert.equal(await copyText('  SPO260046 '), true)
  assert.deepEqual(written, ['SPO260046'])
})

test('copyText falls back to a hidden text box when the API refuses', async () => {
  const { document, calls } = fakeDocument(true)
  const { copyText } = loadClipboard({
    navigator: {
      clipboard: {
        writeText: async () => {
          throw new Error('denied')
        },
      },
    },
    document,
    HTMLElement: FakeElement,
  })
  assert.equal(await copyText('CPO260012'), true)
  assert.deepEqual(calls.commands, ['copy'])
  assert.equal(calls.value, 'CPO260012')
  assert.equal(calls.appended, 1)
  assert.equal(calls.removed, 1)
})

test('copyText answers false instead of throwing when nothing copies', async () => {
  const blank = loadClipboard({ HTMLElement: FakeElement })
  assert.equal(await blank.copyText('   '), false)

  const noBrowser = loadClipboard({ HTMLElement: FakeElement })
  assert.equal(await noBrowser.copyText('EX-12'), false)

  const refused = fakeDocument(false)
  const old = loadClipboard({
    navigator: {},
    document: refused.document,
    HTMLElement: FakeElement,
  })
  assert.equal(await old.copyText('EX-12'), false)
  assert.equal(refused.calls.removed, 1)

  const thrown = fakeDocument(new Error('no'))
  const broken = loadClipboard({
    navigator: {},
    document: thrown.document,
    HTMLElement: FakeElement,
  })
  assert.equal(await broken.copyText('EX-12'), false)
  assert.equal(thrown.calls.removed, 1)
})

test('the shared CopyButton: an IconButton with a name, a check, a clear failure', () => {
  const source = read('src/components/ui/CopyButton.tsx')
  assert.match(source, /<IconButton/)
  assert.match(source, /size="sm"/)
  assert.match(source, /copyText\(value\)/)
  assert.match(source, /event\.stopPropagation\(\)/)
  assert.match(source, /t\('copyAction'\)/)
  assert.match(source, /t\('copyDone'\)/)
  assert.match(source, /t\('copyFailed'\)/)
  assert.match(source, /tone: 'danger'/)
  assert.match(source, /role="status"/)
  assert.match(source, /text-success/)
  assert.doesNotMatch(source, /(gray|emerald|green|red|amber)-\d{2,3}|#[0-9a-f]{3,6}\b/i)
  assert.match(
    read('src/components/ui/index.ts'),
    /export \{ CopyButton \} from '\.\/CopyButton'/,
  )
  assert.match(read('src/components/ui/Toast.tsx'), /export function useOptionalToast\(\)/)
})

test('«عقود التاجير»: a copy button after the client PO only', () => {
  const card = read('src/components/sales/UnitWideCard.tsx')
  assert.match(card, /copyContractNumber = false/)
  assert.match(
    card,
    /copyContractNumber && \(\s*<CopyButton\s+value=\{contract\.number\}\s+what=\{t\('copyWhatClientPo'\)\}/,
  )
  // Owner 2026-12-12, «وشيل زر النسخ من po المورد في العقود».
  assert.equal((card.match(/<CopyButton/g) ?? []).length, 1)
  assert.doesNotMatch(card, /supplierPo\.number\}\s+what=/)
  // On the contracts page only: «كروت المعدات» was not asked for.
  assert.match(read('src/components/sales/RentalUnitsList.tsx'), /\n\s+copyContractNumber\n/)
  assert.doesNotMatch(read('src/components/sales/OperationsCardsList.tsx'), /copyContractNumber/)
})

test('«ساعات التشغيل»: the company number copies from its chip, the PO from a button', () => {
  const row = read('src/components/operations/hours/HoursUnitRow.tsx')
  // Owner 2026-12-22 («شيل زر النسخ, خلي مجرد اضغط على مربع الR يسوي نسخ,
  // ويطلع جنب ايقونة انه انتسخ بانيميشن»): no copy button beside the company
  // number; a press on the chip copies it.
  assert.match(row, /<CompanyNumberCopyChip value=\{row\.contractor_equipment_code\} \/>/)
  assert.doesNotMatch(row, /copyWhatCompanyNumber/)
  assert.equal((row.match(/<CopyButton\b/g) ?? []).length, 1)
  assert.match(
    row,
    /<CopyButton value=\{row\.client_po_number\} what=\{t\('copyWhatClientPo'\)\} \/>/,
  )

  const cell = read('src/components/sales/UnitIdentityCell.tsx')
  const chip = cell.slice(
    cell.indexOf('export function CompanyNumberCopyChip'),
    cell.indexOf('export function PlateOrChassis'),
  )
  // A real button with the chip's look; the press stays inside it.
  assert.match(chip, /<button\s+type="button"/)
  assert.match(chip, /event\.stopPropagation\(\)/)
  assert.match(chip, /const ok = await copyText\(text\)/)
  assert.match(chip, /max-w-\[6rem\][^"]*rounded border bg-surface px-1 text-\[11px\]/)
  // The mark grows in beside the chip and leaves after a moment: a green
  // check, or a red mark with a toast when the copy fails.
  assert.match(cell, /const COPY_FEEDBACK_MS = 1500/)
  assert.match(chip, /transition-\[opacity,transform\] duration-200 ease-out motion-reduce:transition-none/)
  assert.match(chip, /state === 'idle' \? 'scale-50 opacity-0' : 'scale-100 opacity-100'/)
  // The mark floats beside the chip, out of the flow (his report the same
  // day: beside a long chassis it pushed the chassis to the next line).
  assert.match(chip, /className=\{`relative inline-flex shrink-0 items-center /)
  assert.match(
    chip,
    /pointer-events-none absolute start-full top-1\/2 z-\[1\] ms-0\.5 inline-flex h-\[18px\] w-\[18px\] -translate-y-1\/2 items-center justify-center rounded-full text-bg shadow-sm ring-2 ring-bg/,
  )
  assert.doesNotMatch(chip, /w-0 scale-50|w-3\.5 scale-100/)
  // «خل لها لون واضح»: a solid green disc (red when the copy failed) with
  // the icon in the page colour.
  assert.match(chip, /state === 'failed' \? 'bg-danger' : 'bg-success'/)
  assert.match(chip, /<Check size=\{12\} strokeWidth=\{3\.5\} className="shrink-0" \/>/)
  assert.match(chip, /<AlertCircle size=\{12\} strokeWidth=\{2\.5\} className="shrink-0" \/>/)
  assert.match(chip, /toast\?\.\(\{ title: t\('copyFailed'\)\.replace\('\{what\}', what\), tone: 'danger' \}\)/)
  // Named for a screen reader, and the result is read out.
  assert.match(chip, /aria-label=\{`\$\{name\}: \$\{text\}\. \$\{action\}`\}/)
  assert.match(chip, /role="status" aria-live="polite"/)
})

test('«ساعات التشغيل»: the English project name beside the Arabic heading', () => {
  const panel = read('src/components/operations/hours/HoursProjectPanel.tsx')
  assert.match(panel, /projectNameEn\?: string \| null/)
  assert.match(panel, /lang === 'ar' && englishName && englishName !== projectName\.trim\(\)/)
  assert.match(panel, /<bdi\s+dir="ltr"\s+lang="en"/)
  const hub = read('src/screens/operations/OperationsHoursHubScreen.tsx')
  assert.match(hub, /projectNameEn=\{projectNameEn\}/)
  assert.match(hub, /selectedRow \? selectedRow\.project_name_en : rows\[0\]\?\.project_name_en/)
})

test('the copy wording: Arabic and English together, no hamza, no «تم»', () => {
  const source = read('src/i18n/translations.ts')
  const keys = [
    'copyAction',
    'copyDone',
    'copyFailed',
    'copyWhatClientPo',
    'copyWhatCompanyNumber',
  ]
  for (const key of keys) {
    const lines = source.match(new RegExp(`^\\s+${key}: .*$`, 'gm')) ?? []
    assert.equal(lines.length, 2, key)
    const arabic = lines[0]
    assert.doesNotMatch(arabic, /[أإآ]/, key)
    assert.doesNotMatch(arabic, /تم |بنجاح|يرجى/, key)
  }
  assert.match(source, /copyAction: 'نسخ \{what\}'/)
  assert.match(source, /copyDone: 'نُسخ \{what\}'/)
  assert.match(source, /copyFailed: 'تعذر نسخ \{what\}، انسخه يدويا'/)
  // The client PO is «عقد التاجير» on every screen (tests/rentalContractsLib).
  assert.match(source, /copyWhatClientPo: 'رقم عقد التاجير'/)
  assert.doesNotMatch(source, /copyWhatSupplierPo/)
})

test('«فاتورة جديدة»: supplier, company number, contract PO with copy, and the price', () => {
  // Owner 2026-12-12: «في صفحة انشاء الفاتورة, ابغى تضيف تفاصيل, اسم المورد,
  // ترقيم الشركة, رقم الPO وزر النسخ», then «برضه اضف سعر الساعة».
  const select = read('src/lib/salesInvoicesData.ts')
  const line = /INVOICEABLE_MONTH_SELECT =\s*'([^']*)'/.exec(select)[1].split(',')
  for (const column of [
    'client_po_number',
    'contractor_equipment_code',
    'equipment_lessor_name',
    'equipment_ownership_status',
    'effective_client_price',
    'effective_client_price_unit',
  ])
    assert.ok(line.includes(column), column)

  const parts = read('src/components/salesInvoices/InvoiceLineParts.tsx')
  assert.match(parts, /displayCompanyNumber\(companyNumber\)/)
  assert.match(
    parts,
    /<CopyButton\s+value=\{shownCompanyNumber\}\s+what=\{t\('copyWhatCompanyNumber'\)\}/,
  )
  // The contract pill is no link: it would leave the half-filled invoice.
  assert.match(parts, /<PoPill number=\{contract\} \/>/)
  assert.match(parts, /<CopyButton value=\{contract\} what=\{t\('copyWhatClientPo'\)\} \/>/)

  const card = read('src/components/salesInvoices/InvoiceableMonthsCard.tsx')
  assert.match(card, /companyNumber=\{row\.contractor_equipment_code\}/)
  assert.match(card, /contractNumber=\{row\.client_po_number\}/)
  // Owner 2026-12-22: the supplier's name only; no fixed owner name
  // (Al-Azani, Takween, F, B) under the unit.
  assert.match(card, /supplierName=\{row\.equipment_lessor_name\}/)
  assert.doesNotMatch(card, /ownershipBadge/)
  assert.match(parts, /\{supplierName\?\.trim\(\) && \(/)
  // 2026-12-17: «الوحدة» after the month and «سعر الوحدة» in place of
  // «السعر»; a month or week price stays under the unit price.
  assert.match(card, /<th className=\{HEAD\}>\{t\('salesInvoiceRateUnit'\)\}<\/th>\s+<th className=\{HEAD\}>\{t\('salesInvoiceHours'\)\}<\/th>\s+<th className=\{HEAD\}>\{t\('salesInvoiceUnitPrice'\)\}<\/th>/)
  assert.match(card, /const unitPrice = invoiceUnitPrice\(row\)/)
  assert.match(
    card,
    /<SalePrice\s+value=\{row\.effective_client_price\}\s+unit=\{row\.effective_client_price_unit\}/,
  )
  // Seven columns after the box: the full-width rows under a month follow.
  assert.equal((card.match(/colSpan=\{7\}/g) ?? []).length, 2)
  assert.doesNotMatch(card, /colSpan=\{[56]\}/)
  // The invoice's own page keeps the short identity.
  assert.doesNotMatch(
    read('src/components/salesInvoices/SalesInvoiceLinesCard.tsx'),
    /contractNumber=|companyNumber=/,
  )
})
