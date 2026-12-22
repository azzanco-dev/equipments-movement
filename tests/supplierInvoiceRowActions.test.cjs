// «مستخلص السداد» before the payment and on the invoice's rows (owner
// 2026-12-16: «مستخلص السداد بيصير قبل السداد ومن صف الفاتورة, واذا ضغطت
// عليه يخليه ضمن المسدد», «ممكن زر خيارات, سداد, ايقاف عن السداد», and on the
// date «يسال عن التاريخ ويكون بتاريخ اليوم»; built on the site without a new
// drawing): the «خيارات» of «المفوتر», the menu of each payment state, the
// shared payment flow (pay first, then the sheet), the invoice page's new
// button, the column widths, and the copy.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const between = (text, from, to) => {
  const start = text.indexOf(from)
  assert.ok(start >= 0, `missing ${from}`)
  const end = text.indexOf(to, start + from.length)
  assert.ok(end > start, `missing ${to}`)
  return text.slice(start, end)
}

const ACTIONS = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceRowActions.tsx')
const PAYMENT = read('src', 'components', 'supplierInvoices', 'SupplierInvoicePayment.tsx')
const HOOK = read('src', 'components', 'supplierInvoices', 'useSupplierVoucher.tsx')
const SCREEN = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
const DATA = read('src', 'lib', 'supplierInvoicesData.ts')
const VOUCHER_DATA = read('src', 'lib', 'supplierPaymentVoucherData.ts')

test('the menu of each payment state, in its order', () => {
  const menu = between(ACTIONS, 'export const INVOICE_ROW_MENU', '\n}\n')
  // 2026-12-17: the sheet before the payment, which records only.
  assert.match(menu, /unpaid: \[\s+\{ action: 'print', label: 'supplierVoucherPrint' \},\s+\{ action: 'share', label: 'sheetShareWhatsapp' \},\s+\{ action: 'pay', label: 'supplierPayRegister' \},\s+\{ action: 'hold', label: 'supplierPayHold' \},\s+\]/)
  assert.match(menu, /held: \[\s+\{ action: 'release', label: 'supplierPayRelease' \},\s+\{ action: 'note', label: 'supplierPayEditNote' \},\s+\]/)
  // «مشاركة عبر الواتس» (2026-12-17) beside the print.
  assert.match(menu, /paid: \[\s+\{ action: 'print', label: 'supplierVoucherPrint' \},\s+\{ action: 'share', label: 'sheetShareWhatsapp' \},\s+\{ action: 'undo', label: 'supplierPayUndo' \},\s+\]/)
  assert.match(ACTIONS, /pay: Check,/)
  assert.doesNotMatch(ACTIONS, /payPrint/)
  assert.match(ACTIONS, /print: Printer,/)
})

