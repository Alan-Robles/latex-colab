import { get, set } from 'idb-keyval';

// Proyectos colaborativos que abriste en este navegador (los datos viven en el servidor).
export interface RecentProject {
  id: string;
  name: string;
  openedAt: number;
}

const KEY = 'recent:projects';

export async function listRecent(): Promise<RecentProject[]> {
  const list: RecentProject[] = (await get(KEY)) ?? [];
  return [...list].sort((a, b) => b.openedAt - a.openedAt);
}

export async function touchRecent(id: string, name: string): Promise<void> {
  const list: RecentProject[] = (await get(KEY)) ?? [];
  await set(KEY, [...list.filter((p) => p.id !== id), { id, name, openedAt: Date.now() }]);
}

export async function forgetRecent(id: string): Promise<void> {
  const list: RecentProject[] = (await get(KEY)) ?? [];
  await set(KEY, list.filter((p) => p.id !== id));
}
