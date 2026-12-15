-- ===========================================================================
-- 0245: the readers of «استحقاقات وفواتير الموردين» (the reworked supplier
-- page, stage 3: the database part)
-- ===========================================================================
-- Owner 2026-12-14, the approved drawings `498:53359` («بانتظار الفوترة»),
-- `498:54956` («المفوتر») and `501:58886` (the filters), with their notes:
--   - «نبغى تغيير جذري لصفحة فواتير الموردين … الفكرة من الصفحة تكون عبارة
--     عن استحقاقات وفواتير الموردين, بعد ما موظف التشغيل يضيف الساعات».
--   - «مورد عنده 10 معدات, بتظهر فقط الي انكتبت ساعاتها … كيف يعرف
--     الباقي؟»: every supplier unit of the month shows, «بدون ساعات» when
--     operations wrote none, «بدون امر شراء» when it has no supplier PO line.
--   - The chips of «بانتظار الفوترة» in the unit's order: بدون ساعات، الساعات
--     تنتظر الاعتماد، جاهز للفوترة، موقوفة (they add up to «الكل»), then the
--     filter «لم يُسلّم الكرت» («فوق يصير فلتر لم يُسلّم الكرت بدال المسلم»).
--   - «اختيار متعدد للشركات والموردين»: the supplier, the company and the
--     project are multi-select filters, and the figures over the page follow
--     them («لو اخترت اكثر من مورد او شركة او مشروع تصير الارقام مجموع
--     المختار كله»).
--   - «اضافة ملاحظات الساعات من التشغيل»: the note operations typed with the
--     month's hours, shown beside the hours.
--   - «المفوتر خليه يظهر المعدات, بدال الفواتير, ونبغى نضيف عمود فاتورة
--     المبيعات برضه»: the invoiced tab lists units, one row per invoiced
--     unit-month, with its supplier invoice and its sales invoice.
--
-- A. The view supplier_dues_unit_months (security_invoker): EVERY supplier
--    unit-month — the recorded months of sales_card_months (recorded = true,
--    the rows supplier_invoice_waiting_units reads today, with the same
--    values) and, from sales_card_month_slots, the months of a card's visit
--    that have no hours record yet (recorded = false: exactly the pending
--    months the hours page offers operations). A unit is «of the month» when
--    its card's visit covers any day of the month (the slots rule of 0189:
--    from the Saudi month of the entry to the smaller of the exit's month and
--    the current month) or the card has a record for that month. Left out,
--    as today: owned «العزاني» units, a supplier line of an internal /
--    alazani PO. A unit with no supplier line stays («بدون امر شراء»); its
--    party is the unit's own (its lessor for «مالك اخر», else its owner
--    class). One row per card-month: a unit that moved between projects in
--    the month has one row per card, as on the hours page.
--    row_id is the row's stable id: the month record id, else the slot id
--    «<card id>:YYYY-MM» (sales_card_month_slots.slot_id). A row with no
--    record has card_month_id NULL, so nothing can tick, deliver, invoice
--    or price it (can_select, can_invoice, can_deliver false; due_amount
--    NULL).
--    Every column of supplier_invoice_waiting_units comes first, with its
--    name, type and order (the screen's row type is reused), then the new
--    ones: row_id, recorded, has_supplier_po, supplier_invoiced, due_state
--    and due_state_order, due_amount and due_without_additional, can_select,
--    can_invoice, can_deliver and not_delivered, the delivery mark
--    (delivered_at, delivered_by, delivered_by_name), the sales invoice
--    (sales_invoice_id, sales_invoice_number, sales_invoice_file_path), the
--    operations note (operations_note), equipment_plate_digits and the
--    supplier invoice's header (supplier_invoice_date,
--    supplier_invoice_subtotal, supplier_invoice_vat_amount,
--    supplier_invoice_total, supplier_invoice_supplier_amount,
--    supplier_invoice_file_path). The payment of a supplier invoice (stage 4)
--    adds its columns at the END by CREATE OR REPLACE VIEW; nothing here is
--    reserved for it.
--    The gate: rows only for purchasing.view (the readers of the supplier
--    invoices, the delivery marks and the waiting list today); a caller
--    without it reads no row. Inside, every table keeps its own RLS: the
--    sales invoice columns read sales_invoices / sales_invoice_lines under
--    their policy (sales.view OR purchasing.view, unchanged).
-- B. The state, ONE column the server computes (due_state), so the chips
--    filter and count on the server:
--      no_hours           «بدون ساعات»: no hours record.
--      awaiting_approval  «الساعات تنتظر الاعتماد»: hours draft or under
--                         review (blocked_reason not_approved).
--      ready              «جاهز للفوترة»: nothing blocks the supplier
--                         invoice (blocked_reason NULL).
--      held               «موقوفة»: approved hours that cannot go on a
--                         supplier invoice — po_not_approved («امر الشراء
--                         مسودة»), no_timesheet («لا يوجد كرت تحضير»),
--                         no_supplier_price («بدون سعر مورد»),
--                         additional_missing («ناقص مبلغ الاضافي») and the
--                         new no_supplier_po («بدون امر شراء»: approved hours,
--                         no supplier line).
--      invoiced           on a supplier invoice («المفوتر»).
--    blocked_reason keeps 0239's values on every row the old reader returns
--    (supplier_invoice_blocked_reason, NULL once invoiced) and adds no_hours
--    (no record) and no_supplier_po (a record without a supplier line whose
--    hours are approved; with unapproved hours it reads not_approved — the
--    hours come first in the unit's order, has_supplier_po still tells the
--    badge). due_state_order (1 … 5) sorts by the unit's order.
--    can_select = today's canSelect (a record, not invoiced, blocked_reason
--    NULL or additional_missing: the «مستخلص» prints it, «تسليم الكرت»
--    marks it — 0242's rule); can_invoice = blocked_reason NULL and not
--    invoiced (0239's attach); can_deliver = can_select (0242's writer);
--    not_delivered = can_deliver without a mark («لم يُسلّم الكرت»).
-- C. supplier_dues_units(month, lessor ids, owner classes, company ids,
--    project ids, search): the view's rows of the Saudi work month, under the
--    multi-select filters (NULL or an empty array = all; the suppliers are
--    lessor ids and owner classes together: a row matches either list) and
--    the search (unit code, plate — and its digits for a digits-only term —,
--    «ترقيم الشركة», the supplier's name, the supplier invoice number, the
--    sales invoice number; normalize_search_text on both sides, LIKE
--    wildcards escaped). PostgREST filters (supplier_invoiced, due_state,
--    not_delivered), order, range and count=exact apply on top; the
--    function's own order is unit code then row_id.
-- D. supplier_dues_counts(same arguments): ONE row with the chip counts of
--    «بانتظار الفوترة» under the same search and filters — all_count (the
--    rows not on a supplier invoice), no_hours, awaiting_approval, ready,
--    held (no_hours + awaiting_approval + ready + held = all_count),
--    not_delivered — and invoiced (the rows of «المفوتر»).
-- E. supplier_dues_stats(month, the four filter arrays): ONE row with the
--    figures over the page, under the filters only (not the search, not a
--    chip): units_total («معدات الموردين في الشهر») and units_with_hours
--    («انكتبت ساعاتها N من M»), waiting_units and waiting_amount («بانتظار
--    الفوترة»: the recorded rows not on a supplier invoice and the sum of
--    their due_amount, before VAT), invoiced_units, invoiced_amount (the
--    frozen line amounts, before VAT) and invoiced_invoices («المفوتر»).
--    The three payment cards are stage 4.
--
-- Unchanged: supplier_invoice_waiting_units (the live page calls its five
-- arguments), supplier_invoice_list, sales_card_months,
-- sales_card_month_slots and every table, column, type and grant. No data
-- statement. All three functions are SECURITY INVOKER (the caller's RLS and
-- the view's gate decide; no definer is needed).
--
-- Rollout: 0244 is applied before this file (the view reads its month-price
-- columns of the two hours views). Apply, then deploy the page that reads
-- these objects; the live page keeps reading supplier_invoice_waiting_units.
-- ===========================================================================

-- ===========================================================================
-- A. The view
-- ===========================================================================
CREATE VIEW public.supplier_dues_unit_months
WITH (security_invoker = true)
AS
WITH base AS (
  -- The recorded months: sales_card_months, the rows of the old reader.
  SELECT
    s.id::text AS row_id,
    s.id AS card_month_id,
    true AS recorded,
    s.card_id,
    s.month,
    s.equipment_id,
    s.equipment_code,
    s.equipment_type,
    s.equipment_plate_number,
    s.equipment_plate_digits,
    s.equipment_chassis_number,
    s.equipment_ownership_status,
    s.equipment_lessor_id,
    s.company_id,
    s.company_name_ar,
    s.company_name_en,
    s.project_id,
    s.project_name_ar,
    s.project_name_en,
    s.contractor_equipment_code,
    s.supplier_po_id,
    s.supplier_po_number,
    s.supplier_line_id,
    s.status,
    s.display_status,
    s.hold_reason_code,
    s.hold_reason_name_ar,
    s.hold_reason_name_en,
    s.hold_note,
    s.hours,
    s.days,
    s.additional_hours,
    s.additional_days,
    s.supplier_hours,
    s.supplier_days,
    s.supplier_additional_hours,
    s.supplier_additional_days,
    s.supplier_figures_set,
    s.supplier_figures_differ,
    s.supplier_figures_note,
    s.supplier_figures_updated_at,
    s.supplier_figures_updated_by,
    s.supplier_figures_reason,
    s.supplier_transfer_target_month_id,
    s.supplier_transfer_target_code,
    s.supplier_received_hours,
    s.supplier_received_days,
    s.supplier_received_additional_hours,
    s.supplier_received_additional_days,
    s.supplier_received_from,
    s.supplier_price,
    s.supplier_rate_unit,
    s.effective_standard_hours,
    s.supplier_additional_amount,
    s.supplier_due_basic,
    s.supplier_due_additional,
    s.supplier_due_total,
    s.supplier_additional_missing,
    s.supplier_po_price,
    s.supplier_month_price,
    s.supplier_month_price_reason,
    s.supplier_month_price_note,
    s.supplier_month_price_applied,
    s.supplier_month_price_updated_at,
    s.supplier_month_price_updated_by,
    s.supplier_due_basic_at_po_price,
    s.supplier_month_discount,
    -- The note operations typed with the month's hours (the hours page).
    s.note AS operations_note
  FROM public.sales_card_months s
  WHERE s.owned IS NOT TRUE
  UNION ALL
  -- The months of the card's visit with no hours record yet («بدون ساعات»).
  SELECT
    sl.slot_id,
    NULL::uuid,
    false,
    sl.card_id,
    sl.month,
    sl.equipment_id,
    sl.equipment_code,
    sl.equipment_type,
    sl.equipment_plate_number,
    sl.equipment_plate_digits,
    sl.equipment_chassis_number,
    sl.equipment_ownership_status,
    sl.equipment_lessor_id,
    sl.company_id,
    sl.company_name_ar,
    sl.company_name_en,
    sl.project_id,
    sl.project_name_ar,
    sl.project_name_en,
    sl.contractor_equipment_code,
    sl.supplier_po_id,
    sl.supplier_po_number,
    sl.supplier_line_id,
    sl.status,
    sl.display_status,
    sl.hold_reason_code,
    sl.hold_reason_name_ar,
    sl.hold_reason_name_en,
    sl.hold_note,
    sl.hours,
    sl.days,
    sl.additional_hours,
    sl.additional_days,
    sl.supplier_hours,
    sl.supplier_days,
    sl.supplier_additional_hours,
    sl.supplier_additional_days,
    sl.supplier_figures_set,
    sl.supplier_figures_differ,
    sl.supplier_figures_note,
    sl.supplier_figures_updated_at,
    sl.supplier_figures_updated_by,
    sl.supplier_figures_reason,
    sl.supplier_transfer_target_month_id,
    sl.supplier_transfer_target_code,
    sl.supplier_received_hours,
    sl.supplier_received_days,
    sl.supplier_received_additional_hours,
    sl.supplier_received_additional_days,
    sl.supplier_received_from,
    sl.supplier_price,
    sl.supplier_rate_unit,
    sl.effective_standard_hours,
    sl.supplier_additional_amount,
    sl.supplier_due_basic,
    sl.supplier_due_additional,
    sl.supplier_due_total,
    sl.supplier_additional_missing,
    sl.supplier_po_price,
    sl.supplier_month_price,
    sl.supplier_month_price_reason,
    sl.supplier_month_price_note,
    sl.supplier_month_price_applied,
    sl.supplier_month_price_updated_at,
    sl.supplier_month_price_updated_by,
    sl.supplier_due_basic_at_po_price,
    sl.supplier_month_discount,
    -- «ملاحظة بدون ساعات» (0232), the note of a month with no record.
    sl.pending_note
  FROM public.sales_card_month_slots sl
  WHERE NOT sl.recorded
    AND sl.owned IS NOT TRUE
)
SELECT
  -- 1. Every column of supplier_invoice_waiting_units, in its order.
  b.card_month_id,
  b.card_id,
  b.month,
  pt.lessor_id,
  pt.owner_class,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, pt.owner_class) AS party_name,
  ls.contact_person AS party_contact_person,
  ls.contact_number AS party_contact_number,
  b.equipment_id,
  b.equipment_code,
  b.equipment_type,
  b.equipment_plate_number,
  b.equipment_chassis_number,
  b.company_id,
  b.company_name_ar,
  b.company_name_en,
  b.project_id,
  b.project_name_ar,
  b.project_name_en,
  b.contractor_equipment_code,
  b.supplier_po_id,
  b.supplier_po_number,
  sp.approval_status AS supplier_po_approval_status,
  b.supplier_line_id,
  b.status,
  b.display_status,
  b.hold_reason_code,
  b.hold_reason_name_ar,
  b.hold_reason_name_en,
  b.hold_note,
  b.hours,
  b.days,
  b.additional_hours,
  b.additional_days,
  b.supplier_hours,
  b.supplier_days,
  b.supplier_additional_hours,
  b.supplier_additional_days,
  b.supplier_figures_set,
  b.supplier_figures_differ,
  b.supplier_figures_note,
  b.supplier_figures_updated_at,
  sfn.full_name AS supplier_figures_updated_by_name,
  b.supplier_figures_reason,
  b.supplier_transfer_target_month_id,
  b.supplier_transfer_target_code,
  b.supplier_received_hours,
  b.supplier_received_days,
  b.supplier_received_additional_hours,
  b.supplier_received_additional_days,
  b.supplier_received_from,
  b.supplier_price,
  b.supplier_rate_unit,
  b.effective_standard_hours AS standard_hours,
  b.supplier_additional_amount,
  b.supplier_due_basic,
  b.supplier_due_additional,
  b.supplier_due_total,
  r.blocked_reason,
  si.id AS supplier_invoice_id,
  si.invoice_number AS supplier_invoice_number,
  sil.amount AS invoiced_amount,
  b.supplier_po_price,
  b.supplier_month_price,
  b.supplier_month_price_reason,
  b.supplier_month_price_note,
  b.supplier_month_price_applied,
  b.supplier_month_price_updated_at,
  smn.full_name AS supplier_month_price_updated_by_name,
  b.supplier_due_basic_at_po_price,
  b.supplier_month_discount,
  -- 2. 0245: the row, the state, the marks, the invoices and the note.
  b.row_id,
  b.recorded,
  (b.supplier_line_id IS NOT NULL) AS has_supplier_po,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  st.due_state,
  st.due_state_order,
  -- The amount the list shows, before VAT: the frozen line amount once
  -- invoiced, the basic alone while the additional amount is missing, else
  -- the total (shownDue of the page); NULL without a record.
  CASE
    WHEN NOT b.recorded THEN NULL
    WHEN sil.id IS NOT NULL THEN sil.amount
    WHEN r.blocked_reason = 'additional_missing' THEN b.supplier_due_basic
    ELSE COALESCE(b.supplier_due_total, b.supplier_due_basic)
  END AS due_amount,
  (sil.id IS NULL AND r.blocked_reason = 'additional_missing' AND b.supplier_due_basic IS NOT NULL)
    AS due_without_additional,
  sel.can_select,
  (b.recorded AND sil.id IS NULL AND r.blocked_reason IS NULL) AS can_invoice,
  sel.can_select AS can_deliver,
  (sel.can_select AND dl.card_month_id IS NULL) AS not_delivered,
  dl.created_at AS delivered_at,
  dl.created_by AS delivered_by,
  dln.full_name AS delivered_by_name,
  sai.id AS sales_invoice_id,
  sai.invoice_number AS sales_invoice_number,
  sai.file_path AS sales_invoice_file_path,
  b.operations_note,
  b.equipment_plate_digits,
  si.invoice_date AS supplier_invoice_date,
  si.subtotal AS supplier_invoice_subtotal,
  si.vat_amount AS supplier_invoice_vat_amount,
  si.total AS supplier_invoice_total,
  si.supplier_amount AS supplier_invoice_supplier_amount,
  si.file_path AS supplier_invoice_file_path
