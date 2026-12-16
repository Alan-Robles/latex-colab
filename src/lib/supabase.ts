import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Configuración en .env.local (ver .env.example):
//   VITE_SUPABASE_URL=https://xxxx.supabase.co
//   VITE_SUPABASE_ANON_KEY=...
// Sin estas variables y con VITE_AUTH_DISABLED=true, la app funciona sin cuentas (solo desarrollo).
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const AUTH_DISABLED = import.meta.env.VITE_AUTH_DISABLED === 'true';
export const SUPABASE_CONFIGURED = Boolean(url && key);

export const supabase: SupabaseClient | null = SUPABASE_CONFIGURED
  ? createClient(url!, key!, {
      auth: {
        // PKCE devuelve ?code=… (no usa el #, que es nuestra ruta interna).
        flowType: 'pkce',
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : null;

/** Token de acceso actual (se renueva solo). */
export async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Proveedores de inicio de sesión activos en el proyecto de Supabase. */
export async function enabledProviders(): Promise<{ google: boolean; email: boolean }> {
  if (!url || !key) return { google: false, email: false };
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/settings`, { headers: { apikey: key } });
    const data = (await res.json()) as { external?: Record<string, boolean> };
    return { google: Boolean(data.external?.google), email: data.external?.email !== false };
  } catch {
    return { google: true, email: true };
  }
}
