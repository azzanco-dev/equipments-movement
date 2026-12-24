# The log, visits and activity lists, and the exports

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/lists-and-exports.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- `/logs` has two views: «السجلات» (`movement_log_search`) and the visits (`movement_visits`); the workshop managers' home embeds the same `LogsScreen`.
- One `ExportDialog` writes Excel or the PDF print page; the visits Excel can add day columns, «المستخلص» and «الرموز». Every Excel file shares one look.
- «سجل النشاط» (`/activity`) is one list over the movement and equipment change logs, through the view `activity_log`.

## The log and visits lists

- Dependent filters: `FilterField.visibleWhen` (`{ field, includes }`) offers a filter only while another selects a value, and `withoutHiddenFilters` drops it from state and URL when it stops.
- «المورد» (owner 2026-10-15, migration 0132): an `in` multi-select over `lessors`, shown only while the owner filter selects `external_supplier`, on both `/logs` views and the embedded copy.
- The supplier is a muted line inside the equipment cell, for «مالك اخر» units only. Do not add a supplier column: the owner wants the tables narrow.
- The owner filter of the admin visits view is a multi-select (owner 2026-11-29, «ضيف الاختيار المتعدد للملاك في الدخوليات»).
- «الانشاء» is the last column of the visits tables and of the visits export: «منذ …» in the duration words, largest unit only (owner 2026-10-28, «بنفس نمط مدة الزيارة»).
- «الانشاء» in the visits of /logs and the homes is the visit's LATEST registration, its exit's or else its entry's (`last_created_at`, migration 0191; owner 2026-12-15, «الفرز بالانشاء في الدخوليات خليه انشاء الدخول او الخروج»): the cell, the sort «تاريخ الانشاء» and the export cell. It was the ENTRY's only from 2026-11-11 («خل تاريخ الانشاء حسب الدخول وليس الدخول والخروج»), and the latest-registration version was first built on 2026-11-28 and taken back the same day; a saved link with `entry_created_at` still sorts. «المعدات في المشاريع» keeps the entry's registration («انشاء الدخول فقط»). Its hover is the shared `Tooltip`, not `title` («شي اسمه tips»), with the entry's registration time and, when closed, the exit's (`exit_created_at`).
- /logs opens sorted by «الانشاء», newest first, in both of its views (owner 2026-12-15, «خلي الفرز الافتراضي للدخوليات بالانشاء»): the log by the movement's registration (`created_at`, `logsListConfig`), the visits by the visit's latest registration (`last_created_at`, `adminVisitsListConfig`). The movement time and the entry time stay one press away in the sort. The homes' visits lists (`visitsListConfig`, `foremanVisitsListConfig`) keep the entry time first.
- Keep the name «الانشاء» (owner «لا خليه الانشاء» when offered «التسجيل»).
- `movement_visits.last_created_at` (0191, the later of the two registrations) stays in the view and is read by no screen: a sort by it was taken back the same day. Do not wire it again.
- Visits header sort (owner 2026-11-15, «الزيارات فقط»): a new column starts newest first, the next click flips (`visitHeaderSortDirection`). Every other list keeps the shared `DataTable` rule, ascending first.
- Chassis (owner 2026-11-15, «اضف الشاصي مكان اللوحة في حال مافي رقم لوحة، واضف البحث بالشاصي»): a unit without a plate shows its chassis, and the visits search matches it. The latest `movement_visits` is 0198 (0191 plus `equipment_chassis_number`).
- Duration words (owner 2026-10-31, «مدة الزيارة والانشاء خليهم human readable»; `formatVisitDuration`): the Afaqy forms («يومين», «ساعتين», «7 شهور», «سنتين»; from 11 «11 يوما»), a month 30 days, a year 365. «مدة الزيارة» and its export cell show the largest unit and the next one when not zero («3 ايام و5 ساعات», «سنة» alone); under a minute «اقل من دقيقة».
- Context tabs follow the `movements.read` scope (owner 2026-10-29, «برضه يكون خاضع للصلاحية»; `src/lib/logsTabs.ts`): `site` / `companies` get «المشاريع» only, `workshop` «الورشة» only, `all`, `own` or none the three (RLS limits `own`). A disallowed tab falls back to the first allowed; one tab hides the switch.
- The admin visits view filters by «وقت الدخول» and «وقت الخروج» separately (owner 2026-10-31, «سوي فلترين»); `exit_at` keeps closed visits only.
- «الفترة» (owner 2026-10-31, «اي دخول او اي خروج خلال هذي الفترة»): visits whose ENTRY or EXIT falls in the period; a visit inside across the whole period is NOT matched. It is not a column: `visitPeriodOrFilter` builds one PostgREST `or`, `visitColumnFilterKeys` keeps it out of `applyListFilters`, and the list, count and export share it. Only the admin log offers it, never the homes.
- «What moved in the month» is «السجلات» with the type and «وقت الحركة».
- Every list date filter (`DateRangeFilter`; owner 2026-10-31, «بدال اليوم، هذا الاسبوع، خليهم شهرين قبل») offers three whole-month presets, oldest first (month before last, last month, this month to today), labelled «Aug (8)» in both languages, then «فترة مخصصة». The chosen tab is a primary button through the opt-in `PRIMARY_ACTIVE_TRIGGER`; the default `Tabs` look is unchanged. A custom range is one load for one period (owner 2026-12-24, «حل مشاكل الدروبداون»): an edit reaches the list once both ends have been picked, or when both are cleared (`customRangeReady` in `src/lib/calendar.ts`); until then `DateRangeFilter` holds it in its pickers, and gives it when it unmounts (the filters dialog closing), so changing one end alone, or a lone «من» or «الى», still filters. A month preset applies at once.
- The shared `Select` (`src/components/ui/Select.tsx`) shows its picked value on ONE line with «…» in every field; only the open list wraps a long name onto more lines. The wrapping class sits outside `RadixSelect.ItemText`, because Radix copies ItemText's children into the closed trigger (owner 2026-12-24, «في المشاريع» on two lines in the equipment list).

