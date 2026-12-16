-- Parche para proyectos donde ya se ejecutó schema.sql antes de agregar los permisos.
grant usage on schema public to authenticated;
grant usage on type public.project_role to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update, delete on public.projects to authenticated;
grant select, update, delete on public.project_members to authenticated;
grant select, insert, update on public.project_invites to authenticated;
