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
- Shell precedence: `home.admin`, then `home.foreman`, then `home.workshop`. 2026-10-13: with no home key, the admin shell WITHOUT the dashboard, landing on the first passing section in menu order (listed entries before hidden ones); with nothing but `extracting.view`, `/extracting`; else «لا توجد صلاحيات».
- 2026-10-28, «رئيس الفورمين … لسى مايعرض الا حركاتي»: a foreman home with `movements.read` `all` / `site` / `companies` shows the admin log embedded on «المشاريع», with `workshop` on «الورشة», with `own` his own site rows. RLS decides the rows; the stat cards stay his own. `planShell` and `homeScope.ts` hold the same rule: change both.
- On `/logs`, classification is offered to `movements.workshop.classify` holders WITHOUT `home.admin` only (`selfClassify`), so the admin's log is unchanged.
- Settings cards and cross-page links show only when the shell opens their page.
- Screen decisions are presentation only; for display the scope `companies` is treated like `site` and the database decides.

### The Takween account (0226)

- 2026-12-07, «نبغى نسوي حساب لمستخدم تكوين, بحيث يشوف دخولياته». His answers the same day: the movements of the units whose owner is «تكوين», projects AND workshop; Takween only, not a general "by owner" scope; the account also opens the movement details and photos, the Excel export, the inquiry and the equipment list; the user is an employee, so everything but the movements is narrowed in the screens only.
- The scope `takween` is accepted by `movements.read` ONLY. It reads the movements (both contexts) of the units whose `equipment.ownership_status` is `takween` NOW, plus the rows the user recorded. The owner as it is today decides: a unit that leaves Takween takes its old movements out of the scope, a unit that joins brings its history in.
- The role «تكوين» (`takween`, a custom role): `movements.read` = `takween`, `movements.export`, `inquiry.view`, `equipment.read`. No home, so the admin shell without the dashboard, landing on the log; no recording, no edit. The owner creates the user and gives him the role from the users page.
- Another owner (F, B) is NOT covered: it needs its own scope value and migration, on his word.

### Foreman assignments

- 2026-10-22 (`AGENTS.md`, 0143 to 0145): the links filter ONLY the company and project selectors of the movement entry form and restrict no read or write. Never reintroduce RLS scoping by `profile_companies` or `profile_projects` without his explicit request.
- 0176 model: a linked company with no project rows means all its projects; project rows narrow their company; taking a company off drops its projects. With no links the form offers every company and project.
- 2026-11-24, «نبغى نخلي اسنادات الشركات والمشاريع للمستخدمين مهمة منفصلة عن صفحة المستخدم، لانها ممكن تنسند لادوار غير الادمن»: Settings › «اسناد الشركات والمشاريع» (`/settings/assignments`, 0212) with its own key `users.assignments`; the user page shows them read-only with «تعديل الاسناد» opening the same dialog. The user page form has no company or project field.
- Through `admin_set_profile_assignments` (0212) and the screens, a caller who is not the admin never changes his own assignments (companies widen a `movements.read` scope of `companies`) nor an admin's. This lock is NOT complete: see «Not built, deferred, open».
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
| `select_entry_exit_logs` | Own rows, or the `movements.read` scope: `all`, `site`, `workshop`, `companies` (project rows of his `profile_companies`), `takween` (units owned by Takween, both contexts). | 0226 |
| `can_access_movement` | The same rule per movement: own row, `movement_scope_allows`, or the scope `takween` with a Takween-owned unit. Behind the photos, their Storage objects, the driver changes, the audit rows and the masked reads. | 0226 |

