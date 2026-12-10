# Equipment Movement — Project Context

## Feature files

The details of each feature (the owner's decisions with their dates, migrations, functions, tokens, screens, tests and rollout order) live in `docs/features/`, one file per area; this file keeps the rules that apply to every task. Each feature file states the CURRENT state: it was rewritten on 2026-12-06 from the dated record and checked against the code, and its first lines say where the record is (`git show b000555:docs/features/<name>.md`). Two files are still the dated record, moved out of this file word for word that day: `purchasing-sales-cards.md` and `navigation.md`.

- Before changing a feature, read its file from the table below. Do not work from what an earlier session remembered.
- Where a feature file and a line of this file disagree, the feature file is the newer text.
- Record a new decision or a finished piece of work in the feature's file (add a file for a new area and list it here), not in this file. Write it under the section it belongs to and correct the lines it changes; do not append a dated paragraph. A line is added here only when it is a rule for every task.

| Work on | Read first | Main code |
| --- | --- | --- |
| Supplier POs, client POs, equipment cards, card pricing, card months, «المعدات في المشاريع» | `docs/features/purchasing-sales-cards.md` | `src/screens/purchasing/`, `src/screens/sales/`, `src/screens/operations/`, `src/components/purchasing/`, `src/components/sales/`, `src/lib/purchasing.ts`, `src/lib/purchasingData.ts`, `src/lib/sales.ts`, `src/lib/salesData.ts` |
| Quotations, their PDF, the terms template, a client's responsible persons | `docs/features/quotations.md` | `src/screens/sales/QuotationsListScreen.tsx`, `src/screens/sales/QuotationDetail.tsx`, `src/components/quotations/`, `src/components/companies/`, `src/lib/quotations.ts`, `src/lib/quotationsData.ts`, `src/lib/quotationPrint.ts`, `src/lib/companyProfile.ts` |
| Installments (contracts, payments, receipts, the WhatsApp reminder) | `docs/features/installments.md` | `src/screens/installments/`, `src/components/installments/`, `src/lib/installments.ts`, `src/lib/installmentsData.ts`, `src/lib/installmentPlan.ts`, `app/api/cron/installment-reminder/` |
| Roles and permissions, routing by permissions, foreman assignments | `docs/features/roles-and-assignments.md` | `src/lib/navPermissions.ts`, `src/lib/actionPermissions.ts`, `src/auth/PermissionsContext.tsx`, `src/components/roles/`, `src/components/assignments/`, `src/lib/foremanAssignments.ts` |
| The movement sequence, workshop stays nested in a project visit, «اضافة زيارة كاملة» | `docs/features/movements.md` | `app/api/movements/`, `src/components/movement/`, `src/lib/equipmentPresence.ts`, `src/lib/pastVisit.ts` |
| Suppliers and clients: fields, banks, bank logos, short address, documents | `docs/features/parties.md` | `src/components/parties/`, `src/components/banks/`, `src/lib/partyFields.ts`, `src/lib/partyDocuments.ts`, `src/lib/banks.ts`, `src/lib/bankLogos.ts` |
| The admin home | `docs/features/admin-home.md` | `src/screens/admin-home/`, `src/components/admin-home/`, `src/lib/adminHomeV2.ts`, `src/lib/adminHomeLinks.ts`, `src/lib/adminAttention.ts` |
| The inquiry page | `docs/features/inquiry.md` | `src/components/inquiry/`, `src/lib/inquiryYear.ts`, `src/lib/companyNumberSearch.ts` |
| The log and visits lists and their filters, the exports, «سجل النشاط» | `docs/features/lists-and-exports.md` | `src/lib/visitsList.ts`, `src/lib/logsTabs.ts`, `src/components/data-list/ExportDialog.tsx`, `src/lib/excelExport.ts`, `src/lib/visitDayGrid.ts`, `src/screens/ActivityScreen.tsx`, `src/lib/activityLog.ts` |
| The sidebar, the header and general search, the page trail and back, tab titles | `docs/features/navigation.md` | `src/components/Layout.tsx`, `src/lib/navGroups.ts`, `src/lib/navPermissions.ts`, `src/lib/pageTrail.ts`, `src/lib/backNavigation.ts`, `src/lib/pageTitle.ts`, `src/components/GlobalSearch.tsx` |
| Afaqy, WhatsApp notices, sign-out diagnostics, the daily backup | `docs/features/integrations.md` | `src/lib/server/afaqy.ts`, `app/api/afaqy/`, `src/lib/authDiagnostics.ts`, `.github/workflows/backup.yml` |
| Equipment documents and their expiry dates, the equipment list, the add / edit pages, the unit page and its «الصور» tab, equipment photos, brands, registration type | `docs/features/equipment-documents.md` | `src/screens/equipment/`, `src/screens/EquipmentDetail.tsx`, `src/components/equipment/`, `src/components/equipmentDocuments/`, `src/components/equipmentPhotos/`, `src/lib/equipmentDocuments.ts`, `src/lib/equipmentDocumentsData.ts`, `src/lib/equipmentFormDocuments.ts`, `src/lib/equipmentForm.ts`, `src/lib/equipmentFormData.ts`, `src/lib/equipmentPhotos.ts`, `src/lib/equipmentPhotosData.ts` |
| The identity-extraction page (a Settings page), its field rules and save refusals, publishing a driver and an ERPNext Employee / User | `docs/features/extracting.md` | `src/screens/Extracting.tsx`, `src/components/extracting/`, `src/lib/extracting/`, `app/api/extracting/`, `app/extracting/page.tsx` |
| Drawing or reviewing a design in Figma | `docs/features/figma.md` | the local skill `figma-draw` |

## Product and communication

- This is an Arabic-first equipment gate movement system. Reply to the product owner in Arabic unless they ask for another language.
- For all newly added Arabic UI copy, do not use alif with hamza or madda. Normalize `أ`, `إ`, and `آ` to plain `ا`. Existing Arabic copy will be normalized separately later; do not rewrite it as part of unrelated changes.
- Current scope is the operational foundation (phase 1): equipment, drivers, companies, projects, lessors/owners, users, site and workshop entry/exit movements, and movement photos. The report pages (`/reports/entries`, `/reports/entries/all`, `/reports/equipment`, `/reports/workshop`, the sidebar section «التقارير») were REMOVED on the owner's word on 2026-11-07 («شيل صفحات التقارير كلها»): no route, nav entry, screen or tab title, and a `/reports` URL renders the home like any unknown URL. The database side followed the same day (owner «3 و 4»): migration 0180 retires the key `reports.view` (its grants, then the catalogue row, like 0130's `map.view`) and drops the two functions only the pages called, `get_entry_report_summary` and `get_equipment_attention_report`; the roles page lost the three report warnings and its group `reports` (now holding `inquiry.view` alone) is labelled «الاستعلام» (`tests/retireReportsCity0180.test.cjs`). Mentions of the reports below are history.
- Workshop ENTRY is classified by purpose: `maintenance`, `parking` (standby) or `out_of_service` («خارج الخدمة», migration 0125). Only `classify_workshop_entry` writes it.
- Planned later phases: phase 2 links equipment to contractor POs and monthly timesheets; phase 3 links external-supplier equipment to purchasing (POs and rental accruals). Do not introduce contracts/POs, timesheets, sales, purchasing, accounting, notifications, charts, or other future modules unless explicitly requested.
- Purchasing (supplier POs), sales (client POs), equipment cards and their pricing, quotations and installments were each requested by the owner and are built. Their decisions and rules: `docs/features/purchasing-sales-cards.md`, `docs/features/quotations.md`, `docs/features/installments.md`.
- Explicitly requested so far, and limited to exactly this: charts on the admin home only (Recharts, loaded lazily through `src/components/charts/lazy.tsx`; light token shades with dark readable text, never saturated fills), and WhatsApp movement notices between the workshop and site foremen through UltraMsg (migration 0110). Notices are sent server-side only, from fixed templates, to a recipient resolved in the database; a failed send never delays or fails a movement; the gateway credentials are server environment variables.
- Also explicitly requested (2026-10-08): the Afaqy AVL tracking integration; no write endpoint of Afaqy is ever called. Details: `docs/features/integrations.md`.
- The roles and permissions system (migration 0126 onwards; the legacy `profiles.role` column is dropped since 0156), and how the sidebar, the shell, the page gates and the in-screen actions follow the permissions: `docs/features/roles-and-assignments.md`.
- UI naming (owner decision 2026-10-03): the `site` movement context is called «المشاريع / مشروع» ("Projects / project") everywhere in the UI, including the WhatsApp notices. Database values, keys and code identifiers keep `site`.
- Preserve existing behavior and make incremental changes. Do not rebuild working features merely to match a preferred architecture.
- The improvement plan and task status are tracked in Notion (page "Equipment Movement", database "مهام المشروع"). When a tracked task is completed, update its status there.

