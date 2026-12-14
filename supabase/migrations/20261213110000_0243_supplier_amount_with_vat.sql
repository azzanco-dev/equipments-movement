-- ===========================================================================
-- 0243: «مبلغ الفاتورة الاجمالي» (0239's «مبلغ الفاتورة حسب المورد») is the
-- invoice TOTAL WITH VAT
-- ===========================================================================
-- Owner 2026-12-14: «واحد عالسريع / مبلغ الفاتورة حسب المورد خليه الاجمالي
-- مع الضريبة». The supplier's amount of a supplier invoice
-- (supplier_invoices.supplier_amount, 0239) is what the supplier's paper
-- shows as its total, VAT included, and the field is labelled «مبلغ الفاتورة
-- الاجمالي» with no hint under it («خلي الـ label مبلغ الفاتورة الاجمالي / وشيل
-- الوصف من تحت»); 0239 described it as the amount BEFORE
-- VAT and compared it with the subtotal.
--
-- No data is converted: the one supplier invoice stored when this was
-- written (000283, 2026-12-13) holds 11,499.84 against subtotal 10,000.00 /
-- VAT 1,500.00 / total 11,500.00 — he had already typed the total.
--
-- What changes:
--   - supplier_invoice_list.amount_difference = supplier_amount − total
--     (was − subtotal). The view is replaced in place: the same columns in
--     the same order and types, security_invoker kept; CREATE OR REPLACE
--     keeps its grants (REVOKE / GRANT repeated below as 0239 set them).
--     No view or function depends on it.
--   - The comments that said "before VAT" for this field: the column, the
--     table, the view, create_supplier_invoice, and the HINT of
--     supplier_invoice_clean_amount (its body is otherwise unchanged).
--
-- Nothing else: the writers store the amount as before (0 or more, two
-- decimals, NULL = not typed) and the check stays.
--
-- Rollout: either order. The screens compare on the client against the
-- invoice total and only select amount_difference without reading it, so
-- the UI works before and after this migration.
-- ===========================================================================

-- 1. The list: the difference is taken from the total with VAT.
CREATE OR REPLACE VIEW public.supplier_invoice_list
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
  -- The supplier's amount minus the computed total (both with VAT, 0243),
  -- NULL while the supplier's amount is not typed.
  CASE WHEN i.supplier_amount IS NULL THEN NULL ELSE i.supplier_amount - i.total END AS amount_difference,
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
  '0239, 0243: one row per supplier invoice for the list «فواتير الموردين»: the header, the party (lessor_id / owner_class, lessor_name, party_name = the lessor''s name else the owner class key), the supplier''s amount (the total with VAT, 0243), the frozen totals, amount_difference (the supplier''s amount minus total, NULL while not typed; minus subtotal before 0243), has_file and the file, the number of units, projects and months (first and last, month_list and project_ids for the filters), the creator''s name, created_at / updated_at. security_invoker: the tables'' RLS applies (purchasing.view).';

REVOKE ALL ON public.supplier_invoice_list FROM PUBLIC, anon;
GRANT SELECT ON public.supplier_invoice_list TO authenticated;

-- 2. The amount's helper: the same body, the hint says "with VAT".
CREATE OR REPLACE FUNCTION public.supplier_invoice_clean_amount(p_amount numeric)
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
            HINT = 'The supplier''s amount is 0 or more, the invoice total with VAT.';
  END IF;
  RETURN round(p_amount, 2);
END;
$$;

COMMENT ON FUNCTION public.supplier_invoice_clean_amount(numeric) IS
  '0239, 0243: internal — «مبلغ الفاتورة الاجمالي» (the invoice total with VAT) checked and rounded to 2 decimals (NULL stays NULL; NaN, below 0 or above 999999999999.99: invalid_supplier_amount). Not callable by clients.';

REVOKE ALL ON FUNCTION public.supplier_invoice_clean_amount(numeric) FROM PUBLIC, anon, authenticated;

-- 3. The comments that said "before VAT".
COMMENT ON COLUMN public.supplier_invoices.supplier_amount IS
  '0239, 0243: «مبلغ الفاتورة الاجمالي» (0239: «مبلغ الفاتورة حسب المورد») — the amount the supplier wrote, the invoice TOTAL WITH VAT (owner 2026-12-14; 0239 said before VAT), optional (NULL = not typed). Only compared with total (supplier_invoice_list.amount_difference); it never blocks a save.';

COMMENT ON TABLE public.supplier_invoices IS
  '0239, 0243: «فاتورة المورد» — an invoice issued by a supplier outside the program and recorded by purchasing: the party (a lessor or an owner class, exactly one; never the alazani class), the supplier''s own number (unique per party, case and spaces ignored), its date, the optional amount the supplier wrote as the invoice total with VAT (compared only, 0243), the frozen totals (subtotal = the sum of its lines, vat_amount = round(subtotal × vat_rate / 100, 2), total) and an optional file in the private bucket supplier-invoices. Read by purchasing.view; written only by the supplier invoice functions (purchasing.manage).';

COMMENT ON FUNCTION public.create_supplier_invoice(uuid, text, text, date, numeric, uuid[]) IS
  '0239, 0243: «فاتورة مورد جديدة» — records a supplier invoice issued outside the program: the party, a lessor OR an owner class (invalid_party; invalid_lessor; invalid_owner_class; the alazani class or an internal supplier: supplier_invoice_internal_party), the supplier''s number (trimmed, 1 to 50: invalid_invoice_number; unique per party whatever the case: supplier_invoice_number_taken 23505), the date (invalid_invoice_date), the optional amount the supplier wrote as the invoice total with VAT (invalid_supplier_amount) and the month records it covers (supplier_invoice_attach_months: approved hours, an approved PO of the party, no missing-timesheet hold, priced, not on another supplier invoice). One transaction: a refused month refuses the invoice. Needs purchasing.manage. Returns the invoice id.';

NOTIFY pgrst, 'reload schema';
