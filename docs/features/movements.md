# Movements: nested workshop stays and adding a past visit

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/movements.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- Since 0195 each context (`site`, `workshop`) alternates ENTRY / EXIT on its own; a project visit stays open until the work is completed, and a workshop stay may be nested inside it.
- The foreman of the open project visit is told when his unit enters and leaves the workshop (0196); «اضافة زيارة كاملة» records a whole past project visit (0197).
- 0195, 0196 and 0197 are applied and their screens are deployed; no flag.

## The «Movement invariants» bullets of `AGENTS.md`

| Bullet, in a few words | State | By what |
| --- | --- | --- |
| ONE chain per equipment across both contexts (0043) | superseded | per-context chain, 0195 |
| a unit inside a site cannot enter the workshop before its site exit | superseded | nesting, 0195 |
| an EXIT takes the context of the entry it closes (0155) | superseded | an EXIT keeps its sent context, 0195 |
| `exit_equipment_in_workshop` / `exit_equipment_on_site` for a caller without the other create key | superseded | they name a state now (55000), 0195 |
| `ENTRY → EXIT → …`; reject ENTRY→ENTRY, EXIT→EXIT, EXIT without ENTRY | holds | within each context |
| order by `(recorded_at, id)`, also for history and equal times | holds | |
| advisory key `hashtextextended(equipment_id::text, 0)`, row lock first | holds | |
| `movements.exit_cross_context` skips the foreman-owner rule and widens the exit list | holds | |
| site exit purpose `maintenance` or `work_completed` | partly | the database accepts both; the API and the form still require a purpose, and for a NEW project exit only `work_completed` |
| an EXIT inherits company, project, contractor code, current driver | holds | from the open entry of its OWN context |
| site entry requires a driver | holds | exemptions: the Excel import and a past visit (0197) |
| the other bullets (driver snapshot and correction, photos, `/movements/:id`) | hold | |

Outside that list, `AGENTS.md` «Equipment ownership» is also out of date: the state is not «from the latest movement» (see State below), and the «منتهية» rule changed in 0195 (see `sync_equipment_rental_status`).

## Nested workshop stays (0195)

### Owner rules

- 2026-11-14, approved with «اعتمد على الثلاثة»: the workshop may record its entry without anyone taking the unit out of its project («نبغى نلغي الزامية اخراج المعدة في حال الدخول للورشة فقط»), and a project visit ends only when the work is completed («لو كان الخروج فقط عند انتهاء العمل كذا بيحل مشكلة التكرار»). Never add an automatic project exit.
- A workshop ENTRY is allowed while a project visit is open; the workshop EXIT puts the unit back in that visit with no new project entry.
- A project EXIT is allowed while the unit is in the workshop; it closes the project visit only.
- R1: a project ENTRY is refused while the unit is inside the workshop.
- A unit in the workshop whose project visit is open counts IN THE WORKSHOP on every figure, with «تابعة لمشروع …» under it.
- A NEW project exit is always «انتهاء عمل»: the form sends `work_completed` and the API refuses `maintenance` (`invalid_exit_purpose`). The database still accepts «للصيانة» (old rows, the admin edit, the Excel import) on purpose; a database refusal can follow in a later migration only on the owner's word.
- Old data is not rewritten: the repeated visits recorded before 2026-11-14 stay.
- Known and accepted: the «في المشاريع» figure (state `working`) is not the count of open project visits; a reader whose access hides workshop rows sees a project-based state in the SECURITY INVOKER readers.

### The sequence trigger

`enforce_movement_sequence()` (BEFORE INSERT on `entry_exit_logs`, SECURITY DEFINER). The latest definition is 0197, which is 0195 plus the past-visit marker. In order:

