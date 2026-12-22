// «السداد», stage 4 of the supplier page's screens over migration 0246 (the
// approved frames `499:55979` / `499:56504` / `499:57024` the invoice page in
// its three states, `499:57230` the dialogs; owner 2026-12-15, «مبدئيا خليه
// موقوف عن السداد مع ملاحظة»: a hold carries a required note, no list of
// reasons): the pure rules, the four writers and the log against 0246, the
// payment card and its dialogs, the frozen paid invoice, every token of 0246
// mapped, and the copy.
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
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      Map,
      Set,
      Array,
      Object,
      JSON,
      Math,
      Number,
      String,
      Date,
      Intl,
      URLSearchParams,
      require(request) {
        if (modules[request]) return modules[request]
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const lib = loadLib('supplierInvoices')
const MIGRATION = read(
  'supabase',
  'migrations',
  '20261215100000_0246_supplier_invoice_payment.sql',
)
const PAYMENT = read('src', 'components', 'supplierInvoices', 'SupplierInvoicePayment.tsx')
const DETAIL = read('src', 'screens', 'purchasing', 'SupplierInvoiceDetail.tsx')
const DATA = read('src', 'lib', 'supplierInvoicesData.ts')
const DUES_LIB = read('src', 'lib', 'supplierDues.ts')
const DIALOGS = read('src', 'components', 'supplierInvoices', 'SupplierInvoiceDialogs.tsx')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const between = (text, head, end) => {
  const from = text.indexOf(head)
  assert.ok(from >= 0, head)
  const to = text.indexOf(end, from + head.length)
  assert.ok(to > from, end)
  return text.slice(from, to)
}

// --- The pure rules --------------------------------------------------------------------------

test('the three states, their labels and their drawn colours', () => {
  assert.deepEqual(plain(lib.SUPPLIER_PAYMENT_STATUSES), ['unpaid', 'paid', 'held'])
  assert.deepEqual(plain(lib.SUPPLIER_PAYMENT_LABEL_KEYS), {
    unpaid: 'supplierPayUnpaid',
    paid: 'supplierPayPaid',
    held: 'supplierPayHeld',
  })
  assert.deepEqual(plain(lib.SUPPLIER_PAYMENT_TONE), {
    unpaid: 'info',
    paid: 'success',
    held: 'warning',
  })
  assert.equal(lib.paymentStatusOf('paid'), 'paid')
  assert.equal(lib.paymentStatusOf('held'), 'held')
  assert.equal(lib.paymentStatusOf('unpaid'), 'unpaid')
  assert.equal(lib.paymentStatusOf(null), 'unpaid')
  assert.equal(lib.paymentStatusOf('other'), 'unpaid')
  // The same states and the note limit as 0246.
  assert.match(MIGRATION, /CHECK \(payment_status IN \('unpaid', 'paid', 'held'\)\)/)
  assert.equal(lib.SUPPLIER_HOLD_NOTE_MAX, 500)
  assert.match(MIGRATION, /char_length\(hold_note\) BETWEEN 1 AND 500/)
})

test('what each state allows: a paid invoice is frozen, a held one is not', () => {
  assert.deepEqual(plain(lib.supplierPaymentActions('unpaid')), {
    pay: true,
    hold: true,
    undo: false,
    editNote: false,
    release: false,
    changeUnits: true,
    remove: true,
  })
  assert.deepEqual(plain(lib.supplierPaymentActions('paid')), {
    pay: false,
    hold: false,
    undo: true,
    editNote: false,
    release: false,
    changeUnits: false,
    remove: false,
  })
  assert.deepEqual(plain(lib.supplierPaymentActions('held')), {
    pay: false,
    hold: false,
    undo: false,
    editNote: true,
    release: true,
    changeUnits: true,
    remove: true,
  })
})

test('the words of the payment cards: units in invoices', () => {
  assert.equal(lib.invoicesWords(1, 'ar'), 'فاتورة واحدة')
  assert.equal(lib.invoicesWords(2, 'ar'), 'فاتورتين')
  assert.equal(lib.invoicesWords(3, 'ar'), '3 فواتير')
  assert.equal(lib.invoicesWords(11, 'ar'), '11 فاتورة')
  // As drawn on `498:53359`.
  assert.equal(lib.unitsInInvoicesWords(3, 2, 'ar'), '3 معدات في فاتورتين')
  assert.equal(lib.unitsInInvoicesWords(3, 1, 'ar'), '3 معدات في فاتورة واحدة')
  assert.equal(lib.unitsInInvoicesWords(1, 1, 'ar'), 'معدة واحدة')
  assert.equal(lib.unitsInInvoicesWords(0, 0, 'ar'), '0 معدة')
  assert.equal(lib.unitsInInvoicesWords(2, 2, 'en'), '2 units in 2 invoices')
})

test('the log: one label per event of 0246, the date or the note as detail', () => {
  const types = [...between(MIGRATION, 'CHECK (event_type IN (', '))').matchAll(/'(\w+)'/g)].map((m) => m[1])
  assert.deepEqual(Object.keys(lib.SUPPLIER_INVOICE_EVENT_LABEL_KEYS).sort(), types.sort())
  const day = (value) => `D:${value}`
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'payment_paid', payload: { paid_on: '2026-12-10', total: 1 } }, day), 'D:2026-12-10')
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'payment_undone', payload: { paid_on: '2026-12-10' } }, day), 'D:2026-12-10')
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'payment_held', payload: { note: ' ناقص كرت ' } }, day), 'ناقص كرت')
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'hold_note_changed', payload: { note: 'جديدة', old_note: 'قديمة' } }, day), 'جديدة')
  // The note stays in the log after the release.
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'hold_released', payload: { note: 'ناقص كرت' } }, day), 'ناقص كرت')
  assert.equal(lib.supplierInvoiceEventDetail({ event_type: 'payment_paid', payload: null }, day), null)
})

// --- Every token of 0246 ------------------------------------------------------------------

test('every token the payment writers raise has its message, the field ones a field', () => {
  const writers = ['set_supplier_invoice_paid', 'undo_supplier_invoice_paid', 'set_supplier_invoice_hold', 'release_supplier_invoice_hold']
  const raised = new Set()
  for (const name of writers) {
    const body = between(MIGRATION, `CREATE FUNCTION public.${name}(`, '$$;')
    for (const [, token] of body.matchAll(/RAISE EXCEPTION '(\w+)'/g)) raised.add(token)
    // Every writer checks purchasing.manage first.
    assert.match(body, /assert_purchasing_manage\(\)/, name)
  }
  raised.add('purchasing_manage_required')
  for (const token of raised)
    assert.ok(lib.SUPPLIER_PAYMENT_ERROR_MESSAGES[token], token)
  assert.deepEqual(plain(lib.SUPPLIER_PAYMENT_FIELD_TOKENS), {
    invalid_payment_date: 'paid_on',
    hold_note_required: 'note',
    invalid_hold_note: 'note',
  })
  // The longest token wins (supplier_invoice_already_paid is not «_paid»).
  assert.equal(lib.supplierPaymentErrorToken({ message: 'supplier_invoice_already_paid' }), 'supplier_invoice_already_paid')
  assert.equal(lib.supplierPaymentErrorMessage({ message: 'hold_note_required' }), 'supplierPayErrNoteRequired')
  assert.equal(lib.supplierPaymentErrorMessage({ code: '42501', message: 'denied' }), 'supplierPayErrManage')
  assert.equal(lib.supplierPaymentErrorMessage({ message: 'boom' }), 'supplierPayFailed')
  assert.equal(lib.supplierPaymentErrorMessage(null), 'supplierPayFailed')
})