test('the button: as the waiting tab\'s, light green once paid, a spinner in the chevron\'s place', () => {
  assert.match(ACTIONS, /variant=\{paid \? 'success' : 'outline'\}/)
  assert.match(ACTIONS, /size="sm"\s+loading=\{busy\}/)
  assert.match(ACTIONS, /\{!busy && \(\s+<ChevronDown/)
  // Its accessible name names the unit and the state.
  assert.match(ACTIONS, /t\('supplierInvOptionsFor'\)\s+\.replace\('\{code\}', code\)\s+\.replace\('\{state\}', t\(SUPPLIER_PAYMENT_LABEL_KEYS\[status\]\)\)/)
  assert.match(ACTIONS, /<DropdownMenuItem[\s\S]*?disabled=\{busy\}[\s\S]*?onSelect=\{\(\) => onAction\(action\)\}/)
})

test('the column: last, for purchasing.manage only, the invoice\'s actions on every one of its rows', () => {
  const columns = between(SCREEN, 'const invoicedColumns: DataTableColumn', 'const banded = useMemo')
  assert.match(columns, /\.\.\.\(canManage\s+\? \[\s+\{\s+key: 'invoice_actions',\s+header: t\('supplierWaitActions'\),\s+width: '6\.5rem',/)
  assert.match(columns, /: \[\]\),\s+\]\s+\/\/ Every second/)
  assert.match(columns, /busy=\{\s+openingInvoice === row\.supplier_invoice_id \|\|\s+payFlow\.busyId === row\.supplier_invoice_id\s+\}/)
  // The press reads the invoice's header, refuses a moved state, then runs
  // the invoice page's own dialogs.
  const act = between(SCREEN, 'const invoiceAction = async', '\n  // --- «طباعة مستخلص»')
  assert.match(act, /await fetchSupplierInvoiceHead\(id\)/)
  assert.match(act, /paymentStatusOf\(invoice\.payment_status\) !==\s+paymentStatusOf\(row\.supplier_invoice_payment_status\)/)
  assert.match(act, /toast\(\{ title: t\('supplierPayStateChanged'\), tone: 'danger' \}\)\s+reload\(\)/)
  assert.match(act, /if \(action === 'print'\) void payFlow\.printAgain\(invoice\)\s+else if \(action === 'share'\) void payFlow\.shareVoucher\(invoice\)\s+else payFlow\.open\(action, invoice\)/)
  assert.match(act, /toast\(\{ title: t\('supplierInvLoadError'\), tone: 'danger' \}\)/)
  assert.match(SCREEN, /const payFlow = useSupplierPaymentFlow\(\{\s+canManage,\s+onChanged: reload,\s+\}\)/)
  assert.match(SCREEN, /\{payFlow\.node\}/)
  assert.match(DATA, /export async function fetchSupplierInvoiceHead\([\s\S]*?\.from\('supplier_invoice_list'\)\s+\.select\(INVOICE_SELECT\)\s+\.eq\('id', id\)\s+\.maybeSingle\(\)/)
})

test('the widths: the actions column taken from the names, the invoices and the payment; the amount kept', () => {
  const shares = between(SCREEN, 'const INVOICED_SHARES = {', '} as const')
  const parse = (name) => {
    const line = shares.match(new RegExp(`${name}: \\{([^}]*)\\}`))[1]
    return Object.fromEntries(line.split(',').map((part) => part.split(':').map((s) => s.trim())).filter((p) => p[0]).map(([k, v]) => [k, Number(v)]))
  }
  const plain = parse('plain')
  const actions = parse('actions')
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0)
  // «PO المورد» (9.5rem, fixed, 2026-12-22) is about 13.5% of the table,
  // out of both variants.
  assert.equal(sum(plain), 86.5)
  assert.equal(actions.due, plain.due)
  // 6.5rem of the 966 px table at 976 is about 11%.
  assert.equal(sum(actions), 75)
  assert.match(SCREEN, /const shares = INVOICED_SHARES\[canManage \? 'actions' : 'plain'\]/)
})

test('«تسجيل سداد» records only; the sheet prints before or after the payment (owner 2026-12-17)', () => {
  const flow = between(PAYMENT, 'export function useSupplierPaymentFlow(', '\nexport function SupplierInvoicePaymentCard(')
  // «ابغى اقدر اطبع مستخلص السداد بدون ماسوي سداد, السداد يكون بعدين»: the
  // «تسجيل السداد» dialog, its confirm «تسجيل السداد», no print after it.
  assert.match(flow, /open=\{dialog === 'pay'\}\s+onOpenChange/)
  assert.match(flow, /onDone=\{\(\) => done\('supplierPayDoneRecorded'\)\}/)
  assert.doesNotMatch(PAYMENT, /paidThenPrint|reprintHint|supplierPayRecordPrint|payPrint/)
  const pay = between(PAYMENT, 'function PayDialog(', '\n/** «ايقاف السداد»')
  assert.match(pay, /\{t\('supplierPayRecord'\)\}\s+<\/Button>/)
  assert.doesNotMatch(pay, /voucher|print/i)
  // The dialog calls onDone only after set_supplier_invoice_paid succeeded.
  assert.match(pay, /const result = await setSupplierInvoicePaid\(invoice\.id, paidOn\)[\s\S]*?if \(result\.error\) \{[\s\S]*?return\s+\}\s+onDone\(\)/)
  // Today by default, not after today.
  assert.match(pay, /setPaidOn\(saudiDateKey\(\)\)/)
  assert.match(pay, /max=\{today\}/)
  // The sheet printed on its own: no write.
  const again = between(flow, 'const printAgain = async', '\n  const confirm')
  assert.doesNotMatch(again, /setSupplierInvoice|undoSupplier|release/)
  // The sheet's read: unpaid and paid print, held is refused.
  assert.match(VOUCHER_DATA, /if \(row\.payment_status === 'held'\) return \{ kind: 'held' \}/)
  assert.doesNotMatch(VOUCHER_DATA, /not_paid|payment_status !== 'paid'/)
  assert.match(HOOK, /stale: 'supplierVoucherHeld',/)
})

test('the shared preparation: one hook for the print button and for «مستخلص السداد»', () => {
  assert.match(HOOK, /export function useSupplierVoucher\(\)/)
  assert.match(HOOK, /if \(head\.kind !== 'ok'\) return 'stale'/)
  // Busy until the sheet's own print ends (a file's sheet is unmounted by
  // `share`, «مشاركة عبر الواتس», 2026-12-17).
  assert.match(HOOK, /onDone=\{\(\) => \{\s+\/\/[^\n]*\n\s+if \(prepared\.mode !== 'print'\) return\s+setPrepared\(null\)\s+finish\(\)\s+\}\}/)
  assert.match(HOOK, /const finish = \(\) => \{\s+running\.current = false\s+if \(mounted\.current\) setBusy\(null\)\s+\}/)
  assert.match(PAYMENT, /const voucher = useSupplierVoucher\(\)/)
  assert.match(PAYMENT, /\{voucher\.sheet\}/)
})

test('the invoice page: ONE pay button «تسجيل سداد», recording only', () => {
  const card = PAYMENT.slice(PAYMENT.indexOf('export function SupplierInvoicePaymentCard('))
  assert.match(card, /\{canManage && actions\.pay && \(\s+<Button\s+variant="primary"\s+size="sm"\s+loading=\{busy\}\s+icon=\{<Check size=\{14\} aria-hidden="true" \/>\}\s+onClick=\{\(\) => flow\.open\('pay', invoice\)\}\s+>\s+\{t\('supplierPayRegister'\)\}/)
  assert.equal((card.match(/actions\.pay && /g) ?? []).length, 1)
  assert.equal((card.match(/flow\.open\('pay',/g) ?? []).length, 1)
  assert.doesNotMatch(card, /t\('supplierVoucherTitle'\)/)
  // Print and share for an unpaid and a paid invoice, not while held.
  assert.match(card, /\{status !== 'held' && voucherAction\}/)
})

test('the copy: Arabic and English together, no hamza on alif, no banned phrases', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  for (const key of ['supplierPayRegister', 'supplierPayRecord', 'supplierPayStateChanged', 'supplierInvOptionsFor', 'supplierVoucherHeld']) {
    const lines = tr.split('\n').filter((l) => l.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, key)
    assert.doesNotMatch(lines[0], /[أإآ]|يرجى|بنجاح|تم |حدث خطا|لم يتم/, key)
  }
  assert.match(tr, /supplierPayRecord: 'تسجيل السداد',/)
  assert.match(tr, /supplierPayRegister: 'تسجيل سداد',/)
  // The print-after-payment messages are gone with it.
  for (const key of ['supplierPayRecordPrint', 'supplierPayPrintFailed', 'supplierPayPrintAgainList', 'supplierPayPrintAgainPage', 'supplierVoucherNotPaid'])
    assert.ok(!tr.includes(`    ${key}: `), key)
})
