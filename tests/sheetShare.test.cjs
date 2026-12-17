// «مشاركة عبر الواتس» of the supplier sheets (owner 2026-12-17: «طيب زر
// مشاركة المستخلص عبر الواتس», «ومفروض يرفق الملف من نفسه», «ايوه هو بيختار
// جهة الاتصال»): the pure parts (the PDF wrapper, the file name, the footer,
// the share-or-download decision, the message) and the wiring of both sheets.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      Array,
      Object,
      String,
      Number,
      Uint8Array,
      Error,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadLib('sheetShare')
const text = (bytes) => Buffer.from(bytes).toString('latin1')

test('the PDF: one JPEG per A4 page, a valid cross-reference table', () => {
  const jpeg = (n) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, n, 0x00, 0xff, 0xd9])
  const bytes = lib.jpegPagesToPdf([
    { jpeg: jpeg(1), width: 1587, height: 2244 },
    { jpeg: jpeg(2), width: 1587, height: 2244 },
  ])
  const pdf = text(bytes)
  assert.ok(pdf.startsWith('%PDF-1.4\n'))
  assert.ok(pdf.endsWith('%%EOF\n'))
  assert.match(pdf, /<< \/Type \/Pages \/Count 2 \/Kids \[3 0 R 6 0 R\] >>/)
  assert.equal((pdf.match(/\/Type \/Page /g) ?? []).length, 2)
  assert.match(pdf, /\/MediaBox \[0 0 595\.28 841\.89\]/)
  assert.match(pdf, /\/Width 1587 \/Height 2244 \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode \/Length 8 >>/)
  assert.match(pdf, /q 595\.28 0 0 841\.89 0 0 cm \/Im0 Do Q/)
  // Every offset of the table points at its object.
  const xref = Number(pdf.match(/startxref\n(\d+)\n/)[1])
  assert.equal(pdf.slice(xref, xref + 4), 'xref')
  const table = pdf.slice(xref).split('\n')
  assert.equal(table[1], '0 9')
  for (let id = 1; id < 9; id += 1) {
    const offset = Number(table[2 + id].slice(0, 10))
    assert.equal(pdf.slice(offset, offset + `${id} 0 obj`.length), `${id} 0 obj`, String(id))
  }
  assert.match(pdf, /trailer\n<< \/Size 9 \/Root 1 0 R >>/)
  // The image bytes go in as they are.
  assert.ok(pdf.includes('stream\n\xff\xd8\xff\xe0\x01\x00\xff\xd9\nendstream'))
  assert.throws(() => lib.jpegPagesToPdf([]), /pdf_no_pages/)
})

test('the file name: the print title, cleaned, with .pdf', () => {
  assert.equal(
    lib.sheetPdfFileName('مستخلص سداد مؤسسة الراشد INV-2026/0457'),
    'مستخلص سداد مؤسسة الراشد INV-2026 0457.pdf',
  )
  assert.equal(lib.sheetPdfFileName('مستخلص  a:b*c?"d<e>f|g\\h\n2026-11'), 'مستخلص a b c d e f g h 2026-11.pdf')
  assert.equal(lib.sheetPdfFileName('  '), 'document.pdf')
})

test('the footer: the print\'s two @page boxes in both languages', () => {
  const words = {
    ar: { quotationPrintPage: 'صفحة', quotationPrintPageOf: 'من', quotationPrintFileIssued: 'اصدار الملف' },
    en: { quotationPrintPage: 'Page', quotationPrintPageOf: 'of', quotationPrintFileIssued: 'File issued' },
  }
  assert.deepEqual(JSON.parse(JSON.stringify(lib.sheetFooterTexts(words, 2, 3, '17/12/2026 12:07 PM'))), {
    page: 'صفحة 2 من 3 / Page 2 of 3',
    issued: 'اصدار الملف / File issued: 17/12/2026 12:07 PM',
  })
  // The words are the print's own keys.
  const tr = read('src', 'i18n', 'translations.ts')
  for (const key of ['quotationPrintPage', 'quotationPrintPageOf', 'quotationPrintFileIssued'])
    assert.ok(tr.includes(`    ${key}: `), key)
})

test('share or download: the share sheet only where files can be shared', () => {
  const file = { name: 'x.pdf' }
  assert.equal(lib.sheetShareRoute(undefined, file), 'download')
  assert.equal(lib.sheetShareRoute({}, file), 'download')
  assert.equal(lib.sheetShareRoute({ share: async () => {} }, file), 'download')
  assert.equal(lib.sheetShareRoute({ share: async () => {}, canShare: () => false }, file), 'download')
  assert.equal(lib.sheetShareRoute({ share: async () => {}, canShare: () => true }, file), 'share')
  let asked = null
  lib.sheetShareRoute({ share: async () => {}, canShare: (data) => ((asked = data), true) }, file)
  assert.equal(asked.files.length, 1)
  assert.equal(asked.files[0], file)
  assert.equal(
    lib.sheetShareRoute({ share: async () => {}, canShare: () => { throw new Error('x') } }, file),
    'download',
  )
  // A closed share sheet is silent; a refused one (the tap too far behind) asks for a new tap.
  assert.equal(lib.isShareCancel({ name: 'AbortError' }), true)
  assert.equal(lib.isShareCancel({ name: 'NotAllowedError' }), false)
  assert.equal(lib.isShareCancel(null), false)
  assert.equal(lib.isShareBlocked({ name: 'NotAllowedError' }), true)
  assert.equal(lib.isShareBlocked({ name: 'AbortError' }), false)
})