test('a paid invoice refused by the guard is named from its DETAIL', () => {
  // 0246's guard raises supplier_invoice_paid with the number as DETAIL.
  assert.match(between(MIGRATION, 'CREATE FUNCTION public.guard_supplier_invoice_paid()', '$$;'), /RAISE EXCEPTION 'supplier_invoice_paid'[\s\S]*?DETAIL = v_number/)
  assert.equal(lib.SUPPLIER_INVOICE_ERROR_MESSAGES.supplier_invoice_paid, 'supplierInvErrPaid')
  const t = (key) => (key === 'supplierInvErrPaid' ? 'الفاتورة {number} مسددة، تراجع عن السداد اول.' : key)
  assert.equal(
    lib.supplierInvoiceErrorText({ message: 'supplier_invoice_paid', details: 'LB-2026-0311' }, t),
    'الفاتورة ⁦LB-2026-0311⁩ مسددة، تراجع عن السداد اول.',
  )
  assert.equal(
    lib.supplierInvoiceErrorText({ message: 'supplier_invoice_paid' }, t),
    'الفاتورة مسددة، تراجع عن السداد اول.',
  )
  // Other refusals keep their message.
  assert.equal(lib.supplierInvoiceErrorText({ message: 'supplier_invoice_empty' }, t), 'supplierInvErrEmpty')
  // The add, remove and delete dialogs show it.
  assert.equal((DIALOGS.match(/supplierInvoiceErrorText\(result\.error, t\)/g) ?? []).length, 3)
  assert.doesNotMatch(DIALOGS, /\{t\(message\)\}\s*<\/Notice>\s*<\/Dialog>/)
})

// --- The data side ---------------------------------------------------------------------------

test('the four writers and the log call 0246 with its argument names', () => {
  for (const [fn, rpc, args] of [
    ['setSupplierInvoicePaid', 'set_supplier_invoice_paid', ['p_invoice_id', 'p_paid_on']],
    ['undoSupplierInvoicePaid', 'undo_supplier_invoice_paid', ['p_invoice_id']],
    ['setSupplierInvoiceHold', 'set_supplier_invoice_hold', ['p_invoice_id', 'p_note']],
    ['releaseSupplierInvoiceHold', 'release_supplier_invoice_hold', ['p_invoice_id']],
  ]) {
    const body = between(DATA, `export async function ${fn}(`, '\n}\n')
    assert.match(body, new RegExp(`supabase\\.rpc\\('${rpc}'`), fn)
    const signature = between(MIGRATION, `CREATE FUNCTION public.${rpc}(`, ')')
    for (const arg of args) {
      assert.match(body, new RegExp(`${arg}:`), `${fn} ${arg}`)
      assert.match(signature, new RegExp(arg), `${rpc} ${arg}`)
    }
  }
  const log = between(DATA, 'export async function fetchSupplierInvoiceEvents(', '\n}\n')
  assert.match(log, /from\('supplier_invoice_events'\)/)
  assert.match(log, /\.order\('created_at', \{ ascending: false \}\)\s*\.order\('id', \{ ascending: false \}\)/)
  assert.match(log, /\.limit\(SUPPLIER_INVOICE_EVENTS_LIMIT\)/)
  for (const column of ['id', 'event_type', 'payload', 'actor_name', 'created_at'])
    assert.match(between(MIGRATION, 'CREATE TABLE public.supplier_invoice_events', ');'), new RegExp(`\\b${column}\\b`))
  // The invoice page reads the payment columns of supplier_invoice_list.
  const select = between(DATA, 'const INVOICE_SELECT = [', "].join(',')")
  const view = between(MIGRATION, 'CREATE OR REPLACE VIEW public.supplier_invoice_list', 'COMMENT ON VIEW public.supplier_invoice_list')
  for (const column of ['payment_status', 'paid_on', 'paid_at', 'paid_by_name', 'hold_note', 'held_at', 'held_by_name']) {
    assert.match(select, new RegExp(`'${column}'`), column)
    assert.match(view, new RegExp(`\\b${column}\\b`), column)
  }
})

// --- The invoice page ------------------------------------------------------------------------

