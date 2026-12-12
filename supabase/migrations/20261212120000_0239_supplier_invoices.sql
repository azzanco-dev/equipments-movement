-- ===========================================================================
-- 0239: «فواتير الموردين» — the supplier invoices of the rental cycle
-- ===========================================================================
-- Owner decisions (the purchasing side of the rental cycle, after 0236's
-- «فواتير المبيعات»):
--   - A supplier invoice is issued by the SUPPLIER outside the program;
--     purchasing RECORDS it: the supplier's own number (typed; unique per
--     party whatever the case and the spaces), its date, an optional
--     «مبلغ الفاتورة حسب المورد» (the amount the supplier wrote, BEFORE VAT;
--     only compared with ours, it never blocks), an optional file (PDF /
--     JPEG / PNG / WEBP up to 5 MB, private bucket supplier-invoices, path
--     <invoice id>/<file>) and the unit-months it covers.
--   - ONE party per invoice, the party of the supplier POs: a lessor row
--     (lessor_id) OR an owner class (owner_class: takween, third_party_f,
--     third_party_partnership_b) — exactly one. Owned «العزاني» units (the
--     alazani class, the internal POs) never enter a supplier invoice.
--   - A month record goes on a supplier invoice when its hours are APPROVED
--     (status ready, or invoiced — the CLIENT side's mark of 0236; the
--     supplier side is independent of it and never reads or changes that
--     status), its card's supplier line belongs to a PO of the invoice's
--     party, and its supplier due is computable (a supplier price, and the
--     line's additional amount when there is additional work). A month HELD
--     from client invoicing («موقوف عن الفوترة») still shows to purchasing
--     with its reason and may be put on a supplier invoice.
--   - The amount is COMPUTED, never typed: the line freezes the supplier
--     figures of sales_card_months at the moment the month is added
--     (supplier_due_basic / supplier_due_additional / their total, the
--     supplier price and unit, the month's standard hours, the additional
--     amount, the figures). The view's numbers are taken, not recomputed.
--   - VAT 15% on top; the frozen subtotal / vat_amount / total follow the
--     lines exactly like 0236 (halalas).
--   - One month record is on one supplier invoice at most. No hold reasons
--     on the supplier side: a month left out simply stays waiting. Deleting
--     an invoice or taking a month off it returns the month to waiting; an
--     invoice keeps at least one month (supplier_invoice_empty).
--   - A supplier-invoiced month cannot go back to hours editing (D below).
--   - Read: purchasing.view. Write: purchasing.manage. No new permission key.
--
-- A. Tables supplier_invoices (header, frozen totals, file) and
--    supplier_invoice_lines (one per month record, UNIQUE card_month_id; the
--    frozen snapshot). RLS: SELECT for purchasing.view; no client write.
--    Lines are never updated (added or removed only), so they keep
--    created_at; every writer recomputes the header totals, which moves the
--    header's updated_at.
-- B. The card events gain month_supplier_invoiced / month_supplier_uninvoiced.
-- C. The writers (purchasing.manage): create_supplier_invoice,
--    update_supplier_invoice, add_supplier_invoice_months,
--    remove_supplier_invoice_months, delete_supplier_invoice,
--    set_supplier_invoice_file; internal helpers
--    supplier_invoice_clean_amount, supplier_invoice_refresh_totals,
--    supplier_invoice_attach_months, supplier_invoice_detach_months; the
--    number reuses 0236's internal sales_invoice_clean_number.
-- D. «No going back»: two BEFORE triggers and one recreated function:
--    D1. equipment_card_months (BEFORE UPDATE OR DELETE): while a supplier
--        invoice line holds the record, refuse its deletion, a status
--        change to anything but ready / invoiced, and any change of its
--        figures (hours, days, additional hours / days, standard hours,
--        month, card) — card_month_supplier_invoiced (55000, DETAIL = the
--        supplier invoice number). The note and the client's ready ↔
--        invoiced moves stay free. This covers record_equipment_card_month
--        (0235) and so record_equipment_card_months, return_card_months,
--        submit_card_months, approve_card_months (0225; they cannot move a
--        ready month anyway but are covered), delete_equipment_card_month
--        and any cascade from a card deletion.
--    D2. equipment_cards (BEFORE UPDATE OF equipment_id, company_id,
--        project_id): a card with a supplier invoice line keeps its unit,
--        company and project — movement_invoiced (55000, DETAIL = the
--        supplier invoice numbers), the token 0238's admin_update_movement
--        and the movement screens already use for the sales side.
--    D3. set_project_month_standard_hours (0229) recreated verbatim but
--        for one NOT EXISTS: a supplier-invoiced record is SKIPPED like a
--        client-invoiced one (keeps its stamp, not counted), so D1 never
--        fires from it and the project-month's open records still move.
-- E. The readers: the list view supplier_invoice_list (security_invoker),
--    supplier_invoice_waiting(month) — one row per party — and
--    supplier_invoice_waiting_units(month, lessor, class) — the party's
--    unit-months (both SECURITY INVOKER: the caller's RLS, purchasing.view),
--    with the shared IMMUTABLE helper supplier_invoice_blocked_reason.
-- F. The private bucket supplier-invoices (5 MB, PDF / JPEG / PNG / WEBP),
--    path <invoice id>/<file>, and its storage policies.
--
-- Reads the columns of sales_card_months (0235 / 0237: supplier_due_basic,
-- supplier_due_additional, supplier_due_total, supplier_additional_missing,
-- supplier_additional_amount, supplier_price, supplier_rate_unit,
-- supplier_po_id, supplier_line_id, supplier_po_number, owned,
-- effective_standard_hours, display_status, the hold columns) inside
-- plpgsql and SQL bodies: apply after 0238. Recreates no view or function of
-- 0235 / 0236 / 0237 / 0238; recreates set_project_month_standard_hours of
-- 0229 (D3, same signature, grants restated).
--
-- Stable tokens: purchasing_manage_required (42501, assert_purchasing_manage);
-- invalid_party, invalid_lessor, invalid_owner_class, invalid_invoice_number,
-- invalid_invoice_date, invalid_supplier_amount, invalid_items, invalid_file
-- (22023); supplier_invoice_number_taken (23505); supplier_invoice_not_found,
-- card_month_not_found (P0002); supplier_invoice_internal_party,
-- card_month_already_supplier_invoiced, card_month_not_approved,
-- card_month_owned, card_month_no_supplier_po,
-- supplier_invoice_party_mismatch, card_month_supplier_unpriced,
-- supplier_additional_amount_missing, card_month_not_on_supplier_invoice,
-- supplier_invoice_empty, card_month_supplier_invoiced, movement_invoiced
-- (55000). The per-month refusals carry DETAIL = the month record id.
--
-- No data statement: no row of an existing table changes, no updated_at
-- moves (the only INSERT outside a function body is the bucket row).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT count(*) FROM public.supplier_invoices;            -- 0
--   SELECT id, public FROM storage.buckets WHERE id = 'supplier-invoices';
--   SELECT * FROM public.supplier_invoice_waiting(date '2026-11-01');
--   SELECT max(updated_at) FROM public.equipment_card_months;  -- unchanged
--   Rehearsal (inside BEGIN … ROLLBACK): a project-month with one record on
--   a supplier invoice and one open → set_project_month_standard_hours
--   returns 1, the open record carries the new stamp, the invoiced one
--   keeps its old stamp, no error.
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
    CONSTRAINT supplier_invoices_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 5242880),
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
  '0239: the file size in bytes (1 to 5 MB), set with file_path.';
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
  '0239: one unit-month of a «فاتورة المورد» (card_month_id unique: a month record is on one supplier invoice at most) with the FROZEN supplier snapshot of sales_card_months at the moment it was added: the figures (hours / days and the additional ones), the supplier price and its unit, the effective standard hours, the supplier line''s additional amount, amount_basic (supplier_due_basic), amount_additional (supplier_due_additional) and amount (supplier_due_total). Never updated: added and removed by the supplier invoice functions only. While a line exists the month record keeps its figures and its approval (trigger equipment_card_months_supplier_invoice_guard) and the card its unit, company and project (equipment_cards_supplier_invoice_guard). Read by purchasing.view.';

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
  '0239: the month record''s hours at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.days IS
  '0239: the month record''s days at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.additional_hours IS
  '0239: the month record''s additional hours at the moment the month was added.';
COMMENT ON COLUMN public.supplier_invoice_lines.additional_days IS
  '0239: the month record''s additional days at the moment the month was added.';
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

CREATE POLICY select_supplier_invoice_lines ON public.supplier_invoice_lines
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.supplier_invoices FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.supplier_invoice_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.supplier_invoices TO authenticated;
GRANT SELECT ON public.supplier_invoice_lines TO authenticated;

-- ===========================================================================
-- B. The card events gain the supplier invoice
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
      'month_supplier_invoiced', 'month_supplier_uninvoiced'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236 / 0239: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}), since 0236 the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) and, since 0239, the supplier invoice (month_supplier_invoiced {month, month_id, invoice_id, invoice_number, lessor_id, owner_class, amount}, month_supplier_uninvoiced {month, month_id, invoice_id, invoice_number, amount, via: removed | invoice_deleted}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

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

    SELECT sp.lessor_id, sp.owner_class, sp.is_internal INTO v_po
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
      v_month.hours, v_month.days, v_month.additional_hours, v_month.additional_days,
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
  '0239: internal — puts month records on a supplier invoice: a non-empty list of distinct ids (invalid_items), each existing (card_month_not_found), on no supplier invoice yet (card_month_already_supplier_invoiced), approved — ready, or invoiced to the client (card_month_not_approved) —, not an owned unit nor on an internal PO (card_month_owned), with a supplier line (card_month_no_supplier_po) of a PO of the invoice''s party (supplier_invoice_party_mismatch), a computable supplier due (card_month_supplier_unpriced) and its additional part covered (supplier_additional_amount_missing); every per-month refusal carries DETAIL = the record id. A client hold does not matter. Locks the cards then the months; writes the frozen line from sales_card_months (supplier_due_basic, supplier_due_additional, their total, the supplier price and unit, the effective standard hours, the additional amount, the figures) and records month_supplier_invoiced; the month''s status is not touched. Returns the count. Not callable by clients.';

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
  '0239: «فاتورة مورد جديدة» — records a supplier invoice issued outside the program: the party, a lessor OR an owner class (invalid_party; invalid_lessor; invalid_owner_class; the alazani class: supplier_invoice_internal_party), the supplier''s number (trimmed, 1 to 50: invalid_invoice_number; unique per party whatever the case: supplier_invoice_number_taken 23505), the date (invalid_invoice_date), the optional amount the supplier wrote before VAT (invalid_supplier_amount) and the month records it covers (supplier_invoice_attach_months: approved, of the party, priced, not on another supplier invoice). One transaction: a refused month refuses the invoice. Needs purchasing.manage. Returns the invoice id.';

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
     OR p_size IS NULL OR p_size < 1 OR p_size > 5242880
     OR p_type IS NULL OR p_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') THEN
    RAISE EXCEPTION 'invalid_file'
      USING ERRCODE = '22023',
            HINT = 'A file <invoice id>/<name>: PDF, JPEG, PNG or WEBP up to 5 MB.';
  END IF;

  UPDATE public.supplier_invoices
  SET file_path = p_path, file_name = v_name, file_size = p_size, file_type = p_type
  WHERE id = p_invoice_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) IS
  '0239: stores (or with p_path NULL clears) the file of a supplier invoice after its upload to the bucket supplier-invoices at <invoice id>/<file> (invalid_file: the path shape, a name of 1 to 200, 1 byte to 5 MB, PDF / JPEG / PNG / WEBP). supplier_invoice_not_found. Needs purchasing.manage. Returns the previous path when it changed (the screen removes that object), else NULL.';

