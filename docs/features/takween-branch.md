# The branch `takween`: the second company's fixed version

Current state (2026-12-29). This file and the differences below exist on the branch `takween` only.

## What it is

- The same program serves «تكوين» with its own database and domain. Its site is deployed from this branch, a fixed version that moves only when the owner says so.
- The hidden sections are not part of the branch: they follow the site setting `NEXT_PUBLIC_HIDDEN_SECTIONS` (`src/lib/siteSections.ts`), and the logo and colours follow `src/lib/siteBrand.ts`, both the same code as `main`.

## How it differs from `main`

Owner 2026-12-29, «شيل اي ارتباط بالعزاني او F او B ماعدا الي في الشركات»: a unit is Takween's own (`takween`, «تكوين») or a supplier's (`external_supplier`, «مالك اخر»). This replaces the owner lists, the code prefixes and the owned rule under «Equipment ownership» of `AGENTS.md` on this branch. Client companies are data and are untouched; the database CHECK still allows the five values.

| Difference | Defined in |
| --- | --- |
| Owned = `takween`; a code starting with TK suggests «تكوين», any other «مالك اخر» | `src/lib/equipmentOwnership.ts`, `isOwnedOwner` in `src/lib/adminHomeStats.ts` |
| The home counts Takween's fleet where `main` counts Al-Azani (or Al-Azani, F and B); suppliers stay out wherever `main` leaves them out | the owner constants of `src/lib/adminHomeStats.ts`; `STRIP_OWNER` in `KpiStrip.tsx`; the first owner of `AvailableCard`, `WorkshopCard`, `WorkshopPurposeCard`; `AttentionSection.tsx` (the item keeps the id `available_alazani`) |
| The home has no owner filter (owner 2026-12-30): «المتاحة», the two workshop cards, «التوفر حسب التصنيف» with its full table and «الدخول والخروج اليومي» read Takween's own units only; the owners list under the workshop ring is gone. Only the fleet tables keep their filter | `const owners = DEFAULT_HOME_OWNERS` in `AvailableCard`, `WorkshopCard`, `WorkshopPurposeCard`, `AvailabilityCard`, `AvailabilitySection`, `EntriesCard` |
| «الاسطول» is ONE ring (owner 2026-12-30): the units inside projects against the rest of the fleet, the total in the middle, no tabs and no owners | `FleetStateCard.tsx` |
| The home also shows «نسبة اكتمال مستندات المعدات» (owner 2026-12-30), main's section, here BESIDE «الدخول والخروج اليومي» (on `main` it took its place). Its reader is `supabase/takween/t0004_home_document_completeness.sql`, main's 0307 word for word, APPLIED on Takween's database 2026-12-30: when 0307 arrives with an update from main, record it as applied, do not run it | `DocumentsCard.tsx`, `src/lib/adminHomeDocuments.ts`, `AdminHomeScreen.tsx`; `tests/takweenHomeDocuments.test.cjs` |
| A new unit starts as «تكوين» | `EMPTY_EQUIPMENT_FORM` in `src/lib/equipmentForm.ts` |
| Owner choices | `EquipmentFormCards.tsx`, `EquipmentStep.tsx`, `LIST_OWNERS` in `equipmentListState.ts`, `DOCUMENT_OWNERS` in `src/lib/equipmentDocumentList.ts`, the equipment and log filters in `src/lib/listConfigs.ts`, the visits filter in `src/lib/visitsList.ts` |
| «مسؤول المعدات» opens the equipment and the documents lists on `takween` | `EQUIPMENT_OFFICER_OWNERS` in `equipmentListState.ts` |
| Import: only the names of the two owners, a blank owner is `takween`, the sample row is a Takween unit | `src/lib/excel.ts` |
| Takween's units read «تكوين», not the registered company name | `ownershipBadge`, `src/lib/exportFields.ts`, `src/lib/equipmentUpdateExcel.ts`, `src/screens/EquipmentDetail.tsx` |
| Texts: new keys ending in `Takween` beside `main`'s, which stay unused | `src/i18n/translations.ts` |

`tests/takweenOwners.test.cjs` pins the rule. The label maps still know the other owners, so they stay as on `main`; no list offers them.

## The workshop link (`supabase/takween/t0002_workshop_link.sql`)