## Architecture

- Next.js 15 App Router with React 18 and TypeScript.
- `app/[[...path]]/page.tsx` hosts the current client application; route selection is handled in `src/App.tsx` while modules are migrated incrementally.
- UI screens live in `src/screens`; reusable controls live in `src/components`; domain types and helpers live in `src/lib`.
- Supabase provides PostgreSQL, Auth, Storage, RLS, database functions, and migrations.
- Supabase migrations in `supabase/migrations` are the database source of truth. Never edit an already-applied migration to change production behavior; add a new timestamped migration.
- Movement creation and movement-photo mutations use the Next.js API routes in `app/api/movements`. The API forwards the signed-in user's bearer token, so Supabase RLS remains authoritative.
- Never expose service-role credentials or secrets to client code. Never commit `.env` values.

## Authorization and database integrity

- Roles are `admin`, `supervisor`, `workshop`, `assistant_workshop_manager`, `workshop_manager`, and `monitor`; preserve the reviewed permission model for each movement context.
  - `admin`: full access to master data, users, reports, and settings.
  - `supervisor`: site movements for their assigned companies.
  - `workshop`: the limited workshop movement form.
  - `assistant_workshop_manager` / `workshop_manager`: workshop movements plus workshop classification and management views. Since 2026-10-11 (owner decision, wave 21) they READ every movement and visit, projects and workshop: their home's movements card is the admin log embedded (`LogsScreen`: context tabs المشاريع / الورشة / الكل opening on الورشة, the admin filter dialog, the visits/log views and their Excel export), gated by `homeMovementsScope` in `src/lib/homeScope.ts` (an unknown role falls back to the narrowest list). They still record and classify workshop movements only. All workshop roles already read both contexts in RLS (`select_entry_exit_logs` / `can_access_movement`, migration 0098); the plain `workshop` home stays workshop-only. The admin reports (`/reports/*`) stay admin-only.
  - `monitor`: read-only dashboard, logs, and movement details.
