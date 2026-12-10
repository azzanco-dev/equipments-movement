# Identity extraction page («استخراج بيانات الاقامة»)

Current state, written on 2026-12-10 when the page moved under Settings. The rules for every task are in `AGENTS.md`; its «Working rules» bullet on the extraction feature (another agent's files, the three owner-approved exceptions of 2026-10-12, 2026-10-18 and 2026-11-01) still holds. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

Main code: `src/screens/Extracting.tsx`, `src/components/extracting/`, `src/lib/extracting/`, `app/api/extracting/` (ocr, lookup, publish), `app/extracting/page.tsx` (the old address). Tests: `tests/extractingSettings.test.cjs`, `tests/extracting-publish.test.cjs`, `tests/extractingUpdate.test.cjs`, `tests/extractingEmploymentUpdate.test.cjs`, `tests/extracting-ocr.test.cjs`, `tests/wave23Extracting.test.cjs`.

## Summary

- A residence permit photo is read (OCR), the user reviews the fields, then publishes to the current system (a `drivers` row) and / or ERPNext (a User and an Employee). `create` never touches an existing record; `update` (admin only, `is_admin()`) rewrites the record matched by the residence number, as the `AGENTS.md` exceptions record.
- Gate: the permission `extracting.view` (migration 0128; catalogue group `settings`, «صفحة استخراج النصوص»), on the page (fail closed) and on every route (`requireExtractingAccess`).

## Place: a Settings page (owner 2026-12-10, «ابغاها تكون في الاعدادات»)

- `/settings/extracting`, inside the app shell: page key `settings/extracting` in `src/lib/navPermissions.ts` (`RoutePage`, `PAGE_GATES` = `extracting.view`, `routePageOf`, `ADMIN_SHELL_PAGES`, so the field homes open it too), rendered by `src/App.tsx` (`ExtractingScreen`, back fallback `/settings`). The sidebar marks «الاعدادات» on it. It is no sidebar item; it never was one (it was its own Next route outside the shell).
- The Settings hub shows its card last («استخراج بيانات الاقامة», `extractingCardDesc`, a real `AppLink`) when the shell opens the page. The `settings` entry passes on `extracting.view` too, so a holder reaches the hub.
- Trail «الاعدادات › استخراج بيانات الاقامة» (`pageTrail.ts`), tab title «استخراج بيانات الاقامة · الاعدادات» (`pageTitle.ts`), back button «العودة الى الاعدادات».
- The old address `/extracting` redirects to `/settings/extracting` (server `redirect`); the shell's `externalLanding` is gone.
- Landing: a user whose first open section is the hub and whom the hub admits through `extracting.view` alone lands on the page itself (`settingsOnlyForExtracting`), as on the old route; with another card of the hub he lands on the hub. One combination changed: `extracting.view` plus only a hidden entry (`movements.activity` / `movements.import`) used to land on that hidden page and now lands on the extraction page.

## Field rules (owner 2026-12-10, «وخليها بvalidation واضحة»)

The rules live in `validateExtractionForm` (`src/lib/extracting/form.ts`), shared by the screen and the publish route, so both check the same; the module stays free of imports (the tests load it in a VM), which is why it does not use the Zod schemas of `src/lib/formValidation.ts`. Messages are translation keys (`FIELD_ERROR_MESSAGES`). A required field carries the star; a field is checked when the user leaves it (`checkField` on blur) and on publish; the message shows under the field and the first invalid field is focused.

| Field | Rule |
| --- | --- |
| الاسم بالعربي | required, 2 to 150 characters (`drivers_full_name_check`) |
| الاسم بالانجليزي | optional, 2 to 150 characters (`drivers_name_en_check`) |
| رقم الاقامة | required, 5 to 20 digits |
| الجنسية | a LIST of the seven nationalities the drivers table accepts (`DRIVER_NATIONALITIES`, the 0033 check); the OCR value is mapped («يمني» → «اليمن», `normalizeNationality`), an unknown one stays and shows under the field as «من الصورة: …» with the message to choose; required with ERPNext |
| نوع التوظيف | a LIST of the seven types the drivers table accepts (`DRIVER_EMPLOYMENT_TYPES`, the 0119 check); default «نقدي» |
| الجوال | optional, `+` then 7 to 15 digits |
| البريد | required with ERPNext, an email |
| كلمة المرور | optional, 8 characters or more, never trimmed |
| تاريخ الميلاد / المباشرة / انتهاء الاقامة | DD-MM-YYYY; birth and joining required with ERPNext |
| الراتب | optional, a number with at most two decimals |
| الجنس، اللغة، الشركة | lists; the company required with ERPNext |
| المهنة، القسم | optional; ERPNext refuses a value it does not have, known only when saving |

## Why a save is refused, and what the user sees

Every refusal is a code mapped to a message that names the record or field and what to do (`src/lib/extracting/messages.ts`); a refusal tied to a field also marks and focuses that field (`ERROR_FIELDS`, `publishFieldErrors`). Never the raw database or ERPNext text.

- A field the server refuses: `invalid_field` with `{ field, code }` (`firstInvalidPublishField`), shown under that field. `invalid_payload` stays for a malformed body.
- The driver row (`driverWriteErrorCode`, from the constraint name or the SQL state): the mobile of another driver (`drivers_mobile_number_unique`), a nationality / employment type / name / mobile / residence number the table refuses, a missing «اضافة سائق» or «تعديل السائقين» permission (`42501`). An update that RLS filtered out returns no row and is reported `local_update_forbidden` (it used to say «updated»). An existing driver in `create` mode is «موجود مسبقا», not a refusal.
- ERPNext: the list values (gender, company, employment type, department, designation) are checked BEFORE any ERPNext write (they were checked after the User was created, leaving a User without its Employee). A write ERPNext refuses keeps its step code, refined from ERPNext's text when the cause is known (`erpFailureCode` / `refineErpFailure`): a weak password, a mobile / employee number / username already used, an email that exists or is invalid, a mandatory field missing. ERPNext's own text stays folded under «نص ERPNext الاصلي» in the result card for diagnosis. `erp_employee_exists`, `erp_user_exists` (under the email) and `erp_employee_user_conflict` keep the rules of the 2026-10-18 exception.
- Server side failures (ERPNext not configured, unreachable, its metadata or lists unreadable) say that nothing was saved there and to tell support.
- `forbidden` on a publish in update mode is «تحديث سجل موجود للادمن فقط» (`requestErrorMessageKey`); elsewhere it is the missing page permission.
- After a publish the notice says what was saved and what was not (`publishSummary`): all saved, only the driver, only ERPNext, or nothing. A `partial` ERPNext result (the login created, the Employee not) says so in its card.

## Open

- A `partial` result in `create` mode leaves an ERPNext User whose email a second `create` refuses (`erp_user_exists`); linking it is the admin's `update` mode only when the Employee exists. Not changed.
- The mobile of another driver is known only when saving (the lookup reads the residence number only).
- Not seen in a signed-in browser; no real publish was tried.
