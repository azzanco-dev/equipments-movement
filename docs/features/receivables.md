# Customer receivables («مديونيات العملاء»)

Current state. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- What each client owes the company, per client and then per project: the program's own sales invoices («فواتير المبيعات») with their totals, invoices of the accounting program typed by hand («فاتورة سابقة»), and an opening balance («رصيد افتتاحي»); a payment («تسجيل سداد») is one received amount spread over several invoices.
- Drawn and approved in Figma (file `h8ZAUlsIzInbEiAURqdmcM`, page «مديونيات العملاء» `569:20328`, 2026-12-20 .. 22); the build began on 2026-12-22 on the owner's word «طيب خلي جلسة المديونيات ترفع شغل المديونيات على اللوكل», the drawing as it stands that day being the reference.
- Stage 1 (database): migrations 0276 (tables, rules, writers, keys, role, bucket) and 0277 (readers), APPLIED on production on 2026-12-22 (owner «جرب وطبق على اللوكل», then «حلو طبق وخلي الشاشات لوكل»).
- Stages 2 (the screens that read), 3 (the dialogs that write and the files) and 4 (the statement sheet) are LIVE since 2026-12-23 (pushed with `93823a7a` on his «طيب ارفع المديونيات لين نطور ونحسن»): the page with its three tabs, the client + project page, «اضافة فاتورة سابقة», «رصيد افتتاحي», «تسجيل سداد» over several invoices, «الغاء السداد» and «كشف حساب».
- «نظرة عامة» (2026-12-23, «نظرة عامة بدال لوحة», built on the local site without a Figma step on his «ابنها على اللوكل»): the first tab reworked, the receivables pages on the white page; committed locally, then pushed by the lead with the opening-balance dialog on the owner's «طبق وارفع» (2026-12-23); its migration 0279 is APPLIED on production (2026-12-23, owner «جرب وطبق»), so the local site's chart reads real data.
- «رصيد افتتاحي» as ONE dialog per company (2026-12-23, «الحين مع الرصيد الافتتاحي ممكن اضيف 1200000 لشركة بس تكون مقسمة حسب المشاريع», «سوي النافذة اللي فيها الشركة وتحتها اسطر المشاريع», then, against a second dialog beside the first, «لا خليه واحد ليش نموذجين»): the client once and a line per project, each a whole balance; built on the local site; migration 0282 APPLIED on production (2026-12-23, owner «جرب 0282» then «طبق وارفع»), and the screens pushed by the lead on the same word.
- «السدادات» and the project search (2026-12-23, «ابغى استعرض السدادات, واذا بحثت عن المشروع في الرصيد الافتتاحي مايظهر المشروع»): a fourth tab listing every recorded payment, and the project selector of the dialogs finding any project; built and committed on the local site (no migration: the tab reads 0277's `receivable_payment_list`), not pushed.
- «تعديل السداد» (2026-12-23, «حذف سداد وتعديل سداد», then «لا صح ينلغي قصدي»: he meant the void, so a payment is still never deleted): migration 0284 WRITTEN, NOT APPLIED (the lead rehearses and applies on his word); the screens committed LOCALLY. Until 0284 is applied «تعديل السداد» fails with the general save message and changes nothing.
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
- ONE dialog for a client's opening balances (2026-12-23, «سوي النافذة اللي فيها الشركة وتحتها اسطر المشاريع», then «لا خليه واحد ليش نموذجين»): the client once, then one line per project («بدون مشروع» a line too), each line a whole balance (date, amount, and under «التفاصيل» its listed invoices, file and note); lines added, changed or removed, the whole saved all or nothing. With two lines or more the company total is typed and the lines must add up to it; a single line needs no total. Still one balance per project (the rule above holds).

### Payments

- One received amount over SEVERAL invoices (2026-12-21, «والسداد خليه اختيار من متعدد للفواتير»), spread oldest first in the dialog with each share editable, the shares equal to the amount exactly: no surplus is kept as a credit (2026-12-22, «يتوزع»).
- A payment belongs to one client + project (or the client's «بدون مشروع» line): its invoices are of that line only (`allocation_item_mismatch`).
- «مسؤول التحصيل» sees every client and records payments only (2026-12-22, «يسجل السداد»). Old invoices and opening balances: the admin and sales.
- A posted payment may be changed (2026-12-23, «حذف سداد وتعديل سداد»), by the same key that records and voids it (`receivables.payments`: who records fixes his own mistake; no new key); it keeps its client + project. It is never deleted («لا صح ينلغي قصدي»): «الغاء السداد» (void with a reason, the row kept) stays the way out, now also on the rows of «السدادات».

### Built as drawn, proposals the owner may change

The drawing carried these proposals; they are built as drawn and were listed to him as «مبني كما في الرسم، قل لي لو تبغى غيره»:

- the sidebar entry under «المالية» after «الاقساط»;
- 30 days as ONE setting for all (`receivable_late_days()`), not per client;
- «متاخرة» wins over «مسددة جزئيا»;
- payment methods تحويل / شيك / نقدي (`transfer` / `cheque` / `cash`);
- a payment is voided with a reason, never deleted (confirmed 2026-12-23, «لا صح ينلغي قصدي»);
- the invoice number unique per client (among his typed invoices and his sales invoices);
- «رصيد اول الفترة» on the statement;
- three permission keys (view / record a payment / add old invoices and opening balances).

### Statement

- A statement per client + project. For «بدون مشروع» the statement is the lead's reading (not the owner's word yet): the same statement over the client's «بدون مشروع» line.

## Database (0276, 0277, 0279, 0282)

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
- `receivable_events`: «سجل الحساب», append-only (invoices added / updated / deleted, balances added / updated / deleted, payments recorded / voided and, since 0284, updated, with the actor).

### Rules held in the database (0276)

- `receivable_items_guard` (BEFORE UPDATE OF total / client / project OR DELETE): a total never below the posted shares (`receivable_below_paid`); a paid item never deleted nor moved (`receivable_item_has_payments`). It fires on cascades too, so **a sales invoice, or a month of it, with a posted payment can no longer be deleted or taken off**: the sales invoice screens must map those two tokens (stage 3).
- `sales_invoices_receivables` (AFTER INSERT OR UPDATE on `sales_invoices`) calls `receivable_sync_sales_invoice`: every line change of a sales invoice ends in `sales_invoice_refresh_totals`, an UPDATE of the header, so one trigger follows them all; a deleted invoice takes its items (CASCADE, under the guard). The migration backfills the existing sales invoices (new rows only; no existing row changes).
- A sales invoice's client cannot change after it is saved (checked 2026-12-22): `update_sales_invoice` takes only its id, number and date, and every other UPDATE of `sales_invoices` (0236, 0241) touches the totals or the file. So the sync, which does not move `company_id`, needs no change.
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
- `receivable_allocation_list`, `receivable_payment_list` (with its shares; the «السدادات» tab), `receivable_event_list` (with the actor's name).
- `receivables_board()` jsonb: totals, overdue, counts, the four age bands, the top five clients (the five are no longer shown: «نظرة عامة» lists every client).
- `receivable_statement(company, project, from, to)`: the opening line, then the items (debit) and the posted shares (credit) by date with the running balance, ordered by `seq`.

### Readers (0279, «نظرة عامة»)

- `receivable_month_columns()` (SECURITY INVOKER, over `receivable_item_list`): 13 rows by `seq` — 0 = «اقدم» (`month` NULL: the items issued before the twelve months AND every opening balance's unlisted part, kind `balance`; the invoices listed under a balance keep their own dates), 1..12 = the twelve months up to the Saudi current month (a later-dated item counts in the current month, an empty month at zero), each with total, paid, remaining, overdue (the remaining of `late` items) and the item count.
- Rehearsal (2026-12-23, by the lead, rolled back, then applied with the committed file): 13 rows in 11 ms; the columns add up exactly to the items view and to `receivables_board()` (total 4,972,167.98, paid 0.00, remaining 4,972,167.98, overdue 17,250.00, 56 items); that day «اقدم» 0, 2026-11 = 17,250.00 all late (1 item), 2026-12 = 4,954,917.98 (55 items), the other months 0; no bad row (seq 0 alone with a NULL month, remaining = total - paid, overdue <= remaining); `authenticated` may execute, `anon` may not, a user without `receivables.view` gets the 13 columns at zero; history local = remote (282), db lint clean.
- Nothing else was needed: the cards read `receivable_project_list` (`open_items > 0`, `oldest_open_age` desc, then the remaining, six), the clients breakdown `receivable_client_list` (`remaining > 0`, the largest first, at most 500) and a client's projects `receivable_project_list` when his row opens.

### One dialog per company (0282, applied 2026-12-23)

- `receivable_company_balances(company)` (SECURITY INVOKER: the 0276 RLS of `receivables.view`): the company's balances, «بدون مشروع» last, each with its date, amount, note, file (path, name, size), `listed` (its typed invoices), `paid` (posted shares on all its items), `balance_paid` (posted shares on its unlisted part) and the count of invoices. The screen reads the listed invoices themselves from `receivable_item_list` (0277).
- `save_receivable_company_balances(company, total, lines, remove)` (SECURITY DEFINER, `receivables.manage`) saves the whole dialog in ONE call, all or nothing. `lines = [{id?, project_id?, balance_date?, amount, note?, invoices?}]`: an `id` is an existing balance of the company (its project stays its own; a left-out date, note or invoices keep theirs); no `id` is a new balance of `project_id` (null = «بدون مشروع»); `invoices` is 0276's shape `[{id?, invoice_number, issue_date?, work_month?, total}]`, so a balance's amount and its breakdown travel together. `remove` = balances of the company to delete. `total` = NULL (a single line) or what the lines must add up to. Checked first — `invalid_company`, `invalid_amount` (the total or a line, a number past the column included), `invalid_balance_date` (a malformed date), `invalid_lines` (not an array, over 200 lines, no line and nothing removed, a malformed line, a line id or removal that is not the company's, an id twice or both kept and removed), `duplicate_project` (two lines of a project or two «بدون مشروع»), `split_total_mismatch` — then the company's balances are locked in id order, the removals go through 0276's `delete_receivable_opening_balance` (refused with a payment: `receivable_item_has_payments`) and every line through 0276's `save_receivable_opening_balance`, so every rule, token and event of those writers holds (`receivable_balance_exists`, `breakdown_exceeds_balance`, `receivable_below_paid`, `duplicate_invoice_number`, `receivable_invoice_number_taken`, `balance_added` / `balance_updated` / `balance_deleted`). A refusal keeps its token and gets `DETAIL line=<n>` or `remove=<n>` (from 0). A balance in neither list stays as it is. Returns `{ids: the balance of each line in line order, removed_files}`: the screen attaches each line's picked file after the save and removes the deleted balances' objects. 0276's functions are unchanged; no screen calls 0276's balance writers directly any more.

- Rehearsal (2026-12-23, by the lead as the admin, rolled back and checked that nothing stayed, on a real client with two projects and no balance), then applied with the file identical to the committed one: 1,200,000 over two projects + «بدون مشروع» with one listed invoice → 3 ids, 3 rows, 3 events, the board up by exactly 1,200,000.00; the same three lines again by id → 0 events; one balance's amount and invoices changed in one save (600,000, its listed invoice changed and a second added) → exactly 1 event, listed 350,000.00 over 2 invoices, its date and note kept, the others untouched; a removal plus a new «بدون مشروع» line in one call → the old balance gone, a new id. Refusals, each with nothing left behind: after a 1,000 payment on a balance's unlisted part, removing it → `receivable_item_has_payments` / `remove=0` and lowering it to 500 → `receivable_below_paid` / `line=0`; a line under its listed invoices beside a good line → `breakdown_exceeds_balance` / `line=1` and the good line not saved; `split_total_mismatch`; `duplicate_project` / `line=1`; a new line for a project that has a balance → `receivable_balance_exists` / `line=0`; a repeated invoice number → `receivable_invoice_number_taken` / `line=0`; 1e30 → `invalid_amount` / `line=0`; a malformed and a future date → `invalid_balance_date` / `line=0`; another company's balance id → `invalid_lines` / `line=0`, its removal → `invalid_lines` / `remove=0`; nothing at all → `invalid_lines`; an unknown project → `invalid_project` / `line=0`; a user without a role reads 0 rows and gets `receivables_manage_required`. `authenticated` may execute both functions, `anon` neither; history local = remote (285); db lint clean.

### Payment edit (0284, written, not applied)

- `update_receivable_payment(id, amount, paid_on, method, reference, note, allocations jsonb) RETURNS boolean` (`receivables.payments`): a POSTED payment only (`receivable_payment_not_found`, `payment_already_voided`); the day, amount, method, reference, note and the spread `[{item_id, amount}]` may change, the unlisted-balance item included; the client + project stay its own (`allocation_item_mismatch`). The tokens of `record_receivable_payment` (`invalid_amount`, `invalid_payment_date`, `invalid_method`, `invalid_reference`, `invalid_note`, `invalid_allocations`, `allocation_exceeds_remaining`, `allocations_not_equal`); the payment's own shares count back while a share is checked against its item, and `allocation_exceeds_remaining` / `allocation_item_mismatch` carry `DETAIL 'item=<id>'` (the screen puts the message under that item's share). All or nothing. A save that changes nothing (the same fields and the same shares item by item) writes nothing and returns false; otherwise the row is updated, its shares replaced and ONE event `payment_updated` {amount, old_amount, paid_on, old_paid_on, method, old_method, reference, old_reference, items, old_items} is logged, and it returns true. The transfer file is not touched: the screen replaces or clears it after through 0276's `set_receivable_payment_file`.
- `receivable_events_type_check` gains `payment_updated`; nothing else of 0276 changes. No deletion of a payment («لا صح ينلغي قصدي»).
- Locks: the payment row first (as the void and the file writer), then its old and new items in id order (as the recorder).
- The readers need no change: they read a payment through its row and shares, which an edit changes in place.

### Rehearsal results (2026-12-22, by the lead, before applying)

- Before: 49 sales invoices, 4,629,016.83 in all. After 0276: 49 sales items summing to 4,629,016.83; `sales_invoices` unchanged.
- Grants: the admin 3 keys, `sales` 3, `collector` view + payments (8 grants). The trigger on `sales_invoices` is in place; no payment yet.
- `receivables_board()` in 3 ms: 48 items in 0–30 days, 1 in 31–60 (17,250.00); 17 clients, 24 projects.
- Every refusal token exercised and correct; migration history local = remote (280); db lint clean.

## Screens

### Built (stage 2, the reads)

- **«مديونيات العملاء»** `/receivables` (`src/screens/receivables/ReceivablesScreen.tsx`): page header, then four page tabs (`TabsList variant="buttons"`): «نظرة عامة» (default; the URL value stays `board`), «الفواتير», «العملاء», «السدادات». The tab is `?tab=`; only the open tab is mounted. The receivables pages (`receivables`, `receivables/:id`) sit on the white page like the installments («وخلي الخلفية بيضاء», `Layout.tsx`).
  - «نظرة عامة» (`ReceivablesOverviewTab` + `overviewParts.tsx`; it replaced «لوحة», Figma `570:22917`, on 2026-12-23), top to bottom — each part reads on its own and shows its own error state:
    - the three `FigureCard`s of `receivables_board()` (الباقي with the open invoices and the part under 30 days; المسدد with its share of the total and the last payment; المتاخر with the late invoices and the oldest age);
    - «اقدم المديونيات»: six cards, one per client + project account («بدون مشروع» its own), the oldest open invoice first, built as the installments' contract card and sharing its `ProgressRing` and `FinancierTile` (`src/components/installments/boardParts.tsx`, unchanged; the tile's colour from the client id): the client and a badge «عليه متاخر» / «ضمن المهلة», the project with its open invoices beside the ring of «مسدد» (paid of total), the box of the oldest open invoice (its number, or «رصيد افتتاحي» for a balance part, and its age; red with the late part when something is late), «فتح الحساب» and «تسديد» (`receivables.payments`: the page's payment dialog fixed on that account), «الباقي» at the foot. «عرض الكل» opens «العملاء» sorted by the oldest open invoice (`csort=oldest_open_age`, a client with nothing open last);
    - «الفواتير حسب الشهر» (0279) beside «اعمار الديون»: CSS columns (no Recharts), «اقدم» first then the twelve months in short English names (the year under the first month and every January), each column as tall as its invoices' total, split paid (`--chart-1`), within the limit (`--chart-3`) and late (a light red mixed from `--danger`), its total in compact figures over it (a column holding anything is at least 3 px high, so a month 287 times smaller than the largest still shows; an empty month has no bar and no figure, and a failed read shows the card's error state instead); a month's column opens «الفواتير» on that month through the list's new issue-date filter (`ifilters`, `between` the month's first and last day); «اقدم» mixes ages and balances and opens nothing. The ages card lists the four bands one under the other with the 30-day limit;
    - «حسب العميل» (as «حسب الجهة التمويلية» of the installments): every client with a remaining, the largest first, name, projects and invoices, the late part in red and the remaining, over a thin bar scaled to the largest (late red, the rest blue); the plus opens his projects (read then; its own error with a retry), each with its open invoices, late part and remaining, opening its account page.
  - «الفواتير» (`ReceivablesInvoicesTab`, Figma `570:25189`, over `receivable_item_list`): the chips الكل / غير مسددة / مسددة جزئيا / متاخرة / مسددة with their counts (`?ichip=`), then the unified list (prefix `i`: search by number, client, project; filters client, project and issue date (the date added for the chart's columns); sorts issue date (default, newest first), number, age, total, remaining). Columns: number (with «سابقة»; a balance row reads «رصيد افتتاحي / غير مفصل»), client, project, issue date, «شهر الاعمال», age (red when late), total, paid, remaining, status. Cards on a phone. A row opens its client + project page.
  - «العملاء» (`ReceivablesClientsTab`, Figma `570:27372`, over `receivable_client_list` and `receivable_project_list`): one row per client (prefix `c`: search by client or project; filter client; sorts remaining (default), overdue, total, paid, name, and the oldest open invoice for «عرض الكل»), the plus opening his project rows (and his «بدون مشروع» row) in the same columns, several open at once; a totals row from the board with the counts of clients, projects and invoices.
  - «السدادات» (`ReceivablesPaymentsTab`, 2026-12-23, no Figma step, over 0277's `receivable_payment_list`): every recorded payment of every client, a voided one KEPT and marked (its amount struck through and a badge «ملغى» whose tooltip is the reason). List prefix `p`: search by client, project or reference (plain match, not the normalised `*_search`: the view has none); filters client, project, «تاريخ السداد» (periods), method and status (قائم / ملغى); sorts «تاريخ السداد» (default, newest first), amount, client, «تاريخ التسجيل». Columns: «تاريخ السداد», the client (bold) with the project under it, the amount, the method with the reference under it and «من الرصيد» when part of it went to the unlisted balance, «الفواتير» (the count, and the numbers when three or fewer), «ملف الحوالة» (opens the file), «سجله» with the day it was recorded, the status. Cards on a phone. A row opens the client + project page, where the payment sits under the invoices it covered (there is no page of a payment). No Excel export (the receivables lists have none). Checked on a temporary page with sample rows; not with a signed-in account.
- **The client + project page** `/receivables/<company>/<project | none>` (`ReceivableAccountScreen.tsx`, Figma `570:29642`; `/receivables/<company>` opens the client's line with the largest remaining): the header card (client, «عليه متاخر», the project, four figures), «بيانات الحساب», «اعمار الباقي», «سجل الحساب» (the 0276 log plus the line's sales invoices), and the invoices as wide cards (number with «سابقة» / «من فواتير المبيعات», which opens the sales invoice for a `sales.view` reader; issue date, work month and age; before VAT and VAT for a sales invoice; the remaining in the end block; its payment lines), sorted «الاقدم اولا» / «الاحدث اولا» / «الباقي الاكبر», chips المفتوحة / متاخرة / مسددة / الكل, the paid ones folded under «المفتوحة». At most 500 items and 15 log lines per line.
- Wiring: the sidebar item under «المالية» after «الاقساط» (icon wallet) on `receivables.view`; the page gate `receivables/:id` on `receivables.view`; tab titles «مديونيات العملاء» and «client · project · مديونيات العملاء»; the trail «مديونيات العملاء › …». The roles page labels the group `receivables` «مديونيات العملاء» (commit `9476f3b5`).
- Code: `src/lib/receivables.ts` (pure rules: routes, status, bands, chips, Arabic counts), `src/lib/receivablesData.ts` (reads, all throwing), `src/components/receivables/`, the three list configs in `src/lib/listConfigs.ts`, keys `receivables`, `receivablesDesc` and `rcv*`.
- The project selector of every receivables dialog (`ReceivableProjectSelect`, `searchReceivableProjects`) finds ANY project by its name (2026-12-23, «اذا بحثت عن المشروع في الرصيد الافتتاحي مايظهر المشروع»): the client's own projects (`company_projects`) first, then the others, 20 at most. It searched the client's links alone, and those links are incomplete (an entry never needed one), so a project outside them was never found, and a client linked to none listed every project until a name was typed, then nothing.
### Built (stage 3, the writes)

- Buttons by key (fail closed: `can` is false until the permissions load). On `/receivables`: «رصيد افتتاحي» and «اضافة فاتورة سابقة» (`receivables.manage`), «تسجيل سداد» (`receivables.payments`; the primary button for the collector, who holds no manage key). On the client + project page: the same three for that line («اضافة فاتورة سابقة» not on «بدون مشروع», where a typed invoice cannot sit; «رصيد افتتاحي» reads «تعديل الرصيد الافتتاحي» when the line has one; «تسجيل سداد» disabled with nothing open), and on each card: «تسديد» on an open item (the payment dialog with that item alone picked), the file of a typed invoice, a «...» menu (manage) with «تعديل الفاتورة» / «حذف الفاتورة» on a typed invoice of its own (delete disabled once paid) or «تعديل الرصيد الافتتاحي» on a balance's items; on each payment line its transfer file, or «ارفاق ملف» when it has none, and «الغاء السداد» (payments key) on a posted one. Every write closes its dialog, reads the page again and shows a toast («سُجل السداد», «الفاتورة مضافة», «حُفظ الرصيد الافتتاحي», «السداد ملغى» …); a saved row whose file failed shows a warning toast instead and keeps the row.
- **«اضافة فاتورة سابقة» / «تعديل الفاتورة»** (`ReceivableInvoiceDialog`, Figma `571:30407`): client*, project* (every project, the client's own through `company_projects` first, 20 matches; fixed on the client + project page), number*, issue date* (up to today), «شهر الاعمال» (the last 24 months or «بدون شهر», no star), before VAT*, VAT (15% proposed, following the amount until typed by hand), the computed total, the file, a note. `save_receivable_invoice`, then the file.
- **«رصيد افتتاحي»** (`ReceivableBalanceDialog`, one dialog per client since 2026-12-23, 0282; the Figma dialog `589:31873` was its first shape): on `/receivables` it starts with the client; from the client + project page it opens on that client with that project's line first and open (its balance loaded, or a new line for that project / «بدون مشروع»). Picking the client loads his balances as lines (project fixed, badge «رصيد موجود»); a client without one starts with one empty project line, so a single balance is still client, project, date, amount. Each line: project* (a new line's own search; «بدون مشروع» fixed), «تاريخ الرصيد»*, «مبلغ الرصيد»*, a delete button (disabled with «عليه سداد، فلا يحذف» when anything on it is paid; an existing balance asks first, then waits for the save under the notice «يحذف عند الحفظ: n» with «تراجع»), and «التفاصيل» (folded; its badges show the invoice count, the file and the note): «تفصيل الرصيد» (rows: number*, date, work month, amount*, remove — a paid row cannot be removed; «اضافة فاتورة»; المفصل / غير مفصل), «ملف الرصيد», «ملاحظة». «اضافة مشروع», «اضافة سطر بدون مشروع» (one at most). With two lines or more «اجمالي رصيد الشركة»* appears beside the client (prefilled with the sum of what loaded) with the strip اجمالي / مجموع الاسطر / «الباقي للتوزيع» (live; red under zero, green at zero); a single line needs no total. Checked before saving: the client, the total against the lines, every line (project, date, amount, note, file), no project twice, no invoice number twice in the dialog, the listed invoices not above the amount (`rcvErrBreakdownAbove`), the unlisted part not under what is paid on it (`rcvErrBelowPaid`). One call, `save_receivable_company_balances`; a database refusal lands on its line's field (project, date, amount, note) or, for one of its invoices, as a message under the line (opened). Then each line's file is uploaded or cleared; the toast «حُفظ الرصيد الافتتاحي» (a warning when a file failed). A failed read of the balances shows a red notice with «اعادة المحاولة» and keeps the save off. Checked on a temporary page with sample rows (a client with three balances and listed invoices, the page of a project without one, the failed read); not with a signed-in account.
- **«تسجيل سداد»** (`ReceivablePaymentDialog`, Figma `589:32733`): from the main page the client, then his line with something open (a line alone is picked by itself); amount received*, method* (تحويل بنكي by default), date* (today), reference, the transfer file; «الفواتير»* a multi-select of the open items oldest first, every one picked at first, with «من الرصيد» for a balance's unlisted part; the table الفاتورة / التاريخ / الباقي / من هذا السداد (editable) / يبقى; the shares follow the amount oldest first until one is typed by hand («توزيع من الاقدم» spreads again); the summary المستلم / الموزع / الفرق with «مطابق». Saving needs the shares to equal the amount and none above its item's remaining. `record_receivable_payment`, then the file.
- **«الغاء السداد»** (`ReceivableVoidDialog`): the reason*, `void_receivable_payment`; the payment line stays struck with the reason, on every invoice it covered.
- **«تعديل السداد»** (0284): the «تسجيل سداد» dialog opened on a posted payment (`paymentId`), titled «تعديل السداد», its button «حفظ»: the client + project fixed (named in the description), the fields filled in, the payment's items picked with its shares as they are (no spread oldest first until «توزيع من الاقدم»), every item of the line offering its remaining PLUS this payment's own share on it (`withOwnShares`), the open items of the line addable; the stored file shown, replaced by a picked one or taken off. One call, `update_receivable_payment`; a refusal naming an item lands under its share. Then the file; the toast «حُفظ السداد». On the client + project page a pencil beside «الغاء السداد» on each posted payment line; on «السدادات» (the table, not the phone cards, which are links to the client page) a posted row carries the pencil and «الغاء السداد» (the same `ReceivableVoidDialog`), each stopping the row's link. «سجل الحساب» shows «تعديل سداد {amount}», with «كان {amount}» when the amount changed.
- Files: `<invoice | balance | payment>/<row id>/<stamp>-<name>.<ext>` in the private bucket `receivables`, PDF / JPEG / PNG / WEBP up to 20 MB; uploaded with `upsert: false`, recorded through `set_receivable_*_file` (the upload removed if refused), the replaced file removed after; opened through a five-minute signed link in a tab opened on the click.
- Messages: every 0276 token has its key (`RECEIVABLE_ERROR_MESSAGES`), the field ones shown under their field; validation in `src/lib/formValidation.ts` (`receivableInvoiceSchema`, `receivableCompanyBalanceSchema`, `receivableCompanyTotalSchema`, `receivableCompanyBalanceLineSchema`, `receivableBalanceLineSchema` (a listed invoice), `receivablePaymentSchema`, `receivableVoidSchema`); the 0282 tokens too. The sales invoice screens now name a receivables payment: `receivable_item_has_payments` → «عليها سداد مسجل في مديونيات العملاء، الغ السداد هناك اولا.», `receivable_below_paid` → its own message (`SALES_INVOICE_ERROR_MESSAGES`).
- Code: the writers and file functions in `src/lib/receivablesData.ts` (only there: no screen calls `supabase`), the pure rules (amount parsing, the spread, the months, the file path) in `src/lib/receivables.ts`, the shared pickers in `src/components/receivables/dialogParts.tsx`.
- Not seen with a signed-in account (checked only on a temporary page with sample rows): the payment table with real open items, the client and project searches, the uploads and every save.

### Built (stage 4, «كشف حساب»)

- The button «كشف حساب» on the client + project page (every reader: `receivables.view`), also on a «بدون مشروع» line (the lead's reading: its own statement, like a project). Its dialog (`ReceivableStatementDialog`) asks the period «من تاريخ» / «الى تاريخ», both without a star (empty = the whole account; the start after the end is refused), reads `receivable_statement` and prints.
- The sheet (`ReceivableStatementSheet`, Figma `576:35489` and `589:32904`): a clone of the approved installments sheet — Arabic only, A4, the brand colours, «كشف حساب» with the logo; one line of facts (العميل, المشروع, الفترة, تاريخ الكشف); the ledger التاريخ · البيان · المرجع · شهر الاعمال · مدين · دائن · الرصيد, opened by «رصيد اول الفترة» (what was owed before the start; 0 without one) and closed by «المجموع»; «البيان» reads فاتورة / فاتورة مبيعات / فاتورة · رصيد افتتاحي / رصيد افتتاحي · غير مفصل / سداد · method (green), «المرجع» the invoice (a payment shows the invoice it covered, «من الرصيد» for the unlisted part); under it the ages of what is open TODAY (from the page's items; past 30 days in red) and the amber box «الرصيد المستحق» = the closing balance; the electronic-issue line. Printed like that sheet: portaled to body, hidden on screen, the only thing printed (`src/index.css`, «receivable statement sheet»), unmounted on `afterprint`; the PDF name «كشف حساب - client - project - date».
- Not seen with a signed-in account: the statement read on real data (checked on a temporary page with the drawing's sample, which ends at 316,900.00 as drawn).

### To build

- Stage 5: Excel import of old invoices, only if the owner asks.

## Tests

- `tests/receivables0276.test.cjs`, `tests/receivables0277.test.cjs`, `tests/receivables0279.test.cjs`, `tests/receivables0282.test.cjs` (source checks).
- `tests/receivablesRolesLabel.test.cjs` (the roles page's group label).
- `tests/receivablesScreens.test.cjs` (stages 2 to 4: the lib's rules run — routes, status, bands, the amount parsing, the spread oldest first, the months, the file path — the reads, the list configs against the 0277 views, every 0276 token mapped, the writers' parameter names against 0276, the keys on the buttons, his field rules, the statement's rows, totals and print wiring against 0277, «نظرة عامة» — the month columns, the links to the two lists, the oldest cards' read, the shared ring and tile, the error states, the white page —, «رصيد افتتاحي» as one dialog — the live sums, the line of a refusal, the 0282 tokens and parameter names, each line with its invoices in one call, removals, a paid balance kept, the files after, the failed read, one button per page —, «السدادات» — the tab and its prefix, what a payment covered, the reader paged and not hiding voided payments, the row link —, the project search over every project with the client's first, the wiring, the look, the copy). The sidebar and landing tests (`sidebarInvoices`, `sidebarClientsUsers`, `wave23Shell`) list the new item.
- `tests/receivables0284.test.cjs` (source checks of the writer, and that 0284 deletes no payment) and the «تعديل السداد» test of `tests/receivablesScreens.test.cjs` (the parameter names against 0284, no deletion anywhere, every 0284 token mapped, the item of a refusal, the own shares given back, one dialog, both pages with the void beside the edit, the log line).
- 0276, 0277, 0279, 0282 and 0284 are in `KNOWN_LATER` of `tests/movementEditMovesPo0238.test.cjs`.

## Rollout order

1. 0276, then 0277: applied 2026-12-22.
2. Then the screens of stages 2 to 4, the sales invoice screens' two messages with them: pushed 2026-12-23 (`93823a7a`).
3. 0279: applied 2026-12-23. Then «نظرة عامة» (local until the owner says).
4. 0282: applied 2026-12-23 (owner «جرب 0282», then «طبق وارفع»). Then the one «رصيد افتتاحي» dialog and «نظرة عامة», pushed by the lead on the same word.
5. 0284: written, not applied; to apply before «تعديل السداد» goes up (until then it fails with the general message and changes nothing).

## Not built, deferred

- The credit note («الغ اشعار دائن مبدئيا», 2026-12-22): its drawing sits aside under «مؤجل: اشعار دائن»; nothing of it in the database.
- The collector's daily follow-up.
- Excel import of old invoices (only if the owner asks).