- `permissions`, `roles`, `role_permissions`, `profile_roles`, `role_changes` and `app_settings` have SELECT grants and SELECT policies only (0126; no later migration adds a write grant or policy). Every write goes through the SECURITY DEFINER functions above. Never add a client write policy or grant to them. `profile_roles` is read as own row or `users.manage`; `role_changes` only with `settings.roles`.
- `profile_companies` keeps the 0127 policies: INSERT / UPDATE / DELETE for `users.manage` with no other condition (see «Not built, deferred, open»); SELECT own rows or `users.manage`.
- `movement_scope_allows` (latest 0145): the scope `companies` is the caller's own rows plus PROJECT movements of a company in his `profile_companies`. Keys that accept that scope: `movements.read`, `movements.photos.manage`, `movements.site.driver_change` and `home.foreman`. `movements.site.create` accepts only `own` / `all`, so a company link never grants recording.
- The scope `takween` (0226) is NOT in `movement_scope_allows`: only the policy `select_entry_exit_logs` and `can_access_movement` know it, and only `movements.read` accepts it (`permissions_scopes_shape` and `role_permissions_scope_check` list the six scope values). A function that tests `permission_scope('movements.read') = 'all'` (`get_all_equipment_last_movement`, the audit rows of deleted movements) refuses it. A new place that reads movements must go through one of the two definitions, never through `has_permission('movements.read')` alone.
- The equipment table stays readable by every signed-in user (`select_equipment`, 0004): for the scope `takween` the equipment list, the unit page, the inquiry and the general search are narrowed by the screens only (owner 2026-12-07).
- `profiles.role` does not exist (0156). `Profile.role` in `src/lib/types.ts` is a deprecated optional field kept only so the extracting screen compiles; always undefined.
- `profile_projects` (0176): no client write policy; SELECT = own rows or `users.manage`. Triggers: `enforce_profile_project_company` (BEFORE INSERT, `project_company_not_assigned`) and `prune_profile_projects_on_company_unlink` (AFTER DELETE on `profile_companies`).
- `profile_assignments` (0176) is `security_invoker = true`. `user_assignment_list` (0212) is a deliberate, reviewed `security_invoker = false` exception like `profile_names`: its WHERE returns rows (users who are not admins) only to `users.manage` or `users.assignments` holders, so no table policy is widened. Anon reads neither and cannot execute the writer.

### Error tokens

- `admin_assign_profile_role`: `admin_required` (42501), `user_not_found` / `role_not_found` (P0002), `role_inactive`, `cannot_change_own_role`, `cannot_change_own_admin`, `last_admin` (55000), `admin_role_admin_only` (42501). The user form shows them under the role field (`ASSIGN_ROLE_FIELD_CODES`).
- Role writers (0126): `admin_required`, `invalid_permissions_payload`, `duplicate_permission`, `unknown_permission`, `invalid_permission_scope`, `admin_only_permission`, `missing_required_permission` (22023), `admin_role_locked`, `system_role_locked`, `role_in_use` (55000).
- `admin_set_profile_assignments`, mapped by `assignmentSaveMessage` in `src/lib/foremanAssignments.ts`: `cannot_change_own_assignments` (55000) to «ما تقدر تعدل اسناد حسابك.»; `admin_role_admin_only` (42501) to «اسناد حساب الادمن يعدله الادمن فقط.»; `users_manage_required` (42501) to `foremanAssignmentsNotAllowed`; `project_company_not_assigned` (23503) to `foremanAssignmentsProjectOutside`; `invalid_profile` / `invalid_company` / `invalid_project` (22023) to `foremanAssignmentsStale`.

### Permission keys

Keys whose name says what they gate and that carry no trap are left out (equipment / drivers / companies / lessors read, create, edit, delete, import). Keys of other areas are in their own feature files (`sales.*`, `purchasing.*`, `installments.*`, `equipment.documents.*`, `movements.site.add_past_visit`, `inquiry.view`). Client: «nav» = `src/lib/navPermissions.ts`, «action» = `src/lib/actionPermissions.ts`.