- Company assignment (owner decision 2026-10-22, migrations 0143–0145): the companies linked to a user on his page («الشركات المسؤول عنها», `profile_companies`, 0058; the field is offered for foremen — since roles stage 3, every role that records project movements but the admin) filter ONLY the company and project selectors of the movement entry form — `useMovementFormOptions` adds `.in('id', ids)` to the companies and reads the projects through the `company_projects!inner` embed for those companies, server side; a user without links gets every company and project. They restrict no read and no write: 0143/0144 scoped RLS by them and the owner had it undone the same day («رجع كل شي اول»), which 0145 did verbatim. Do not reintroduce RLS scoping by `profile_companies` without his explicit request.
- Foreman assignments by company and project (`profile_projects`, migration 0176) and their own Settings page with the key `users.assignments` (migration 0212): `docs/features/roles-and-assignments.md`.
- Client-side role routing must fail closed: an unknown or missing role must never receive the admin interface.
- Roles are assigned only by trusted server paths (admin Edge Functions or admin-only database functions), never from user-editable signup metadata.
- Critical rules must be enforced in PostgreSQL/RLS, not only in React or API validation.
- Do not weaken `entry_exit_logs`, `entry_exit_photos`, Storage, drivers, or master-data RLS.
- Do not expose raw PostgreSQL or Supabase errors to users. Map known errors to safe, understandable UI messages.
- Views that expose protected data must use `security_invoker = true` unless a reviewed, narrowly-scoped `SECURITY DEFINER` function is required.
- Every new editable table carries `updated_at timestamptz NOT NULL DEFAULT now()` with the `update_updated_at()` BEFORE UPDATE trigger (owner rule 2026-10-22). When a change of child rows counts as a change of the parent document (a PO and its lines), a child trigger moves the parent's `updated_at` too. Append-only logs and audits (`supplier_po_events`, `equipment_code_changes`, `role_changes`, `movement_driver_changes`, `movement_notices`, `movement_audit_logs`) and pure link / counter tables keep `created_at` only.
- For `SECURITY DEFINER` functions: set a fixed `search_path`, revoke public/anon execution, grant only the required authenticated role, and validate `auth.uid()`/role as appropriate.

## Movement invariants

- Since migrations 0195 / 0196 (owner 2026-11-14) each movement context alternates on its own (`site`: ENTRY / EXIT; `workshop`: ENTRY / EXIT, ordered by `(recorded_at, id)`): a project visit stays open until work is completed and a workshop visit may be nested inside it. This SUPERSEDES the bullets below wherever they say ONE chain per equipment across both contexts, that a unit inside a site cannot enter the workshop until its site exit exists, and that an EXIT takes the context of the latest entry (0155). The full rule, its tokens, the equipment state, the notices and «اضافة زيارة كاملة» (migration 0197) are in `docs/features/movements.md`: read it before touching the movement sequence, the movement form, the notices or the visits.
- Valid sequence per equipment is strictly `ENTRY → EXIT → ENTRY → EXIT`. Since migration 0043 it is ONE chain per equipment across both movement contexts (`site` and `workshop`): a unit inside a site cannot enter the workshop until its site exit exists. An EXIT closes an ENTRY of its own context: since migration 0155 (owner 2026-10-28, EM-210, «سياق الخروج حسب سياق الدخول») `enforce_movement_sequence` sets every EXIT's `movement_context` to the context of the entry it closes, before the per-context checks (a caller without that context's create key keeps `exit_equipment_in_workshop` / `exit_equipment_on_site`); the 0108 admin cross-context exit is gone (a read-only count on 2026-10-28 found none stored), and `movements.exit_cross_context` now only exempts a site exit from the foreman-owner rule and widens the exit list.
- Every function that reads or changes the chain serialises on the sequence trigger's advisory key, `hashtextextended(equipment_id::text, 0)`, taking the row lock first when it locks a movement row.
- Reject `ENTRY → ENTRY`, `EXIT → EXIT`, and `EXIT` without a preceding valid `ENTRY`.
- Ordering is deterministic by `(recorded_at, id)`, including historical insertion and identical timestamps.
- Preserve per-equipment concurrency protection; do not replace database locking with frontend state.
- Site ENTRY requires equipment, independent company and project selections, a driver, and an actual movement date. The driver is mandatory again since 2026-10-05 (owner decision; it was optional from 2026-09-23, migration 0103): enforced by the form and the API, and by a BEFORE INSERT trigger once migration 0120 is applied. The admin Excel import is exempt, and driverless entries recorded while it was optional keep `driver_id` and `driver_name` NULL. The UI selects the date only and applies the current local time internally when saving. `company_projects` remains for future use and must not restrict current ENTRY creation. Workshop ENTRY/EXIT uses the limited workshop form and requires equipment plus at least one selected photo; it does not require company, project, or driver.
- A site EXIT requires its purpose, `exit_purpose` = `maintenance` (للصيانة) or `work_completed` (انتهاء عمل) (migrations 0111 and 0115): enforced by the API, the form and a BEFORE INSERT trigger. The admin Excel import is exempt and stores NULL; entries and workshop rows never carry a purpose; rows recorded before 0111 stay NULL and display a dash.
- EXIT inherits company, project, and contractor equipment code from the corresponding latest valid ENTRY. Site EXIT uses the latest current driver after any auditable driver changes made during the open visit.
- Store `driver_id` plus the `driver_name` snapshot. Legacy rows with only `driver_name` must keep displaying correctly. Display rule since 2026-10-11 (migration 0124): when a movement or driver change is linked to a driver record, screens and exports show the record's CURRENT `full_name` (`driver_full_name` on `movement_log_search` / `movement_visits`, `displayDriverName()` in `src/lib/driverDisplayName.ts`); the snapshot is only the fallback for id-less legacy rows and is never rewritten.
- Keep the original entry driver immutable, except for the admin's in-place correction below. Driver changes during an open site visit are append-only records; multiple changes are supported and closed visits reject further changes. Correction (owner 2026-10-31, migration 0166, «ليش مايكون تعديل السائق من خانة تعديل الحركة للادمن يغير السائق مباشرة» / «لو حركة فيه 3 سائقين … ابغى اغير السائق الثاني»; first need: deleting a duplicate driver was refused because the entry and the change still referenced him): `admin_correct_visit_driver(entry, change | NULL, driver)` (`movements.edit_delete`, entry row lock then the sequence advisory key) replaces ONE link of a visit's driver chain — the entry driver or one change's new driver — the next change then starts from it, a change from a driver to the same driver is deleted, and a closed visit's exit follows the new last driver when it carried the old one; the entry / exit updates are audited by the movement audit trigger, a change-row correction writes a `driver_change` row to `movement_audit_logs`. In the UI the driver history card shows «سائق الدخول» and every change with «تصحيح» for that key (`DriverCorrectionDialog`, `src/lib/driverCorrection.ts`), and the admin edit dialog corrects an entry's driver through it (`movementDriverEditMode`: `driver_change` = the open visit's current driver, `entry` = a closed visit's entry driver; an EXIT still corrects its own `driver_id` through `admin_update_movement`). «تغيير السائق» stays the append-only swap. Tests: `tests/driverCorrection0166.test.cjs`.
- `registration_method`, `odometer_reading`, and legacy `photo_url` remain in the database for compatibility, but registration method and odometer are not part of the current movement UI.
- After movement creation succeeds, navigate to `/movements/:id`. A movement must never be submitted twice because a later photo upload failed.