REVOKE ALL ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_invoice_file(uuid, text, text, integer, text) TO authenticated;

-- ===========================================================================
-- D. No going back once a month is on a supplier invoice
-- ===========================================================================

-- D1. The month record keeps its figures and its approval.
CREATE FUNCTION public.guard_card_month_supplier_invoiced()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The note, the review stamp and the client's ready <-> invoiced moves
    -- stay free.
    IF NOT (
      (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('ready', 'invoiced'))
      OR NEW.hours IS DISTINCT FROM OLD.hours
      OR NEW.days IS DISTINCT FROM OLD.days
      OR NEW.additional_hours IS DISTINCT FROM OLD.additional_hours
      OR NEW.additional_days IS DISTINCT FROM OLD.additional_days
      OR NEW.standard_hours IS DISTINCT FROM OLD.standard_hours
      OR NEW.month IS DISTINCT FROM OLD.month
      OR NEW.equipment_card_id IS DISTINCT FROM OLD.equipment_card_id
    ) THEN
      RETURN NEW;
    END IF;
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
  '0239: BEFORE UPDATE OR DELETE trigger function of equipment_card_months. While a supplier invoice line holds the record it refuses the record''s deletion, a status change to anything but ready / invoiced (back to draft or under_review) and any change of its figures (hours, days, additional_hours, additional_days, standard_hours, month, card): card_month_supplier_invoiced (55000, DETAIL = the supplier invoice number). The note, the review stamp and the client''s ready <-> invoiced moves (0236) pass. Covers every writer without recreating it: record_equipment_card_month(s), return_card_months, submit_card_months, approve_card_months, delete_equipment_card_month; set_project_month_standard_hours skips such a record (D3) and a cascade from a card. SECURITY DEFINER so a caller without purchasing.view cannot slip past the lines'' RLS. Not callable by clients.';

