# Roles, permissions and foreman assignments

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/roles-and-assignments.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- Access is decided by permission keys, never by a role name: each user holds ONE role (`profile_roles`), a role is a set of keys of the catalogue `permissions` (some scoped), and the database answers through `permission_scope()` / `has_permission()` / `current_permissions()`.
- The client loads the keys once (`usePermissions()`); the sidebar, shell, page gates and in-screen actions follow them, fail closed. The database and the API routes re-check every action.
- Foreman assignments (companies, narrowed to projects) only filter the selectors of the movement form.

## Owner rules in force

### The roles system

- 2026-10-11: the owner defines roles from named keys in Settings › «الادوار والصلاحيات» (`/settings/roles`, key `settings.roles`). The catalogue is owned by code: only migrations change `permissions`.
- 2026-10-27, «نبغى نشيل التقسيم هذا وتكون كلها واحد», «اهم شي مايتغير شي على المستخدمين»: every role is equal except `admin`, the one locked system role (never deleted, deactivated or stripped of a key). Any other role can be deactivated or deleted once nobody holds it.
- 2026-10-28, «شيل تفعيل الصلاحيات … خلاص هو الاساس»: no activation screen, no «اعدادات النظام», no status badge. Never switch the system from code, a migration or a default: `app_settings.roles_system` is never written, and `set_roles_system_enabled` (0156) changes nothing and refuses off (`roles_system_permanent`).
- Roles are assigned only through `admin_assign_profile_role` (by the screens, and by `create-user` as the caller). Never from signup metadata, `app_metadata` or any user-editable field.
- A new account holds no role until one is assigned (fail closed). If `create-user` fails to assign it, the account stays and the screen says so (`userCreatedRoleNotAssigned`).
- The last admin keeps the admin role (`last_admin`); an admin cannot demote himself (`cannot_change_own_admin`).

### Who manages users (0211)

- 2026-11-23, «ادارة المستخدمين (للادمن) ابغى اعطي الصلاحية لاي احد»: `users.manage` may be given to any role; `settings.roles` stays admin only, so only the admin edits roles.
- A `users.manage` holder who is not the admin never gives or takes the admin role, never touches an admin account (role, login details, profile row, deletion) and never changes his own role (`admin_role_admin_only`, `cannot_change_own_role`). Enforced in `admin_assign_profile_role`, `update_profiles` / `delete_profiles`, `create-user` and `manage-user`; the screens hide the admin role and lock an admin's page.
- "The admin" means `is_admin()` AND `has_permission('settings.roles')` in the database, and `can('settings.roles')` in the screens. The Edge Functions `create-user` / `manage-user` test `is_admin()` alone (the same people: the admin role holds `settings.roles` and cannot lose it).

### Routing

- Fail closed: an unknown role, no permissions, or permissions not loaded never get the admin interface. While loading the shell waits (bootstrap spinner); after a failed load it shows «تعذر تحميل صلاحيات حسابك …» with retry and sign-out; with nothing granted, «لا توجد صلاحيات».
- The client never decides from a role name (stage 4a, 2026-10-27): until the keys are ready every decision runs over an empty map (`decideByPermissions`), and the home list is the narrowest (`own_site`).
- 2026-10-28, «نبغى نضيف السايد بار للجميع، بس التابات الي فيه بحسب صلاحيات كل مستخدم»: every shell has the sidebar, listing the entries the keys pass; a field shell opens every admin-shell page its keys pass.
- Shell precedence: `home.admin`, then `home.foreman`, then `home.workshop`. 2026-10-13: with no home key, the admin shell WITHOUT the dashboard, landing on the first passing section in menu order (listed entries before hidden ones); with nothing but `extracting.view`, the extraction page `/settings/extracting` (a Settings page since 2026-12-10, `docs/features/extracting.md`); else «لا توجد صلاحيات».
- 2026-10-28, «رئيس الفورمين … لسى مايعرض الا حركاتي»: a foreman home with `movements.read` `all` / `site` / `companies` shows the admin log embedded on «المشاريع», with `workshop` on «الورشة», with `own` his own site rows. RLS decides the rows; the stat cards stay his own. `planShell` and `homeScope.ts` hold the same rule: change both.
- On `/logs`, classification is offered to `movements.workshop.classify` holders WITHOUT `home.admin` only (`selfClassify`), so the admin's log is unchanged.
- Settings cards and cross-page links show only when the shell opens their page.
- Screen decisions are presentation only; for display the scope `companies` is treated like `site` and the database decides.

