# Customer receivables («مديونيات العملاء»)

Current state. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- What each client owes the company, per client and then per project: the program's own sales invoices («فواتير المبيعات») with their totals, invoices of the accounting program typed by hand («فاتورة سابقة»), and an opening balance («رصيد افتتاحي»); a payment («تسجيل سداد») is one received amount spread over several invoices.
- Drawn and approved in Figma (file `h8ZAUlsIzInbEiAURqdmcM`, page «مديونيات العملاء» `569:20328`, 2026-12-20 .. 22); the build began on 2026-12-22 on the owner's word «طيب خلي جلسة المديونيات ترفع شغل المديونيات على اللوكل», the drawing as it stands that day being the reference.
- Stage 1 (database) is written: migrations 0276 (tables, rules, writers, keys, role, bucket) and 0277 (readers). NOT applied yet: the lead rehearses them rolled back and applies them on the owner's word. No screen yet.
- Keys `receivables.view`, `receivables.payments`, `receivables.manage`; the new role «مسؤول التحصيل» (`collector`).

## Owner rules in force

### Sources and shape

- Customer receivables only (2026-12-20). Two sources: the program's sales invoices enter by themselves with their total; invoices of the accounting program are typed by hand: client, project, number, issue date, amount before VAT and the VAT, optional «شهر الاعمال» (2026-12-21, «الفاتورة ممكن تصدر في شهر 12 بس هي حق اعمال شهر 11» / «ايوه اضفها للرسم، وخلها اختياري»), a file and a note.
- Shown per client, then his projects. An invoice normally belongs to one project of one company; the rare sales invoice over several projects is split by its lines: one receivable item per project, the lines' amounts with their VAT at the invoice rate, the halalas of the rounding on the largest share so the items add up to the invoice total.
- No due-date field. The age counts from the issue date; past 30 days with something remaining = «متاخرة».
- No hint lines under the fields and no «اختياري»: a required field has its star (2026-12-21, «شيل الاوصاف اللي تحت الحقول» / «شيل كلمة اختياري من الحقول, الي لها * يعني الزامي»).

### Opening balance

- One per client + project, and one «بدون مشروع» per client: the project is optional (2026-12-22, «الخيار الثاني»). A second one is refused (`receivable_balance_exists`): the existing one is edited («واحد»).
- Invoices may be listed under it (number, optional date and month, amount); they add up to at most the balance (`breakdown_exceeds_balance`). The part with no invoice is its own item, paid through «من الرصيد» in the payment dialog (2026-12-22, «لما يرفع سداد يكون من ضمن الخيارات (من الرصيد)»). A listed invoice without a date takes the balance date.

### Payments

- One received amount over SEVERAL invoices (2026-12-21, «والسداد خليه اختيار من متعدد للفواتير»), spread oldest first in the dialog with each share editable, the shares equal to the amount exactly: no surplus is kept as a credit (2026-12-22, «يتوزع»).
- A payment belongs to one client + project (or the client's «بدون مشروع» line): its invoices are of that line only (`allocation_item_mismatch`).
- «مسؤول التحصيل» sees every client and records payments only (2026-12-22, «يسجل السداد»). Old invoices and opening balances: the admin and sales.

### Built as drawn, proposals the owner may change

The drawing carried these proposals; they are built as drawn and were listed to him as «مبني كما في الرسم، قل لي لو تبغى غيره»:

- the sidebar entry under «المالية» after «الاقساط»;
- 30 days as ONE setting for all (`receivable_late_days()`), not per client;
- «متاخرة» wins over «مسددة جزئيا»;
- payment methods تحويل / شيك / نقدي (`transfer` / `cheque` / `cash`);
- a payment is voided with a reason, never deleted;
- the invoice number unique per client (among his typed invoices and his sales invoices);
- «رصيد اول الفترة» on the statement;
- three permission keys (view / record a payment / add old invoices and opening balances).

### Statement

- A statement per client + project. For «بدون مشروع» the statement is the lead's reading (not the owner's word yet): the same statement over the client's «بدون مشروع» line.

## Database (0276, 0277)

### Keys and the role (0276)

| Key | Requires | Who |
| --- | --- | --- |
| `receivables.view` | — | admin, sales, collector |
| `receivables.payments` | view | admin, sales, collector |
| `receivables.manage` | view | admin, sales |

Group `receivables`. The role `collector` «مسؤول التحصيل» is a custom role (`is_system false`), editable on the roles page like any other.

### Tables (0276)

All read by `receivables.view` through RLS, never written by a client: only the functions below write them.

