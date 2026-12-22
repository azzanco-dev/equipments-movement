-- 0274: «التوفر حسب التصنيف» on the admin home: the rows are the main
-- categories of the equipment types, and a row opens on all its units
-- (owner 2026-12-22: «بالنسبة لانواع المعدات في الرئيسية, ابغاه يكون حسب
-- التصنيف الرئيسية, والصف قابل للتوسع بحيث يعطيني كامل المعدات, واضف
-- للفلتر تكوين والملاك الاخرين»; his go «التوفر حسب النوع ابنيه مباشرة»).
--
-- Two NEW readers, both like get_admin_availability_by_type (latest 0156):
-- SECURITY INVOKER, a fixed search_path, the home.admin gate with the same
-- message and code, the owners through admin_home_owner_filter (0095: NULL
-- or empty = every owner, an unknown value raises), the population
-- `is_active AND status = 'active'` of admin_equipment_state (0195), the
-- grants of 0156 (no PUBLIC / anon, EXECUTE to authenticated).
--
--   A. get_admin_availability_by_category(p_owners, p_search, p_limit,
--      p_offset): ONE row per category of equipment_categories (0216)
--      through equipment_types.category_id, with inside_sites, in_workshop
--      (the four workshop states together), available and total, largest
--      first; units whose type has no category are ONE row with a NULL
--      category_id (the screen calls it «بدون تصنيف»). The search keeps the
--      units whose CATEGORY name (Arabic or English) or TYPE matches
--      (normalize_search_text on both sides, 0116), so a row's counts are
--      exactly the units its expansion lists.
--   B. get_admin_category_units(p_category_id, p_owners, p_search,
--      p_limit): the units of ONE category (p_category_id NULL = the units
--      whose type has no category) under the same owners and search, by
--      type then code, at most 500 rows with the full count on every row
--      (the screen says «الارقام جزئية» past it): the code, type, owner,
--      the admin state and the derived equipment_state (0125/0195), the
--      workshop purpose, the time of the current movement, and the OPEN
--      project visit's company and project (also for a workshop stay
--      nested in it).
--
-- Nothing else changes: get_admin_availability_by_type stays as it is, so
-- the live home keeps working until the new screen is deployed (rollout:
-- apply 0274, then deploy the UI). No table, policy, permission or role
-- change; no data written.
--
-- Rehearsal (rolled back, the lead's), as the signed-in admin:
--   1. A with p_owners {alazani}: the totals sum to the Al-Azani fleet of
--      get_admin_owner_state_matrix (266 units on 2026-12-22), the rows
--      are the ten categories (رافعات 77, بوم ترك 62, رافعات شوكية 42 ...);
--   2. A with NULL owners: the totals sum to every active unit; no row with
--      a NULL category while every type has one;
--   3. B for رافعات with {alazani}: 77 rows, total_count 77, by type then
--      code; its states agree with A's row (73 / 3 / 1);
--   4. A and B with p_search 'crane' and 'رافعات': B's total_count equals
--      A's row total for the same category;
--   5. both as a role without home.admin: 42501.

-- ===========================================================================
-- A. The counts by category
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.get_admin_availability_by_category(
  p_owners text[] DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit int DEFAULT 20,
  p_offset int DEFAULT 0
)
RETURNS TABLE(
  category_id uuid,
  category_key text,
  name_ar text,
  name_en text,
  inside_sites int,
  in_workshop int,
  available int,
  total int,
  total_count int
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset int := GREATEST(COALESCE(p_offset, 0), 0);
  v_owners text[];
  v_term text;
BEGIN
  IF NOT public.has_permission('home.admin') THEN
    RAISE EXCEPTION 'admin or monitor role required'
      USING ERRCODE = '42501';
  END IF;
  v_owners := public.admin_home_owner_filter(p_owners);
  v_term := NULLIF(
    btrim(translate(
      public.normalize_search_text(left(COALESCE(p_search, ''), 80)),
      '%_' || chr(92),
      ''
    )),
    ''
  );

  RETURN QUERY
  SELECT
    grouped.category_id,
    grouped.category_key,
    grouped.name_ar,
    grouped.name_en,
    grouped.inside_sites,
    grouped.in_workshop,
    grouped.available,
    grouped.total,
    count(*) OVER ()::int AS total_count
  FROM (
    SELECT
      c.id AS category_id,
      c.key AS category_key,
      c.name_ar AS name_ar,
      c.name_en AS name_en,
      c.position AS position,
      count(*) FILTER (WHERE s.state = 'inside_site')::int AS inside_sites,
      count(*) FILTER (WHERE s.state IN (
        'workshop_maintenance', 'workshop_parking', 'workshop_out_of_service',
        'workshop_unclassified'
      ))::int AS in_workshop,
      count(*) FILTER (WHERE s.state = 'available')::int AS available,
      count(*)::int AS total
    FROM public.admin_equipment_state s
    LEFT JOIN public.equipment_types t ON t.name = s.type
    LEFT JOIN public.equipment_categories c ON c.id = t.category_id
    WHERE s.is_active AND s.status = 'active'
      AND (v_owners IS NULL OR s.ownership_status = ANY(v_owners))
      AND (
        v_term IS NULL
        OR public.normalize_search_text(s.type) LIKE '%' || v_term || '%'
        OR public.normalize_search_text(c.name_ar) LIKE '%' || v_term || '%'
        OR public.normalize_search_text(c.name_en) LIKE '%' || v_term || '%'
      )
    GROUP BY c.id, c.key, c.name_ar, c.name_en, c.position
  ) grouped
  ORDER BY grouped.total DESC, grouped.position NULLS LAST, grouped.name_ar
  LIMIT v_limit OFFSET v_offset;
END;
$$;

COMMENT ON FUNCTION public.get_admin_availability_by_category(text[], text, int, int) IS
  '0274: «التوفر حسب التصنيف» of the admin home: per equipment category (0216, through equipment_types.category_id; a NULL category_id is the units whose type has none), the active units (is_active AND status = active) of the chosen owners (NULL / empty = every owner) inside a project, in the workshop (the four workshop states), available, and the total, largest first. p_search keeps the units whose category name or type matches (normalize_search_text). SECURITY INVOKER, home.admin.';

REVOKE ALL ON FUNCTION public.get_admin_availability_by_category(text[], text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_availability_by_category(text[], text, int, int) TO authenticated;

-- ===========================================================================
-- B. The units of one category
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.get_admin_category_units(
  p_category_id uuid DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit int DEFAULT 500
)
RETURNS TABLE(
  total_count int,
  id uuid,
  code text,
  type text,
  ownership_status text,
  state text,
  equipment_state text,
  workshop_purpose text,
  since timestamptz,
  site_company_name_ar text,
  site_company_name_en text,
  site_project_name_ar text,
  site_project_name_en text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_limit int := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 500);
  v_owners text[];
  v_term text;
BEGIN
  IF NOT public.has_permission('home.admin') THEN
    RAISE EXCEPTION 'admin or monitor role required'
      USING ERRCODE = '42501';
  END IF;
  v_owners := public.admin_home_owner_filter(p_owners);
  v_term := NULLIF(
    btrim(translate(
      public.normalize_search_text(left(COALESCE(p_search, ''), 80)),
      '%_' || chr(92),
      ''
    )),
    ''
  );

  RETURN QUERY
  SELECT
    count(*) OVER ()::int AS total_count,
    s.id,
    s.code,
    s.type,
    s.ownership_status,
    s.state,
    s.equipment_state,
    s.last_workshop_purpose AS workshop_purpose,
    s.last_movement_at AS since,
    sc.name_ar AS site_company_name_ar,
    sc.name_en AS site_company_name_en,
    sp.name_ar AS site_project_name_ar,
    sp.name_en AS site_project_name_en
  FROM public.admin_equipment_state s
  LEFT JOIN public.equipment_types t ON t.name = s.type
  LEFT JOIN public.equipment_categories c ON c.id = t.category_id
  LEFT JOIN public.companies sc ON sc.id = s.site_company_id
  LEFT JOIN public.projects sp ON sp.id = s.site_project_id
  WHERE s.is_active AND s.status = 'active'
    AND (v_owners IS NULL OR s.ownership_status = ANY(v_owners))
    AND (
      (p_category_id IS NULL AND t.category_id IS NULL)
      OR t.category_id = p_category_id
    )
    AND (
      v_term IS NULL
      OR public.normalize_search_text(s.type) LIKE '%' || v_term || '%'
      OR public.normalize_search_text(c.name_ar) LIKE '%' || v_term || '%'
      OR public.normalize_search_text(c.name_en) LIKE '%' || v_term || '%'
    )
  ORDER BY s.type, s.code, s.id
  LIMIT v_limit;
END;
$$;

COMMENT ON FUNCTION public.get_admin_category_units(uuid, text[], text, int) IS
  '0274: the units of one row of get_admin_availability_by_category (p_category_id NULL = the units whose type has no category), same population, owners and search, by type then code, at most 500 rows with the full count on every row: code, type, owner, admin state, equipment_state, workshop purpose, time of the current movement, and the open project visit''s company and project. SECURITY INVOKER, home.admin.';

REVOKE ALL ON FUNCTION public.get_admin_category_units(uuid, text[], text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_category_units(uuid, text[], text, int) TO authenticated;

NOTIFY pgrst, 'reload schema';
