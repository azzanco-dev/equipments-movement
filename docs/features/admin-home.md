# Admin home

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/admin-home.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- Home v2, owner 2026-11-09 («اعتمد الرئيسية الي في ui-kit», variant «ب بمسافات الحالية»: the /ui-kit `HomeDashboardV2Mockup` on the earlier spacing; EM-252). Shown at `dashboard` to a shell holding `home.admin`.
- Order: greeting; eight KPI tiles; fleet, «المتاحة الان», «الورشة حسب الغرض»; «يحتاج انتباهك», «اخر الحركات», «في الورشة الان»; «التوفر حسب التصنيف», Afaqy, daily entries and exits; last, across the width, «توزيع المعدات على المشاريع».
- Each block has its own read and failure state with a retry. The KPI strip, the fleet card, «يحتاج انتباهك», the workshop tab counts and the owners list under the workshop ring share ONE `get_admin_owner_state_matrix` snapshot over every owner.

## Owner rules in force

- Spacing (2026-11-10, «قلل المسافات شوي»): page `space-y-3`, rows and strip `gap-3`, tiles and `HomeBlock` `p-3`, list rows `py-1.5`.
- Every figure counts up (`CountUp`; 2026-10-29, «خليها counter»). A link is shown only when the shell opens its page. Charts: see `AGENTS.md` («Product and communication»).
- What a block cannot hold opens IN PLACE under its row from «عرض الكل», closed by «تصغير»: the full fleet tables (from the workshop card), the full «التوفر حسب التصنيف» table and the Afaqy section.
- Greeting: «صباح الخير، X» / «مساء الخير، X», bold, by Saudi time; 22 / 24 px with less room above it, no date under it (2026-11-08, «صغّر خط التحية», «شيل التاريخ تحت مساء الخير»). The field homes keep «اهلا».
- KPI strip: Al-Azani ONLY (2026-11-10, «خلي الارقام الي فوق تخص العزاني فقط»); the fleet tile's chip says «العزاني». The «بدون PO» tile is gone («شيل بدون PO من فوق»); «غير مصنفة» is the eighth tile. «وقوف» is the program's word (the mockup said «انتظار»).
- A tile without a daily series shows the share bar of its figure, never an invented trend. A failed entries read fails only «دخول اليوم».
- «الاسطول» (2026-11-10, «خليها "الاسطول"»): two tabs only, «الاجمالي» and «في المشاريع» («شيل منه تاب الورشة والمتاحة»), each a donut of the FIVE owners with the legend under it, no owner filter. An owner's name links to his equipment list or his open project visits.
- The fleet ring keeps a DEFINITE height (230 px): a «fill the card» mode left Recharts drawing nothing («الدائرة مش موجودة لسى»). Do not reintroduce it.
- «المتاحة الان» (2026-11-10, «حدد طول معين للجدول، بحيث تستعرض كل المتاح ويكون فيه سكرول»): ALL available units of its owner filter in one read capped at 500 («الارقام جزئية» past it), scrolling in a 320 px box; columns unit with type and exit purpose, «اخر مشروع» (or «الورشة»), «الفورمان», «منذ»; the total beside the title.
- «الفورمان» there is the recorder of the unit's last SITE exit (`movement_log_search.supervisor_name`, slices of 100 ids); a failed lookup leaves it empty and never fails the card.
- «الورشة حسب الغرض» keeps the decisions of «حالات المتبقي» (2026-10-29): its own filter over all five owners, Al-Azani by default, empty = every owner; the Excel export of the active units outside a project, file «remaining-by-state» («الاعمدة بيانات المعدة، تاريخ الدخول، والحالة»).
- Under its ring (2026-11-26, «قائمة الملاك تحت الدائرة … بدون المالك الاخر»): the workshop units by owner, without «مالك اخر», from the PAGE snapshot, so it ignores the card's filter. A press on an owner sets the filter to him alone («خلي الضغط عليها تختار الفلتر حقها»).
- «يحتاج انتباهك» has two items (2026-11-10 list, less the card item 0189 removed): «اوامر شراء موردين بانتظار الاعتماد» (only with `purchasing.view`) and «معدات متاحة (العزاني)». An item shows only above zero; a failed count is an error with retry, never «nothing to do»; with no items the block stays and says «لا يوجد ما يحتاج انتباهك الان.».
- Left «يحتاج انتباهك» on 2026-11-10 and stay out: workshop without a purpose, units without a PO, POs needing prices, the Afaqy signal, long out-of-service units.
- «اخر الحركات» sits beside the workshop card (2026-11-10, «اخر الحركات جنب الورشة»): the latest 7 movements by `(recorded_at, id)` desc.
- «في الورشة الان» (2026-11-10, «جدول الورشة تحت شيل الموردين، وخلي التابات حسب التصنيف»): tabs by purpose (صيانة default, وقوف, خارج الخدمة, غير مصنفة), no suppliers tab; six units per tab; its own owner filter (four owners, Al-Azani default). A unit nested in an open project visit shows «تابعة لمشروع {project}»; a row opens its open workshop entry.
- «التوفر حسب التصنيف» (owner 2026-12-22, «بالنسبة لانواع المعدات في الرئيسية, ابغاه يكون حسب التصنيف الرئيسية, والصف قابل للتوسع بحيث يعطيني كامل المعدات, واضف للفلتر تكوين والملاك الاخرين», then «ابنيه مباشرة»; migration 0274): first block of the third row. The rows are the main categories of the equipment types (`equipment_types.category_id`, the fourteen of 0216), not the single types; units whose type has no category are one row «بدون تصنيف» (none on 2026-12-22: every type has one). A category shows its ENGLISH name (`equipment_categories.name_en`) in CAPITALS in both interface languages (CRANES, BOOM TRUCKS, FORKLIFTS …), isolated in its line, like the types under it (CRANE 50 TON) (owner 2026-12-22, «خلي التصنيفات الاساسية تكون بالانقليزي», then «وخلي الاسماء الرئيسية كابيتال»; `availabilityCategoryName` upper-cases the string, no CSS `uppercase`, the stored names unchanged); the Arabic name only for a category without an English one (none: all fourteen have one); «بدون تصنيف» and «باقي التصنيفات ({count})» stay interface words. The search still matches both names. `AvailabilityCard` draws the eight categories with the most units, each a bar split into on projects / the workshop / available, with the available count and its share, and «باقي التصنيفات ({count})». Its owner filter offers the FIVE owners (also «تكوين» and «مالك اخر»), Al-Azani by default, empty = every owner. A press on a category opens `AvailabilitySection` in place with that row open; «عرض الكل» opens it with no row open; both start on the card's owners. The table: category, «داخل المشاريع», «في الورشة», «متاح», «الاجمالي», its own five-owner filter, a server-side search on the category name (Arabic or English) and the type name. A row expands (the shared `DataTable` expandable mode, one row at a time) on its SUB-CLASSIFICATIONS, the equipment types of the category, each with the same four figures under the row's own columns (a shared 6 rem width, `METRIC_WIDTH`), largest first then by name, summing exactly to the row, under the same owners and search (a type search keeps only the matching types), read only when it opens (`CategoryTypesPanel`, 0275): the type names as stored (English), no units, no links, no cap (owner 2026-12-22 on his local site, «لا يا ابني, مش تعرض كل المعدات, اقصد تعرض التصانيف الفرعية فقط», then «باعدادها»: his «الصف قابل للتوسع بحيث يعطيني كامل المعدات» had first been read as the list of units, built the same day and replaced). Loading, error with «اعادة المحاولة» and empty states. The workshop is ONE figure, not split by purpose. History: by type from the v2 mockup (2026-11-09), out on 2026-11-10 («بيانات التوفر حسب النوع غير دقيقة» → «خلاص شيل الجدول»), back by type on 2026-12-21 («ابدا وعطني صورة»).
- Afaqy card (only with `equipment.location.view`): the four figures, the state bar, and tabs «غير متصلة» / «بدون اشارة» (2026-11-10, «اضف البيانات الي كان في الجداول القديمة»), up to 30 rows in a 220 px box.
- Entries chart: entries and exits always both drawn; period «اخر 30 يوم» / «اخر 12 شهر» (default) / «اخر 5 سنوات» in `?flow=`; owner filter Al-Azani, F and B only (EM-199, 2026-09-29: Takween and «مالك اخر» are never aggregated there), Al-Azani by default.
- «توزيع المعدات على المشاريع» is last, across the width (2026-11-10, «المسمى مو كويس غيره وخلي الجدول تحت اخر شي»): the twelve largest projects as bars, the rest as «باقي المشاريع ({projects}): {count} معدة».

