-- ===========================================================================
-- 0276: «مديونيات العملاء» — customer receivables (tables, rules, writers)
-- ===========================================================================
-- Owner decisions (the Figma page «مديونيات العملاء» `569:20328`, drawn
-- 2026-12-20 .. 22; the go to build, 2026-12-22, «طيب خلي جلسة المديونيات
-- ترفع شغل المديونيات على اللوكل»):
--   - Customer receivables only. Two sources: the program's own «فواتير
--     المبيعات» enter by themselves with their total, and invoices of the
--     accounting program are typed by hand («اضافة فاتورة سابقة»: client,
--     project, number, issue date, amount, optional «شهر الاعمال»).
--   - Shown per client, then his projects. A sales invoice over several
--     projects is split by its lines: one receivable item per project.
--   - No due-date field: the age counts from the issue date; past 30 days
--     with a remaining amount = «متاخرة».
--   - Opening balance («نبغى امكانية اضافته كرصيد افتتاحي»): ONE per client +
--     project and ONE «بدون مشروع» per client («الخيار الثاني»: the project
--     is optional); invoices may be listed under it; the part with no invoice
--     is its own item, paid through «من الرصيد» («لما يرفع سداد يكون من ضمن
--     الخيارات (من الرصيد)»), and the existing balance is edited, never a
--     second one added («واحد»).
--   - A payment: one received amount over SEVERAL invoices («والسداد خليه
--     اختيار من متعدد للفواتير»), distributed in full («يتوزع»): the shares
--     equal the received amount, no share above an item's remaining, no
--     surplus kept as a credit.
--   - «مسؤول التحصيل» sees every client and records payments only («يسجل
--     السداد»); old invoices and opening balances: the admin and sales.
--   - The credit note is deferred («الغ اشعار دائن مبدئيا»): nothing of it.
--
-- Agent / lead proposals built as drawn (listed to the owner): 30 days as
-- one setting for all (receivable_late_days, 0277); methods transfer /
-- cheque / cash; a payment voided with a reason, never deleted; the invoice
-- number unique per client; the three keys below.
--
-- A. Permission keys (group receivables): receivables.view,
--    receivables.payments (requires view), receivables.manage (requires
--    view). Granted to admin (all three, owner rule 2026-12-21: its roles
--    page is read-only) and to «المبيعات» (all three); the new role
--    «مسؤول التحصيل» (key collector) gets view + payments.
-- B. Tables, read by receivables.view, written only by the functions below:
--    receivable_opening_balances, receivable_items (kinds sales / old /
--    balance), receivable_payments, receivable_payment_allocations,
--    receivable_events (append-only).
-- C. Guards: an item's total never below what posted payments cover; an
--    item with a posted payment is never deleted nor moved to another
--    client / project (receivable_item_has_payments, receivable_below_paid).
--    The sales items follow their invoice through a trigger on
--    sales_invoices, so a sales invoice (or a month of it) carrying a
--    posted payment can no longer be deleted or taken off.
-- D. Backfill: one sales item per existing sales invoice and project (a new
--    table only; no existing row changes, no updated_at moves).
-- E. Writers (SECURITY DEFINER, fixed search_path, authenticated only).
-- F. The private bucket receivables (20 MB, PDF / JPEG / PNG / WEBP), paths
--    invoice/<item>/<file>, balance/<balance>/<file>, payment/<payment>/<file>.
--
-- Stable tokens: receivables_payments_required, receivables_manage_required
-- (42501); invalid_company, invalid_project, invalid_invoice_number,
-- invalid_issue_date, invalid_work_month, invalid_amount, invalid_vat,
-- invalid_note, invalid_balance_date, invalid_items, invalid_payment_date,
-- invalid_method, invalid_reference, invalid_allocations, invalid_file,
-- reason_required, duplicate_invoice_number, breakdown_exceeds_balance,
-- allocation_exceeds_remaining, allocations_not_equal (22023);
-- receivable_invoice_number_taken, receivable_balance_exists (23505);
-- receivable_invoice_not_found, receivable_balance_not_found,
-- receivable_payment_not_found (P0002); receivable_item_has_payments,
-- receivable_below_paid, payment_already_voided, allocation_item_mismatch
-- (55000).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal (run before and after, then roll back)
-- ===========================================================================
--   SELECT count(*) FROM public.sales_invoices;
--   SELECT count(*) FROM (SELECT DISTINCT invoice_id, project_id
--     FROM public.sales_invoice_lines) s;              -- = sales items after
--   SELECT sum(total) FROM public.sales_invoices;      -- = sum of sales items
--   SELECT key FROM public.roles
--     WHERE key = 'collector' OR name_ar = 'مسؤول التحصيل'
--        OR name_en = 'Collection officer';                       -- none
--   SELECT id FROM storage.buckets WHERE id = 'receivables';       -- none
--   -- after: SELECT kind, count(*), sum(total) FROM public.receivable_items
--   --   GROUP BY 1;  and every sales invoice's items add up to its total:
--   --   SELECT i.id FROM public.sales_invoices i
--   --   LEFT JOIN public.receivable_items r ON r.sales_invoice_id = i.id
--   --   GROUP BY i.id, i.total HAVING COALESCE(sum(r.total), 0) <> i.total;
--   --   -- none (an invoice without lines has total 0 and no item)
-- ===========================================================================

-- ===========================================================================
-- A. Permission keys, the role and the assertions
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES
  ('receivables.view', 'receivables',
   'مديونيات العملاء: عرض', 'Receivables: view',
   'عرض مديونيات العملاء: الفواتير والارصدة الافتتاحية والسدادات وكشوف الحساب لكل عميل ومشروع.',
   'View customer receivables: invoices, opening balances, payments and the statements of every client and project.',
   false, NULL, '{}', false, 'database', 1300),
  ('receivables.payments', 'receivables',
   'مديونيات العملاء: تسجيل السداد', 'Receivables: record payments',
   'تسجيل سداد العميل على فاتورة او اكثر والغاؤه بسبب، وارفاق ملف الحوالة.',
   'Record a client payment over one or more invoices, void it with a reason, and attach the transfer file.',
   false, NULL, ARRAY['receivables.view'], false, 'database', 1310),
  ('receivables.manage', 'receivables',
   'مديونيات العملاء: الفواتير السابقة والرصيد الافتتاحي', 'Receivables: old invoices and opening balances',
   'اضافة الفواتير السابقة من البرنامج المحاسبي وتعديلها وحذفها، وتسجيل الرصيد الافتتاحي وتفصيله.',
   'Add, edit or delete old invoices from the accounting program, and record an opening balance with its breakdown.',
   false, NULL, ARRAY['receivables.view'], false, 'database', 1320)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.roles (key, name_ar, name_en, description_ar, description_en, is_system, is_active)