1. `invalid movement`; `movement time cannot be in the future`.
2. Workshop row: `movements.workshop.create` or `workshop role required`; company, project, contractor code and driver cleared. Site row: `movements.site.create` or `foreman role required` (unless the 0197 marker applies); a site entry needs `company_id` and `project_id`, and a given `driver_id` sets the `driver_name` snapshot (`invalid driver_id`).
3. The advisory key `hashtextextended(NEW.equipment_id::text, 0)`, before any read of the chain.
4. It reads the row's neighbours IN ITS OWN CONTEXT and the latest movement of the OTHER context before it, all by `(recorded_at, id)`.
5. An EXIT with no open visit of its own context while the other context is open: `exit_equipment_in_workshop` (site exit) or `exit_equipment_on_site` (workshop exit), 55000.
6. R1: a site ENTRY whose latest earlier workshop movement is an ENTRY: `equipment_in_workshop`, 55000.
7. Same type as the neighbour before or after in its context: `sequence would be invalid`; an EXIT with nothing before it: `no prior entry found for this equipment`.
8. R1, historical: a workshop ENTRY with a later site ENTRY and no workshop movement between them: `sequence would be invalid`.
9. An EXIT looks up the latest ENTRY of its own context.
10. `exit_not_entry_owner` (42501) for a site exit outside the caller's `movements.site.create` scope, unless `movements.exit_cross_context` or the 0197 marker. Then the exit inherits the entry's company, project and contractor code; a site exit takes the current driver (the latest driver change, else the entry's driver; NULL allowed).
11. 0135: `workshop_purpose` is cleared unless the caller holds `movements.workshop.classify`.

### State

- `equipment_state_from_presence(workshop_open, purpose, site_open)` (0195) is the ONE definition: an open workshop visit gives its purpose (`maintenance`, `parking`, `out_of_service`, else `unclassified`), else an open project visit gives `working`, else `available`. `equipment_state(equipment)`, `admin_equipment_state` and `get_equipment_presence` use it; `equipmentStateFromPresence` in `src/lib/equipmentState.ts` mirrors it.
- `equipment_state_from_movement()` (0125) and its mirror `equipmentStateFromMovement` remain for old tests and the readers of `get_last_movement`; no database object calls it. `AGENTS.md` and the header comment of `src/lib/equipmentState.ts` still name it as the definition: they are wrong.
- `admin_equipment_state`: its `last_*` columns describe the CURRENT movement (the open workshop entry, else the open site entry, else the latest movement), not the latest one; trailing `site_entry_id`, `site_entry_at`, `site_company_id`, `site_project_id` of the open project visit.
- `get_equipment_presence(p_equipment_id)` (0195, SECURITY DEFINER): gate `movements.read` or a create key; ONE row with `state`, `site_open`, `workshop_open`, the open visits' `site_*` / `workshop_*` facts and `last_movement_*`. Details are masked by `can_access_movement()` like `get_last_movement`; a recorder still gets the project and foreman names.

### Objects re-created in 0195 that carry a trap (none replaced since)

| Object | The trap |
| --- | --- |
| `movement_sequence_violations(uuid)` | Internal, no client grant; counts per-context breaks plus R1. The admin edit refuses an edit that adds one (`invalid_sequence`). |
| `admin_update_movement` (`movements.edit_delete`) | The pair of a movement is its SAME-CONTEXT partner. |
| `admin_delete_movement` (`movements.edit_delete`) | Neighbours per context; deleting a workshop EXIT that would put a later site ENTRY inside the re-opened stay is `movement_not_last`. |
| `admin_correct_visit_driver`, `update_entry_contractor_code`, `driver_equipment_summary.is_current`, `search_site_exit_equipment` | Read the next / latest SITE movement only; workshop rows never close a project visit. |
| `sync_equipment_rental_status` | «منتهية» only when the latest movement is a site EXIT and no workshop visit is open; active again whenever a visit of either context is open. |
| `guard_equipment_rental_ended` | `equipment_inside_cannot_end` (23514) while a visit of either context is open. |
| `purchasing_site_visits`, `purchasing_site_units` | Trailing `in_workshop` (open visit, unit in the workshop now); the «في الورشة» badge of «المعدات في المشاريع». |
| `get_admin_fleet_equipment` (`home.admin`) | Trailing `site_company_name_ar/en`, `site_project_name_ar/en`. |

- Also re-created in 0195: `equipment_state(equipment)` (now from presence) and the state badge of `search_entry_equipment` / `search_workshop_equipment`.
- Left as they were on purpose: `get_last_movement` (still called by `EquipmentStep.tsx`, `equipmentInquiry.ts`, `homeStats.ts`), `movement_visits` and the sales / PO views (already per context), `enforce_site_exit_purpose`, `import_movement_rows`. The import's site rows meet the new tokens as its generic `import_failed`.

### Error tokens of a movement save

`movementErrorCode` (`src/lib/movementErrors.ts`) maps the database text to a code and status; `movementSaveErrorKey` (`src/lib/movementSaveErrors.ts`) maps the code to a translation key. `exit_equipment_in_workshop` is matched before `equipment_in_workshop`, which it contains.

| Database text | Raised by | Code, status | Key |
| --- | --- | --- | --- |
| `equipment_in_workshop` | trigger step 6 | same, 409 | `entryBlockedInWorkshopMsg` |
| `exit_equipment_in_workshop` | trigger step 5, site exit | same, 409 | `siteExitEquipmentInWorkshop` |
| `exit_equipment_on_site` | trigger step 5, workshop exit | same, 409 | `workshopExitEquipmentOnSite` |
| `exit_not_entry_owner` | trigger step 10 | same, 403 | `siteExitNotEntryOwner` |
| `sequence would be invalid` | trigger steps 7, 8 | `invalid_sequence`, 409 | `entrySequenceConflict` / `exitSequenceConflict` |
| `no prior entry found…` | trigger step 7 | `no_prior_entry`, 409 | `noPriorEntryAtSelectedTime` |
| `movement time cannot be in the future` | trigger step 1 | `future_time`, 409 | `movementTimeCannotBeFuture` |
| `company_id is required…` / `project_id is required…` | trigger step 2 | `company_required` / `project_required`, 409 | `companyRequiredForEntry` / `projectRequiredForEntry` |
| `invalid driver_id` | trigger step 2 | `driver_required`, 409 | `driverRequired` |
| `site_entry_driver_required` | API route / `enforce_site_entry_driver` | same, 400 | `driverRequired` |
| `foreman role required` / `workshop role required` | trigger step 2 | `access_denied`, 403 | `accessDenied` |
| `invalid_exit_purpose` | API route: a new site exit not `work_completed` | same, 400 | `exitPurposeInvalid` |
| `exit_purpose_required` | API route / `enforce_site_exit_purpose` | same, 400 | `exitPurposeRequired` |
| anything else | | `movement_save_failed`, 409 | `movementSaveFailed` |

`decideMovement` (`src/lib/equipmentPresence.ts`) mirrors steps 5 to 7 so the form can block before the save; the trigger stays authoritative.

## WhatsApp notices of a nested stay (0196)

- 2026-11-15: «خلي رسائل الواتس مختصرة بدون اشعار عدم التسجيل»: the texts say nothing about what to record; the return notice names no project («رسالة الخروج مو شرط لنفس الموقع»).
- «ابلاغ الفورمان» is REMOVED (its panel, route and action flag). The key `movements.notify_foreman` stays in the catalogue unused, and stored `workshop_arrival` notices stay readable.
- `movement_notices_kind_check` (0196) accepts `workshop_arrival`, `site_exit`, `workshop_exit`, `workshop_entry`, `workshop_return`; for the two new kinds `entry_log_id` is the project visit's entry.
- `prepare_movement_notice(p_movement_id)` (0196, SECURITY DEFINER): the movement's own recorder or `movements.edit_delete`, else `movement_not_accessible` (42501). Nothing for a project ENTRY, a movement created over 10 minutes ago, or a workshop ENTRY with no open project visit. Its own advisory key `hashtextextended('movement_notice:' || equipment_id, 0)`, not the sequence key.
- A workshop ENTRY or EXIT while the latest earlier site movement is an ENTRY: `workshop_entry` / `workshop_return` to that entry's foreman. A workshop EXIT otherwise: the old `workshop_exit` rule, each entry looked up in its own context. Never to the caller himself; one per (movement, kind).
- OPEN, for the owner: a project EXIT follows the old `site_exit` rule, which needs a `workshop_arrival` notice on the closed entry. Since «ابلاغ الفورمان» is gone, new project visits never get a `site_exit` notice.
- `prepare_movement_exit_notice` and `request_workshop_arrival_notice` stay in the database, called by no screen. The API schedules the notice with `after()` for every movement but a project entry, so it never delays or fails the save.

## «اضافة زيارة كاملة» (0197)

### Owner rules

- 2026-11-15, design approved in Figma («اعتمد»): a holder of `movements.site.add_past_visit` records a WHOLE PAST project visit, entry and exit together, in a foreman's name.
- Project visits only; the exit is always «انتهاء عمل»; driver, company number and note optional; no photos; no WhatsApp notice. The form has dates only.
- The button is a card on the Settings hub («خلي الزر في الاعدادات»), not on `/logs`; the `settings` nav entry also passes on this key (`src/lib/navPermissions.ts`). After saving the app opens `/movements/<entry_id>`.
- An overlap with another PROJECT visit by Saudi days is refused; a shared boundary day is not a conflict, and a workshop stay inside the period is a nested stop, never a conflict.

### Database

- Key `movements.site.add_past_visit`: group `movements`, unscoped, requires `movements.read`, not admin-only, `enforced_in = 'database'`, granted to the admin role, assignable to any role.
- `add_past_site_visit(p_equipment_id, p_supervisor_id, p_company_id, p_project_id, p_entry_date, p_exit_date, p_driver_id, p_contractor_equipment_code, p_notes)`, SECURITY DEFINER, returns `entry_id`, `exit_id`. Order: gate, validation, the sequence advisory key before any read of the unit's movements, overlap, the fitted instants, the two inserts.
- Overlap: an existing site visit (entry day `d1`, closing day `d2` = the next site movement's day, infinity while open) conflicts when `d1 < p_exit_date AND d2 > p_entry_date`.
- Instants: 12:00 Saudi time (same day: the exit one minute later); the entry moved to one minute after the last movement of the earlier visits and after a workshop exit of that day; the exit capped at `now()` and one minute before the next visit's entry.
- The rows pass the normal triggers: chain and R1, exit purpose, audit with the CALLER as actor (the foreman is `supervisor_id`), rental lifecycle, and, once 0289 is applied, the client status (`entry_exit_logs_company_status`: AFTER every insert, delete and change of unit, type, context, time or company of any movement, never failing it; `parties.md`, Client status). The note is written on both rows.
- The marker: the function sets the transaction-local `app.past_site_visit` to the unit's id for its two inserts only. `enforce_movement_sequence` exempts a row only when it is a SITE row, the marker equals its unit AND the caller holds the key: then no `movements.site.create`, no `exit_not_entry_owner`, and its ENTRY may stand right before a later ENTRY (its EXIT follows in the same call). `enforce_site_entry_driver` (0197) makes the driver optional for it.
- Security: PostgREST cannot set an `app.*` setting, and the marker opens nothing without the key. Never add a public wrapper of `set_config`.

| Token | Raised when |
| --- | --- |
| `past_visit_required` (42501) | no session or no key |
| `invalid_equipment`, `invalid_company`, `invalid_project`, `invalid_driver` (22023) | unknown row |
| `invalid_supervisor` (22023) | not a profile whose active role holds `movements.site.create`, nor the admin role |
| `invalid_contractor_code` / `invalid_notes` (22023) | over 50 / 1000 characters |
| `invalid_dates`, `exit_before_entry` (22023) | a date missing; exit day before entry day |
| `visit_in_future` (22023) | exit after the Saudi today |
| `visit_overlap` (55000) | overlap by days; DETAIL = JSON `{entry_id, entry_at, exit_at, project_name_ar, project_name_en}` of the earliest conflict |
| `visit_no_gap` (55000) | the two instants cannot keep their days and order |
| `equipment_in_workshop` | trigger R1 at the entry instant |
| the other sequence texts | trigger; one form message `pastVisitErrorSequence` |

- `pastVisitErrorOutcome` (`src/lib/pastVisit.ts`) maps the tokens to fields, a form message or the conflict panel; `parsePastVisitConflict` rejects any DETAIL that is not exactly that shape, and raw database text is never shown.
- The dialog limits both dates by the DEVICE's today (`pastVisitTodayKey`), while the database uses the Saudi today.
- The database accepts an admin as the foreman; the dialog's foreman list offers only profiles of roles holding `movements.site.create`.

## Quick Create driver in the entry form (0228, applied and live 2026-12-07)

- Owner 2026-12-07: «عند اضافة سائق جديد سريع, حقل رقم الجوال يلزم يكون له معيار معين, مثلا لازم يبدا ب05 والاجمالي يكون 10 ارقام, واضف رقم الهوية ويكون الزامي». The quick driver panel of a site ENTRY (`QuickDriverForm`) asks for the full name, the mobile and «رقم الهوية», all required, each message under its field (`quickDriverFormSchema`, `QUICK_DRIVER_DATABASE_RULES` in `src/lib/driverForm.ts`).
- The mobile is exactly 10 digits starting with 05 (`QUICK_DRIVER_MOBILE_PATTERN`), with the hint «10 ارقام تبدا ب 05». The ID number has no format of its own (the owner gave none): required, trimmed, and only the existing column rule `drivers_id_number_check` (5 to 20 digits). Both fields are numeric, LTR, and turn Arabic-Indic digits typed on a phone into Latin ones. The full driver form keeps its own rules (ID optional, mobile 7 to 15 digits).
- Migration 0228 re-creates `quick_create_driver(p_full_name, p_mobile_number, p_equipment_id DEFAULT NULL, p_id_number DEFAULT NULL)` (the three-argument signature is dropped). With `p_id_number`: `quick_driver_mobile_invalid`, `quick_driver_id_required`, `quick_driver_id_invalid`; a mobile already stored is returned as before unless that driver carries a different ID number (`quick_driver_mobile_other_id`; a driver without an ID is returned as is, his ID is not filled in); an ID stored for a driver with another mobile is `quick_driver_id_taken` («اختره من قائمة السائقين»: the selector searches the ID). A race still meets the unique indexes, mapped to the same fields. The new row stores the ID; the 0119 employment-type rule is unchanged.
- A call without `p_id_number` (the live site until the push) keeps the old rule (7 to 15 digits, no ID); a later migration, after the push, should make it mandatory. Rollout done 2026-12-07: 0228 was applied on its own (0226 and 0227 still unapplied) and this part alone went to production as `b32a109` (`0ea348c` plus this change), so `main` and `main-home` have diverged by that one commit. Tests: `tests/quickCreate0228.test.cjs`.

## The admin edit of a movement with a PO (the warning: no migration; the documents follow: 0238)

- Owner 2026-12-10: «في حال بعدل حركة عليها امر شراء, عطني dialog تحذير انه عليها امر شراء برقمه وهل انت متاكد». Every save press of «تعديل الحركة» (`MovementEditDialog`) on a project ENTRY, or on the EXIT that closes it, first reads the PO numbers of that visit's equipment card (`loadMovementPoNumbers` in `src/lib/movementPoWarning.ts`: `sales_equipment_cards.supplier_po_number,client_po_number` by `entry_log_id`). With a PO, the shared `ConfirmDialog` asks «الحركة عليها امر شراء» with «امر شراء المورد» (official number or `DRAFT-####`) and «عقد التاجير» each on its own line, then «تعديل» stores and the cancel stores nothing; with none it saves as before; a failed read asks a generic «قد تكون الحركة عليها امر شراء». Workshop rows never ask.
- Since 0238 (WRITTEN AND REHEARSED on the linked database on 2026-12-10, rolled back (a draft one-unit PO followed a project, a day and a unit change with one event each; an approved PO followed a project change and stayed approved; the five refusals returned their tokens on real rows; a raw update, a raw update under another movement's marker and a delete were still refused with movement_on_po; prices, numbers, suppliers and hours identical before and after; nothing persisted); APPLIED 2026-12-10 on his «طبق» (one transaction, recorded in the history, read back, linked lint clean) and pushed with the screens the same day; `docs/features/purchasing-sales-cards.md`, the 0238 bullet) the question shows for EVERY save of a movement with a PO, the unit, company, project and day of an ENTRY included (`movementEditHitsPoLock` is gone): the database moves the PO, the contract and the card with the entry. Under the numbers the dialog lists what follows, one line per changed fact (`movementPoFollowLines`, mirroring the migration): «تتغير شركة الامر الى …», «يتغير مشروع الامر الى …» (only when each supplier PO carries this unit alone), «تتغير معدة الامر الى …», «يتغير تاريخ بداية الامر الى …» (a one-line PO that started on the old entry day), and the same three for «عقد التاجير»; an approved PO is named «(امر معتمد)». The read adds `supplier_po_id`, `supplier_po_approval_status`, `supplier_po_start_date`, `client_po_id` to the two numbers and a head count of each PO's lines (a failed count only drops the lines that depend on it). An EXIT asks without follow lines and stays as `ee6d408` built it. The refusals that remain have their own messages naming the document and the way out (`movementEditInvoiced`, `movementEditPoShared`, `movementEditContractShared`, `movementEditPoOtherSupplier`, `movementEditCardMonthsOutside`, numbers through `po_numbers`); `movementEditOnPo` stays for the paths that still return `movement_on_po`. The read follows `sales_equipment_cards` RLS (`purchasing.view` / `sales.view` per side), so a user holding neither sees no question; the database still refuses or moves as above. Tests: `tests/movementEditPoWarning.test.cjs`, `tests/movementEditMovesPo0238.test.cjs`.
- The alert after a saved edit (owner 2026-12-10, «اضف alert باتمام عملية التعديل, بس ركز على سكيل العربية»; no migration): the movement page mounts its own `ToastProvider` and a WHOLE save shows the success toast «حُفظ تعديل الحركة» (a light passive as the `ux-araby` skill and the wording rule of `AGENTS.md` ask: no «تم», no «بنجاح», no hamza). When the confirmed warning listed a change of the PO or the contract, a second line names what moved, numbers in `LtrValue`: «تغير معها امر الشراء {po}.», «تغير معها عقد التاجير {contract}.» or both (`movementFollowedDocuments` in `src/lib/movementPoWarning.ts`; keys `movementEditSaved`, `movementEditSavedPo`, `movementEditSavedContract`, `movementEditSavedBoth`). A partial save (the movement stored, the driver correction failed) shows no toast and keeps its warning notice on the page. Tests: `tests/movementEditPoWarning.test.cjs`.

## Replaced

- The one chain of 0043 and the exit context swap of 0155 («سياق الخروج حسب سياق الدخول»): still in their migrations and older tests.
- Project exits «للصيانة» recorded before 2026-11-14 stay in the data.