FROM base b
LEFT JOIN public.supplier_pos sp ON sp.id = b.supplier_po_id
-- The party: the supplier PO's; without a supplier line, the unit's own (its
-- lessor for «مالك اخر», else its owner class).
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sp.id IS NOT NULL THEN sp.lessor_id
      WHEN b.equipment_ownership_status = 'external_supplier' THEN b.equipment_lessor_id
    END AS lessor_id,
    CASE
      WHEN sp.id IS NOT NULL THEN sp.owner_class
      WHEN b.equipment_ownership_status IN ('takween', 'third_party_f', 'third_party_partnership_b')
        THEN b.equipment_ownership_status
    END AS owner_class
) pt
LEFT JOIN public.lessors ls ON ls.id = pt.lessor_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = b.card_month_id
LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
LEFT JOIN public.profile_names sfn ON sfn.id = b.supplier_figures_updated_by
LEFT JOIN public.profile_names smn ON smn.id = b.supplier_month_price_updated_by
-- 0242: «تسليم الكرت» (one mark per month record at most).
LEFT JOIN public.card_month_supplier_deliveries dl ON dl.card_month_id = b.card_month_id
LEFT JOIN public.profile_names dln ON dln.id = dl.created_by
-- 0236: the sales invoice of the month (one at most), under its own RLS.
LEFT JOIN public.sales_invoice_lines sal ON sal.card_month_id = b.card_month_id
LEFT JOIN public.sales_invoices sai ON sai.id = sal.invoice_id
-- Why the month cannot go on a supplier invoice: 0239's rule on every row the
-- old reader returns, no_hours without a record, no_supplier_po for approved
-- hours without a supplier line.
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN sil.id IS NOT NULL THEN NULL
    WHEN NOT b.recorded THEN 'no_hours'
    WHEN b.supplier_line_id IS NULL THEN
      CASE
        WHEN b.status IS NULL OR b.status NOT IN ('ready', 'invoiced') THEN 'not_approved'
        ELSE 'no_supplier_po'
      END
    ELSE public.supplier_invoice_blocked_reason(
      b.status, sp.approval_status, b.hold_reason_code,
      b.supplier_due_basic, b.supplier_due_additional, b.supplier_additional_missing
    )
  END AS blocked_reason
) r
-- The chip of the row, in the unit's order.
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN 'invoiced'
      WHEN r.blocked_reason = 'no_hours' THEN 'no_hours'
      WHEN r.blocked_reason = 'not_approved' THEN 'awaiting_approval'
      WHEN r.blocked_reason IS NULL THEN 'ready'
      ELSE 'held'
    END AS due_state,
    CASE
      WHEN sil.id IS NOT NULL THEN 5
      WHEN r.blocked_reason = 'no_hours' THEN 1
      WHEN r.blocked_reason = 'not_approved' THEN 2
      WHEN r.blocked_reason IS NULL THEN 3
      ELSE 4
    END AS due_state_order
) st
-- The ticking rule of the page (canSelect) and of 0242's «تسليم الكرت».
CROSS JOIN LATERAL (
  SELECT (
    b.recorded
    AND sil.id IS NULL
    AND (r.blocked_reason IS NULL OR r.blocked_reason = 'additional_missing')
  ) AS can_select
) sel
WHERE (SELECT public.has_permission('purchasing.view'))
  -- As the old reader: no supplier line of an internal / alazani PO.
  AND (sp.id IS NULL OR (sp.owner_class IS DISTINCT FROM 'alazani' AND NOT sp.is_internal))
  -- A supplier line the caller cannot see is not a «بدون امر شراء».
  AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);