- `receivable_opening_balances`: client, project (NULL = «بدون مشروع»), date, amount > 0, note, file. Partial unique indexes: (client, project) where the project is set, (client) where it is not.
- `receivable_items`: what a client owes, kind `sales` (a project's share of a sales invoice, kept by the trigger), `old` (a typed invoice: standalone with a project, or listed under a balance) or `balance` (the part of a balance with no invoice). `issue_date` is the day the age counts from. The paid and remaining amounts are derived from the posted shares.
- `receivable_payments`: client, project or NULL, amount, day (never after the Saudi today), method, reference, note, file, status `posted` / `voided` with the reason.
- `receivable_payment_allocations`: the shares (> 0, unique per payment and item); a link table with `created_at` only.
- `receivable_events`: «سجل الحساب», append-only (invoices added / updated / deleted, balances added / updated / deleted, payments recorded / voided, with the actor).

### Rules held in the database (0276)

- `receivable_items_guard` (BEFORE UPDATE OF total / client / project OR DELETE): a total never below the posted shares (`receivable_below_paid`); a paid item never deleted nor moved (`receivable_item_has_payments`). It fires on cascades too, so **a sales invoice, or a month of it, with a posted payment can no longer be deleted or taken off**: the sales invoice screens must map those two tokens (stage 3).
- `sales_invoices_receivables` (AFTER INSERT OR UPDATE on `sales_invoices`) calls `receivable_sync_sales_invoice`: every line change of a sales invoice ends in `sales_invoice_refresh_totals`, an UPDATE of the header, so one trigger follows them all; a deleted invoice takes its items (CASCADE, under the guard). The migration backfills the existing sales invoices (new rows only; no existing row changes).
- `record_receivable_payment` locks the items in id order, checks each share against the remaining (`allocation_exceeds_remaining`) and the sum against the amount (`allocations_not_equal`).

### Writers (0276)

| Function | Key | Notes |
| --- | --- | --- |
| `save_receivable_invoice(id, company, project, number, issue_date, work_month, before_vat, vat, note)` | manage | create (id NULL) or edit a standalone typed invoice |
| `delete_receivable_invoice(id)` | manage | returns the file path to remove |
| `save_receivable_opening_balance(id, company, project, date, amount, note, lines jsonb)` | manage | the balance with its listed invoices, replaced as a whole; `lines` = `[{id?, invoice_number, issue_date?, work_month?, total}]` |
| `delete_receivable_opening_balance(id)` | manage | with its listed invoices; returns the file path |
| `record_receivable_payment(company, project, amount, paid_on, method, reference, note, allocations jsonb)` | payments | `allocations` = `[{item_id, amount}]`; returns the id |
| `void_receivable_payment(id, reason)` | payments | |
| `set_receivable_invoice_file` / `set_receivable_balance_file` / `set_receivable_payment_file(id, path, name, size, type)` | manage / manage / payments | after the upload; NULL clears; returns the replaced path |

Tokens (stable, for the screen's error map): `receivables_payments_required`, `receivables_manage_required` (42501); `invalid_company`, `invalid_project`, `invalid_invoice_number`, `invalid_issue_date`, `invalid_work_month`, `invalid_amount`, `invalid_vat`, `invalid_note`, `invalid_balance_date`, `invalid_items`, `invalid_payment_date`, `invalid_method`, `invalid_reference`, `invalid_allocations`, `invalid_file`, `reason_required`, `duplicate_invoice_number`, `breakdown_exceeds_balance`, `allocation_exceeds_remaining`, `allocations_not_equal` (22023); `receivable_invoice_number_taken`, `receivable_balance_exists` (23505); `receivable_invoice_not_found`, `receivable_balance_not_found`, `receivable_payment_not_found` (P0002); `receivable_item_has_payments`, `receivable_below_paid`, `payment_already_voided`, `allocation_item_mismatch` (55000).

### Files (0276)

Private bucket `receivables`, 20 MB, PDF / JPEG / PNG / WEBP; paths `invoice/<item>/<file>`, `balance/<balance>/<file>`, `payment/<payment>/<file>`. Upload and delete follow the key that writes the kind (manage for invoice and balance, payments for payment); a read needs `receivables.view` and a row storing the path.

### Readers (0277)

All security_invoker / SECURITY INVOKER: the 0276 RLS decides the rows.

- `receivable_late_days()` = 30.
- `receivable_item_list`: one row per item with paid, remaining, `age_days`, `status` (`paid` / `late` / `partial` / `unpaid`, late before partial), `is_open`, names, creator, `search_text`; a balance listed in full is left out.
- `receivable_project_list` (client + project, NULL = «بدون مشروع») and `receivable_client_list`: the «العملاء» tab.
- `receivable_allocation_list`, `receivable_payment_list` (with its shares), `receivable_event_list` (with the actor's name).
- `receivables_board()` jsonb: totals, overdue, counts, the four age bands, the top five clients.
- `receivable_statement(company, project, from, to)`: the opening line, then the items (debit) and the posted shares (credit) by date with the running balance, ordered by `seq`.

## Screens (not built)

Stages 2–4 follow once 0276 / 0277 are applied: the page with its three tabs (لوحة / الفواتير / العملاء) and the client + project page; the dialogs (old invoice, opening balance, payment over several invoices, void) and files; the statement sheet. The roles page needs the group label `receivables` in `PERMISSION_GROUP_LABEL_KEYS` (stage 2). Excel import of old invoices only if the owner asks.

## Tests

- `tests/receivables0276.test.cjs`, `tests/receivables0277.test.cjs` (source checks).
- 0276 and 0277 are in `KNOWN_LATER` of `tests/movementEditMovesPo0238.test.cjs`.

## Rollout order

1. Apply 0276, then 0277 (rehearsal checks in each header).
2. Then the screens of stage 2 and later; the sales invoice screens map `receivable_item_has_payments` / `receivable_below_paid` in stage 3.

## Not built, deferred

- The credit note («الغ اشعار دائن مبدئيا», 2026-12-22): its drawing sits aside under «مؤجل: اشعار دائن»; nothing of it in the database.
- The collector's daily follow-up.
- Excel import of old invoices (only if the owner asks).
