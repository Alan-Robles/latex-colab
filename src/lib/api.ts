import { accessToken, supabase } from './supabase';
import { syncBaseUrl } from './collab';

// Acceso a Supabase (cuentas, proyectos, miembros, invitaciones). La seguridad la imponen
// las políticas RLS de supabase/schema.sql; aquí solo se llaman.

export type Role = 'owner' | 'editor' | 'viewer';

export const ROLE_LABEL: Record<Role, string> = { owner: 'Dueño', editor: 'Editor', viewer: 'Lector' };

export interface ProjectRow {
  id: string;
  name: string;
  role: Role;
  updated_at: string;
}

export interface Member {
  user_id: string;
  role: Role;
  name: string;
}

export interface Invite {
  token: string;
  role: Role;
  created_at: string;
  expires_at: string;
}

function db() {
  if (!supabase) throw new Error('Supabase no está configurado');
  return supabase;
}

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}

export async function getProfileName(userId: string): Promise<string | null> {
  const data = check(await db().from('profiles').select('name').eq('id', userId).maybeSingle());
  return (data as { name: string } | null)?.name ?? null;
}

export async function setProfileName(userId: string, name: string) {
  check(await db().from('profiles').update({ name }).eq('id', userId));
}

export async function listMyProjects(userId: string): Promise<ProjectRow[]> {
  const data = check(
    await db().from('project_members').select('role, projects(id, name, updated_at)').eq('user_id', userId),
  ) as unknown as { role: Role; projects: { id: string; name: string; updated_at: string } | null }[];
  return data
    .filter((r) => r.projects)
    .map((r) => ({ id: r.projects!.id, name: r.projects!.name, updated_at: r.projects!.updated_at, role: r.role }))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function createProjectRecord(id: string, name: string) {
  check(await db().rpc('create_project', { p_id: id, p_name: name }));
}

export async function myRole(projectId: string): Promise<Role | null> {
  return check(await db().rpc('project_role_of', { pid: projectId })) as Role | null;
}

export async function renameProjectRecord(id: string, name: string) {
  check(await db().from('projects').update({ name, updated_at: new Date().toISOString() }).eq('id', id));
}

export async function listMembers(projectId: string): Promise<Member[]> {
  const data = check(
    await db().from('project_members').select('user_id, role, profiles(name)').eq('project_id', projectId),
  ) as unknown as { user_id: string; role: Role; profiles: { name: string } | null }[];
  const order: Record<Role, number> = { owner: 0, editor: 1, viewer: 2 };
  return data
    .map((m) => ({ user_id: m.user_id, role: m.role, name: m.profiles?.name ?? '—' }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name, 'es'));
}

export async function setMemberRole(projectId: string, userId: string, role: Role) {
  check(await db().from('project_members').update({ role }).eq('project_id', projectId).eq('user_id', userId));
}

export async function removeMember(projectId: string, userId: string) {
  check(await db().from('project_members').delete().eq('project_id', projectId).eq('user_id', userId));
}

export async function listInvites(projectId: string): Promise<Invite[]> {
  return check(
    await db()
      .from('project_invites')
      .select('token, role, created_at, expires_at')
      .eq('project_id', projectId)
      .eq('revoked', false)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }),
  ) as Invite[];
}

export async function createInvite(projectId: string, userId: string, role: Exclude<Role, 'owner'>): Promise<string> {
  const data = check(
    await db().from('project_invites').insert({ project_id: projectId, role, created_by: userId }).select('token').single(),
  ) as { token: string };
  return data.token;
}

export async function revokeInvite(token: string) {
  check(await db().from('project_invites').update({ revoked: true }).eq('token', token));
}

export async function inviteInfo(token: string): Promise<{ project_id: string; project_name: string; role: Role; valid: boolean } | null> {
  const data = check(await db().rpc('invite_info', { p_token: token })) as
    | { project_id: string; project_name: string; role: Role; valid: boolean }[]
    | null;
  return data?.[0] ?? null;
}

export async function acceptInvite(token: string): Promise<string> {
  return check(await db().rpc('accept_invite', { p_token: token })) as string;
}

/** Borra el contenido (Cloudflare) y luego el registro (Supabase). Solo el dueño. */
export async function deleteProject(projectId: string) {
  const token = await accessToken();
  const res = await fetch(`${syncBaseUrl(projectId)}?purge`, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok && res.status !== 404) throw new Error((await res.text()) || `No se pudo borrar (${res.status})`);
  check(await db().from('projects').delete().eq('id', projectId));
}

export function inviteLink(token: string) {
  return `${window.location.origin}${window.location.pathname}#/invite/${token}`;
}
