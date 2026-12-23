# Quotations

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/quotations.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- «عروض الاسعار» (owner 2026-11-15 / 16, «نبغى نسوي صفحة عروض الاسعار»): a price list by equipment type for a CLIENT company, optional project; a printable PDF in three versions; a client's responsible persons give the quotation its «عناية».
- Migrations 0199, 0200, 0201, 0202 and 0204 are applied and the screens are in production; nothing is behind a flag. Migration 0285 («مسؤولو الاقسام») is applied to production (2026-12-23); its screens are committed on `main-home` (a3a1802e) and were not pushed that day.

## Owner rules in force

### The quotation

- A DOCUMENT ONLY: nothing links it to client POs, equipment cards or «اسعار المعدات». The existing sales pages were not touched for it («تحسينات المبيعات: خليها بعدين»).
- «مافيه كميات, انما تسعير النوع فقط»: a line is an equipment TYPE (once per quotation) with three optional prices excluding VAT, «يومي», «شهري», «النقل mob/demob», at least one set, and an optional note. NO quantity, NO total.
- Decided by the agent and told to the owner (2026-11-16): mob/demob is ONE amount per type; costs are per quotation; no weekly or hourly price; a client not in «الشركات» is added there first.
- Costs: each borne by the client or Al-Azani (stored as `borne_by = 'lessor'`; the UI says «على العزاني»). A new quotation starts with «الديزل» (client), «المعيشة (الاكل والسكن)» and «المواصلات» (Al-Azani; «المواصلات» added 2026-11-18); the user may rename or remove them.
- No states (2026-11-17, «طيب مايحتاج التصنيف او الدورة, شيلها», migration 0200): no draft, approval, client answer or stored expiry. A holder of `sales.manage` edits and deletes ANY quotation at any time.
- The number is issued at CREATION or copy and never changes. Shape (2026-11-17, «لاتشيل التاريخ بس خليها 3 خانات الاصفار», 0202): `QT-` + the Saudi YYYYMM of the creation + one global sequence padded to at least three digits that never restarts (`QT-202611001`, `QT-2026121000` past 999).
- A deleted number is NEVER reused: the sequence keeps the gap and `quotation_deletions` explains it.
- «صالح لغاية» is a plain date (the form proposes issue date + 30 days until the user changes it).
- «ساري» / «منتهي» (2026-11-17, «بادج ساري منتهي حسب الصلاحية») is DISPLAY ONLY on the list and the page: «منتهي» once the Saudi today is past «صالح لغاية» (its last day still «ساري»). Nothing stores, filters, sorts or locks by it; the PDF does not print it.
- The page has NO timeline («شيل سجل العرض»); the database keeps an event log no screen reads.
- «تكرار العرض» (2026-11-17) asks «هل انت متاكد من تكرار العرض؟» (his wording) first; the copy gets a new number, is dated today with the same validity in days, and its page opens.
- List (2026-11-17): the number is plain bold text, not a badge, with no date under it («خلي الرقم مش بادج»); the types show as the first three chips then «+N» with a tooltip naming the rest.
- Page (2026-11-17): the two dates sit in the header card, with no «انشاه» or «اخر تعديل» («وشيل انشاه واخر تعديل»); «التسعيرات» stands beside «التكاليف» and the two boxes share one height («خلي صندوق التكاليف نفس طول التسعيرات»); the screens keep the word «التكاليف».

### Terms

- Terms come from a TEMPLATE the owner manages and he CHOOSES among them per quotation. A term has NO title (2026-11-17, «شيل العنوان العربي والانجليزي في الشروط», 0201): one text in Arabic, one in English, an order, and «محدد تلقائيا في العرض الجديد».
- A quotation keeps COPIES of its terms: editing or deleting a template term never changes a saved quotation, and an edit never refreshes a stored copy on its own (the form offers «تحديث من القالب» on a copy whose text differs).
- In the form, terms marked «محدد تلقائيا» (`is_default`) are ticked only on a NEW quotation; an edit shows the stored copies (their own text) ticked and never re-ticks from the template.
- Access (2026-11-17, «خلي الوصول للشروط والاحكام من قائمة عروض السعر»): the list's «خيارات» menu links to Settings › «شروط عروض الاسعار», shown only to a user that page opens for.
- «اضافة شرط» in the form (2026-11-17) writes the term to the TEMPLATE at once (it stays even when the quotation is not saved) and ticks it here. A term of ONE quotation only is not built: it needs a database change.