## Movement photos

- New photos use `entry_exit_photos`; keep legacy `entry_exit_logs.photo_url` readable.
- Maximum 3 photos per movement, maximum 10 MB per image, JPEG/PNG/WEBP.
- The max-three rule must remain concurrency-safe and scoped per movement.
- Photo RLS and Storage access follow access to the parent movement. Uploader/admin deletion rules must remain enforced server-side.
- Storage upload is not atomic with PostgreSQL. If the movement is saved but photos fail, report partial success and allow photo management against the saved movement.
- Use stable image containers and `object-contain`; do not crop operational evidence photos.

## Drivers and Quick Create

- Driver master fields: `full_name`, `id_number`, `mobile_number`, `nationality`, `employment_type`, `job_title`, `employee_number`.
- «الرقم الوظيفي» (`drivers.employee_number`, migration 0131, owner request 2026-10-14, EM-237) is optional, trimmed with a blank stored as NULL by the trigger `normalise_driver_employee_number`, at most 30 characters, and unique as `upper(btrim(employee_number))` (`drivers_employee_number_unique`); it appears in the driver form, the driver detail, the drivers list (column, server-side search, filter and sort) and the drivers Excel import (column `employee_number` or «الرقم الوظيفي», duplicates reported per row); Quick Create does not set it and the driver selectors do not search it.
- Only `full_name` is mandatory for a complete driver record. Quick Create intentionally requires `full_name` and `mobile_number`.
- Nationality and employment type values are controlled by database checks; update frontend lists and database constraints together.
- Employment type «مورد خارجي» (migration 0119) marks drivers of external-supplier equipment: `quick_create_driver` sets it in the database when the selected equipment's owner is `external_supplier`, and the drivers list hides it by default (a visible, removable default filter that keeps drivers with no employment type). Driver selectors never hide these drivers.
- Quick Create creates real relational records and auto-selects them. Keep its database functions narrowly scoped; it must not grant supervisors unrestricted master-data CRUD.
- Duplicate checks use driver mobile/ID, equipment plate number, and lessor name/mobile as appropriate.

## Suppliers and clients

- The official, contact and bank fields of suppliers (`lessors`) and clients (`companies`), the banks list and logos, the short national address, the completeness ring, the unsaved-changes marks, the details dialogs and the documents: `docs/features/parties.md`.

## Equipment ownership