State 2026-12-30: APPLIED on Takween's database after a rolled-back rehearsal. The live link is OFF: no account is named (`workshop_copy_config.link_user_id` is NULL) and the sending side is not applied or deployed on `main`. The old movements came in by a one-time import (below).

Owner 2026-12-29: the first company's workshop records the workshop entries and exits of our units on its own site; its server copies them here with their photos, the old ones too, with no mark on the movement. One way, workshop movements only. The sending side is `main`'s migration 0311 and `src/lib/server/workshopLink.ts` (`docs/features/integrations.md` on `main`); when an update brings them here they stay off, because this site never sets their account or variables.

- The sender signs in as ONE account, named in `workshop_copy_config` by `SELECT public.workshop_copy_set_account('<email>')` (SQL editor; the account is made on the Users page first, any role but admin). Its role holds `movements.workshop.create` only. The functions answer nobody else.
- `workshop_copy_apply_unit(payload)` brings one unit's copies to the sender's state: removes, corrects, then adds in order, and stops at the first refusal with a code. Nothing of the migrations is re-created or bypassed: the sequence trigger, the photo rules and the audit run on every row.
- `workshop_copy_units`, `workshop_copy_movements`, `workshop_copy_photos` hold what is a copy of what. The copied row keeps the sender's uuid as its own id, because rows of the same moment are ordered by id.
- Photos: `insert_log_photos_workshop_copy` lets the account upload only a name the function announced; `workshop_copy_confirm_photo` then links it. Files of photos removed later are left to the `storage-cleanup` function.
- The recorder is the profile here with the officer's email. The movement shows the officer; «سجل النشاط» names the link account as the writer.
- What it means here: an edit or delete of a copied movement made on this site is put back at the unit's next change over there; a unit inside the first company's workshop cannot enter a project here until its exit is recorded there; a workshop movement recorded here for the same unit can stop its copies (`sequence_conflict`).
- Which unit: the sender's code against the codes here, then the previous codes. A generated U number also needs the same plate (both sites give out the same numbers); a unit with its own code and no plate is matched by the code (the first rehearsal refused fifteen such units, corrected 2026-12-30). The payload's `unnumbered` field stays in contract 1 and decides nothing.
- Contract: `tests/fixtures/workshopLinkPayload.json`, the same file as on `main`. Tests: `tests/takweenWorkshopLink.test.cjs`.

### The import of 2026-12-30

Owner 2026-12-30 («سوي تصدير لحركات الورشة حقهم ثم استيراد لموقعهم», then «سويت حساب للورشة في تكوين»): the workshop chains of our units were read from the first company's database and entered here by hand through the same two functions, so no link account, password or server variable was needed.

- 75 units, 208 movements (113 entries, 95 exits), 214 photos; the same ids, times, purposes and notes as the source, no sequence violation, the photo files equal in total size.
- The caller was this site's admin: the config row named him for the length of each transaction and is NULL again, so «سجل النشاط» shows the admin as the writer. The recorder of every movement is the workshop account the owner made here. Its email is NOT the officer's email on the first site, so the import set it by hand; the live link matches by email and will need the same email or a mapping first.
- It is a picture of that moment. A repeat on the owner's word adds only what is new or changed (the functions are idempotent); the live link, once on, continues from the same rows.
- Order used: rehearse the script and the import together in one rolled-back block; apply the script; import the movements in one transaction; upload each photo under the announced name (`supabase storage cp`, service access, from the folder linked to this project); link them with `workshop_copy_confirm_photo`; compare counts on both sides.

## The project copy (`supabase/takween/t0003_project_copy.sql`)

State 2026-12-30: APPLIED on Takween's database after a rolled-back rehearsal, and used once for the import below. Nothing sends to it on its own: the first company's server knows workshop movements only.

Owner 2026-12-30: the project movements of our units recorded on the first company's site come here too, with their photos, one way, with no mark on the movement. t0002 has to be on the database first.