test('the message: the supplier, the reference and the amount, the digits isolated', () => {
  assert.equal(
    lib.sheetShareText('مستخلص سداد {supplier}، فاتورة {reference}، المبلغ {amount} ريال', {
      supplier: 'مؤسسة الراشد',
      reference: lib.ltr('INV-0457'),
      amount: '57,323.06',
    }),
    'مستخلص سداد مؤسسة الراشد، فاتورة ⁦INV-0457⁩، المبلغ ⁦57,323.06⁩ ريال',
  )
  const tr = read('src', 'i18n', 'translations.ts')
  for (const key of ['supplierShareVoucherText', 'supplierShareStatementText']) {
    const lines = tr.split('\n').filter((line) => line.startsWith(`    ${key}: `))
    assert.equal(lines.length, 2, key)
    for (const part of ['{supplier}', '{reference}', '{amount}']) assert.ok(lines.every((l) => l.includes(part)), key + part)
  }
  for (const key of ['sheetShareWhatsapp', 'sheetShareDownloaded', 'sheetShareReady', 'sheetShareNow', 'sheetShareFailed']) {
    const lines = tr.split('\n').filter((line) => line.startsWith(`    ${key}: `))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]|يرجى|بنجاح|تم /, key)
  }
})

test('the drawing library is loaded on the press only, the file is drawn from the print sheet', () => {
  const pdf = read('src', 'lib', 'sheetPdf.ts')
  assert.match(pdf, /await import\('modern-screenshot'\)/)
  assert.ok(JSON.parse(read('package.json')).dependencies['modern-screenshot'])
  // Nothing imports it statically.
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
    )
  for (const file of walk(path.join(ROOT, 'src')).filter((f) => /\.tsx?$/.test(f)))
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /from 'modern-screenshot'/, file)
  assert.match(pdf, /scale: SHEET_PDF_SCALE,/)
  assert.match(pdf, /navigator\.share\(\{ files: \[file\], title, text \}\)/)
  assert.doesNotMatch(pdf, /https?:\/\/(wa\.me|api\.whatsapp)/)
  // Both sheets hand their laid-out element over instead of printing.
  for (const sheet of ['SupplierPaymentVoucherPrintSheet', 'SupplierStatementPrintSheet']) {
    const source = read('src', 'components', 'supplierInvoices', `${sheet}.tsx`)
    assert.match(source, /onReady\?: \(root: HTMLElement, sheet: SheetFileInfo\) => void/, sheet)
    assert.match(source, /style=\{forFile \? SHEET_FILE_STYLE : undefined\}/, sheet)
    assert.match(source, /\{!forFile && <style>\{quotationPageCss\(issuedAt, 'both'\)\}<\/style>\}/, sheet)
    assert.match(source, /window\.requestAnimationFrame\(\(\) => window\.print\(\)\)/, sheet)
  }
})

test('the buttons: beside each print, the same rules', () => {
  const menu = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceRowActions.tsx')
  assert.match(
    menu,
    /paid: \[\s+\{ action: 'print', label: 'supplierVoucherPrint' \},\s+\{ action: 'share', label: 'sheetShareWhatsapp' \},\s+\{ action: 'undo', label: 'supplierPayUndo' \},/,
  )
  const screen = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
  assert.match(screen, /else if \(action === 'share'\) void payFlow\.shareVoucher\(invoice\)/)
  assert.match(
    screen,
    /disabled=\{actions\.print !== 'ok' \|\| preparing === 'print'\}\s+loading=\{preparing === 'share'\}\s+onClick=\{\(\) => void shareStatement\(\)\}/,
  )
  const button = read('src', 'components', 'supplierInvoices', 'SupplierPaymentVoucherButton.tsx')
  assert.match(button, /loading=\{voucher\.busyMode === 'share'\}/)
  assert.match(button, /\{t\('sheetShareWhatsapp'\)\}/)
  const hook = read('src', 'components', 'supplierInvoices', 'useSupplierVoucher.tsx')
  assert.match(hook, /pdf: 'sheetShareFailed',/)
  assert.match(hook, /onReady=\{prepared\.mode === 'file' \? ready\.onReady : undefined\}/)
})

test('«ايقونة واتس»: the WhatsApp glyph in currentColor on every share button, no generic share icon', () => {
  const icon = read('src', 'components', 'ui', 'WhatsAppIcon.tsx')
  assert.match(icon, /fill="currentColor"/)
  assert.match(icon, /aria-hidden="true"/)
  assert.equal((icon.match(/<path /g) ?? []).length, 1)
  assert.doesNotMatch(icon, /#[0-9a-f]{3,6}\b/i)
  assert.match(read('src', 'components', 'ui', 'index.ts'), /export \{ WhatsAppIcon \} from '\.\/WhatsAppIcon'/)
  const files = [
    ['src', 'components', 'supplierInvoices', 'SupplierInvoiceRowActions.tsx'],
    ['src', 'components', 'supplierInvoices', 'SupplierPaymentVoucherButton.tsx'],
    ['src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx'],
  ]
  for (const parts of files) {
    const source = read(...parts)
    assert.match(source, /WhatsAppIcon/, parts.at(-1))
    assert.doesNotMatch(source, /\bShare2\b/, parts.at(-1))
  }
  assert.match(read(...files[0]), /share: WhatsAppIcon,/)
})
