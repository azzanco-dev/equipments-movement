# Suppliers and clients

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/parties.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- Suppliers are `lessors`, clients are `companies`. Optional official and contact fields on both, a bank and an IBAN on suppliers, a banks list with logos, a completeness ring, unsaved-changes marks, details dialogs and documents. Migrations 0175, 0177-0179, 0181-0183, all applied to production.
- A client's responsible persons (0204) are in `quotations.md`, with «مسؤولو الاقسام» (0285, 2026-12-23, applied to production the same day; production holds no person yet): a department per person (projects, purchasing, accounts or none), shown in the company edit form and the details dialog as one group per department, each with its own «+ اضافة شخص مسؤول». Banks are also used by installments (`installments.md`).
- A client's status «نشط» / «غير نشط» (0289, APPLIED on production 2026-12-24, the list NOT pushed): a stored column kept by the database from the movements, a column and a filter in the clients list. See Client status.

## Fields

- Owner 2026-11-03 / 2026-11-04 (EM-260, then «البنك والايبان»): every added field is OPTIONAL. Only the supplier's name is mandatory; a client needs both `name_ar` and `name_en`.
- `tax_number` (exactly 15 digits) and `commercial_register` (4 to 20 digits) are unique per table when set (`<table>_tax_number_unique`, `<table>_commercial_register_unique`). `short_address` is not unique.
- Supplier `contact_person` / `contact_number` stay free text with no check (since 0001): do not validate them, old numbers must keep saving. The client's have CHECKs (120 / 30). The one exception is the quick supplier of the movement form (see Quick Create supplier).
- `iban` is a Saudi IBAN, `^SA[0-9]{4}[0-9A-Z]{18}$`. `bank_name` is a foreign key to `banks(name)` (see Banks).
- Latest definition of the normalising triggers `normalise_lessor_fields` / `normalise_company_fields` is 0181: trim, blank to NULL, strip spaces and dashes from the two numbers, the IBAN (suppliers only) and the short address, upper-case the IBAN and the short address, lower-case the email. `src/lib/partyFields.ts` mirrors it (Arabic-Indic digits accepted); keep the two in step.
- «الرقم الوطني الموحد» (owner 2026-11-05, «حقل السجل التجاري يصير الرقم الوطني الموحّد»): the column stays `commercial_register` with its 4 to 20 digit check (the 10-digit number starting with 7 fits); every field label, message, placeholder and the PO PDF say «الرقم الوطني الموحد» / «Unified No.». The imports still accept the old CR headers.
- No city (owner 2026-11-05, «شيل المدينة, العنوان خليه العنوان الكامل»): 0181 dropped `city` from both tables after folding it into `address`. Do not bring a city back in any screen, import or the ring. The address is «العنوان الكامل».
- Short national address (owner 2026-11-05, «4 حروف و4 ارقام، فابغى حقل يكون مقسم»): eight one-character boxes like a one-time code, LTR, each empty box showing its character of «ABCD1234».
- «رقم العميل» (owner 2026-12-31, «تسوي حقل "رقم العميل" في العملاء», then «رقم واحد»): `companies.customer_number`, the client's ONE number in the accounting program, optional, first under «بيانات رسمية» in the form and the details. Migration `20261231130000_0315_company_customer_number.sql`, WRITTEN, NOT APPLIED. Trimmed and a blank stored as NULL (`normalise_company_customer_number`), at most 30 characters, unique as `upper(btrim(..))` (`companies_customer_number_unique`, shown under the field as «رقم العميل مستخدم لعميل اخر»). Written like the other fields, with `companies_projects.edit`. It is not in the list search (the placeholder names every searched column), the Excel import or export, or the completeness ring. The lead fills the numbers by SQL from the owner's list. «مطابقة الارصدة» matches by it (`receivables.md`).
- Before 0315 is applied, the clients list reads again without the column (`customerNumberColumnMissing` in `src/lib/partyFields.ts`); the form and the details then hide the field and a save never sends it. Tests: `tests/customerNumber0315.test.cjs`.
- The lists get NO column for these fields (owner: narrow tables); the client's status «الحالة» (Client status) is not one of them. The server search covers `tax_number` and `commercial_register` of both lists; the company selectors and projects keep `COMPANY_PROJECT_SEARCH_FIELDS`.
- The list rows select every saved field: an edit opened from a row must never save a missing field back as empty.
- A refused save maps the unique indexes, the CHECKs and `lessors_bank_name_fkey` to their field (`lessorSaveFieldErrors` / `companySaveFieldErrors` in `src/lib/lessorForm.ts` / `src/lib/companyForm.ts`).
- Excel imports of both (the supplier import is for `lessors.edit`) mark per row a bad shape, a tax or unified number already stored or repeated in the file, and for suppliers a name already stored or repeated; a bank must be one of the list and is written in the list's spelling.
- The supplier PO PDF prints the tax and unified numbers under the supplier's name when set (`SUPPLIER_PO_SELECT` embeds them).
- No RLS change: suppliers are written with `lessors.edit`, clients with `companies_projects.edit`.

