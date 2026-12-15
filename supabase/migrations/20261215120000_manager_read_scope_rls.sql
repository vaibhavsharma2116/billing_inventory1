-- Allow all manager roles (including BDE) to read team user_roles and downline manager_assignments
DROP POLICY IF EXISTS "read own roles" ON public.user_roles;
CREATE POLICY "read own roles" ON public.user_roles FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR public.has_role(auth.uid(), 'super_admin')
  OR public.has_role(auth.uid(), 'hr')
  OR public.has_role(auth.uid(), 'office_manager')
  OR public.is_manager_role(auth.uid())
);

DROP POLICY IF EXISTS "managers read own assignments" ON public.manager_assignments;
CREATE POLICY "managers read own assignments" ON public.manager_assignments FOR SELECT TO authenticated
USING (
  manager_id = auth.uid()
  OR (
    public.is_manager_role(auth.uid())
    AND manager_id IN (SELECT user_id FROM public.manager_scope_users(auth.uid()))
  )
);