| Key | What it gates, and the trap | Catalogue | Client |
| --- | --- | --- | --- |
| `home.admin` / `home.foreman` / `home.workshop` | Which home renders (precedence above); «الرئيسية» passes on any of them. `home.workshop` `all` = the managers' home with the embedded log. | 0126 | nav `dashboard`, `planShell` |
| `movements.read` | Scopes `own` / `site` / `workshop` / `companies` / `takween` / `all`; `/logs` opens on every scope but `own`; decides the foreman home's list. `takween`: the three log tabs, and the equipment screens show Takween units only. | 0126, 0226 | nav `logs`, `movements/:id` |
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
| `users.assignments` | The assignments page and writer without the rest of `users.manage`; held by the admin role, not admin only. | 0212 | nav `settings`, `settings/assignments`; `canManageAssignments` |
| `settings.roles` | The roles page and every role writer; admin only. Also the client's "is admin" test and the gate of `/ui-kit` and `/sales-structure` (`rolesPageAccess`). | 0126 | nav `settings/roles` |
| `settings.integrations` | WhatsApp status, Afaqy units and sync. | 0126 | nav, action |
| `extracting.view` | The extraction page and its API routes (another agent's feature, `AGENTS.md`). | 0128 | `planShell` `externalLanding` |
| `reports.view` | RETIRED by 0180 (grants, then the row). | removed | none |
| `map.view` | RETIRED by 0130 (map cancelled 2026-10-14). | removed | none |

## Code notes

- Server: API routes call `has_permission()` with the caller's token and accept exactly `true` (`requirePermission` in `src/lib/server/adminRequest.ts`). `create-user` / `manage-user` check `users.manage` as the caller (anon key plus the caller's Authorization header); the service role is used only for the privileged writes.
- `pageGate` gives an unknown page a gate nothing passes; `src/App.tsx` replaces a URL the shell does not open with `shell.landing`.
- Master-data writes read back their rows (`.select('id')`, `refusedByPolicy`): a refused UPDATE / DELETE matches no row without an error, so never treat "no error" as saved.
- Pickers find people by key, not role name (`src/lib/rolePermissionHolders.ts`).
- The scope `takween` in the screens: `equipmentOwnerLock(permissions)` in `src/lib/ownerScope.ts` answers `'takween'` when `movements.read` is `takween`, else `null`. With a lock every equipment read carries `ownership_status = <lock>` server-side: the equipment list (rows, total, state counts; the owner and supplier filters are not offered), the unit page and the inquiry (another owner's unit reads as not found; the recent units are filtered too) and the general search (`ownerColumn` of the equipment group). A new screen that lists or opens equipment must apply it. Tests: `tests/takweenScope.test.cjs`, `tests/takweenScope0226.test.cjs`.
- The roles page warns (never blocks) on combinations that do not work (`selectionWarnings` in `src/lib/rolesAdmin.ts`). Its group `reports` holds only `inquiry.view`, labelled «الاستعلام».
- `user_assignment_list`'s company filter (`company_ids` overlaps) is applied by the screen, not `applyListFilters` (`USER_ASSIGNMENT_COLUMN_FILTERS`).

## Not built, deferred, open

- Migration 0226 (the scope `takween` and the role «تكوين») was rehearsed (rolled back: the admin and the monitor read the same 1798 movements before and after, a user given the role reads exactly the 307 movements of Takween-owned units and `can_access_movement` follows) and APPLIED on 2026-12-07 on the owner's «طبق الجميع وارفع», and its screens were pushed the same day. The role is assigned to nobody yet: the owner creates the user and gives him the role. Never checked with a signed-in Takween account.
- Left as it is for the scope `takween`, the owner's «screens only» choice: `get_equipment_presence` / `get_last_movement` called directly still answer any unit's state, open flags and times (the visit details stay masked by `can_access_movement`); `equipment`, `equipment_code_changes` and the master lists stay readable through the API; the log's filter lists still name every owner, foreman, company and project (another owner just returns no rows).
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

- The inactive start behind `roles_system` with the frozen `legacy_role_permissions` mapping and the admin parity rule: gone with stages 0150 to 0156. `wave23Nav`, `wave23Shell` and `wave24Actions` tests still name the "system off" equivalence.
- Dropped: `profiles.role`, `current_user_role()`, `legacy_role_permissions()`, `admin_set_user_role`, the sync trigger, `admin_roles_system_offenders()` / `_preview()` (0154, 0156). Accounts created between 0154 and 0156 got the placeholder `monitor`.
- Companies and projects in the user page form (owner 2026-11-05): moved to the dialog by 0212; the `assignedProjects*` translation keys remain from it. A page «اسنادات الفورمينات» was built and removed on 2026-11-05.
