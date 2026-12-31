# Installments

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/installments.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- «الاقساط»: contracts bought on credit from a financier («الجهة التمويلية»), with first payments, a generated schedule, an optional VAT row, payments with a transfer receipt, contract files, and a daily WhatsApp reminder.
- Migrations 0203, 0205–0210, 0213 and 0215, all applied, and 0287 (an installment's amount typed by hand, applied 2026-12-23), and 0255 (contract files 50 MB), written, not applied (0204, 0211, 0212 and 0214 belong to other features); screens and reminder are on `main`, the 0287 screens on `main-home` only. Keys `installments.view` / `installments.manage`.
- Pages: `/installments` (five tabs), `/installments/:id`, `/installments/new`, `/installments/:id/edit`.

## Owner rules in force

### The section

- Inside the main program (owner 2026-11-18, «ابغاه يكون ضمن البرنامج الرئيسي»). The side repo `C:\Users\User\Projects\company-installments` and its `inst_0001` are applied nowhere; 0203 replaces them.
- The simplest model, the link to units optional with no rule on the unit (2026-11-18, «ابغاه يكون بابسط شكل, بدون ربط مع المعدات الي موجودة حاليا, ممكن يكون فيه ربط اختياري»). Kept on his word: the down payment and the final payment, the schedule with its payments, and «اهم شي اني يكون عندي اطلاع متى موعد اقرب الاقساط».
- The contract's free text is a title, «عنوان العقد» («مانبغى نحصرها على المعدات, فعطني حرية اني اسجل عنوان العقد»); the column stays `description`.
- Listed in the sidebar under «المالية» since 2026-11-24 («اضف ادارة الاقساط للسايدبار»).
- Arabic says «الجهة التمويلية» / «الجهات التمويلية» (2026-11-19, «الجهات = الجهات التمويلية»); English stays "Financier(s)".
- The installments pages sit on a white page, every other page on grey (2026-11-21, «خليه ابيض لصفحة الاقساط فقط»; `Layout` paints `--bg` while `activePage` starts with `installments`).

### Contract numbers

- `INS-` plus a GLOBAL sequence padded to at least three digits (`INS-001`, past 999 `INS-1000`) that never restarts and is never reused, even after a delete (2026-11-26, «ابغاك تخليها 3 ارقام مش 4 وغير الي موجود حاليا», migration 0215 converted the issued numbers). No screen checks the shape; `INSTALLMENT_CONTRACT_NUMBER_PATTERN` exists for the tests only.

### Money model (owner 2026-11-22, migration 0209)

- The typed total is everything to pay, the VAT INSIDE it; nothing is ever added on top («انا بكتب اجمالي المبلغ فقط»). Before-VAT shows only in «حسبة العقد» and the facts.
- One question «الضريبة», nothing preselected: `none`; `inside` (`vat_amount` = total × 15/115, a row's part computed on read); `separate` «دفعة لحالها» (one row, default total × 15/115; a change keeps the total; its day `vat_due` = undecided / a date / `last` = the last installment's day; payable and datable before the first due date).
- A contract from before 0209 is `unspecified` «غير محدد», numbers untouched, until the owner changes it; never a choice on a new contract. With a paid installment only `none` / `inside` may be chosen.
- First payments: any number, an amount or a percentage (of the total; of the amount before VAT when the VAT is separate), the day optional. A typed amount and the final payment are final as typed.
- `down_payment` keeps its column name and reads «مدفوع قبل التسجيل»: counted as paid, never converted to a first payment. The form no longer offers it (2026-11-23); it shows only on an older contract that carries one.
- The first due date may be unknown («الدفعة الاولى ممكن تندفع, لكن تاريخ اول قسط مايتحدد»): the contract waits («بانتظار تاريخ اول قسط») with no installment rows, accepts payments on its existing rows only (`installments_not_scheduled`) and never becomes paid off by them.
- Limits: 1–360 installments; frequency 1, 2, 3, 6 or 12 months; payment method transfer / cheque / auto_debit / cash; contract status active / paid_off / cancelled; item name 1–120 characters, quantity > 0; an installment's note ≤ 200.
- Marking a first payment or the VAT «مدفوعة» in the form also asks the payment method, so the payment it records is true (agent's choice).
- Installments: equal amounts truncated to the halala, the remainder on the last regular one, the final payment last (an amount typed by hand on the contract page changes this, 0287 below); months added to the FIRST due date, so a 31st stays the month end. `seq` counts inside a kind, so every order by seq orders by kind first.

### An installment's amount typed by hand (migration 0287, owner 2026-12-23, applied 2026-12-23)

- His problem: «في الاقساط, مرات يجي القسط الاول مختلف, زايد كم ريال, مجبور من كسور الاقساط» (the seller rounds the installment and puts the difference on one of them: 100,000 over 36 = the first 2,805, the other 35 × 2,777). He chose «عطني خيار التعديل على القسط, واذا عدلت عليه يقسم الباقي», then placed it: «خلي التعديل بعد ما احط تاريخ اول قسط / ويكون في صفحة العقد».
- Where: «تعديل المبلغ» in the «...» menu of a regular installment row of «جدول السداد» on `/installments/:id` (`InstallmentAmountDialog`), for `installments.manage` on an active contract that has its first due date, on a row without money. Not the final payment, the first payments or the VAT row. The new-contract page and the edit form are unchanged (they keep the automatic preview).
- The rule: a typed row keeps its amount and is marked «معدل» (`installment_schedule.amount_fixed`, with `amount_edited_at` / `_by` / `_by_name`); what is left (installments amount − final payment − typed rows − rows with money) is divided EQUALLY over the other rows, truncated to the halala, the leftover on the LAST of them. Several rows may be typed. Days, moved days, names and payments stay; rows with money keep their amounts.
- The dialog shows, before saving, what the others become («الاقساط الاخرى (35) تصبح 2,777.00 لكل قسط», with «والقسط N يصبح …» when the last differs), and refuses itself (`installmentDivisionMessage`): an amount of zero or less, typed amounts above what is left (by how much), every row typed with a sum that is not what is left (over or short), an amount that leaves zero for the others. A typed row has «رجوع للتقسيم التلقائي», with its own preview.
- A rebuild of the schedule (a change of the amount, count, final payment, frequency or first due date in the edit form) is REFUSED while a row is typed: `installment_amounts_fixed`, whose message says to return the typed rows to the automatic division on the contract page first (agent's choice, allowed by the lead). Every other save of the form is unchanged.
- Applied 2026-12-23 on his word («جرب 0287 واذا سليم طبقه»), after a rehearsal on production rolled back as the admin on real contracts: `set_installment_amount` executable by authenticated, not by anon; the division helper not executable by authenticated; no row marked and every schedule total unchanged after the apply. A 36-row contract of 2,760,000 with nothing paid (76,666.66 …, the last 76,666.90): the first set to 76,690 → marked, stamped with the name, the other 35 = 76,666.00 each, the sum = the installments amount (20 ms); a second row set to 80,000 → the other 34 = 76,567.94 … 76,567.98; the same amount again changes nothing; NULL on one then the other → the original schedule back, no row marked. Refused, the schedule unchanged after each: `invalid_fixed_installment` (zero, negative, three decimals, the final payment), `fixed_installments_exceed`, `fixed_installments_leave_none`, `invalid_schedule_row`, `installment_amount_locked` (a paid row), `fixed_installments_mismatch` (the only unpaid row of a two-row contract), `contract_not_active` (a paid-off contract), `installments_manage_required` (a user without the key). A contract with a paid row: the paid one kept, the other 18 share. A contract with a final payment: the final kept, the other 10 share. `generate_installment_schedule` refused with `installment_amounts_fixed` while a row is typed, and after the reset rebuilds the original schedule.

### Locks and edits

- A schedule row's `paid_amount` moves only through the payment functions; a payment that clears the remainder turns the contract `paid_off`.
- A first payment with money keeps its amount and cannot be removed (`first_payment_locked`). Money on an INSTALLMENT fixes the total, prepaid, a separate VAT (choosing, leaving, amount), final payment, count, frequency and dates (`contract_has_payments`, the summary's `installments_locked`). Money on the VAT row keeps it and its amount; its day may move until fully paid.
- A paid percentage stays the amount it was paid as when the total is corrected (`firstPaymentPlanValue`).
- Title, financier, notes, units, items and the contract's own account change on any contract but a cancelled one, payments or not.
- An edit carries the version it read (`installment_contract_edit_key`, `p_expected_key`; `updated_at` is left out so an upload does not trip it; the key counts the items, not the installment names). A save over a changed contract is refused (`contract_changed`) and the form reloads the stored terms keeping the user's free edits (`mergeStoredForm`).
- Cancel: active, no posted payment, a reason. Delete: a CANCELLED contract only (2026-11-21, «حذف عقد اقساط بس بعد الالغاء»).
- Payments are never deleted: voided with a reason. A posted payment's day (up to the Saudi today) and amount can be edited (2026-11-25, 0213); a new amount is allocated again.
- One installment's due day can be moved while it is not fully paid (0213); a rebuild of the schedule by a change of the terms drops the moved day.
- Known and accepted: removing a row whose payments were all voided drops what those voided payments covered; leaving the form by the sidebar or the browser's back does not ask (the back button, cancel, the crumbs and closing the tab do).

### Items, names, accounts, files

- Items (2026-11-23, «مثلا حط البند والعدد»): free text with a count; the optional unit link stays as it is.
- An installment may be named from the contract page at any time, paid or not, on any contract but a cancelled one («مرات ابغى اضيف له اسم, مثل "القسط 1 - رقم سند الامر 545456564"»); the name follows its number when the schedule is rebuilt.
- `bank_name` on a financier or a contract is an FK to the banks list with ON DELETE RESTRICT (0208): a bank in use cannot be deleted from Settings.
- Bank accounts (2026-11-21, «وفيه بعض الجهات التمويلية ترسل ايبان مختلف مع كل عقد»): a financier and a contract each have an optional bank and Saudi IBAN; the contract's own account wins, else the financier's (`installmentAccountOf`).
- One optional transfer receipt per payment (2026-11-19), at most 20 MB (owner 2026-12-31, «ملف الحوالة زيدها الى 20 ميقا»; 5 MB before; migration 0313, APPLIED on production 2026-12-31 on the owner's «جرب وطبق» after a rolled-back rehearsal; its screens are live since 2026-12-31 (owner «ارفع الحين»): the bucket, the column check and `set_installment_payment_receipt`). A failed upload never undoes the payment: the page warns and the file can be attached later from the payment card. A VOIDED payment keeps its file, view only (agent's choice, told to the owner).
- Several files per contract, 50 MB each (2026-11-22 «حد الملف 5 ميقا»; raised to 50 MB on 2026-12-17, «50 ميقا», migration 0255: the bucket, the column check and `add_installment_contract_file`), each with a kind (العقد / ملحق / جدول السداد / اخرى) and an optional title. A cancelled contract keeps its files, view only.

### Display rules the owner decided

- The overdue badge and amounts show for ACTIVE contracts only (the views also count late rows of a cancelled one).
- The first tab reads «نظرة عامة» (2026-11-22); its key stays `dashboard`.
- The chart «المستحق في الشهور القادمة» shows the months in English in both languages (2026-11-25, «خلي الاشهر بالانقليزي»).
- Contract cards: no progress bar, the ring alone with «القسط N من M» under it, «المتبقي» as the last line (2026-11-22, «وشيل البار الاخضر اكتفي بالدائرة»).
- Approved looks, not to be changed without his word: the five tabs as the «نموذج 5» buttons (2026-11-21, «اعتمد 5»), compact figure and financier cards with a small IBAN (2026-11-22, «صغر كروت الاحصائيات»), bold day numbers and the rise-in animation of the dues (2026-11-23, «ارقام الايام خليها بولد», «سوي انيميشن»; `.dues-rise`, off under reduced motion).
- The calendar lists the chosen day only, with «اجمالي اليوم» = the day's own amounts, paid or not (2026-11-22, «شيل "بعده" في التقويم»).
- Dues (2026-11-23): the views غير المسدد / المسدد / الكل and a searchable financier filter above the list, no «المتبقي على العقود» card, each row named by its installment («استبدل اسم العقد باسم القسط»).
- «جدول السداد» opens on «الكل», the first tab («التاب الافتراضي (الكل) وخليه يمين اول واحد»). It has no transfer-day column: the timing against the due day shows on the PAYMENT cards only (2026-11-25, «خليه يظهر في السدادات بس»).
- Who created, recorded, voided or edited shows in «سجل العقد» only: no «انشاه» in the facts, no names on payment cards (2026-11-25, «يكفي في سجل العقد»).
- «تسديد» on a first payment or the VAT row always sends THAT row (`p_schedule_id`), never before it is loaded or after it was paid.
- The contract page without repeats (2026-12-23, «صفحة العقد فيها اشياء مكررة ومسوية زحمة», then «البار ممتاز يكون فوق جدول السداد, بالعكس شيل الي فوق, والي تحت بدال مايكون مبلغ من مبلغ خليه من نسبة», «خلي زر تسديد وشيله من فوق تسجيل السداد, وخلي الزر بالاسود», «ابدا»):
  - ONE paid bar, above «جدول السداد»: «مسدد N من M» (rows), the bar, and its percent (the figure of «المسدد» in the header). The header's bar is gone. The late count shows only in the header badge and the late notice.
  - No totals row under the table (the four figure cards hold them).
  - Rows are paid with their own «تسديد», the BLACK button (primary, `size="sm"`) on every unpaid row. The header has no «تسجيل سداد». «السدادات» keeps it, for one payment over several rows, and so does the phone bar.
  - A paid row says «سدد {date}» once, in the state's place; the badge «مسدد» shows only when there is no payment day.
  - The VAT part shows only under a first payment given as a rate, and the VAT row keeps its base. It no longer repeats under every installment; the facts keep the VAT.
  - «بيانات العقد»: no financier or total (both in the header). A line with nothing in it is left out: the account, VAT not set or none, first payments, units, items, notes. «لا توجد» / «غير محدد» no longer show.
  - Waiting for the first due date: the notice keeps its «تحديد تاريخ اول قسط», and so does the phone bar. The header's badge and the button inside the table's row are gone; the row's sentence stays.
  - «السدادات»: no «مسجل» badge (only «ملغي» shows), no hint under the title. «سجل العقد»: no «الاحدث اولا.».
- The PDF «سداد قسط» (2026-11-24, «بس نبغى التركيز على القسط الجاي»): no company data, no internal contract number («مانحتاج رقم العقد الداخلي»), with the payment account; for every reader while the active contract has a next row. Medium sizes: 27 installments with two first payments and a VAT row fit one A4 page.

## The WhatsApp reminder (migration 0205; owner 2026-11-18 / 19)

- ONE summary message a day, only when there is something to say: unpaid rows of ACTIVE contracts that are OVERDUE (repeated daily until paid) and the ones due TOMORROW, by `saudi_today()` («بكرة بس», overdue kept). Nothing of today and nothing 7 days ahead.
- One recipient (2026-11-19, «خلي التذكير يكون لعمر بلبحيث فقط»): the table `installment_reminder_recipients`, seeded with that profile (`288433b5-8285-458e-af6c-97ba7ea833c0`). No client reads or writes it: change it by SQL. The mobile is read from `profile_contacts` at send time. It is not tied to a permission key.
- No link line (2026-11-19, «شيل الرابط من الرسالة»); the server does not read `APP_BASE_URL` for it.
- A failed send is logged and touches nothing else.
- Once a day: `installment_reminder_log` is UNIQUE (profile_id, reminder_day). `prepare_installment_reminder` claims with ONE `INSERT … ON CONFLICT DO UPDATE … WHERE status NOT IN ('sent', 'pending')`, so two runs at once cannot both send. A `failed` / `no_mobile` / `not_configured` / `nothing` day may be retried the same day; a `pending` row left by a run that stopped half way blocks that day (at most once, never twice).
- The log holds no phone number and no text; read by `installments.view`, no client write.

### Secrets and the route (keep exactly)

- The route `app/api/cron/installment-reminder/route.ts` (GET only, `force-dynamic`) answers 503 without a `CRON_SECRET` of at least 16 characters, and 401 unless `Authorization` is exactly `Bearer <CRON_SECRET>` (compared with `timingSafeEqual`), the way a Vercel schedule sends it.
- It returns a count summary only (day, items, recipients, skipped, sent, failed, noMobile, notConfigured): never a phone number, never the message text.
- No signed-in user and no service role key: the Next.js server holds only the anon key. The route calls the two functions of 0205 with the anon key and passes the SAME secret; the database compares `encode(sha256(convert_to(p_key, 'UTF8')), 'hex')` with `installment_reminder_config.key_hash`.
- `prepare_installment_reminder(p_key)` (latest 0210, which changed the body only; the 0205 grants stand) and `complete_installment_reminder(p_key, p_log_id, p_status, p_provider_message_id, p_error_code)` are SECURITY DEFINER, fixed `search_path`, EXECUTE for `anon` ONLY; the helper `assert_installment_reminder_key` for nobody; `installment_reminder_config` is closed to clients.
- The secret is never stored in the database and never in the repository. It lives in Vercel (Production variable `CRON_SECRET`) and in the owner's git-ignored `cron-secret.local`. Never write its value anywhere: a file, a log, a test or a message.
- To change the secret: a new `CRON_SECRET` in Vercel, a redeploy, then an UPDATE of `installment_reminder_config.key_hash` to the new hash.
- `key_hash` NULL makes both functions refuse with `reminder_not_configured` (55000); a wrong key gives `reminder_key_invalid` (42501). Both are checked before anything is read.
- The UltraMsg gateway credentials are server environment variables (`sendWhatsAppText`).
- Server logging rule (`src/lib/server/installmentReminder.ts`): a fixed label, a log id and a short code only. Never a phone number, a message text, the secret or a raw error.
- `vercel.json` `schedules` › `installment-reminder` = `{ schedule: "0 9 * * *", timezone: "Asia/Riyadh", path: "/api/cron/installment-reminder", requestMethod: "GET" }` (2026-11-19, «حوله»: a Vercel Schedule, public beta, instead of the legacy Cron Job). A path schedule defaults to POST and the route exports GET only. Do NOT add a `crons` key: both would run the route twice a day. The path keeps its `/api/cron/` name.
- On the Hobby plan the run starts within 15 minutes after 09:00 Riyadh, runs on production only (a Preview copy starts inactive and answers 503, as `CRON_SECRET` is Production only), never retries and may deliver twice (the daily claim sends once). The Schedules dashboard page shows the runs and has «Run Schedule» / «Disable» without a redeploy.
- `tests/wave24ServerPermissions.test.cjs` lists the route in `CRON_SECRET_ROUTES`.

## Database traps

- Permission keys (0203): `installments.view` reads everything; `installments.manage` (requires view) writes contracts AND payments, financiers, receipts and files. Group `installments` («الاقساط»), `enforced_in = 'database'`, held by the admin role, assignable to any role. Every writer is SECURITY DEFINER, calls `assert_installments_manage()` first (`installments_manage_required`, 42501) and is granted to `authenticated` only.
- Financiers are written DIRECTLY under RLS by `installments.manage` (like `banks`), not through a function; its name is unique as `lower(btrim(name))`; a financier with contracts is not deleted (FK RESTRICT). The trigger `normalise_installment_financier` (latest 0208) stores the IBAN without spaces or dashes, upper-cased.
- No event log table (agent's choice, told to the owner): the payments carry who recorded, voided and edited; «سجل العقد» is derived by `contractHistory`; a cancel stores no canceller.
- `installment_payment_allocations` → schedule is ON DELETE CASCADE: a rebuild deletes only installment rows without posted money.
- `installment_payment_receipts` and `installment_contract_files` have NO write policy and no client write grant: only the functions write them. Storage policies of the two private buckets (`installment-receipts`, `<contract>/<payment>/<uuid>.<ext>`; `installment-contract-files`, `<contract>/<uuid>.<ext>`; receipts 20 MB with 0313, and contract files 50 MB since 0255, PDF / JPEG / PNG / WEBP) go through SECURITY DEFINER helpers: read `installments.view`; upload `installments.manage` (a receipt only under a POSTED payment of that contract); delete only once no row stores the path; no update policy.
- File order: upload first, then the `set_…` / `add_…` function (a refused new file is removed), then remove a replaced file; to remove: the row, then the file. `delete_installment_contract` returns the receipt paths only, so the page lists the contract files first and removes both.
- `installment_contract_deletions` is the append-only copy of a deleted contract (no foreign keys, no screen, no client write).
- The views are `security_invoker`. Latest definitions: `installment_dues` 0210, `installment_contract_summary` 0209, `installment_payment_list` 0213, `installment_overview` 0209 (dated unpaid rows of ACTIVE contracts only).

### Latest function definitions

| Function | Latest | Trap |
| --- | --- | --- |
| `save_installment_contract` (16 parameters, ending `p_account`, `p_vat`, `p_first_payments`, `p_expected_key`, `p_items`) | 0210 | The 11-, 12- and 15-parameter versions are DROPPED. SQL NULL keeps the account / VAT / first payments / items; for the account JSON null or `{}` clears it; `[]` removes items or first payments. A row sent with `paid_on` records an ordinary payment and keeps its agreed day (or none, then it shows on the day paid); a void leaves a day-less row undated. |
| `record_installment_payment(…, p_schedule_id)` | 0209 | Allocates to `p_schedule_id` first, then the oldest due by `(due_date, seq)`, then the undated; never past what remains; not after the Saudi today. |
| `void_installment_payment` | 0209 | Reopens a paid-off contract; a separate VAT returns to its chosen day. |
| `update_installment_payment(p_payment_id, p_paid_on, p_amount)` | 0213 | Reallocates; pays off or reopens to match. |
| `set_installment_due_date`, `set_installment_first_due_date`, `set_installment_payment_date`, `set_installment_row_note` | 0213, 0209, 0209, 0210 | |
| `delete_installment_contract` | 0210 | Cancelled only (`contract_not_cancelled`; `contract_has_payments` kept as a guard). |
| `cancel_installment_contract` | 0203 | |
| `add_installment_contract_file` | 0255 | The 0209 body with a 50 MB ceiling (`installment_contract_files_size_check` too). |
| `generate_installment_schedule` | 0287 | Executable by nobody; rebuilds installment rows only, keeping names; the 0210 body plus `installment_amounts_fixed` while a row is typed. |
| `set_installment_amount(p_schedule_id, p_amount)` | 0287 | `installments.manage`; NULL returns the row to the automatic division. Contract `FOR UPDATE`, then all its installment rows. Refuses a row with money (`installment_amount_locked`), the final payment (`invalid_fixed_installment`), an unscheduled contract (`installments_not_scheduled`, raised here with 55000, elsewhere 22023; the screens map the token, not the code). |
| `installment_division_amounts(amount, final, count, fixed, locked)` | 0287 | IMMUTABLE, executable by nobody: THE division (`divideInstallments` in `src/lib/installmentPlan.ts` mirrors it). |
| `next_installment_contract_number` | 0215 | Executable by nobody. |

### Error tokens

- The screens map every token through `INSTALLMENT_ERROR_KEYS` (`src/lib/installments.ts`) and never show the raw text. 42501: `installments_manage_required`. 55000: `contract_not_active`, `contract_has_payments`, `payment_already_voided`, `contract_not_cancelled`, `first_payment_locked`, `contract_changed`, `contract_file_missing`, `contract_file_not_found`, `installment_already_paid`, `receipt_file_missing`, `receipt_not_found`, and 0287's `installment_amount_locked`, `installment_amounts_fixed`. Everything else is 22023 (`invalid_*`, `reason_required`, `payment_exceeds_balance`, `installments_not_scheduled`, and 0287's `invalid_fixed_installment`, `fixed_installments_exceed`, `fixed_installments_mismatch`, `fixed_installments_leave_none`).
- `invalid_receipt` and `receipt_file_missing` have no key of their own: `receiptErrorKey` (`src/lib/installmentReceipts.ts`) falls back to `instReceiptSaveFailed`.
- A direct financier write is mapped by constraint name (`installment_financiers_name_unique`, `installment_contracts_financier_id_fkey`, `installment_financiers_iban_check`, `installment_financiers_bank_name_fkey`).

## Code notes

- `src/lib/installments.ts`, `installmentPlan.ts` and `installmentsBoard.ts` mirror the SQL in halalas for previews; the database decides. The 0287 division is ONE function, `divideInstallments` (tests: `tests/installmentFixedAmounts0287.test.cjs`).
- The 0287 mark is read apart from the schedule (`fetchFixedScheduleIds` in `installmentsData.ts`); a missing column (42703, before 0287 is applied) reads as no typed row.
- The tabs read bounded sets: contract figures cap 5000, calendar 1500 rows a month, the months chart 2000 rows (with a partial notice), the dues feed 60 a page.
- «تخلص قريب» = an active contract whose last row is within `ENDING_SOON_DAYS` = 90 days (agent's choice, told to the owner).
- Opt-in props added for this section that leave every other screen unchanged: `Tabs` variants `buttons` / `chips`, `SoftBarChart` `valueLabel` / `flat`, `StatCard size="sm"`, `DescriptionList dense`, `BankAccountLine` `compact`.
- A success Toast after a page change goes through `src/components/installments/flash.ts`, because the router remounts the app.
- The /ui-kit section «نموذج شاشات الاقساط» (`approved`) shows the 0203 model; the real screens moved past it. The old side-repo mockup opens with the launch config `installments-old` (port 3002).

## Not built, deferred, open

- Not built: an Excel import of running contracts, an «الاقساط» card on the equipment page, a PDF of the whole contract, a contract search by unit code, a screen for the reminder recipients, its log or the deletion archive.
- A name field in each row of «جدول السداد» was built on 2026-11-24 and CANCELLED by the owner before commit («الغ»): do not rebuild it without his word.
- Not seen by the agent in a signed-in browser after 2026-11-21: the 0209, 0210 and 0213 screens (the owner printed a real contract PDF).

## Replaced

- `INS-0001` four-digit numbers: converted by 0215; `installment_contract_deletions` keeps the old shape.
- The dues sub-tabs متاخر / هذا الشهر / خلال 30 يوما / كل غير المسدد / المسددة with «هذا الشهر» as default: replaced by the feed's غير المسدد / المسدد / الكل (default غير المسدد). `INSTALLMENT_DUES_VIEWS`, `DEFAULT_DUES_VIEW` and `INSTALLMENT_DUES_VIEW_TONES` in `src/lib/installmentsView.ts` are dead code, safe to delete; the feed's default view is `open` (`readDuesFeedView`).
- The contracts and dues tables on the unified list system: replaced by cards and the feed; `installmentContractsListConfig` / `installmentDuesListConfig` (`src/lib/listConfigs.ts`) and `fetchInstallmentContractsPage` / `fetchInstallmentDuesPage` (`src/lib/installmentsData.ts`) are still there, unused by the screens.
- `InstallmentContractDialog` and `InstallmentPayableRows.tsx`: deleted. The contract is edited on its own page.
- The 0203 rules that any posted payment locks the terms, that the first due date is required and that there is no VAT: replaced by 0209.
- The first reminder sections «مستحقة اليوم» and «بعد 7 ايام», the link line, the Vercel Cron Job (`crons` must not come back).
