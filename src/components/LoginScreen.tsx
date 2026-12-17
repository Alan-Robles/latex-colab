import { useEffect, useState } from 'react';
import { useAuth, useLocalSignIn } from '../lib/auth';
import { AUTH_DISABLED, enabledProviders } from '../lib/supabase';

/** Traduce los errores más comunes de Supabase Auth. */
function friendlyError(message: string): string {
  if (/rate limit|too many|429/i.test(message)) {
    return 'Se alcanzó el límite de correos de inicio de sesión (Supabase envía pocos por hora sin un servidor de correo propio). Espera un rato o entra con Google.';
  }
  if (/provider is not enabled|unsupported provider/i.test(message)) {
    return 'El inicio de sesión con Google no está activado en Supabase.';
  }
  return message;
}

export function LoginScreen({ reason }: { reason?: string }) {
  const { signInWithGoogle, signInWithEmail } = useAuth();
  const localSignIn = useLocalSignIn();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(false);

  useEffect(() => {
    if (!AUTH_DISABLED) enabledProviders().then((p) => setGoogle(p.google));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(friendlyError(err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="project-list login">
      <header>
        <h1>
          <span className="logo">∫</span> LaTeX Colab
        </h1>
        <p>{reason ?? 'Editor LaTeX colaborativo para tu equipo. Inicia sesión para ver tus proyectos.'}</p>
      </header>

      {AUTH_DISABLED ? (
        <form
          className="join-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim()) localSignIn(email.trim());
          }}
        >
          <input autoFocus placeholder="Tu nombre (modo de desarrollo, sin cuentas)" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-primary" type="submit" disabled={!email.trim()}>
            Continuar
          </button>
        </form>
      ) : sent ? (
        <div className="login-card">
          <strong>Revisa tu correo</strong>
          <p>
            Te enviamos un enlace a <code>{email}</code>. Ábrelo en este mismo navegador para entrar.
          </p>
          <button className="link-btn" onClick={() => setSent(false)}>
            Usar otro correo
          </button>
        </div>
      ) : (
        <div className="login-card">
          {google && (
          <button className="btn google-btn" disabled={busy} onClick={() => run(signInWithGoogle)}>
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
              <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
            </svg>
            Continuar con Google
          </button>
          )}
          <div className="login-sep">{google ? 'o con un enlace a tu correo' : 'Entra con un enlace a tu correo'}</div>
          <form
            className="join-row"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await signInWithEmail(email.trim());
                setSent(true);
              });
            }}
          >
            <input type="email" required placeholder="tu.correo@tec.mx" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn" type="submit" disabled={busy || !email.trim()}>
              Enviar enlace
            </button>
          </form>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
      <p className="login-legal">
        Al entrar aceptas que guardemos tu nombre, tu correo y tus proyectos para que funcione la app.{' '}
        <a href="/privacidad.html">Política de privacidad</a>
      </p>
    </div>
  );
}

export function SetupScreen() {
  return (
    <div className="project-list">
      <header>
        <h1>
          <span className="logo">∫</span> LaTeX Colab
        </h1>
        <p>Falta configurar Supabase (inicio de sesión).</p>
      </header>
      <div className="login-card">
        <p>
          Crea <code>.env.local</code> en la carpeta del proyecto con los datos de tu proyecto de Supabase (ver{' '}
          <code>README.md</code>) y reinicia <code>npm run dev</code>:
        </p>
        <pre className="raw-log">{`VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=tu-clave-publica`}</pre>
        <p>
          Para probar sin cuentas: <code>VITE_AUTH_DISABLED=true</code> (y <code>AUTH_DISABLED=true</code> en{' '}
          <code>.dev.vars</code> del servidor).
        </p>
      </div>
    </div>
  );
}