- `ownership_status` is presented as “Owner”: Al-Azani, Takween, third-party F, third-party B, or Other Owner (`external_supplier`).
- Ownership state is derived, not independently edited: Al-Azani is owned; every other classification is rented.
- The external supplier selector appears only for Other Owner and is optional. Every other owner choice clears `lessor_id`.
- Equipment code prefixes suggest classification in the UI: `A` → Al-Azani, `TK` → Takween, `F` → third-party F, `B` → third-party B, otherwise external supplier. Database fields remain the source of truth.
- Asset status `equipment.status` is `active`, `sold` or (migration 0163) `rental_ended` («منتهية»); migration 0125 retired `scrapped` and `rented_out`; the fleet predicate is `is_active AND status = 'active'`. «منتهية» (owner 2026-10-29, «263 في اسطول الموردين، 241 في داخل المشاريع … كيف نخلي 263 هو نفسه 241»): a «مالك اخر» unit whose rental ended — for `external_supplier` ONLY (`equipment_rental_ended_external_check`); like any non-active status it forces `is_active = false` (0102 `equipment_status_sync`), so it leaves every fleet figure and report. It is set AUTOMATICALLY when the unit's latest movement becomes an EXIT from a project (any purpose: «غالبا معدات الموردين ماتدخل الورشة حقنا») and cleared (back to `active`, `is_active = true`) when its latest movement becomes any ENTRY (`sync_equipment_rental_status` from the AFTER trigger `equipment_rental_lifecycle` on insert, delete and a change of type / context / time / unit; it leaves sold and deactivated rows alone). The entry searches (`search_entry_equipment`, `search_workshop_equipment` for an entry) offer «منتهية» units («ممكن ترجع»). It is also set or cleared by hand by whoever holds `equipment.edit` (the form offers it only for «مالك اخر» through `equipmentStatusesFor`, with its own hint; the Excel update accepts «منتهية» / `rental_ended`), never while the unit is inside a project or the workshop (`equipment_inside_cannot_end`). The backfill turned every active supplier unit whose latest movement was a project exit into «منتهية» («حول ال 22»). Screens show «منتهية» in grey instead of the derived «متاحة» (`EquipmentStateBadge` `assetStatus`: equipment list, detail, inquiry). Tests: `tests/rentalEnded0163.test.cjs`.
- Equipment state («الحالة», wave 20, migration 0125) is DERIVED, never stored or edited: from the unit's latest movement across both contexts (`(recorded_at, id)` order), site ENTRY = `working`, any EXIT = `available`, workshop ENTRY = its purpose (`maintenance` / `parking` / `out_of_service`) or `unclassified`, no movement = `available`. The one SQL definition is `equipment_state_from_movement()`, served as `admin_equipment_state.equipment_state` and as the PostgREST computed field `equipment_state(equipment)` (list, detail, update workbook); `src/lib/equipmentState.ts` mirrors it for the inquiry, which reads `get_last_movement`. The «جديدة» mark (`is_new`) is separate from the state: since migration 0129 (owner decision 2026-10-14, EM-236) it means the equipment row was CREATED within the last 7 days (`created_at >= now() - equipment_new_window()`, the window defined once in SQL; `EQUIPMENT_NEW_DAYS` / `isEquipmentNew()` mirror it for the inquiry), served as `admin_equipment_state.is_new` and the computed field `equipment_is_new(equipment)`, which the equipment list also filters server-side («جديدة» yes/no). It no longer means "no movement yet". The equipment list's owner filter is a multi-select (`in`, EM-235). The manual `equipment.operational_status` is retired: not shown, imported or written by the database (the column and `entry_exit_logs.previous_operational_status` stay unused); an import file that still carries it is accepted with a per-row note.
- The flag `equipment.master_data_complete` is retired from the UI (owner decision 2026-10-14, EM-236): no «بيانات غير مكتملة» badge, no filter, the admin form no longer sends it. The column stays in the database (default `true`; the quick-create functions still set it to `false`) like `operational_status`; do not reintroduce it in screens. Generated internal codes are short (`U001`, `U002`, ...), unique, and database-generated: since migration 0171 (owner 2026-11-03, «التسلسل يبدا من اخر شي, مش من تحت») `next_short_equipment_code()` gives one above the greatest U-number among the current codes AND the previous codes of `equipment_code_changes` (a renamed unit's numbers stay taken), serialised on an advisory lock; the 0040 sequence `equipment_short_code_seq`, which knew only the codes it had handed out, is dropped (`tests/shortCode0171.test.cjs`).

## Equipment code history

- Every change of `equipment.code` is recorded automatically in the append-only `equipment_code_changes` table (who, when, optional reason; migration 0114). The admin form changes a code through `admin_change_equipment_code`, which carries the reason; other paths (Excel update) are recorded with no reason.
- A previous code of one unit cannot be given to another unit (`equipment_code_previously_used`); a unit may get its own previous code back. Codes are compared as `upper(btrim(code))`.
- Equipment searches (the movement form RPCs, the inquiry suggestions, the equipment list) also match previous codes and mark such results «رقم سابق»; the detail and inquiry pages list «ارقام سابقة».

## Users and notices

- A user's mobile number lives in `profile_contacts` (migration 0113), readable only by an admin and by the user; it is written only by `admin_set_user_mobile`. Never add it to `profiles` or `profile_names`.
- WhatsApp movement notices (UltraMsg) and the automatic sign-out diagnostics (EM-174): `docs/features/integrations.md`. The notices of a workshop stay nested in a project visit (migration 0196): `docs/features/movements.md`.

## Backups

- The daily backup to the company Google Drive (`.github/workflows/backup.yml`), its rules and the restore steps: `docs/features/integrations.md`. Never add an artifact, a cache, `set -x`, a file listing, a `pull_request` trigger or an `rclone sync` / `move` / `purge` to that workflow.

## Equipment types

- Equipment types are controlled by the `equipment_types` master table and managed by admins under Settings.
- The master record has one user-facing field, `name`; existing `equipment.type` remains the stored value and is protected by a foreign key to that master list.
- Equipment forms use server-side searchable type selection limited to 20 results. Equipment Excel imports must reference an existing type.
- Settings supports manual type management and Excel import with one equipment-type name column. Types referenced by equipment cannot be deleted.

## Unified list architecture

- Major lists use the shared system in `src/components/data-list` and module configs in `src/lib/listConfigs.ts`.
- Persist search, filters, sort, direction, page, and page size in the URL where practical so Back restores list state.
- Search, filtering, sorting, and pagination for potentially large tables are server-side. Never load a full table merely to filter or sort in the browser.
- Standard page sizes are `20, 50, 100, 200, 350, 500`; default is 20.
- Filter fields and operators are allowlisted per module. Do not expose arbitrary database columns.
- Relational dropdowns use `AsyncSearchSelect`: first/best 20 results, server-side search, about 300 ms debounce, no load-more or infinite scroll.
- Option loaders must throw on a failed query (use `unwrapRows` from `src/lib/supabaseResult.ts`) so the control shows its load error instead of "no results".
- Select only fields needed by the list or selector; avoid `select('*')` for large list queries.
- Detail pages show only 10–20 recent child records plus a “View All” route; do not embed a full DataList in details.
- Review query plans and add focused indexes in a new migration when adding common search/filter/sort paths.
- The log and visits lists (the supplier filter and `FilterField.visibleWhen`, «الانشاء», the duration words, the tabs by `movements.read` scope, the period filters and the month presets) and «سجل النشاط» (/activity): `docs/features/lists-and-exports.md`.

## UI conventions

- Arabic/RTL first, responsive, mobile-friendly, shadcn-style.
- Navigation is a real link (owner 2026-10-25, «click يمين … new tab او ctrl»): anything that opens a page renders `AppLink` (`src/components/ui/AppLink.tsx`, an `<a href>` that navigates on the client on a plain left click only; wrap it as `<Button asChild>` for a button look) — the sidebar and the drawer (`NavControl` in `Layout.tsx`; a parent that only expands stays a button), the purchasing «تفاصيل», SPO pill and «انتقل للحركة». A clickable `DataTable` row passes `rowHref` (with `rowLinkColumn` when the first column is not the identity): Ctrl / Cmd / Shift / middle clicks open the page in a new tab and that cell is a real link for right click › new tab. Actions that do not open a page (save, delete, open a dialog) stay buttons.
- The page trail and the ONE back rule, the browser tab titles, the app header with the general search, and the sidebar (its sections, «التشغيل», «العملاء», «المستخدمون» on the Settings hub): `docs/features/navigation.md`. Never keep per-tab navigation state in a ref or state of App: the router remounts the whole app on every path change.
- New designs are drawn and approved in Figma since 2026-11-14, and code follows only after the owner approves the drawing; this supersedes the `/ui-kit` approval step of the next bullet for new designs. Read `docs/features/figma.md` and invoke the local skill `figma-draw` before any Figma drawing.
- A unified design system is being built. Components are approved by the product owner on the admin-only `/ui-kit` page before screens are migrated to them. Do not migrate screens to unapproved components.
- Approved palette (2026-09-15, compared on `/ui-kit` against three brand-colored directions): keep the current neutral black/white foundation with functional colors, defined as tokens in `src/index.css`. Primary actions and active navigation are monochrome (black in light mode, white in dark mode). No gradients.
- Shared components are built on Radix Primitives (the unstyled `radix-ui` package) and styled entirely with project tokens. `I18nProvider` supplies the Radix direction provider, so do not pass `dir` to individual primitives.
- Use CSS variable tokens (through the Tailwind theme) for colors, borders, and surfaces. Do not hardcode Tailwind palette colors (`gray-*`, `emerald-*`, and so on) or hex values in screens.
- Do not apply letter-spacing (`tracking-*`) or `uppercase` to Arabic text; it breaks letter joining.
- Use logical direction utilities (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`) instead of left/right.
- Approved control height (2026-09-16): shared buttons and inputs are 40 px on mobile (below 768 px) and 36 px from 768 px up, with 14 px text at weight 400 (`size="sm"` is 28 px for tables and toolbars). Legacy `.btn-*`/`.input` screens stay 32 px until they are migrated to the shared components. Large textareas, image areas, plate UI, and primary scanning areas may remain larger when functionally necessary.
- The admin home (v2, 2026-11-09): `docs/features/admin-home.md`.
- The export dialog, the day columns and «المستخلص» of the visits export, the PO list export and the Excel export look: `docs/features/lists-and-exports.md`. Show the owner a sample file before changing the export look.
- Main list table look (owner 2026-10-29, «ستايل الجدول في الدخوليات واوامر الشراء … معتمدة في باقي الجداول»): the log, the PO list and the equipment, projects, companies, suppliers and drivers tables pass `cellTextClassName="text-[13px]"` and `cellClassName="py-2"` (headers stay 12 px); the identity cell is bold with its secondary fact as a muted `text-xs` line under it instead of a column (equipment: the type; drivers: the English name; suppliers: the contact person; the supplier of an «مالك اخر» unit under its owner badge), a merged column still sorts from the toolbar, status badges are `size="sm"`, row actions stay `IconButton`s, and «اخر تعديل» stays last (`tests/listTableLook.test.cjs`).
- Use green for ENTRY/success and amber for EXIT/warnings; use red only for errors/destructive actions. Show ENTRY/EXIT through the shared status badge rather than ad hoc colors.
- Dark theme must keep text contrast accessible.
- Report and dashboard day boundaries use Saudi time (UTC+03:00), not the browser's local timezone.
- Show a visible error state when data fails to load; never render a load failure as an empty "no data" state.
- Use the translation system in `src/i18n/translations.ts`; add Arabic and English keys together. Avoid hardcoded user-facing strings in reusable UI.
- Arabic UX wording (owner 2026-12-03, «ux-araby review» then «Yes, fix them»; the local skill `.claude/skills/ux-araby`): no «تم + مصدر», «بنجاح», «يرجى», «حدث خطأ», «لم يتم» or «اضغط / انقر» in new copy. A success message is a light passive with a damma on its first letter («حُفظت الحركة», «حُذف العقد», «رُفعت الصور: {count}») or, where the verb starts with a hamza that the no-hamza rule drops, a nominal sentence («العقد جاهز», «السداد ملغى», «الجهة مضافة», «سعر {unit} معتمد»); an error names what failed and how to recover («تعذر …، حاول مرة اخرى»); a hint names the action («اختر شريحة …», «اسحب الملف هنا او اختره من جهازك»). 93 Arabic strings were rewritten that day; left as they were on purpose: the extracting keys (another agent's feature), the PO terms printed on the PDF, the owner's own «عشان» hints, «هل انت متاكد من تكرار العرض؟» (his wording), the generic counts written before a fixed noun («{count} نتيجة» …), and the /ui-kit mockups. «فورمان» is the spelling (not «فورمن»); a role is «تعيين», a company / project link «اسناد».
- Form validation (owner decision 2026-10-10): rules live as Zod schemas in `src/lib/formValidation.ts` (one schema per form, messages are translation keys); forms call `validateWithSchema` on submit, show the message under the field, focus the first invalid field, and map database errors to the responsible field with `mapDatabaseErrorToField` before falling back to a form-level message. Rules stay lenient: tell the user which field is wrong and why, do not over-restrict. No react-hook-form or resolver packages.
- Mobile form controls must remain at least 16 px font size to prevent iOS focus zoom.
- Mobile search-field behaviour (owner APPROVED 2026-10-26 on /ui-kit «حقل بحث للجوال», `src/screens/ui-kit/MobileSearchFieldShowcase.tsx`, after trials on his iPhone): Base UI's way — the search box IS the field (a press focuses it and the phone opens its keyboard); NO scroll by code (no lift to a fixed distance, no hidden focus box: every scroll by code jumped on the iPhone — the phone lifts the focused field itself); the list hangs from the field in the layout (`position: absolute` from a `relative` box around it, 2 px gap, never measured in page coordinates), as tall as the room down to the keyboard (120–320 px), above the field only when the room below is short and above is larger; it closes on a press outside, a choice or Escape, NOT on the keyboard's «تم». On iOS `getBoundingClientRect` counts from the visible area; a `position: fixed` probe at top 0 gives the layout viewport's top in the same coordinates. `AsyncSearchSelect` carries it as the opt-in `phoneInline` prop (phones only; larger screens keep the popover), switched on in the movement entry form (owner 2026-10-26, «طبقه على نموذج الدخولية»: company, project, driver and the quick-equipment type / supplier); other screens only on his go. The shared visible-area helper is `src/lib/visibleArea.ts`.
- The inquiry page `/inquiry`: `docs/features/inquiry.md`.
- Detail-page pattern (owner approved 2026-10-19 on /ui-kit, first built for the supplier PO page in `src/screens/ui-kit/PurchasingMockup.tsx`, `PoPageMockupV2`; the existing detail pages are migrated to it one by one, each on the owner's go): (1) a header card with the identifier and its status badge, the key counterpart name on its own line (for purchasing the SUPPLIER NAME, never truncated or mixed with the project — «شغل المشتريات 99% منه مع الموردين»), a small meta line (dates, created by, closed at), and the actions at the end on desktop; (2) a summary strip of two or three `StatCard`s, no «last activity» card; (3) a body that splits from `xl` into the main record list (two thirds) beside the facts (`DescriptionList` with icons) and an event timeline, stacked in that order below; (4) the record list is a list of WIDE CARDS on every screen (identity at the start, counterpart / period / note in the middle, the amount in a fixed-width end block so amounts line up, a total card closing the list), sorted through a «الترتيب» select plus a direction button, not column headers; (5) on mobile the primary actions sit in a bar at the bottom (44 px targets, safe-area padding). Owner change 2026-10-24, on the supplier PO page first (other detail pages follow only on his word): the header card has NO meta line (identifier, status, the counterpart name, actions, then the summary strip), every fact lives in the facts card, and below `xl` that card sits ABOVE the record list (order: facts, records, timeline; from `xl` the records span two columns beside the facts and the timeline, `xl:grid-rows-[auto_1fr]`). Amounts show the official riyal symbol (`RiyalSign` in `src/components/ui`, currentColor, named for screen readers) after the digits, and a price field shows the formatted amount as its hint while typing.

## Working rules

- Inspect the current implementation and latest migrations before changing related behavior.
- Preserve unrelated user changes in a dirty worktree. Do not reset, discard, or rewrite them.
- Use `rg`/`rg --files` for discovery and `apply_patch` for manual file edits.
- Do not add a production dependency unless the task clearly needs it; ask first when the dependency is heavy or materially changes the architecture.
- Keep server/API payloads minimal, validate at both UX and database/server boundaries, and avoid logging secrets or sensitive data.
- Do not start a local or remote data mutation merely to test unless the user has provided a dedicated test account/environment or explicitly authorized production test records.
- For database changes: inspect migration history, add a forward migration, apply it to the linked project when authorized, run linked DB lint, and verify local/remote migration history.
- Work on the `main-home` branch. After each completed task, when checks pass, commit the scoped changes by explicit paths. Push `main-home`, and fast-forward `main` (production, deployed by Vercel) from it, only when the product owner asks.
- Another agent works on the identity-extraction / ERPNext feature in the same checkout: never edit or stage `src/screens/Extracting.tsx`, `src/components/extracting/**`, `src/lib/extracting/**` or `app/api/extracting/**`. One owner-approved exception (2026-10-12): the access gate of that feature is the permission `extracting.view` (migration 0128) — the page checks `usePermissions().can('extracting.view')` (fail closed to the legacy admin role after a failed load) and the routes under `app/api/extracting/*` call `requireExtractingAccess` (`has_permission('extracting.view')` with the caller's token) from `src/lib/extracting/server.ts`. Second owner-approved exception (2026-10-18, security audit lead E-19): the publish route's `create` mode refuses an existing ERPNext Employee (`erp_employee_exists`) and an existing ERPNext User (`erp_user_exists`); linking a login to an existing Employee is the admin's `update` mode only (`app/api/extracting/publish/route.ts`, `src/lib/extracting/messages.ts`, the two translation keys, and the static test in `tests/extracting-publish.test.cjs`). Third owner-approved exception (2026-11-01, «ضمّن تغيير كلمة المرور، وبيانات التوظيف … في حال كانت مسجلة في الحقول تبعها», then «Yes, do it here»): the admin's `update` mode also writes the employment data — company, employment type, department, date of joining, salary, employee number (`EMPLOYMENT_UPDATE_FIELDS` in `src/lib/extracting/form.ts`) — but only the fields the admin filled or changed on the form (the hook tracks them and sends `employment_edited`; the form's defaults never overwrite an existing record) and only with a non-empty value, to the ERPNext Employee and, for the employment type, the driver row; and a password typed in `update` mode is set on the existing ERPNext User (`erpUserPasswordUpdate`, `new_password`, step `updated`, failure `erp_user_password_failed`). The User's email never changes and `create` mode is unchanged (`tests/extractingEmploymentUpdate.test.cjs`).
- Rollout order for database changes: apply a migration before deploying UI that depends on it. When a new database requirement would break the UI that is live, ship the requirement in a later migration applied after the new UI is deployed (as 0111 then 0115 did).
- The product owner applies migrations (`npx supabase db push --linked`); afterwards verify with `npx supabase migration list --linked` and `npx supabase db lint --linked --level error`. New migrations can be syntax-checked locally with the `libpg-query` parser (parse plus `parsePlPgSQL` for each function body).

## Verification

Run checks sequentially because `next build` and `tsc` both use `.next` and can race when run in parallel:

```powershell
npm run typecheck
npm run lint
npm test
git diff --check
```

- NEVER run `npm run build` (`next build`) in this checkout while the owner's `next dev` is running on port 3000: the build rewrites `.next`, the running dev server then answers 500 on every page and the owner has to restart it (it happened on 2026-10-19 and again with another agent on 2026-10-21). Typecheck, lint and tests are the verification here. When a production build check is really needed, run it in a temporary git worktree with a `node_modules` junction, never in this folder.

For database work also run:

```powershell
npx supabase db lint --linked --level error
npx supabase migration list --linked
```

- Perform proportionate smoke tests for changed routes/APIs.
- Authenticated end-to-end checks require a provided test session. Do not claim authenticated CRUD/photo workflows were tested when only unauthenticated `200/401` smoke checks were run.

## Code review rules

- Flag any movement rule enforced only in frontend code.
- Flag non-deterministic movement/visit pairing that omits `id` after `recorded_at`.
- Flag full-table client-side filtering/pagination for major lists or relational selectors.
- Flag `USING (true)` photo access, public Storage reads, missing `uploaded_by = auth.uid()`, or service-role use in browser code.
- Flag changes that drop legacy `driver_name` or `photo_url` compatibility.
- Flag UI that reports total movement failure after the movement row was already saved.
- Flag client routing that grants admin UI to an unknown role, and any role taken from user-editable signup metadata.
- Flag new UI that bypasses approved shared components or hardcodes palette colors instead of tokens.