COMMENT ON VIEW public.supplier_dues_unit_months IS
  '0245: «استحقاقات وفواتير الموردين» (owner 2026-12-14, «مورد عنده 10 معدات, بتظهر فقط الي انكتبت ساعاتها … كيف يعرف الباقي؟»): EVERY supplier unit-month — the recorded months of sales_card_months (recorded true; the rows and values of supplier_invoice_waiting_units) and the months of a card''s visit with no hours record from sales_card_month_slots (recorded false, «بدون ساعات»); owned «العزاني» units and supplier lines of internal / alazani POs left out; a unit with no supplier line kept («بدون امر شراء», has_supplier_po false) with the unit''s own party (its lessor for external_supplier, else its owner class). One row per card-month. Always filter by month (supplier_dues_units does). The columns of supplier_invoice_waiting_units first, in name, type and order (blocked_reason gains no_hours and no_supplier_po), then row_id (the month record id, else the slot id «<card id>:YYYY-MM»), recorded, has_supplier_po, supplier_invoiced, due_state (no_hours | awaiting_approval | ready | held | invoiced) and due_state_order (1 … 5), due_amount (before VAT: the frozen line amount, else the basic while the additional amount is missing, else the total; NULL without a record) and due_without_additional, can_select (the «مستخلص» and «تسليم الكرت»), can_invoice, can_deliver, not_delivered («لم يُسلّم الكرت»), the delivery mark (delivered_at, delivered_by, delivered_by_name), the sales invoice (id, number, file path; under the sales invoices'' own RLS), operations_note (the hours record''s note, else «ملاحظة بدون ساعات» of 0232), equipment_plate_digits and the supplier invoice header (date, subtotal, VAT, total, the supplier''s typed total, file path). Rows only for purchasing.view. security_invoker. Stage 4 (the payment) appends its columns at the end.';