- `project_copy_apply_unit(payload)` brings one unit's copied project movements to the sender's state: removes, corrects, then adds in `(recorded_at, id)` order, and stops at the first refusal with a code. Same caller, answer and copy lock as `workshop_copy_apply_unit`; the row keeps the sender's uuid as its id.
- One company for every copied visit: the first company's own record in `companies`, named by the set-up call `SELECT public.project_copy_set_company('<name_ar>')` (SQL editor only). Not set = `company_not_set`.
- The project is matched by its Arabic name, then its English name (`project_not_found`, `project_ambiguous`). No project, company, driver or unit is ever created.
- Drivers are not required («مو لازم السواقين تجاوز هذي النقطة»): `driver_id` only when a driver here has the same `id_number`, else the sender's name in `driver_name`, else nothing. Driver changes made during a visit are not copied: the visit and its exit show the ENTRY's driver.
- The recorder is the profile here with the recorder's email (`recorder_not_found`).
- An exit takes its company, project, contractor code and driver from the entry it closes: the sequence trigger writes them on a new exit, the function on a corrected one.
- Old rows without a driver or an exit purpose go in through the exemption the triggers give the Excel import: the transaction-local `app.movement_excel_import`, set for that one row, AND the caller's `movements.import`. The caller also needs `movements.site.create` and `movements.exit_cross_context`, so it is the admin, named in `workshop_copy_config` for the length of the transaction as in the workshop import. The link account of t0002 cannot write project movements (`link_role_missing`).
- `project_copy_units` and `project_copy_movements` are its own: t0002 removes every movement mapped in ITS table that its payload does not name. Photos use t0002's `workshop_copy_photos`, Storage rule and `workshop_copy_confirm_photo`.
- The payload says `"kind": "project"`; anything else is `payload_invalid`. t0002 does not look at `kind`: never send a project payload to `workshop_copy_apply_unit`, it would replace the unit's workshop copies.
- The workshop chain comes first: a project entry of a unit that is still inside the workshop here is refused (`unit_in_workshop`).
- A visit the sender adds later BETWEEN two visits already copied is refused (`sequence_conflict`): the sequence trigger allows that only to `add_past_site_visit`. A project movement recorded here for the same unit can stop its copies the same way.
- An edit or delete of a copied movement made here is put back by the next run. A copy with work of this site on it (a PO, a contract or months of its card, a driver change) is not removed (`movement_in_use`).
- Every copied entry opens an equipment card (`supplier_card_for_entry`, 0267; see «Open database points»).
- Contract: the header of the script and `tests/fixtures/projectCopyPayload.json`. Tests: `tests/takweenProjectCopy.test.cjs`.

### The import of 2026-12-30

Owner 2026-12-30 («بنسوي نفس الشي على الفورمينات … سوي لهم حسابات», a copied entry under the first company's own record, «اضفها» for the missing projects, «مو لازم السواقين»): done by hand the same day, after the workshop import and the same way.

- Before it: eight accounts here for the people who recorded those movements there, with the same emails and NO password (nobody signs in; roles as there, the one who is admin there got the read-only role), and six projects added by name.
- 93 units, 158 movements (118 entries, 40 exits), 22 photos; the same ids, times, purposes, notes, projects and company numbers as the source, every one under the one company, no sequence violation, the workshop copies untouched.
- Drivers: 30 entries linked to a driver here, 17 with the name only, 71 with none (old rows, none at the source either).
- It opened 118 equipment cards (one per entry, drafts) behind the hidden sections: the open point below, now with rows.
- The caller was this site's admin, as in the workshop import; `workshop_copy_config.link_user_id` is NULL again.
- A picture of that moment: a repeat on the owner's word adds only what is new or changed. Repeat the workshop import FIRST, then this one.

## How it is updated

1. On the owner's word only, merge `main` into `takween`. Never merge `takween` into `main`.
2. In a conflict keep this branch's owner values. Look for a new owner list, default or text in what came in; `tests/takweenOwners.test.cjs` covers only the known places.
3. Apply the new migrations to Takween's database in their order, before deploying the screens that need them.
4. Run typecheck, lint and tests.

## Open database points

The database differs only by the scripts of `supabase/takween/`, applied by hand. These still assume the first company:

- `quick_create_workshop_equipment` (latest in 0156) creates the unit as `alazani`: a unit added from the workshop form is then missing from the home's figures and from every owner filter.
- The column default of `equipment.ownership_status` is `alazani` (0006), used by any insert that names no owner.
- The entry triggers and card functions (0252, 0267) treat only `alazani` as owned, so an entry of a Takween unit makes a supplier card. It is not visible while purchasing and sales are hidden.