REVOKE ALL ON FUNCTION public.guard_card_month_supplier_invoiced() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER equipment_card_months_supplier_invoice_guard
  BEFORE UPDATE OR DELETE ON public.equipment_card_months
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

-- D3. The month's standard hours of a project skip a supplier-invoiced
--     record, as they skip a client-invoiced one (0229). Recreated from
--     0229 verbatim but for the NOT EXISTS on supplier_invoice_lines: without
--     it, D1 would refuse the whole call for the records still open.
CREATE OR REPLACE FUNCTION public.set_project_month_standard_hours(
  p_company_id uuid,
  p_project_id uuid,
  p_month date,
  p_standard_hours integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month date;
  v_rec record;
  v_new_status text;
  v_count integer := 0;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'invalid_month' USING ERRCODE = '22023';
  END IF;
  v_month := date_trunc('month', p_month::timestamp)::date;
  IF v_month > date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'month_in_future'
      USING ERRCODE = '55000',
            HINT = 'Hours are recorded up to the current month only.';
  END IF;
  IF p_standard_hours IS NULL OR p_standard_hours < 1 OR p_standard_hours > 744 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;

  -- The project's cards first, in id order (the month writers' lock order).
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.company_id = p_company_id
    AND c.project_id = p_project_id
  ORDER BY c.id
  FOR UPDATE;

  INSERT INTO public.project_month_standard_hours AS t (company_id, project_id, month, standard_hours, created_by)
  VALUES (p_company_id, p_project_id, v_month, p_standard_hours, auth.uid())
  ON CONFLICT (company_id, project_id, month) DO UPDATE
    SET standard_hours = EXCLUDED.standard_hours
    WHERE t.standard_hours IS DISTINCT FROM EXCLUDED.standard_hours;

  -- Re-stamp the month's records of the project that are not invoiced
  -- (client side, 0236) and not on a supplier invoice (0239).
  -- 0229: every record keeps its status (0225 sent a ready record of a
  -- month-priced card back to review; the number is typed by sales, whose
  -- entry is ready for invoicing).
  FOR v_rec IN
    SELECT m.id, m.equipment_card_id, m.standard_hours, m.status, c.rate_unit
    FROM public.equipment_card_months m
    JOIN public.equipment_cards c ON c.id = m.equipment_card_id
    WHERE c.company_id = p_company_id
      AND c.project_id = p_project_id
      AND m.month = v_month
      AND m.status <> 'invoiced'
      -- 0239: a record on a supplier invoice keeps its stamp too (skipped,
      -- not refused: the other records of the project-month still move).
      AND NOT EXISTS (
        SELECT 1
        FROM public.supplier_invoice_lines sl
        WHERE sl.card_month_id = m.id
      )
      AND m.standard_hours IS DISTINCT FROM p_standard_hours
    ORDER BY m.id
    FOR UPDATE OF m
  LOOP
    v_new_status := v_rec.status;

    UPDATE public.equipment_card_months
    SET standard_hours = p_standard_hours,
        status = v_new_status,
        reviewed_at = CASE WHEN v_new_status IN ('ready', 'invoiced') THEN reviewed_at END,
        reviewed_by = CASE WHEN v_new_status IN ('ready', 'invoiced') THEN reviewed_by END
    WHERE id = v_rec.id;

    PERFORM public.record_equipment_card_event(
      v_rec.equipment_card_id,
      'standard_hours_changed',
      jsonb_build_object(
        'month', v_month,
        'month_id', v_rec.id,
        'old_standard_hours', v_rec.standard_hours,
        'new_standard_hours', p_standard_hours,
        'old_status', v_rec.status,
        'status', v_new_status
      )
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) IS
  '0225/0229/0239: stores «القياسية لشهر …» for one company + project + Saudi month (1 to 744: invalid_standard_hours; invalid_company, invalid_project, invalid_month, month_in_future) and re-stamps the standard_hours of that month''s records of the project''s cards that are not invoiced to the client (0236) and not on a supplier invoice (0239): those keep their stamp and are not counted (event standard_hours_changed for the others). Since 0229 every record keeps its status. Locks the project''s cards first. Returns the number of records re-stamped. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_project_month_standard_hours(uuid, uuid, date, integer) TO authenticated;

