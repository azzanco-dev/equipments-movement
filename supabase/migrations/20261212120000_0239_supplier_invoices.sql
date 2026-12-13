-- ===========================================================================
-- 0239: «فواتير الموردين» — the supplier invoices of the rental cycle, and
-- «ساعات المورد», the supplier's own figures of a unit-month
-- ===========================================================================
-- Owner decisions (the purchasing side of the rental cycle, after 0236's
-- «فواتير المبيعات»):
--   - A supplier invoice is issued by the SUPPLIER outside the program;
--     purchasing RECORDS it: the supplier's own number (typed; unique per
--     party whatever the case and the spaces), its date, an optional
--     «مبلغ الفاتورة حسب المورد» (the amount the supplier wrote, BEFORE VAT;
--     only compared with ours, it never blocks), an optional file (PDF /
--     JPEG / PNG / WEBP, no size limit of ours — owner 2026-12-12 «شيل قيد
--     المساحة», as 0241 for the sales invoices —, private bucket
--     supplier-invoices, path <invoice id>/<file>) and the unit-months it
--     covers.
--   - ONE party per invoice, the party of the supplier POs: a lessor row
--     (lessor_id) OR an owner class (owner_class: takween, third_party_f,
--     third_party_partnership_b) — exactly one. Owned «العزاني» units (the
--     alazani class, the internal POs) never enter a supplier invoice (owner
--     2026-12-12 «ماتجي للمشتريات الا معدات الموردين فقط», then «معدات تكوين
--     و F و B تدخل»: the owner classes are suppliers for purchasing).
--   - A month record goes on a supplier invoice when its hours are APPROVED
--     (status ready, or invoiced — the CLIENT side's mark of 0236; the
--     supplier side is independent of it and never reads or changes that
--     status), its card's supplier line belongs to an APPROVED PO of the
--     invoice's party (owner 2026-12-12 «تنتظر الاعتماد»: a unit on a DRAFT
--     PO waits until the PO is approved), and its supplier due is computable
--     (a supplier price, and the line's additional amount when there is
--     additional work). A month HELD from client invoicing («موقوف عن
--     الفوترة») still shows to purchasing with its reason and may be put on a
--     supplier invoice, EXCEPT when the hold's reason is no_timesheet «لا يوجد
--     كرت تحضير» (owner 2026-12-12 «المانع الوحيد هو عدم وجود كرت
--     التحضير»); the reasons no_po and other do not block.
--   - «ساعات المورد» (owner 2026-12-13, «التعديل لازم يكون عبر dialog عشان
--     مايكون متاح بالسهولة» and «التعديل للمشتريات فقط»): the client's
--     engineer may add hours to a unit's timesheet as compensation for
--     another unit (perhaps of another supplier) or for a fine; sales invoices
--     the client the full figure, the supplier is not paid for those hours.
--     So a unit-month keeps the client's figures (hours, days, additional
--     hours, additional days) as they are and may carry purchasing's own
--     figures, column by column (table card_month_supplier_figures; a column
--     left NULL — and every month without a row — follows the client's). The
--     supplier side reads them: the supplier dues of sales_card_months and
--     sales_card_month_slots (basic, additional, the legacy supplier_due and
--     so the margin), «الاضافي ينتظر المبلغ» of the supplier, the waiting
--     list, the statement rows and the frozen invoice line. The client side
--     (the client dues, the sales invoices, the hours page's figures) never
--     reads them. A supplier figure is LOWER than the client's (more is never
--     typed), with «سبب الخصم» chosen from two (owner 2026-12-13, after
--     seeing the dialog: «اسباب الخصم - تعويض مخالفة, تعويض معدة اخرى, هذي
--     نبغاها منسدلة, واذا كانت تعويض معدة اخرى يختار من المعدات الي في نفس
--     الشركة والمشروع, واذا اختار المعدة خلاص تروح للمعدة الثانية»): fine
--     «تعويض مخالفة» — credited to nobody — or other_unit «تعويض معدة اخرى»
--     with the month record of another unit of the same company, project and
--     work month, which RECEIVES the deducted figures (the client's minus
--     purchasing's, per column, stored when saved): its supplier figures are
--     its own (or the client's) plus what other units moved to it, computed
--     by the hours views; several units may give to one. One reason and one
--     receiving unit per unit-month (a deduction split between a fine and a
--     unit is not supported). The receiving unit is priced in the same kind
--     of quantity (hours for an hour or month price, days for a day or week
--     price) unless it is owned (then nothing is due to anyone: the link and
--     the events are kept). An optional note beside the reason. Written only
--     by set_card_month_supplier_figures (purchasing.manage), every change a
--     card event on BOTH units; clearing (back to the client's figures, the
--     other unit gives back what it received) is the same function with every
--     figure NULL. supplier_transfer_candidates lists the units the dialog
--     offers and why one cannot receive.
--   - The amount is COMPUTED, never typed: the line freezes the supplier
--     figures of sales_card_months at the moment the month is added
--     (supplier_due_basic / supplier_due_additional / their total, the
--     supplier price and unit, the month's standard hours, the additional
--     amount, the SUPPLIER figures). The view's numbers are taken, not
--     recomputed.
--   - VAT 15% on top; the frozen subtotal / vat_amount / total follow the
--     lines exactly like 0236 (halalas).
--   - One month record is on one supplier invoice at most. No hold reasons
--     on the supplier side: a month left out simply stays waiting. Deleting
--     an invoice or taking a month off it returns the month to waiting; an
--     invoice keeps at least one month (supplier_invoice_empty).
--   - What a supplier invoice freezes: the SUPPLIER side only. The line keeps
--     the month's supplier figures and amounts, the hours views read them
--     from the line while it exists, and purchasing's figures cannot change
--     (supplier_figures_invoiced). The client's figures, status and standard
--     hours stay free: only the sales invoice freezes them (0236). The month
--     record cannot be deleted nor moved to another month or card, and the
--     card keeps its unit, company and project (D below). A change of what a
--     unit RECEIVES from another is refused while the receiving unit is on a
--     supplier invoice (transfer_target_invoiced). A month that received
--     figures is neither deleted nor moved; one that gave its deduction is not
--     moved, and its deletion takes the gift back (an event on the other
--     unit).
--   - Read: purchasing.view (the invoices); the supplier figures and the
--     lines are also read by sales.view, the readers of the hours views.
--     Write: purchasing.manage. No new permission key.
--
-- A. Tables supplier_invoices (header, frozen totals, file),
--    supplier_invoice_lines (one per month record, UNIQUE card_month_id; the
--    frozen snapshot) and card_month_supplier_figures («ساعات المورد», one
--    row per month record at most: the figures, «سبب الخصم», the receiving
--    month record and the deducted figures). RLS: SELECT for purchasing.view (the
--    invoices) or sales.view OR purchasing.view (the lines and the supplier
--    figures, as equipment_card_months); no client write. Lines are never
--    updated (added or removed only), so they keep created_at; every writer
--    recomputes the header totals, which moves the header's updated_at.
-- B. The card events gain month_supplier_invoiced / month_supplier_uninvoiced,
--    month_supplier_figures_set / month_supplier_figures_cleared and, on the
--    receiving unit, month_supplier_hours_received /
--    month_supplier_hours_withdrawn.
-- C. The writers (purchasing.manage): create_supplier_invoice,
--    update_supplier_invoice, add_supplier_invoice_months,
--    remove_supplier_invoice_months, delete_supplier_invoice,
--    set_supplier_invoice_file, set_card_month_supplier_figures; internal
--    helpers supplier_invoice_clean_amount, supplier_invoice_refresh_totals,
--    supplier_invoice_attach_months, supplier_invoice_detach_months,
--    card_month_supplier_invoice_number, card_month_equipment_code; the
--    number reuses 0236's internal sales_invoice_clean_number.
-- D. What stays fixed while a month is on a supplier invoice:
--    D1. equipment_card_months (BEFORE UPDATE OR DELETE): while a supplier
--        invoice line holds the record, refuse its deletion and a change of
--        its month or card — card_month_supplier_invoiced (55000, DETAIL =
--        the supplier invoice number). Its figures, status, standard hours
--        and note stay free (the client side); the supplier side reads the
--        line. Covers delete_equipment_card_month and any cascade from a
--        card deletion.
--    D2. equipment_cards (BEFORE UPDATE OF equipment_id, company_id,
--        project_id): a card with a supplier invoice line keeps its unit,
--        company and project — movement_invoiced (55000, DETAIL = the
--        supplier invoice numbers), the token 0238's admin_update_movement
--        and the movement screens already use for the sales side.
--    D3. equipment_card_months (BEFORE UPDATE OF month, equipment_card_id OR
--        DELETE), «تعويض معدة اخرى»: a month that received figures is neither
--        deleted nor moved (card_month_transfer_target, DETAIL = the giving
--        units' codes), one that gave them is not moved
--        (card_month_transfer_source); deleting it tells the receiving unit.
--    set_card_month_supplier_figures refuses a month on a supplier invoice
--    (supplier_figures_invoiced) by itself, and a receiving unit on one
--    (transfer_target_invoiced).
-- E. The hours views read «ساعات المورد»: sales_card_months and
--    sales_card_month_slots recreated (CREATE OR REPLACE VIEW) from 0235
--    verbatim but for the supplier side — the figures sq (the line's, else
--    purchasing's or the client's plus what other units moved to the month),
--    the supplier dues from them (from the line's frozen amounts once on a
--    supplier invoice), the supplier's «الاضافي ينتظر المبلغ» from them —
--    and eighteen trailing columns supplier_hours, supplier_days,
--    supplier_additional_hours, supplier_additional_days,
--    supplier_figures_set, supplier_figures_differ, supplier_figures_note,
--    supplier_figures_updated_by, supplier_figures_updated_at,
--    supplier_invoiced, supplier_figures_reason,
--    supplier_transfer_target_month_id, supplier_transfer_target_code,
--    supplier_received_hours, supplier_received_days,
--    supplier_received_additional_hours, supplier_received_additional_days,
--    supplier_received_from. Every existing column keeps its name, type and place;
--    the client columns are unchanged.
-- F. The readers: the list view supplier_invoice_list (security_invoker)
--    and supplier_invoice_waiting_units(month, lessor, class, company,
--    project — the last four optional): «بانتظار الفوترة» as ONE FLAT LIST
--    of unit-months with the party's columns (owner 2026-12-12 «الثاني»: the
--    second model, the equipment list filtered by supplier, company and
--    project), the client's and the supplier's figures with purchasing's
--    note, also the rows of one party's statement PDF (SECURITY INVOKER: the
--    caller's RLS, purchasing.view), with the shared IMMUTABLE helper
--    supplier_invoice_blocked_reason; and supplier_transfer_candidates(month)
--    (SECURITY INVOKER), the units of «تعويض معدة اخرى».
-- G. The private bucket supplier-invoices (no size limit of its own, PDF /
--    JPEG / PNG / WEBP), path <invoice id>/<file>, and its storage policies.
--
-- Reads the columns of sales_card_months (0235 / 0237: supplier_due_basic,
-- supplier_due_additional, supplier_due_total, supplier_additional_missing,
-- supplier_additional_amount, supplier_price, supplier_rate_unit,
-- supplier_po_id, supplier_line_id, supplier_po_number, owned,
-- effective_standard_hours, display_status, the hold columns; E's
-- supplier_* figures) inside plpgsql and SQL bodies: apply after 0238.
-- Recreates the views sales_card_months and sales_card_month_slots of 0235
-- (E; 0237 changed only their comments, restated here); recreates no
-- function of 0235 / 0236 / 0237 / 0238 (set_project_month_standard_hours
-- of 0229 is left as it is: a supplier invoice no longer freezes the
-- client's standard hours).
--
-- Stable tokens: purchasing_manage_required (42501, assert_purchasing_manage);
-- invalid_party, invalid_lessor, invalid_owner_class, invalid_invoice_number,
-- invalid_invoice_date, invalid_supplier_amount, invalid_items, invalid_file,
-- invalid_supplier_figures, supplier_figures_above_client,
-- supplier_figures_not_lower, supplier_figures_reason_required,
-- invalid_supplier_figures_reason, transfer_target_required,
-- invalid_transfer_target, invalid_note (22023);
-- supplier_invoice_number_taken (23505); supplier_invoice_not_found,
-- card_month_not_found, transfer_target_not_found (P0002);
-- supplier_figures_busy (40001); supplier_invoice_internal_party,
-- card_month_already_supplier_invoiced, card_month_not_approved,
-- card_month_owned, card_month_no_supplier_po,
-- supplier_invoice_party_mismatch, supplier_po_not_approved,
-- card_month_no_timesheet, card_month_supplier_unpriced,
-- supplier_additional_amount_missing, card_month_not_on_supplier_invoice,
-- supplier_invoice_empty, card_month_supplier_invoiced, movement_invoiced,
-- supplier_figures_invoiced, transfer_target_invoiced,
-- transfer_target_mismatch, transfer_target_price_kind,
-- card_month_transfer_target, card_month_transfer_source (55000). The
-- per-month refusals of the attach carry DETAIL = the month record id;
-- supplier_figures_invoiced, transfer_target_invoiced and
-- card_month_supplier_invoiced carry the supplier invoice number,
-- transfer_target_mismatch / transfer_target_price_kind the receiving month
-- record id, card_month_transfer_target / card_month_transfer_source the
-- other units' codes.
--
-- Migration order: production already holds 0240 and 0241, which sort after
-- this file, so `db push` needs --include-all for it (it touches nothing of
-- theirs).
--
-- No data statement: no row of an existing table changes, no updated_at
-- moves (the only INSERT outside a function body is the bucket row). Every
-- month starts with no supplier figures, so every supplier due reads as
-- before until purchasing types one.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*) FROM public.supplier_invoices;            -- 0
--   SELECT count(*) FROM public.card_month_supplier_figures;  -- 0
--   SELECT id, public FROM storage.buckets WHERE id = 'supplier-invoices';
--   SELECT count(*), count(*) FILTER (WHERE blocked_reason IS NULL)
--   FROM public.supplier_invoice_waiting_units(date '2026-11-01');
--   SELECT max(updated_at) FROM public.equipment_card_months;  -- unchanged
--   -- The supplier dues as before (no supplier figures yet): 0 rows differ.
--   SELECT count(*) FROM public.sales_card_months
--   WHERE supplier_figures_differ OR supplier_invoiced;        -- 0
-- ===========================================================================

-- ===========================================================================
-- A. Tables
-- ===========================================================================
CREATE TABLE public.supplier_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The party: a lessor row OR an owner class, exactly one (as supplier_pos).
  lessor_id uuid REFERENCES public.lessors(id) ON DELETE RESTRICT,
  owner_class text
    CONSTRAINT supplier_invoices_owner_class_check
      CHECK (owner_class IS NULL OR owner_class IN ('takween', 'third_party_f', 'third_party_partnership_b')),
  CONSTRAINT supplier_invoices_party_check
    CHECK ((lessor_id IS NOT NULL) <> (owner_class IS NOT NULL)),
  -- The supplier's own number.
  invoice_number text NOT NULL
    CONSTRAINT supplier_invoices_number_check
      CHECK (invoice_number = btrim(invoice_number) AND char_length(invoice_number) BETWEEN 1 AND 50),
  invoice_date date NOT NULL,
  -- «مبلغ الفاتورة حسب المورد»: what the supplier wrote, before VAT.
  supplier_amount numeric(14, 2)
    CONSTRAINT supplier_invoices_supplier_amount_check
      CHECK (supplier_amount IS NULL OR supplier_amount >= 0),
  vat_rate numeric(5, 2) NOT NULL DEFAULT 15
    CONSTRAINT supplier_invoices_vat_rate_check CHECK (vat_rate >= 0 AND vat_rate <= 100),
  -- The frozen totals: the sum of the lines' amounts, the VAT on it, both.
  subtotal numeric(14, 2) NOT NULL DEFAULT 0,
  vat_amount numeric(14, 2) NOT NULL DEFAULT 0,
  total numeric(14, 2) NOT NULL DEFAULT 0,
  -- The optional file in the bucket supplier-invoices.
  file_path text
    CONSTRAINT supplier_invoices_file_path_key UNIQUE,
  file_name text
    CONSTRAINT supplier_invoices_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT supplier_invoices_file_size_check CHECK (file_size IS NULL OR file_size >= 1),
  file_type text
    CONSTRAINT supplier_invoices_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT supplier_invoices_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One number once per party, whatever the case and the spaces.
CREATE UNIQUE INDEX supplier_invoices_lessor_number_unique
  ON public.supplier_invoices (lessor_id, upper(btrim(invoice_number)))
  WHERE lessor_id IS NOT NULL;
CREATE UNIQUE INDEX supplier_invoices_owner_class_number_unique
  ON public.supplier_invoices (owner_class, upper(btrim(invoice_number)))
  WHERE owner_class IS NOT NULL;
CREATE INDEX supplier_invoices_lessor_date_idx
  ON public.supplier_invoices (lessor_id, invoice_date DESC)
  WHERE lessor_id IS NOT NULL;
CREATE INDEX supplier_invoices_owner_class_date_idx
  ON public.supplier_invoices (owner_class, invoice_date DESC)
  WHERE owner_class IS NOT NULL;
CREATE INDEX supplier_invoices_date_idx
  ON public.supplier_invoices (invoice_date DESC, created_at DESC);

CREATE TRIGGER supplier_invoices_updated_at
  BEFORE UPDATE ON public.supplier_invoices
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.supplier_invoices IS
  '0239: «فاتورة المورد» — an invoice issued by a supplier outside the program and recorded by purchasing: the party (a lessor or an owner class, exactly one; never the alazani class), the supplier''s own number (unique per party, case and spaces ignored), its date, the optional amount the supplier wrote before VAT (compared only), the frozen totals (subtotal = the sum of its lines, vat_amount = round(subtotal × vat_rate / 100, 2), total) and an optional file in the private bucket supplier-invoices. Read by purchasing.view; written only by the supplier invoice functions (purchasing.manage).';

COMMENT ON COLUMN public.supplier_invoices.lessor_id IS
  '0239: the party when it is a supplier row (lessors); NULL when the party is an owner class. Exactly one of lessor_id and owner_class (supplier_invoices_party_check).';
COMMENT ON COLUMN public.supplier_invoices.owner_class IS
  '0239: the party when it is an owner class (takween, third_party_f, third_party_partnership_b — the classes of supplier_pos.owner_class; the alazani class never has a supplier invoice); NULL for a lessor.';
COMMENT ON COLUMN public.supplier_invoices.invoice_number IS
  '0239: the number the supplier printed on the invoice, trimmed, 1 to 50 characters; unique per party compared as upper(btrim()) (supplier_invoices_lessor_number_unique, supplier_invoices_owner_class_number_unique).';
COMMENT ON COLUMN public.supplier_invoices.invoice_date IS
  '0239: the date the supplier printed on the invoice.';
COMMENT ON COLUMN public.supplier_invoices.supplier_amount IS
  '0239: «مبلغ الفاتورة حسب المورد» — the amount the supplier wrote, BEFORE VAT, optional (NULL = not typed). Only compared with subtotal (supplier_invoice_list.amount_difference); it never blocks a save.';
COMMENT ON COLUMN public.supplier_invoices.vat_rate IS
  '0239: the VAT percentage put on top of the subtotal, 15.';
COMMENT ON COLUMN public.supplier_invoices.subtotal IS
  '0239: the frozen sum of the lines'' amounts (before VAT), refreshed by every writer (supplier_invoice_refresh_totals).';
COMMENT ON COLUMN public.supplier_invoices.vat_amount IS
  '0239: round(subtotal × vat_rate / 100, 2), refreshed with the subtotal.';
COMMENT ON COLUMN public.supplier_invoices.total IS
  '0239: subtotal + vat_amount, refreshed with the subtotal.';
COMMENT ON COLUMN public.supplier_invoices.file_path IS
  '0239: the object path <invoice id>/<file> of the optional invoice file in the bucket supplier-invoices; NULL = no file. Set by set_supplier_invoice_file.';
COMMENT ON COLUMN public.supplier_invoices.file_name IS
  '0239: the original file name (1 to 200 characters), set with file_path.';
COMMENT ON COLUMN public.supplier_invoices.file_size IS
  '0239: the file size in bytes (1 or more; no ceiling of ours — the Storage service keeps its project-wide one), set with file_path.';
COMMENT ON COLUMN public.supplier_invoices.file_type IS
  '0239: the file type (PDF, JPEG, PNG or WEBP), set with file_path.';
COMMENT ON COLUMN public.supplier_invoices.created_by IS
  '0239: the user who recorded the invoice.';
COMMENT ON COLUMN public.supplier_invoices.created_at IS
  '0239: when the invoice was recorded.';
COMMENT ON COLUMN public.supplier_invoices.updated_at IS
  '0239: the last change of the header, its file or its lines (every line change refreshes the totals).';

CREATE TABLE public.supplier_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.supplier_invoices(id) ON DELETE CASCADE,
  -- The month record; a month is on one supplier invoice at most.
  card_month_id uuid NOT NULL REFERENCES public.equipment_card_months(id) ON DELETE RESTRICT
    CONSTRAINT supplier_invoice_lines_card_month_key UNIQUE,
  equipment_card_id uuid NOT NULL REFERENCES public.equipment_cards(id) ON DELETE RESTRICT,
  month date NOT NULL,
  -- The snapshot at the moment the month was put on the invoice.
  equipment_id uuid NOT NULL REFERENCES public.equipment(id) ON DELETE RESTRICT,
  equipment_code text,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  supplier_po_id uuid REFERENCES public.supplier_pos(id) ON DELETE SET NULL,
  supplier_line_id uuid REFERENCES public.supplier_po_equipment(id) ON DELETE SET NULL,
  supplier_po_number text,
  rate_unit text,
  price numeric(12, 2) NOT NULL,
  standard_hours integer,
  hours numeric(8, 2),
  days numeric(5, 2),
  additional_hours numeric(8, 2),
  additional_days numeric(5, 2),
  additional_amount numeric(12, 2),
  amount_basic numeric(14, 2) NOT NULL,
  amount_additional numeric(14, 2) NOT NULL DEFAULT 0,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT supplier_invoice_lines_amount_check CHECK (amount = amount_basic + amount_additional),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX supplier_invoice_lines_invoice_idx
  ON public.supplier_invoice_lines (invoice_id);
CREATE INDEX supplier_invoice_lines_card_month_idx
  ON public.supplier_invoice_lines (equipment_card_id, month);

COMMENT ON TABLE public.supplier_invoice_lines IS
  '0239: one unit-month of a «فاتورة المورد» (card_month_id unique: a month record is on one supplier invoice at most) with the FROZEN supplier snapshot of sales_card_months at the moment it was added: the SUPPLIER figures (hours / days and the additional ones — «ساعات المورد», else the client''s), the supplier price and its unit, the effective standard hours, the supplier line''s additional amount, amount_basic (supplier_due_basic), amount_additional (supplier_due_additional) and amount (supplier_due_total). Never updated: added and removed by the supplier invoice functions only. While a line exists the hours views read the month''s supplier figures and dues from it, purchasing''s supplier figures cannot change (supplier_figures_invoiced), the month record cannot be deleted nor moved (equipment_card_months_supplier_invoice_guard) and the card keeps its unit, company and project (equipment_cards_supplier_invoice_guard); the client''s figures stay free. Read by sales.view or purchasing.view (the hours views read it).';

COMMENT ON COLUMN public.supplier_invoice_lines.invoice_id IS
  '0239: the supplier invoice; its deletion takes the line along (delete_supplier_invoice detaches the months first, with their events).';
COMMENT ON COLUMN public.supplier_invoice_lines.card_month_id IS
  '0239: the month record (equipment_card_months) this line invoices; unique.';
COMMENT ON COLUMN public.supplier_invoice_lines.equipment_card_id IS
  '0239: the record''s equipment card.';
COMMENT ON COLUMN public.supplier_invoice_lines.month IS
  '0239: the record''s Saudi month (its first day).';
COMMENT ON COLUMN public.supplier_invoice_lines.equipment_id IS
  '0239: the unit at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.equipment_code IS
  '0239: the unit''s code at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.company_id IS
  '0239: the card''s company (the client) at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.project_id IS
  '0239: the card''s project at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.supplier_po_id IS
  '0239: the supplier PO of the card''s supplier line at the moment the month was added (SET NULL if that PO is deleted).';
COMMENT ON COLUMN public.supplier_invoice_lines.supplier_line_id IS
  '0239: the supplier PO line whose price was used (SET NULL if that line is deleted).';
COMMENT ON COLUMN public.supplier_invoice_lines.supplier_po_number IS
  '0239: that supplier PO''s number at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.rate_unit IS
  '0239: the supplier price''s unit (month / day / week / hour) at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.price IS
  '0239: the supplier price excluding VAT at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.standard_hours IS
  '0239: the month''s effective standard hours (the divisor of a monthly price) at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.hours IS
  '0239: the SUPPLIER''s hours of the month at the moment it was added («ساعات المورد», else the client''s: sales_card_months.supplier_hours); the hours views read it while the line exists.';
COMMENT ON COLUMN public.supplier_invoice_lines.days IS
  '0239: the SUPPLIER''s days of the month at the moment it was added («ساعات المورد», else the client''s: sales_card_months.supplier_days); the hours views read it while the line exists.';
COMMENT ON COLUMN public.supplier_invoice_lines.additional_hours IS
  '0239: the SUPPLIER''s additional hours of the month at the moment it was added («ساعات المورد», else the client''s: sales_card_months.supplier_additional_hours); the hours views read it while the line exists.';
COMMENT ON COLUMN public.supplier_invoice_lines.additional_days IS
  '0239: the SUPPLIER''s additional days of the month at the moment it was added («ساعات المورد», else the client''s: sales_card_months.supplier_additional_days); the hours views read it while the line exists.';
COMMENT ON COLUMN public.supplier_invoice_lines.additional_amount IS
  '0239: «ايجار الدوام الاضافي» of the supplier line (0237) at the moment the month was added; NULL = none typed (then there was no additional work).';
COMMENT ON COLUMN public.supplier_invoice_lines.amount_basic IS
  '0239: supplier_due_basic of sales_card_months, frozen.';
COMMENT ON COLUMN public.supplier_invoice_lines.amount_additional IS
  '0239: supplier_due_additional of sales_card_months (0 without additional work), frozen.';
COMMENT ON COLUMN public.supplier_invoice_lines.amount IS
  '0239: amount_basic + amount_additional (= supplier_due_total at the moment the month was added), frozen; the invoice''s subtotal sums it.';
COMMENT ON COLUMN public.supplier_invoice_lines.created_by IS
  '0239: the user who put the month on the invoice.';
COMMENT ON COLUMN public.supplier_invoice_lines.created_at IS
  '0239: when the month was put on the invoice (lines are never updated).';

ALTER TABLE public.supplier_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_invoice_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_supplier_invoices ON public.supplier_invoices
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('purchasing.view')));

-- The lines are also read by sales.view: the hours views (E) take a
-- supplier-invoiced month's supplier figures and dues from its line, which
-- sales already sees as supplier_due and in the card events.
CREATE POLICY select_supplier_invoice_lines ON public.supplier_invoice_lines
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.supplier_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.supplier_invoice_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.supplier_invoices TO authenticated;
GRANT SELECT ON public.supplier_invoice_lines TO authenticated;

-- «ساعات المورد»: purchasing's own figures of a month record, lower than the
-- client's, with «سبب الخصم» and, for «تعويض معدة اخرى», the month record
-- of the unit that receives the deducted figures.
CREATE TABLE public.card_month_supplier_figures (
  -- The month record; one row at most (none = the client's figures).
  card_month_id uuid PRIMARY KEY REFERENCES public.equipment_card_months(id) ON DELETE CASCADE,
  -- NULL = this figure follows the client's.
  hours numeric(8, 2)
    CONSTRAINT card_month_supplier_figures_hours_check
      CHECK (hours IS NULL OR (hours >= 0 AND hours <= 9999)),
  days numeric(5, 2)
    CONSTRAINT card_month_supplier_figures_days_check
      CHECK (days IS NULL OR (days >= 0 AND days <= 31)),
  additional_hours numeric(8, 2)
    CONSTRAINT card_month_supplier_figures_additional_hours_check
      CHECK (additional_hours IS NULL OR (additional_hours >= 0 AND additional_hours <= 9999)),
  additional_days numeric(5, 2)
    CONSTRAINT card_month_supplier_figures_additional_days_check
      CHECK (additional_days IS NULL OR (additional_days >= 0 AND additional_days <= 31)),
  -- A row with no figure is no row: clearing deletes it.
  CONSTRAINT card_month_supplier_figures_any_check
    CHECK (hours IS NOT NULL OR days IS NOT NULL OR additional_hours IS NOT NULL OR additional_days IS NOT NULL),
  -- «سبب الخصم»: «تعويض مخالفة» or «تعويض معدة اخرى».
  reason text NOT NULL
    CONSTRAINT card_month_supplier_figures_reason_check
      CHECK (reason IN ('fine', 'other_unit')),
  -- «تعويض معدة اخرى»: the month record that receives the deducted figures.
  target_card_month_id uuid REFERENCES public.equipment_card_months(id),
  CONSTRAINT card_month_supplier_figures_target_check
    CHECK ((reason = 'other_unit') = (target_card_month_id IS NOT NULL)
           AND target_card_month_id IS DISTINCT FROM card_month_id),
  -- The client's figure minus purchasing's, per column, when saved (0 for a
  -- figure that follows the client's); what the other unit receives.
  deducted_hours numeric(8, 2) NOT NULL DEFAULT 0
    CONSTRAINT card_month_supplier_figures_deducted_hours_check
      CHECK (deducted_hours >= 0 AND deducted_hours <= 9999),
  deducted_days numeric(5, 2) NOT NULL DEFAULT 0
    CONSTRAINT card_month_supplier_figures_deducted_days_check
      CHECK (deducted_days >= 0 AND deducted_days <= 31),
  deducted_additional_hours numeric(8, 2) NOT NULL DEFAULT 0
    CONSTRAINT card_month_supplier_figures_deducted_additional_hours_check
      CHECK (deducted_additional_hours >= 0 AND deducted_additional_hours <= 9999),
  deducted_additional_days numeric(5, 2) NOT NULL DEFAULT 0
    CONSTRAINT card_month_supplier_figures_deducted_additional_days_check
      CHECK (deducted_additional_days >= 0 AND deducted_additional_days <= 31),
  -- A deduction always: some figure lower than the client's.
  CONSTRAINT card_month_supplier_figures_deducted_check
    CHECK (deducted_hours + deducted_days + deducted_additional_hours + deducted_additional_days > 0),
  -- An optional note beside the reason.
  note text
    CONSTRAINT card_month_supplier_figures_note_check
      CHECK (note IS NULL OR (note = btrim(note) AND char_length(note) BETWEEN 1 AND 500)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- What a month received: the hours views sum the rows pointing at it.
CREATE INDEX card_month_supplier_figures_target_idx
  ON public.card_month_supplier_figures (target_card_month_id)
  WHERE target_card_month_id IS NOT NULL;

CREATE TRIGGER card_month_supplier_figures_updated_at
  BEFORE UPDATE ON public.card_month_supplier_figures
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.card_month_supplier_figures IS
  '0239: «ساعات المورد» — purchasing''s own figures of a unit-month when the supplier is not paid on the client''s (owner 2026-12-13: hours the client''s engineer added as compensation). A figure is LOWER than the client''s, with «سبب الخصم» (owner 2026-12-13 «اسباب الخصم - تعويض مخالفة, تعويض معدة اخرى, هذي نبغاها منسدلة»): fine «تعويض مخالفة» (credited to nobody) or other_unit «تعويض معدة اخرى» with the month record of another unit of the same company, project and work month that RECEIVES the deducted figures («واذا اختار المعدة خلاص تروح للمعدة الثانية»): the deducted_* columns, fixed when saved, are added to that unit''s supplier figures by the hours views. One row per month record at most; no row, or a NULL column, = the client''s figure. Read by the supplier side only: the supplier dues of sales_card_months / sales_card_month_slots, the supplier''s «الاضافي ينتظر المبلغ», supplier_invoice_waiting_units, supplier_transfer_candidates and the frozen supplier invoice line; the client side never reads it. Written only by set_card_month_supplier_figures (purchasing.manage, a card event on both units every change; clearing deletes the row); refused while the month, or the unit its figures go to, is on a supplier invoice. Follows its month record''s deletion (the receiving unit is told by a card event); a month that received figures cannot be deleted nor moved (guard_card_month_supplier_transfer). Read by sales.view or purchasing.view.';

COMMENT ON COLUMN public.card_month_supplier_figures.card_month_id IS
  '0239: the month record (equipment_card_months) these supplier figures belong to; the row goes with the record.';
COMMENT ON COLUMN public.card_month_supplier_figures.hours IS
  '0239: the supplier''s own hours of the month (0 up to the client''s hours: a deduction; more comes only from another unit''s «تعويض معدة اخرى»); NULL = the client''s hours.';
COMMENT ON COLUMN public.card_month_supplier_figures.days IS
  '0239: the supplier''s own days of the month (0 up to the client''s days); NULL = the client''s days.';
COMMENT ON COLUMN public.card_month_supplier_figures.additional_hours IS
  '0239: the supplier''s own additional hours of the month (0 up to the client''s); NULL = the client''s additional hours.';
COMMENT ON COLUMN public.card_month_supplier_figures.additional_days IS
  '0239: the supplier''s own additional days of the month (0 up to the client''s); NULL = the client''s additional days.';
COMMENT ON COLUMN public.card_month_supplier_figures.reason IS
  '0239: «سبب الخصم», required: fine («تعويض مخالفة», credited to nobody) or other_unit («تعويض معدة اخرى», target_card_month_id receives the deducted figures).';
COMMENT ON COLUMN public.card_month_supplier_figures.target_card_month_id IS
  '0239: for other_unit only (CHECK), the month record of another unit of the same company, project and work month that receives deducted_*; never the month itself.';
COMMENT ON COLUMN public.card_month_supplier_figures.deducted_hours IS
  '0239: the client''s hours minus purchasing''s when saved (0 when the hours follow the client''s); added to the receiving unit''s supplier hours for other_unit. A later change of the client''s hours does not move it: purchasing saves the dialog again.';
COMMENT ON COLUMN public.card_month_supplier_figures.deducted_days IS
  '0239: the client''s days minus purchasing''s when saved (0 when following); added to the receiving unit''s supplier days for other_unit.';
COMMENT ON COLUMN public.card_month_supplier_figures.deducted_additional_hours IS
  '0239: the client''s additional hours minus purchasing''s when saved (0 when following); added to the receiving unit''s for other_unit.';
COMMENT ON COLUMN public.card_month_supplier_figures.deducted_additional_days IS
  '0239: the client''s additional days minus purchasing''s when saved (0 when following); added to the receiving unit''s for other_unit.';
COMMENT ON COLUMN public.card_month_supplier_figures.note IS
  '0239: an optional note beside «سبب الخصم» (trimmed, 1 to 500); each change and its note are also kept as the card event month_supplier_figures_set.';
COMMENT ON COLUMN public.card_month_supplier_figures.created_by IS
  '0239: the user who first typed supplier figures for the month.';
COMMENT ON COLUMN public.card_month_supplier_figures.updated_by IS
  '0239: the user who last changed them.';
COMMENT ON COLUMN public.card_month_supplier_figures.created_at IS
  '0239: when supplier figures were first typed for the month.';
COMMENT ON COLUMN public.card_month_supplier_figures.updated_at IS
  '0239: the last change of the figures, the reason, the receiving unit or the note.';

ALTER TABLE public.card_month_supplier_figures ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_card_month_supplier_figures ON public.card_month_supplier_figures
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('sales.view')) OR (SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.card_month_supplier_figures FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.card_month_supplier_figures TO authenticated;

-- ===========================================================================
-- B. The card events gain the supplier invoice and «ساعات المورد»
-- ===========================================================================
ALTER TABLE public.equipment_card_events
  DROP CONSTRAINT equipment_card_events_type_check;
ALTER TABLE public.equipment_card_events
  ADD CONSTRAINT equipment_card_events_type_check CHECK (
    event_type IN (
      'month_recorded', 'month_updated', 'month_deleted',
      'client_price_changed', 'pricing_approved', 'pricing_returned',
      'card_ended', 'card_reopened',
      'month_submitted', 'month_approved', 'month_returned',
      'month_held', 'month_released', 'standard_hours_changed',
      'month_invoiced', 'month_uninvoiced',
      'month_supplier_invoiced', 'month_supplier_uninvoiced',
      'month_supplier_figures_set', 'month_supplier_figures_cleared',
      'month_supplier_hours_received', 'month_supplier_hours_withdrawn'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236 / 0239: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}), since 0236 the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) and, since 0239, the supplier invoice (month_supplier_invoiced {month, month_id, invoice_id, invoice_number, lessor_id, owner_class, amount}, month_supplier_uninvoiced {month, month_id, invoice_id, invoice_number, amount, via: removed | invoice_deleted}) and «ساعات المورد» (month_supplier_figures_set {month, month_id, hours, days, additional_hours, additional_days, reason, target_month_id, target_equipment_code, the four deducted_, their old_ values, old_reason, old_target_month_id, old_note, the client_ figures, note}, month_supplier_figures_cleared {month, month_id, the old_ figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client_ figures, note}; on the unit that receives a «تعويض معدة اخرى»: month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, hours, days, additional_hours, additional_days, their old_ values, note} and month_supplier_hours_withdrawn {month, month_id, from_month_id, from_equipment_code, the four, via: changed | cleared | source_deleted}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

-- ===========================================================================
-- C. The writers
-- ===========================================================================

-- C1. The supplier's amount (internal): NULL stays NULL, else 0 to
-- 999999999999.99, rounded to halalas.
CREATE FUNCTION public.supplier_invoice_clean_amount(p_amount numeric)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_amount IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_amount = 'NaN'::numeric OR p_amount < 0 OR p_amount > 999999999999.99 THEN
    RAISE EXCEPTION 'invalid_supplier_amount'
      USING ERRCODE = '22023',
            HINT = 'The supplier''s amount is 0 or more, before VAT.';
  END IF;
  RETURN round(p_amount, 2);
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_clean_amount(numeric) IS
  '0239: internal — «مبلغ الفاتورة حسب المورد» checked and rounded to 2 decimals (NULL stays NULL; NaN, below 0 or above 999999999999.99: invalid_supplier_amount). Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_invoice_clean_amount(numeric) FROM PUBLIC, anon, authenticated;

-- C2. The totals of one invoice, from its lines (internal).
CREATE FUNCTION public.supplier_invoice_refresh_totals(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_subtotal numeric(14, 2);
BEGIN
  SELECT COALESCE(sum(l.amount), 0) INTO v_subtotal
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;

  UPDATE public.supplier_invoices i
  SET subtotal = v_subtotal,
      vat_amount = round(v_subtotal * i.vat_rate / 100, 2),
      total = v_subtotal + round(v_subtotal * i.vat_rate / 100, 2)
  WHERE i.id = p_invoice_id;
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_refresh_totals(uuid) IS
  '0239: internal — recomputes a supplier invoice''s subtotal (the sum of its lines), vat_amount and total (the 0236 rule); the update moves the invoice''s updated_at. Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_invoice_refresh_totals(uuid) FROM PUBLIC, anon, authenticated;

-- C3. Put month records on a supplier invoice (internal). The caller has
-- checked purchasing.manage and locked the invoice row.
CREATE FUNCTION public.supplier_invoice_attach_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice public.supplier_invoices%ROWTYPE;
  v_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_po record;
  v_found integer;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_invoice FROM public.supplier_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of distinct month record ids is required.';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The cards first (in id order, as the hours writers lock a card before
  -- its month), then the month records.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  FOR v_month IN
    SELECT m.*
    FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.equipment_card_id, m.month
    FOR UPDATE
  LOOP
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_already_supplier_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'This month is already on a supplier invoice.';
    END IF;
    -- Approved hours: ready, or invoiced to the client (0236). The client
    -- status is read only, never changed here.
    IF v_month.status NOT IN ('ready', 'invoiced') THEN
      RAISE EXCEPTION 'card_month_not_approved'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Only a month whose hours are approved can be put on a supplier invoice.';
    END IF;

    -- The figures and the supplier amounts as the hours page shows them now.
    SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
    IF v_row.owned IS TRUE THEN
      RAISE EXCEPTION 'card_month_owned'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'An owned unit has no supplier invoice.';
    END IF;
    IF v_row.supplier_line_id IS NULL OR v_row.supplier_po_id IS NULL THEN
      RAISE EXCEPTION 'card_month_no_supplier_po'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit is on no supplier purchase order.';
    END IF;

    SELECT sp.lessor_id, sp.owner_class, sp.is_internal, sp.approval_status INTO v_po
    FROM public.supplier_pos sp
    WHERE sp.id = v_row.supplier_po_id;
    IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
      RAISE EXCEPTION 'card_month_owned'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'An internal purchase order has no supplier invoice.';
    END IF;
    IF v_po.lessor_id IS DISTINCT FROM v_invoice.lessor_id
       OR v_po.owner_class IS DISTINCT FROM v_invoice.owner_class THEN
      RAISE EXCEPTION 'supplier_invoice_party_mismatch'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'Every unit of a supplier invoice is on a purchase order of the invoice''s party.';
    END IF;
    -- Owner 2026-12-12 «تنتظر الاعتماد»: a unit on a draft PO waits.
    IF v_po.approval_status IS DISTINCT FROM 'approved' THEN
      RAISE EXCEPTION 'supplier_po_not_approved'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit''s purchase order is a draft: approve it first.';
    END IF;
    -- Owner 2026-12-12 «المانع الوحيد هو عدم وجود كرت التحضير»: of the client
    -- holds, only «لا يوجد كرت تحضير» blocks the supplier invoice too.
    IF v_row.hold_reason_code = 'no_timesheet' THEN
      RAISE EXCEPTION 'card_month_no_timesheet'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The month is held for a missing timesheet.';
    END IF;

    IF v_row.supplier_due_basic IS NULL THEN
      RAISE EXCEPTION 'card_month_supplier_unpriced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The unit has no usable supplier price for this month.';
    END IF;
    IF v_row.supplier_additional_missing IS TRUE OR v_row.supplier_due_additional IS NULL THEN
      RAISE EXCEPTION 'supplier_additional_amount_missing'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The additional work of this month has no supplier additional amount.';
    END IF;

    INSERT INTO public.supplier_invoice_lines (
      invoice_id, card_month_id, equipment_card_id, month,
      equipment_id, equipment_code, company_id, project_id,
      supplier_po_id, supplier_line_id, supplier_po_number,
      rate_unit, price, standard_hours,
      hours, days, additional_hours, additional_days, additional_amount,
      amount_basic, amount_additional, amount, created_by
    )
    VALUES (
      p_invoice_id, v_month.id, v_month.equipment_card_id, v_month.month,
      v_row.equipment_id, v_row.equipment_code, v_row.company_id, v_row.project_id,
      v_row.supplier_po_id, v_row.supplier_line_id, v_row.supplier_po_number,
      v_row.supplier_rate_unit, v_row.supplier_price, v_row.effective_standard_hours,
      -- «ساعات المورد»: the supplier's figures (purchasing's or the client's
      -- plus what other units moved to the month).
      v_row.supplier_hours, v_row.supplier_days, v_row.supplier_additional_hours, v_row.supplier_additional_days,
      v_row.supplier_additional_amount,
      v_row.supplier_due_basic, v_row.supplier_due_additional,
      v_row.supplier_due_basic + v_row.supplier_due_additional,
      auth.uid()
    );

    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_supplier_invoiced',
      jsonb_build_object(
        'month', v_month.month,
        'month_id', v_month.id,
        'invoice_id', p_invoice_id,
        'invoice_number', v_invoice.invoice_number,
        'lessor_id', v_invoice.lessor_id,
        'owner_class', v_invoice.owner_class,
        'amount', v_row.supplier_due_basic + v_row.supplier_due_additional
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) IS
  '0239: internal — puts month records on a supplier invoice: a non-empty list of distinct ids (invalid_items), each existing (card_month_not_found), on no supplier invoice yet (card_month_already_supplier_invoiced), approved — ready, or invoiced to the client (card_month_not_approved) —, not an owned unit nor on an internal PO (card_month_owned), with a supplier line (card_month_no_supplier_po) of a PO of the invoice''s party (supplier_invoice_party_mismatch) that is APPROVED (supplier_po_not_approved), not held from client invoicing for a missing timesheet (hold reason no_timesheet: card_month_no_timesheet; the other hold reasons do not matter), with a computable supplier due (card_month_supplier_unpriced) and its additional part covered (supplier_additional_amount_missing); every per-month refusal carries DETAIL = the record id. Locks the cards then the months; writes the frozen line from sales_card_months (supplier_due_basic, supplier_due_additional, their total, the supplier price and unit, the effective standard hours, the additional amount, the SUPPLIER figures supplier_hours / supplier_days / supplier_additional_hours / supplier_additional_days — «ساعات المورد», else the client''s) and records month_supplier_invoiced; the month''s status is not touched. Returns the count. Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_invoice_attach_months(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- C4. create_supplier_invoice.
CREATE FUNCTION public.create_supplier_invoice(
  p_lessor_id uuid,
  p_owner_class text,
  p_number text,
  p_date date,
  p_supplier_amount numeric,
  p_month_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_amount numeric(14, 2);
  v_id uuid;
BEGIN
  PERFORM public.assert_purchasing_manage();

  -- The party: a lessor OR an owner class, never the alazani class.
  IF (p_lessor_id IS NULL) = (p_owner_class IS NULL) THEN
    RAISE EXCEPTION 'invalid_party'
      USING ERRCODE = '22023',
            HINT = 'A supplier invoice has one party: a supplier or an owner class.';
  END IF;
  IF p_owner_class IS NOT NULL
     AND p_owner_class NOT IN ('alazani', 'takween', 'third_party_f', 'third_party_partnership_b') THEN
    RAISE EXCEPTION 'invalid_owner_class' USING ERRCODE = '22023';
  END IF;
  IF p_owner_class = 'alazani' THEN
    RAISE EXCEPTION 'supplier_invoice_internal_party'
      USING ERRCODE = '55000',
            HINT = 'Owned units have no supplier invoice.';
  END IF;
  IF p_lessor_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.lessors ls WHERE ls.id = p_lessor_id) THEN
    RAISE EXCEPTION 'invalid_lessor' USING ERRCODE = '22023';
  END IF;
  -- An internal supplier row is the company itself (owner 2026-12-12: only
  -- the owned units stay out of purchasing).
  IF p_lessor_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.lessors ls WHERE ls.id = p_lessor_id AND ls.is_internal) THEN
    RAISE EXCEPTION 'supplier_invoice_internal_party'
      USING ERRCODE = '55000',
            HINT = 'Owned units have no supplier invoice.';
  END IF;

  v_number := public.sales_invoice_clean_number(p_number);
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'invalid_invoice_date' USING ERRCODE = '22023';
  END IF;
  v_amount := public.supplier_invoice_clean_amount(p_supplier_amount);

  IF EXISTS (
    SELECT 1 FROM public.supplier_invoices i
    WHERE upper(btrim(i.invoice_number)) = upper(v_number)
      AND ((p_lessor_id IS NOT NULL AND i.lessor_id = p_lessor_id)
           OR (p_owner_class IS NOT NULL AND i.owner_class = p_owner_class))
  ) THEN
    RAISE EXCEPTION 'supplier_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice of this supplier carries this number.';
  END IF;

  BEGIN
    INSERT INTO public.supplier_invoices (
      lessor_id, owner_class, invoice_number, invoice_date, supplier_amount, created_by
    )
    VALUES (p_lessor_id, p_owner_class, v_number, p_date, v_amount, auth.uid())
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'supplier_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice of this supplier carries this number.';
  END;

  PERFORM 1 FROM public.supplier_invoices i WHERE i.id = v_id FOR UPDATE;
  PERFORM public.supplier_invoice_attach_months(v_id, p_month_ids);
  PERFORM public.supplier_invoice_refresh_totals(v_id);
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_supplier_invoice(uuid, text, text, date, numeric, uuid[]) IS
  '0239: «فاتورة مورد جديدة» — records a supplier invoice issued outside the program: the party, a lessor OR an owner class (invalid_party; invalid_lessor; invalid_owner_class; the alazani class or an internal supplier: supplier_invoice_internal_party), the supplier''s number (trimmed, 1 to 50: invalid_invoice_number; unique per party whatever the case: supplier_invoice_number_taken 23505), the date (invalid_invoice_date), the optional amount the supplier wrote before VAT (invalid_supplier_amount) and the month records it covers (supplier_invoice_attach_months: approved hours, an approved PO of the party, no missing-timesheet hold, priced, not on another supplier invoice). One transaction: a refused month refuses the invoice. Needs purchasing.manage. Returns the invoice id.';

REVOKE ALL ON FUNCTION public.create_supplier_invoice(uuid, text, text, date, numeric, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_invoice(uuid, text, text, date, numeric, uuid[]) TO authenticated;

-- C5. update_supplier_invoice: the number, the date, the supplier's amount.
CREATE FUNCTION public.update_supplier_invoice(
  p_invoice_id uuid,
  p_number text,
  p_date date,
  p_supplier_amount numeric DEFAULT NULL,
  p_clear_supplier_amount boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
  v_number text;
  v_amount numeric(14, 2);
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_number := public.sales_invoice_clean_number(p_number);
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'invalid_invoice_date' USING ERRCODE = '22023';
  END IF;
  -- NULL keeps the amount; p_clear_supplier_amount empties it.
  IF COALESCE(p_clear_supplier_amount, false) THEN
    v_amount := NULL;
  ELSIF p_supplier_amount IS NULL THEN
    v_amount := v_old.supplier_amount;
  ELSE
    v_amount := public.supplier_invoice_clean_amount(p_supplier_amount);
  END IF;

  IF v_number = v_old.invoice_number
     AND p_date = v_old.invoice_date
     AND v_amount IS NOT DISTINCT FROM v_old.supplier_amount THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.supplier_invoices i
    WHERE upper(btrim(i.invoice_number)) = upper(v_number)
      AND i.id <> p_invoice_id
      AND ((v_old.lessor_id IS NOT NULL AND i.lessor_id = v_old.lessor_id)
           OR (v_old.owner_class IS NOT NULL AND i.owner_class = v_old.owner_class))
  ) THEN
    RAISE EXCEPTION 'supplier_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice of this supplier carries this number.';
  END IF;

  BEGIN
    UPDATE public.supplier_invoices
    SET invoice_number = v_number, invoice_date = p_date, supplier_amount = v_amount
    WHERE id = p_invoice_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'supplier_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'Another invoice of this supplier carries this number.';
  END;
END;
$$;

COMMENT ON FUNCTION public.update_supplier_invoice(uuid, text, date, numeric, boolean) IS
  '0239: changes a supplier invoice''s number (invalid_invoice_number; supplier_invoice_number_taken within its party), date (invalid_invoice_date) and «مبلغ الفاتورة حسب المورد» (p_supplier_amount NULL keeps it, p_clear_supplier_amount true empties it; invalid_supplier_amount); the party and the months never change here. supplier_invoice_not_found. Needs purchasing.manage.';

REVOKE ALL ON FUNCTION public.update_supplier_invoice(uuid, text, date, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_supplier_invoice(uuid, text, date, numeric, boolean) TO authenticated;

-- C6. add_supplier_invoice_months.
CREATE FUNCTION public.add_supplier_invoice_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  PERFORM public.assert_purchasing_manage();

  PERFORM 1 FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_count := public.supplier_invoice_attach_months(p_invoice_id, p_month_ids);
  PERFORM public.supplier_invoice_refresh_totals(p_invoice_id);
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.add_supplier_invoice_months(uuid, uuid[]) IS
  '0239: puts more month records on an existing supplier invoice (the rules of supplier_invoice_attach_months) and recomputes its totals. supplier_invoice_not_found. Needs purchasing.manage. Returns the count added.';

REVOKE ALL ON FUNCTION public.add_supplier_invoice_months(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_supplier_invoice_months(uuid, uuid[]) TO authenticated;

-- C7. Take month records off a supplier invoice (internal): back to
-- waiting, an event. The month's status is not touched.
CREATE FUNCTION public.supplier_invoice_detach_months(
  p_invoice_id uuid,
  p_month_ids uuid[],
  p_via text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
  v_line public.supplier_invoice_lines%ROWTYPE;
  v_count integer := 0;
BEGIN
  SELECT i.invoice_number INTO v_number FROM public.supplier_invoices i WHERE i.id = p_invoice_id;

  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT l.equipment_card_id FROM public.supplier_invoice_lines l
    WHERE l.invoice_id = p_invoice_id AND l.card_month_id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids)
  ORDER BY m.equipment_card_id, m.month
  FOR UPDATE;

  FOR v_line IN
    DELETE FROM public.supplier_invoice_lines l
    WHERE l.invoice_id = p_invoice_id AND l.card_month_id = ANY (p_month_ids)
    RETURNING l.*
  LOOP
    PERFORM public.record_equipment_card_event(
      v_line.equipment_card_id,
      'month_supplier_uninvoiced',
      jsonb_build_object(
        'month', v_line.month,
        'month_id', v_line.card_month_id,
        'invoice_id', p_invoice_id,
        'invoice_number', v_number,
        'amount', v_line.amount,
        'via', p_via
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_detach_months(uuid, uuid[], text) IS
  '0239: internal — deletes the given month records'' lines of a supplier invoice (the months wait for a supplier invoice again; their status is not touched) and records month_supplier_uninvoiced {via}. Locks the cards then the months. Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_invoice_detach_months(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;

-- C8. remove_supplier_invoice_months: an invoice keeps at least one unit.
CREATE FUNCTION public.remove_supplier_invoice_months(
  p_invoice_id uuid,
  p_month_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_on integer;
  v_total integer;
  v_count integer;
BEGIN
  PERFORM public.assert_purchasing_manage();

  PERFORM 1 FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) FILTER (WHERE l.card_month_id = ANY (p_month_ids)), count(*)
  INTO v_on, v_total
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;
  IF v_on <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_on_supplier_invoice'
      USING ERRCODE = '55000',
            HINT = 'A month to remove is not on this supplier invoice.';
  END IF;
  IF v_on = v_total THEN
    RAISE EXCEPTION 'supplier_invoice_empty'
      USING ERRCODE = '55000',
            HINT = 'A supplier invoice keeps at least one unit: delete the invoice instead.';
  END IF;

  v_count := public.supplier_invoice_detach_months(p_invoice_id, p_month_ids, 'removed');
  PERFORM public.supplier_invoice_refresh_totals(p_invoice_id);
  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.remove_supplier_invoice_months(uuid, uuid[]) IS
  '0239: takes month records off a supplier invoice (invalid_items; card_month_not_on_supplier_invoice; never all of them: supplier_invoice_empty); they wait again (event month_supplier_uninvoiced {via: removed}); recomputes the totals. supplier_invoice_not_found. Needs purchasing.manage. Returns the count removed.';

REVOKE ALL ON FUNCTION public.remove_supplier_invoice_months(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_supplier_invoice_months(uuid, uuid[]) TO authenticated;

-- C9. delete_supplier_invoice: its months wait again. Returns the stored
-- file path (the screen removes the object, which no row stores any more).
CREATE FUNCTION public.delete_supplier_invoice(p_invoice_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
  v_ids uuid[];
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT array_agg(l.card_month_id) INTO v_ids
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = p_invoice_id;
  IF v_ids IS NOT NULL THEN
    PERFORM public.supplier_invoice_detach_months(p_invoice_id, v_ids, 'invoice_deleted');
  END IF;

  DELETE FROM public.supplier_invoices i WHERE i.id = p_invoice_id;
  RETURN v_old.file_path;
END;
$$;

COMMENT ON FUNCTION public.delete_supplier_invoice(uuid) IS
  '0239: deletes a supplier invoice; every month on it waits for a supplier invoice again (event month_supplier_uninvoiced {via: invoice_deleted}). supplier_invoice_not_found. Needs purchasing.manage. Returns the file path it stored (NULL without a file) for the screen to remove the object.';

REVOKE ALL ON FUNCTION public.delete_supplier_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_supplier_invoice(uuid) TO authenticated;

-- C10. set_supplier_invoice_file: after the upload to <invoice id>/<file>.
CREATE FUNCTION public.set_supplier_invoice_file(
  p_invoice_id uuid,
  p_path text,
  p_name text DEFAULT NULL,
  p_size integer DEFAULT NULL,
  p_type text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
  v_parts text[];
  v_name text := NULLIF(btrim(p_name), '');
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_path IS NULL THEN
    UPDATE public.supplier_invoices
    SET file_path = NULL, file_name = NULL, file_size = NULL, file_type = NULL
    WHERE id = p_invoice_id;
    RETURN v_old.file_path;
  END IF;

  v_parts := string_to_array(p_path, '/');
  IF cardinality(v_parts) <> 2
     OR v_parts[1] <> p_invoice_id::text
     OR v_parts[2] = ''
     OR v_name IS NULL OR char_length(v_name) > 200
     OR p_size IS NULL OR p_size < 1
     OR p_type IS NULL OR p_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') THEN
    RAISE EXCEPTION 'invalid_file'
      USING ERRCODE = '22023',
            HINT = 'A file <invoice id>/<name>: a non-empty PDF, JPEG, PNG or WEBP.';
  END IF;

  UPDATE public.supplier_invoices
  SET file_path = p_path, file_name = v_name, file_size = p_size, file_type = p_type
  WHERE id = p_invoice_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) IS
  '0239: stores (or with p_path NULL clears) the file of a supplier invoice after its upload to the bucket supplier-invoices at <invoice id>/<file> (invalid_file: the path shape, a name of 1 to 200, at least 1 byte — no ceiling of ours, owner 2026-12-12 —, PDF / JPEG / PNG / WEBP). supplier_invoice_not_found. Needs purchasing.manage. Returns the previous path when it changed (the screen removes that object), else NULL.';

REVOKE ALL ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) TO authenticated;

-- C11. Two internal readers of a month record: the supplier invoice it is on
-- (its number, else NULL) and its unit's code.
CREATE FUNCTION public.card_month_supplier_invoice_number(p_month_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT i.invoice_number
  FROM public.supplier_invoice_lines l
  JOIN public.supplier_invoices i ON i.id = l.invoice_id
  WHERE l.card_month_id = p_month_id
$$;

COMMENT ON FUNCTION public.card_month_supplier_invoice_number(uuid) IS
  '0239: the number of the supplier invoice a month record is on, else NULL. Internal to the «ساعات المورد» functions; not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_supplier_invoice_number(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.card_month_equipment_code(p_month_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT e.code
  FROM public.equipment_card_months m
  JOIN public.equipment_cards c ON c.id = m.equipment_card_id
  JOIN public.equipment e ON e.id = c.equipment_id
  WHERE m.id = p_month_id
$$;

COMMENT ON FUNCTION public.card_month_equipment_code(uuid) IS
  '0239: the code of a month record''s unit, for the «ساعات المورد» card events and refusals. Internal; not callable by clients.';

REVOKE ALL ON FUNCTION public.card_month_equipment_code(uuid) FROM PUBLIC, anon, authenticated;

-- C12. set_card_month_supplier_figures: «ساعات المورد», purchasing only. A
-- figure lower than the client's with «سبب الخصم» — fine «تعويض مخالفة» or
-- other_unit «تعويض معدة اخرى» with the month record of the unit that
-- receives the deducted figures —; every figure NULL clears them (back to the
-- client's, and the other unit gives back what it received).
CREATE FUNCTION public.set_card_month_supplier_figures(
  p_month_id uuid,
  p_hours numeric,
  p_days numeric,
  p_additional_hours numeric,
  p_additional_days numeric,
  p_reason text,
  p_target_month_id uuid,
  p_note text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_card_id uuid;
  v_month public.equipment_card_months%ROWTYPE;
  v_target_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_target_row record;
  v_po record;
  v_source_card record;
  v_target_card record;
  v_number text;
  v_old public.card_month_supplier_figures%ROWTYPE;
  v_has_old boolean;
  v_old_target uuid;
  v_clear boolean;
  v_reason text := NULLIF(btrim(p_reason), '');
  v_target uuid;
  v_note text := NULLIF(btrim(p_note), '');
  v_hours numeric(8, 2);
  v_days numeric(5, 2);
  v_additional_hours numeric(8, 2);
  v_additional_days numeric(5, 2);
  v_d_hours numeric(8, 2) := 0;
  v_d_days numeric(5, 2) := 0;
  v_d_additional_hours numeric(8, 2) := 0;
  v_d_additional_days numeric(5, 2) := 0;
  v_old_moved boolean;
  v_moves_changed boolean;
  v_source_code text;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT m.equipment_card_id INTO v_card_id
  FROM public.equipment_card_months m
  WHERE m.id = p_month_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  v_clear := p_hours IS NULL AND p_days IS NULL AND p_additional_hours IS NULL AND p_additional_days IS NULL;

  -- «سبب الخصم» (owner 2026-12-13, a dropdown of two), and for «تعويض معدة
  -- اخرى» the unit that receives the deduction. Clearing needs neither.
  IF NOT v_clear THEN
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'supplier_figures_reason_required'
        USING ERRCODE = '22023',
              HINT = 'Choose «سبب الخصم»: fine or other_unit.';
    END IF;
    IF v_reason NOT IN ('fine', 'other_unit') THEN
      RAISE EXCEPTION 'invalid_supplier_figures_reason'
        USING ERRCODE = '22023',
              HINT = 'The reason is fine or other_unit.';
    END IF;
    IF v_reason = 'other_unit' THEN
      IF p_target_month_id IS NULL THEN
        RAISE EXCEPTION 'transfer_target_required'
          USING ERRCODE = '22023',
                HINT = 'Choose the unit that receives the deducted figures.';
      END IF;
      v_target := p_target_month_id;
    ELSIF p_target_month_id IS NOT NULL THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A fine moves nothing to another unit.';
    END IF;
    IF v_target = p_month_id THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A month cannot receive its own deduction.';
    END IF;
    IF v_target IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.equipment_card_months m WHERE m.id = v_target) THEN
      RAISE EXCEPTION 'transfer_target_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  -- The unit the deduction went to so far (read again under the locks).
  SELECT f.target_card_month_id INTO v_old_target
  FROM public.card_month_supplier_figures f
  WHERE f.card_month_id = p_month_id;

  -- Lock order: the cards of this month, of the unit that receives and of
  -- the one that received so far, by id; then those month records, by id
  -- (card before month, as the hours writers and the supplier invoice), so
  -- two crossing moves cannot deadlock; then purchasing's row.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id
    FROM public.equipment_card_months m
    WHERE m.id IN (p_month_id, v_target, v_old_target)
  )
  ORDER BY c.id
  FOR UPDATE;
  PERFORM 1
  FROM public.equipment_card_months m
  WHERE m.id IN (p_month_id, v_target, v_old_target)
  ORDER BY m.id
  FOR UPDATE;

  SELECT * INTO v_month FROM public.equipment_card_months m WHERE m.id = p_month_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_target IS NOT NULL THEN
    SELECT * INTO v_target_month FROM public.equipment_card_months m WHERE m.id = v_target;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'transfer_target_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT * INTO v_old
  FROM public.card_month_supplier_figures f
  WHERE f.card_month_id = p_month_id
  FOR UPDATE;
  v_has_old := FOUND;
  IF (CASE WHEN v_has_old THEN v_old.target_card_month_id END) IS DISTINCT FROM v_old_target THEN
    RAISE EXCEPTION 'supplier_figures_busy'
      USING ERRCODE = '40001',
            HINT = 'The supplier figures changed meanwhile: try again.';
  END IF;
  v_old_moved := v_has_old AND v_old.target_card_month_id IS NOT NULL;

  -- Only a supplier's unit has supplier figures.
  SELECT s.owned, s.supplier_po_id, s.supplier_line_id, s.supplier_rate_unit INTO v_row
  FROM public.sales_card_months s
  WHERE s.id = p_month_id;
  IF v_row.owned IS TRUE THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An owned unit has no supplier figures.';
  END IF;
  IF v_row.supplier_line_id IS NULL OR v_row.supplier_po_id IS NULL THEN
    RAISE EXCEPTION 'card_month_no_supplier_po'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'The unit is on no supplier purchase order.';
  END IF;
  SELECT sp.is_internal, sp.owner_class INTO v_po
  FROM public.supplier_pos sp
  WHERE sp.id = v_row.supplier_po_id;
  IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
    RAISE EXCEPTION 'card_month_owned'
      USING ERRCODE = '55000',
            DETAIL = p_month_id::text,
            HINT = 'An internal purchase order has no supplier figures.';
  END IF;

  -- Frozen once the month is on a supplier invoice.
  v_number := public.card_month_supplier_invoice_number(p_month_id);
  IF v_number IS NOT NULL THEN
    RAISE EXCEPTION 'supplier_figures_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_number,
            HINT = 'This month is on a supplier invoice: take it off the invoice first.';
  END IF;

  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  v_source_code := public.card_month_equipment_code(p_month_id);

  IF v_clear THEN
    -- Back to the client's figures; the other unit gives back what it
    -- received, refused while that unit is on a supplier invoice.
    IF NOT v_has_old THEN
      RETURN false;
    END IF;
    IF v_old_moved THEN
      v_number := public.card_month_supplier_invoice_number(v_old.target_card_month_id);
      IF v_number IS NOT NULL THEN
        RAISE EXCEPTION 'transfer_target_invoiced'
          USING ERRCODE = '55000',
                DETAIL = v_number,
                HINT = 'The unit that received these figures is on a supplier invoice: take it off the invoice first.';
      END IF;
    END IF;
    DELETE FROM public.card_month_supplier_figures f WHERE f.card_month_id = p_month_id;
    PERFORM public.record_equipment_card_event(
      v_month.equipment_card_id,
      'month_supplier_figures_cleared',
      jsonb_build_object(
        'month', v_month.month,
        'month_id', v_month.id,
        'old_hours', v_old.hours,
        'old_days', v_old.days,
        'old_additional_hours', v_old.additional_hours,
        'old_additional_days', v_old.additional_days,
        'old_reason', v_old.reason,
        'old_target_month_id', v_old.target_card_month_id,
        'old_target_equipment_code', public.card_month_equipment_code(v_old.target_card_month_id),
        'old_note', v_old.note,
        'client_hours', v_month.hours,
        'client_days', v_month.days,
        'client_additional_hours', v_month.additional_hours,
        'client_additional_days', v_month.additional_days,
        'note', v_note
      )
    );
    IF v_old_moved THEN
      PERFORM public.record_equipment_card_event(
        (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = v_old.target_card_month_id),
        'month_supplier_hours_withdrawn',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_old.target_card_month_id,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_old.deducted_hours,
          'days', v_old.deducted_days,
          'additional_hours', v_old.deducted_additional_hours,
          'additional_days', v_old.deducted_additional_days,
          'via', 'cleared'
        )
      );
    END IF;
    RETURN true;
  END IF;

  -- The figures: NULL follows the client's, else 0 to 9999 hours / 0 to 31
  -- days (the limits of equipment_card_months), rounded to 2 decimals.
  IF (p_hours IS NOT NULL AND (p_hours = 'NaN'::numeric OR p_hours < 0 OR p_hours > 9999))
     OR (p_days IS NOT NULL AND (p_days = 'NaN'::numeric OR p_days < 0 OR p_days > 31))
     OR (p_additional_hours IS NOT NULL
         AND (p_additional_hours = 'NaN'::numeric OR p_additional_hours < 0 OR p_additional_hours > 9999))
     OR (p_additional_days IS NOT NULL
         AND (p_additional_days = 'NaN'::numeric OR p_additional_days < 0 OR p_additional_days > 31)) THEN
    RAISE EXCEPTION 'invalid_supplier_figures'
      USING ERRCODE = '22023',
            HINT = 'Hours are 0 to 9999 and days 0 to 31; an empty figure follows the client''s.';
  END IF;
  v_hours := round(p_hours, 2);
  v_days := round(p_days, 2);
  v_additional_hours := round(p_additional_hours, 2);
  v_additional_days := round(p_additional_days, 2);

  -- A deduction only (owner 2026-12-13): more than the client's figure
  -- comes only from another unit's «تعويض معدة اخرى».
  IF v_hours > v_month.hours
     OR v_days > COALESCE(v_month.days, 0)
     OR v_additional_hours > COALESCE(v_month.additional_hours, 0)
     OR v_additional_days > COALESCE(v_month.additional_days, 0) THEN
    RAISE EXCEPTION 'supplier_figures_above_client'
      USING ERRCODE = '22023',
            HINT = 'The supplier''s figure is at most the client''s; more comes only from another unit.';
  END IF;
  IF v_hours IS NOT NULL THEN
    v_d_hours := v_month.hours - v_hours;
  END IF;
  IF v_days IS NOT NULL THEN
    v_d_days := COALESCE(v_month.days, 0) - v_days;
  END IF;
  IF v_additional_hours IS NOT NULL THEN
    v_d_additional_hours := COALESCE(v_month.additional_hours, 0) - v_additional_hours;
  END IF;
  IF v_additional_days IS NOT NULL THEN
    v_d_additional_days := COALESCE(v_month.additional_days, 0) - v_additional_days;
  END IF;
  IF v_d_hours + v_d_days + v_d_additional_hours + v_d_additional_days = 0 THEN
    RAISE EXCEPTION 'supplier_figures_not_lower'
      USING ERRCODE = '22023',
            HINT = 'Lower at least one figure below the client''s, or leave them all empty.';
  END IF;

  -- «تعويض معدة اخرى»: another unit of the same company and project, the same
  -- work month, priced in the same kind of quantity (hours for an hour or
  -- month price, days for a day or week price) unless it is owned.
  IF v_target IS NOT NULL THEN
    SELECT c.equipment_id, c.company_id, c.project_id INTO v_source_card
    FROM public.equipment_cards c
    WHERE c.id = v_month.equipment_card_id;
    SELECT c.equipment_id, c.company_id, c.project_id INTO v_target_card
    FROM public.equipment_cards c
    WHERE c.id = v_target_month.equipment_card_id;
    IF v_target_card.equipment_id = v_source_card.equipment_id THEN
      RAISE EXCEPTION 'invalid_transfer_target'
        USING ERRCODE = '22023',
              HINT = 'A unit cannot receive its own deduction.';
    END IF;
    IF v_target_month.month <> v_month.month
       OR v_target_card.company_id IS DISTINCT FROM v_source_card.company_id
       OR v_target_card.project_id IS DISTINCT FROM v_source_card.project_id THEN
      RAISE EXCEPTION 'transfer_target_mismatch'
        USING ERRCODE = '55000',
              DETAIL = v_target::text,
              HINT = 'The other unit must be of the same company, project and work month.';
    END IF;
    SELECT s.owned, s.supplier_rate_unit INTO v_target_row
    FROM public.sales_card_months s
    WHERE s.id = v_target;
    IF v_target_row.owned IS NOT TRUE
       AND v_row.supplier_rate_unit IS NOT NULL
       AND v_target_row.supplier_rate_unit IS NOT NULL
       AND (v_row.supplier_rate_unit IN ('day', 'week')) <> (v_target_row.supplier_rate_unit IN ('day', 'week')) THEN
      RAISE EXCEPTION 'transfer_target_price_kind'
        USING ERRCODE = '55000',
              DETAIL = v_target::text,
              HINT = 'One unit is priced by hours and the other by days.';
    END IF;
  END IF;

  -- What the other units receive changes: refused while the unit that
  -- received so far, or the one that receives now, is on a supplier invoice.
  v_moves_changed := CASE
    WHEN NOT v_old_moved THEN v_target IS NOT NULL
    ELSE v_old.target_card_month_id IS DISTINCT FROM v_target
      OR v_old.deducted_hours <> v_d_hours
      OR v_old.deducted_days <> v_d_days
      OR v_old.deducted_additional_hours <> v_d_additional_hours
      OR v_old.deducted_additional_days <> v_d_additional_days
  END;
  IF v_old_moved AND v_moves_changed THEN
    v_number := public.card_month_supplier_invoice_number(v_old.target_card_month_id);
    IF v_number IS NOT NULL THEN
      RAISE EXCEPTION 'transfer_target_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_number,
              HINT = 'The unit that received these figures is on a supplier invoice: take it off the invoice first.';
    END IF;
  END IF;
  IF v_target IS NOT NULL AND v_moves_changed THEN
    v_number := public.card_month_supplier_invoice_number(v_target);
    IF v_number IS NOT NULL THEN
      RAISE EXCEPTION 'transfer_target_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_number,
              HINT = 'The unit that would receive these figures is on a supplier invoice: take it off the invoice first.';
    END IF;
  END IF;

  IF v_has_old
     AND v_old.hours IS NOT DISTINCT FROM v_hours
     AND v_old.days IS NOT DISTINCT FROM v_days
     AND v_old.additional_hours IS NOT DISTINCT FROM v_additional_hours
     AND v_old.additional_days IS NOT DISTINCT FROM v_additional_days
     AND v_old.reason = v_reason
     AND v_old.target_card_month_id IS NOT DISTINCT FROM v_target
     AND v_old.deducted_hours = v_d_hours
     AND v_old.deducted_days = v_d_days
     AND v_old.deducted_additional_hours = v_d_additional_hours
     AND v_old.deducted_additional_days = v_d_additional_days
     AND v_old.note IS NOT DISTINCT FROM v_note THEN
    RETURN false;
  END IF;

  INSERT INTO public.card_month_supplier_figures AS t (
    card_month_id, hours, days, additional_hours, additional_days, reason, target_card_month_id,
    deducted_hours, deducted_days, deducted_additional_hours, deducted_additional_days,
    note, created_by, updated_by
  )
  VALUES (
    p_month_id, v_hours, v_days, v_additional_hours, v_additional_days, v_reason, v_target,
    v_d_hours, v_d_days, v_d_additional_hours, v_d_additional_days,
    v_note, auth.uid(), auth.uid()
  )
  ON CONFLICT (card_month_id) DO UPDATE
    SET hours = EXCLUDED.hours,
        days = EXCLUDED.days,
        additional_hours = EXCLUDED.additional_hours,
        additional_days = EXCLUDED.additional_days,
        reason = EXCLUDED.reason,
        target_card_month_id = EXCLUDED.target_card_month_id,
        deducted_hours = EXCLUDED.deducted_hours,
        deducted_days = EXCLUDED.deducted_days,
        deducted_additional_hours = EXCLUDED.deducted_additional_hours,
        deducted_additional_days = EXCLUDED.deducted_additional_days,
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by;

  PERFORM public.record_equipment_card_event(
    v_month.equipment_card_id,
    'month_supplier_figures_set',
    jsonb_build_object(
      'month', v_month.month,
      'month_id', v_month.id,
      'hours', v_hours,
      'days', v_days,
      'additional_hours', v_additional_hours,
      'additional_days', v_additional_days,
      'reason', v_reason,
      'target_month_id', v_target,
      'target_equipment_code', public.card_month_equipment_code(v_target),
      'deducted_hours', v_d_hours,
      'deducted_days', v_d_days,
      'deducted_additional_hours', v_d_additional_hours,
      'deducted_additional_days', v_d_additional_days,
      'old_hours', v_old.hours,
      'old_days', v_old.days,
      'old_additional_hours', v_old.additional_hours,
      'old_additional_days', v_old.additional_days,
      'old_reason', v_old.reason,
      'old_target_month_id', v_old.target_card_month_id,
      'old_note', v_old.note,
      'client_hours', v_month.hours,
      'client_days', v_month.days,
      'client_additional_hours', v_month.additional_hours,
      'client_additional_days', v_month.additional_days,
      'note', v_note
    )
  );

  -- The other units: the one that received so far gives it back, the one
  -- chosen receives (one event with the old amounts when it is the same).
  IF v_moves_changed THEN
    IF v_old_moved AND v_old.target_card_month_id IS DISTINCT FROM v_target THEN
      PERFORM public.record_equipment_card_event(
        (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = v_old.target_card_month_id),
        'month_supplier_hours_withdrawn',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_old.target_card_month_id,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_old.deducted_hours,
          'days', v_old.deducted_days,
          'additional_hours', v_old.deducted_additional_hours,
          'additional_days', v_old.deducted_additional_days,
          'via', 'changed'
        )
      );
    END IF;
    IF v_target IS NOT NULL THEN
      PERFORM public.record_equipment_card_event(
        v_target_month.equipment_card_id,
        'month_supplier_hours_received',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_target,
          'from_month_id', v_month.id,
          'from_equipment_code', v_source_code,
          'hours', v_d_hours,
          'days', v_d_days,
          'additional_hours', v_d_additional_hours,
          'additional_days', v_d_additional_days,
          'old_hours', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_hours END,
          'old_days', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_days END,
          'old_additional_hours', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_additional_hours END,
          'old_additional_days', CASE WHEN v_old.target_card_month_id = v_target THEN v_old.deducted_additional_days END,
          'note', v_note
        )
      );
    END IF;
  END IF;
  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) IS
  '0239: «ساعات المورد» — sets purchasing''s own figures of a month record (owner 2026-12-13: through a dialog, purchasing only): hours, days, additional hours, additional days, each NULL = follows the client''s, each at most the client''s (supplier_figures_above_client; out of 0 to 9999 hours / 0 to 31 days: invalid_supplier_figures) and at least one lower (supplier_figures_not_lower), with «سبب الخصم» p_reason (supplier_figures_reason_required, invalid_supplier_figures_reason): fine «تعويض مخالفة» (no p_target_month_id: invalid_transfer_target) or other_unit «تعويض معدة اخرى» with p_target_month_id (transfer_target_required; unknown: transfer_target_not_found; itself or the same unit: invalid_transfer_target), the month record of another unit of the same company, project and work month (transfer_target_mismatch) priced in the same kind of quantity unless owned (transfer_target_price_kind), which RECEIVES the deducted figures (client''s minus purchasing''s per column, stored when saved); an optional note (over 500: invalid_note). Every figure NULL clears them (nothing to clear: no change) and the other unit gives back what it received. Refuses an unknown record (card_month_not_found), an owned unit or an internal PO (card_month_owned), a unit with no supplier line (card_month_no_supplier_po), a month on a supplier invoice (supplier_figures_invoiced) and a change of what another unit receives while that unit (the one so far or the one chosen) is on a supplier invoice (transfer_target_invoiced, 55000, DETAIL = the invoice number). Locks the cards of the month and of both other units by id, then those month records by id, then the row (supplier_figures_busy, 40001, if it changed meanwhile). Records month_supplier_figures_set {month, month_id, the four figures, reason, target_month_id, target_equipment_code, the four deducted_, their old values, old_reason, old_target_month_id, old_note, the client''s four figures, note} or month_supplier_figures_cleared {month, month_id, the old figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client''s, note} on the unit''s card, and month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, the four received, their old values when the same unit received before, note} / month_supplier_hours_withdrawn {…, via: changed | cleared} on the other unit''s card. The client''s figures, status and updated_at are not touched. Needs purchasing.manage. Returns whether anything changed.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_figures(uuid, numeric, numeric, numeric, numeric, text, uuid, text) TO authenticated;

-- ===========================================================================
-- D. What stays fixed while a month is on a supplier invoice
-- ===========================================================================

-- D1. The month record stays (not deleted, not moved to another month or
-- card). Its figures, status, standard hours and note stay free: the
-- supplier side reads the line (E), the client side is frozen by the sales
-- invoice only (0236).
CREATE FUNCTION public.guard_card_month_supplier_invoiced()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.month IS NOT DISTINCT FROM OLD.month
     AND NEW.equipment_card_id IS NOT DISTINCT FROM OLD.equipment_card_id THEN
    RETURN NEW;
  END IF;

  SELECT i.invoice_number INTO v_number
  FROM public.supplier_invoice_lines l
  JOIN public.supplier_invoices i ON i.id = l.invoice_id
  WHERE l.card_month_id = OLD.id;
  IF FOUND THEN
    RAISE EXCEPTION 'card_month_supplier_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_number,
            HINT = 'This month is on a supplier invoice: take it off the invoice first.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_card_month_supplier_invoiced() IS
  '0239: BEFORE UPDATE OF month, equipment_card_id OR DELETE trigger function of equipment_card_months. While a supplier invoice line holds the record it refuses the record''s deletion and a change of its month or card: card_month_supplier_invoiced (55000, DETAIL = the supplier invoice number). The figures, status, standard hours and note stay free: a supplier invoice freezes the SUPPLIER side only (the line keeps the supplier figures and amounts, which the hours views read while it exists, and set_card_month_supplier_figures refuses the month), the client''s figures are frozen by the sales invoice only (0236). Covers delete_equipment_card_month and a cascade from a card. SECURITY DEFINER so a caller without the lines'' read permission cannot slip past their RLS. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_card_month_supplier_invoiced() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_card_months_supplier_invoice_guard
  BEFORE UPDATE OF month, equipment_card_id OR DELETE ON public.equipment_card_months
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_supplier_invoiced();

-- D2. The card keeps its unit, company and project.
CREATE FUNCTION public.guard_card_supplier_invoiced()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_numbers text;
BEGIN
  IF NEW.equipment_id IS NOT DISTINCT FROM OLD.equipment_id
     AND NEW.company_id IS NOT DISTINCT FROM OLD.company_id
     AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN
    RETURN NEW;
  END IF;

  SELECT string_agg(DISTINCT i.invoice_number, ', ' ORDER BY i.invoice_number)
  INTO v_numbers
  FROM public.supplier_invoice_lines l
  JOIN public.supplier_invoices i ON i.id = l.invoice_id
  WHERE l.equipment_card_id = OLD.id;
  IF v_numbers IS NOT NULL THEN
    RAISE EXCEPTION 'movement_invoiced'
      USING ERRCODE = '55000',
            DETAIL = v_numbers,
            HINT = 'A month of this card is on a supplier invoice; its unit, company and project cannot change.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_card_supplier_invoiced() IS
  '0239: BEFORE UPDATE OF equipment_id, company_id, project_id trigger function of equipment_cards: a card with a supplier invoice line keeps its unit, company and project (the line keeps them): movement_invoiced (55000, DETAIL = the supplier invoice numbers), the token the admin movement edit (0238) and its screens already use for an invoiced month. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_card_supplier_invoiced() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_cards_supplier_invoice_guard
  BEFORE UPDATE OF equipment_id, company_id, project_id ON public.equipment_cards
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_supplier_invoiced();

-- D3. «تعويض معدة اخرى» keeps both month records in place: a month that
-- received figures from other units is neither deleted nor moved, a month
-- that gave its deduction to another unit is not moved; deleting it takes
-- its figures row with it (ON DELETE CASCADE) and tells the other unit.
CREATE FUNCTION public.guard_card_month_supplier_transfer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_codes text;
  v_gave public.card_month_supplier_figures%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.month IS NOT DISTINCT FROM OLD.month
     AND NEW.equipment_card_id IS NOT DISTINCT FROM OLD.equipment_card_id THEN
    RETURN NEW;
  END IF;

  SELECT string_agg(x.code, ', ' ORDER BY x.code) INTO v_codes
  FROM (
    SELECT COALESCE(public.card_month_equipment_code(f.card_month_id), f.card_month_id::text) AS code
    FROM public.card_month_supplier_figures f
    WHERE f.target_card_month_id = OLD.id
  ) x;
  IF v_codes IS NOT NULL THEN
    RAISE EXCEPTION 'card_month_transfer_target'
      USING ERRCODE = '55000',
            DETAIL = v_codes,
            HINT = 'Other units gave their deducted supplier figures to this month: clear them there first.';
  END IF;

  SELECT * INTO v_gave
  FROM public.card_month_supplier_figures f
  WHERE f.card_month_id = OLD.id
    AND f.target_card_month_id IS NOT NULL;
  IF FOUND THEN
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION 'card_month_transfer_source'
        USING ERRCODE = '55000',
              DETAIL = COALESCE(public.card_month_equipment_code(v_gave.target_card_month_id), v_gave.target_card_month_id::text),
              HINT = 'This month gave its deducted supplier figures to another unit: clear them first.';
    END IF;
    PERFORM public.record_equipment_card_event(
      (SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = v_gave.target_card_month_id),
      'month_supplier_hours_withdrawn',
      jsonb_build_object(
        'month', OLD.month,
        'month_id', v_gave.target_card_month_id,
        'from_month_id', OLD.id,
        'from_equipment_code', public.card_month_equipment_code(OLD.id),
        'hours', v_gave.deducted_hours,
        'days', v_gave.deducted_days,
        'additional_hours', v_gave.deducted_additional_hours,
        'additional_days', v_gave.deducted_additional_days,
        'via', 'source_deleted'
      )
    );
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_card_month_supplier_transfer() IS
  '0239: BEFORE UPDATE OF month, equipment_card_id OR DELETE trigger function of equipment_card_months for «تعويض معدة اخرى»: a month record that RECEIVED supplier figures from other units cannot be deleted nor moved to another month or card — card_month_transfer_target (55000, DETAIL = the giving units'' codes); one that GAVE its deduction cannot be moved — card_month_transfer_source (55000, DETAIL = the receiving unit''s code) — and when deleted its figures row goes with it (ON DELETE CASCADE) and the receiving unit''s card gets month_supplier_hours_withdrawn {…, via: source_deleted}. Covers delete_equipment_card_month. SECURITY DEFINER so a caller without the figures'' read permission cannot slip past their RLS. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_card_month_supplier_transfer() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_card_months_supplier_transfer_guard
  BEFORE UPDATE OF month, equipment_card_id OR DELETE ON public.equipment_card_months
  FOR EACH ROW EXECUTE FUNCTION public.guard_card_month_supplier_transfer();

-- ===========================================================================
-- E. The hours views read «ساعات المورد»
-- ===========================================================================

-- E1. sales_card_months: 0235 verbatim but for the supplier side (the
-- figures sq, the supplier dues and «الاضافي ينتظر المبلغ» from them, the
-- line's frozen amounts once on a supplier invoice, what other units moved
-- to the month) and eighteen trailing columns.
CREATE OR REPLACE VIEW public.sales_card_months
WITH (security_invoker = true)
AS
SELECT
  -- The record.
  m.id,
  m.month,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  sc.supplier_price,
  sc.supplier_rate_unit,
  -- The amounts.
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END.
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(m.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, m.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (m.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((m.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (m.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = m.equipment_card_id
 AND h.month = m.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = m.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(m.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < m.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_months IS
  '0172/0185/0189/0225/0227/0235/0237/0239: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Since 0235 «ايجار الدوام الاضافي» follows the rental contract''s way: client_due_additional = the percentage of the effective price (mode pct, card_month_additional_due) or the contract''s fixed amount read in the unit''s price unit (mode amount, card_month_additional_amount_due), with the same unit, figures and standard hours; supplier_due_additional = the supplier line''s fixed amount only (since 0237 the line''s own, sales_equipment_cards.supplier_additional_shift_amount; 0235 read the PO''s), read in that line''s price unit (card_month_additional_amount_due; supplier_pos.additional_shift_pct is retired, so it reads NULL while that amount is not typed and there is an additional figure); additional_pct_missing is true when the contract''s figure of its way is missing; four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing (additional work recorded, a supplier line with no amount, not an owned unit). Since 0239 the SUPPLIER side reads «ساعات المورد»: supplier_due, supplier_due_basic, supplier_due_additional (and so margin and supplier_due_total) and supplier_additional_missing use the supplier figures — the month''s supplier invoice line''s once it is on one (and then its frozen amount_basic / amount_additional, supplier_additional_missing false), else purchasing''s card_month_supplier_figures or the client''s plus what other units moved to the month («تعويض معدة اخرى»: the deducted_ figures of the rows whose target_card_month_id is the month), column by column; the client columns are unchanged; eighteen trailing columns supplier_hours, supplier_days, supplier_additional_hours, supplier_additional_days (those figures), supplier_figures_set (purchasing typed its own), supplier_figures_differ (any of the four differs from the client''s), supplier_figures_note, supplier_figures_updated_by, supplier_figures_updated_at, supplier_invoiced (on a supplier invoice), supplier_figures_reason («سبب الخصم»: fine | other_unit), supplier_transfer_target_month_id and supplier_transfer_target_code (the unit the deduction went to), supplier_received_hours, supplier_received_days, supplier_received_additional_hours, supplier_received_additional_days (what other units moved to it, NULL when nothing) and supplier_received_from (their codes). Nothing is stored. security_invoker.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- E2. sales_card_month_slots: 0235 verbatim but for the same supplier side
-- and the same eighteen trailing columns.
CREATE OR REPLACE VIEW public.sales_card_month_slots
WITH (security_invoker = true)
AS
SELECT
  -- The slot (a stable id for a list row) and the record, when any.
  sc.card_id::text || ':' || to_char(g.month, 'YYYY-MM') AS slot_id,
  g.month,
  (m.id IS NOT NULL) AS recorded,
  m.id AS month_id,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  sc.supplier_price,
  sc.supplier_rate_unit,
  -- The amounts (NULL while not recorded).
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END (NULL figures while not
  -- recorded; display_status pending).
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    WHEN m.id IS NULL THEN 'pending'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(g.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code,
  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).
  pn.note AS pending_note,
  -- 0232: the entry movement of the card, for the link on the unit code.
  sc.entry_log_id,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  sc.supplier_additional_shift_amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from
FROM public.sales_equipment_cards sc
CROSS JOIN LATERAL (
  SELECT s::date AS month
  FROM generate_series(
    -- 0189: the months of the card's VISIT — from the Saudi month of its
    -- entry (the month the card was created when the entry is not visible)
    -- to the smaller of the month of its exit and the current month.
    date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, g.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (g.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((g.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (g.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = sc.card_id
 AND h.month = g.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
-- 0232: a month without a record may carry a note of its own.
LEFT JOIN public.equipment_card_month_notes pn
  ON pn.equipment_card_id = sc.card_id
 AND pn.month = g.month
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = g.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(g.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN m.id IS NULL THEN NULL
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < g.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_month_slots IS
  '0172/0185/0189/0225/0227/0232/0235/0237/0239: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id; since 0239 the supplier side reads «ساعات المورد» as in sales_card_months, with the same eighteen trailing columns supplier_hours … supplier_received_from after supplier_additional_missing (NULL figures and false marks while not recorded). Feeds the hours page''s project panel. security_invoker as sales_card_months.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- F. The readers
-- ===========================================================================

-- F1. The list.
CREATE VIEW public.supplier_invoice_list
WITH (security_invoker = true)
AS
SELECT
  i.id,
  i.lessor_id,
  i.owner_class,
  ls.name AS lessor_name,
  -- The lessor's name, else the owner class key (the screen names it).
  COALESCE(ls.name, i.owner_class) AS party_name,
  i.invoice_number,
  i.invoice_date,
  i.supplier_amount,
  i.vat_rate,
  i.subtotal,
  i.vat_amount,
  i.total,
  -- The supplier's amount minus the computed subtotal (both before VAT),
  -- NULL while the supplier's amount is not typed.
  CASE WHEN i.supplier_amount IS NULL THEN NULL ELSE i.supplier_amount - i.subtotal END AS amount_difference,
  (i.file_path IS NOT NULL) AS has_file,
  i.file_path,
  i.file_name,
  i.file_size,
  i.file_type,
  COALESCE(s.units, 0) AS units,
  COALESCE(s.projects, 0) AS projects,
  s.month_from,
  s.month_to,
  COALESCE(s.months, 0) AS months,
  -- For the list's project and month filters (contains).
  COALESCE(s.project_ids, '{}'::uuid[]) AS project_ids,
  COALESCE(s.month_list, '{}'::date[]) AS month_list,
  i.created_by,
  pn.full_name AS created_by_name,
  i.created_at,
  i.updated_at
FROM public.supplier_invoices i
LEFT JOIN public.lessors ls ON ls.id = i.lessor_id
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS units,
    count(DISTINCT l.project_id)::integer AS projects,
    min(l.month) AS month_from,
    max(l.month) AS month_to,
    count(DISTINCT l.month)::integer AS months,
    array_agg(DISTINCT l.project_id) AS project_ids,
    array_agg(DISTINCT l.month) AS month_list
  FROM public.supplier_invoice_lines l
  WHERE l.invoice_id = i.id
) s ON true
LEFT JOIN public.profile_names pn ON pn.id = i.created_by;

COMMENT ON VIEW public.supplier_invoice_list IS
  '0239: one row per supplier invoice for the list «فواتير الموردين»: the header, the party (lessor_id / owner_class, lessor_name, party_name = the lessor''s name else the owner class key), the supplier''s amount, the frozen totals, amount_difference (the supplier''s amount minus the subtotal, NULL while not typed), has_file and the file, the number of units, projects and months (first and last, month_list and project_ids for the filters), the creator''s name, created_at / updated_at. security_invoker: the tables'' RLS applies (purchasing.view).';

REVOKE ALL ON public.supplier_invoice_list FROM PUBLIC, anon;
GRANT SELECT ON public.supplier_invoice_list TO authenticated;

-- F2. Why an approved month cannot go on a supplier invoice yet (the rules
-- of supplier_invoice_attach_months, in the order the screen names them).
CREATE FUNCTION public.supplier_invoice_blocked_reason(
  p_status text,
  p_po_approval_status text,
  p_hold_reason_code text,
  p_due_basic numeric,
  p_due_additional numeric,
  p_additional_missing boolean
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_status IS NULL OR p_status NOT IN ('ready', 'invoiced') THEN 'not_approved'
    WHEN p_po_approval_status IS DISTINCT FROM 'approved' THEN 'po_not_approved'
    WHEN p_hold_reason_code = 'no_timesheet' THEN 'no_timesheet'
    WHEN p_due_basic IS NULL THEN 'no_supplier_price'
    WHEN p_additional_missing IS TRUE OR p_due_additional IS NULL THEN 'additional_missing'
  END
$$;

COMMENT ON FUNCTION public.supplier_invoice_blocked_reason(text, text, text, numeric, numeric, boolean) IS
  '0239: why a month record cannot go on a supplier invoice yet — not_approved (hours draft / under_review), po_not_approved (the supplier PO is a draft: «تنتظر الاعتماد», owner 2026-12-12), no_timesheet (held from client invoicing for «لا يوجد كرت تحضير»; the other hold reasons do not block), no_supplier_price (no computable supplier_due_basic: no price, or a unit with no rule), additional_missing (additional work without the supplier line''s amount) — or NULL when it can; the rules of supplier_invoice_attach_months, from the columns of sales_card_months and the PO''s approval_status.';

REVOKE ALL ON FUNCTION public.supplier_invoice_blocked_reason(text, text, text, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_blocked_reason(text, text, text, numeric, numeric, boolean) TO authenticated;

-- F3. «بانتظار الفوترة»: the flat list of the parties' unit-months of a work
-- month (owner 2026-12-12 «الثاني»: the equipment list filtered by supplier,
-- company and project; the supplier filter lists the lessors and the owner
-- classes), also the rows of one party's statement PDF and of the
-- new-invoice page (the party given).
CREATE FUNCTION public.supplier_invoice_waiting_units(
  p_month date,
  p_lessor_id uuid DEFAULT NULL,
  p_owner_class text DEFAULT NULL,
  p_company_id uuid DEFAULT NULL,
  p_project_id uuid DEFAULT NULL
)
RETURNS TABLE (
  card_month_id uuid,
  card_id uuid,
  month date,
  lessor_id uuid,
  owner_class text,
  party_name text,
  party_contact_person text,
  party_contact_number text,
  equipment_id uuid,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  equipment_chassis_number text,
  company_id uuid,
  company_name_ar text,
  company_name_en text,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  contractor_equipment_code text,
  supplier_po_id uuid,
  supplier_po_number text,
  supplier_po_approval_status text,
  supplier_line_id uuid,
  status text,
  display_status text,
  hold_reason_code text,
  hold_reason_name_ar text,
  hold_reason_name_en text,
  hold_note text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  supplier_hours numeric,
  supplier_days numeric,
  supplier_additional_hours numeric,
  supplier_additional_days numeric,
  supplier_figures_set boolean,
  supplier_figures_differ boolean,
  supplier_figures_note text,
  supplier_figures_updated_at timestamptz,
  supplier_figures_updated_by_name text,
  supplier_figures_reason text,
  supplier_transfer_target_month_id uuid,
  supplier_transfer_target_code text,
  supplier_received_hours numeric,
  supplier_received_days numeric,
  supplier_received_additional_hours numeric,
  supplier_received_additional_days numeric,
  supplier_received_from text,
  supplier_price numeric,
  supplier_rate_unit text,
  standard_hours integer,
  supplier_additional_amount numeric,
  supplier_due_basic numeric,
  supplier_due_additional numeric,
  supplier_due_total numeric,
  blocked_reason text,
  supplier_invoice_id uuid,
  supplier_invoice_number text,
  invoiced_amount numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    s.id,
    s.card_id,
    s.month,
    sp.lessor_id,
    sp.owner_class,
    -- The lessor's name, else the owner class key (the screen names it).
    COALESCE(ls.name, sp.owner_class),
    ls.contact_person,
    ls.contact_number,
    s.equipment_id,
    s.equipment_code,
    s.equipment_type,
    s.equipment_plate_number,
    s.equipment_chassis_number,
    s.company_id,
    s.company_name_ar,
    s.company_name_en,
    s.project_id,
    s.project_name_ar,
    s.project_name_en,
    s.contractor_equipment_code,
    s.supplier_po_id,
    s.supplier_po_number,
    sp.approval_status,
    s.supplier_line_id,
    s.status,
    s.display_status,
    s.hold_reason_code,
    s.hold_reason_name_ar,
    s.hold_reason_name_en,
    s.hold_note,
    -- The client's figures, then the supplier's («ساعات المورد», with what
    -- other units moved to it) and purchasing's note, for the mark on a unit
    -- whose figures differ.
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
    sfn.full_name,
    -- «سبب الخصم», the unit this month's deduction went to, and what it
    -- received from other units («تعويض معدة اخرى»), for the hover text.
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
    -- A month already on a supplier invoice is done: no reason.
    CASE
      WHEN sil.id IS NULL THEN public.supplier_invoice_blocked_reason(
        s.status, sp.approval_status, s.hold_reason_code,
        s.supplier_due_basic, s.supplier_due_additional, s.supplier_additional_missing
      )
    END,
    si.id,
    si.invoice_number,
    sil.amount
  FROM public.sales_card_months s
  JOIN public.supplier_pos sp ON sp.id = s.supplier_po_id
  LEFT JOIN public.lessors ls ON ls.id = sp.lessor_id
  LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = s.id
  LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
  LEFT JOIN public.profile_names sfn ON sfn.id = s.supplier_figures_updated_by
  WHERE s.month = date_trunc('month', p_month::timestamp)::date
    AND s.owned IS NOT TRUE
    AND s.supplier_line_id IS NOT NULL
    AND sp.owner_class IS DISTINCT FROM 'alazani'
    AND NOT sp.is_internal
    AND (p_lessor_id IS NULL OR sp.lessor_id = p_lessor_id)
    AND (p_owner_class IS NULL OR sp.owner_class = p_owner_class)
    AND (p_company_id IS NULL OR s.company_id = p_company_id)
    AND (p_project_id IS NULL OR s.project_id = p_project_id)
  ORDER BY s.equipment_code, s.id
$$;

COMMENT ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) IS
  '0239: «بانتظار الفوترة» of the supplier invoices as ONE FLAT LIST (owner 2026-12-12, the second model): the unit-months of the Saudi work month of p_month whose card''s supplier PO belongs to a party — a lessor or an owner class (takween, third_party_f, third_party_partnership_b: «معدات تكوين و F و B تدخل»); owned units and internal / alazani POs left out —, optionally of one party (p_lessor_id or p_owner_class — also the rows of that party''s statement PDF and of the new-invoice page), one company and one project (NULL = all; PostgREST filters, order and range apply on top, e.g. the search by code or plate): the month record id, the card, the party (lessor_id, owner_class, party_name = the lessor''s name else the owner class key, the lessor''s contact person and number), the unit (code, type, plate, chassis), company, project, «ترقيم الشركة», the supplier PO (id, number, approval_status, line), the status and display_status with the client hold''s reason (code, names) and note when held, the CLIENT''s figures (hours, days, additional_hours, additional_days) and the SUPPLIER''s («ساعات المورد»: supplier_hours … supplier_additional_days — the supplier invoice line''s once on one, else purchasing''s or the client''s plus what other units moved to it) with supplier_figures_set, supplier_figures_differ (the mark), purchasing''s note, when and by whom, «سبب الخصم» (supplier_figures_reason: fine | other_unit), the unit the deduction went to (supplier_transfer_target_month_id, supplier_transfer_target_code) and what the month received from other units (supplier_received_hours … supplier_received_additional_days, supplier_received_from: their codes), the supplier price and unit, the effective standard hours, the supplier line''s additional amount, the supplier due (basic, additional, total), blocked_reason (NULL, not_approved, po_not_approved, no_timesheet, no_supplier_price or additional_missing — supplier_invoice_blocked_reason; NULL once on a supplier invoice) and the supplier invoice it is on (id, number, the frozen amount). Ordered by unit code. SECURITY INVOKER: the caller''s RLS (purchasing.view).';

REVOKE ALL ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text, uuid, uuid) TO authenticated;

-- F4. «تعويض معدة اخرى»: the units the dialog offers for a month record —
-- every other unit of the same company and project in the same work month
-- (the slots of their cards' visits, recorded or not), whether each can
-- receive the deduction and why not.
CREATE FUNCTION public.supplier_transfer_candidates(p_month_id uuid)
RETURNS TABLE (
  card_month_id uuid,
  card_id uuid,
  month date,
  equipment_id uuid,
  equipment_code text,
  equipment_type text,
  equipment_plate_number text,
  contractor_equipment_code text,
  owned boolean,
  party_name text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  supplier_hours numeric,
  supplier_days numeric,
  supplier_additional_hours numeric,
  supplier_additional_days numeric,
  supplier_rate_unit text,
  is_current_target boolean,
  can_receive boolean,
  blocked_reason text,
  supplier_invoice_number text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH src AS (
    SELECT s.id, s.month, s.equipment_id, s.company_id, s.project_id, s.supplier_rate_unit,
           sf.target_card_month_id
    FROM public.sales_card_months s
    LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = s.id
    WHERE s.id = p_month_id
  )
  SELECT
    t.month_id,
    t.card_id,
    t.month,
    t.equipment_id,
    t.equipment_code,
    t.equipment_type,
    t.equipment_plate_number,
    t.contractor_equipment_code,
    t.owned,
    -- The supplier: the PO's lessor, else its owner class key, else the
    -- unit's lessor; none for an owned unit.
    CASE WHEN t.owned IS NOT TRUE THEN COALESCE(ls.name, sp.owner_class, t.equipment_lessor_name) END,
    t.hours,
    t.days,
    t.additional_hours,
    t.additional_days,
    t.supplier_hours,
    t.supplier_days,
    t.supplier_additional_hours,
    t.supplier_additional_days,
    t.supplier_rate_unit,
    (t.month_id IS NOT DISTINCT FROM src.target_card_month_id AND t.month_id IS NOT NULL),
    (x.reason IS NULL),
    x.reason,
    si.invoice_number
  FROM src
  JOIN public.sales_card_month_slots t
    ON t.company_id = src.company_id
   AND t.project_id = src.project_id
   AND t.month = src.month
   AND t.equipment_id <> src.equipment_id
  LEFT JOIN public.supplier_pos sp ON sp.id = t.supplier_po_id
  LEFT JOIN public.lessors ls ON ls.id = sp.lessor_id
  LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = t.month_id
  LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
  CROSS JOIN LATERAL (
    -- The writer's refusals, in its order: no hours record that month, on
    -- a supplier invoice, priced in the other kind of quantity.
    SELECT CASE
      WHEN t.month_id IS NULL THEN 'no_month_record'
      WHEN sil.id IS NOT NULL THEN 'supplier_invoiced'
      WHEN t.owned IS NOT TRUE
           AND src.supplier_rate_unit IS NOT NULL
           AND t.supplier_rate_unit IS NOT NULL
           AND (src.supplier_rate_unit IN ('day', 'week')) <> (t.supplier_rate_unit IN ('day', 'week'))
        THEN 'price_kind'
    END AS reason
  ) x
  ORDER BY (x.reason IS NULL) DESC, t.equipment_code, t.card_id
$$;

COMMENT ON FUNCTION public.supplier_transfer_candidates(uuid) IS
  '0239: «تعويض معدة اخرى» (owner 2026-12-13 «يختار من المعدات الي في نفس الشركة والمشروع»): for a month record, every OTHER unit (never the same unit) of the same company and project in the same work month — the slots of sales_card_month_slots, recorded or not —: the month record id (NULL when no hours are recorded), card, month, unit (code, type, plate, «ترقيم الشركة»), owned, the supplier''s name (the PO''s lessor, else its owner class key, else the unit''s lessor; NULL when owned), the client''s four figures and the supplier''s (sales_card_month_slots.supplier_*), the supplier price unit, is_current_target (the unit this month''s deduction goes to now), can_receive and blocked_reason (no_month_record, supplier_invoiced, price_kind — the refusals of set_card_month_supplier_figures: transfer_target_not_found, transfer_target_invoiced, transfer_target_price_kind) with the supplier invoice number. Ordered with the units that can receive first, then by code. SECURITY INVOKER: the caller''s RLS (sales.view or purchasing.view on the hours views); an unknown or hidden month gives no row.';

REVOKE ALL ON FUNCTION public.supplier_transfer_candidates(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_transfer_candidates(uuid) TO authenticated;

-- ===========================================================================
-- G. The files: the private bucket supplier-invoices
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'supplier-invoices',
  'supplier-invoices',
  false,
  -- No limit of its own (owner 2026-12-12, as 0241): the Storage ceiling.
  NULL,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE FUNCTION public.can_upload_supplier_invoice_object(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 2 OR v_parts[2] = '' THEN
    RETURN false;
  END IF;
  IF NOT public.has_permission('purchasing.manage') THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[1]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  RETURN EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.id = v_id);
END;
$$;

COMMENT ON FUNCTION public.can_upload_supplier_invoice_object(text) IS
  '0239: the storage INSERT rule of bucket supplier-invoices: <existing supplier invoice id>/<file> and the caller holds purchasing.manage.';

REVOKE ALL ON FUNCTION public.can_upload_supplier_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_supplier_invoice_object(text) TO authenticated;

CREATE FUNCTION public.can_read_supplier_invoice_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('purchasing.view')
      AND EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.file_path = p_name))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after a row stores the path.
    OR public.has_permission('purchasing.manage')
  );
$$;

COMMENT ON FUNCTION public.can_read_supplier_invoice_object(text) IS
  '0239: the storage SELECT rule of bucket supplier-invoices: a supplier invoice stores this path and the caller holds purchasing.view, or the caller holds purchasing.manage (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_supplier_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_supplier_invoice_object(text) TO authenticated;

CREATE FUNCTION public.can_delete_supplier_invoice_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.has_permission('purchasing.manage')
    AND NOT EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.file_path = p_name);
$$;

COMMENT ON FUNCTION public.can_delete_supplier_invoice_object(text) IS
  '0239: the storage DELETE rule of bucket supplier-invoices: the caller holds purchasing.manage and no supplier invoice stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_supplier_invoice_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_supplier_invoice_object(text) TO authenticated;

DROP POLICY IF EXISTS select_supplier_invoices_objects ON storage.objects;
CREATE POLICY select_supplier_invoices_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'supplier-invoices'
  AND public.can_read_supplier_invoice_object(name)
);

DROP POLICY IF EXISTS insert_supplier_invoices_objects ON storage.objects;
CREATE POLICY insert_supplier_invoices_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'supplier-invoices'
  AND public.can_upload_supplier_invoice_object(name)
);

DROP POLICY IF EXISTS delete_supplier_invoices_objects ON storage.objects;
CREATE POLICY delete_supplier_invoices_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'supplier-invoices'
  AND public.can_delete_supplier_invoice_object(name)
);

NOTIFY pgrst, 'reload schema';
