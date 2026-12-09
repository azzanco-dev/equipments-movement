-- 0233: migration 0226 undone in full (owner 2026-12-09, «ابغاك تلغي الي
-- سويته بالكامل»): the scope `takween` of movements.read, its two readers
-- and the role «تكوين» are gone, and every object is back to its definition
-- of before 0226.
--
-- Read on production the same day (read-only): the role `takween` exists
-- with its four seeded keys, NOBODY holds it, and no other role carries the
-- scope. The migration refuses to run when that is no longer true, writing
-- nothing: a user holding the role (takween_role_assigned) must first be
-- given another role on the users page, and a `takween` grant on another
-- role (takween_scope_in_use) must first be changed on the roles page.
--
-- 1. The role «تكوين» and its grants are deleted.
-- 2. `select_entry_exit_logs` is the 0145 policy again, verbatim.
-- 3. `can_access_movement` is the 0127 function again, verbatim, with its
--    0098 comment.
-- 4. The catalogue row of movements.read, the two scope checks and the
--    column comment are the 0126 ones again.
--
-- The audit rows of public.role_changes (append-only) keep the creation and
-- the deletion of the role. Nothing changes for any user: nobody held the
-- scope. Safe before or after the screens of the same commit (the screens
-- that still know the scope simply never see it).

-- ===========================================================================
-- 0. Refuse while the role or the scope is in use
-- ===========================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.profile_roles pr WHERE pr.role_key = 'takween'
  ) THEN
    RAISE EXCEPTION 'takween_role_assigned'
      USING ERRCODE = '55000',
            HINT = 'Give the users who hold the role takween another role first.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    WHERE rp.scope = 'takween'
      AND rp.role_key <> 'takween'
  ) THEN
    RAISE EXCEPTION 'takween_scope_in_use'
      USING ERRCODE = '55000',
            HINT = 'Another role carries the scope takween; change it on the roles page first.';
  END IF;
END;
$$;

-- ===========================================================================
-- 1. The role «تكوين» and its grants
-- ===========================================================================
DELETE FROM public.role_permissions WHERE role_key = 'takween';
DELETE FROM public.roles WHERE key = 'takween' AND NOT is_system;

-- ===========================================================================
-- 2. select_entry_exit_logs: the 0145 policy, verbatim
-- ===========================================================================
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
    ELSE false
  END
);
COMMENT ON POLICY select_entry_exit_logs ON public.entry_exit_logs IS
  '0127: was a role-name test (latest 0098); now permission key movements.read. Same result for every legacy role while the roles system is inactive. 0145: the 0127 definition restored verbatim after 0143.';

-- ===========================================================================
-- 3. can_access_movement: the 0127 function, verbatim
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.can_access_movement(p_movement_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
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
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_movement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_movement(uuid) TO authenticated;

COMMENT ON FUNCTION public.can_access_movement(uuid) IS
  'True when the caller may read this movement: its own foreman, admin, '
  'monitor, or any workshop role (read access to both contexts since '
  'migration 0098). Mirrors the select_entry_exit_logs policy for the movement '
  'detail and photo paths.';

-- ===========================================================================
-- 4. The catalogue row and the two scope checks of 0126
-- ===========================================================================
UPDATE public.permissions
SET scopes = ARRAY['own', 'site', 'workshop', 'companies', 'all'],
    description_ar = 'قراءة الحركات والزيارات وصورها وتغييرات السائق. الحركات التي سجلها المستخدم تظهر له دائما.',
    description_en = 'Read movements, visits, their photos and driver changes. A user always sees the movements he recorded.'
WHERE key = 'movements.read';

ALTER TABLE public.permissions
  DROP CONSTRAINT IF EXISTS permissions_scopes_shape;
ALTER TABLE public.permissions
  ADD CONSTRAINT permissions_scopes_shape CHECK (
    (scoped AND scopes IS NOT NULL AND cardinality(scopes) > 0
      AND scopes <@ ARRAY['all', 'site', 'workshop', 'companies', 'own']::text[])
    OR (NOT scoped AND scopes IS NULL)
  );

ALTER TABLE public.role_permissions
  DROP CONSTRAINT IF EXISTS role_permissions_scope_check;
ALTER TABLE public.role_permissions
  ADD CONSTRAINT role_permissions_scope_check
    CHECK (scope IN ('all', 'site', 'workshop', 'companies', 'own'));

COMMENT ON COLUMN public.permissions.scopes IS
  'Accepted scopes of a scoped key (all, site, workshop, companies, own); NULL for an unscoped key.';

NOTIFY pgrst, 'reload schema';