COMMENT ON COLUMN public.supplier_dues_unit_months.row_id IS
  '0245: the row''s stable id: the month record id, else «<card id>:YYYY-MM» (sales_card_month_slots.slot_id) for a month with no record.';
COMMENT ON COLUMN public.supplier_dues_unit_months.due_state IS
  '0245: the chip of the row — no_hours «بدون ساعات», awaiting_approval «الساعات تنتظر الاعتماد» (not_approved), ready «جاهز للفوترة», held «موقوفة» (po_not_approved, no_timesheet, no_supplier_price, additional_missing, no_supplier_po), invoiced (on a supplier invoice, «المفوتر»).';
COMMENT ON COLUMN public.supplier_dues_unit_months.not_delivered IS
  '0245: «لم يُسلّم الكرت» — the row can be delivered (can_select: a record, not invoiced, blocked_reason NULL or additional_missing) and has no 0242 mark.';
COMMENT ON COLUMN public.supplier_dues_unit_months.operations_note IS
  '0245: the note operations typed on the hours page — equipment_card_months.note for a recorded month, else equipment_card_month_notes.note («ملاحظة بدون ساعات», 0232). Both read by sales.view OR purchasing.view.';

REVOKE ALL ON public.supplier_dues_unit_months FROM PUBLIC, anon;
GRANT SELECT ON public.supplier_dues_unit_months TO authenticated;

