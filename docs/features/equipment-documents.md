# Equipment documents, list, add / edit pages, unit page and photos

Current state on 2026-12-06, from the owner's decisions of 2026-11-22 to 2026-11-30, checked against `HEAD` and migrations 0216 to 0221. Ownership, state, codes and types: `AGENTS.md`. Write a new decision under its section and correct the lines it changes; do not append a dated paragraph.

## Summary

- Live: 0216 to 0221 applied, screens pushed. Every screen was approved in Figma first; a change of look follows the same order.
- The form change of 2026-12-20 and its look of 2026-12-21 (below) are LIVE since 2026-12-21 (owner «وخلاص ارفع تعديلات المعدات»): 0264 rehearsed rolled back and applied, `main-home` = `main` pushed at `80a1b3f`, then, once Vercel reported the deploy finished, 0265 rehearsed rolled back (an unchanged update passes, adding a chassis passes, removing one and a complete insert without one are refused; 17 complete «رقم الهيكل» units held no chassis that day) and applied; nothing seen signed in.
- The second manufacturer and model of 2026-12-21 (below, migration 0269) are committed, NOT applied and NOT pushed: 0269 is purely additive and is applied before the push.

## Owner rules in force

### Documents

- 2026-11-26, «معدات الموردين مابتكون ضمن الي نرفع لها مستندات»: a «مالك اخر» unit (`external_supplier`) has no documents, no ring, no documents tab, is never counted missing; the database refuses its files. Takween, F and B have documents like Al-Azani.
- His final nine documents (2026-11-28, «اعتمد»; «بطاقة المبايعة» dropped), as seeded by 0216 with 0221 applied:

| # | Document (key) | Expiry | Needed by |
| --- | --- | --- | --- |
| 1 | الاستمارة او البطاقة الجمركية (`registration`) | Required for «استمارة», optional for «بطاقة جمركية» (0221) | Every unit; the file carries its kind `istimara` / `customs_card` |
| 2 | التامين (`insurance`) | Required | Every unit |
| 3 | شهادة الفحص الدوري (`periodic_inspection`) | Optional | Only while document 1 is a «استمارة» (also while no registration is uploaded) |
| 4 | بطاقة التشغيل (`operating_card`) | Optional | `registration_type = public_transport` («نقل عام») |
| 5 | شهادة ساسو (`saso`) | None (refused if given) | All except صهاريج |
| 6 | TUV المعدة (`tuv_equipment`) | Required | All except صهاريج |
| 7 | TUV الجنازير (`tuv_chains`) | Required | رافعات + بوم ترك («السطحات هي boom trucks») |
| 8 | TUV webbing sling (`tuv_webbing`) | Required | رافعات + بوم ترك |
| 9 | TUV shackle (`tuv_shackle`) | Required | رافعات only |

- An empty optional expiry never expires («ساري»). «قرب ينتهي» = 30 days or less. A unit of any asset status needs its documents (agent's choices, told to the owner, as is document 3's rule).
- The nine carry a `key` and are never deleted; more types may be added in Settings, `optional` included.
- 2026-11-28, «لاتسوي لها زر في الاعدادات, بس خليه كرابط»: `/settings/document-types` has no hub card and no link; it opens by its address.
- 2026-11-28, the 14 categories «على مستوى قاعدة البيانات فقط … مبدئيا المستندات فقط»: only the document rules read them; no other use without his word. Shown in English (2026-11-29).
- 2026-11-29: «مستندات اخرى» count in the overview's documents card and the tab's four counts; the red count on the tab stays the needed documents (expired plus missing).
- 2026-11-30, «خلاص الغ التاريخ الهجري»: the Hijri expiry input was built and cancelled. Never propose Hijri dates again unasked (`tests/customsCardExpiry0221.test.cjs` checks none is left).
- Documents are never edited from the add / edit form.

### List, form, unit page

