-- LaTeX Colab · esquema de Supabase (fase 3: cuentas, miembros, invitaciones)
-- Cómo aplicarlo: Supabase → SQL Editor → pega todo este archivo → Run.
-- Es idempotente en lo posible; si ya existe algo, revisa los errores antes de reintentar.
--
-- Modelo:
--   profiles          nombre visible de cada usuario (se crea solo al registrarse)
--   projects          un registro por proyecto (el contenido vive en Cloudflare)
--   project_members   quién tiene acceso y con qué rol: owner | editor | viewer
--   project_invites   enlaces de invitación (caducan a los 7 días, revocables)
--
-- Toda la seguridad está en las políticas RLS y en funciones SECURITY DEFINER pequeñas.

-- ---------------------------------------------------------------------------
-- Perfiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, name)
  values (
    new.id,
    left(coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      split_part(new.email, '@', 1)
    ), 60)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Proyectos y miembros
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.project_role as enum ('owner', 'editor', 'viewer');
exception when duplicate_object then null; end $$;

create table if not exists public.projects (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 120),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.projects enable row level security;

create table if not exists public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.project_role not null,
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
alter table public.project_members enable row level security;
create index if not exists project_members_user_idx on public.project_members (user_id);

create table if not exists public.project_invites (
  token uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  role public.project_role not null check (role <> 'owner'),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked boolean not null default false
);
alter table public.project_invites enable row level security;

-- Rol del usuario actual en un proyecto (null si no es miembro).
-- SECURITY DEFINER evita la recursión de RLS al consultar project_members desde sus políticas.
-- También la usa el servidor de Cloudflare para autorizar cada conexión.
create or replace function public.project_role_of(pid uuid)
returns public.project_role
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.project_members where project_id = pid and user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Políticas RLS
-- ---------------------------------------------------------------------------
drop policy if exists "perfil: ver el propio y el de compañeros" on public.profiles;
create policy "perfil: ver el propio y el de compañeros" on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1 from public.project_members m
      where m.user_id = profiles.id and public.project_role_of(m.project_id) is not null
    )
  );

drop policy if exists "perfil: editar el propio" on public.profiles;
create policy "perfil: editar el propio" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "proyecto: ver si eres miembro" on public.projects;
create policy "proyecto: ver si eres miembro" on public.projects
  for select to authenticated
  using (public.project_role_of(id) is not null);

drop policy if exists "proyecto: renombrar si eres dueño o editor" on public.projects;
create policy "proyecto: renombrar si eres dueño o editor" on public.projects
  for update to authenticated
  using (public.project_role_of(id) in ('owner', 'editor'))
  with check (public.project_role_of(id) in ('owner', 'editor'));

drop policy if exists "proyecto: borrar si eres dueño" on public.projects;
create policy "proyecto: borrar si eres dueño" on public.projects
  for delete to authenticated
  using (public.project_role_of(id) = 'owner');
-- (Crear proyectos: solo con la función create_project.)

drop policy if exists "miembros: ver los de tus proyectos" on public.project_members;
create policy "miembros: ver los de tus proyectos" on public.project_members
  for select to authenticated
  using (public.project_role_of(project_id) is not null);

drop policy if exists "miembros: el dueño cambia roles de otros" on public.project_members;
create policy "miembros: el dueño cambia roles de otros" on public.project_members
  for update to authenticated
  using (public.project_role_of(project_id) = 'owner' and user_id <> (select auth.uid()))
  with check (role <> 'owner');

drop policy if exists "miembros: el dueño quita a otros; cualquiera puede salirse" on public.project_members;
create policy "miembros: el dueño quita a otros; cualquiera puede salirse" on public.project_members
  for delete to authenticated
  using (
    (public.project_role_of(project_id) = 'owner' and user_id <> (select auth.uid()))
    or (user_id = (select auth.uid()) and role <> 'owner')
  );

drop policy if exists "invitaciones: el dueño las ve" on public.project_invites;
create policy "invitaciones: el dueño las ve" on public.project_invites
  for select to authenticated
  using (public.project_role_of(project_id) = 'owner');

drop policy if exists "invitaciones: el dueño las crea" on public.project_invites;
create policy "invitaciones: el dueño las crea" on public.project_invites
  for insert to authenticated
  with check (public.project_role_of(project_id) = 'owner' and created_by = (select auth.uid()));

drop policy if exists "invitaciones: el dueño las revoca" on public.project_invites;
create policy "invitaciones: el dueño las revoca" on public.project_invites
  for update to authenticated
  using (public.project_role_of(project_id) = 'owner')
  with check (public.project_role_of(project_id) = 'owner');

-- ---------------------------------------------------------------------------
-- Funciones que usa la app
-- ---------------------------------------------------------------------------

-- Crea un proyecto y te hace su dueño (en una sola transacción).
create or replace function public.create_project(p_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para crear proyectos';
  end if;
  insert into public.projects (id, name, created_by) values (p_id, p_name, auth.uid());
  insert into public.project_members (project_id, user_id, role) values (p_id, auth.uid(), 'owner');
end;
$$;

-- Datos de una invitación (para mostrar "Te invitaron a X como editor").
create or replace function public.invite_info(p_token uuid)
returns table (project_id uuid, project_name text, role public.project_role, valid boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name, i.role, (not i.revoked and i.expires_at > now())
  from public.project_invites i
  join public.projects p on p.id = i.project_id
  where i.token = p_token;
$$;

-- Acepta una invitación. Si ya eras miembro, conserva el rol más alto.
create or replace function public.accept_invite(p_token uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.project_invites;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para aceptar la invitación';
  end if;
  select * into inv from public.project_invites
  where token = p_token and not revoked and expires_at > now();
  if not found then
    raise exception 'La invitación no existe, caducó o fue revocada';
  end if;
  insert into public.project_members (project_id, user_id, role)
  values (inv.project_id, auth.uid(), inv.role)
  on conflict (project_id, user_id) do update
    set role = case
      when public.project_members.role = 'owner' then 'owner'::public.project_role
      when excluded.role = 'editor' then 'editor'::public.project_role
      else public.project_members.role
    end;
  return inv.project_id;
end;
$$;

-- Solo usuarios con sesión pueden llamar a las funciones.
revoke execute on function public.project_role_of(uuid) from public, anon;
revoke execute on function public.create_project(uuid, text) from public, anon;
revoke execute on function public.invite_info(uuid) from public, anon;
revoke execute on function public.accept_invite(uuid) from public, anon;
grant execute on function public.project_role_of(uuid) to authenticated;
grant execute on function public.create_project(uuid, text) to authenticated;
grant execute on function public.invite_info(uuid) to authenticated;
grant execute on function public.accept_invite(uuid) to authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Permisos de tabla para usuarios con sesión (las políticas RLS de arriba deciden qué filas).
-- Los proyectos nuevos de Supabase ya no los conceden automáticamente.
-- ---------------------------------------------------------------------------
grant usage on schema public to authenticated;
grant usage on type public.project_role to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update, delete on public.projects to authenticated;
grant select, update, delete on public.project_members to authenticated;
grant select, insert, update on public.project_invites to authenticated;
