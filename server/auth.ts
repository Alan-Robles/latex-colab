import type { Env } from './index';

export type Role = 'owner' | 'editor' | 'viewer';

export type AuthResult = { ok: true; role: Role } | { ok: false; status: number; message: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TTL_MS = 60_000;
const cache = new Map<string, { role: Role | null; until: number }>();

/**
 * Pregunta a Supabase qué rol tiene el dueño del token en el proyecto.
 * Supabase valida el token (firma y caducidad) al ejecutar la función con él; la función
 * `project_role_of` (ver supabase/schema.sql) devuelve null si no es miembro.
 * Los accesos concedidos se guardan 60 s para no consultar en cada reconexión.
 */
export async function authorize(env: Env, projectId: string, token: string | null): Promise<AuthResult> {
  if (env.AUTH_DISABLED === 'true') return { ok: true, role: 'owner' };
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return { ok: false, status: 500, message: 'Servidor sin configurar: faltan SUPABASE_URL y SUPABASE_ANON_KEY' };
  }
  if (!UUID.test(projectId)) return { ok: false, status: 400, message: 'Proyecto no válido' };
  if (!token) return { ok: false, status: 401, message: 'Inicia sesión' };

  const key = `${projectId}:${token}`;
  const hit = cache.get(key);
  let role: Role | null;
  if (hit && hit.until > Date.now()) {
    role = hit.role;
  } else {
    const res = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/project_role_of`, {
      method: 'POST',
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ pid: projectId }),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, status: 401, message: 'Sesión no válida o caducada' };
    if (!res.ok) return { ok: false, status: 502, message: `Supabase respondió ${res.status}` };
    role = (await res.json()) as Role | null;
    // Solo se recuerdan los accesos concedidos: quien acaba de aceptar una invitación entra
    // de inmediato. (Si a alguien le quitan el acceso, lo pierde al reconectar o en ≤60 s.)
    if (role) {
      if (cache.size > 5000) cache.clear();
      cache.set(key, { role, until: Date.now() + TTL_MS });
    }
  }
  if (!role) return { ok: false, status: 403, message: 'No tienes acceso a este proyecto' };
  return { ok: true, role };
}