- The list (2026-11-26 / 28): light colours only («الالوان الفاتحة مطلب»); from 1360 px the row is NOT a link (text selectable), a black button at its end opens it; no copy buttons («لالا شيله»), no icon in the code square. The state of a unit inside the workshop is its purpose ALONE («صيانة», «وقوف», «خارج الخدمة») and «في الورشة» only while the stay has no purpose yet, on every screen and in the update workbook (owner 2026-12-21, «يكفي الحالة واذا مافي حالة يكون in the workshop»; `equipmentStateText`); a state too long for its column wraps inside it, never over the owner beside it (his screenshot of the overlap; `STATE_WRAP` in `EquipmentListRows.tsx`, the state column 1fr).
- Documents cell: a dotted ring, one piece per NEEDED document, and «N منتهي» only («الحالة الوحيدة المهمة هي منتهي»).
- Filters beside the search, not in a dialog, without labels; «الحالة التشغيلية» empty means all; asset status defaults to «نشطة».
- Add / edit pages (2026-11-28) have no project and no expiry / last-maintenance fields: «المكان يجي من الحركات، والتواريخ من المستندات». The columns `registration_expiry`, `insurance_expiry`, `last_maintenance_date` stay, still in the Excel import; the unit page shows them only where filled.
- Add-page files go up after the unit is saved; a failed file never undoes the unit.
- Registration type (2026-11-29): «نقل خاص», «نقل عام», «اشغال عامة» (`heavy_equipment`, the value keeps its old name); every unit is «اشغال عامة» unless picked otherwise.
- Brand (2026-11-29, «عشان ماتتكرر الاسماء»): a select from `equipment_brands` with «اضافة شركة مصنعة جديدة» (the label changed 2026-12-20, the list and the column did not).
- The add / edit form, 2026-12-20 (owner, then «بدال استمارة وبطاقة جمركية, خليها رقم لوحة, رقم الهيكل» and «اعتمد الباقي»):
  - Labels only (columns and keys keep their names), on every screen through the shared keys, the search hints and the exports included: «الماركة» / «البراند» → «الشركة المصنعة», «الموديل» → «الطراز», «الشاصي» → «الهيكل» («رقم الهيكل»). The Excel import still reads the old headers (البراند, الماركة, الموديل, رقم الشاصي, الشاصي) and the raw column keys.
  - «التعريف» (was «طريقة التعريف») is «رقم لوحة» or «رقم الهيكل», stored as `numbering_status` `numbered` / `unnumbered` as before. «رقم لوحة»: the plate required, the chassis optional. «رقم الهيكل»: the chassis required (form, and the database once 0265 is applied); choosing it clears the plate. A unit that carries a plate opens as «رقم لوحة» whatever its stored numbering (22 quick-created units held a plate under `unnumbered` on 2026-12-20; the old form would have dropped their plate on save).
  - Two new optional fields (0264): «الرقم التسلسلي» (`serial_number`) and «رقم التسجيل - ساسو» (`saso_registration_number`), at most 60 characters, on the form, the unit page («نظرة عامة» facts), the Excel import (template columns) and the Excel update.
  - No «اختياري» on any label: a * marks a required field, the rest are optional. No description under a field («شيل الاوصاف اللي تحت الحقول»), the card's sub-title included; kept on his approval: the locked-code line (no `equipment.change_code`) and the «منتهية» / «مباعة» lines, plus the «not set up» line of an Afaqy link that cannot work. The plate's «الارقام مطلوبة، والاحرف اختيارية» line is hidden on this form only (`PlateNumberInput hideHint`); the movement form keeps it.
  - The QR field is hidden («مبدئيا شيل حقل QR»): the column and its values stay, a new unit still gets a generated value, the form no longer checks it.
  - The look of «التعريف» and the plate, 2026-12-21 (owner, option «ا» of three drawn in Figma on «المعدات», «مازال شكل اللوحة مو عاجبني واختيار التعريف — خليه شكل جمالي اكثر»): «التعريف» is two selectable cards on their own row (`RadioCard` / `RadioCardGroup` of the export dialog: an icon tile — RectangleEllipsis for «رقم لوحة», ScanBarcode for «رقم الهيكل» — the title and one line, «المعدة لها لوحة مرورية» / «بدون لوحة، تتعرف برقم الهيكل»; the chosen card has the black border and the light green tile). The plate is like the Saudi one (`PlateNumberInput look="real"`): the «السعودية K S A» strip at the start, then the letters and the digits, each with its Arabic above the English typed under it (placeholders «ح ب ا» / «١٢٣٤» over «ABJ» / «1234» in the placeholder colour), a 1.5 px `fg` border (`danger` when invalid), as wide as «رقم الهيكل» and beside it. The quick «معدة جديدة» of the movement form keeps the older look (`look` defaults to `classic`) until the owner says whether it changes too; the lists and the unit page show the plate their own way and did not change.
  - The equipment's own manufacturer and model, 2026-12-21 (owner «نبغى حقول اضافية في المواصفات, هل تتطابق ماركة المركبة مع ماركة المعدة؟ اذا نعم مايصير شي, اذا لا يفتح حقلين اضافيين», then «ابدا فيها بس لاتخليها الزامية»; a crane on a truck; then, the same day, «اضف انيميشن لظهور واختفاء الحقول», «الشركة المصنعة والطراز خليهم ثابتين لاتتغير تسمياتهم» and «خليهم ياخذون كامل العرض»): under «الشركة المصنعة», «الطراز» and «سنة الصنع», the yes / no question «هل تتطابق ماركة المركبة مع ماركة المعدة؟» at the card's full width (the shared `RadioGroup`, «نعم» / «لا», «نعم» by default, no hint line). «لا» opens «الشركة المصنعة للمعدة» (the same brands list, with «اضافة شركة مصنعة جديدة») and «طراز المعدة» (free text) under it, the two at the full width (two equal halves from `sm`, stacked on a phone); they slide open and shut the way the sidebar's sub-page tree does (grid rows 0fr → 1fr with the opacity, 200 ms ease-out, none under `prefers-reduced-motion`; `invisible` and `aria-hidden` while shut, so out of the tab order and from screen readers). «الشركة المصنعة» and «الطراز» never change their names, here or on the unit page. Both optional (no star, no rule). The answer is not stored: a unit opens on «لا» when either column has a value, so every existing unit reads «نعم»; saving on «نعم» stores NULL in both (a value typed before closing stays in the form and is not saved), and «لا» with both empty saves like «نعم». The unit page («نظرة عامة» facts) shows the pair after «الطراز» only when set; the Excel export (the update workbook's download) has the two columns after «الطراز», which the upload does not read. The Excel import, the update upload, the equipment list, the quick «معدة جديدة» of the movement form and the inquiry do not carry them (`tests/mountedBrandModel0269.test.cjs`).
  - Cards: «الهوية» (code and type; then «التعريف» on its own row; then the plate for «رقم لوحة» beside «رقم الهيكل»), «المواصفات» (الشركة المصنعة, الطراز, سنة الصنع, then the question and, on «لا», the equipment's pair, then الرقم التسلسلي, رقم التسجيل - ساسو, نوع التسجيل — «التسجيل خليه في المواصفات»), «الملكية والحالة», «التتبع» (the Afaqy unit only; the card is not shown without the tracker gate).
  - Existing units: 42 were `unnumbered` without a chassis on 2026-12-20 (20 with neither a plate nor a chassis, 38 of the 42 «مالك اخر»). Nothing changes for them until edited; the form then asks for the chassis, or for a plate under «رقم لوحة».
- Unit page tabs in this order (2026-11-29): «نظرة عامة», «الحركات» (visits log only), «المستندات», «الصور», «المشتريات والمبيعات».
- The «سجل التعديلات» card was excluded by the owner on 2026-11-02.
- 2026-12-15, «ليش صفحة المعدات تثقل على الكل؟», then «ايوه، ابدا فيه» and «طبقه» (migration 0248, applied that day by the lead): the numbers beside the choices of the list's «الحالة» select are head counts on the view `equipment_state_rows` (the 0195 state rule of `equipment_state(equipment)` word for word, computed for all units in one plan; columns `id`, `status`, `is_active`, `ownership_status`, `lessor_id`, `equipment_is_new`, `equipment_state`; read only, `security_invoker`). They were counts on `equipment` filtered by the computed field, which ran the state once per unit for each of the five counts: about 0.77 s of database work each, 7 s each in the browser when sent together, and every other user waited behind them. Now about 0.02 to 0.1 s each of database work (rehearsed: the state equal for all 849 units, as the admin and as a workshop-scope user). «الكل» still counts on `equipment`. A new filter of the list must exist as a column of the view under the same name, or the counts fail. The list's rows, the detail page, the inquiry and the exports keep the computed field. Still heavy: the list's own rows query when a state is picked (the computed field in its WHERE and in its exact count) (`tests/equipmentStateRows0248.test.cjs`, `tests/equipmentListStateCounts.test.cjs`).

### Photos

- 2026-11-29: photos on the unit page only, for every owner, «مالك اخر» included.
- «لا تكتب حد الصور الاقصى, شيل الاولى هي الرئيسية, 5 ميقا للصورة»: never write the maximum, never say the first photo becomes the main one; 5 MB a photo.
- «ماله داعي تضيف اسم الي رفع الصورة»: no uploader name under a photo or in the viewer; `uploaded_by` stays stored.

## Database

- Keys (unscoped, admin, assignable): `equipment.documents.view`, `equipment.documents.manage` (writes, the types), `equipment.photos.manage` (photos; reading needs `equipment.read`). Not `equipment.edit` on purpose: the purchasing and sales roles hold it.
- Documents are in `equipment_documents`, not on `equipment`, because `select_equipment` is `USING (true)`.
- `enforce_equipment_document_row`: the latest body is 0221 (0216, then 0217). It locks the unit, type and file after insert, sets `created_at := clock_timestamp()` (newest by `(created_at, id)` is current), and checks the path on INSERT only.
- `can_upload_equipment_document_object`: latest is 0217 (folder = code). Read and delete rules stay 0216.
- Storage: new objects at `<code as stored>/<uuid>.<ext>` (0217, owner «اعتمد الاقتراح الاول»); after a code change old files keep the old folder and nothing moves. Write order: upload, then the row (file removed if refused); delete the row, then the file.
- The views `equipment_document_requirements`, `_summary`, `_type_list` are security_invoker and return rows only for `equipment.documents.view`; `requiredDocumentTypes` (`src/lib/equipmentDocuments.ts`) only mirrors the requirements view.
- Types are written only by `save_equipment_document_type` / `delete_equipment_document_type` (manage key); delete refuses a keyed type (`document_type_system`) or one with files (`document_type_in_use`).
- Photos (0219, size from 0220): at most 10 a unit under the unit row lock (`equipment_photo_limit`), one cover; deleting the cover makes the oldest remaining one the cover.
- 0218: `registration_type` NOT NULL default `heavy_equipment`. `equipment.brand` is an FK to `equipment_brands(name)`, normalised to the list's spelling; an unknown brand (Excel included) is refused. Brands: insert with `equipment.create` or `.edit`, rename / delete with `settings.equipment_types` (no screen does). Since 0269 a brand is also kept from deletion by `equipment.mounted_brand`.
- Tokens map to messages in `equipmentDocumentErrorKey` and `equipmentPhotoErrorKey`.
- 0264: `equipment.serial_number`, `equipment.saso_registration_number` (nullable text, trimmed, 1 to 60 characters: `equipment_serial_number_check`, `equipment_saso_registration_number_check`); audited by the 0168 / 0214 trigger with no change; listed in the «سجل النشاط» field filter. `update_equipment_from_excel` re-created from 0163 with the two columns: an absent key keeps the stored value, a present blank clears it (the page sends the stored value when the uploaded sheet has no such column, so a workbook exported before 0264 clears nothing); new per-row codes `serial_number_too_long`, `saso_registration_number_too_long`, `equipment_chassis_required`.
- 0265: `enforce_equipment_chassis_required` (BEFORE INSERT / UPDATE OF plate, chassis, numbering, `master_data_complete`; trigger `trg_unnumbered_equipment_chassis_required`, named to fire after the 0074 / 0075 plate triggers): a complete unit with `numbering_status = 'unnumbered'` needs a chassis; checked on every insert (the add page, the Excel import: a row with neither a plate nor a chassis is refused) and on an update that really changes one of those four columns, so the old units still take other edits. Quick-created units (`master_data_complete = false`) are not checked; an Excel update turns a unit complete, so a quick-created unit with neither number is refused there. Token `equipment_chassis_required` (23514, DETAIL = code) → «رقم الهيكل مطلوب.» under the chassis field. Apply only after the new form is deployed (the live form saves «بدون لوحة» without a chassis). Tests: `tests/equipmentIdentification0264.test.cjs`.
- 0269: `equipment.mounted_brand` («الشركة المصنعة للمعدة») and `equipment.mounted_model` («طراز المعدة»), nullable text with no default (adding them writes no row and moves no `updated_at`). Named for the equipment MOUNTED on the vehicle: `brand` / `model` stay the unit's (the vehicle's when the two differ). `mounted_brand` follows the rule of `brand`: FK `equipment_mounted_brand_fkey` to `equipment_brands(name)` ON UPDATE CASCADE ON DELETE RESTRICT (a rename follows, a used brand cannot be deleted, an unknown one is refused), partial index `equipment_mounted_brand_idx`. The BEFORE INSERT / UPDATE OF the two columns trigger `normalise_equipment_mounted` trims both (blank = NULL) and writes the list's spelling of the brand for any case. `mounted_model` has no length limit, as `model`. The form writes the table directly (no RPC lists the columns); audited by the 0168 / 0214 trigger with no change; listed in the «سجل النشاط» field filter. Rehearsal steps in the migration header.

