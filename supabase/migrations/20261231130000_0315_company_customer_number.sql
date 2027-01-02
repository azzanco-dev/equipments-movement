-- 0315: «رقم العميل», a client's number in the accounting program.
--
-- Owner 2026-12-31: «ولا ايش رايك اعطيك القائمة وانت تسوي حقل "رقم العميل" في
-- العملاء وتضيف حقهم», and, asked whether a client has one number or several:
-- «رقم واحد». «مطابقة الارصدة» matches a client of the accounting file by this
-- number first, and by the name only for a client without one.
--
-- The rules, the pattern of the driver's number (0131):
--   * optional: NULL means no number. Trimmed on write and a blank stored as
--     NULL (trigger below), so the CHECK and the index see the trimmed text;
--   * at most 30 characters (`companies_customer_number_check`);
--   * one client per number, compared as upper(btrim(customer_number)). The
--     violation names the index, `companies_customer_number_unique`, which
--     the client form maps to its field (`src/lib/companyForm.ts`).
--
-- Nothing else changes: the column follows the policies of `companies`
-- (written with `companies_projects.edit`, 0127), its grants and its
-- «اخر تعديل» trigger (0289). No new key, no view, and no row is written
-- here, so no client's `updated_at` moves.
--
-- Rollout: before it is applied the screens hide the field and the matching
-- goes by the name alone, so either order is safe.

ALTER TABLE public.companies
  ADD COLUMN customer_number text;

ALTER TABLE public.companies
  ADD CONSTRAINT companies_customer_number_check
  CHECK (
    customer_number IS NULL
    OR char_length(btrim(customer_number)) BETWEEN 1 AND 30
  );

COMMENT ON COLUMN public.companies.customer_number IS
  'Optional «رقم العميل» (0315): the client''s number in the accounting program. Trimmed on write, blank stored as NULL (normalise_company_customer_number), 1..30 characters, unique as upper(btrim(..)) (companies_customer_number_unique).';

CREATE UNIQUE INDEX companies_customer_number_unique
  ON public.companies (upper(btrim(customer_number)))
  WHERE customer_number IS NOT NULL;

CREATE FUNCTION public.normalise_company_customer_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.customer_number := nullif(btrim(NEW.customer_number), '');
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.normalise_company_customer_number() IS
  'BEFORE INSERT OR UPDATE trigger on companies (0315): trims customer_number and stores a blank value as NULL, so the CHECK and the unique index see the normalised text. Writes NEW.customer_number only.';

-- A trigger function is never called directly (0025).
REVOKE ALL ON FUNCTION public.normalise_company_customer_number()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER normalise_company_customer_number
  BEFORE INSERT OR UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.normalise_company_customer_number();

NOTIFY pgrst, 'reload schema';
