import { delMany, get as idbGet, keys as idbKeys, set as idbSet } from 'idb-keyval';
import YProvider from 'y-partyserver/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as encoding from 'lib0/encoding';
import { encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { isTextPath, joinPath, parentFolders } from './paths';
import type { ElementRecord } from './elements';
import { accessToken } from './supabase';
import type { Engine, Project, ProjectFile } from './types';

// ---------------------------------------------------------------------------
// Documento Yjs de un proyecto
//
//   meta    Y.Map   name, mainFile, engine
//   files   Y.Map<id, Y.Map>   path, kind ('text' | 'binary'),
//                              text (Y.Text)            si es texto
//                              hash, size               si es binario (contenido en el servidor)
//   folders Y.Map<path, true>  carpetas creadas explícitamente (pueden estar vacías)
//
// Los archivos se identifican por id (no por ruta) para que renombrar/mover sea
// solo cambiar `path`, sin perder ediciones simultáneas del texto.
// ---------------------------------------------------------------------------

export interface FileEntry {
  id: string;
  path: string;
  kind: 'text' | 'binary';
  hash?: string;
  size?: number;
}

export interface Snapshot {
  name: string;
  mainFile: string;
  engine: Engine;
  files: FileEntry[];
  folders: string[];
}

export interface Peer {
  clientId: number;
  name: string;
  color: string;
  file: string | null;
}

export type ConnStatus = 'connecting' | 'connected' | 'disconnected';

export interface LocalUser {
  name: string;
  color: string;
}

const USER_KEY = 'latex-colab:user';
const COLORS = ['#2a6fdb', '#d9480f', '#2f9e44', '#9c36b5', '#e8590c', '#0c8599', '#c2255c', '#5f3dc4', '#66a80f', '#1971c2'];

export function getLocalUser(): LocalUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as LocalUser) : null;
  } catch {
    return null;
  }
}

export function setLocalUser(name: string): LocalUser {
  const user = { name, color: getLocalUser()?.color ?? COLORS[Math.floor(Math.random() * COLORS.length)] };
  localStorage.setItem(USER_KEY, JSON.stringify(user));
  return user;
}

// Servidor de sincronización: en desarrollo, el mismo host (Vite lo redirige a :8787).
const SYNC_HOST: string = import.meta.env.VITE_SYNC_HOST || window.location.host;
const SYNC_SECURE = import.meta.env.VITE_SYNC_HOST ? !/^(localhost|127\.0\.0\.1)/.test(SYNC_HOST) : window.location.protocol === 'https:';
const PARTY = 'project';

export function syncBaseUrl(projectId: string) {
  return `${SYNC_SECURE ? 'https' : 'http'}://${SYNC_HOST}/parties/${PARTY}/${encodeURIComponent(projectId)}`;
}