## Not built, deferred, open

- Documents barcode (QR), on his word only (2026-11-29, «بنكملها بعدين»): option C (files public to anyone who scans), the current file of each typed document only, «ناقص» reads «لا يوجد», the «الباركود» button last in the documents tab header. Drawn on «المعدات» from y 26300, NOT approved, nothing built.
- Barcode open points: his OK for the service role key in Vercel (server only) to sign links for anonymous viewers; a random 32-character token per unit (rotate / stop), scan log, rate limit, noindex, 5-minute links.
- Equipment dashboard (2026-11-22): drawn at `116:21120` on «المعدات», not built; «تقارير المعدات» is a Notion row with no scope from him.
- Excel date import broken (found 2026-11-22, `parseDate` in `src/lib/excel.ts` unchanged): real date cells, `15/12/2026` and `05/12/2026` are misread. Fix before anyone bulk-fills dates. In the Excel update a missing column was found to clear its field and a missing owner column to become `alazani` (not re-checked).
- «كرابط»: no link to `/settings/document-types` exists anywhere in `src/`; whether he meant a link from some screen is not confirmed.
- Every unit was `heavy_equipment` when checked: document 4 binds no unit until «نقل عام» is set.
- Another session has uncommitted work in `src/components/equipmentDocuments/*`, `src/lib/equipmentDocumentsData.ts`, `src/i18n/translations.ts` and `tests/equipmentDocumentsTab.test.cjs` as of 2026-12-06; this file describes the committed state.

## Replaced

- 0216's text puts objects at `<equipment id>/` (0217 replaced it); 0219's 10 MB photos (0220: 5 MB); the label «معدات ثقيلة» (Excel still accepts it).
