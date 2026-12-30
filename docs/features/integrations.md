# Integrations and operations: Afaqy, WhatsApp notices, the workshop link, sign-out diagnostics, backups

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/integrations.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Afaqy (owner request 2026-10-08)

- No write endpoint of Afaqy is ever called.
- Credentials are server env only: `AFAQY_USERNAME`, `AFAQY_PASSWORD`, optional `AFAQY_API_URL` (default `https://api.afaqy.pro`); never `NEXT_PUBLIC_`. The token is cached in server memory; the password, the token and the provider's text are never logged.
- Gated by permission keys, not «admin only»: `settings.integrations` (`/api/afaqy/units`, `/api/afaqy/sync`, Settings › «ربط افاقي») and `equipment.location.view` (`/api/afaqy/position`, `/api/afaqy/stats`, the «الموقع الحالي» card, the admin home block), through `requirePermission`.
- One Afaqy unit per equipment: `equipment.tracker_unit_id/name/linked_at` (0122), partial unique index `equipment_tracker_unit_id_key`.
- The auto-link reads the code in the first parentheses of the unit name, `(A055) 8631 URA`, matching the current code, then a previous code. Conflicts are reported; an existing link is never overwritten without `force`.
- Admin home statistics (2026-10-26) cover the program's active fleet of Al-Azani and third-party F only (`is_active AND status = 'active'`, `ownership_status in ('alazani', 'third_party_f')`). `/api/afaqy/stats` reads only the unit and its tracker (`id,code,type,tracker_unit_id`): no figure uses the program's state, and reading the computed field `equipment_state` cost about 0.9 ms a unit (466 ms against 3 ms for the 335 units, 2026-12-23, owner «ابدأ بالرئيسية»). Each caller's figures are kept five minutes in the server instance's memory (`STATS_CACHE_MS`, keyed by the caller's verified user id, after the permission check; only a successful answer is kept), the same five minutes as the Afaqy unit list behind them. A kept answer keeps its `generatedAt`, which the card prints as «اخر تحديث»; when Afaqy is down it answers until it is five minutes old, then the route asks again and the card shows its error, never older figures (`tests/adminHomeReads0280.test.cjs`).
- «متصلة» is APPROXIMATED: a last message within 24 hours (`AFAQY_ONLINE_MS`, owner «خليها 24 ساعة»). Afaqy's live state is not in its data and `vCon` does not match it. «بدون اشارة»: never sent a message, or unknown to Afaqy.
- The satellite state is not shown (owner: «بدون اقمار ماتهمني، يهمني اخر اشارة لها»).
- The last message (`last_update.dts`, else `dtt`) is kept OUT of the `AfaqyUnit` DTO of the position route.

## WhatsApp movement notices (UltraMsg, 0110, 0196)

- Sent server-side only, from fixed templates, to a recipient resolved in the database; no function takes a recipient, number or text from the client.
- A failed send never delays or fails a movement: the movement route schedules it with `after()` and `sendMovementNotice` never throws.
- Credentials are server env only: `ULTRAMSG_INSTANCE_ID`, `ULTRAMSG_TOKEN`; never `NEXT_PUBLIC_`. Logs carry only a fixed label, an id and a short code, never a number, a text, a token or a raw error.
- Every saved movement except a project ENTRY calls `prepare_movement_notice` (latest 0196; the recorder or `movements.edit_delete`, a movement created within 10 minutes, one notice per movement and kind, never to the caller). A workshop ENTRY / EXIT during an open project visit gives `workshop_entry` / `workshop_return` to its foreman; otherwise the old `workshop_exit` / `site_exit` rules. Texts: `docs/features/movements.md`.
- «ابلاغ الفورمان» (manual `workshop_arrival`) is REMOVED since 0196. Left in the database, unused, do not revive without the owner: `request_workshop_arrival_notice`, `prepare_movement_exit_notice`, the key `movements.notify_foreman`; stored `workshop_arrival` rows stay readable.
- Accepted disclosure (0110; the owner accepted it, since they phone each other today): the notice functions return the recipient's mobile to their CALLER, because the sending server runs with that caller's token. The returned row carries only the columns the message needs; do not widen it.
- `movement_notices` is written only by the definer functions (clients hold SELECT only); read policy `select_movement_notices` is latest in 0127. The recipient's mobile comes from `profile_contacts` (`AGENTS.md`, «Users and notices»).

## The workshop link: our workshop and project movements on Takween's site (0311)

State 2026-12-30: WRITTEN, not applied, not deployed, never run against a database. It stays off until it is set up (below).

Owner 2026-12-29 (workshop) and 2026-12-30 (projects): Takween's units are recorded on OUR site; every workshop and project movement of a unit with `ownership_status = 'takween'` is copied to Takween's own database, with its photos, the old ones too, with no mark on the copy. One way. The names say «workshop» because the link began there; they cover both. A failed copy never blocks or delays our movement and is retried. A unit missing there is never created: the copy stops for it and is reported.

- Two AFTER triggers (`entry_exit_logs_workshop_link`, `entry_exit_photos_workshop_link`) queue every insert, delete and change of what the payloads carry (for a project movement also its project, driver, exit purpose and contractor code) and every photo change in `workshop_link_outbox`, whatever path made it; a failure there is only a WARNING. «تغيير السائق» during an open visit writes `movement_driver_changes` only: it is not in the contract, so it is neither queued nor sent. A renamed project or driver record queues nothing by itself; the next delivery of the unit carries the new name.
- The delivery (`src/lib/server/workshopLink.ts`) takes one UNIT at a time (`workshop_link_claim`) and sends its two whole chains as they are now, an empty one too, so repeats, late rows, edits, deletes and photo changes all go the same way: the workshop chain to `workshop_copy_apply_unit`, then, only when that one is ok, the project chain to `project_copy_apply_unit`, then the missing photos of both, one at a time, under names the other site announces. Each chain is applied there in `(recorded_at, id)` order and stops at the first movement it refuses. The unit is `sent` only when both chains and all the photos are there; else `failed` with the code of what stopped.
- A project entry carries the driver's ID number and name (the linked record, else the name kept on the movement); an exit carries none, since there it takes the facts of its entry. Our client's name is never sent: every copied visit is under the one company named on the other site.
- When: after the response of the movement routes (`scheduleWorkshopLink`, `after()`); after a classification, which bypasses the routes, through `POST /api/workshop-link/kick`; a visit driver's correction, «اضافة زيارة كاملة» and an Excel import, which bypass them too, are queued and go with the next movement or the daily run; every day at 21:00 Riyadh (`vercel.json`, `CRON_SECRET`); and by «اعادة المحاولة». A pass starts nothing new after 30 seconds; a pass cut in the middle is taken up again after five minutes; a failed unit is retried by later movements after six hours.
- Credentials: two accounts made for the link only, one on each site, signed in from our server; no service-role key and no permission key. Each database names its account in a config row and answers nobody else, an admin included. Ours holds an empty role and can read only the photos it has to send. Server variables, all six or none, never `NEXT_PUBLIC_`: `WORKSHOP_LINK_SOURCE_EMAIL`, `WORKSHOP_LINK_SOURCE_PASSWORD`, `WORKSHOP_LINK_TARGET_URL`, `WORKSHOP_LINK_TARGET_ANON_KEY`, `WORKSHOP_LINK_TARGET_EMAIL`, `WORKSHOP_LINK_TARGET_PASSWORD`. Logs carry a fixed label and a short code only.
- The recorder there is the profile with the SAME EMAIL, or the one an alias set on their side names; without one the unit waits (`recorder_not_found`). Units match by code, then by previous codes; a generated U number also needs the same plate, because both sites give out the same numbers.
- The admin sees «ربط حركات الورشة والمشاريع مع تكوين» on `/settings/afaqy` (`WorkshopLinkSettings`, `workshop_link_status()`, key `settings.integrations`): counts, the stopped units and the reason. It shows nothing while the link is not set up.
- Contracts: `tests/fixtures/workshopLinkPayload.json` and `tests/fixtures/projectCopyPayload.json` (`kind: "project"`), the same files on both sites; `tests/workshopLink0311.test.cjs` pins the hashes of both here, `tests/takweenWorkshopLink.test.cjs` pins the first there. A change of the shape is a new contract number on both sides, theirs first.
- Set-up, in this order: their scripts `supabase/takween/t0002_workshop_link.sql` then `t0003_project_copy.sql` (branch `takween`; t0003 gives the link account's role the keys of a project movement), the account, the company of the project movements (`project_copy_set_company`); 0311 here; the deploy; the six variables; `SELECT public.workshop_link_set_account('<reader account>')`; one movement checked by eye; then `SELECT public.workshop_link_backfill()` once and «اعادة المحاولة». Off again: `UPDATE public.workshop_link_config SET link_user_id = NULL`.

## Automatic sign-out diagnostics (EM-174)

- NOTHING is shown to users (owner 2026-11-01, «مايحتاج تظهر هذي الرسايل للمستخدمين»): no login-screen notice. The owner reads localStorage `auth:lastAutoSignOut` when the case repeats.
- `recordAuthDebug` is the client's `auth.debug` logger, passed as a reference so `tests/authClientOptions.test.cjs` still reads the auth block.
- A SIGNED_OUT while signed in, without the user's own `signOut()` (`userSignOutRef`), is recorded; the next successful sign-in clears it.
- Nothing changes how sessions refresh; JWT expiry and session limits live in the Supabase dashboard.
- «تسجيل الخروج» ends the session of THIS device only (owner 2026-12-16, «في حال سجلت خروج من جهاز ثاني, يسجل خروج من كل الاجهزة, نبغى نلغيها»): `AuthContext` calls `supabase.auth.signOut({ scope: 'local' })`; the library's default scope `global` revoked the user's sessions on every device, which the other devices then met as an automatic sign-out at their next token refresh. No button of the site ends a user's other devices any more (`tests/authAutoSignOut.test.cjs`).

## Daily backup to Google Drive

- Owner 2026-11-19: «حساب الشركة، وبدون تشفير», and, told the repository is PUBLIC, «نفس المستودع».
- The Actions logs are public. Never add an artifact, a cache, `set -x`, a file listing, a `pull_request` trigger or an `rclone sync` / `move` / `purge` to `.github/workflows/backup.yml`. No checkout; rclone `-q`; the dump output goes to `/dev/null`; `permissions: contents: read`.
- Every credential is a GitHub secret: `SUPABASE_DB_URL` (Session pooler string with the password; runners have no IPv6), `SUPABASE_S3_ACCESS_KEY_ID` / `SUPABASE_S3_SECRET_ACCESS_KEY` (they read AND write Storage; the job only reads), `GDRIVE_TOKEN` from `rclone authorize "drive" "eyJzY29wZSI6ImRyaXZlLmZpbGUifQ"` on the company account (scope `drive.file`: only files the job made).
- Daily 00:00 UTC and by hand; read only towards production. Database dumps go to `Equipment Movement Backup/database/daily/<Saudi day>/` (31 days) and `database/monthly/<YYYY-MM>/` (370 days); only these are pruned.
- Every Storage bucket goes to `files/<bucket>/` with `rclone copy --ignore-existing`; nothing under `files/` is ever deleted.
- GitHub runs schedules only from `main` and pauses them after 60 days without activity. Supabase's own 7-day backups hold no Storage files.

### Restore

Into a scratch project, never into production without the owner's word.

1. Download one dated folder and `gunzip *.gz`.
2. `psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "<target Session pooler URL>"`.
3. Files: `rclone copy "gdrive:Equipment Movement Backup/files/<bucket>" "<target S3 remote>:<bucket>"`.

## Open

- Is the `site_exit` notice meant to stay dead? Its recipient is the latest `workshop_arrival` sender, and nothing creates one since 0196.
- The restore has never been shown tested.
- EM-174: the case was never described (after how long, which device).
- Stale texts: `backup.yml` points to `AGENTS.md` for the restore (it is here; the workflow is protected); a comment in `AfaqySection.tsx` still says 30 minutes.