## Client status «نشط» / «غير نشط» (0289)

- Owner 2026-12-23: «نبغى نفرق بين العميل النشط والغير نشط, راح تكون المعلومة مبنية حسب الحركة, اذا ماله حركة او اخر معدة عنده خرجت تصير حالته غير نشط, وهذي لازم تكون عمود في العملاء عشان مو كل مرة يستعلم على اخر حركة له». Plan and assumptions approved 2026-12-24 («افتراضاتك سليمة ابدا حالة العميل»).
- State: migration `20261224100000_0289_company_active_status.sql` is APPLIED on production since 2026-12-24 (owner «جرب وطبق 0289 0290 0291»), applied from the committed file in one transaction; the list is committed on `main-home` and NOT pushed. The lead's rolled-back rehearsal the same day: 34 clients active of 183 after the backfill; an entry turns an inactive client active and the exit of its only unit turns it back; two units, one out, still active; a deleted exit reopens it; a visit moved to another client by `admin_update_movement` flips both; «اضافة زيارة كاملة» changes nothing; a workshop stay nested in the visit keeps it active and the site exit during it ends it; `updated_at` unchanged in every case while an edit (even of the same values) still moves it; a direct change of the column and an insert with true refused (`company_status_read_only`); the two internal functions closed (42501); the refresh 0 for the admin, 1 after a forced drift, `company_status_refresh_denied` for a user without the key; 453 ms in all. After the apply: 34 of 183, no drift, no client's `updated_at` moved.
- The rule: a client is «نشط» while at least one unit's LATEST project (`site`) movement, by `(recorded_at, id)`, is an ENTRY of that client; «غير نشط» when it never had a project movement or its last unit left. Per client (all its projects together). A unit in the workshop while its project visit is still open keeps the client active. The exit of the last unit («للصيانة» or «انتهاء عمل») makes it inactive, and any new entry makes it active again. A sold or «منتهية» unit whose project visit is open counts. One SQL definition: `company_has_units_inside(uuid)`.
- Stored as `companies.has_units_inside boolean NOT NULL DEFAULT false`. The name says what it stores, so it is not read as a «موقوف» flag the way `is_active` is read on equipment. Nobody edits it. The AFTER trigger `entry_exit_logs_company_status` (insert, delete, and updates of the unit, type, context, time or company) recomputes, in ascending id, every client the change can touch, through the internal worker `sync_company_active_status`. The worker locks the client row `FOR NO KEY UPDATE`, reads in a later statement, and writes only on a change.
- A failed recompute never fails or delays a movement: it is caught and logged as a database WARNING. `refresh_company_active_status()` (key `companies_projects.edit`, else `company_status_refresh_denied`) recomputes every client and returns how many it corrected.
- «اخر تعديل» does not move for the status alone: `trg_companies_updated_at` runs `companies_touch_updated_at()`, which keeps `updated_at` when `has_units_inside` is the only change. Every other update sets `now()` as before.
- The guard `guard_company_active_status` refuses any other write of the column, and a new client inserted active, with `company_status_read_only` (42501). The form and the Excel import never send the column.
- Backfill inside the migration with «اخر تعديل» untouched: 34 active of 183 clients on 2026-12-24.
- The clients list (`CompaniesListScreen`, `CompaniesTable`, `src/lib/companyStatus.ts`): a column «الحالة» right after the name, with the shared `Badge` `size="sm"`: «نشط» in the info tone (blue; owner 2026-12-24, «نشط ازرق غير نشط رمادي», said of the receivables cards and kept the same here), «غير نشط» neutral, the reason as its title. «اخر تعديل» and the completeness ring stay at the end. The ONE filter of the list is «الحالة» (نشط / غير نشط, `eq` on the column, server-side); since 2026-12-27 it is a select in the toolbar's row beside the search («الحالة: الكل» / «نشط» / «غير نشط», `inlineFilters` of `DataListToolbar`, see `lists-and-exports.md`), so the list has no «الفلاتر» button (local, not pushed). `projectsListConfig` sets `filterFields: []` so it does not inherit it. The column is not sortable and not in the Excel export.
- Before 0289 is applied, the list read fails on the missing column (`companyStatusColumnMissing`, 42703). The screen then reads again without the column and hides the column and the filter, so the list works as before. Tests: `tests/companyActiveStatus0289.test.cjs`, `tests/companiesStatusList.test.cjs`.
- Later, after the receivables session finishes there: the same column in «المديونيات › العملاء».

## Quick Create supplier (0228, applied and live 2026-12-07)