-- ===========================================================================
-- E. The readers
-- ===========================================================================

-- E1. The list.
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

-- E2. Why an approved month cannot go on a supplier invoice yet.
CREATE FUNCTION public.supplier_invoice_blocked_reason(
  p_status text,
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
    WHEN p_due_basic IS NULL THEN 'no_supplier_price'
    WHEN p_additional_missing IS TRUE OR p_due_additional IS NULL THEN 'additional_missing'
  END
$$;

COMMENT ON FUNCTION public.supplier_invoice_blocked_reason(text, numeric, numeric, boolean) IS
  '0239: why a month record cannot go on a supplier invoice yet — not_approved (status draft / under_review), no_supplier_price (no computable supplier_due_basic: no price, or a unit with no rule), additional_missing (additional work without the supplier line''s amount) — or NULL when it can; the rules of supplier_invoice_attach_months, from the columns of sales_card_months.';

REVOKE ALL ON FUNCTION public.supplier_invoice_blocked_reason(text, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_blocked_reason(text, numeric, numeric, boolean) TO authenticated;

-- E3. «بانتظار الفوترة»: one row per party for a work month.
CREATE FUNCTION public.supplier_invoice_waiting(p_month date)
RETURNS TABLE (
  lessor_id uuid,
  owner_class text,
  party_name text,
  contact_person text,
  contact_number text,
  recorded_units integer,
  waiting_units integer,
  ready_units integer,
  blocked_units integer,
  no_price_units integer,
  additional_missing_units integer,
  not_approved_units integer,
  held_units integer,
  invoiced_units integer,
  waiting_hours numeric,
  waiting_due numeric,
  last_invoice_id uuid,
  last_invoice_number text,
  last_invoice_date date
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH r AS (
    SELECT
      sp.lessor_id,
      sp.owner_class,
      s.id,
      s.status,
      s.hours,
      s.supplier_due_total,
      (s.hold_id IS NOT NULL AND s.status <> 'invoiced') AS held,
      (sil.id IS NOT NULL) AS on_invoice,
      public.supplier_invoice_blocked_reason(
        s.status, s.supplier_due_basic, s.supplier_due_additional, s.supplier_additional_missing
      ) AS blocked_reason
    FROM public.sales_card_months s
    JOIN public.supplier_pos sp ON sp.id = s.supplier_po_id
    LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = s.id
    WHERE s.month = date_trunc('month', p_month::timestamp)::date
      AND s.owned IS NOT TRUE
      AND s.supplier_line_id IS NOT NULL
      AND sp.owner_class IS DISTINCT FROM 'alazani'
      AND NOT sp.is_internal
  ),
  g AS (
    SELECT
      r.lessor_id,
      r.owner_class,
      count(*)::integer AS recorded_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.status IN ('ready', 'invoiced'))::integer AS waiting_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.blocked_reason IS NULL)::integer AS ready_units,
      count(*) FILTER (
        WHERE NOT r.on_invoice AND r.blocked_reason IN ('no_supplier_price', 'additional_missing')
      )::integer AS blocked_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.blocked_reason = 'no_supplier_price')::integer AS no_price_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.blocked_reason = 'additional_missing')::integer
        AS additional_missing_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.blocked_reason = 'not_approved')::integer AS not_approved_units,
      count(*) FILTER (WHERE NOT r.on_invoice AND r.held)::integer AS held_units,
      count(*) FILTER (WHERE r.on_invoice)::integer AS invoiced_units,
      COALESCE(sum(r.hours) FILTER (WHERE NOT r.on_invoice AND r.status IN ('ready', 'invoiced')), 0)
        AS waiting_hours,
      COALESCE(sum(r.supplier_due_total) FILTER (WHERE NOT r.on_invoice AND r.blocked_reason IS NULL), 0)
        AS waiting_due
    FROM r
    GROUP BY r.lessor_id, r.owner_class
  )
  SELECT
    g.lessor_id,
    g.owner_class,
    COALESCE(ls.name, g.owner_class) AS party_name,
    ls.contact_person,
    ls.contact_number,
    g.recorded_units,
    g.waiting_units,
    g.ready_units,
    g.blocked_units,
    g.no_price_units,
    g.additional_missing_units,
    g.not_approved_units,
    g.held_units,
    g.invoiced_units,
    g.waiting_hours,
    g.waiting_due,
    li.id,
    li.invoice_number,
    li.invoice_date
  FROM g
  LEFT JOIN public.lessors ls ON ls.id = g.lessor_id
  LEFT JOIN LATERAL (
    SELECT i.id, i.invoice_number, i.invoice_date
    FROM public.supplier_invoices i
    WHERE (g.lessor_id IS NOT NULL AND i.lessor_id = g.lessor_id)
       OR (g.owner_class IS NOT NULL AND i.owner_class = g.owner_class)
    ORDER BY i.invoice_date DESC, i.created_at DESC, i.id DESC
    LIMIT 1
  ) li ON true
  ORDER BY COALESCE(ls.name, g.owner_class), g.lessor_id, g.owner_class