function blobUrl(projectId: string, hash: string) {
  return `${syncBaseUrl(projectId)}?blob=${hash}`;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await accessToken();
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Color estable por usuario (el mismo en todas las computadoras). */
export function colorFor(userId: string): string {
  let h = 0;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

/** Borra las copias locales de proyectos e imágenes (al cerrar sesión). */
export async function clearLocalData() {
  const dbs = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    dbs
      .filter((d) => d.name?.startsWith('latex-colab:'))
      .map((d) => new Promise<void>((res) => {
        const req = indexedDB.deleteDatabase(d.name!);
        req.onsuccess = req.onerror = req.onblocked = () => res();
      })),
  );
  const blobKeys = (await idbKeys()).filter((k) => typeof k === 'string' && k.startsWith('blob:'));
  await delMany(blobKeys);
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes.slice());
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

const blobKey = (hash: string) => `blob:${hash}`;

/** Lee un binario: primero de la caché local (IndexedDB), si no del servidor. */
export async function fetchBlob(projectId: string, hash: string): Promise<Uint8Array> {
  const cached = await idbGet<Uint8Array>(blobKey(hash));
  if (cached) return cached;
  const res = await fetch(blobUrl(projectId, hash), { headers: await authHeaders() });
  if (!res.ok) throw new Error(`No se pudo descargar un archivo (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await idbSet(blobKey(hash), bytes);
  return bytes;
}

async function uploadBlob(projectId: string, bytes: Uint8Array): Promise<string> {
  const hash = await sha256(bytes);
  await idbSet(blobKey(hash), bytes);
  const res = await fetch(blobUrl(projectId, hash), { method: 'PUT', body: bytes.slice(), headers: await authHeaders() });
  if (!res.ok) throw new Error((await res.text()) || `Error al subir (${res.status})`);
  return hash;
}

export class ProjectSession {
  readonly id: string;
  readonly doc = new Y.Doc();
  readonly provider: YProvider;
  readonly local: IndexeddbPersistence;
  readonly meta: Y.Map<unknown>;
  readonly files: Y.Map<Y.Map<unknown>>;
  readonly folders: Y.Map<boolean>;
  /** Elementos de "Insertar" (ecuacion1, tabla1…), como JSON. */
  readonly elements: Y.Map<string>;

  #snapshot: Snapshot;
  #listeners = new Set<() => void>();
  #status: ConnStatus = 'connecting';
  #statusListeners = new Set<(s: ConnStatus) => void>();
  #undoManagers = new Map<string, Y.UndoManager>();
  /** Se resuelve cuando hay datos: del servidor o, sin conexión, de la copia local. */
  readonly ready: Promise<void>;

  constructor(id: string, user: LocalUser) {
    this.id = id;
    this.meta = this.doc.getMap('meta');
    this.files = this.doc.getMap('files');
    this.folders = this.doc.getMap('folders');
    this.elements = this.doc.getMap('elements');
    this.#snapshot = this.#computeSnapshot();

    this.local = new IndexeddbPersistence(`latex-colab:${id}`, this.doc);
    this.provider = new YProvider(SYNC_HOST, id, this.doc, {
      party: PARTY,
      protocol: SYNC_SECURE ? 'wss' : 'ws',
      // Se pide un token nuevo en cada (re)conexión; el servidor verifica el rol con Supabase.
      params: async () => {
        const token = await accessToken();
        return token ? { token } : {};
      },
    });
    this.provider.awareness.setLocalStateField('user', { name: user.name, color: user.color, colorLight: `${user.color}33` });
    this.provider.on('status', ({ status }: { status: ConnStatus }) => {
      this.#status = status;
      this.#statusListeners.forEach((l) => l(status));
      // Al (re)conectar, pide a los demás que vuelvan a anunciar su presencia (ver server/index.ts).
      if (status === 'connected') this.provider.sendMessage('presence?');
    });
    this.provider.on('custom-message', (message: string) => {
      if (message === 'presence?') this.#announce();
    });
    // El proveedor solo envía la presencia cuando cambia; sin este latido, alguien que no
    // mueve el cursor desaparecería para los demás a los 30 s (timeout de y-protocols).
    this.#heartbeat = setInterval(() => this.#announce(), 15000);

    this.ready = new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      this.provider.on('synced', (synced: boolean) => synced && finish());
      // Sin conexión, abre con la copia local si existe.
      this.local.whenSynced.then(() => {
        if (this.files.size > 0) setTimeout(finish, 1500);
      });
    });

    // Recalcula la vista del árbol solo en cambios estructurales (no al escribir texto).
    this.files.observeDeep((events) => {
      if (events.some((e) => !(e.target instanceof Y.Text))) this.#emit();
    });
    this.meta.observe(() => this.#emit());
    this.folders.observe(() => this.#emit());
  }

  #heartbeat: ReturnType<typeof setInterval>;
  /** Envía al servidor el estado de presencia propio, aunque no haya cambiado. */
  #announce() {
    const ws = this.provider.ws;
    const aw = this.provider.awareness;
    if (!ws || ws.readyState !== WebSocket.OPEN || !aw.getLocalState()) return;
    aw.setLocalState(aw.getLocalState()); // renueva el reloj local
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 1); // messageAwareness
    encoding.writeVarUint8Array(enc, encodeAwarenessUpdate(aw, [this.doc.clientID]));
    ws.send(encoding.toUint8Array(enc));
  }

  // ---------- Suscripciones para React ----------
  subscribe = (l: () => void) => {
    this.#listeners.add(l);
    return () => {
      this.#listeners.delete(l);
    };
  };
  getSnapshot = () => this.#snapshot;
  #emit() {
    this.#snapshot = this.#computeSnapshot();
    this.#listeners.forEach((l) => l());
  }

  get status() {
    return this.#status;
  }
  onStatus(l: (s: ConnStatus) => void) {
    this.#statusListeners.add(l);
    return () => {
      this.#statusListeners.delete(l);
    };
  }

  #computeSnapshot(): Snapshot {
    const files: FileEntry[] = [];
    this.files.forEach((m, id) => {
      const path = m.get('path') as string;
      const kind = m.get('kind') as 'text' | 'binary';
      if (!path) return;
      files.push({ id, path, kind, hash: m.get('hash') as string | undefined, size: m.get('size') as number | undefined });
    });
    return {
      name: (this.meta.get('name') as string) ?? 'Proyecto',
      mainFile: (this.meta.get('mainFile') as string) ?? 'main.tex',
      engine: ((this.meta.get('engine') as Engine) ?? 'pdflatex') as Engine,
      files,
      folders: [...this.folders.keys()],
    };
  }

  // ---------- Elementos de "Insertar" ----------
  listElements(): ElementRecord[] {
    const out: ElementRecord[] = [];
    this.elements.forEach((json) => {
      try {
        out.push(JSON.parse(json) as ElementRecord);
      } catch {
        // Ignora entradas dañadas.
      }
    });
    return out.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  }
  saveElement(rec: ElementRecord) {
    this.elements.set(rec.id, JSON.stringify(rec));
  }
  deleteElement(id: string) {
    this.elements.delete(id);
  }
  onElements(l: () => void) {
    this.elements.observe(l);
    return () => this.elements.unobserve(l);
  }

  // ---------- Presencia ----------
  setOpenFile(path: string | null) {
    this.provider.awareness.setLocalStateField('file', path);
  }
  setUser(user: LocalUser) {
    this.provider.awareness.setLocalStateField('user', { name: user.name, color: user.color, colorLight: `${user.color}33` });
  }
  peers(): Peer[] {
    const out: Peer[] = [];
    this.provider.awareness.getStates().forEach((s, clientId) => {
      if (clientId === this.doc.clientID || !s.user) return;
      out.push({ clientId, name: s.user.name, color: s.user.color, file: (s.file as string) ?? null });
    });
    return out;
  }
  onPeers(l: () => void) {
    this.provider.awareness.on('change', l);
    return () => this.provider.awareness.off('change', l);
  }

  // ---------- Lectura ----------
  idOf(path: string): string | undefined {
    for (const [id, m] of this.files.entries()) if (m.get('path') === path) return id;
    return undefined;
  }
  getText(path: string): Y.Text | undefined {
    const id = this.idOf(path);
    const t = id && this.files.get(id)?.get('text');
    return t instanceof Y.Text ? t : undefined;
  }
  /** Un UndoManager por archivo: deshacer solo afecta tus propios cambios. */
  undoManagerFor(text: Y.Text, id: string): Y.UndoManager {
    let um = this.#undoManagers.get(id);
    if (!um) {
      um = new Y.UndoManager(text);
      this.#undoManagers.set(id, um);
    }
    return um;
  }
  textContents(): string {
    const parts: string[] = [];
    this.files.forEach((m) => {
      const t = m.get('text');
      if (t instanceof Y.Text) parts.push(t.toString());
    });
    return parts.join('\n');
  }

  /** Copia del proyecto para compilar o exportar (descarga los binarios que falten). */
  async toProject(): Promise<Project> {
    const snap = this.#snapshot;
    const files: Record<string, ProjectFile> = {};
    await Promise.all(
      snap.files.map(async (f) => {
        const m = this.files.get(f.id)!;
        if (f.kind === 'text') {
          files[f.path] = { kind: 'text', content: (m.get('text') as Y.Text).toString() };
        } else if (f.hash) {
          files[f.path] = { kind: 'binary', content: await fetchBlob(this.id, f.hash) };
        }
      }),
    );
    return { id: this.id, name: snap.name, mainFile: snap.mainFile, engine: snap.engine, files, folders: snap.folders, updatedAt: Date.now() };
  }

  // ---------- Escritura ----------
  setMeta(key: 'name' | 'mainFile' | 'engine', value: string) {
    this.meta.set(key, value);
  }

  #addFolders(paths: string[]) {
    for (const p of paths) if (p && !this.folders.has(p)) this.folders.set(p, true);
  }

  createTextFile(path: string, content = '') {
    this.doc.transact(() => {
      const m = new Y.Map<unknown>();
      m.set('path', path);
      m.set('kind', 'text');
      m.set('text', new Y.Text(content));
      this.files.set(crypto.randomUUID(), m);
      this.#addFolders(parentFolders(path));
    });
  }

  createFolder(path: string) {
    this.doc.transact(() => this.#addFolders([...parentFolders(path), path]));
  }

  /** Sube (o reemplaza) un archivo en `path`. Texto va al documento; binarios al servidor. */
  async putFile(path: string, file: ProjectFile) {
    const hash = file.kind === 'binary' ? await uploadBlob(this.id, file.content) : undefined;
    this.doc.transact(() => {
      const existingId = this.idOf(path);
      const existing = existingId ? this.files.get(existingId) : undefined;
      if (file.kind === 'text' && existing?.get('kind') === 'text') {
        const t = existing.get('text') as Y.Text;
        t.delete(0, t.length);
        t.insert(0, file.content);
        return;
      }
      if (existingId) this.files.delete(existingId);
      const m = new Y.Map<unknown>();
      m.set('path', path);
      m.set('kind', file.kind);
      if (file.kind === 'text') m.set('text', new Y.Text(file.content));
      else {
        m.set('hash', hash);
        m.set('size', file.content.byteLength);
      }
      this.files.set(crypto.randomUUID(), m);
      this.#addFolders(parentFolders(path));
    });
  }

  /** Mueve o renombra un archivo o una carpeta completa. */
  move(from: string, to: string, type: 'file' | 'folder') {
    const remap = (p: string) =>
      type === 'file' ? (p === from ? to : p) : p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p;
    this.doc.transact(() => {
      this.files.forEach((m) => {
        const p = m.get('path') as string;
        const np = remap(p);
        if (np !== p) m.set('path', np);
      });
      for (const f of [...this.folders.keys()]) {
        const nf = remap(f);
        if (nf !== f) {
          this.folders.delete(f);
          this.folders.set(nf, true);
        }
      }
      this.#addFolders(parentFolders(to));
      const main = this.meta.get('mainFile') as string;
      if (main && remap(main) !== main) this.meta.set('mainFile', remap(main));
    });
  }

  remove(path: string, type: 'file' | 'folder') {
    const gone = (p: string) => (type === 'file' ? p === path : p === path || p.startsWith(`${path}/`));
    this.doc.transact(() => {
      for (const [id, m] of [...this.files.entries()]) if (gone(m.get('path') as string)) this.files.delete(id);
      for (const f of [...this.folders.keys()]) if (gone(f)) this.folders.delete(f);
      const main = this.meta.get('mainFile') as string;
      if (gone(main)) {
        const next = [...this.files.values()].map((m) => m.get('path') as string).find((p) => p.endsWith('.tex'));
        if (next) this.meta.set('mainFile', next);
      }
    });
  }

  /** Llena un documento vacío a partir de un proyecto (nuevo, ejemplo, .zip o local de la fase 1). */
  async initFrom(project: Project) {
    const binaries = Object.entries(project.files).filter(([, f]) => f.kind === 'binary');
    const hashes = new Map<string, string>();
    for (const [path, f] of binaries) hashes.set(path, await uploadBlob(this.id, f.content as Uint8Array));
    this.doc.transact(() => {
      this.meta.set('name', project.name);
      this.meta.set('mainFile', project.mainFile);
      this.meta.set('engine', project.engine);
      for (const [path, f] of Object.entries(project.files)) {
        const m = new Y.Map<unknown>();
        m.set('path', path);
        m.set('kind', f.kind);
        if (f.kind === 'text') m.set('text', new Y.Text(f.content));
        else {
          m.set('hash', hashes.get(path));
          m.set('size', f.content.byteLength);
        }
        this.files.set(crypto.randomUUID(), m);
        this.#addFolders(parentFolders(path));
      }
      this.#addFolders(project.folders.flatMap((f) => [...parentFolders(f), f]));
    });
  }

  destroy() {
    clearInterval(this.#heartbeat);
    this.#undoManagers.forEach((u) => u.destroy());
    this.provider.destroy();
    void this.local.destroy();
    this.doc.destroy();
  }
}

/** Decide si un archivo subido es texto o binario y lo lee. */
export async function readUpload(file: File, folder: string): Promise<[string, ProjectFile]> {
  const path = joinPath(folder, file.name);
  return isTextPath(path)
    ? [path, { kind: 'text', content: await file.text() }]
    : [path, { kind: 'binary', content: new Uint8Array(await file.arrayBuffer()) }];
}

