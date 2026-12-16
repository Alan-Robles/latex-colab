import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { getProfileName, setProfileName } from './api';
import { clearLocalData, colorFor, getLocalUser, setLocalUser, type LocalUser } from './collab';
import { AUTH_DISABLED, supabase } from './supabase';

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; userId: string; email: string | null; user: LocalUser };

interface AuthApi {
  state: AuthState;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  rename: (name: string) => Promise<void>;
}

const Ctx = createContext<AuthApi | null>(null);

export function useAuth(): AuthApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth fuera de AuthProvider');
  return v;
}

/** Vuelve a la misma pantalla (p. ej. una invitación) después de iniciar sesión. */
const returnUrl = () => `${window.location.origin}${window.location.pathname}${window.location.hash}`;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    if (!AUTH_DISABLED) return { status: 'loading' };
    const u = getLocalUser();
    return u ? { status: 'signedIn', userId: 'local', email: null, user: u } : { status: 'signedOut' };
  });

  useEffect(() => {
    if (AUTH_DISABLED || !supabase) return;
    let current: string | null = null;
    const client = supabase;
    const apply = async (session: Session | null) => {
      if (!session) {
        current = null;
        setState({ status: 'signedOut' });
        return;
      }
      if (current === session.user.id) return;
      current = session.user.id;
      const meta = session.user.user_metadata as { full_name?: string; name?: string };
      let name = meta.full_name || meta.name || session.user.email?.split('@')[0] || 'Sin nombre';
      try {
        name = (await getProfileName(session.user.id)) ?? name;
      } catch {
        // Sin perfil todavía: usamos el nombre de la cuenta.
      }
      setState({
        status: 'signedIn',
        userId: session.user.id,
        email: session.user.email ?? null,
        user: { name, color: colorFor(session.user.id) },
      });
      // Quita el ?code=… que deja el inicio de sesión, conservando la ruta (#/…).
      if (window.location.search.includes('code=')) {
        history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
      }
    };
    client.auth.getSession().then(({ data }) => apply(data.session));
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      // No llamar a Supabase dentro del callback (puede bloquearse): se difiere.
      setTimeout(() => void apply(session), 0);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const { error } = await supabase!.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnUrl() } });
    if (error) throw new Error(error.message);
  }, []);

  const signInWithEmail = useCallback(async (email: string) => {
    const { error } = await supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: returnUrl() } });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    await clearLocalData();
    if (AUTH_DISABLED) {
      localStorage.removeItem('latex-colab:user');
      setState({ status: 'signedOut' });
      return;
    }
    await supabase!.auth.signOut();
  }, []);

  const rename = useCallback(
    async (name: string) => {
      if (state.status !== 'signedIn') return;
      if (AUTH_DISABLED) {
        const u = setLocalUser(name);
        setState({ ...state, user: u });
        return;
      }
      await setProfileName(state.userId, name);
      setState({ ...state, user: { ...state.user, name } });
    },
    [state],
  );

  return <Ctx.Provider value={{ state, signInWithGoogle, signInWithEmail, signOut, rename }}>{children}</Ctx.Provider>;
}

/** Solo en modo sin cuentas (desarrollo): "iniciar sesión" es escribir un nombre. */
export function useLocalSignIn() {
  return (name: string) => {
    setLocalUser(name);
    window.location.reload();
  };
}