test('the page: the badge beside «مسجلة», the card above the facts, the log under them', () => {
  // 0256: a «نقدي» entry shows its own badge in the place of «مسجلة».
  assert.match(DETAIL, /<SupplierPaymentBadge status=\{paymentStatus\} \/>\s*\{cash \? \(\s*<Badge tone="neutral" size="sm">\s*\{t\('supplierCashKindBadge'\)\}\s*<\/Badge>\s*\) : \(\s*<Badge tone="success" size="sm">\s*\{t\('supplierInvRecorded'\)\}/)
  const side = DETAIL.slice(DETAIL.indexOf('<SupplierInvoicePaymentCard'))
  assert.ok(side.indexOf('<SupplierInvoicePaymentCard') < side.indexOf("t('supplierInvFactsCard')"))
  assert.ok(side.indexOf("t('supplierInvFactsCard')") < side.indexOf('<SupplierInvoiceLogCard'))
  assert.match(DETAIL, /<SupplierInvoicePaymentCard\s+invoice=\{invoice\}\s+canManage=\{canManage\}\s+onChanged=\{\(\) => void reload\(\)\}/)
  // The log is read again with the invoice.
  assert.match(DETAIL, /const reload = useCallback\(async \(\) => \{\s+setLogKey\(\(key\) => key \+ 1\)/)
  assert.match(DETAIL, /<SupplierInvoiceLogCard invoiceId=\{invoice\.id\} reloadKey=\{logKey\} \/>/)
})

test('a paid invoice: add, remove and delete are off with the reason; the header and the file stay', () => {
  assert.match(DETAIL, /const frozen = !supplierPaymentActions\(paymentStatus\)\.changeUnits/)
  const menu = between(DETAIL, 'const optionsMenu = canManage ? (', ') : null')
  const item = (key) => between(menu, '<DropdownMenuItem', `{t('${key}')}`).split('<DropdownMenuItem').pop()
  assert.doesNotMatch(item('supplierInvEdit'), /disabled/)
  assert.match(item('supplierInvAddUnits'), /disabled=\{frozen\}/)
  assert.match(item('supplierInvRemoveUnits'), /disabled=\{frozen \|\| lines\.length < 2\}/)
  assert.match(item('supplierInvDelete'), /disabled=\{frozen\}/)
  assert.match(menu, /\{frozen && \(\s*<DropdownMenuLabel[^>]*>\s*\{t\('supplierPayFrozen'\)\}/)
  // The file button is not tied to the payment.
  assert.doesNotMatch(between(DETAIL, 'actions={', 'optionsMenu}'), /frozen|paymentStatus/)
})

test('the card: each state shows what the drawing shows, the actions only with purchasing.manage', () => {
  const card = between(PAYMENT, 'export function SupplierInvoicePaymentCard(', '\ntype Refused')
  // Waiting: the state and the amount due with VAT; «تسجيل السداد», «ايقاف السداد».
  assert.match(card, /label: t\('supplierPayState'\),\s+value: t\('supplierPayUnpaid'\)/)
  assert.match(card, /label: t\('supplierPayAmountDue'\)[\s\S]*?<Price value=\{invoice\.total\} \/>[\s\S]*?t\('supplierPayWithVat'\)/)
  // Paid: the date, the amount in full, who recorded it.
  assert.match(card, /label: t\('supplierPayDate'\)[\s\S]*?formatDate\(invoice\.paid_on\)/)
  assert.match(card, /t\('supplierPayFull'\)/)
  assert.match(card, /label: t\('supplierPayRecordedBy'\),\s+value: byLine\(invoice\.paid_by_name, invoice\.paid_at\)/)
  // Held: the note in an amber notice, who held it.
  assert.match(card, /status === 'held' && invoice\.hold_note && \(\s*<Notice\s+tone="warning"/)
  assert.match(card, /label: t\('supplierPayHeldBy'\),\s+value: byLine\(invoice\.held_by_name, invoice\.held_at\)/)
  // The buttons follow supplierPaymentActions, each behind canManage; the row
  // also shows for a reader when «مستخلص السداد» (0250) can be printed.
  const buttons = between(card, '{(canManage || voucherAction) && (\n        <div', '</div>\n      )}')
  assert.match(buttons, /^\s*\{status !== 'held' && voucherAction\}/m)
  for (const [flag, key] of [
    ['pay', 'supplierPayRegister'],
    ['hold', 'supplierPayHold'],
    ['undo', 'supplierPayUndo'],
    ['release', 'supplierPayRelease'],
    ['editNote', 'supplierPayEditNote'],
  ])
    assert.match(buttons, new RegExp(`\\{canManage && actions\\.${flag} && \\([\\s\\S]*?t\\('${key}'\\)`), flag)
  // The dialogs are the shared flow's (also the «خيارات» of «المفوتر»).
  assert.match(card, /const flow = useSupplierPaymentFlow\(\{ canManage, onChanged \}\)/)
  assert.match(card, /\{flow\.node\}/)
  const flow = between(PAYMENT, 'export function useSupplierPaymentFlow(', '\nexport function SupplierInvoicePaymentCard(')
  assert.match(flow, /\{canManage && invoice && \(\s*<>\s*<PayDialog/)
  // The undo and the release ask a confirmation.
  assert.match(flow, /<ConfirmDialog\s+open=\{dialog === 'undo'\}[\s\S]*?undoSupplierInvoicePaid\(invoice\.id\)/)
  assert.match(flow, /<ConfirmDialog\s+open=\{dialog === 'release'\}[\s\S]*?releaseSupplierInvoiceHold\(invoice\.id\)/)
})

test('the dialogs: a date not after today, a required note of 500 at most, no list of reasons', () => {
  const pay = between(PAYMENT, 'function PayDialog(', '\n/** «ايقاف السداد»')
  assert.match(pay, /if \(!paidOn \|\| paidOn > saudiDateKey\(\)\) \{\s+setFieldError\('supplierPayErrDate'\)/)
  assert.match(pay, /max=\{today\}/)
  assert.match(pay, /setSupplierInvoicePaid\(invoice\.id, paidOn\)/)
  assert.match(pay, /<Price value=\{invoice\.total\} \/>/)
  assert.match(pay, /t\('supplierPayWholeNotice'\)\.replace\('\{units\}', units\)/)
  const hold = between(PAYMENT, 'function HoldDialog(', '\n/**\n * «سجل الفاتورة»')
  assert.match(hold, /setFieldError\('supplierPayErrNoteRequired'\)/)
  assert.match(hold, /trimmed\.length > SUPPLIER_HOLD_NOTE_MAX/)
  assert.match(hold, /<Field\s+label=\{t\('supplierPayNote'\)\}\s+required/)
  assert.match(hold, /maxLength=\{SUPPLIER_HOLD_NOTE_MAX\}/)
  assert.match(hold, /setSupplierInvoiceHold\(invoice\.id, trimmed\)/)
  // «تعديل الملاحظة» opens the same dialog on the stored note.
  assert.match(hold, /setNote\(editing \? \(invoice\.hold_note \?\? ''\) : ''\)/)
  assert.doesNotMatch(PAYMENT, /<Select|RadioGroup|reason_code|holdReason/)
  // Both say they are for the whole invoice and how many units it has.
  assert.match(PAYMENT, /const units = invoice \? unitsWords\(invoice\.units, lang\) : ''/)
  assert.match(hold, /t\('supplierPayHoldNotice'\)\.replace\('\{units\}', units\)/)
})

test('a refusal: under its field, else a toast and a reload when the state moved', () => {
  const refused = between(PAYMENT, 'const refused = (', '\n  const done')
  assert.match(refused, /STALE_TOKENS\.includes\(token\)[\s\S]*?close\(\)[\s\S]*?tone: 'danger'[\s\S]*?onChanged\(\)/)
  assert.match(refused, /SUPPLIER_PAYMENT_FIELD_TOKENS\[token\]/)
  for (const token of ['supplier_invoice_not_found', 'supplier_invoice_already_paid', 'supplier_invoice_on_hold', 'supplier_invoice_not_paid', 'supplier_invoice_not_held'])
    assert.match(between(PAYMENT, 'const STALE_TOKENS = [', ']'), new RegExp(`'${token}'`))
  const confirm = between(PAYMENT, 'const confirm = async (', '\n  const units')
  assert.match(confirm, /if \(saving\) return/)
  assert.match(confirm, /toast\(\{\s+title: t\(supplierPaymentErrorMessage\(result\.error\)\),\s+tone: 'danger',\s+\}\)/)
})

test('the log card: newest first, an error state with a retry, empty said plainly', () => {
  const log = PAYMENT.slice(PAYMENT.indexOf('export function SupplierInvoiceLogCard('))
  assert.match(log, /fetchSupplierInvoiceEvents\(invoiceId, signal\)/)
  assert.match(log, /SUPPLIER_INVOICE_EVENT_LABEL_KEYS\[event\.event_type\]/)
  assert.match(log, /supplierInvoiceEventDetail\(event, formatDate\)/)
  assert.match(log, /t\('supplierPayLogError'\)/)
  assert.match(log, /t\('retry'\)/)
  assert.match(log, /emptyLabel=\{t\('supplierPayLogEmpty'\)\}/)
  assert.match(log, /\[load, reloadKey, retry\]/)
})

// --- The copy -------------------------------------------------------------------------------

function block(lang) {
  const start = TRANSLATIONS.indexOf(lang === 'ar' ? '  ar: {' : '  en: {')
  assert.ok(start >= 0, lang)
  return TRANSLATIONS.slice(start)
}

test('every key of the payment has Arabic and English, the Arabic without hamza on alif', () => {
  const keys = new Set()
  for (const source of [PAYMENT, DETAIL, read('src', 'lib', 'supplierInvoices.ts')])
    for (const [, key] of source.matchAll(/'(supplierPay\w+|supplierInvErrPaid)'/g)) keys.add(key)
  assert.ok(keys.size > 40, String(keys.size))
  const ar = block('ar')
  const en = block('en')
  const enStart = TRANSLATIONS.indexOf('  en: {')
  for (const key of keys) {
    const arMatch = TRANSLATIONS.slice(0, enStart).match(new RegExp(`\\n    ${key}: '([^']*)'`))
    const enMatch = en.match(new RegExp(`\\n    ${key}: '([^']*)'`))
    assert.ok(arMatch, `ar ${key}`)
    assert.ok(enMatch, `en ${key}`)
    assert.doesNotMatch(arMatch[1], /[أإآ]/, key)
  }
  assert.ok(ar)
  // His words and the drawn ones.
  const ar1 = (key) => TRANSLATIONS.slice(0, enStart).match(new RegExp(`\\n    ${key}: '([^']*)'`))[1]
  // Owner 2026-12-16: «كلمة المتبقي للسداد في تاب المفوتر خليها بانتظار
  // السداد» (it read «المتبقي للسداد» since 2026-12-15): the STATE's word,
  // so the chip, the row's badge, the invoice page and the export; the strip's
  // card, which names the money, keeps «المتبقي للسداد» through its own key.
  assert.equal(ar1('supplierPayUnpaid'), 'بانتظار السداد')
  assert.equal(ar1('supplierPayRemainingCard'), 'المتبقي للسداد')
  assert.match(SCREEN, /status === 'unpaid'\s+\? 'supplierPayRemainingCard'\s+: SUPPLIER_PAYMENT_LABEL_KEYS\[status\]/)
  assert.equal(ar1('supplierPayPaid'), 'مسدد')
  // «وموقوف عن السداد خليه معلّق عن السداد» (owner 2026-12-15).
  assert.equal(ar1('supplierPayHeld'), 'معلّق عن السداد')
  assert.equal(ar1('supplierPayRecord'), 'تسجيل السداد')
  assert.equal(ar1('supplierPayHold'), 'ايقاف السداد')
  assert.equal(ar1('supplierPayUndo'), 'التراجع عن السداد')
  assert.equal(ar1('supplierPayRelease'), 'الغاء الايقاف')
  assert.equal(ar1('supplierPayEditNote'), 'تعديل الملاحظة')
  assert.equal(ar1('supplierPayLog'), 'سجل الفاتورة')
  assert.equal(ar1('supplierPayReleaseDesc'), 'ترجع الفاتورة {number} الى بانتظار السداد، وتبقى ملاحظة الايقاف في سجلها.')
  assert.equal(ar1('supplierPayHoldNotice'), 'يوقف سداد الفاتورة كلها: {units}.')
  assert.equal(ar1('supplierPayNoteHint'), 'اكتب سبب الايقاف، حتى 500 حرف. تظهر الملاحظة في صفحة الفاتورة وفي المفوتر.')
  assert.equal(ar1('supplierInvErrPaid'), 'الفاتورة {number} مسددة، تراجع عن السداد اول.')
  assert.equal(ar1('supplierPayFrozen'), 'الفاتورة مسددة، تراجع عن السداد اول')
})

// --- «المفوتر», the strip and the export (`498:54956` / `498:53359` / `510:68433`) ------------

const dues = loadLib('supplierDues', { '@/lib/supplierInvoices': lib })
const SCREEN = read('src', 'screens', 'purchasing', 'SupplierInvoicesScreen.tsx')
const EXPORT = read('src', 'lib', 'supplierInvoicesExport.ts')

test('the chips of «المفوتر»: الكل، بانتظار السداد، مسدد، معلّق عن السداد with their counts', () => {
  assert.deepEqual(plain(dues.SUPPLIER_DUES_INVOICED_CHIPS), ['all', 'unpaid', 'paid', 'held'])
  assert.deepEqual(plain(dues.SUPPLIER_DUES_INVOICED_CHIP_LABEL_KEYS), {
    all: 'all',
    unpaid: 'supplierPayUnpaid',
    paid: 'supplierPayPaid',
    held: 'supplierPayHeld',
  })
  assert.deepEqual(plain(dues.SUPPLIER_DUES_INVOICED_CHIP_TONE), {
    all: 'neutral',
    unpaid: 'info',
    paid: 'success',
    held: 'warning',
  })
  const get = (value) => (name) => (name === 'state' ? value : null)
  assert.equal(dues.readSupplierDuesInvoicedChip(get('paid')), 'paid')
  assert.equal(dues.readSupplierDuesInvoicedChip(get('ready')), 'all')
  assert.equal(dues.readSupplierDuesInvoicedChip(get(null)), 'all')
  const counts = { invoiced: 7, invoiced_unpaid: 3, invoiced_paid: 3, invoiced_held: 1 }
  assert.equal(dues.invoicedChipCount(counts, 'all'), 7)
  assert.equal(dues.invoicedChipCount(counts, 'unpaid'), 3)
  assert.equal(dues.invoicedChipCount(counts, 'paid'), 3)
  assert.equal(dues.invoicedChipCount(counts, 'held'), 1)
  assert.equal(dues.invoicedChipCount(null, 'all'), null)
  // The counts are 0246's columns.
  const countsFn = between(MIGRATION, 'CREATE FUNCTION public.supplier_dues_counts(', 'LANGUAGE')
  for (const column of ['invoiced_unpaid', 'invoiced_paid', 'invoiced_held']) {
    assert.match(countsFn, new RegExp(`\\b${column} integer`))
    // Since 0249 the page reads them from supplier_dues_summary's one row.
    assert.match(DUES_LIB, new RegExp(`${column}: countOf\\(r\\.${column}\\)`))
  }
})

test('the chip filters on the server by the invoice payment state, on «المفوتر» only', () => {
  const query = between(DATA, 'function duesQuery(', '\n}\n')
  // 0256: «نقدي» has the same payment chips.
  assert.match(query, /request\.tab !== 'waiting' &&\s+request\.invoicedChip &&\s+request\.invoicedChip !== 'all'\s+\)\s+query = query\.eq\('supplier_invoice_payment_status', request\.invoicedChip\)/)
  const view = between(MIGRATION, 'CREATE OR REPLACE VIEW public.supplier_dues_unit_months', 'COMMENT ON VIEW public.supplier_dues_unit_months')
  for (const column of ['supplier_invoice_payment_status', 'supplier_invoice_paid_on', 'supplier_invoice_hold_note']) {
    assert.match(view, new RegExp(`\\b${column}\\b`), column)
    assert.match(between(DATA, 'const DUES_SELECT = [', "].join(',')"), new RegExp(`'${column}'`), column)
  }
  // The screen reads the chip from the URL on «المفوتر», sends it with the
  // rows and the export, and a change of tab clears it.
  assert.match(SCREEN, /const invoicedChip: SupplierDuesInvoicedChip = payTab\s+\? readSupplierDuesInvoicedChip\(\(name\) => params\.get\(name\)\)\s+: 'all'/)
  assert.match(SCREEN, /chip,\s+invoicedChip,\s+sort: list\.sort,\s+direction: list\.direction,\s+page: list\.page,/)
  assert.match(SCREEN, /invoicedChip: current \? invoicedChip : 'all'/)
  assert.match(SCREEN, /\(invoicedChip === 'all' \? 0 : 1\)/)
  assert.match(between(SCREEN, 'const changeTab', 'const changeChip'), /\[SUPPLIER_DUES_CHIP_KEY\]: null/)
  const chips = between(SCREEN, 'const chipSet = payTab', 'const chips =')
  assert.match(chips, /values: SUPPLIER_DUES_INVOICED_CHIPS/)
  assert.match(chips, /label: t\('supplierDuesPayChipsLabel'\)/)
  assert.match(chips, /invoicedChipCount\(\s+counts,\s+value as SupplierDuesInvoicedChip,\s+cashTab \? 'cash' : 'invoiced',\s+\)/)
})

test('«السداد» on each unit row: the badge, the date under «مسدد», the note under «موقوف»', () => {
  const cell = between(SCREEN, 'const paymentCell = (row: SupplierDuesRow) => {', '\n  }\n')
  assert.match(cell, /if \(!row\.supplier_invoice_payment_status\) return null/)
  assert.match(cell, /<Badge tone=\{SUPPLIER_PAYMENT_TONE\[status\]\} size="sm">\s+\{t\(SUPPLIER_PAYMENT_LABEL_KEYS\[status\]\)\}/)
  assert.match(cell, /status === 'paid' && row\.supplier_invoice_paid_on && \([\s\S]*?formatDate\(row\.supplier_invoice_paid_on\)/)
  // Two lines at most, the whole note on hover or focus.
  assert.match(cell, /status === 'held' && note && \(\s+<Tooltip[\s\S]*?className="line-clamp-2 break-words text-xs text-muted"/)
  assert.match(cell, /tabIndex=\{0\}/)
  // The badge cell acts on nothing: the actions are the invoice's «خيارات»
  // in «الاجراءات» (owner 2026-12-16).
  assert.doesNotMatch(cell, /onClick|setSupplierInvoice|Button/)
  const columns = between(SCREEN, 'const invoicedColumns: DataTableColumn', 'const banded')
  assert.match(columns, /key: 'payment',\s+header: t\('supplierDuesPayColumn'\),\s+sortLabel: t\('supplierExportPayStatus'\),\s+sortable: true,\s+width: `\$\{shares\.payment\}%`,\s+cell: paymentCell,\s+\},\s+\.\.\.\(canManage/)
})

test('the strip: the three payment cards from supplier_dues_stats, before VAT, in the drawn colours', () => {
  const strip = between(SCREEN, 'const strip = statsError', 'const chipSet')
  assert.match(strip, /\(\['unpaid', 'paid', 'held'\] as const\)\.map\(\(status\) => \(/)
  // 2026-12-16: the unpaid card is titled «المتبقي للسداد» by its own key.
  assert.match(strip, /title=\{t\(\s+status === 'unpaid'\s+\? 'supplierPayRemainingCard'\s+: SUPPLIER_PAYMENT_LABEL_KEYS\[status\],\s+\)\}/)
  assert.match(strip, /tone=\{SUPPLIER_PAYMENT_TONE\[status\]\}/)
  assert.match(strip, /<Price value=\{stripAmount\(stats\?\.\[`\$\{status\}_amount`\]\)\.total\} \/>/)
  assert.match(strip, /unitsInInvoicesWords\(\s+stats\[`\$\{status\}_units`\],\s+stats\[`\$\{status\}_invoices`\],\s+lang,\s+\)/)
  const statsFn = between(MIGRATION, 'CREATE FUNCTION public.supplier_dues_stats(', 'LANGUAGE')
  for (const status of ['unpaid', 'paid', 'held'])
    for (const [suffix, type] of [['units', 'integer'], ['amount', 'numeric'], ['invoices', 'integer']]) {
      assert.match(statsFn, new RegExp(`\\b${status}_${suffix} ${type}`))
      assert.match(DUES_LIB, new RegExp(`${status}_${suffix}: `))
    }
})

test('the export of «المفوتر»: the payment group last, its three columns', () => {
  const invoiced = EXPORT.slice(EXPORT.indexOf('export function supplierInvoicedExportColumns'))
  const group = invoiced.slice(invoiced.indexOf("key: 'payment_status'"))
  assert.deepEqual([...group.matchAll(/key: '(\w+)'/g)].map((m) => m[1]), ['payment_status', 'paid_on', 'hold_note'])
  assert.match(invoiced, /const payment = t\('supplierExportGroupPay'\)/)
  assert.equal((invoiced.match(/group: payment,/g) ?? []).length, 3)
  assert.match(invoiced, /header: t\('supplierExportPayStatus'\)[\s\S]*?SUPPLIER_PAYMENT_LABEL_KEYS\[\s+paymentStatusOf\(row\.supplier_invoice_payment_status\)\s+\]/)
  assert.match(invoiced, /header: t\('supplierExportPaidOn'\)[\s\S]*?formatDate\(row\.supplier_invoice_paid_on\)/)
  assert.match(invoiced, /header: t\('supplierExportHoldNote'\)[\s\S]*?row\.supplier_invoice_hold_note\?\.trim\(\) \?\? ''/)
  // The drawn titles (`510:68433`).
  const enStart = TRANSLATIONS.indexOf('  en: {')
  const ar1 = (key) => TRANSLATIONS.slice(0, enStart).match(new RegExp(`\\n    ${key}: '([^']*)'`))[1]
  assert.equal(ar1('supplierExportGroupPay'), 'السداد')
  assert.equal(ar1('supplierExportPayStatus'), 'حالة السداد')
  assert.equal(ar1('supplierExportPaidOn'), 'تاريخ السداد')
  assert.equal(ar1('supplierExportHoldNote'), 'ملاحظة الايقاف')
  assert.equal(ar1('supplierDuesPayColumn'), 'السداد')
})

// --- Three changes approved without a drawing («ابنيهم محليا», 2026-12-15) ---

test('the strip is the installments figure cards, shared from the ui, the installments look unchanged', () => {
  // Owner: «هل نقدر نسوي الكروت حق الموردين نفس تبع الاقساط؟ الوان هادية».
  const card = read('src', 'components', 'ui', 'FigureCard.tsx')
  const parts = read('src', 'components', 'installments', 'boardParts.tsx')
  assert.match(read('src', 'components', 'ui', 'index.ts'), /export \{ FigureCard, toneBox, toneInk \} from '\.\/FigureCard'/)
  // The installments screens import the same component through boardParts.
  assert.match(parts, /export \{\s+FigureCard,\s+toneBox,\s+toneInk,\s+type FigureTone as BoardTone,\s+\} from '@\/components\/ui'/)
  assert.doesNotMatch(parts, /function FigureCard\(|const TONE_CLASS/)
  // The look of 2026-11-21, class for class.
  for (const cls of [
    "'flex min-w-0 flex-col gap-1.5 rounded-xl p-3'",
    "'flex size-7 shrink-0 items-center justify-center rounded-md bg-bg [&>svg]:size-4'",
    "cn('text-xs font-semibold', toneInk(tone))",
    "cn('text-[11px]', toneInk(tone))",
    "'whitespace-nowrap text-base font-bold tabular-nums'",
    'className="text-[11px] text-muted"',
    "neutral: { box: 'border bg-surface', ink: 'text-fg' }",
    "info: { box: 'bg-info-soft', ink: 'text-info' }",
  ])
    assert.ok(card.includes(cls), cls)
  // The loading state is optional and off by default; it keeps the height
  // (a bar in the value's 24 px line and one in the foot's line).
  assert.match(card, /loading = false,/)
  assert.match(card, /<div className="flex h-6 items-center">/)
  assert.match(card, /footLines = 1,/)
  assert.match(card, /style=\{\{ height: `\$\{16\.5 \* footLines\}px` \}\}/)
  assert.doesNotMatch(card, /#[0-9a-f]{3,6}\b|gray-|slate-/)

  const strip = between(SCREEN, 'const strip = statsError', 'const chipSet')
  assert.match(strip, /tone="neutral"\s+icon=\{<Truck \/>\}\s+title=\{t\('supplierDuesStatUnits'\)\}/)
  assert.match(strip, /tone="neutral"\s+icon=\{<FileClock \/>\}\s+title=\{t\('supplierWaitTab'\)\}/)
  assert.match(strip, /value=\{stats\?\.units_total \?\? 0\}/)
  // Four in the code (the payment three are one map), the sixth «نقدي» (0256).
  assert.equal((strip.match(/loading=\{!stats\}/g) ?? []).length, 4)
  assert.match(strip, /<ErrorState description=\{t\('supplierDuesStatsLoadError'\)\} onRetry=\{reload\} \/>/)
  assert.match(strip, /className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"/)
  assert.match(SCREEN, /const STRIP_PAYMENT_ICON: Record<SupplierPaymentStatus, ReactNode> = \{\s+unpaid: <Hourglass \/>,\s+paid: <CircleCheck \/>,\s+held: <CirclePause \/>,\s+\}/)
  assert.deepEqual(plain(lib.SUPPLIER_PAYMENT_TONE), { unpaid: 'info', paid: 'success', held: 'warning' })
})

test('the column sorts: server-side orders over the view\'s real columns, each ending in row_id', () => {
  // Owner 2026-12-15: «نبغى نضيف فرز الاعمدة, مثل فرز فاتورة المبيعات,
  // الاجراءات حسب التسليم».
  const order = (sort, dir) =>
    plain(dues.supplierDuesOrder(sort, dir)).map(
      (o) => `${o.column} ${o.ascending ? 'asc' : 'desc'}${o.nullsFirst ? ' nullsfirst' : ''}`,
    )
  const tail = ['equipment_code asc', 'row_id asc']
  assert.deepEqual(order('equipment_code', 'desc'), ['equipment_code desc', 'row_id asc'])
  assert.deepEqual(order('nonsense', 'asc'), ['equipment_code asc', 'row_id asc'])
  assert.deepEqual(order('due_amount', 'desc'), ['due_amount desc', ...tail])
  assert.deepEqual(order('project', 'asc'), ['company_name_ar asc', 'project_name_ar asc', ...tail])
  assert.deepEqual(order('project', 'desc'), ['company_name_ar desc', 'project_name_ar desc', ...tail])
  // «PO المورد» has its own column and sort since 2026-12-22: by the number,
  // the units with no PO last in both directions.
  assert.deepEqual(order('supplier_po', 'asc'), ['supplier_po_number asc', ...tail])
  assert.deepEqual(order('supplier_po', 'desc'), ['supplier_po_number desc', ...tail])
  // Owner 2026-12-15 («اذا مافي رقم ليش مايعطيني اياه؟»): ascending, the units
  // without a sales invoice first; descending, they are last.
  assert.deepEqual(order('sales_invoice', 'asc'), ['sales_invoice_number asc nullsfirst', ...tail])
  assert.deepEqual(order('sales_invoice', 'desc'), ['sales_invoice_number desc', ...tail])
  // «الاجراءات حسب التسليم»: to deliver, delivered (oldest first), nothing to
  // do; the other way: the newest delivered first.
  assert.deepEqual(order('actions', 'asc'), ['not_delivered desc', 'delivered_at asc', ...tail])
  assert.deepEqual(order('actions', 'desc'), ['delivered_at desc', 'not_delivered desc', ...tail])
  // «السداد»: unpaid, held, paid (by the date), and back.
  assert.deepEqual(order('payment', 'asc'), [
    'supplier_invoice_paid_on asc nullsfirst',
    'supplier_invoice_payment_status desc',
    ...tail,
  ])
  assert.deepEqual(order('payment', 'desc'), [
    'supplier_invoice_paid_on desc',
    'supplier_invoice_payment_status asc',
    ...tail,
  ])
  // Empty values last everywhere but the payment's own step and the
  // ascending sales invoice (the units without one first, on his word).
  for (const sort of dues.SUPPLIER_DUES_SORTS)
    for (const dir of ['asc', 'desc'])
      for (const o of dues.supplierDuesOrder(sort, dir))
        if (
          o.column !== 'supplier_invoice_paid_on' &&
          !(o.column === 'sales_invoice_number' && dir === 'asc')
        )
          assert.equal(o.nullsFirst, false, `${sort} ${dir} ${o.column}`)
  // 'unpaid' > 'held' > … : «المتبقي للسداد» before «موقوف» when descending.
  assert.ok('unpaid' > 'held')
  // Every ordered column is a column of the view (a wrong name is a refusal
  // at run time, not a compile error).
  const view = between(MIGRATION, 'CREATE OR REPLACE VIEW public.supplier_dues_unit_months', 'COMMENT ON VIEW public.supplier_dues_unit_months')
  const select = view.slice(view.lastIndexOf('\nSELECT'))
  for (const sort of dues.SUPPLIER_DUES_SORTS)
    for (const dir of ['asc', 'desc'])
      for (const { column } of dues.supplierDuesOrder(sort, dir))
        assert.match(select, new RegExp(`(\\bb\\.${column},|AS ${column}\\b|\\bb\\.${column}\\n)`), column)

  // The headers and the menu: the same keys on each tab.
  const configs = read('src', 'lib', 'listConfigs.ts')
  const keysOf = (name) => {
    const block = between(configs, `export const ${name}: DataListConfig = {`, '\n}\n')
    return [...block.slice(block.indexOf('sortableFields')).matchAll(/key: '(\w+)'/g)].map((m) => m[1])
  }
  assert.deepEqual(keysOf('supplierDuesWaitingListConfig'), ['equipment_code', 'project', 'supplier_po', 'due_amount', 'sales_invoice', 'actions'])
  assert.deepEqual(keysOf('supplierDuesInvoicedListConfig'), ['supplier_invoice_number', 'equipment_code', 'project', 'supplier_po', 'due_amount', 'payment'])
  for (const key of [...keysOf('supplierDuesWaitingListConfig'), ...keysOf('supplierDuesInvoicedListConfig')])
    assert.ok(dues.SUPPLIER_DUES_SORTS.includes(key), key)
  const waiting = between(SCREEN, 'const waitingColumns: DataTableColumn', 'const invoicedColumns')
  const project = between(SCREEN, 'const projectColumn: DataTableColumn', 'cell:')
  assert.match(project, /sortLabel: t\('supplierDuesSortProject'\),\s+sortable: true,/)
  assert.match(waiting, /key: 'sales_invoice',\s+header: t\('supplierWaitSalesInvoice'\),\s+sortable: true,/)
  assert.match(waiting, /key: 'actions',\s+header: t\('supplierWaitActions'\),[\s\S]*?sortLabel: t\('supplierDuesSortDelivery'\),\s+sortable: true,/)
  // «الساعات» does not sort: the cell shows hours or days by the price unit,
  // and the view has no column of the figure shown (a migration).
  assert.doesNotMatch(between(SCREEN, 'const hoursColumn', 'const salesInvoiceOf'), /sortable/)
  const enStart = TRANSLATIONS.indexOf('  en: {')
  const ar1 = (key) => TRANSLATIONS.slice(0, enStart).match(new RegExp(`\\n    ${key}: '([^']*)'`))[1]
  assert.equal(ar1('supplierDuesSortProject'), 'الشركة والمشروع')
  assert.equal(ar1('supplierDuesSortDelivery'), 'حالة التسليم')
})

test('«جاهز للفوترة» is «بانتظار الفوترة» on the supplier page (the chip, the badge, the export)', () => {
  // Owner 2026-12-15: «وجاهز للفوترة خليه بانتظار الفوترة».
  const enStart = TRANSLATIONS.indexOf('  en: {')
  assert.ok(TRANSLATIONS.slice(0, enStart).includes("    supplierWaitStatusReady: 'بانتظار الفوترة',\n"))
  assert.ok(TRANSLATIONS.slice(enStart).includes("    supplierWaitStatusReady: 'Waiting for invoicing',\n"))
  // No supplier key keeps the old word.
  assert.doesNotMatch(TRANSLATIONS, /\n    supplier\w+: '[^'\n]*جاهز للفوترة/)
  assert.equal(dues.SUPPLIER_DUES_CHIP_LABEL_KEYS.ready, 'supplierWaitStatusReady')
  assert.equal(lib.SUPPLIER_STATUS_LABEL_KEYS.ready, 'supplierWaitStatusReady')
  assert.match(EXPORT, /value: \(row\) => t\(SUPPLIER_STATUS_LABEL_KEYS\[duesBadgeStatus\(row\)\]\)/)
  // The tab keeps its name.
  assert.ok(TRANSLATIONS.slice(0, enStart).includes("    supplierWaitTab: 'بانتظار الفوترة',\n"))
})

test('the chips of «بانتظار الفوترة» in his words: جاهز للتسليم، معلّقة، ساعاتها مقيّدة', () => {
  // Owner 2026-12-15: «لم يسلم الكرت خليه جاهز للتسليم», «موقوفة خليها
  // معلّقة», «انكتبت ساعاتها خليها ساعاتها مقيّدة» (the shadda kept).
  const enStart = TRANSLATIONS.indexOf('  en: {')
  const ar = TRANSLATIONS.slice(0, enStart)
  const en = TRANSLATIONS.slice(enStart)
  const value = (text, key) => text.match(new RegExp(`\\n    ${key}: '([^']*)'`))[1]
  assert.deepEqual(
    Array.from(dues.SUPPLIER_DUES_CHIPS, (chip) =>
      chip === 'all' ? 'الكل' : value(ar, dues.SUPPLIER_DUES_CHIP_LABEL_KEYS[chip]),
    ),
    ['الكل', 'بدون ساعات', 'الساعات تنتظر الاعتماد', 'بانتظار الفوترة', 'جاهز للتسليم', 'معلّقة'],
  )
  assert.equal(value(ar, 'supplierDuesStatUnitsHint'), 'ساعاتها مقيّدة {count} من {total}')
  assert.equal(value(en, 'supplierDuesNotDelivered'), 'Ready to deliver')
  assert.equal(value(en, 'supplierDuesHeldChip'), 'Suspended')
  assert.equal(value(en, 'supplierDuesStatUnitsHint'), 'Hours recorded for {count} of {total}')
  // The payment state's word: «وموقوف عن السداد خليه معلّق عن السداد»
  // (owner 2026-12-15); the action words stay for now.
  assert.equal(value(ar, 'supplierPayHeld'), 'معلّق عن السداد')
  assert.equal(value(ar, 'supplierPayDoneHeld'), 'الفاتورة معلّقة عن السداد')
  assert.equal(value(ar, 'supplierPayErrOnHold'), 'الفاتورة معلّقة عن السداد، الغ الايقاف اول.')
  assert.equal(value(ar, 'supplierPayErrNotHeld'), 'الفاتورة غير معلّقة الان.')
  assert.equal(value(en, 'supplierPayHeld'), 'Payment suspended')
  assert.equal(value(ar, 'supplierPayHold'), 'ايقاف السداد')
  assert.equal(value(ar, 'supplierPayRelease'), 'الغاء الايقاف')
  assert.doesNotMatch(TRANSLATIONS, /\n    supplier\w+: '[^'\n]*موقوف[^'\n]*عن السداد/)
})

test('the amount cards show the total with VAT and the VAT inside it; the units card does not', () => {
  // Owner 2026-12-15: «خليها كلها الاجمالي, ووضح في الكرت كم الضريبة».
  const at = (amount) => plain(dues.stripAmount(amount))
  assert.deepEqual(at(15050), { vat: 2257.5, total: 17307.5 })
  assert.deepEqual(at('15050.00'), { vat: 2257.5, total: 17307.5 })
  assert.deepEqual(at(0), { vat: 0, total: 0 })
  assert.deepEqual(at(null), { vat: 0, total: 0 })
  // 15% of 10.03 is 1.5045: the VAT rounds to the halala.
  assert.deepEqual(at(10.03), { vat: 1.5, total: 11.53 })
  assert.deepEqual(at(0.1), { vat: 0.02, total: 0.12 })
  assert.match(read('src', 'lib', 'supplierDues.ts'), /const \{ vat, total \} = invoiceTotals\(\[amount \?\? 0\]\)/)

  const strip = between(SCREEN, 'const strip = statsError', 'const chipSet')
  // The four amount cards: the total, two foot lines, the VAT then the units.
  assert.equal((strip.match(/<Price value=\{stripAmount\(/g) ?? []).length, 2)
  assert.equal((strip.match(/footLines=\{2\}/g) ?? []).length, 2)
  assert.equal((strip.match(/<AmountFoot/g) ?? []).length, 2)
  assert.match(strip, /<AmountFoot\s+amount=\{stats\.waiting_amount\}\s+units=\{unitsWords\(stats\.waiting_units, lang\)\}/)
  assert.match(strip, /<AmountFoot\s+amount=\{stats\[`\$\{status\}_amount`\]\}\s+units=\{unitsInInvoicesWords\(/)
  // The units card: no VAT line, one foot line.
  const units = strip.slice(0, strip.indexOf('icon={<FileClock />}'))
  assert.doesNotMatch(units, /AmountFoot|stripAmount|footLines/)
  const foot = between(SCREEN, 'function AmountFoot(', '\n}\n')
  assert.match(foot, /t\('supplierDuesStatVatPart'\)\.split\('\{vat\}'\)/)
  assert.match(foot, /<span className="block">\s+\{before\}\s+<Price value=\{stripAmount\(amount\)\.vat\} \/>\s+\{after\}\s+<\/span>\s+<span className="block">\{units\}<\/span>/)
  const enStart = TRANSLATIONS.indexOf('  en: {')
  assert.ok(TRANSLATIONS.slice(0, enStart).includes("    supplierDuesStatVatPart: 'الضريبة: {vat}',\n"))
  assert.ok(TRANSLATIONS.slice(enStart).includes("    supplierDuesStatVatPart: 'VAT: {vat}',\n"))
  // The installments' cards pass no footLines: one line, as before.
  for (const file of ['InstallmentsDashboardTab.tsx', 'InstallmentsContractsTab.tsx', 'InstallmentsFinanciersTab.tsx'])
    assert.doesNotMatch(read('src', 'components', 'installments', file), /footLines/, file)
})

// --- One read for the chips and the cards (0249, the lead's order of 2026-12-15 on the owner's «طبقه») ---

const M0249 = read('supabase', 'migrations', '20261215180000_0249_supplier_dues_summary.sql')

test('the summary: one read of supplier_dues_summary fills the counts and the figures', () => {
  const fn = between(DATA, 'export async function fetchSupplierDuesSummary(', '\n}\n')
  assert.match(fn, /supabase\.rpc\('supplier_dues_summary', \{\s+p_month: scope\.monthStart,\s+\.\.\.scope\.args,\s+p_search: scope\.search\.trim\(\) \|\| null,\s+\}\)/)
  assert.match(fn, /return splitSupplierDuesSummary\(rows\[0\]\)/)
  assert.doesNotMatch(DATA, /fetchSupplierDuesCounts|fetchSupplierDuesStats|'supplier_dues_counts'|'supplier_dues_stats'/)
  // The function's arguments are the ones sent.
  assert.match(M0249, /CREATE FUNCTION public\.supplier_dues_summary\(\s+p_month date,[\s\S]*?p_lessor_ids uuid\[\][\s\S]*?p_owner_classes text\[\][\s\S]*?p_company_ids uuid\[\][\s\S]*?p_project_ids uuid\[\][\s\S]*?p_search text/)
  // Every column of the row lands in one of the two shapes, and back.
  const columns = [...between(M0249, 'RETURNS TABLE (', '\n)\n').matchAll(/^\s+(\w+) (integer|numeric),?$/gm)].map((m) => m[1])
  assert.equal(columns.length, 26)
  const row = Object.fromEntries(columns.map((c, i) => [c, c.endsWith('_amount') ? `${i}.50` : i + 1]))
  const { counts, stats } = plain(dues.splitSupplierDuesSummary(row))
  // 0256 appends the «نقدي» counts and figures after these.
  assert.deepEqual(Object.keys(counts).slice(0, 10), columns.slice(0, 10))
  assert.deepEqual(Object.keys(stats).slice(0, 16), columns.slice(10))
  assert.equal(counts.all_count, 1)
  assert.equal(stats.waiting_amount, '13.50')
  assert.equal(stats.held_invoices, 26)
  // An empty answer is zeros, the shape the page knows.
  assert.equal(plain(dues.splitSupplierDuesSummary(null)).counts.invoiced, 0)

  // The screen: one effect, on the month, the filters, the search and a write.
  const effect = between(SCREEN, 'fetchSupplierDuesSummary(', 'const summaryError')
  assert.match(effect, /\}, \[monthStart, args, list\.search, reloadKey\]\)/)
  assert.doesNotMatch(SCREEN, /fetchSupplierDuesCounts|fetchSupplierDuesStats|setCounts|setStats/)
})

test('no flash: the previous row stays while the next loads; a failed read is an error, never zeros', () => {
  const block = between(SCREEN, "const summaryKey = [monthStart, filtersKey, list.search, reloadKey].join('|')", '// --- The rows:')
  // Nothing clears the row before a read: the cards keep their figures and
  // only the first load (no row yet) shows the skeletons.
  assert.doesNotMatch(block, /setDuesSummary\(null\)/)
  assert.match(block, /setDuesSummary\(\{ key, \.\.\.next \}\)\s+setSummaryFailed\(null\)/)
  assert.match(block, /if \(!controller\.signal\.aborted\) setSummaryFailed\(key\)/)
  assert.match(block, /const summaryError = summaryFailed === summaryKey/)
  assert.match(block, /const stats = summaryError \? null : \(duesSummary\?\.stats \?\? null\)/)
  assert.match(block, /const statsError = summaryError/)
  assert.match(block, /const counts = summaryError \? null : \(duesSummary\?\.counts \?\? null\)/)
  // The strip: skeletons only while there is no row, its error on a failure.
  assert.equal((between(SCREEN, 'const strip = statsError', 'const chipSet').match(/loading=\{!stats\}/g) ?? []).length, 4)
})

test('the rows ask no count: the pager\'s total is the summary\'s count of the open tab and chip', () => {
  const counts = {
    all_count: 40, no_hours: 10, awaiting_approval: 8, ready: 12, held: 5, not_delivered: 9,
    invoiced: 20, invoiced_unpaid: 11, invoiced_paid: 6, invoiced_held: 3,
  }
  const at = (tab, chip, invoicedChip) => dues.supplierDuesTotal(counts, tab, chip, invoicedChip)
  assert.equal(at('waiting', 'all', 'all'), 40)
  for (const chip of ['no_hours', 'awaiting_approval', 'ready', 'held', 'not_delivered'])
    assert.equal(at('waiting', chip, 'all'), counts[chip], chip)
  assert.equal(at('invoiced', 'all', 'all'), 20)
  assert.equal(at('invoiced', 'all', 'unpaid'), 11)
  assert.equal(at('invoiced', 'all', 'paid'), 6)
  assert.equal(at('invoiced', 'all', 'held'), 3)
  assert.equal(dues.supplierDuesTotal(null, 'waiting', 'all', 'all'), null)
  // The chips filter the rows as 0249 counts them: due_state, not_delivered,
  // the payment state.
  assert.match(M0249, /count\(\*\) FILTER \(WHERE b\.hit AND b\.not_delivered\)/)
  assert.match(M0249, /count\(\*\) FILTER \(WHERE b\.hit AND b\.supplier_invoiced AND b\.supplier_invoice_payment_status = 'held'\)/)

  // The page's own read: no count.
  const rowsRead = between(SCREEN, '// --- The rows: plus the tab', '// --- The pager')
  assert.match(rowsRead, /fetchSupplierDuesPage\(\s+\{[\s\S]*?pageSize: list\.pageSize,\s+\},\s+controller\.signal,\s+\)/)
  assert.doesNotMatch(rowsRead, /count: true|setTotal/)
  // The total: the FRESH summary's (this month, filters, search and write),
  // else the fallback count after a failure, else null (the pager waits).
  const pager = between(SCREEN, '// --- The pager', '\n\n  const changeTab')
  assert.match(SCREEN, /const freshCounts =\s+duesSummary\?\.key === summaryKey \? duesSummary\.counts : null/)
  assert.match(pager, /const total: number \| null = freshCounts\s+\? supplierDuesTotal\(freshCounts, tab, chip, invoicedChip\)\s+: summaryError && fallbackTotal\?\.key === totalKey\s+\? fallbackTotal\.total\s+: null/)
  // The fallback: the tab's exact head count, only after the summary failed.
  assert.match(pager, /if \(!summaryError\) return/)
  assert.match(pager, /countSupplierDues\(\s+\{\s+monthStart,\s+args,\s+search: list\.search,\s+tab,\s+chip,\s+invoicedChip,/)
  assert.match(pager, /setFallbackTotal\(\{ key: totalKey, total: count \}\)/)
  // The pager: shown with a known total; a bar of its height while waiting.
  assert.match(SCREEN, /\{!loadError && total !== null && total > 0 && \(\s+<DataListPagination/)
  assert.match(SCREEN, /\{!loadError && total === null && rows\.length > 0 && \(\s+<div\s+className="flex h-7 items-center"\s+role="status"\s+aria-busy="true"/)
  // The other readers keep their own count: «تحديد الكل», the export.
  assert.match(between(SCREEN, 'const selectAll = async', 'const tickableOnPage'), /\{ count: true \}/)
  assert.match(between(DATA, 'export async function fetchSupplierDuesExportPage(', '\n}\n'), /\{ count: true \}/)
  assert.match(between(SCREEN, 'const countExportRows', 'const collectExportRows'), /countSupplierDues\(exportRequest\(scope\), signal\)/)
  // «تحديد الكل»'s box never trusts an unknown total.
  assert.match(SCREEN, /: total !== null && total <= rows\.length/)
})