-- ===========================================================================
-- C. The list
-- ===========================================================================
CREATE FUNCTION public.supplier_dues_units(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS SETOF public.supplier_dues_unit_months
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT v.*
  FROM public.supplier_dues_unit_months v
  CROSS JOIN LATERAL (
    -- The search term: normalised as the stored text is compared, LIKE
    -- wildcards escaped; NULL when nothing is left.
    SELECT NULLIF(
      replace(replace(replace(COALESCE(public.normalize_search_text(p_search), ''), '\', '\\'), '%', '\%'), '_', '\_'),
      ''
    ) AS term
  ) q
  WHERE v.month = date_trunc('month', p_month::timestamp)::date
    -- The suppliers: lessors and owner classes together (either list).
    AND (
      (COALESCE(cardinality(p_lessor_ids), 0) = 0 AND COALESCE(cardinality(p_owner_classes), 0) = 0)
      OR v.lessor_id = ANY (COALESCE(p_lessor_ids, '{}'::uuid[]))
      OR v.owner_class = ANY (COALESCE(p_owner_classes, '{}'::text[]))
    )
    AND (COALESCE(cardinality(p_company_ids), 0) = 0 OR v.company_id = ANY (p_company_ids))
    AND (COALESCE(cardinality(p_project_ids), 0) = 0 OR v.project_id = ANY (p_project_ids))
    AND (
      q.term IS NULL
      OR public.normalize_search_text(v.equipment_code) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.equipment_plate_number) LIKE '%' || q.term || '%'
      OR (q.term ~ '^[0-9 ]+$' AND v.equipment_plate_digits LIKE '%' || replace(q.term, ' ', '') || '%')
      OR public.normalize_search_text(v.contractor_equipment_code) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.party_name) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.supplier_invoice_number) LIKE '%' || q.term || '%'
      OR public.normalize_search_text(v.sales_invoice_number) LIKE '%' || q.term || '%'
    )
  ORDER BY v.equipment_code, v.row_id
$$;

COMMENT ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) IS
  '0245: the rows of supplier_dues_unit_months of the Saudi work month of p_month, under the page''s multi-select filters (owner 2026-12-14, «اختيار متعدد للشركات والموردين»; NULL or an empty array = all): the suppliers as lessor ids and owner classes together (a row matches either list), the companies, the projects; and the search p_search (normalize_search_text on both sides, LIKE wildcards escaped) over the unit code, the plate (and the plate digits for a digits-only term), «ترقيم الشركة», the supplier''s name, the supplier invoice number and the sales invoice number. PostgREST filters (supplier_invoiced for the tab, due_state for a chip, not_delivered for «لم يُسلّم الكرت»), order (end it with row_id), range and count=exact apply on top. Ordered by unit code then row_id. SECURITY INVOKER: the view''s gate (purchasing.view) and RLS.';