### Responsible persons and «عناية» (2026-11-19, migration 0204)

- «ابغى خيار اضافة بيانات شخص مسؤول جديد … الاسم رقم التواصل الايميل»; «في قاعدة البيانات اضف اسناد الشركة والمشروع للشخص المسؤول, لكن الفلتر يكون حسب الشركة مبدئيا»: the projects of a person are stored, but the screens list a client's persons by the company alone.
- «لا خليهم منفصلين»: the company row's own single contact (`companies.contact_person` …) is NOT copied into the list and is not used by quotations.
- «الشركات فقط»: persons exist for clients only, not suppliers. A quotation without «عناية» is allowed.
- «في اضافة شخص مسؤول شيل المشاريع, خليها مرتبطة باختياره للمشروع»: the person form has no projects field; a person added from the quotation form takes the quotation's project (none = every project); an edit keeps the stored projects.
- A quotation keeps a COPY of the person's name, number and email: editing or deleting a person never changes a saved quotation.
- In the form, picking a person copies his CURRENT values; an untouched selection re-sends the stored copy; a stored copy whose person is gone stays selectable as «محفوظ في العرض» (`STORED_ATTENTION`); changing the client picks the new client's person only when he has exactly ONE.
- A NEW company has no persons section (no id yet). Persons are managed in the company edit form, the company details dialog (read-only without `companies_projects.edit`) and from the quotation form.
- «مسؤولو الاقسام» (2026-12-23, migration 0285, applied to production the same day on the owner's word «جرب 0285 واذا سليم طبقه»): «نبغى نضيف بيانات المسؤولين عن الاقسام: المشاريع, المشتريات, الحسابات», then «ليش مايكون: مسؤول الحسابات / + اضافة شخص مسؤول / مسؤول المشتريات وهكذا». ONE list (the same `company_contacts`) with an optional department per person (`projects` / `purchasing` / `accounts`, NULL = none); several persons per department.
- The section (`CompanyContactsSection`) shows four groups in this order: «مسؤول المشاريع», «مسؤول المشتريات», «مسؤول الحسابات», then «اخرون» (no department) only when it holds a person (`groupCompanyContacts` in `src/lib/companyContacts.ts`). Each of the three has its own «+ اضافة شخص مسؤول», which opens the person dialog set to that department with no field to pick (the dialog names it under its title); an empty department shows its heading and its button only, no empty-state box (read-only: «لا يوجد»). «اخرون» has no add button.
- The person dialog offers «القسم» («بدون قسم» or one of the three) on an EDIT, so a person moves between departments or to «اخرون», and when opened from the quotation form (optional, «بدون قسم» by default).
- «عناية» still lists ALL the client's persons; a person's department shows as a small neutral badge on the option and is searched with the name. The quotation's copy of «عناية» does not store the department.
- 0285 rehearsal before applying (2026-12-23, as the admin, rolled back): `save_company_contact` executable by authenticated and not by anon; the six-parameter version gone, one overload left; 0 persons before, none with a department. The old screens' call (six named parameters) adds a person with no department (name trimmed, email lower-cased); setting `accounts` stores it and the old call again on that person KEEPS it; `'  Purchasing '` becomes `purchasing`; a blank clears to NULL; a new person goes straight into `projects`, and two persons share one department. Refused, the person left unchanged: `invalid_department` (edit and new), `invalid_name`, `invalid_email`, `invalid_company`, `invalid_contact`. The column reads through the table; `delete_company_contact` works; a user without the keys gets `company_contacts_manage_required` and reads 0 rows. The applied file is identical to the committed one; db lint is clean.
- Production still holds ZERO persons (2026-12-23): no screen has saved a real person yet, with or without a department, so the section, the department dialog and the «عناية» badge are checked by tests and the rehearsal only, never by a real save from a screen.
- «طيب كيف بتكون الية اضافة ساعات العمل»: daily hours, days a month and monthly hours are fields of each quotation, 10 / 26 / 260 by default; the form fills monthly = daily × days until the user types it.

### The PDF (approved round by round 2026-11-17 to 2026-11-19, last «تمام اعتمد الان»)

- Three versions: «PDF عربي», «PDF انجليزي», «PDF عربي وانجليزي» («وخليط»). The English sheet is left to right, the other two right to left.
- «خلي التصميم بهوية الشركة»: the tokens `--brand-amber` and `--brand-charcoal` (`src/index.css`, sampled from the logo); never a hex in the component. The app's screens keep the neutral palette.
- Order: (1) header; (2) one line of number, issue date and «صالح لغاية», then the client box; (3) prices table and the VAT line; (4) «تكاليف اضافية» beside «ساعات العمل»; (5) notes, then terms; (6) the electronic-issue line.
- Header: the company's data at the START side («بيانات الشركة بتكون بدال بيانات العرض»), the title in the middle, the logo at the END side («غير مكان اللوقو حسب اللغة»).
- The title «عرض سعر» is 30 px bold in the charcoal over a short amber rule («كبر كلمة عرض سعر»); it is the ONLY bold text («قلل من البولد في ملف الPDF»): section titles, table heads, the type and names are medium, values regular.
- «خلي العميل في الصف لحاله»: the client alone in a box with a thin charcoal border and NO fill («الرمادي الخفيف مايظهر في الطباعة»); it shows the name and one row «عناية» / «الجوال» / «البريد الالكتروني» from the quotation's own copy, each only when set. The client's VAT and unified numbers are not printed.
- «شيل كلمة المشروع»: no project anywhere on the sheet; no «مقدم العرض» box.
- Tables: a 3 px amber top rule; heads in the charcoal with white text («خلي الاسود افتح»).
- The three price columns are CENTRED, head over amount («واضبط محاذاة الاعمدة»). A missing price prints «غير مسعر». The riyal sign stays at the left of the amount on every version.
- Under the prices: «الاسعار بالريال السعودي ولا تشمل ضريبة القيمة المضافة 15%.»
- «سمي التكاليف تكاليف اضافية» (PDF only). The hours table stands beside it («جدول جنب جدول التكاليف»).
- A default cost prints its English name on the English sheet and beside the Arabic one on the mixed sheet; a typed cost, notes, types and a client without an English name print as stored.
- «خلي الشروط العربية لحالها, وتحتها الشروط الانجليزية»: the mixed sheet prints the Arabic list, then the English list; the quotation PAGE shows each term with its English under it.
- The closing line: «هذا المستند صادر الكترونيا من نظام {company} ولا يحتاج توقيع او ختم.» and its English.
- On EVERY page, in a 12 mm bottom margin: «صفحة 1 من 2» at the start side and «اصدار الملف: <Saudi date and 12-hour time of this print>» at the end side, in the version's language. Drawn by CSS page-margin boxes (`quotationPageCss` in `src/lib/quotationPrint.ts`), which also keep the browser's own header and footer off.
- Firefox and Safari / iPhone print no page number or issue time (never a wrong one) and may add their own footer if «Headers and footers» is on (told to the owner).
- «شيل الحد الي اعلى واسفل الصفحة»: no bar at the top or bottom; A4 portrait, no side or top page margin.
- Address (2026-11-18, «خذ المدينة والحي والشارع فقط»): city, district and street only, labelled «العنوان»; no short address, building number or postal code.
- NOT on the sheet, on his word: signature or stamp («بدون توقيع وختم»), QR or verification page («وبدون qr»), version number or check code, «prepared by».
- «عروض الاسعار فقط»: the supplier PO sheet is unchanged by every quotation-PDF decision.
- The company data lives ONLY in `src/lib/companyProfile.ts` (`COMPANY_PROFILE`: no table, no settings page); an empty field is not printed. `InstallmentPrintSheet` also reads `COMPANY_PROFILE`, so a change of the company data changes the installment sheet as well.

## Database

| Object | Latest | Trap or rule |
| --- | --- | --- |
| `save_quotation(…10 params…, p_attention jsonb DEFAULT NULL, p_hours jsonb DEFAULT NULL)` | 0204 | The ten-parameter version is DROPPED (two overloads differing by trailing defaults cannot be told apart). |
| `copy_quotation`, `delete_quotation` | 0204 | Copy takes the STORED term copies, not the template. Delete archives to `quotation_deletions` first. |
| `next_quotation_number()` | 0202 | Pads with `GREATEST(3, char_length(...))`: plain `lpad(text, 3, '0')` CUTS a longer text. |
| `normalise_quotation_term_template()` | 0201 | Trims the two texts; a position of 0 or less becomes the last. |
| `quotation_list` view | 0204 | `security_invoker`; the 0204 columns are appended at the end. |
| `save_company_contact(p_id, p_company_id, p_name, p_contact_number DEFAULT NULL, p_email DEFAULT NULL, p_project_ids DEFAULT NULL, p_department text DEFAULT NULL)` | 0285 | The six-parameter 0204 version is DROPPED. `p_department`: SQL NULL KEEPS an edited person's department (none for a new one), so a screen that does not send it never clears it; a blank clears it; otherwise `projects` / `purchasing` / `accounts` (trimmed, any case); anything else `invalid_department`. The screens always send it (`''` = none). |
| `delete_company_contact` | 0204 | Gate `assert_company_contacts_manage()` (also of the save): `sales.manage` OR `companies_projects.edit`. |
| `company_contacts.department` | 0285 | `company_contacts_department_check`: NULL or one of the three. Added with no default: existing rows stay NULL and their `updated_at` unmoved. |

- Reads: `sales.view` (the persons also by `companies_projects.read` / `.edit`). The quotation tables, `quotation_deletions` and the person tables have NO write policy: only the functions above write.
- `quotation_term_templates` is written DIRECTLY under RLS by `sales.quotations.approve`. Since 0200 that key gates ONLY the terms template (label «المبيعات: قالب شروط عروض الاسعار»); the key keeps its old name `sales.quotations.approve`; it no longer approves anything. Held by the admin role, assignable to any role.
- `save_quotation` terms: copies named in `p_keep_term_ids` stay EXACTLY as stored (also one whose template row was deleted); other copies go; template rows not stood for by a kept copy are copied with the current text.
- `p_attention`: SQL NULL keeps the stored «عناية» (none on a new quotation; DROPPED when the client changes); an object with a name stores that copy (`contact_id` kept only while it is a person of this client); an object without a name, or JSON null, clears it. The screens always send it (an empty object clears).
- `p_hours`: SQL NULL or JSON null keeps the hours; an object of three JSON numbers sets them.
- `quotations.contact_id` has NO foreign key on purpose: an ON DELETE SET NULL would fire `updated_at` and move «اخر تعديل».
- `quotation_events`' CHECK still lists the six 0199 types; only `created` and `updated` are written.
- Tokens: `sales_manage_required`, `company_contacts_manage_required` (42501); the rest are 22023 and listed in `QUOTATION_FORM_MESSAGES` / `QUOTATION_FIELD_RULES` (`src/lib/quotations.ts`) and `src/lib/companyContacts.ts`. A person's `invalid_project` shows as a form message (no projects field); `invalid_department` (0285) is the «القسم» field's message.

## Not built, deferred, open

- Not built: sending by WhatsApp or email, attachments, a link to the client PO, screens for the event log or the deletion archive, a template seed (the owner writes his terms), filtering persons by project, a one-off «عناية» not in the list, persons for suppliers.
- Found 2026-12-06: `invalid_attention` / `invalid_hours` are mapped only in the form's field rules (`QUOTATION_FIELD_RULES`), not in `QUOTATION_FORM_MESSAGES`; `quotationErrorMessage` alone would show the generic «تعذر الحفظ».
- Found 2026-12-06: the PDF prints the number and the two dates in medium weight in the charcoal (`Fact strong`), against the 2026-11-17 weights decision that values are regular. Waits for the owner.
- Open, on the owner's word: the English company name. The logo and the address proof say «Al Azzani»; the sheets print «Abdullah Ahmed Al Azani Contracting Co.».
- Open, told to the owner and not changed: supplier PO numbers use `lpad(v_seq::text, 4, '0')` (0173 / 0190: `PO-`, `DRAFT-`, `CPO-`) and would repeat a number at the 10,000th.
- The Figma frames of the quotation SCREENS (`44:3132`, `45:4395`, `44:3766`, `44:3951`) still show the old states; redraw only on his word. The approved PDF frames: `55:6269` / `55:6381` / `55:6525`.
- Not checked in a signed-in browser (as of 2026-11-19): adding a term from the form, and the responsible-persons flows.

## Replaced

- 0199's states, admin approval, «رجوع للتعديل», client answer and draft reference `QD-####` (dropped by 0200): still met in the key name `sales.quotations.approve`, the `quotation_events` CHECK and `tests/quotations0199.test.cjs`.
- Four-digit `QT-YYYYMM####` numbers: converted by 0202; old numbers may remain in `quotation_deletions`.
- Term titles: dropped by 0201 after being folded into the text as its first line.
