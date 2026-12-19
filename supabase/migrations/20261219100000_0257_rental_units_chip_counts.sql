-- 0257: rental_units_chip_counts — the chips of «عقود التاجير» › «حسب المعدات»
-- in ONE read, the Al-Azani cards included.
--
-- Owner 2026-12-19: «ابدا في بطء حسب المعدات». The side session's review of
-- 2026-12-17 (side note db-requests-review-2026-12-17.md) measured that half
-- of the app's database time on the evening of 2026-12-16 went to this view's
-- chip counts. Every opening, search or filter change sent TEN exact head
-- counts over sales_equipment_cards at once: the five chips under the toggle
-- «بدون عقد تاجير», and, while the toggle is off, the same five again with
-- has_client_po = false (the toggle's own number). Each costs about 5 + 40 ms
-- alone, and 0.8 to 1.6 s when the ten arrive together on the shared CPU.
-- One pass with count(*) FILTER for the ten numbers costs about 5 + 35 ms.
--
-- The function returns ONE row: the five chips (all_count, no_client_price,
-- no_supplier_price, pending, approved) then the same five with
-- has_client_po = false (no_contract_*). Each number is EXACTLY the separate
-- count of the screen under the same conditions, which the screen still
-- sends when the URL holds another filter shape
-- (src/lib/rentalContracts.ts rentalUnitsConditions, and
-- src/lib/salesData.ts rentalUnitsQuery):
--   * the base condition: a supplier PO line OR an Al-Azani card
--     (equipment_ownership_status = 'alazani'). Owner 2026-12-19, «ايوه
--     مفروض تظهر في العقود عشان يقدر يسوي لها مباشرة»: since 0252 an
--     Al-Azani card is made at the entry with NO supplier line, and sales
--     links it to a rental contract and approves it from this list;
--   * the chips (an Al-Azani card has no supplier price to wait for: 0252
--     approves it on its client price alone): no_client_price = draft, the
--     supplier price set or an Al-Azani card, no effective client price;
--     no_supplier_price = draft, no supplier price, NOT an Al-Azani card
--     (IS DISTINCT FROM, so a unit without an owner class still counts);
--     pending = draft, the supplier price set or an Al-Azani card, an
--     effective client price; approved = pricing_status 'approved';
--   * the toggle: has_client_po = false (a NULL is not false, as PostgREST's
--     eq.false);
--   * the search, as buildSearchFilter (src/lib/search.ts) builds it from
--     rentalUnitsListConfig.searchFields: p_search is the SANITISED term (no
--     LIKE wildcard, comma, dot, bracket, colon, quote or backslash can reach
--     it) matched with ILIKE '%term%' on equipment_code,
--     equipment_chassis_number, supplier_po_number, client_po_number,
--     client_po_internal_number and contractor_equipment_code; plus
--     equipment_plate_digits with the compact digits p_plate_digits when the
--     term is digits only (NULL otherwise). NULL p_search = no search;
--   * the four filters of the page (operator «in», a multi-select each):
--     equipment_ownership_status, equipment_lessor_id, company_id and
--     project_id. NULL = no filter. A NULL ELEMENT in the array is the «no
--     value» option of applyListFilters (EMPTY_FILTER_VALUE): the rows whose
--     column IS NULL match together with the listed values. An empty array
--     matches nothing, as PostgREST's in.(). The screen calls this function
--     only when every filter of the URL is one of these four with «in»; any
--     other shape keeps the separate counts (rentalUnitsChipCountArgs).
--
-- Rollout: the function is new and nothing is dropped or changed, so the
-- screens deployed before this migration keep working after it is applied
-- (they still send their separate counts). The new screen needs the function:
-- apply this migration before deploying it.
--
-- LANGUAGE sql, STABLE, SECURITY INVOKER and NO SET clause on purpose (0247:
-- a sql function with a SET clause is never inlined). Every name in the body
-- carries its schema. The gate is the view's own (security_invoker,
-- sales.view or purchasing.view for the card, each side's key, movements
-- RLS): a reader without them reads no row and gets zeros.
--
-- What the lead proves in the rolled-back rehearsal (as the signed-in admin,
-- SET LOCAL ROLE authenticated):
--   1. Equality, column by column, with the separate counts the screen sends
--      today (count(*) over sales_equipment_cards with the same conditions)
--      for at least: no search and no filter; a text search ('A1', a PO
--      number); a digits-only search ('12', so the plate digits join); each
--      owner class alone and two together; «مالك اخر» with one supplier and
--      with the «no value» option (NULL element); one company; one company and
--      one project; an empty array (zeros); and the toggle numbers against
--      has_client_po = false. The Al-Azani rows: «العزاني» alone counts its
--      cards with and without a supplier line, no_supplier_price is 0 under
--      it, and all_count = no_client_price + no_supplier_price + pending +
--      approved for every argument set (draft and approved are the only
--      pricing states).
--   2. A user without sales.view and purchasing.view (claims of a foreman):
--      one row of zeros, no error.
--   3. anon cannot execute it (permission denied).
--   4. Timing, warm, plan + execution: the ten separate head counts sent one
--      after another (sum) against one call of the function, with and
--      without a search. Expected: about 10 x (5 + 40) ms against 5 + 35 ms.

