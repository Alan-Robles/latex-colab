import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DialogProvider } from './components/Dialog';
import { AppErrorBoundary } from './components/insert/ErrorBoundary';
import { LoginScreen, SetupScreen } from './components/LoginScreen';
import { ProjectList } from './components/ProjectList';
import { Workspace } from './components/Workspace';
import { acceptInvite, createProjectRecord, inviteInfo, myRole, ROLE_LABEL, type Role } from './lib/api';
import { AuthProvider, useAuth } from './lib/auth';
import type { LocalUser, ProjectSession } from './lib/collab';
import { initEngine } from './lib/compiler';
import { acquireSession, releaseSession } from './lib/sessions';
import { AUTH_DISABLED, SUPABASE_CONFIGURED } from './lib/supabase';
import type { Project } from './lib/types';

// Rutas: "#/" mis proyectos · "#/p/<id>" un proyecto · "#/invite/<token>" una invitación.
type Route = { kind: 'list' } | { kind: 'project'; id: string } | { kind: 'invite'; token: string };

function parseHash(): Route {
  const p = /^#\/p\/([\w-]+)/.exec(window.location.hash);
  if (p) return { kind: 'project', id: p[1] };
  const i = /^#\/invite\/([\w-]+)/.exec(window.location.hash);
  if (i) return { kind: 'invite', token: i[1] };
  return { kind: 'list' };
}

const go = (id: string | null) => {
  window.location.hash = id ? `#/p/${id}` : '#/';
};

export default function App() {
  if (!SUPABASE_CONFIGURED && !AUTH_DISABLED) return <SetupScreen />;
  return (
    <AppErrorBoundary>
      <DialogProvider>
        <AuthProvider>
          <Root />
        </AuthProvider>
      </DialogProvider>
    </AppErrorBoundary>
  );
}

function Root() {
  const { state } = useAuth();
  const [route, setRoute] = useState<Route>(parseHash);

  useEffect(() => {
    // Empieza a cargar el motor LaTeX en segundo plano desde el inicio.
    initEngine().catch(() => undefined);
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (state.status === 'loading') return <Centered text="Cargando…" />;
  if (state.status === 'signedOut') {
    return (
      <LoginScreen
        reason={
          route.kind === 'invite'
            ? 'Te invitaron a un proyecto. Inicia sesión para unirte.'
            : route.kind === 'project'
              ? 'Inicia sesión para abrir este proyecto.'
              : undefined
        }
      />
    );
  }

  const { userId, user } = state;

  const create = async (project: Project) => {
    if (!AUTH_DISABLED) await createProjectRecord(project.id, project.name);
    const s = acquireSession(project.id, user);
    try {
      await s.initFrom(project);
    } finally {
      releaseSession(project.id);
    }
    go(project.id);
  };

  if (route.kind === 'invite') return <InviteRoute key={route.token} token={route.token} />;
  if (route.kind === 'project') return <ProjectRoute key={route.id} id={route.id} userId={userId} user={user} />;
  return <ProjectList onOpen={go} onCreate={create} />;
}

function Centered({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="project-list">
      <p>{text}</p>
      {children}
      <button className="btn" onClick={() => go(null)}>
        ← Mis proyectos
      </button>
    </div>
  );
}

function InviteRoute({ token }: { token: string }) {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof inviteInfo>> | 'loading'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    inviteInfo(token).then(setInfo, (err) => setError(err instanceof Error ? err.message : String(err)));
  }, [token]);

  if (error) return <Centered text={`No se pudo abrir la invitación: ${error}`} />;
  if (info === 'loading') return <Centered text="Revisando la invitación…" />;
  if (!info || !info.valid) return <Centered text="Esta invitación no existe, caducó o fue revocada. Pide un enlace nuevo." />;

  const accept = async () => {
    setBusy(true);
    try {
      const pid = await acceptInvite(token);
      go(pid);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="project-list">
      <header>
        <h1>
          <span className="logo">∫</span> LaTeX Colab
        </h1>
        <p>
          Te invitaron a <strong>{info.project_name}</strong> como <strong>{ROLE_LABEL[info.role].toLowerCase()}</strong>.
        </p>
      </header>
      <div className="actions">
        <button className="btn btn-primary" disabled={busy} onClick={() => void accept()}>
          Unirme al proyecto
        </button>
        <button className="btn" onClick={() => go(null)}>
          Ahora no
        </button>
      </div>
    </div>
  );
}

function ProjectRoute({ id, userId, user }: { id: string; userId: string; user: LocalUser }) {
  const userRef = useRef(user);
  const [role, setRole] = useState<Role | null | 'loading'>(AUTH_DISABLED ? 'owner' : 'loading');
  const [roleError, setRoleError] = useState<string | null>(null);
  const [session, setSession] = useState<ProjectSession | null>(null);
  const [ready, setReady] = useState(false);

  // 1) ¿Tengo acceso? (el servidor lo vuelve a comprobar al conectar)
  useEffect(() => {
    if (AUTH_DISABLED) return;
    myRole(id).then(setRole, (err) => setRoleError(err instanceof Error ? err.message : String(err)));
  }, [id]);

  // 2) Conexión al documento colaborativo.
  const allowed = role !== 'loading' && role !== null;
  useEffect(() => {
    if (!allowed) return;
    const s = acquireSession(id, userRef.current);
    let cancelled = false;
    setSession(s);
    s.ready.then(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
      releaseSession(id);
    };
  }, [id, allowed]);

  useEffect(() => {
    userRef.current = user;
    session?.setUser(user);
  }, [session, user]);

  if (roleError) return <Centered text={`No se pudo comprobar tu acceso: ${roleError}`} />;
  if (role === 'loading') return <Centered text="Comprobando acceso…" />;
  if (role === null) return <Centered text="No tienes acceso a este proyecto. Pide a su dueño un enlace de invitación." />;
  if (!session || !ready) return <Centered text="Conectando con el proyecto…" />;
  return <LoadedProject session={session} userId={userId} user={user} role={role} />;
}

function LoadedProject({ session, userId, user, role }: { session: ProjectSession; userId: string; user: LocalUser; role: Role }) {
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  if (snap.files.length === 0 && snap.folders.length === 0) {
    return <Centered text="Este proyecto está vacío o todavía no se ha subido su contenido." />;
  }
  return <Workspace session={session} userId={userId} user={user} role={role} onExit={() => go(null)} />;
}