VALUES (
  'collector', 'مسؤول التحصيل', 'Collection officer',
  'مسؤول التحصيل: يشوف مديونيات كل العملاء ويسجل السداد.',
  'Collection officer: sees every client''s receivables and records payments.',
  false, true
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES
  ('admin', 'receivables.view', NULL),
  ('admin', 'receivables.payments', NULL),
  ('admin', 'receivables.manage', NULL),
  ('collector', 'receivables.view', NULL),
  ('collector', 'receivables.payments', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- «المبيعات» (0169) when it exists.
INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT r.key, k.key, NULL
FROM public.roles r
CROSS JOIN (VALUES ('receivables.view'), ('receivables.payments'), ('receivables.manage')) AS k(key)
WHERE r.key = 'sales'
ON CONFLICT (role_key, permission_key) DO NOTHING;

CREATE FUNCTION public.assert_receivables_payments()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('receivables.payments') THEN
    RAISE EXCEPTION 'receivables_payments_required'
      USING ERRCODE = '42501',
            HINT = 'Recording or voiding a client payment needs the receivables.payments permission.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_receivables_payments() IS
  '0276: raises receivables_payments_required (42501) unless the caller is signed in and holds receivables.payments. Internal.';

REVOKE ALL ON FUNCTION public.assert_receivables_payments() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.assert_receivables_manage()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('receivables.manage') THEN
    RAISE EXCEPTION 'receivables_manage_required'
      USING ERRCODE = '42501',
            HINT = 'Old invoices and opening balances need the receivables.manage permission.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.assert_receivables_manage() IS
  '0276: raises receivables_manage_required (42501) unless the caller is signed in and holds receivables.manage. Internal.';

REVOKE ALL ON FUNCTION public.assert_receivables_manage() FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. Tables
-- ===========================================================================

-- B1. The opening balance: one per client + project, one without a project.
CREATE TABLE public.receivable_opening_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  -- NULL = «بدون مشروع» (the project of the old debt is not known).
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  balance_date date NOT NULL,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT receivable_opening_balances_amount_check CHECK (amount > 0),
  note text
    CONSTRAINT receivable_opening_balances_note_check CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  file_path text
    CONSTRAINT receivable_opening_balances_file_path_key UNIQUE,
  file_name text
    CONSTRAINT receivable_opening_balances_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT receivable_opening_balances_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 20971520),
  file_type text
    CONSTRAINT receivable_opening_balances_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT receivable_opening_balances_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX receivable_opening_balances_project_unique
  ON public.receivable_opening_balances (company_id, project_id)
  WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX receivable_opening_balances_no_project_unique
  ON public.receivable_opening_balances (company_id)
  WHERE project_id IS NULL;

CREATE TRIGGER receivable_opening_balances_updated_at
  BEFORE UPDATE ON public.receivable_opening_balances
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.receivable_opening_balances IS
  '0276: «رصيد افتتاحي» — the old debt of a client from the accounting program, as one amount on a date: one per client + project and one without a project («بدون مشروع») per client. Its breakdown invoices are receivable_items of kind old with opening_balance_id; the rest is its item of kind balance («من الرصيد»). Read by receivables.view; written only by save_receivable_opening_balance / delete_receivable_opening_balance / set_receivable_balance_file (receivables.manage).';

-- B2. The receivable items: what a client owes, one row per invoice and
-- project, or the unbroken part of an opening balance.
CREATE TABLE public.receivable_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL
    CONSTRAINT receivable_items_kind_check CHECK (kind IN ('sales', 'old', 'balance')),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  -- kind sales: the «فاتورة المبيعات» this item is the project share of.
  sales_invoice_id uuid REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
  -- kind balance, or kind old listed under an opening balance.
  opening_balance_id uuid REFERENCES public.receivable_opening_balances(id) ON DELETE CASCADE,
  invoice_number text
    CONSTRAINT receivable_items_number_check
      CHECK (invoice_number IS NULL OR (invoice_number = btrim(invoice_number) AND char_length(invoice_number) BETWEEN 1 AND 50)),
  -- The day the age counts from: the invoice's issue date, the balance date.
  issue_date date NOT NULL,
  -- «شهر الاعمال»: first days of months; a sales item spans its lines.
  work_month_from date
    CONSTRAINT receivable_items_work_month_from_check
      CHECK (work_month_from IS NULL OR work_month_from = date_trunc('month', work_month_from::timestamp)::date),
  work_month_to date
    CONSTRAINT receivable_items_work_month_to_check
      CHECK (work_month_to IS NULL OR work_month_to = date_trunc('month', work_month_to::timestamp)::date),
  amount_before_vat numeric(14, 2),
  vat_amount numeric(14, 2),
  total numeric(14, 2) NOT NULL
    CONSTRAINT receivable_items_total_check CHECK (total >= 0),
  note text
    CONSTRAINT receivable_items_note_check CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  file_path text
    CONSTRAINT receivable_items_file_path_key UNIQUE,
  file_name text
    CONSTRAINT receivable_items_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT receivable_items_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 20971520),
  file_type text
    CONSTRAINT receivable_items_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receivable_items_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  CONSTRAINT receivable_items_work_months_check
    CHECK ((work_month_from IS NULL) = (work_month_to IS NULL) AND (work_month_to IS NULL OR work_month_to >= work_month_from)),
  CONSTRAINT receivable_items_vat_check
    CHECK ((amount_before_vat IS NULL) = (vat_amount IS NULL)
           AND (amount_before_vat IS NULL
                OR (amount_before_vat >= 0 AND vat_amount >= 0 AND total = amount_before_vat + vat_amount))),
  CONSTRAINT receivable_items_shape_check CHECK (
    (kind = 'sales' AND sales_invoice_id IS NOT NULL AND project_id IS NOT NULL
      AND opening_balance_id IS NULL AND invoice_number IS NOT NULL AND total > 0)
    OR (kind = 'old' AND sales_invoice_id IS NULL AND invoice_number IS NOT NULL AND total > 0
      AND (opening_balance_id IS NOT NULL OR project_id IS NOT NULL))
    OR (kind = 'balance' AND sales_invoice_id IS NULL AND opening_balance_id IS NOT NULL
      AND invoice_number IS NULL AND amount_before_vat IS NULL AND file_path IS NULL)
  )
);

CREATE UNIQUE INDEX receivable_items_sales_project_unique
  ON public.receivable_items (sales_invoice_id, project_id)
  WHERE kind = 'sales';
CREATE UNIQUE INDEX receivable_items_balance_unique
  ON public.receivable_items (opening_balance_id)
  WHERE kind = 'balance';
-- The number of a typed invoice once per client, case and spaces ignored.
CREATE UNIQUE INDEX receivable_items_old_number_unique
  ON public.receivable_items (company_id, upper(btrim(invoice_number)))
  WHERE kind = 'old';
CREATE INDEX receivable_items_company_project_idx
  ON public.receivable_items (company_id, project_id, issue_date);
CREATE INDEX receivable_items_issue_date_idx
  ON public.receivable_items (issue_date DESC, created_at DESC);
CREATE INDEX receivable_items_opening_balance_idx
  ON public.receivable_items (opening_balance_id)
  WHERE opening_balance_id IS NOT NULL;

CREATE TRIGGER receivable_items_updated_at
  BEFORE UPDATE ON public.receivable_items
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.receivable_items IS
  '0276: what a client owes, the rows of «مديونيات العملاء»: kind sales = the share of one project of a «فاتورة المبيعات» (its lines of that project with their VAT; kept by the trigger on sales_invoices), kind old = an invoice of the accounting program typed by hand (standalone with a project, or listed under an opening balance), kind balance = the part of an opening balance with no invoice («من الرصيد», total = the balance amount minus its listed invoices). issue_date is the day the age counts from. The paid and remaining amounts are derived from the posted allocations; a total never goes below them (receivable_items_guard). Read by receivables.view; written only by the receivables functions.';

