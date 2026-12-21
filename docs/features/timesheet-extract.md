# Timesheet extraction («استخراج كروت الساعات»)

Current state. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- A page that reads a CLIENT's equipment timesheet (a scanned PDF of any number of pages, or a photo of the table: one row per unit, a column per day, a printed total) and turns it into an Excel file. Nothing is read from or written to the database; the file is built in the browser and downloaded.
- Page `/timesheet-extract`, the last page of the sidebar parent «العمليات والتشغيل» (section «التشغيل»). Key `timesheets.extract` (migration 0266, applied on production 2026-12-21 after a rolled-back rehearsal; the page and the route are deployed with c092504). Route `POST /api/timesheet-extract/ocr`.
- English name: "Timesheet extraction".

## Owner rules in force (2026-12-21)

- The output is Excel for now («مبدئيا خليه يسويها اكسل»).
- The reading is Mistral OCR with the server's key (`MISTRAL_API_KEY`, `MISTRAL_OCR_MODEL`, the same pair as the identity extraction), after a trial on two of his sheets («ابدا بتجربة الدقة على Mistral», then «ابني الزر»).
- A page of its own, on a key he assigns himself («خليه صفحة لحاله, تحت العمليات والتشغيل, ويكون له صلاحية انا اسندها»), and a page OF the sidebar parent «العمليات والتشغيل», not an item beside it («واستخراج كروت الساعات خليه تحت بند العمليات والتشغيل», 2026-12-21; it was a plain item after the parent until then). 0266 grants it to NO role. The admin role cannot be given a key on «الادوار والصلاحيات» (it is the locked system role, its permissions page is read-only), so migration 0270 grants it to the admin role (owner «ليش ماقدر اعطيها للادمن؟», then «اضفها وطبق»); every other role gets it from him on that page.
- Built straight from approved shared components, no Figma drawing (owner "Build it directly").

## The key and the page

- `timesheets.extract`, group `operations`, «التشغيل: استخراج كروت الساعات» / "Operations: timesheet extraction", unscoped, no prerequisite, `enforced_in = 'interface'`, sort 1180 (`supabase/migrations/20261221100000_0266_timesheet_extract_permission.sql`). Held by the admin role since 0270 (`20261221170000_0270_timesheet_extract_admin_grant.sql`, one row in `role_permissions`, no scope; `tests/timesheetExtractAdminGrant0270.test.cjs`).
- The last child `timesheet-extract` of the `NAV_ENTRIES` parent `operations` (after «ساعات التشغيل»), a `NavChildKey` that is its own path like `companies`: `routePageOf(['timesheet-extract'])` answers it, `navKeyOfPage` answers `operations` (the parent is marked and open on the page), its label in `NAV_CHILD_LABELS` is `timesheetExtractTitle` (no icon of its own any more), `ADMIN_SHELL_PAGES` keeps it. The parent passes on `sales.view` OR `timesheets.extract`, each child on its own key: both keys show the four pages; the new key alone shows the parent with that one page and lands on it (as when it was an item of its own); `sales.view` alone shows the three pages and the page is not routable. No landing changed. Tab title «استخراج كروت الساعات · العمليات والتشغيل»; no breadcrumb trail, like the parent's other list pages. The screen (`src/screens/operations/TimesheetExtractScreen.tsx`) also checks `can('timesheets.extract')` and shows an empty state without it.
- Screen states: choose files (the drop area says only «اسحب الكرت هنا او اختره من جهازك» and «PDF او صورة JPG او PNG»; several files at once, up to 20 pages, 40 MB a file, each limit told only when it is crossed) → one card «قراءة الكرت… n%» with a progress bar and cancel → result: three `StatCard`s (rows read, rows equal to their printed total, rows to review) and notices that NAME each row that differs («R0044i: مجموع الايام 266 والمطبوع 261»), each row not read whole, each row without a printed total, and a page to review when it had no ruled grid. A failure shows a plain cause with «اعادة المحاولة» (only what failed is read again). A partial result is never shown as complete: its download button is «تنزيل المقروء فقط» and the file says so in its note line.
- The page says nothing of how it reads (owner 2026-12-21, «فيه تفاصيل مالها داعي في استخراج الكروت, مثل تقسيم الصفحة والتفاصيل الي فوق مثل يقراه البرنامج ويحوله اكسل, ويراجع المجموع»): no description under the title, no pieces or tiles, no page count, no smaller-size re-reads; errors never mention a piece of the sheet.

## The reading (browser: `src/lib/timesheetExtractRun.ts`)