REVOKE ALL ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_units(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

-- ===========================================================================
-- D. The chip counts
-- ===========================================================================
CREATE FUNCTION public.supplier_dues_counts(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE (
  all_count integer,
  no_hours integer,
  awaiting_approval integer,
  ready integer,
  held integer,
  not_delivered integer,
  invoiced integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    (count(*) FILTER (WHERE NOT u.supplier_invoiced))::integer,
    (count(*) FILTER (WHERE u.due_state = 'no_hours'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'awaiting_approval'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'ready'))::integer,
    (count(*) FILTER (WHERE u.due_state = 'held'))::integer,
    (count(*) FILTER (WHERE u.not_delivered))::integer,
    (count(*) FILTER (WHERE u.supplier_invoiced))::integer
  FROM public.supplier_dues_units(
    p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, p_search
  ) u
$$;

COMMENT ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) IS
  '0245: ONE row with the chip counts of «بانتظار الفوترة» under the same month, filters and search as supplier_dues_units (owner 2026-12-14, the chips «بدون ساعات / الساعات تنتظر الاعتماد / جاهز للفوترة / موقوفة» then «لم يُسلّم الكرت»): all_count (the rows not on a supplier invoice, «الكل»), no_hours, awaiting_approval, ready, held (the four add up to all_count), not_delivered, and invoiced (the rows of «المفوتر»). SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_counts(date, uuid[], text[], uuid[], uuid[], text) TO authenticated;

-- ===========================================================================
-- E. The figures over the page
-- ===========================================================================
CREATE FUNCTION public.supplier_dues_stats(
  p_month date,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  units_total integer,
  units_with_hours integer,
  waiting_units integer,
  waiting_amount numeric,
  invoiced_units integer,
  invoiced_amount numeric,
  invoiced_invoices integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    count(*)::integer,
    (count(*) FILTER (WHERE u.recorded))::integer,
    (count(*) FILTER (WHERE u.recorded AND NOT u.supplier_invoiced))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.recorded AND NOT u.supplier_invoiced), 0),
    (count(*) FILTER (WHERE u.supplier_invoiced))::integer,
    COALESCE(sum(u.due_amount) FILTER (WHERE u.supplier_invoiced), 0),
    (count(DISTINCT u.supplier_invoice_id) FILTER (WHERE u.supplier_invoiced))::integer
  FROM public.supplier_dues_units(
    p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, NULL
  ) u
$$;

COMMENT ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) IS
  '0245: ONE row with the figures over «استحقاقات وفواتير الموردين» for the month under the multi-select filters (not the search, not a chip; owner 2026-12-14 «لو اخترت اكثر من مورد او شركة او مشروع تصير الارقام مجموع المختار كله»): units_total («معدات الموردين في الشهر») and units_with_hours («انكتبت ساعاتها N من M»); waiting_units and waiting_amount («بانتظار الفوترة»: the recorded rows not on a supplier invoice and the sum of their due_amount, before VAT); invoiced_units, invoiced_amount (the frozen line amounts, before VAT) and invoiced_invoices (distinct supplier invoices) of «المفوتر». The payment figures are stage 4. SECURITY INVOKER.';

REVOKE ALL ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_dues_stats(date, uuid[], text[], uuid[], uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
