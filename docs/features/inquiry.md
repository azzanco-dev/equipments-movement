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
- Look: one flat light colour per state on borderless surfaces; NO gradient on the cards and NO coloured border («مو طبيعي سوء القريديانت», «الحدود مش كويسة حتى الحدود الجانبية»); only the page background has one soft wash (2026-10-27).

## Database

| Object | Latest | Trap |
| --- | --- | --- |
| `get_equipment_presence` | 0195 | The state source of the page; gate `movements.read` or a create key; masked like `get_last_movement`. |
| `get_last_movement` | 0158 | No longer read by the inquiry; do not switch back. |
| `equipment_state(equipment)` | 0195 | Suggestion dots; SECURITY INVOKER, so from the movements this reader may see. |

## Not built, deferred, open

- Open bug: the company-number search confirms candidates with `recorded_at.gt` (`src/lib/companyNumberSearch.ts`), so a later project movement at the same `recorded_at` with a higher id is missed. This breaks the `(recorded_at, id)` ordering rule of `AGENTS.md`.

## Replaced

- Labels renamed 2026-10-26: «وين المعدة؟», «الحين», «نبحث عن», «معدة اخرى», «الرحلة» became «عن اي معدة تبحث؟», «الوضع الحالي», «جار البحث عن», «بحث جديد», «سجل الزيارات». «الرحلة» remains the code name.
