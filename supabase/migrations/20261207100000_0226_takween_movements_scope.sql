-- 0226: an account for the equipment owner «تكوين» that reads only the
-- movements of Takween-owned equipment (owner 2026-12-07, «نبغى نسوي حساب
-- لمستخدم تكوين, بحيث يشوف دخولياته»; his answers the same day: the units
-- whose owner is «تكوين», projects AND workshop; Takween only, not a general
-- "by owner" scope; the account also opens the movement details and photos,
-- the Excel export, the inquiry and the equipment list; the user is an
-- employee, so the equipment list and the inquiry are narrowed in the
-- screens only).
--
-- 1. A new scope value `takween`, accepted by `movements.read` ONLY: the
--    movements whose unit has `equipment.ownership_status = 'takween'` NOW,
--    in both contexts, plus the rows the user recorded (every scope includes
--    them). The owner as it is today decides: a unit that leaves Takween
--    takes its old movements out of this scope, and a unit that joins brings
--    its history in.
-- 2. The two definitions of "may read this movement" learn the scope: the
--    policy `select_entry_exit_logs` (latest 0145) and `can_access_movement`
--    (latest 0127). Everything else that shows a movement follows one of the
--    two: the views `movement_log_search` / `movement_visits`
--    (security_invoker), the photos and their Storage objects, the driver
--    changes, the audit rows, `get_last_movement` and
--    `get_equipment_presence` (details masked by can_access_movement).
--    `movement_scope_allows()` is NOT changed: for the keys that call it
--    (`movements.photos.manage`, `movements.site.create`,
--    `movements.site.driver_change`) the catalogue does not accept
--    `takween`, and an unknown scope there answers the caller's own rows
--    only. The tests `permission_scope('movements.read') = 'all'`
--    (get_all_equipment_last_movement, the audit rows of deleted movements)
--    keep refusing the new scope.
-- 3. The role «تكوين» (`takween`), a custom role like `sales`: reads the
--    movements with the new scope, exports them, opens the inquiry and the
--    equipment list. No home, no recording, no edit. Assigned to nobody: the
--    owner creates the user and gives him the role from the users page.
--    Seeded only when no role with that key or that Arabic name exists.
--
-- Nothing changes for any existing role: no existing grant carries the new
-- scope, and for every other scope both definitions answer exactly as
-- before. Safe to apply before the screens of the same commit (the screens
-- live before it do not know the scope and simply never see it, as no user
-- holds the role yet); give the role to a user only after those screens are
-- deployed.

-- ===========================================================================
-- 1. The scope value: the two checks, then the catalogue row
-- ===========================================================================
ALTER TABLE public.permissions
  DROP CONSTRAINT IF EXISTS permissions_scopes_shape;
ALTER TABLE public.permissions
  ADD CONSTRAINT permissions_scopes_shape CHECK (
    (scoped AND scopes IS NOT NULL AND cardinality(scopes) > 0
      AND scopes <@ ARRAY['all', 'site', 'workshop', 'companies', 'takween', 'own']::text[])
    OR (NOT scoped AND scopes IS NULL)
  );

ALTER TABLE public.role_permissions
  DROP CONSTRAINT IF EXISTS role_permissions_scope_check;
ALTER TABLE public.role_permissions
  ADD CONSTRAINT role_permissions_scope_check
    CHECK (scope IN ('all', 'site', 'workshop', 'companies', 'takween', 'own'));

COMMENT ON COLUMN public.permissions.scopes IS
  'Accepted scopes of a scoped key (all, site, workshop, companies, takween, own); NULL for an unscoped key. takween (0226) is accepted by movements.read only.';

UPDATE public.permissions
SET scopes = ARRAY['own', 'site', 'workshop', 'companies', 'takween', 'all'],
    description_ar = 'قراءة الحركات والزيارات وصورها وتغييرات السائق. الحركات التي سجلها المستخدم تظهر له دائما. «معدات تكوين» تعرض حركات المعدات التي مالكها تكوين في المشاريع والورشة.',
    description_en = 'Read movements, visits, their photos and driver changes. A user always sees the movements he recorded. "Takween equipment" reads the movements of the units owned by Takween, in projects and workshop.'