## The export dialog

- No CSV: Excel or the PDF print page (owner 2026-11-15, «بدون CSV»; layout drawn and approved in Figma, «النصوص بجانب الايقونة مش تحت»).
- Caps (`src/lib/exportOptions.ts`): Excel 5,000 rows, PDF 500. Scope `current` keeps the search and filters; `all` drops them but keeps the view's context. The column choice is remembered per list and file type.
- The approved layout: two file-type radio cards (hidden with one type), «تحديد الكل» and «الاساسية فقط» (no «الغاء الكل»), ONE `Switch` «حسب البحث والفلاتر الحالية» for the scope, the cap warning («سيصدر 5,000 من 12,480 سجل.») above the footer.
- Left out of the owner's reference picture on purpose: a date range, a timezone, a scheduled email, a green button.
- «المحدد فقط ({count})» (owner 2026-12-14, the proposal `510:68934` of the supplier page): the OPTIONAL prop `selectedOnly` (`{ count, collectRows(maxRows) }`), passed by the supplier page alone (a test lists every file that passes it). Shown above the scope switch while rows are ticked, on at each opening, with «يصدر المعدات المحددة في القائمة فقط»; while on, the file holds the ticked rows only, the scope switch is off with «لا يطبق مع «المحدد فقط»» and the description and the footer count the ticked rows. Every other list is unchanged.

## The visits export: day columns and «المستخلص»

- Owner 2026-11-16 («اعمدة الايام لاخر شهر … كل يوم يكون فيه 10 اذا كانت المعدة حاضرة», then «اعمدة الايام تكون اخر الاعمدة, وابغاك تسوي المستخلص»). No migration.
- Excel only: the switch «اعمدة ايام الشهر والمستخلص», ON at every opening, with the last twelve months. Default month: a list date filter inside ONE month («الفترة», then «وقت الدخول», then «وقت الخروج»), else the PREVIOUS Saudi month.
- Three sheets: the visits (chosen columns, then «عدد الساعات», «عدد ايام الورشة», then days 1 to 31 LAST, never in the checklist); «المستخلص» (ONE ROW PER UNIT for the whole month across every project and the workshop, with «عدد ايام بدون تسجيل»); «الرموز» (legend and month).
- Saudi days. A project day is 10; the entry and exit days count. A Friday in a project is `F` with no hours (owner «الجمعة حط F»), so a 30-day month with four Fridays reads 260.
- `W` is any workshop day, Fridays too; `A` is «بدون تسجيل», no visit of either context. Same letters in both languages (owner «الورشة "W" بدون تسجيل "A"»). An unrecorded Friday is `A` (the agent's choice, told to the owner).
- Empty, not `A`: a day before the unit's first visit (the inquiry's rule), a future day, or on the visits sheet a day outside that row's visit.
- A day two visits share belongs to the one that STARTED LAST by `(entry_at, entry_id)`, so it counts once.
- Project rows carry their workshop days in the day columns only (owner «ضمّن ايام الورشة في تصدير المشاريع, فقط في اعمدة الايام»). `workshopParents` gives each workshop stay ONE project visit: the one started last at or before it, else the first after it; a workshop row keeps its own days. The month's visits plus the exported rows are the known visits.
- Counts come from the shown cells (`summarizeDayCells`); a visit with no day in the month has BLANK counts, not 0.
- The reader's RLS decides: without the workshop rows he gets project days only. The reader (`visitDayExportData.ts`) throws on failure, so the export fails rather than write wrong days.
- Light coloured day cells on all three sheets (owner «لون المربعات الساعات اخضر, الصيانة برتقالي بدون تسجيل احمر والجمعة مطفي, والوان فاتحة»): hours `DCFCE7`, `W` `FFEDD5`, `A` `FEE2E2`, `F` `E5E7EB` with grey text. Toned cells are not banded; empty days and counts stay plain.
- Trap: the header comment of `src/lib/visitDayExport.ts` still says Fridays are empty; the code writes `F`.