## What each figure counts

Population of every state figure: `admin_equipment_state` rows with `is_active AND status = 'active'` (sold and «منتهية» units are out). State since 0195: the open workshop entry wins, else the open site entry, else the latest movement; each context read by `(recorded_at DESC, id DESC)`.

| Figure | What it counts | Served by (latest) |
| --- | --- | --- |
| الاسطول (tile, Al-Azani; card tab, five owners) | Units in any of the six states | `get_admin_owner_state_matrix` (0156) over `admin_equipment_state` (0195) |
| في المشاريع | State `inside_site`: an open site visit and NOT in the workshop | same |
| صيانة / وقوف / خارج الخدمة / غير مصنفة | Open workshop entry with that purpose (none = unclassified), nested or not (nested = a workshop stay inside an open project visit, 0195) | same |
| متاحة (tile, attention item, available card) | No open visit in either context, or never moved | same; the card through `get_admin_fleet_equipment` (0195) |
| دخول اليوم | `entry_exit_logs` entries of the Saudi today, both contexts, any Al-Azani unit; chip = exits; bars = 14 days | `get_admin_entries_series` (0156) |
| Entries chart | Same rule over 30 days / 12 months; years via `get_admin_entries_yearly` (0156), not by raising the 400-day cap | same |
| اوامر شراء بانتظار الاعتماد | `supplier_pos` with `approval_status = 'draft'` and `unpriced_count = 0`, no open / closed filter | head count; `unpriced_count(supplier_pos)` (0138) |
| التوفر حسب التصنيف | The same population grouped by the category of its type (`equipment_types.category_id`; none = «بدون تصنيف»): `inside_site`, the four workshop states together, `available`, the total; largest first; on 2026-12-22 Al-Azani had 266 units in ten categories (رافعات 77, بوم ترك 62, رافعات شوكية 42, حفارات 33, شيولات 26 ...) | `get_admin_availability_by_category` (0274) over `admin_equipment_state`; an opened row: its types, `get_admin_category_types` (0275) |
| توزيع المعدات على المشاريع | Open SITE visits of `movement_visits` (0198), one read capped at 2000, grouped by project; a visit without a project left out | `fetchOpenProjectVisits`, `topProjects` |

