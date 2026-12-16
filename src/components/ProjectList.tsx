import { useCallback, useEffect, useRef, useState } from 'react';
import { deleteProject, listMyProjects, removeMember, ROLE_LABEL, type ProjectRow } from '../lib/api';
import { useAuth } from '../lib/auth';
import { blankProject, importZip, newId, sampleProject } from '../lib/projects';
import { forgetRecent, listRecent } from '../lib/recent';
import { deleteProject as deleteLocalProject, listProjects, loadProject } from '../lib/storage';
import { AUTH_DISABLED } from '../lib/supabase';
import type { Project, ProjectMeta } from '../lib/types';
import { useDialog } from './Dialog';

interface Props {
  onOpen: (id: string) => void;
  /** Crea un proyecto colaborativo a partir de `project` y lo abre. */
  onCreate: (project: Project) => Promise<void>;
}

const fmtDate = (t: string | number) => new Date(t).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });

/** Acepta un enlace de invitación o de proyecto. */
function parseLink(raw: string): string | null {
  const invite = /#\/invite\/([\w-]+)/.exec(raw);
  if (invite) return `#/invite/${invite[1]}`;
  const project = /#\/p\/([\w-]+)/.exec(raw);
  return project ? `#/p/${project[1]}` : null;
}

export function ProjectList({ onOpen, onCreate }: Props) {
  const dialog = useDialog();
  const { state, signOut, rename } = useAuth();
  const userId = state.status === 'signedIn' ? state.userId : '';
  const userName = state.status === 'signedIn' ? state.user.name : '';
  const [projects, setProjects] = useState<ProjectRow[] | null>(null);
  const [locals, setLocals] = useState<ProjectMeta[]>([]);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setLoadError(null);
      if (AUTH_DISABLED) {
        const recent = await listRecent();
        setProjects(recent.map((r) => ({ id: r.id, name: r.name, role: 'owner', updated_at: new Date(r.openedAt).toISOString() })));
      } else {
        setProjects(await listMyProjects(userId));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setProjects([]);
    }
    setLocals(await listProjects());
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      await dialog.confirm({ title: 'Algo salió mal', message: err instanceof Error ? err.message : String(err), confirm: 'Entendido' });
    } finally {
      setBusy(false);
    }
  };

  const onNew = async () => {
    const name = await dialog.prompt({ title: 'Nuevo proyecto', label: 'Nombre', initial: 'Reto MA2004B', confirm: 'Crear' });
    if (name?.trim()) await run(() => onCreate(blankProject(name.trim())));
  };

  const onJoin = () => {
    const route = parseLink(link);
    if (route) window.location.hash = route;
    else void dialog.confirm({ title: 'Enlace no válido', message: 'Pega el enlace de invitación que te compartió tu equipo.', confirm: 'Entendido' });
  };

  const onMigrate = async (meta: ProjectMeta) => {
    const ok = await dialog.confirm({
      title: 'Hacer colaborativo',
      message: `"${meta.name}" se subirá al servidor para que tu equipo pueda editarlo, y se quitará de la lista local.`,
      confirm: 'Subir',
    });
    if (!ok) return;
    await run(async () => {
      const p = await loadProject(meta.id);
      if (!p) throw new Error('No se encontró el proyecto local.');
      await onCreate({ ...p, id: newId() });
      await deleteLocalProject(meta.id);
    });
  };

  const onRemove = async (p: ProjectRow) => {
    if (AUTH_DISABLED) {
      await forgetRecent(p.id);
      return refresh();
    }
    const owner = p.role === 'owner';
    const ok = await dialog.confirm({
      title: owner ? 'Borrar proyecto' : 'Salir del proyecto',
      message: owner
        ? `¿Borrar "${p.name}" para TODO el equipo? Se eliminan todos sus archivos y no se puede deshacer.`
        : `¿Salir de "${p.name}"? Dejarás de verlo hasta que te vuelvan a invitar.`,
      confirm: owner ? 'Borrar para todos' : 'Salir',
      danger: true,
    });
    if (!ok) return;
    await run(async () => {
      if (owner) await deleteProject(p.id);
      else await removeMember(p.id, userId);
      await refresh();
    });
  };

  const onRename = async () => {
    const name = await dialog.prompt({ title: 'Tu nombre', label: 'Así te verá tu equipo', initial: userName, confirm: 'Guardar' });
    if (name?.trim()) await run(() => rename(name.trim()));
  };

  const onSignOut = async () => {
    const ok = await dialog.confirm({
      title: 'Cerrar sesión',
      message: 'Se borrarán de este navegador las copias locales de tus proyectos (siguen guardados en el servidor).',
      confirm: 'Cerrar sesión',
    });
    if (ok) await run(signOut);
  };

  return (
    <div className="project-list">
      <header>
        <h1>
          <span className="logo">∫</span> LaTeX Colab
        </h1>
        <p>
          Hola, <strong>{userName}</strong>
          {state.status === 'signedIn' && state.email ? ` (${state.email})` : ''} ·{' '}
          <button className="link-btn" onClick={onRename}>
            cambiar nombre
          </button>{' '}
          ·{' '}
          <button className="link-btn" onClick={onSignOut}>
            cerrar sesión
          </button>
        </p>
      </header>

      <div className="actions">
        <button className="btn btn-primary" onClick={onNew} disabled={busy}>
          ＋ Nuevo proyecto
        </button>
        <button className="btn" onClick={() => run(async () => onCreate(await sampleProject()))} disabled={busy}>
          Proyecto de ejemplo
        </button>
        <button className="btn" onClick={() => zipRef.current?.click()} disabled={busy}>
          Importar .zip (Overleaf / Prism)
        </button>
        <input
          ref={zipRef}
          type="file"
          accept=".zip"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void run(async () => onCreate(await importZip(f)));
          }}
        />
      </div>

      <form
        className="join-row"
        onSubmit={(e) => {
          e.preventDefault();
          onJoin();
        }}
      >
        <input placeholder="Pega aquí un enlace de invitación de tu equipo" value={link} onChange={(e) => setLink(e.target.value)} />
        <button className="btn" type="submit" disabled={!link.trim()}>
          Unirme
        </button>
      </form>

      <h2>Mis proyectos</h2>
      {loadError && <p className="error-text">No se pudieron cargar tus proyectos: {loadError}</p>}
      {projects === null ? null : projects.length === 0 ? (
        <div className="empty-list">Aún no tienes proyectos. Crea uno o pide a tu equipo un enlace de invitación.</div>
      ) : (
        <ul className="projects">
          {projects.map((p) => (
            <li key={p.id} onClick={() => onOpen(p.id)}>
              <span className="p-name">{p.name}</span>
              {!AUTH_DISABLED && <span className={`role-badge role-${p.role}`}>{ROLE_LABEL[p.role]}</span>}
              <span className="p-date">{fmtDate(p.updated_at)}</span>
              <button
                className="btn ghost danger-text"
                onClick={(e) => {
                  e.stopPropagation();
                  void onRemove(p);
                }}
              >
                {AUTH_DISABLED ? 'Quitar' : p.role === 'owner' ? 'Borrar' : 'Salir'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {locals.length > 0 && (
        <>
          <h2>Solo en este navegador (fase 1)</h2>
          <ul className="projects">
            {locals.map((p) => (
              <li key={p.id} className="no-click">
                <span className="p-name">{p.name}</span>
                <span className="p-date">Modificado {fmtDate(p.updatedAt)}</span>
                <button className="btn" onClick={() => void onMigrate(p)} disabled={busy}>
                  Hacer colaborativo
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