WHERE key = 'movements.read';

-- ===========================================================================
-- 2. select_entry_exit_logs: latest 0145, plus the scope `takween`
-- ===========================================================================
-- The owner test is a subquery on equipment (readable by every signed-in
-- user, policy select_equipment of 0004), evaluated once per statement and
-- hashed, like the companies branch.
DROP POLICY IF EXISTS select_entry_exit_logs ON public.entry_exit_logs;
CREATE POLICY select_entry_exit_logs ON public.entry_exit_logs
FOR SELECT TO authenticated
USING (
  supervisor_id = auth.uid()
  OR CASE (SELECT public.permission_scope('movements.read'))
    WHEN 'all' THEN true
    WHEN 'site' THEN movement_context = 'site'
    WHEN 'workshop' THEN movement_context = 'workshop'
    WHEN 'companies' THEN
      movement_context = 'site'
      AND company_id IN (
        SELECT pc.company_id
        FROM public.profile_companies pc
        WHERE pc.profile_id = auth.uid()
      )
    WHEN 'takween' THEN
      equipment_id IN (
        SELECT e.id
        FROM public.equipment e
        WHERE e.ownership_status = 'takween'
      )
    ELSE false
  END
);
COMMENT ON POLICY select_entry_exit_logs ON public.entry_exit_logs IS
  '0127: permission key movements.read; the caller''s own rows always. 0145: the 0127 definition restored after 0143. 0226: the scope takween reads the movements (both contexts) of the units whose ownership_status is takween now.';

-- ===========================================================================
-- 3. can_access_movement: latest 0127, plus the scope `takween`
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.can_access_movement(p_movement_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.entry_exit_logs l
    WHERE l.id = p_movement_id
      AND (
        l.supervisor_id = auth.uid()
        OR public.movement_scope_allows(
          public.permission_scope('movements.read'),
          l.supervisor_id,
          l.movement_context,
          l.company_id
        )
        OR (
          public.permission_scope('movements.read') = 'takween'
          AND EXISTS (
            SELECT 1
            FROM public.equipment e
            WHERE e.id = l.equipment_id
              AND e.ownership_status = 'takween'
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_movement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_movement(uuid) TO authenticated;

COMMENT ON FUNCTION public.can_access_movement(uuid) IS
  'Whether the caller may read one movement: he recorded it, or his movements.read scope allows it (movement_scope_allows, 0127), or (0226) that scope is takween and the movement''s unit is owned by Takween now. The one per-movement definition behind the photos, their Storage objects, the driver changes, the audit rows and the masked reads (get_last_movement, get_equipment_presence). False for a missing movement.';

-- ===========================================================================
-- 4. The role «تكوين», assigned to nobody (the 0169 `sales` shape)
-- ===========================================================================
-- Role names are unique (roles_name_ar_unique), and the owner may already
-- have made a role called «تكوين» on the roles page: then nothing is seeded
-- (his role is left as he made it, and he gives it the new scope there).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.roles r
    WHERE r.key = 'takween'
       OR lower(btrim(r.name_ar)) = 'تكوين'
  ) THEN
    RAISE NOTICE '0226: a role named takween already exists; the role seed is skipped';
    RETURN;
  END IF;

  INSERT INTO public.roles (key, name_ar, name_en, description_ar, description_en, is_system, is_active)
  VALUES (
    'takween', 'تكوين', 'Takween',
    'عرض حركات معدات تكوين في المشاريع والورشة مع تصديرها، والاستعلام وقائمة المعدات. بدون تسجيل ولا تعديل.',
    'Reads the movements of Takween-owned equipment in projects and workshop and exports them, with the inquiry and the equipment list. No recording, no edit.',
    false, true
  );

  INSERT INTO public.role_permissions (role_key, permission_key, scope)
  VALUES
    ('takween', 'movements.read', 'takween'),
    ('takween', 'movements.export', NULL),
    ('takween', 'inquiry.view', NULL),
    ('takween', 'equipment.read', NULL);
END;
$$;

NOTIFY pgrst, 'reload schema';