### A second site: hidden sections and its logo

- Decided 2026-12-28 («المفتاح»): a second company's site is built from the same `main` with its own database, and hides the sections it does not use with ONE build-time setting, `NEXT_PUBLIC_HIDDEN_SECTIONS` (comma separated section names), set only in that site's Vercel project. A pruned branch was weighed and refused. Our project does not set it, so nothing is hidden here.
- The names and their keys live in `SITE_SECTIONS` (`src/lib/siteSections.ts`): `purchasing`, `sales` (the cards, rental contracts, quotations and their terms, sales invoices, «العمليات والتشغيل»), `hours` (with «استخراج كروت الساعات»), `receivables`, `installments`, `equipment-documents`, `extracting`, `activity`, `inquiry`, `integrations` (settings integrations, Afaqy link and location). The second site's list (confirmed the same day; `equipment-documents` left it on 2026-12-29, the owner wants the documents list there): `purchasing,sales,hours,receivables,installments,extracting,activity`.
- How it hides: `PermissionsProvider` drops a hidden section's keys from the loaded map for EVERY user, the admin included (`withoutHiddenKeys`). Nothing else is rewritten: the sidebar, the Settings hub cards, the page guards (an unopened URL falls back to the landing), the unit page's tabs and PO lines, the home's attention item, the general search groups and the links into the section already ask `can()` / `shell.pages`. One check was added for it: the movement edit reads the visit's PO numbers only for a `purchasing.view` or `sales.view` reader (`seesVisitOrders` in `MovementDetail.tsx`; behaviour-neutral on our site, where a reader without either key got no rows).
- Fail safe: an unknown name is ignored and the setting can only take keys away. Bringing a section back is removing its name from the setting and redeploying.
- It is a SCREEN measure: the database's permissions stay the real guard (the API routes and RLS still answer from the roles). Taking those keys off the second site's roles in ITS database is a separate step that waits for the owner's word.
- Not covered: the roles page still lists the hidden keys in its catalogue (a role can still be given them; they stay without effect on the screens). Tests: `tests/siteSections.test.cjs`.
- The logo (owner 2026-12-28, «ايوه سوه»): `NEXT_PUBLIC_SITE_BRAND` (`azzanco` or `takween`; unset, empty or unknown = ours) picks the wide header logo, the square mark (small-screen header, sign-in page, movement export print page) and the tab icon (`SITE_BRANDS` in `src/lib/siteBrand.ts`, read once in `src/lib/currentSiteBrand.ts`; files `public/takween-logo-full.png`, `public/takween-logo.png`, cut from the company's PDF without its contact band, the mark beside the two names). The printed sheets of the hidden sections and `src/lib/letterhead.ts` keep ours. The app name «ادارة المعدات الثقيلة» is generic and stays. Tests: `tests/siteBrand.test.cjs`.
- The colours (owner 2026-12-28, on the /ui-kit section «هوية تكوين»: «الكحلي اساسي», then «لا خليك عالكحلي» after the gold was tried as the primary and as small touches): the same setting also puts `data-brand` on `<html>` (`app/layout.tsx`), and the block `[data-brand='takween']` of `src/index.css` gives the navy of that logo to the brand-bearing tokens (`--primary`, its hover and contrast, `--ring`, `--fg`) in place of our black. The functional colours are the same on both sites, the gold stays in the logo, and dark mode keeps our own light primary. Our key has no block, so our site is unchanged (`tests/siteBrandColours.test.cjs`).

### Foreman assignments

- 2026-10-22 (`AGENTS.md`, 0143 to 0145): the links filter ONLY the company and project selectors of the movement entry form and restrict no read or write. One exception since 0251 (owner 2026-12-16, «الشركات والمشاريع تظهر فقط المسندة له»): the foremen's hours page and writer (`hours.foreman_entry`) see and write only the units of the assigned companies / projects, and unlike the movement form a foreman without any link gets NO unit (owner 2026-12-17, «لا شوف بالنسبة للساعات لازم يكون باسناد»; the link-less «every unit» migration of 2026-12-16 was dropped unapplied); movements are untouched. **Superseded by migration 0262, itself reversed by 0263 (below)** (owner 2026-12-20, «هل نقدر نخلي المعدات حق ساعات التشغيل تصير تظهر معداته فقط؟ بغض النظر عن الاسناد», then «ايوه اعتمدها، اللي سجل دخولها بس»; rehearsed rolled back on production — every foreman's rows were all his own entries, the sort and `invalid_sort` worked — and APPLIED 2026-12-20 on his «Rehearse and apply»; the page's sort UI is pushed and deployed 2026-12-20 (ea75724)): a foreman sees and writes ONLY the cards one of whose visits (`equipment_card_visits`) has a project ENTRY he recorded himself (`entry_exit_logs.supervisor_id = auth.uid()`), whatever his assignments; units entered by anyone else show to no foreman and sales enters them on its own page; `foreman_card_allowed` is dropped; the writer's refusal stays `card_not_assigned`. **Reversed by migration 0263 the same day** (owner 2026-12-20, «رجعها بالاسناد»; rehearsed rolled back — every foreman's rows inside his assignments, the sort kept — and APPLIED on production 2026-12-20 on his «Rehearse, apply and push»): `foreman_card_allowed` is re-created verbatim from 0251, the slots (verbatim 0252) and the writer (verbatim 0251) read it again, so the assignment rule stands again (the 0176 rule: a company linked without projects = all its projects, no link = no unit); the 0262 sort stays (`tests/foremanHoursBackToAssignments0263.test.cjs`). Never reintroduce RLS scoping by `profile_companies` or `profile_projects` without his explicit request.
- 0176 model: a linked company with no project rows means all its projects; project rows narrow their company; taking a company off drops its projects. With no links the form offers every company and project.
- 2026-11-24, «نبغى نخلي اسنادات الشركات والمشاريع للمستخدمين مهمة منفصلة عن صفحة المستخدم، لانها ممكن تنسند لادوار غير الادمن»: Settings › «اسناد الشركات والمشاريع» (`/settings/assignments`, 0212) with its own key `users.assignments`; the user page shows them read-only with «تعديل الاسناد» opening the same dialog. The user page form has no company or project field.
- Through `admin_set_profile_assignments` (0212) and the screens, a caller who is not the admin never changes his own assignments (companies widen a `movements.read` scope of `companies`) nor an admin's. This lock is NOT complete: see «Not built, deferred, open».
- 2026-12-17, «فيه عندنا رئيس فورمين, نبغاه يدخل ساعات معداته فقط»: that is /hours with `hours.foreman_entry` (0251): only the units of his assigned companies / projects; he does not get `hours.manage`. On that day one foreman lead had no company link, so he sees no unit until his projects are set on «اسناد الشركات والمشاريع» (the hours need an assignment, the same day's decision above).
- 2026-11-24, «خليه مقتصر على الفورمينس ورئيس الفورمين»: the Settings page lists only the roles `supervisor` and `foreman_lead` (`ASSIGNMENT_ROLE_KEYS`), always, not as a filter. A display choice of that page only: the writer keeps its key, and every other screen finds foremen by `movements.site.create` (`foremanRoleKeys`, the admin aside).
- 2026-11-24 look decisions: «نموذج 2», the table shows counts only so rows keep one height; «خلي الجدول اليمين له حد, بدون سكرول», no sideways scroll; «فيه مشكلة في الاسماء, ماكول منها», names wrap, never cut with «…»; «خلي القائمة الجانبية ثابتة حتى لو مو مختار احد, واضف انيميشن», from `xl` the side panel stays with nobody picked and animates on each pick.
- The dialog's fields use `src/components/data-list/AsyncMultiSelect` (Radix Popover). Do not switch back to `src/components/AsyncMultiSelect`: it portals its list to the body and a click on it closed the modal dialog.
- 2026-11-07, «لما اسند 6 مشاريع … تختفي المشاريع»: `manage-user` writes only the companies that changed; deleting and re-inserting every link fired the 0176 prune trigger and wiped the projects.
- Trap: `manage-user` still replaces the company links with the list it receives, so the user page reads `profile_companies` right before the call and sends the stored list unchanged; a failed read saves nothing (`userAssignmentsCompaniesLoadError`). Never send it an empty or stale list.

## Database

### Latest definitions and gates

| Object | Gate / rule | Latest |
| --- | --- | --- |
| `permission_scope`, `current_permissions` | The `profile_roles` assignment of an ACTIVE role only. No session, profile, assignment, active role or known key: nothing. Unscoped key answers `all`. | 0150 |
| `is_admin()` | The admin assignment in `profile_roles`. | 0150 |
| `admin_upsert_role`, `admin_set_role_permissions`, `admin_delete_role` | `is_admin()` AND `settings.roles`; advisory key `hashtextextended('roles_system', 0)`; `admin_only` keys on `admin` only, every `requires` granted, admin loses nothing. | 0126 |
| `admin_assign_profile_role` | The admin, or `users.manage` within the 0211 limits; role must exist and be active. | 0211 |
| `admin_set_profile_assignments(profile, company_ids, project_ids)` | `users.manage` OR `users.assignments`; one call replaces both sets. | 0212 |
| `profile_is_admin_user`, `profile_is_workshop_user` | SECURITY DEFINER, read outside the caller's RLS. | 0211, 0158 |
| `update_profiles` | Own row, or `users.manage`; an admin's row only with `settings.roles`. | 0211 |
| `delete_profiles` | `users.manage` only (never the own-row rule); an admin's row only with `settings.roles`. | 0211 |
| `select_profiles` | Own row, or `users.read` `all`, or `workshop` through `profile_is_workshop_user` (active non-admin role holding `movements.workshop.create`). | 0158 |
| `profile_names` | `role` is the ASSIGNED role; three columns, never add one. | 0152 |
| photo policies, `can_delete_any_log_photo` | Another user's photo needs `delete_any` AND the `photos.manage` scope on its movement. | 0158 |
| `get_last_movement` | Visit details only when `can_access_movement`; project and foreman names also for a create-key holder. | 0158 |
| `classify_workshop_entry` | The key plus `can_access_movement` on the entry. | 0158 |
| `roles.is_system` | True for `admin` only. | 0151 |

- `permissions`, `roles`, `role_permissions`, `profile_roles`, `role_changes` and `app_settings` have SELECT grants and SELECT policies only (0126; no later migration adds a write grant or policy). Every write goes through the SECURITY DEFINER functions above. Never add a client write policy or grant to them. `profile_roles` is read as own row or `users.manage`; `role_changes` only with `settings.roles`.
- `profile_companies` keeps the 0127 policies: INSERT / UPDATE / DELETE for `users.manage` with no other condition (see «Not built, deferred, open»); SELECT own rows or `users.manage`.
- `movement_scope_allows` (latest 0145): the scope `companies` is the caller's own rows plus PROJECT movements of a company in his `profile_companies`. Keys that accept that scope: `movements.read`, `movements.photos.manage`, `movements.site.driver_change` and `home.foreman`. `movements.site.create` accepts only `own` / `all`, so a company link never grants recording.
- `profiles.role` does not exist (0156). `Profile.role` in `src/lib/types.ts` is a deprecated optional field kept only so the extracting screen compiles; always undefined.
- `profile_projects` (0176): no client write policy; SELECT = own rows or `users.manage`. Triggers: `enforce_profile_project_company` (BEFORE INSERT, `project_company_not_assigned`) and `prune_profile_projects_on_company_unlink` (AFTER DELETE on `profile_companies`).
- `profile_assignments` (0176) is `security_invoker = true`. `user_assignment_list` (0212) is a deliberate, reviewed `security_invoker = false` exception like `profile_names`: its WHERE returns rows (users who are not admins) only to `users.manage` or `users.assignments` holders, so no table policy is widened. Anon reads neither and cannot execute the writer.

### Error tokens

- `admin_assign_profile_role`: `admin_required` (42501), `user_not_found` / `role_not_found` (P0002), `role_inactive`, `cannot_change_own_role`, `cannot_change_own_admin`, `last_admin` (55000), `admin_role_admin_only` (42501). The user form shows them under the role field (`ASSIGN_ROLE_FIELD_CODES`).
- Role writers (0126): `admin_required`, `invalid_permissions_payload`, `duplicate_permission`, `unknown_permission`, `invalid_permission_scope`, `admin_only_permission`, `missing_required_permission` (22023), `admin_role_locked`, `system_role_locked`, `role_in_use` (55000).
- `admin_set_profile_assignments`, mapped by `assignmentSaveMessage` in `src/lib/foremanAssignments.ts`: `cannot_change_own_assignments` (55000) to «ما تقدر تعدل اسناد حسابك.»; `admin_role_admin_only` (42501) to «اسناد حساب الادمن يعدله الادمن فقط.»; `users_manage_required` (42501) to `foremanAssignmentsNotAllowed`; `project_company_not_assigned` (23503) to `foremanAssignmentsProjectOutside`; `invalid_profile` / `invalid_company` / `invalid_project` (22023) to `foremanAssignmentsStale`.

### Permission keys

Keys whose name says what they gate and that carry no trap are left out (equipment / drivers / companies / lessors read, create, edit, delete, import). Keys of other areas are in their own feature files (`sales.*`, `purchasing.*`, `installments.*`, `receivables.*` with one key per tab since 0312, `equipment.documents.*`, `movements.site.add_past_visit`, `inquiry.view`). Client: «nav» = `src/lib/navPermissions.ts`, «action» = `src/lib/actionPermissions.ts`.

| Key | What it gates, and the trap | Catalogue | Client |
| --- | --- | --- | --- |
| `home.admin` / `home.foreman` / `home.workshop` | Which home renders (precedence above); «الرئيسية» passes on any of them. `home.workshop` `all` = the managers' home with the embedded log. | 0126 | nav `dashboard`, `planShell` |
| `movements.read` | Scopes `own` / `site` / `workshop` / `companies` / `all`; `/logs` opens on every scope but `own`; decides the foreman home's list. | 0126 | nav `logs`, `movements/:id` |
| `movements.site.create` | Project movements; scope `all` also lists every open visit at exit; defines who counts as a foreman in pickers and the user page. | 0126 | nav `movements/new`; action form; `/api/movements` |
| `movements.workshop.create` | Workshop movements; WITHOUT the site key it gives the workshop form; the workshop home forces that form (`forceWorkshopForm`). | 0126 | as above |
| `movements.photos.manage` / `.delete_any` | Own photos by scope / anyone's photos (see 0158 rule). | 0126 | action detail; photo API routes |
| `movements.edit_delete` | «خيارات» edit and delete. | 0126 | action; `/api/movements/[id]` |
| `movements.exit_cross_context` | A site exit may close another user's visit. | 0126 | action form |
| `movements.notify_foreman` | Gates `request_workshop_arrival_notice` (0156), which has no caller since 0196 (`movements.md`); the API route is gone. Retired in use, still in the catalogue. | 0126 | none |
| `movements.export` | Excel export of the log, visits and fleet tables; the PDF print page. `enforced_in = interface`. | 0126 | nav `print/export`; LogsScreen, VisitsTable, FleetMiniTables |
| `movements.activity`, `movements.import` | Hidden entries (URL only); a role holding only one lands there. | 0126, requires 0134 | nav |
| `equipment.edit` | Also required by `/api/afaqy/sync` beside `settings.integrations`. | 0126 | action |
| `equipment.tracker_link` | Only together with `settings.integrations` (the field lists Afaqy units). | 0126 | action |
| `equipment.location.view` | The location card; `/api/afaqy/position` and `/stats`. | 0126 | action |
| `equipment.quick_create` | Scope `site` / `workshop` / `all` by form. | 0126 | action form |
| `lessors.edit` | Suppliers and also `/settings/banks`. | 0126 | nav, action |
| `users.manage` | Users pages, both Edge Functions, role assignment, profile updates. NOT admin only since 0211. | 0126, 0211 | nav `users` (hidden), `users/:id`, `settings`, `settings/assignments` |
| `hours.manage` | «التشغيل: ادخال الساعات» (0254, owner 2026-12-17): type, save, delete a month, standard hours, note, «ارسال» on «ساعات التشغيل» (`/operations/hours`) and the hidden `/sales/months`; replaced `sales.manage` in the six hours writers. Requires `sales.view` (the page still reads through it). Granted on day one to the roles holding `sales.manage` (admin, المبيعات). Group `operations` («التشغيل»). | 0254 | hub `canManage`, CardMonthsBatch, card page `canRecordHours` |
| `hours.approve` | «التشغيل: اعتماد الساعات» (0254): approve, return, «ارجاع للفورمان», hold / release (also a hold or release inside a sales invoice); replaced `sales.approve` in the five hours writers, which keeps only the card pricing approval. Requires `sales.view`. Granted on day one to the roles holding `sales.approve` (admin). | 0254 | hub `canApprove`, SalesInvoiceNew `canApprove` |
| `hours.foreman_entry` | The foremen's «ساعات التشغيل» (/hours) and its writer: only the units of the user's assigned companies / projects (`foreman_card_allowed`, the 0176 rule); a user with no company link sees no unit (owner 2026-12-17, «لازم يكون باسناد»). 0262 (owner 2026-12-20) limited it to the units whose project entry he recorded himself; 0263 reversed that the same day (owner «رجعها بالاسناد»; rehearsed rolled back — every foreman's rows inside his assignments, the sort kept — and APPLIED on production 2026-12-20 on his «Rehearse, apply and push»): the assignment rule above stands again, the 0262 sort stays. Granted to `supervisor` and `foreman_lead`, not to admin. Since 0254 in the group «التشغيل», named «التشغيل: ادخال ساعات الفورمان». See `purchasing-sales-cards.md`. | 0251, 0254 | nav `hours` |
| `users.assignments` | The assignments page and writer without the rest of `users.manage`; held by the admin role, not admin only. The role «المبيعات» held it until 0254 took it off (owner 2026-12-17, «خلي الاسنادات لي بس»). | 0212 | nav `settings`, `settings/assignments`; `canManageAssignments` |
| `settings.roles` | The roles page and every role writer; admin only. Also the client's "is admin" test and the gate of `/ui-kit` and `/sales-structure` (`rolesPageAccess`). | 0126 | nav `settings/roles` |
| `settings.integrations` | WhatsApp status, Afaqy units and sync. | 0126 | nav, action |
| `extracting.view` | The extraction page and its API routes (another agent's feature, `AGENTS.md`). | 0128 | `settings/extracting` page gate and the `settings` hub entry (2026-12-10) |
| `reports.view` | RETIRED by 0180 (grants, then the row). | removed | none |
| `map.view` | RETIRED by 0130 (map cancelled 2026-10-14). | removed | none |

## Code notes

- Server: API routes call `has_permission()` with the caller's token and accept exactly `true` (`requirePermission` in `src/lib/server/adminRequest.ts`). `create-user` / `manage-user` check `users.manage` as the caller (anon key plus the caller's Authorization header); the service role is used only for the privileged writes.
- `pageGate` gives an unknown page a gate nothing passes; `src/App.tsx` replaces a URL the shell does not open with `shell.landing`.
- Master-data writes read back their rows (`.select('id')`, `refusedByPolicy`): a refused UPDATE / DELETE matches no row without an error, so never treat "no error" as saved.
- Pickers find people by key, not role name (`src/lib/rolePermissionHolders.ts`).
- The roles page warns (never blocks) on combinations that do not work (`selectionWarnings` in `src/lib/rolesAdmin.ts`). Its group `reports` holds only `inquiry.view`, labelled «الاستعلام».
- `user_assignment_list`'s company filter (`company_ids` overlaps) is applied by the screen, not `applyListFilters` (`USER_ASSIGNMENT_COLUMN_FILTERS`).

## Not built, deferred, open

- The assignments page and the user page's «تعديل الاسناد» were never checked in a signed-in browser.
- The assignments page lists by role key, not by permission: a new foreman role will not show there until `ASSIGNMENT_ROLE_KEYS` changes. Waits for the owner if it matters.
- FOR THE OWNER, open since 0211: the own / admin locks of 0212 hold for a `users.assignments`-only holder, but not for a `users.manage` holder who is not the admin. The code shows two ways around them:
  - Directly through PostgREST: the 0127 policies on `profile_companies` test `users.manage` alone. He can insert, update or delete any row, his own and an admin's included. `profile_projects` has no client write policy, so this path reaches companies only. A company link with no project rows means every project of that company.
  - Through `manage-user` `update`: it writes `company_ids` with the service role for any non-admin target, the caller himself included. It has no self check; only an admin target is refused.
- What such a write gives:
  - On his own account: if his role holds `movements.read`, `movements.photos.manage` or `movements.site.driver_change` with the scope `companies`, a linked company widens it to read that company's project movements (visits, photos, driver changes), add photos to them, and change the driver on their open visits. He gains no recording right, and his movement form shows the linked companies.
  - On an admin's account: nothing more is read (the admin's scopes are `all`), but the admin's movement form selectors become narrowed to the inserted companies.
- Sober context: the same key already lets him create an account of any non-admin role with a password he chooses (`create-user`) and reset any non-admin user's password (`manage-user`). So the hole gives no right that such a role could not already give him. It does break the stated 0212 rule.
- The fix, if wanted, is the owner's call: add the 0211 / 0212 locks to the `profile_companies` write policies (or leave writes to `admin_set_profile_assignments` only), and add a self check to `manage-user`.
- Left in place, not asked to remove: `movements.notify_foreman` with its function, and `app_settings.roles_system` with `set_roles_system_enabled`.

## Replaced

- The Takween account (owner 2026-12-07, «نبغى نسوي حساب لمستخدم تكوين, بحيث يشوف دخولياته»): migration 0226 added a `movements.read` scope `takween` (the movements of Takween-owned units, projects and workshop), a role «تكوين» and an owner lock on the equipment screens (`src/lib/ownerScope.ts`); it was applied and pushed that day and never assigned to a user. CANCELLED in full on his word on 2026-12-09 («ابغاك تلغي الي سويته بالكامل»): the screens are back to before `58c5dd3`, and migration 0233 deletes the role and restores the 0145 policy `select_entry_exit_logs`, the 0127 `can_access_movement`, the 0126 catalogue row of `movements.read` and the two scope checks (it refuses to run while a user holds the role or another role carries the scope). 0233 was APPLIED on 2026-12-09 on his «طبق 0233 وارفع» and the screens pushed with it; rehearsed rolled-back first: each of the 20 users read exactly the same movements before and after (through the policy and through `can_access_movement`), the role and its four grants went, the scope can no longer be granted; 238 migrations local = remote, lint clean. The file of 0226 stays in the migration history. Do not rebuild it without his word. Test: `tests/takweenUndo0233.test.cjs`.
- The inactive start behind `roles_system` with the frozen `legacy_role_permissions` mapping and the admin parity rule: gone with stages 0150 to 0156. `wave23Nav`, `wave23Shell` and `wave24Actions` tests still name the "system off" equivalence.
- Dropped: `profiles.role`, `current_user_role()`, `legacy_role_permissions()`, `admin_set_user_role`, the sync trigger, `admin_roles_system_offenders()` / `_preview()` (0154, 0156). Accounts created between 0154 and 0156 got the placeholder `monitor`.
- Companies and projects in the user page form (owner 2026-11-05): moved to the dialog by 0212; the `assignedProjects*` translation keys remain from it. A page «اسنادات الفورمينات» was built and removed on 2026-11-05.
