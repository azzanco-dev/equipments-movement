-- 0266: «التشغيل: استخراج كروت الساعات» — the key of the new page
-- (owner 2026-12-21: «خليه صفحة لحاله, تحت العمليات والتشغيل, ويكون له
-- صلاحية انا اسندها»).
--
-- The page /timesheet-extract turns a client's equipment timesheet (a scanned
-- PDF or a photo) into an Excel file: the browser cuts the sheet into tiles
-- and the route app/api/timesheet-extract/ocr sends each tile to Mistral OCR.
-- Nothing is read from or written to the database by the page; the key only
-- opens the page (the sidebar, the page gate) and the route, which checks it
-- with has_permission() and the caller's own token.
--
-- A. One key in the group `operations` («التشغيل», 0254), unscoped, no
--    prerequisite, enforced in the interface and the route ('interface', as
--    0128's extracting.view, whose route checks it the same way).
-- B. No grant: the owner assigns it to the roles he chooses on
--    «الادوار والصلاحيات». Until then nobody sees the page, the admin
--    included (the admin role holds only the keys granted to it).
--
-- Nothing else changes.

INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES (
  'timesheets.extract', 'operations',
  'التشغيل: استخراج كروت الساعات', 'Operations: timesheet extraction',
  'يفتح صفحة استخراج كروت الساعات: يرفع كرت ساعات العميل (PDF او صورة) ويقراه البرنامج ويحوله الى ملف Excel. لا يكتب شيئا في البرنامج.',
  'Open the timesheet extraction page: upload a client''s timesheet (a PDF or a picture), the program reads it and turns it into an Excel file. Writes nothing to the program.',
  false, NULL, '{}', false, 'interface', 1180
)
ON CONFLICT (key) DO NOTHING;