$$;

COMMENT ON FUNCTION public.supplier_invoice_waiting(date) IS
  '0239: «بانتظار الفوترة» of the supplier invoices — ONE ROW PER PARTY (the party of the card''s supplier PO: lessor_id or owner_class; owned units and internal / alazani POs left out) for the Saudi work month of p_month (any day names it), over the RECORDED months of sales_card_months: party_name (the lessor''s name, else the owner class key), the lessor''s contact_person and contact_number, recorded_units, and among the months on no supplier invoice: waiting_units (approved: ready or invoiced to the client, blocked or not), ready_units (can go on an invoice now), blocked_units (no_price_units + additional_missing_units), not_approved_units (draft / under_review), held_units (held from client invoicing), then invoiced_units (on a supplier invoice), waiting_hours (the hours of the waiting units), waiting_due (the supplier due of the ready ones), and the party''s latest supplier invoice (id, number, date). SECURITY INVOKER: the caller''s RLS (purchasing.view for the POs and the invoices).';

REVOKE ALL ON FUNCTION public.supplier_invoice_waiting(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_waiting(date) TO authenticated;

-- E4. The party's unit-months for a work month (the new-invoice page and the
-- PDF statement).
CREATE FUNCTION public.supplier_invoice_waiting_units(
  p_month date,
  p_lessor_id uuid,
  p_owner_class text
)
RETURNS TABLE (
  card_month_id uuid,
  card_id uuid,
  month date,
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
        s.status, s.supplier_due_basic, s.supplier_due_additional, s.supplier_additional_missing
      )
    END,
    si.id,
    si.invoice_number,
    sil.amount
  FROM public.sales_card_months s
  JOIN public.supplier_pos sp ON sp.id = s.supplier_po_id
  LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = s.id
  LEFT JOIN public.supplier_invoices si ON si.id = sil.invoice_id
  WHERE s.month = date_trunc('month', p_month::timestamp)::date
    AND s.owned IS NOT TRUE
    AND s.supplier_line_id IS NOT NULL
    AND sp.owner_class IS DISTINCT FROM 'alazani'
    AND NOT sp.is_internal
    AND (
      (p_lessor_id IS NOT NULL AND p_owner_class IS NULL AND sp.lessor_id = p_lessor_id)
      OR (p_owner_class IS NOT NULL AND p_lessor_id IS NULL AND sp.owner_class = p_owner_class)
    )
  ORDER BY s.equipment_code, s.id
$$;

COMMENT ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text) IS
  '0239: the unit-months of ONE party (p_lessor_id OR p_owner_class, exactly one; else no row) for the Saudi work month of p_month, from the recorded months of sales_card_months whose card''s supplier PO belongs to that party (owned units and internal / alazani POs left out): the month record id, the card, the unit (code, type, plate, chassis), company, project, «ترقيم الشركة», the supplier PO (id, number, line), the status and display_status with the client hold''s reason (code, names) and note when held, the figures, the supplier price and unit, the effective standard hours, the supplier line''s additional amount, the supplier due (basic, additional, total), blocked_reason (NULL, not_approved, no_supplier_price or additional_missing — supplier_invoice_blocked_reason; NULL once on a supplier invoice) and the supplier invoice it is on (id, number, the frozen amount). Ordered by unit code. SECURITY INVOKER: the caller''s RLS (purchasing.view).';

REVOKE ALL ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_invoice_waiting_units(date, uuid, text) TO authenticated;

-- ===========================================================================
-- F. The files: the private bucket supplier-invoices
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'supplier-invoices',
  'supplier-invoices',
  false,
  5242880,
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
