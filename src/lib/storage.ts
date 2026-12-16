import { del, get, set } from 'idb-keyval';
import type { Project, ProjectMeta } from './types';

// Fase 1: todo se guarda en IndexedDB del navegador (solo en esta computadora).
// En la fase 2 esto se reemplaza por el documento colaborativo (Yjs) + servidor.

const INDEX_KEY = 'projects:index';
const projectKey = (id: string) => `project:${id}`;

// Serializa las escrituras del índice para evitar condiciones de carrera.
let indexQueue: Promise<unknown> = Promise.resolve();
function updateIndex(fn: (list: ProjectMeta[]) => ProjectMeta[]): Promise<void> {
  const next = indexQueue.then(async () => {
    const list: ProjectMeta[] = (await get(INDEX_KEY)) ?? [];
    await set(INDEX_KEY, fn(list));
  });
  indexQueue = next.catch(() => undefined);
  return next;
}

export async function listProjects(): Promise<ProjectMeta[]> {
  await indexQueue;
  const list: ProjectMeta[] = (await get(INDEX_KEY)) ?? [];
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return get(projectKey(id));
}

export async function saveProject(project: Project): Promise<void> {
  await set(projectKey(project.id), project);
  const meta: ProjectMeta = { id: project.id, name: project.name, updatedAt: project.updatedAt };
  await updateIndex((list) => [...list.filter((p) => p.id !== project.id), meta]);
}

export async function deleteProject(id: string): Promise<void> {
  await del(projectKey(id));
  await updateIndex((list) => list.filter((p) => p.id !== id));
}