## The PO list export

- «حسب المعدات» (`PoUnitsList.tsx`) exports Excel only, for every reader of the page, through one `buildQuery({ scope, head })` for the table, the count and the file; columns in `src/lib/poUnitsExport.ts`. «حسب الاوامر» has no export.

## The supplier page export

- «استحقاقات وفواتير الموردين» (owner 2026-12-14, «مهمة زيادة, استخراج اكسل للفواتير» then «مبدئيا التصدير في فواتير الموردين»; the approved dialogs `510:67131` / `510:68433`; pushed, live since 2026-12-16 at the latest, nothing seen signed in): an outline sm «تصدير» at the end of the row of the search and the filters, on both tabs, for every reader of the page; the approved dialog, Excel only. One row per unit of the month over the page's own reader `supplier_dues_units` (0245, since stage 3 of the screens): «بانتظار الفوترة» the units on no supplier invoice, a month with no hours record («بدون ساعات») included with its state and empty hours and due, «المفوتر» the units on one (with the invoice's figures, repeated on each of its units). Scope «حسب البحث والفلاتر الحالية»: the search, the three multi-select filters (supplier, company, project) and the tab's chip (on «المفوتر» the payment chip, since stage 4); off = the whole month of the tab. The description reads «{tab}، {month} · N سجل». The readers (`countSupplierDues`, `fetchSupplierDuesExportPage`, `fetchSupplierDuesByMonthIds` in `src/lib/supplierInvoicesData.ts`) THROW on any failed read (the delivery mark and the sales invoice come with the row), so a failed load never writes a short file. With ticked rows on «بانتظار الفوترة» the dialog offers «المحدد فقط» (above), which reads the ticked rows again.
- Columns (`src/lib/supplierInvoicesExport.ts`), the drawing's groups and names: «المعدة والمشروع» — رقم المعدة*, اللوحة, النوع, المورد*, العميل, المشروع, رقم امر الشراء, الشهر*; «الساعات والمستحق» — الساعات (the supplier's figure: hours, or days for a day or week price), الاضافي, سعر الايجار (the PO line's price, the frozen one once invoiced), سعر الشهر (since stage 2 of the screens: the one-month price of 0244 the dues use, empty when the month follows its PO price), وحدة السعر, المستحق قبل الضريبة* (what the list shows: the basic alone while the additional amount is missing); «المتابعة» — الحالة («بانتظار الفوترة» only; «بدون ساعات» / «بدون امر شراء» for a month with no record; the ready state reads «بانتظار الفوترة» since 2026-12-15, owner «وجاهز للفوترة خليه بانتظار الفوترة»), فاتورة المبيعات, تاريخ التسليم (the Saudi day of the press), ملاحظة التشغيل (since stage 3: the hours record's note, else «ملاحظة بدون ساعات»); «فاتورة المورد» («المفوتر» only) — رقم فاتورة المورد*, تاريخ الفاتورة, المبلغ قبل الضريبة, الضريبة, الاجمالي, مبلغ الفاتورة الاجمالي; «السداد» («المفوتر» only, since stage 4 over migration 0246, 2026-12-15) — حالة السداد (the invoice's state: المتبقي للسداد / مسدد / معلّق عن السداد, «موقوف عن السداد» until 2026-12-15), تاريخ السداد (a day), ملاحظة الايقاف (the hold note; the drawing's «سبب الايقاف» is a note since the owner's «مبدئيا خليه موقوف عن السداد مع ملاحظة»). (* = basic, always written.) 18 and 26 columns, the drawing's. Amounts and figures are number cells; the two dates are day text (the writer's date cells carry a time). The rows follow the list's order, column sorts included (2026-12-15, `supplierDuesOrder`). File names `supplier-dues-waiting-YYYY-MM` / `supplier-dues-invoiced-YYYY-MM`; the column choice is remembered under those two ids. Tests: `tests/supplierPageStage1.test.cjs`, `tests/supplierDuesStage3.test.cjs`, `tests/supplierMonthPriceScreens.test.cjs`, `tests/supplierPaymentScreens.test.cjs`.

## The operating hours export

- «ساعات التشغيل» (owner 2026-12-16, «وفيه حاجة, تصدير اكسل للساعات»; local, nothing seen signed in): an outline sm «تصدير» at the end of the panel's chips row («الفلاتر ----- زر التصدير»), for every reader of the page (`sales.view`), shown once a project is chosen; the approved dialog, Excel only. Scopes, through the dialog's own switch (its labels are the shared ones; the dialog was not changed): on = the chosen project's units under the state chip (the project's name is passed as the dialog's narrowing term, the chip as one filter; the search does not filter the list), off («كل السجلات») = every project of the month, read project by project with the page's own reader `fetchHoursSlots` (`sales_card_month_slots`, four at a time) and the invoice numbers with `fetchHoursMonthInvoices` (200 months a read); every read throws, so a failed read never writes a short file. With ticked units the dialog offers «المحدد فقط» (the ticked units of the project, a hidden one included). The description reads «ساعات التشغيل، {month} · N سجل».
- Columns (`src/lib/operationsHoursExport.ts`), «المعدة والمشروع» — الشهر*, الشركة, المشروع, رقم المعدة*, اللوحة, ترقيم الشركة, النوع, المورد (the supplier's name, else the owner's label, as the row shows); «الساعات والمستحق» — الوحدة (ساعة / يوم by the card's price unit), الاساسي*, الاضافي (the stored figures, empty while the month has no record), الساعات القياسية (the row's effective standard hours), سعر العميل and وحدة السعر (the effective client price and its unit; empty for an unpriced unit), المستحق (the stored basic + additional due as the row shows it; empty with no record or no price), الحالة* (the row's status word; a held month adds « — » and the hold reason), رقم فاتورة المبيعات (invoiced months), ملاحظة (the record's note, else the note of a month with no hours). (* = basic, always written.) Numbers are number cells. File name «ساعات التشغيل YYYY-MM <project>»; the column choice is remembered under `operations-hours`. Test: `tests/operationsHoursExport.test.cjs`.

## The Excel export look

- Owner 2026-10-29, «اضف الوان، وformat as table», black chosen over four colours, for EVERY export (`src/lib/excelSheet.ts`): header `1F2937` with white bold text, banded rows `F3F4F6`, borders `D1D5DB`, autofilter, right-to-left sheet.
- Drawn with cell styles: SheetJS cannot write a real table, and the owner declined a new library for it.
- Show the owner a sample file before changing the export look again (owner: «قبل تعتمد ورني نسخة»).

## «سجل النشاط» (/activity)

- Owner 2026-11-02, «خلنا نسوي سجل تعديلات المعدات، يكون ضمن النشاط»; approved on /ui-kit (`ActivityMockup.tsx` stays for review). Hidden nav entry and a Settings card, gate `movements.activity`.
- `activity_log` (migration 0170): read-only `security_invoker` view, `movement_audit_logs` UNION ALL `equipment_audit_logs`; `id` is `m:<id>` / `e:<id>`, `source_id` is the tie-break after `created_at`. No policy of its own: each log's SELECT policy applies (`movements.activity`, and the reader's `movements.read` scope for movements).
- Since 0214 a deleted unit's audit rows keep `equipment_id` NULL; the page shows such a record without a link.
- Filters: kind, action, user («النظام» = no actor), movement context only for kind movement, «الحقل» only for kind equipment (`changed_fields` OVERLAPS, applied outside `applyListFilters`), time with the month presets.
- Old URL parameters `action`, `context` and `kind` are rewritten once into `filters` (`legacyActivityParams`); `q` and `page` keep their names.
- Action tones: green create, neutral update, red delete.
- A failed load is an `ErrorState` with retry, never an empty list.
- The owner EXCLUDED the «سجل التعديلات» card of the equipment detail page: do not add it. `tests/activityPage.test.cjs` reads this file for `activity_log` and «سجل التعديلات»; `tests/equipmentUnitPage.test.cjs` checks the card is absent.

## Not built, deferred, open

- Open point told to the owner: workshop days before a unit's first known project visit of the file appear on that next project's row (A167, October 2026, 25 days).
- The day export and the PO list export were not checked in a signed-in browser.