## Database

- Every home function is `SECURITY INVOKER`, gated by `has_permission('home.admin')` (`admin or monitor role required`, 42501). Owner arrays pass `admin_home_owner_filter` (0095): empty means every owner, an unknown value raises.
- Kept in the database, not read by the home: `get_admin_supplier_site_counts` (0161), and `get_admin_availability_by_type` (0156) once the category screen is deployed (0274 keeps it so the home live before that deploy still works).
- 0274 (written 2026-12-22, applied by the lead): `get_admin_availability_by_category(p_owners, p_search, p_limit, p_offset)` and `get_admin_category_units(p_category_id, p_owners, p_search, p_limit)` (NULL category = the units whose type has none; at most 500 rows with `total_count`). The search matches `normalize_search_text` of the type and of the category's Arabic and English names on both readers, so an opened row lists exactly the units its counts count. Rollout: apply 0274, then deploy the screen. 0274 is APPLIED on production since 2026-12-22 (the lead, on the owner's «جربهم» then «طبقهم»): rehearsed rolled back first (Al-Azani 10 categories / 266 units, every owner 14 / 773, Takween 11 / 196; the units of «رافعات» 77 with the row's 73 / 3 / 1; the same counts under a search; 42501 for a caller without `home.admin`), history local = remote, `db lint` clean. The screen is committed locally and not pushed yet. Tests: `tests/availabilityByCategory0274.test.cjs`.
- 0275 (written 2026-12-22, waits for the lead to rehearse and apply BEFORE the screen is pushed; until then an open row shows its load error): `get_admin_category_types(p_category_id, p_owners, p_search)`, built like the readers of 0274 (NULL category = the types with none), per type of the category the four figures, largest first. `get_admin_category_units` (0274) stays in the database, called by nothing since 0275's screen. Tests: `tests/availabilityCategoryTypes0275.test.cjs`.

## Not built, deferred, open

- «في المشاريع» counts and the list it opens can differ since 0195: the tile and the fleet tab leave out a unit whose workshop stay is nested in an open project visit, while `insideProjectsLogHref` (the log's open project visits) and the projects chart include it. Needs the owner's decision.
- «دخول اليوم» counts workshop and project movements together, for every Al-Azani unit, active or not (`p_context` NULL, no `is_active` filter).
- Four unused leftovers: `outOfServiceLongHref`, `OUT_OF_SERVICE_LONG_DAYS`, `saudiDayBefore` (`src/lib/adminAttention.ts`) and `fetchLongOutOfServiceCount` (`src/lib/adminHomeData.ts`); `tests/adminAttention.test.cjs` still covers the first three.
- The 2026-11-26 workshop-card change was not seen in a signed-in browser.

## Replaced

- The 2026-10-29 home (owner boxes, «حالات المتبقي», split fleet tables, two donuts, line chart); its /ui-kit mockups `HomeRedesignMockup` and `DenseDashboardMockup` stay as history.
- `OwnerTotalsSection`, `FleetDonutSection`, `EntriesFlowSection`, `src/lib/cardsAwaitingEnd.ts`: removed; names remain in comments and tests.
- The workshop-by-purpose lines «خارج الخدمة اكثر من 30 يوم» and «متاحة للملاك المختارين» (gone 2026-11-26).
