import { ProjectSession, type LocalUser } from './collab';

// Caché de sesiones abiertas con conteo de referencias: evita abrir dos conexiones al
// mismo proyecto (React en modo estricto monta los efectos dos veces) y permite crear
// un proyecto y abrirlo sin reconectar.
const cache = new Map<string, { session: ProjectSession; refs: number; timer?: ReturnType<typeof setTimeout> }>();

export function acquireSession(id: string, user: LocalUser): ProjectSession {
  let entry = cache.get(id);
  if (!entry) {
    entry = { session: new ProjectSession(id, user), refs: 0 };
    cache.set(id, entry);
  }
  clearTimeout(entry.timer);
  entry.refs++;
  return entry.session;
}

export function releaseSession(id: string) {
  const entry = cache.get(id);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    entry.timer = setTimeout(() => {
      // Da tiempo a que se envíen los últimos cambios antes de cerrar la conexión.
      entry.session.destroy();
      cache.delete(id);
    }, 5000);
  }
}

if (import.meta.env.DEV) Object.assign(globalThis, { __sessions: cache });