1. Every page is rendered with pdf.js (`pdfjs-dist`, already a dependency of `pdfFirstPage.ts`, loaded through the same dynamic import and worker) at a width of 2400 px for detection; a photo is decoded with its EXIF orientation.
2. The grid is found by pixel projection (`src/lib/timesheetGrid.ts`, pure): a pixel is a line pixel when it is darker by at least 40 than its neighbours 3 and 5 px away across the line (a grey shaded Friday column is not a line); long runs with small gaps make the rows and columns; a horizontal line spans at least 30% of the table and a vertical line 40% of it.
3. Mistral misreads whole pages but reads zoomed tiles of about 1550 × 1000 px exactly, so the page is cut ON the grid lines into tiles whose rows are about 62 px tall. First pass: the top band across the table. Its answer gives the head rows and the key column («R NO», «Rental#», «رقم الشركة» …). Second pass: the other bands, each with the head strip pasted on top and the key column pasted at the start of the slices that lack it.
4. A tile is sent ALONE to the route, three at a time, with two automatic retries on network / rate / timeout errors. A grid tile whose answer has fewer than 80% of its rows in the right cell count (the OCR sometimes drops a whole column of a tile) is read again at 0.76 and then 0.64 of its size; the best-shaped answer stays.
5. The answers are parsed (`src/lib/timesheetRead.ts`, pure): markdown or HTML tables; rows mapped on the grid from the BOTTOM of each tile; a row in the wrong cell count is not trusted (its cells stay empty and the row is «غير مقروء»), but its words still help to read the head.
6. The day columns are decided by the DATA, not by the head: every run of 7 columns or more followed by a total within three columns is tried, and the run where most rows' days sum to the total wins (then fewer text-like cells, fewer columns headed by other words, more agreement with the head's day labels, the longer run). Day numbers come from the labels most of the head agrees with («11/7», «7», «7-Nov», a date).
7. Each row: days summed, compared with the printed total: `ok`, `mismatch`, `no_total`, `unread` (a cell not read, or two tiles read different keys on it), `no_days`.
8. A page with no ruled grid is read in full-width bands with 20% overlap and stitched; it is marked «اقل دقة».

## The route (`app/api/timesheet-extract/ocr/route.ts`)

- `requirePermission(request, 'timesheets.extract')` with the caller's own token, first thing (401 / 403; 503 when the check itself cannot run); `MISTRAL_API_KEY` missing → 503 `ocr_not_configured`.
- Accepts ONE image in FormData `image`, at most 4 MB, PNG or JPEG decided by its first bytes (415 otherwise); calls Mistral with a 45 s timeout; answers `{ markdown }` with `Cache-Control: no-store`. Logs only the provider's status on a failure, never the picture or the text. The key never reaches the browser.

## The Excel file (`src/lib/timesheetExcel.ts`, through `buildStyledWorkbook` / `exportStyledSheetsToExcel` in `src/lib/excelExport.ts`)

- One sheet per page («صفحة n»; with several files «n name»), left to right, the look of the sample file the lead built on 2026-12-21: the sheet's title on the first line, a note line (source file and page, «اقل دقة» / «ناقصة» when so), the header dark, every column as read, the days and the printed total as numbers, Fridays of the sheet's month shaded, a cell not read empty and light red.
- After the total: «المجموع المحسوب» (`SUM` of the days), «الفرق» (`calculated − printed`, yellow when not zero), «ايام العمل» (`COUNT`); a last row of `SUM`s. Formulas carry their computed values.
- File name `<first file name> - Excel.xlsx`.

## Measured on the owner's two sheets (2026-12-21)

- Imam Abdullah (1 page, 40 units, 30 days): 40 rows read, 39 equal to their printed total, R0044i flagged (266 against 261, a slip of the sheet itself); against the hand-checked copy 1200/1200 day cells, 40/40 totals, 399/400 text cells («N/A» read «NAJA»).
- KAFD (2 pages, 22 + 30 units, 31 days): 52/52 rows equal to their printed totals. On page 1 one tile lost its total column at full size and was read whole at 0.64.
- The same results in the browser (pdf.js rendering and the tile pictures in Chrome) and offline. The sample PDFs are the owner's client data and are never committed; the tests use made-up values in the shapes the OCR answered.

## Tests

- `tests/timesheetExtract0266.test.cjs`: the grid finder on a drawn sheet (shaded column, text strokes, no grid), the tile plans (size, every cell once, the pasted head and key), the parser, the cell values, bottom alignment and untrusted rows, the shape score, the head analysis on a KAFD-like shifted head and an Imam-like one, the row check and key conflicts, the fallback stitch, the Excel model (formulas, yellow, Fridays, unread cells), and the wiring (key with no grant, sidebar and gate, route, translations without hamza).
- Updated for the new page: `operationsSection`, `wave23Shell`, `wave24ServerPermissions`, `movementEditMovesPo0238`, `extractingSettings`, `supplierPaymentVoucher`.

## Rollout

1. Done 2026-12-21: 0266 applied alone on the owner's «طبقها» (checked after: the key exists in group `operations`, `admin_only` false, granted to no role).
2. Done: the page and the route deployed with c092504 (the route needs `MISTRAL_API_KEY` on the server, the variable the identity extraction already reads; `MISTRAL_OCR_MODEL` is optional).
3. Done 2026-12-21: 0270 applied on his «اضفها وطبق» after a rolled-back rehearsal (one grant row, every other grant unchanged, has_permission true for an admin and false for a user of another role; history local = remote, lint clean). The admin role holds the key; the other roles wait for him to grant it on «الادوار والصلاحيات». Nothing seen signed in.