- Owner 2026-12-07: «عند اضافة مورد جديد سريع, ضيف حقل الشخص المسؤول ورقم جواله, وخليهم الزاميين». The quick supplier dialog of the movement form (`QuickLessorDialog`, opened from the supplier selector of the quick equipment) asks for the name, «الشخص المسؤول» (`contact_person`) and «رقم جوال المسؤول» (`contact_number`), all three required, each message under its field (`quickLessorFormSchema`, `validateQuickLessorForm`, `quickLessorSaveFieldErrors` in `src/lib/lessorForm.ts`).
- The contact person is at most 120 characters. The mobile is the general phone rule, 7 to 15 digits with an optional leading `+`, after Arabic-Indic digits become Latin and spaces and dashes are dropped; the 05 / 10-digit rule was asked for the driver only.
- Migration 0228 re-creates `quick_create_lessor_by_name(p_name, p_contact_person DEFAULT NULL, p_contact_number DEFAULT NULL)` (the one-argument signature is dropped). When either contact argument is sent both are required, refused with `quick_lessor_contact_person_required` / `_too_long`, `quick_lessor_contact_number_required` / `_invalid`, and stored with the new supplier. A supplier found by name is returned unchanged (its contact fields are not overwritten). A call with the name only (the live site until the push) keeps the old rule; a later migration, after the push, should make the contact arguments mandatory.
- No table CHECK: the full supplier form and the Excel import keep their free-text contact fields. Tests: `tests/quickCreate0228.test.cjs`.
- Rollout done 2026-12-07: 0228 applied on its own and this part alone pushed to production as `b32a109` (see the Quick Create driver section of `movements.md`).

## Banks

- Owner 2026-11-05: «سوي قائمة للبنوك السعودية المعروفة, بحيث يكون اختيار منها, ويكون الاضافة او الحذف او التعديل من الاعدادات». Managed in Settings › «البنوك» (`/settings/banks`) with `lessors.edit`; there is no own key. Every signed-in user reads.
- `banks.name` is unique also as `lower(btrim(name))`; search reads `banks.name_search` (0178, generated). The seed names have no hamza.
- Three foreign keys reference `banks(name)` ON UPDATE CASCADE ON DELETE RESTRICT: `lessors_bank_name_fkey` (0177), `installment_financiers_bank_name_fkey` and `installment_contracts_bank_name_fkey` (0208). A rename follows everywhere; a bank in use cannot be deleted.
- A bank in use has «حذف» disabled with «البنك مستخدم ولا يمكن حذفه». Its use is counted from suppliers always and from financiers and contracts only for `installments.view` (`banksSelect`, `bankUsageCount` in `src/lib/banks.ts`); the foreign keys refuse anyway («لا يمكن حذف البنك لانه مستخدم.»).
- The page is wide tiles, not a table (owner 2026-11-23, approved in Figma, frames `124:6550`, `124:6994`, `124:6740` on «الاعدادات»): logo, name and a «...» menu with «تعديل» / «حذف»; no counts and no «اخر تعديل» on a tile; the pager only past 20.
- The bank menu of the supplier form opens upward (owner «خلي قائمة البنوك تظهر على فوق», `menuSide="top"`).

## Bank logos

- Owner 2026-11-05, approved on /ui-kit «شعارات البنوك». Files in `public/banks/`, taken with his OK from each bank's own site; SVGs checked free of scripts and outside links.
- A logo is matched by the bank's NAME without spaces (`BANK_LOGOS` in `src/lib/bankLogos.ts`). A bank added in Settings, or a renamed one, shows its initials. Keeping the logo through a rename was offered to the owner and not asked for: do not build it on your own.
- Alinma and SAIB are white logos and sit on the dark tile (`onDark`, `--logo-tile-dark`); the others on white in both themes.

## Completeness ring

- Owner 2026-11-05 («نهاية كل صف تضيف PROGRESS BAR درجة اكمال البيانات … احمر اصفر اخضر», then «اعتمد التعديلات هذي للشركات» for clients): the column «اكتمال البيانات» is LAST in both tables, AFTER «اخر تعديل», on his word.
- Red under 50 %, yellow from 50 %, green from 90 % (owner «خلي الاخضر عند 90»), in light shades (owner «خلي الالوان فاتحة»), the number in `--fg`.
- It counts the form fields only (10 for a supplier, 9 for a client: not «رقم العميل»), never documents. Computed from the row: not sortable, no query.

## Unsaved-changes marks

- Owner 2026-11-05 («لما يضاف تعديل جديد في احد الحقول, عطني شي يعلمني», then «ايش رايك تعلم لون على الحقل الي تعدل» and «خليه ازرق»), both forms.
- EDITING only: a new supplier or client shows no count or colour and closes without asking (owner «مايحتاج تسوي حق التعديلات في حال بسوي مستند جديد»).
- On edit: «تعديلات غير محفوظة: N» in the footer, the save button «حفظ التغييرات» disabled while nothing changed, a confirm before closing with unsaved changes, and each changed field light blue with a dot until saved or set back. An invalid field stays red.
- Document uploads never count as unsaved changes of the form.

