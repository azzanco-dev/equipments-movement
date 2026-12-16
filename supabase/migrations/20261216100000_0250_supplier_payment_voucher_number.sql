-- ===========================================================================
-- 0250: «مستخلص السداد» — the voucher number of a paid supplier invoice
-- ===========================================================================
-- Written 2026-12-16, NOT applied (the owner applies it).
--
-- Owner 2026-12-16: «اعتمد النموذج الثاني» — the sheet «مستخلص السداد»
-- printed from a PAID supplier invoice (Figma `528:75470`, `529:76402`, the
-- button on the paid page `527:74805`), after «احتاج الصورة فقط بدون
-- التفاصيل حقها» and «بدون اعده وراجعه واعتمده». He approved it with the
-- number read as MS-2026-0001: «MS», the year, then a counter of that year.
--
-- A. supplier_invoices gains voucher_number (text, UNIQUE, NULL until the
--    invoice is first paid), shape MS-<year>-<4 digits or more>
--    (supplier_invoices_voucher_number_check). ADD COLUMN with no default:
--    no row is rewritten or updated, updated_at stays.
-- B. supplier_payment_voucher_counters: one row per year holding the last
--    number given (a pure counter table: created_at only, RLS on with no
--    policy, no grant). next_supplier_payment_voucher_number(year) takes the
--    next one through INSERT … ON CONFLICT DO UPDATE … RETURNING: the year's
--    row lock serialises two payments of the same year, and a number once
--    given is never given again (the counter only grows; undoing a payment
--    keeps the invoice's number and a paid invoice cannot be deleted, 0246).
--    SECURITY DEFINER with a fixed search_path, callable by no client.
-- C. set_supplier_invoice_paid is recreated from its 0246 body, changed only
--    to give the invoice its number when it has none: the year is the year
--    of p_paid_on (the payment date typed, a Saudi date). Undoing the
--    payment keeps the number; paying again keeps it (even in another year).
--    Same signature, owner, privileges, fixed search_path, tokens and events.
-- D. supplier_invoice_list (CREATE OR REPLACE VIEW): the 0246 columns
--    unchanged and in order, then voucher_number as the LAST column.
-- E. The backfill: every paid invoice without a number gets one, in the
--    order of paid_at then id, with updated_at kept (the updated_at trigger
--    is off for that one statement). Production has 2 supplier invoices and
--    none is paid (read 2026-12-16), so it is expected to change no row.
--
-- Unchanged: undo_supplier_invoice_paid, the hold writers, the guards, every
-- other column and grant the live site reads.
--
-- Rollout: the invoice page does not read the number with the invoice; the
-- button «طباعة مستخلص السداد» reads it on its own when pressed, so the live
-- page keeps working before this migration and the press says the number is
-- missing. Apply, then deploy the page with the button.
-- ===========================================================================

-- ===========================================================================
-- A. The number on the invoice
-- ===========================================================================
ALTER TABLE public.supplier_invoices
  ADD COLUMN voucher_number text
    CONSTRAINT supplier_invoices_voucher_number_key UNIQUE
    CONSTRAINT supplier_invoices_voucher_number_check
      CHECK (voucher_number IS NULL OR voucher_number ~ '^MS-[0-9]{4}-[0-9]{4,}$');

COMMENT ON COLUMN public.supplier_invoices.voucher_number IS
  '0250: the number of «مستخلص السداد», MS-<year>-<counter of the year, 4 digits or more>, given by set_supplier_invoice_paid the first time the invoice is paid (the year of paid_on) and kept for ever: undoing the payment keeps it, paying again keeps it. NULL while the invoice was never paid. Unique; never reused (supplier_payment_voucher_counters).';

-- ===========================================================================
-- B. The counter of each year
-- ===========================================================================
CREATE TABLE public.supplier_payment_voucher_counters (
  year integer PRIMARY KEY
    CONSTRAINT supplier_payment_voucher_counters_year_check CHECK (year BETWEEN 2000 AND 9999),
  last_number integer NOT NULL
    CONSTRAINT supplier_payment_voucher_counters_last_number_check CHECK (last_number >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.supplier_payment_voucher_counters IS
  '0250: the last number of «مستخلص السداد» given in each year (a counter table: created_at only). Written only by next_supplier_payment_voucher_number; read by no client.';

ALTER TABLE public.supplier_payment_voucher_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.supplier_payment_voucher_counters FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.next_supplier_payment_voucher_number(p_year integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_number integer;
BEGIN
  -- The year's row lock serialises two payments of the same year.
  INSERT INTO public.supplier_payment_voucher_counters AS c (year, last_number)
  VALUES (p_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number INTO v_number;

  -- Four digits at the least; a larger counter keeps all its digits.
  RETURN 'MS-' || p_year::text || '-'
    || CASE WHEN v_number < 10000 THEN lpad(v_number::text, 4, '0') ELSE v_number::text END;
END;
$$;

COMMENT ON FUNCTION public.next_supplier_payment_voucher_number(integer) IS
  '0250: the next number of «مستخلص السداد» for the year p_year, MS-<year>-0001 onwards (four digits at the least). Takes the year''s counter row (INSERT … ON CONFLICT DO UPDATE), so two payments of one year wait for each other and a number is never given twice. Called by set_supplier_invoice_paid and the 0250 backfill only; not callable by clients.';

REVOKE ALL ON FUNCTION public.next_supplier_payment_voucher_number(integer) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- C. «تسجيل السداد» gives the number
-- ===========================================================================
-- C1. «تسجيل السداد»: a waiting invoice becomes paid on a date.
CREATE OR REPLACE FUNCTION public.set_supplier_invoice_paid(
  p_invoice_id uuid,
  p_paid_on date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.supplier_invoices%ROWTYPE;
BEGIN
  PERFORM public.assert_purchasing_manage();

  SELECT * INTO v_old FROM public.supplier_invoices i WHERE i.id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'supplier_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_old.payment_status = 'paid' THEN
    RAISE EXCEPTION 'supplier_invoice_already_paid'
      USING ERRCODE = '55000',
            HINT = 'The invoice is paid: undo the payment first.';
  END IF;
  IF v_old.payment_status = 'held' THEN
    RAISE EXCEPTION 'supplier_invoice_on_hold'
      USING ERRCODE = '55000',
            HINT = 'The invoice is on hold: release it before recording the payment.';
  END IF;

  IF p_paid_on IS NULL OR p_paid_on > (now() AT TIME ZONE 'Asia/Riyadh')::date THEN
    RAISE EXCEPTION 'invalid_payment_date'
      USING ERRCODE = '22023',
            HINT = 'The payment date is required and cannot be after today.';
  END IF;

  UPDATE public.supplier_invoices
  SET payment_status = 'paid', paid_on = p_paid_on, paid_at = now(), paid_by = auth.uid(),
      -- 0250: the first payment gives «مستخلص السداد» its number; a later
      -- one keeps it.
      voucher_number = COALESCE(
        v_old.voucher_number,
        public.next_supplier_payment_voucher_number(extract(year FROM p_paid_on)::integer)
      )
  WHERE id = p_invoice_id;

  PERFORM public.record_supplier_invoice_event(
    p_invoice_id,
    'payment_paid',
    jsonb_build_object('paid_on', p_paid_on, 'total', v_old.total)
  );
END;
$$;

COMMENT ON FUNCTION public.set_supplier_invoice_paid(uuid, date) IS
  '0246, 0250: «تسجيل السداد» — the whole invoice is paid on p_paid_on (no part payment; the amount is the total with VAT). purchasing.manage (purchasing_manage_required); locks the invoice row first; supplier_invoice_not_found; supplier_invoice_already_paid; supplier_invoice_on_hold (release it first); invalid_payment_date (NULL or after the Saudi today). Sets paid_on, paid_at, paid_by and records payment_paid {paid_on, total}. Since 0250 the first payment also gives voucher_number (MS-<year of p_paid_on>-<counter>); a later payment keeps it. Once paid the months cannot be added or removed and the invoice cannot be deleted (supplier_invoice_paid).';

REVOKE ALL ON FUNCTION public.set_supplier_invoice_paid(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_supplier_invoice_paid(uuid, date) TO authenticated;

-- ===========================================================================
-- D. The invoice list and page: 0246's columns, then the number
-- ===========================================================================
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
  i.updated_at,
  -- 0246: the payment.
  i.payment_status,
  i.paid_on,
  i.paid_at,
  i.paid_by,
  ppn.full_name AS paid_by_name,
  i.hold_note,
  i.held_at,
  i.held_by,
  hpn.full_name AS held_by_name,
  -- 0250: the number of «مستخلص السداد».
  i.voucher_number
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
LEFT JOIN public.profile_names pn ON pn.id = i.created_by
LEFT JOIN public.profile_names ppn ON ppn.id = i.paid_by
LEFT JOIN public.profile_names hpn ON hpn.id = i.held_by;

COMMENT ON VIEW public.supplier_invoice_list IS
  '0239, 0243, 0246, 0250: one row per supplier invoice for the list «فواتير الموردين» and the invoice page: the header, the party (lessor_id / owner_class, lessor_name, party_name = the lessor''s name else the owner class key), the supplier''s amount (the total with VAT, 0243), the frozen totals, amount_difference (the supplier''s amount minus total, NULL while not typed; minus subtotal before 0243), has_file and the file, the number of units, projects and months (first and last, month_list and project_ids for the filters), the creator''s name, created_at / updated_at, since 0246 the payment (payment_status unpaid | paid | held, paid_on, paid_at, paid_by and paid_by_name, hold_note, held_at, held_by and held_by_name) and, since 0250, voucher_number (the number of «مستخلص السداد», last). security_invoker: the tables'' RLS applies (purchasing.view).';

-- ===========================================================================
-- E. The backfill: a paid invoice without a number gets one
-- ===========================================================================
-- In the order of paid_at then id; updated_at kept (the updated_at trigger
-- is off for this block only). Expected to change no row (none is paid).
ALTER TABLE public.supplier_invoices DISABLE TRIGGER supplier_invoices_updated_at;

DO $$
DECLARE
  v_invoice record;
BEGIN
  FOR v_invoice IN
    SELECT i.id, i.paid_on
    FROM public.supplier_invoices i
    WHERE i.payment_status = 'paid' AND i.voucher_number IS NULL
    ORDER BY i.paid_at, i.id
    FOR UPDATE
  LOOP
    UPDATE public.supplier_invoices
    SET voucher_number = public.next_supplier_payment_voucher_number(
      extract(year FROM v_invoice.paid_on)::integer
    )
    WHERE id = v_invoice.id;
  END LOOP;
END;
$$;

ALTER TABLE public.supplier_invoices ENABLE TRIGGER supplier_invoices_updated_at;

NOTIFY pgrst, 'reload schema';
