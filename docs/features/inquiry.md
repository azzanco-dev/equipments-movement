# Inquiry page

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/inquiry.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- `/inquiry` (gate `inquiry.view`), redesigned on the owner's word 2026-10-26 («صفحة الاستعلام ابغى تحسين جذري لها»). A unit's current place, one calendar year, and «الرحلة» (shown as «سجل الزيارات»).
- The sequence and state rules of a workshop stay nested in a project visit (0195): `movements.md`.

## Owner rules in force

- Search by «ترقيم الشركة» (2026-10-27, «خليه ترقيم اخر حركة مشروع»): only the number of the unit's LATEST project movement counts, from three characters on (the trigram index of 0035 needs three).
- Speed (2026-10-27): code / plate matches show after one read; previous-code and company-number units join under them later. A failed lookup drops only its own matches.
- The company number shows on the movements only («الوضع الحالي» while in a project, every project stay of «الرحلة»), never in the facts (2026-10-27, «ترقيم الشركة مايكون في بيانات المعدة، يكون في الحركات فقط»).
- An external supplier's unit names the supplier in place of «مالك اخر» (2026-10-26).
- The PO is NOT a badge (2026-10-27, «شيل بادج الPO»): a small card under the facts, only for `purchasing.view` and only while a project visit is open (`purchasing_site_units`).
- «صفحة المعدة» and the PO card need the key AND a shell that opens `equipment/:id` / `purchasing/:id`: a field home sees neither.
- The location card is gated by `equipment.location.view`. The facts sit ABOVE it, one pair under the other («بيانات المعدة خليها فوق بعض»).
- A CALENDAR YEAR (2026-10-27, «المفروض بالسنة»), Saudi days, this year first; the latest stay wins a day.
- Counting starts at the first movement, else `created_at` (2026-10-28, «نخليها من اول حركة»); earlier days are `before`, not «بدون تسجيل».
- The year read takes the movement before 1 January PER CONTEXT, so a project visit opened in an earlier year is not lost behind a workshop exit.
- One strip from January to December (2026-10-27, «غير اخر 12 شهر لشريط»). `InquiryYearRings` stays in `InquiryYear.tsx` unused; `EquipmentTimeline` / `EquipmentSuggestSearch` stay for the old /ui-kit showcase only.
- «الرحلة»: everything in view without a click; the person shown is the entry's foreman, never who recorded the exit; no project / workshop filter.
- «بدون تسجيل» is a general state, not «على الطريق»: the unit may be at a site that never recorded it.
- A workshop stay nested in a project visit (0195, drawn in Figma first): «سجل الزيارات» draws ONE project tile with «وقفات الورشة داخل هذه الزيارة (N)» inside it (`groupWorkshopStops`); a workshop stay outside any project visit keeps its own tile, and an open project visit reads «الزيارة قائمة».
- «بدون تسجيل» gaps exist only where no visit of EITHER context covers the days (`buildOutsideGaps`, by the furthest end). The open visits' entries are fetched by id when the first history page lacks them (`inquiryOpenVisitLine`).
- Sold (2026-11-02, «ابغى اضمّن البيعات والتحويلات في صفحة الاستعلام»): `status = 'sold'` reads «مباعة» on the header, «الوضع الحالي», the strip, the counts and a final tile of «الرحلة», from the last recorded movement through today (every counted day when it never moved).
- There is NO sale date: «مو شرط تاريخ البيع، من تاريخ اخر خروج او مو شرط تحط تاريخ، تكون اخر حالة مباعة». «منتهية» is not sold and keeps its own grey badge and derived days.
- «التحويلات» are the rows of `equipment_code_changes`: dated event tiles in time order among the stays of «الرحلة» and a thin marker on the year strip.
- A visit the reader's access hides (2026-12-12, «نبغى يظهر لهم تفاصيل مثل المشروع والفورمين فقط لاخر حركة», then «اظهره» for the date; first need: a foreman looking up a unit recorded by another foreman saw «داخل مشروع» alone): «الوضع الحالي» names the project, the foreman and since when of the OPEN project visit, and who is responsible and since when of the open workshop visit; a workshop stay nested in a hidden project visit draws that project in the nested box with its foreman and date. Nothing more: no company, driver, «ترقيم الشركة», photos, history or link to the movement. The facts come from the `get_equipment_presence` row through `src/lib/inquiryHiddenVisit.ts` only (`tests/inquiryHiddenVisit.test.cjs`); the card never reads another field of that row. No database change was needed: 0195 already answers the names to a holder of a movement create key and the entry times to everyone it serves.
- A unit OUTSIDE whose latest movement is an exit the reader cannot read (2026-12-12, first «بدونه», then the same day «خل الايجنت الثاني يشتغل على الـ Migration حق اخر حركة»): «الوضع الحالي» reads «بدون تسجيل» with «اخر حركة مسجلة: خروج من [المشروع]», the date, and «الفورمان» of that visit (the supervisor of the ENTRY the exit closed, as on every stay of «سجل الزيارات»; the exit's recorder when a legacy exit has no entry); a workshop exit reads «الورشة» and «مسؤول الحركة». It replaces «لا توجد حركات بعد» and the reader's own older exit, and a sold unit names it under «مباعة». Nothing more: no company, driver, «ترقيم الشركة», history or link. "Hidden" is decided from the presence row (both visits closed, latest movement an exit, its id masked: `inquiryLastExitIsHidden`), and only then the page calls `get_equipment_last_exit` (0240). Before 0240 is applied, or when that read fails, the card shows the place as «مشروع» / «الورشة» with the date the presence row already gives, never a page error (`tests/inquiryLastExit0240.test.cjs`).
- Look: one flat light colour per state on borderless surfaces; NO gradient on the cards and NO coloured border («مو طبيعي سوء القريديانت», «الحدود مش كويسة حتى الحدود الجانبية»); only the page background has one soft wash (2026-10-27).

## Database

| Object | Latest | Trap |
| --- | --- | --- |
| `get_equipment_presence` | 0195 | The state source of the page; gate `movements.read` or a create key; masked like `get_last_movement`. The project and foreman names of an open visit also go to a create-key holder who cannot read it: «الوضع الحالي» shows them, so keep those lines when the function is re-created. |
| `get_equipment_last_exit` | 0240 | One row when the unit's latest movement is an EXIT: context, time, the project of a project exit and the visit's foreman. Gate and name masking as `get_equipment_presence`; returns no id, company or driver, keep it that way. Read only by the inquiry, only for a hidden exit. |
| `get_last_movement` | 0158 | No longer read by the inquiry; do not switch back. |
| `equipment_state(equipment)` | 0195 | Suggestion dots; SECURITY INVOKER, so from the movements this reader may see. |

## Not built, deferred, open

- The hidden-visit facts of «الوضع الحالي» (2026-12-12) were never checked in a signed-in browser.
- A reader with `inquiry.view` and a narrow `movements.read` but NO create key (no such role exists on 2026-12-12) still sees «داخل مشروع» alone: the database masks the names for him. Giving them by `inquiry.view` needs a migration of `get_equipment_presence`; waits for the owner.
- Migration 0240 (`20261212140000_0240_inquiry_last_exit.sql`) is APPLIED on production since 2026-12-12 (on the owner's «طبق وارفع»; alone, 0239 still not applied) and the screen is pushed (`b607fd3`). Rehearsed rolled-back before that: a foreman who cannot open the exit read the project, foreman and date of a project exit and the responsible person and date of a workshop exit; a unit inside or never moved returned no row; a user with no key, no session and the anon role were refused. The screen still works without the function (place and date only). Nothing seen signed in.
- The hidden last exit of «الوضع الحالي» was never checked in a signed-in browser.
- Open bug: the company-number search confirms candidates with `recorded_at.gt` (`src/lib/companyNumberSearch.ts`), so a later project movement at the same `recorded_at` with a higher id is missed. This breaks the `(recorded_at, id)` ordering rule of `AGENTS.md`.

## Replaced

- Labels renamed 2026-10-26: «وين المعدة؟», «الحين», «نبحث عن», «معدة اخرى», «الرحلة» became «عن اي معدة تبحث؟», «الوضع الحالي», «جار البحث عن», «بحث جديد», «سجل الزيارات». «الرحلة» remains the code name.