CREATE FUNCTION public.rental_units_chip_counts(
  p_search text DEFAULT NULL,
  p_plate_digits text DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  all_count integer,
  no_client_price integer,
  no_supplier_price integer,
  pending integer,
  approved integer,
  no_contract_all_count integer,
  no_contract_no_client_price integer,
  no_contract_no_supplier_price integer,
  no_contract_pending integer,
  no_contract_approved integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    (count(*))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'approved'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'approved'))::integer
  FROM public.sales_equipment_cards c
  WHERE (c.supplier_line_id IS NOT NULL OR c.equipment_ownership_status = 'alazani')
    AND (
      p_search IS NULL
      OR c.equipment_code ILIKE '%' || p_search || '%'
      OR c.equipment_chassis_number ILIKE '%' || p_search || '%'
      OR c.supplier_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_internal_number ILIKE '%' || p_search || '%'
      OR c.contractor_equipment_code ILIKE '%' || p_search || '%'
      OR (p_plate_digits IS NOT NULL AND c.equipment_plate_digits ILIKE '%' || p_plate_digits || '%')
    )
    AND (
      p_owner_classes IS NULL
      OR c.equipment_ownership_status = ANY (p_owner_classes)
      OR (c.equipment_ownership_status IS NULL AND array_position(p_owner_classes, NULL) IS NOT NULL)
    )
    AND (
      p_lessor_ids IS NULL
      OR c.equipment_lessor_id = ANY (p_lessor_ids)
      OR (c.equipment_lessor_id IS NULL AND array_position(p_lessor_ids, NULL) IS NOT NULL)
    )
    AND (
      p_company_ids IS NULL
      OR c.company_id = ANY (p_company_ids)
      OR (c.company_id IS NULL AND array_position(p_company_ids, NULL) IS NOT NULL)
    )
    AND (
      p_project_ids IS NULL
      OR c.project_id = ANY (p_project_ids)
      OR (c.project_id IS NULL AND array_position(p_project_ids, NULL) IS NOT NULL)
    )
$$;

COMMENT ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) IS
  '0257: ONE row for the chips of «عقود التاجير» › «حسب المعدات» over sales_equipment_cards with a supplier PO line or of an Al-Azani unit (equipment_ownership_status alazani: since 0252 its card is made at the entry with no supplier line, and it is approved on its client price alone): all_count, no_client_price (draft, the supplier price set or an Al-Azani card, no effective client price), no_supplier_price (draft, no supplier price, not an Al-Azani card), pending (draft, the supplier price set or an Al-Azani card, an effective client price), approved (pricing_status approved), then the same five with has_client_po = false (no_contract_*, the toggle «بدون عقد تاجير»), under the page''s search (p_search: the sanitised term, ILIKE ''%term%'' on equipment_code, equipment_chassis_number, supplier_po_number, client_po_number, client_po_internal_number, contractor_equipment_code; p_plate_digits: the compact digits of a digits-only term on equipment_plate_digits) and its four «in» filters (NULL = none; a NULL element = the «no value» option, the column IS NULL). Each number equals the separate exact count of the screen under the same conditions (src/lib/rentalContracts.ts rentalUnitsConditions). No SET clause on purpose (0247). SECURITY INVOKER: the view''s gate and RLS.';

REVOKE ALL ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