-- B3. The payments: one received amount over several items.
CREATE TABLE public.receivable_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  -- NULL = the client's «بدون مشروع» line.
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT receivable_payments_amount_check CHECK (amount > 0),
  paid_on date NOT NULL,
  method text NOT NULL
    CONSTRAINT receivable_payments_method_check CHECK (method IN ('transfer', 'cheque', 'cash')),
  reference text
    CONSTRAINT receivable_payments_reference_check CHECK (reference IS NULL OR char_length(reference) BETWEEN 1 AND 100),
  note text
    CONSTRAINT receivable_payments_note_check CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'posted'
    CONSTRAINT receivable_payments_status_check CHECK (status IN ('posted', 'voided')),
  void_reason text
    CONSTRAINT receivable_payments_void_reason_check CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 1 AND 500),
  voided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  voided_at timestamptz,
  file_path text
    CONSTRAINT receivable_payments_file_path_key UNIQUE,
  file_name text
    CONSTRAINT receivable_payments_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  file_size integer
    CONSTRAINT receivable_payments_file_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 20971520),
  file_type text
    CONSTRAINT receivable_payments_file_type_check
      CHECK (file_type IS NULL OR file_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT receivable_payments_file_check
    CHECK ((file_path IS NULL) = (file_name IS NULL) AND (file_path IS NULL) = (file_size IS NULL)
           AND (file_path IS NULL) = (file_type IS NULL)),
  CONSTRAINT receivable_payments_void_check
    CHECK ((status = 'voided') = (void_reason IS NOT NULL) AND (status = 'voided') = (voided_at IS NOT NULL)),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX receivable_payments_company_project_idx
  ON public.receivable_payments (company_id, project_id, paid_on DESC);
CREATE INDEX receivable_payments_paid_on_idx
  ON public.receivable_payments (paid_on DESC, created_at DESC);

CREATE TRIGGER receivable_payments_updated_at
  BEFORE UPDATE ON public.receivable_payments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.receivable_payments IS
  '0276: a client payment («تسجيل سداد»): the received amount, its day (never after the Saudi today), method (transfer / cheque / cash), reference, note and an optional transfer file, spread over one or more items of ONE client + project (or the client''s «بدون مشروع» line) by receivable_payment_allocations, whose shares add up to the amount. Never deleted: voided with a reason, which gives its shares back. Read by receivables.view; written only by record_receivable_payment / void_receivable_payment / set_receivable_payment_file (receivables.payments).';

-- B4. The shares of a payment.
CREATE TABLE public.receivable_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.receivable_payments(id) ON DELETE RESTRICT,
  -- An item is deleted only without a posted payment (receivable_items_guard);
  -- the shares of voided payments go with it.
  item_id uuid NOT NULL REFERENCES public.receivable_items(id) ON DELETE CASCADE,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT receivable_payment_allocations_amount_check CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receivable_payment_allocations_unique UNIQUE (payment_id, item_id)
);

CREATE INDEX receivable_payment_allocations_item_idx
  ON public.receivable_payment_allocations (item_id);

COMMENT ON TABLE public.receivable_payment_allocations IS
  '0276: the share of a receivable payment on one item (> 0, never above the item''s remaining when recorded; the shares of a payment add up to its amount). A link table: never updated, so it keeps created_at only. Counts towards the paid amount while its payment is posted. Read by receivables.view; written only by record_receivable_payment.';

-- B5. The account log («سجل الحساب»), append-only.
CREATE TABLE public.receivable_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  event_type text NOT NULL
    CONSTRAINT receivable_events_type_check CHECK (
      event_type IN (
        'invoice_added', 'invoice_updated', 'invoice_deleted',
        'balance_added', 'balance_updated', 'balance_deleted',
        'payment_recorded', 'payment_voided'
      )
    ),
  -- No foreign keys: the log outlives a deleted invoice or balance.
  item_id uuid,
  opening_balance_id uuid,
  payment_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX receivable_events_company_project_idx
  ON public.receivable_events (company_id, project_id, created_at DESC);

COMMENT ON TABLE public.receivable_events IS
  '0276: append-only log of the receivables of a client + project (project NULL = «بدون مشروع»): old invoices added / updated / deleted {number, total, old_total}, opening balances added / updated / deleted {amount, listed, unlisted}, payments recorded {amount, method, numbers} and voided {amount, reason}, with the actor. The sales invoices show from their items. Read by receivables.view; written only by the receivables functions; no update or delete path.';

ALTER TABLE public.receivable_opening_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receivable_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_receivable_opening_balances ON public.receivable_opening_balances
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));
CREATE POLICY select_receivable_items ON public.receivable_items
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));
CREATE POLICY select_receivable_payments ON public.receivable_payments
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));
CREATE POLICY select_receivable_payment_allocations ON public.receivable_payment_allocations
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));
CREATE POLICY select_receivable_events ON public.receivable_events
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));

REVOKE ALL ON public.receivable_opening_balances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.receivable_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.receivable_payments FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.receivable_payment_allocations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.receivable_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.receivable_opening_balances TO authenticated;
GRANT SELECT ON public.receivable_items TO authenticated;
GRANT SELECT ON public.receivable_payments TO authenticated;
GRANT SELECT ON public.receivable_payment_allocations TO authenticated;
GRANT SELECT ON public.receivable_events TO authenticated;

-- ===========================================================================
-- C. Guards and the sales invoices
-- ===========================================================================