## Details dialogs

- Read-only, open from the name and an eye button for EVERY reader; «تعديل» only for the edit key.
- Look approved by the owner on 2026-11-05 («حسن الdialog حق التفاصيل … خليها جمالي اكثر»): the avatar uses the sidebar's icon (Building2 supplier, Briefcase client, owner «ايقونة الشركات في السايدبار خليها هي في التفاصيل»); the client's English name on its own line under the Arabic one; an empty value reads «غير مسجل» in a lighter colour (owner «خليها لون افتح»).
- Both dialogs are `size="lg"` (owner «وسع dialog تفاصيل المورد»).

## Documents

- Owner 2026-11-07, approved on /ui-kit «مستندات الموردين والشركات» with «بدون تاريخ الانتهاء ماعلينا منهم وبدون تاريخ الرفع ومين رفعه», then «الاولى ونفذ». No expiry column; `uploaded_by` and `created_at` are stored but NEVER shown.
- At most 20 MB (owner 2026-12-31, «مستندات العملاء والموردين والسائقين وملف الحوالة زيدها الى 20 ميقا»; migration 0313, APPLIED on production 2026-12-31 on the owner's «جرب وطبق» after a rolled-back rehearsal; its screens are live since 2026-12-31 (owner «ارفع الحين»)), PDF / JPEG / PNG / WEBP. Until then the database keeps the 5 MB of 0183. 0313 moves the bucket and `party_documents_size_bytes_check`, which becomes a validated check again.
- Fixed types, ONE current file each per party (partial unique indexes; a replacement UPDATEs the row): commercial register, tax certificate, IBAN certificate (suppliers only), national address. Plus any number of `other` documents, each with a required name of at most 100.
- A file is saved the moment it is uploaded, apart from the form's save button (owner «الاولى»).
- A party with documents cannot be deleted (ON DELETE RESTRICT): «لا يمكن الحذف لان له مستندات مرفوعة: احذف المستندات اولا».
- Bucket `party-documents` is private; objects at `lessor/<id>/<file>` or `company/<id>/<file>`. Open only through a five-minute signed URL, never a public URL.
- RLS: read with `lessors.read` or `lessors.edit` (supplier), `companies_projects.read` or `companies_projects.edit` (client); write with the edit key.
- Storage policies use SECURITY DEFINER helpers (0182). Read: a row stores the path and the caller may read it, or the caller holds the edit key (Storage reads an object back on upload and removal). Upload: an existing party's folder and the edit key. Delete: the edit key and NO row stores the path. No update policy.
- Order that leaves no file without its row (`src/lib/partyDocumentsData.ts`): upload, then insert or update the row (remove the new file if refused), then remove the replaced file. Delete the row first, then its file.
- The trigger `enforce_party_document_row` locks the party and type of a row (`party_document_identity_locked`) and keeps the path inside the party's folder (`party_document_path_invalid`).
- Each type has its own icon and light colour (owner «واضف الوان وحياة», approved on /ui-kit): register blue, tax amber, IBAN green, national address violet, other teal.
- Edit forms end with the documents section (owner 2026-11-08, «ليش ماتضيف اضافة المستندات لdialog التعديل»), under «المستندات تحفظ مباشرة عند الرفع، بدون زر الحفظ.».
- Add forms only PICK files (owner 2026-11-08, «المورد ينحفظ, وبعده ترتفع الملفات مباشرة»): nothing touches Storage before the record exists. Save inserts the record, then uploads each file with progress and no closing meanwhile; cancelling with picked files asks first.
- A failed upload after creating never undoes the record: the details open naming the failed files (`createdDocumentsNotice`).

## Not built, deferred, open

- «السجل التجاري» is still the label of the document type (`partyDocCommercialRegister`) and of the 0175 column comments, while the field label is «الرقم الوطني الموحد». Not confirmed by the owner as intended.
- «بنك ستاندرد تشارترد» exists only in production's `banks` table (inserted by SQL on 2026-11-22, owner «نزله»). No migration has it, so a fresh database lacks it; its logo is in `public/banks/`.
- The document trigger tokens `party_document_identity_locked` and `party_document_path_invalid` have no message of their own: `partyDocumentErrorKey` shows the generic «تعذر حفظ المستند، حاول مرة اخرى».
- Keeping a bank's logo through a rename: offered, not asked for.

## Replaced

- `city` (0175) was dropped by 0181; migrations 0175 and 0179 still name it.
- The CR labels: still accepted as import headers.