-- C1. What the posted payments cover on an item (internal).
CREATE FUNCTION public.receivable_item_paid(p_item_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(sum(a.amount), 0)::numeric(14, 2)
  FROM public.receivable_payment_allocations a
  JOIN public.receivable_payments p ON p.id = a.payment_id
  WHERE a.item_id = p_item_id
    AND p.status = 'posted';
$$;

COMMENT ON FUNCTION public.receivable_item_paid(uuid) IS
  '0276: internal — the sum of the posted payments'' shares on a receivable item. Not callable by clients.';

REVOKE ALL ON FUNCTION public.receivable_item_paid(uuid) FROM PUBLIC, anon, authenticated;

-- C2. The guard of every item, whatever path changes it: a total never
-- below the posted shares, no move to another client / project and no
-- delete while a posted payment covers it.
CREATE FUNCTION public.receivable_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_paid numeric(14, 2);
BEGIN
  v_paid := public.receivable_item_paid(OLD.id);
  IF TG_OP = 'DELETE' THEN
    IF v_paid > 0 THEN
      RAISE EXCEPTION 'receivable_item_has_payments'
        USING ERRCODE = '55000',
              HINT = 'A payment is recorded on this invoice: void the payment first.';
    END IF;
    RETURN OLD;
  END IF;

  IF v_paid > 0 AND (NEW.company_id IS DISTINCT FROM OLD.company_id
                     OR NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
    RAISE EXCEPTION 'receivable_item_has_payments'
      USING ERRCODE = '55000',
            HINT = 'A payment is recorded on this invoice: its client and project stay.';
  END IF;
  IF NEW.total < v_paid THEN
    RAISE EXCEPTION 'receivable_below_paid'
      USING ERRCODE = '55000',
            HINT = 'The amount cannot go below what is already paid on it.';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.receivable_items_guard() IS
  '0276: BEFORE UPDATE OF total, company_id, project_id OR DELETE on receivable_items: refuses a total below the posted shares (receivable_below_paid), and a move to another client / project or a delete while a posted payment covers the item (receivable_item_has_payments). Fires on cascaded deletes too (a sales invoice, an opening balance).';

REVOKE ALL ON FUNCTION public.receivable_items_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER receivable_items_guard
  BEFORE UPDATE OF total, company_id, project_id OR DELETE ON public.receivable_items
  FOR EACH ROW EXECUTE FUNCTION public.receivable_items_guard();

-- C3. The sales items of one invoice, from its lines: one per project, its
-- lines' amounts plus their VAT; the halalas of the rounding go to the
-- project with the largest share so the items add up to the invoice total.
CREATE FUNCTION public.receivable_sync_sales_invoice(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.sales_invoices%ROWTYPE;
  v_row record;
  v_vat_sum numeric(14, 2);
  v_vat numeric(14, 2);
BEGIN
  SELECT * INTO v_inv FROM public.sales_invoices i WHERE i.id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(sum(x.vat), 0) INTO v_vat_sum
  FROM (
    SELECT round(sum(l.amount) * v_inv.vat_rate / 100, 2) AS vat
    FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id
    GROUP BY l.project_id
  ) x;

  -- Projects no longer on the invoice (the guard refuses a paid one).
  DELETE FROM public.receivable_items r
  WHERE r.kind = 'sales'
    AND r.sales_invoice_id = p_invoice_id
    AND NOT EXISTS (
      SELECT 1 FROM public.sales_invoice_lines l
      WHERE l.invoice_id = p_invoice_id AND l.project_id = r.project_id
      GROUP BY l.project_id
      HAVING sum(l.amount) > 0
    );

  FOR v_row IN
    SELECT l.project_id,
           sum(l.amount)::numeric(14, 2) AS subtotal,
           round(sum(l.amount) * v_inv.vat_rate / 100, 2) AS vat,
           min(l.month) AS month_from,
           max(l.month) AS month_to,
           row_number() OVER (ORDER BY sum(l.amount) DESC, l.project_id) AS rn
    FROM public.sales_invoice_lines l
    WHERE l.invoice_id = p_invoice_id
    GROUP BY l.project_id
    ORDER BY l.project_id
  LOOP
    CONTINUE WHEN v_row.subtotal <= 0;
    v_vat := v_row.vat + CASE WHEN v_row.rn = 1 THEN v_inv.vat_amount - v_vat_sum ELSE 0 END;
    UPDATE public.receivable_items r
    SET invoice_number = v_inv.invoice_number,
        issue_date = v_inv.invoice_date,
        work_month_from = v_row.month_from,
        work_month_to = v_row.month_to,
        amount_before_vat = v_row.subtotal,
        vat_amount = v_vat,
        total = v_row.subtotal + v_vat
    WHERE r.kind = 'sales'
      AND r.sales_invoice_id = p_invoice_id
      AND r.project_id = v_row.project_id
      AND (r.invoice_number IS DISTINCT FROM v_inv.invoice_number
           OR r.issue_date IS DISTINCT FROM v_inv.invoice_date
           OR r.work_month_from IS DISTINCT FROM v_row.month_from
           OR r.work_month_to IS DISTINCT FROM v_row.month_to
           OR r.amount_before_vat IS DISTINCT FROM v_row.subtotal
           OR r.vat_amount IS DISTINCT FROM v_vat);
    IF NOT EXISTS (
      SELECT 1 FROM public.receivable_items r
      WHERE r.kind = 'sales' AND r.sales_invoice_id = p_invoice_id AND r.project_id = v_row.project_id
    ) THEN
      INSERT INTO public.receivable_items (
        kind, company_id, project_id, sales_invoice_id, invoice_number, issue_date,
        work_month_from, work_month_to, amount_before_vat, vat_amount, total,
        created_by, created_at
      ) VALUES (
        'sales', v_inv.company_id, v_row.project_id, p_invoice_id, v_inv.invoice_number, v_inv.invoice_date,
        v_row.month_from, v_row.month_to, v_row.subtotal, v_vat, v_row.subtotal + v_vat,
        v_inv.created_by, v_inv.created_at
      );
    END IF;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.receivable_sync_sales_invoice(uuid) IS
  '0276: internal — rebuilds the receivable items of kind sales of one «فاتورة المبيعات»: one per project of its lines (the lines'' amounts, their VAT at the invoice rate, the halalas of the rounding on the largest share so the items add up to the invoice total, the first and last month), number and date from the header; removes a project no longer on it. A paid item that would shrink below its payments or vanish is refused by receivable_items_guard. Not callable by clients.';

REVOKE ALL ON FUNCTION public.receivable_sync_sales_invoice(uuid) FROM PUBLIC, anon, authenticated;

-- Every line change of a sales invoice ends in sales_invoice_refresh_totals
-- (an UPDATE of the header) and a number / date change is an UPDATE too, so
-- one trigger on the header follows them all; a deleted invoice takes its
-- items with it (ON DELETE CASCADE, under the guard).
CREATE FUNCTION public.receivable_sales_invoice_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.receivable_sync_sales_invoice(NEW.id);
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.receivable_sales_invoice_changed() IS
  '0276: AFTER INSERT OR UPDATE on sales_invoices: keeps its receivable items in step (receivable_sync_sales_invoice).';

REVOKE ALL ON FUNCTION public.receivable_sales_invoice_changed() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER sales_invoices_receivables
  AFTER INSERT OR UPDATE ON public.sales_invoices
  FOR EACH ROW EXECUTE FUNCTION public.receivable_sales_invoice_changed();

-- ===========================================================================
-- D. Backfill: the sales invoices that exist today
-- ===========================================================================
DO $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN SELECT i.id FROM public.sales_invoices i ORDER BY i.created_at, i.id LOOP
    PERFORM public.receivable_sync_sales_invoice(v_id);
  END LOOP;
END;
$$;

-- ===========================================================================
-- E. Writers
-- ===========================================================================

-- E1. Helpers (internal).
CREATE FUNCTION public.receivable_clean_note(p_note text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v text := NULLIF(btrim(p_note), '');
BEGIN
  IF v IS NOT NULL AND char_length(v) > 500 THEN
    RAISE EXCEPTION 'invalid_note' USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

COMMENT ON FUNCTION public.receivable_clean_note(text) IS
  '0276: internal — a trimmed note, blank = NULL, at most 500 characters (invalid_note).';

REVOKE ALL ON FUNCTION public.receivable_clean_note(text) FROM PUBLIC, anon, authenticated;

-- The number of a typed invoice: free among the client's typed invoices and
-- his sales invoices (except the item being edited).
CREATE FUNCTION public.receivable_assert_number_free(p_company_id uuid, p_number text, p_except uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.receivable_items r
    WHERE r.company_id = p_company_id
      AND r.kind IN ('old', 'sales')
      AND upper(btrim(r.invoice_number)) = upper(btrim(p_number))
      AND r.id IS DISTINCT FROM p_except
  ) THEN
    RAISE EXCEPTION 'receivable_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'This client already has an invoice with this number.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.receivable_assert_number_free(uuid, text, uuid) IS
  '0276: internal — receivable_invoice_number_taken (23505) when the client already has a typed or sales invoice with this number (case and spaces ignored), other than p_except.';

REVOKE ALL ON FUNCTION public.receivable_assert_number_free(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.receivable_work_month(p_month date)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p_month IS NULL THEN NULL ELSE date_trunc('month', p_month::timestamp)::date END;
$$;

COMMENT ON FUNCTION public.receivable_work_month(date) IS
  '0276: internal — any day of «شهر الاعمال» names the month, stored as its first day.';

REVOKE ALL ON FUNCTION public.receivable_work_month(date) FROM PUBLIC, anon, authenticated;

-- E2. save_receivable_invoice: «اضافة فاتورة سابقة» and its edit.
CREATE FUNCTION public.save_receivable_invoice(
  p_id uuid,
  p_company_id uuid,
  p_project_id uuid,
  p_invoice_number text,
  p_issue_date date,
  p_work_month date,
  p_amount_before_vat numeric,
  p_vat_amount numeric,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_items%ROWTYPE;
  v_number text;
  v_before numeric(14, 2);
  v_vat numeric(14, 2);
  v_month date;
  v_note text;
  v_id uuid;
BEGIN
  PERFORM public.assert_receivables_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  v_number := public.sales_invoice_clean_number(p_invoice_number);
  IF p_issue_date IS NULL OR p_issue_date > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  v_month := public.receivable_work_month(p_work_month);
  IF p_amount_before_vat IS NULL OR p_amount_before_vat <= 0 OR p_amount_before_vat > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_before := round(p_amount_before_vat, 2);
  v_vat := round(COALESCE(p_vat_amount, 0), 2);
  IF v_vat < 0 OR v_vat > v_before THEN
    RAISE EXCEPTION 'invalid_vat' USING ERRCODE = '22023';
  END IF;
  v_note := public.receivable_clean_note(p_note);

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old
    FROM public.receivable_items r
    WHERE r.id = p_id AND r.kind = 'old' AND r.opening_balance_id IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'receivable_invoice_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM public.receivable_assert_number_free(p_company_id, v_number, p_id);

  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO public.receivable_items (
        kind, company_id, project_id, invoice_number, issue_date,
        work_month_from, work_month_to, amount_before_vat, vat_amount, total,
        note, created_by
      ) VALUES (
        'old', p_company_id, p_project_id, v_number, p_issue_date,
        v_month, v_month, v_before, v_vat, v_before + v_vat,
        v_note, auth.uid()
      )
      RETURNING id INTO v_id;

      INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
      VALUES (p_company_id, p_project_id, 'invoice_added', v_id,
              jsonb_build_object('number', v_number, 'total', v_before + v_vat, 'issue_date', p_issue_date),
              auth.uid());
    ELSE
      v_id := p_id;
      UPDATE public.receivable_items
      SET company_id = p_company_id,
          project_id = p_project_id,
          invoice_number = v_number,
          issue_date = p_issue_date,
          work_month_from = v_month,
          work_month_to = v_month,
          amount_before_vat = v_before,
          vat_amount = v_vat,
          total = v_before + v_vat,
          note = v_note
      WHERE id = p_id;

      INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
      VALUES (p_company_id, p_project_id, 'invoice_updated', v_id,
              jsonb_build_object('number', v_number, 'total', v_before + v_vat, 'old_total', v_old.total,
                                 'old_number', v_old.invoice_number, 'issue_date', p_issue_date),
              auth.uid());
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'receivable_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'This client already has an invoice with this number.';
  END;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text) IS
  '0276: «اضافة فاتورة سابقة» (p_id NULL) or its edit: an invoice of the accounting program typed by hand — client and project (invalid_company / invalid_project), number unique per client among typed and sales invoices (invalid_invoice_number, receivable_invoice_number_taken), issue date up to the Saudi today (invalid_issue_date), optional «شهر الاعمال» (any day of the month), the amount before VAT > 0 (invalid_amount) and the VAT 0 .. that amount (invalid_vat; total = both), a note (invalid_note). An edit of an invoice with a posted payment keeps its client and project and never goes below what is paid (receivable_item_has_payments, receivable_below_paid). Not for the invoices listed under an opening balance (receivable_invoice_not_found). Event invoice_added / invoice_updated. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_receivable_invoice(uuid, uuid, uuid, text, date, date, numeric, numeric, text) TO authenticated;

-- E3. delete_receivable_invoice: a typed invoice with no posted payment.
-- Returns its file path for the screen to remove the object.
CREATE FUNCTION public.delete_receivable_invoice(p_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_items%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_manage();

  SELECT * INTO v_old
  FROM public.receivable_items r
  WHERE r.id = p_id AND r.kind = 'old' AND r.opening_balance_id IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.receivable_items WHERE id = p_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, item_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'invoice_deleted', p_id,
          jsonb_build_object('number', v_old.invoice_number, 'total', v_old.total),
          auth.uid());

  RETURN v_old.file_path;
END;
$$;

COMMENT ON FUNCTION public.delete_receivable_invoice(uuid) IS
  '0276: deletes a typed invoice (not one listed under an opening balance: receivable_invoice_not_found) with no posted payment (receivable_item_has_payments); the shares of voided payments go with it. Event invoice_deleted. Returns its file path (NULL without a file). Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.delete_receivable_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_receivable_invoice(uuid) TO authenticated;

-- E4. save_receivable_opening_balance: the balance and its listed invoices,
-- replaced as a whole. p_lines = [{id?, invoice_number, issue_date?,
-- work_month?, total}]; a listed invoice without a date takes the balance
-- date.
CREATE FUNCTION public.save_receivable_opening_balance(
  p_id uuid,
  p_company_id uuid,
  p_project_id uuid,
  p_balance_date date,
  p_amount numeric,
  p_note text,
  p_lines jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_opening_balances%ROWTYPE;
  v_id uuid;
  v_amount numeric(14, 2);
  v_note text;
  v_line jsonb;
  v_line_id uuid;
  v_number text;
  v_date date;
  v_month date;
  v_total numeric(14, 2);
  v_sum numeric(14, 2) := 0;
  v_numbers text[] := '{}';
  v_keep uuid[] := '{}';
  v_count integer := 0;
BEGIN
  PERFORM public.assert_receivables_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_balance_date IS NULL OR p_balance_date > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);
  v_note := public.receivable_clean_note(p_note);
  IF p_lines IS NULL THEN
    p_lines := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 500 THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.receivable_opening_balances b WHERE b.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'receivable_balance_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- Its items, locked in id order before any of them changes.
    PERFORM 1 FROM public.receivable_items r
    WHERE r.opening_balance_id = p_id
    ORDER BY r.id
    FOR UPDATE;
  END IF;

  -- The listed invoices, checked before anything is written.
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(v_line) <> 'object' THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    v_number := public.sales_invoice_clean_number(v_line ->> 'invoice_number');
    IF upper(v_number) = ANY (v_numbers) THEN
      RAISE EXCEPTION 'duplicate_invoice_number' USING ERRCODE = '22023';
    END IF;
    v_numbers := v_numbers || upper(v_number);
    BEGIN
      v_date := NULLIF(v_line ->> 'issue_date', '')::date;
      v_month := public.receivable_work_month(NULLIF(v_line ->> 'work_month', '')::date);
      v_total := round((v_line ->> 'total')::numeric, 2);
      v_line_id := NULLIF(v_line ->> 'id', '')::uuid;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END;
    IF v_date IS NOT NULL AND v_date > public.saudi_today() THEN
      RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
    END IF;
    IF v_total IS NULL OR v_total <= 0 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
    END IF;
    IF v_line_id IS NOT NULL AND (p_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.receivable_items r
      WHERE r.id = v_line_id AND r.opening_balance_id = p_id AND r.kind = 'old'
    )) THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    v_sum := v_sum + v_total;
  END LOOP;
  IF v_sum > v_amount THEN
    RAISE EXCEPTION 'breakdown_exceeds_balance'
      USING ERRCODE = '22023',
            HINT = 'The listed invoices add up to more than the balance.';
  END IF;

  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO public.receivable_opening_balances (
        company_id, project_id, balance_date, amount, note, created_by
      ) VALUES (
        p_company_id, p_project_id, p_balance_date, v_amount, v_note, auth.uid()
      )
      RETURNING id INTO v_id;
    ELSE
      v_id := p_id;
      UPDATE public.receivable_opening_balances
      SET company_id = p_company_id,
          project_id = p_project_id,
          balance_date = p_balance_date,
          amount = v_amount,
          note = v_note
      WHERE id = p_id;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'receivable_balance_exists'
      USING ERRCODE = '23505',
            HINT = 'This client already has an opening balance on this project: edit it.';
  END;

  -- The listed invoices that are no longer listed (the guard refuses a paid one).
  SELECT COALESCE(array_agg(NULLIF(value ->> 'id', '')::uuid), '{}')
  INTO v_keep
  FROM jsonb_array_elements(p_lines)
  WHERE NULLIF(value ->> 'id', '') IS NOT NULL;
  DELETE FROM public.receivable_items r
  WHERE r.opening_balance_id = v_id
    AND r.kind = 'old'
    AND NOT (r.id = ANY (v_keep));

  -- The listed invoices, inserted or changed.
  BEGIN
    FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
      v_number := public.sales_invoice_clean_number(v_line ->> 'invoice_number');
      v_date := COALESCE(NULLIF(v_line ->> 'issue_date', '')::date, p_balance_date);
      v_month := public.receivable_work_month(NULLIF(v_line ->> 'work_month', '')::date);
      v_total := round((v_line ->> 'total')::numeric, 2);
      v_line_id := NULLIF(v_line ->> 'id', '')::uuid;
      PERFORM public.receivable_assert_number_free(p_company_id, v_number, v_line_id);
      IF v_line_id IS NULL THEN
        INSERT INTO public.receivable_items (
          kind, company_id, project_id, opening_balance_id, invoice_number, issue_date,
          work_month_from, work_month_to, total, created_by
        ) VALUES (
          'old', p_company_id, p_project_id, v_id, v_number, v_date,
          v_month, v_month, v_total, auth.uid()
        );
      ELSE
        UPDATE public.receivable_items
        SET company_id = p_company_id,
            project_id = p_project_id,
            invoice_number = v_number,
            issue_date = v_date,
            work_month_from = v_month,
            work_month_to = v_month,
            total = v_total
        WHERE id = v_line_id;
      END IF;
      v_count := v_count + 1;
    END LOOP;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'receivable_invoice_number_taken'
      USING ERRCODE = '23505',
            HINT = 'This client already has an invoice with this number.';
  END;

  -- The part with no invoice: the balance's own item.
  IF EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.opening_balance_id = v_id AND r.kind = 'balance') THEN
    UPDATE public.receivable_items
    SET company_id = p_company_id,
        project_id = p_project_id,
        issue_date = p_balance_date,
        total = v_amount - v_sum,
        note = v_note
    WHERE opening_balance_id = v_id AND kind = 'balance';
  ELSE
    INSERT INTO public.receivable_items (
      kind, company_id, project_id, opening_balance_id, issue_date, total, note, created_by
    ) VALUES (
      'balance', p_company_id, p_project_id, v_id, p_balance_date, v_amount - v_sum, v_note, auth.uid()
    );
  END IF;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, opening_balance_id, payload, actor_id)
  VALUES (p_company_id, p_project_id,
          CASE WHEN p_id IS NULL THEN 'balance_added' ELSE 'balance_updated' END,
          v_id,
          jsonb_build_object('amount', v_amount, 'listed', v_sum, 'unlisted', v_amount - v_sum,
                             'invoices', v_count, 'balance_date', p_balance_date,
                             'old_amount', CASE WHEN p_id IS NULL THEN NULL ELSE v_old.amount END),
          auth.uid());

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_receivable_opening_balance(uuid, uuid, uuid, date, numeric, text, jsonb) IS
  '0276: «رصيد افتتاحي» (p_id NULL) or its edit, with its listed invoices replaced as a whole: client (invalid_company), optional project (NULL = «بدون مشروع»; invalid_project), one balance per client + project and one without a project (receivable_balance_exists), date up to the Saudi today (invalid_balance_date), amount > 0 (invalid_amount), note (invalid_note); p_lines = [{id?, invoice_number, issue_date?, work_month?, total}] (invalid_items, invalid_invoice_number, duplicate_invoice_number, invalid_issue_date, invalid_amount; a number free for the client: receivable_invoice_number_taken; a missing date = the balance date) adding up to at most the amount (breakdown_exceeds_balance). The rest is the balance''s own item («من الرصيد»). Paid items keep their client, project and paid amount (receivable_item_has_payments, receivable_below_paid). Event balance_added / balance_updated. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.save_receivable_opening_balance(uuid, uuid, uuid, date, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_receivable_opening_balance(uuid, uuid, uuid, date, numeric, text, jsonb) TO authenticated;

-- E5. delete_receivable_opening_balance: with its listed invoices, none
-- paid. Returns its file path.
CREATE FUNCTION public.delete_receivable_opening_balance(p_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_opening_balances%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_manage();

  SELECT * INTO v_old FROM public.receivable_opening_balances b WHERE b.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_balance_not_found' USING ERRCODE = 'P0002';
  END IF;

  DELETE FROM public.receivable_items r WHERE r.opening_balance_id = p_id;
  DELETE FROM public.receivable_opening_balances WHERE id = p_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, opening_balance_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'balance_deleted', p_id,
          jsonb_build_object('amount', v_old.amount, 'balance_date', v_old.balance_date),
          auth.uid());

  RETURN v_old.file_path;
END;
$$;

COMMENT ON FUNCTION public.delete_receivable_opening_balance(uuid) IS
  '0276: deletes an opening balance with its listed invoices, none of them with a posted payment (receivable_item_has_payments); receivable_balance_not_found. Event balance_deleted. Returns its file path. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.delete_receivable_opening_balance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_receivable_opening_balance(uuid) TO authenticated;

-- E6. record_receivable_payment: one received amount over several items of
-- one client + project. p_allocations = [{item_id, amount}].
CREATE FUNCTION public.record_receivable_payment(
  p_company_id uuid,
  p_project_id uuid,
  p_amount numeric,
  p_paid_on date,
  p_method text,
  p_reference text,
  p_note text,
  p_allocations jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_amount numeric(14, 2);
  v_reference text;
  v_note text;
  v_ids uuid[] := '{}';
  v_shares numeric[] := '{}';
  v_item_id uuid;
  v_item public.receivable_items%ROWTYPE;
  v_share numeric(14, 2);
  v_sum numeric(14, 2) := 0;
  v_found integer := 0;
  v_id uuid;
  v_numbers jsonb := '[]'::jsonb;
  v_alloc record;
BEGIN
  PERFORM public.assert_receivables_payments();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_amount := round(p_amount, 2);
  IF p_paid_on IS NULL OR p_paid_on > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_payment_date' USING ERRCODE = '22023';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('transfer', 'cheque', 'cash') THEN
    RAISE EXCEPTION 'invalid_method' USING ERRCODE = '22023';
  END IF;
  v_reference := NULLIF(btrim(p_reference), '');
  IF v_reference IS NOT NULL AND char_length(v_reference) > 100 THEN
    RAISE EXCEPTION 'invalid_reference' USING ERRCODE = '22023';
  END IF;
  v_note := public.receivable_clean_note(p_note);

  IF p_allocations IS NULL OR jsonb_typeof(p_allocations) <> 'array'
     OR jsonb_array_length(p_allocations) = 0 OR jsonb_array_length(p_allocations) > 500 THEN
    RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
  END IF;

  -- The shares, parsed once.
  FOR v_alloc IN SELECT a.value FROM jsonb_array_elements(p_allocations) a LOOP
    IF jsonb_typeof(v_alloc.value) <> 'object' THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_item_id := (v_alloc.value ->> 'item_id')::uuid;
      v_share := round((v_alloc.value ->> 'amount')::numeric, 2);
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END;
    IF v_item_id IS NULL OR v_share IS NULL OR v_share <= 0 OR v_item_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
    END IF;
    v_ids := v_ids || v_item_id;
    v_shares := v_shares || v_share;
  END LOOP;

  -- The items, locked in id order: they belong to this client + project and
  -- each share fits what remains on it.
  FOR v_item IN
    SELECT * FROM public.receivable_items r
    WHERE r.id = ANY (v_ids)
    ORDER BY r.id
    FOR UPDATE
  LOOP
    IF v_item.company_id <> p_company_id OR v_item.project_id IS DISTINCT FROM p_project_id THEN
      RAISE EXCEPTION 'allocation_item_mismatch'
        USING ERRCODE = '55000',
              HINT = 'Every invoice of a payment belongs to its client and project.';
    END IF;
    v_share := v_shares[array_position(v_ids, v_item.id)];
    IF v_share > v_item.total - public.receivable_item_paid(v_item.id) THEN
      RAISE EXCEPTION 'allocation_exceeds_remaining'
        USING ERRCODE = '22023',
              HINT = 'A share is above what remains on its invoice.';
    END IF;
    v_sum := v_sum + v_share;
    v_found := v_found + 1;
    v_numbers := v_numbers || jsonb_build_object(
      'item_id', v_item.id, 'kind', v_item.kind, 'number', v_item.invoice_number, 'amount', v_share);
  END LOOP;
  IF v_found <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'invalid_allocations' USING ERRCODE = '22023';
  END IF;
  IF v_sum <> v_amount THEN
    RAISE EXCEPTION 'allocations_not_equal'
      USING ERRCODE = '22023',
            HINT = 'The shares must add up to the amount received.';
  END IF;

  INSERT INTO public.receivable_payments (
    company_id, project_id, amount, paid_on, method, reference, note, created_by
  ) VALUES (
    p_company_id, p_project_id, v_amount, p_paid_on, p_method, v_reference, v_note, auth.uid()
  )
  RETURNING id INTO v_id;

  INSERT INTO public.receivable_payment_allocations (payment_id, item_id, amount)
  SELECT v_id, x.item_id, x.amount
  FROM unnest(v_ids, v_shares) AS x(item_id, amount)
  ORDER BY x.item_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
  VALUES (p_company_id, p_project_id, 'payment_recorded', v_id,
          jsonb_build_object('amount', v_amount, 'method', p_method, 'paid_on', p_paid_on,
                             'reference', v_reference, 'items', v_numbers),
          auth.uid());

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) IS
  '0276: «تسجيل سداد» — one received amount (invalid_amount) on a day up to the Saudi today (invalid_payment_date), method transfer / cheque / cash (invalid_method), reference ≤ 100 (invalid_reference), note (invalid_note), spread over one or more items p_allocations = [{item_id, amount}] (invalid_allocations: empty, repeated, unknown or a share ≤ 0) of ONE client + project (p_project_id NULL = the client''s «بدون مشروع»; allocation_item_mismatch), each share at most the item''s remaining (allocation_exceeds_remaining), the shares adding up to the amount exactly (allocations_not_equal: no credit is kept). The items are locked in id order. Event payment_recorded. Needs receivables.payments. Returns the payment id.';

REVOKE ALL ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb) TO authenticated;

-- E7. void_receivable_payment: never deleted; its shares count no more.
CREATE FUNCTION public.void_receivable_payment(p_payment_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_payments%ROWTYPE;
  v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
  PERFORM public.assert_receivables_payments();

  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_old FROM public.receivable_payments p WHERE p.id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_payment_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'payment_already_voided' USING ERRCODE = '55000';
  END IF;

  UPDATE public.receivable_payments
  SET status = 'voided',
      void_reason = v_reason,
      voided_by = auth.uid(),
      voided_at = now()
  WHERE id = p_payment_id;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payment_id, payload, actor_id)
  VALUES (v_old.company_id, v_old.project_id, 'payment_voided', p_payment_id,
          jsonb_build_object('amount', v_old.amount, 'reason', v_reason, 'paid_on', v_old.paid_on),
          auth.uid());
END;
$$;

COMMENT ON FUNCTION public.void_receivable_payment(uuid, text) IS
  '0276: voids a posted client payment with a reason (reason_required; payment_already_voided; receivable_payment_not_found); its shares no longer count, so the invoices it covered open again. The row and its file stay. Event payment_voided. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.void_receivable_payment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_receivable_payment(uuid, text) TO authenticated;

-- E8. The files: after the upload, or NULL to clear. Each returns the path
-- it replaced, for the screen to remove the object.
CREATE FUNCTION public.receivable_check_file(
  p_prefix text,
  p_id uuid,
  p_path text,
  p_name text,
  p_size integer,
  p_type text
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_path, '/');
BEGIN
  IF p_path IS NULL THEN
    RETURN;
  END IF;
  IF cardinality(v_parts) <> 3 OR v_parts[1] <> p_prefix OR v_parts[2] <> p_id::text OR v_parts[3] = ''
     OR NULLIF(btrim(p_name), '') IS NULL OR char_length(p_name) > 200
     OR p_size IS NULL OR p_size < 1 OR p_size > 20971520
     OR p_type IS NULL OR p_type NOT IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') THEN
    RAISE EXCEPTION 'invalid_file' USING ERRCODE = '22023';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.receivable_check_file(text, uuid, text, text, integer, text) IS
  '0276: internal — invalid_file unless the path is <prefix>/<row id>/<file> and the name, size (≤ 20 MB) and type (PDF / JPEG / PNG / WEBP) are set.';

REVOKE ALL ON FUNCTION public.receivable_check_file(text, uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.set_receivable_invoice_file(
  p_id uuid,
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
  v_old public.receivable_items%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_manage();

  SELECT * INTO v_old FROM public.receivable_items r WHERE r.id = p_id AND r.kind = 'old' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_invoice_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.receivable_check_file('invoice', p_id, p_path, p_name, p_size, p_type);

  UPDATE public.receivable_items
  SET file_path = p_path,
      file_name = CASE WHEN p_path IS NULL THEN NULL ELSE btrim(p_name) END,
      file_size = CASE WHEN p_path IS NULL THEN NULL ELSE p_size END,
      file_type = CASE WHEN p_path IS NULL THEN NULL ELSE p_type END
  WHERE id = p_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_receivable_invoice_file(uuid, text, text, integer, text) IS
  '0276: sets (after the upload to invoice/<item id>/<file>) or clears (p_path NULL) the file of a typed invoice (receivable_invoice_not_found; invalid_file). Returns the replaced path for the screen to remove. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.set_receivable_invoice_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_receivable_invoice_file(uuid, text, text, integer, text) TO authenticated;

CREATE FUNCTION public.set_receivable_balance_file(
  p_id uuid,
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
  v_old public.receivable_opening_balances%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_manage();

  SELECT * INTO v_old FROM public.receivable_opening_balances b WHERE b.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_balance_not_found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.receivable_check_file('balance', p_id, p_path, p_name, p_size, p_type);

  UPDATE public.receivable_opening_balances
  SET file_path = p_path,
      file_name = CASE WHEN p_path IS NULL THEN NULL ELSE btrim(p_name) END,
      file_size = CASE WHEN p_path IS NULL THEN NULL ELSE p_size END,
      file_type = CASE WHEN p_path IS NULL THEN NULL ELSE p_type END
  WHERE id = p_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_receivable_balance_file(uuid, text, text, integer, text) IS
  '0276: sets (after the upload to balance/<balance id>/<file>) or clears the file of an opening balance (receivable_balance_not_found; invalid_file). Returns the replaced path. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.set_receivable_balance_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_receivable_balance_file(uuid, text, text, integer, text) TO authenticated;

CREATE FUNCTION public.set_receivable_payment_file(
  p_id uuid,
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
  v_old public.receivable_payments%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_payments();

  SELECT * INTO v_old FROM public.receivable_payments p WHERE p.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'receivable_payment_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = 'voided' THEN
    RAISE EXCEPTION 'payment_already_voided' USING ERRCODE = '55000';
  END IF;
  PERFORM public.receivable_check_file('payment', p_id, p_path, p_name, p_size, p_type);

  UPDATE public.receivable_payments
  SET file_path = p_path,
      file_name = CASE WHEN p_path IS NULL THEN NULL ELSE btrim(p_name) END,
      file_size = CASE WHEN p_path IS NULL THEN NULL ELSE p_size END,
      file_type = CASE WHEN p_path IS NULL THEN NULL ELSE p_type END
  WHERE id = p_id;

  RETURN CASE WHEN v_old.file_path IS DISTINCT FROM p_path THEN v_old.file_path END;
END;
$$;

COMMENT ON FUNCTION public.set_receivable_payment_file(uuid, text, text, integer, text) IS
  '0276: sets (after the upload to payment/<payment id>/<file>) or clears «ملف الحوالة» of a posted payment (receivable_payment_not_found; payment_already_voided: a voided payment keeps its file, view only; invalid_file). Returns the replaced path. Needs receivables.payments.';

REVOKE ALL ON FUNCTION public.set_receivable_payment_file(uuid, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_receivable_payment_file(uuid, text, text, integer, text) TO authenticated;

-- ===========================================================================
-- F. The files: the private bucket receivables
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'receivables',
  'receivables',
  false,
  20971520,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The key that writes a path's prefix: invoice / balance = manage,
-- payment = payments.
CREATE FUNCTION public.receivable_object_writer(p_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_parts text[] := string_to_array(p_name, '/');
BEGIN
  IF auth.uid() IS NULL OR cardinality(v_parts) <> 3 OR v_parts[3] = '' THEN
    RETURN false;
  END IF;
  IF v_parts[1] IN ('invoice', 'balance') THEN
    RETURN public.has_permission('receivables.manage');
  ELSIF v_parts[1] = 'payment' THEN
    RETURN public.has_permission('receivables.payments');
  END IF;
  RETURN false;
END;
$$;

COMMENT ON FUNCTION public.receivable_object_writer(text) IS
  '0276: internal — true when the path is <invoice | balance | payment>/<id>/<file> and the caller holds the key that writes that kind (receivables.manage for invoice and balance, receivables.payments for payment).';

REVOKE ALL ON FUNCTION public.receivable_object_writer(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.can_upload_receivable_object(p_name text)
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
  IF NOT public.receivable_object_writer(p_name) THEN
    RETURN false;
  END IF;
  BEGIN
    v_id := v_parts[2]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;
  IF v_parts[1] = 'invoice' THEN
    RETURN EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.id = v_id AND r.kind = 'old');
  ELSIF v_parts[1] = 'balance' THEN
    RETURN EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.id = v_id);
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.id = v_id AND p.status = 'posted');
END;
$$;

COMMENT ON FUNCTION public.can_upload_receivable_object(text) IS
  '0276: the storage INSERT rule of bucket receivables: invoice/<typed invoice>/<file> or balance/<opening balance>/<file> with receivables.manage, payment/<posted payment>/<file> with receivables.payments.';

REVOKE ALL ON FUNCTION public.can_upload_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_receivable_object(text) TO authenticated;

CREATE FUNCTION public.can_read_receivable_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (public.has_permission('receivables.view') AND (
      EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.file_path = p_name)
      OR EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.file_path = p_name)
      OR EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.file_path = p_name)))
    -- Storage reads an object back when it uploads or removes it, before
    -- or after a row stores the path.
    OR public.receivable_object_writer(p_name)
  );
$$;

COMMENT ON FUNCTION public.can_read_receivable_object(text) IS
  '0276: the storage SELECT rule of bucket receivables: a row stores this path and the caller holds receivables.view, or the caller holds the key that writes the path''s kind (Storage reads an object back on upload and removal).';

REVOKE ALL ON FUNCTION public.can_read_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_receivable_object(text) TO authenticated;

CREATE FUNCTION public.can_delete_receivable_object(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.receivable_object_writer(p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_items r WHERE r.file_path = p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_opening_balances b WHERE b.file_path = p_name)
    AND NOT EXISTS (SELECT 1 FROM public.receivable_payments p WHERE p.file_path = p_name);
$$;

COMMENT ON FUNCTION public.can_delete_receivable_object(text) IS
  '0276: the storage DELETE rule of bucket receivables: the caller holds the key that writes the path''s kind and no row stores the path.';

REVOKE ALL ON FUNCTION public.can_delete_receivable_object(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_receivable_object(text) TO authenticated;

DROP POLICY IF EXISTS select_receivables_objects ON storage.objects;
CREATE POLICY select_receivables_objects ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'receivables'
  AND public.can_read_receivable_object(name)
);

DROP POLICY IF EXISTS insert_receivables_objects ON storage.objects;
CREATE POLICY insert_receivables_objects ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'receivables'
  AND public.can_upload_receivable_object(name)
);

DROP POLICY IF EXISTS delete_receivables_objects ON storage.objects;
CREATE POLICY delete_receivables_objects ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'receivables'
  AND public.can_delete_receivable_object(name)
);

NOTIFY pgrst, 'reload schema';
