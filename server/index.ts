import { routePartykitRequest, type Connection, type ConnectionContext } from 'partyserver';
import { YServer } from 'y-partyserver';
import * as Y from 'yjs';
import { authorize, type Role } from './auth';

// Servidor de sincronización: un Durable Object por proyecto ("sala").
// - WebSocket /parties/project/<id>: sincroniza el documento Yjs (texto, árbol de archivos,
//   ajustes) y la presencia (quién está conectado, cursores).
// - HTTP /parties/project/<id>?blob=<sha256>: guarda/lee archivos binarios (imágenes, PDFs),
//   que no van dentro del documento Yjs para no inflarlo.
// Todo se guarda en el SQLite del propio Durable Object (incluido en el plan gratuito).

export interface Env {
  project: DurableObjectNamespace;
  /** Archivos estáticos de la app (dist/), servidos por Cloudflare. */
  ASSETS?: Fetcher;
  /** URL del proyecto de Supabase, p. ej. https://abcd.supabase.co */
  SUPABASE_URL?: string;
  /** Clave pública (anon / publishable) de Supabase. */
  SUPABASE_ANON_KEY?: string;
  /** Solo para desarrollo sin Supabase: "true" deja pasar a todos como dueño. */
  AUTH_DISABLED?: string;
}

// El Worker añade esta cabecera tras verificar el rol (la del cliente se descarta).
const ROLE_HEADER = 'x-latex-colab-role';

// SQLite de Durable Objects admite valores de hasta 2 MB: partimos en trozos de 1 MB.
const CHUNK = 1024 * 1024;
const MAX_BLOB = 20 * 1024 * 1024;

export class ProjectServer extends YServer<Env> {
  static options = { hibernate: true };
  static callbackOptions = { debounceWait: 1500, debounceMaxWait: 8000, timeout: 5000 };

  // Guarda el rol en la conexión (sobrevive a la hibernación) para saber si es lector.
  onConnect(connection: Connection, ctx: ConnectionContext) {
    const role = (ctx.request.headers.get(ROLE_HEADER) as Role | null) ?? 'viewer';
    connection.setState((prev: Record<string, unknown> | null) => ({ ...(prev ?? {}), role }));
    return super.onConnect(connection, ctx);
  }

  // Los lectores reciben cambios pero no pueden enviarlos.
  isReadOnly(connection: Connection): boolean {
    const role = (connection.state as { role?: Role } | null)?.role;
    return role !== 'owner' && role !== 'editor';
  }

  #ready = false;
  #ensureTables() {
    if (this.#ready) return;
    const sql = this.ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS ydoc (idx INTEGER PRIMARY KEY, data BLOB NOT NULL)');
    sql.exec(
      'CREATE TABLE IF NOT EXISTS blobs (hash TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (hash, idx))',
    );
    sql.exec('CREATE TABLE IF NOT EXISTS blob_meta (hash TEXT PRIMARY KEY, size INTEGER NOT NULL, created INTEGER NOT NULL)');
    this.#ready = true;
  }

  async onLoad() {
    this.#ensureTables();
    const rows = this.ctx.storage.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM ydoc ORDER BY idx').toArray();
    if (rows.length === 0) return;
    const parts = rows.map((r) => new Uint8Array(r.data));
    const total = parts.reduce((n, p) => n + p.byteLength, 0);
    const state = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      state.set(p, off);
      off += p.byteLength;
    }
    Y.applyUpdate(this.document, state);
  }

  async onSave() {
    this.#ensureTables();
    const state = Y.encodeStateAsUpdate(this.document);
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      sql.exec('DELETE FROM ydoc');
      for (let i = 0, idx = 0; i < state.byteLength; i += CHUNK, idx++) {
        sql.exec('INSERT INTO ydoc (idx, data) VALUES (?, ?)', idx, state.slice(i, i + CHUNK));
      }
    });
  }

  // La presencia (quién está, cursores) vive en memoria y se pierde si el Durable Object
  // hiberna. Cuando alguien se conecta pide "presence?": se reenvía a los demás, que
  // responden volviendo a anunciar su presencia.
  onCustomMessage(connection: Connection, message: string): void {
    if (message === 'presence?') this.broadcastCustomMessage(message, connection);
  }

  async onRequest(request: Request): Promise<Response> {
    this.#ensureTables();
    const url = new URL(request.url);
    const role = request.headers.get(ROLE_HEADER) as Role | null;

    // Borrar todo el contenido del proyecto (solo el dueño).
    if (request.method === 'DELETE' && url.searchParams.has('purge')) {
      if (role !== 'owner') return new Response('Solo el dueño puede borrar el proyecto', { status: 403 });
      for (const ws of this.ctx.getWebSockets()) ws.close(4000, 'Proyecto borrado');
      await this.ctx.storage.deleteAll();
      this.#ready = false;
      return new Response(null, { status: 204 });
    }

    const hash = url.searchParams.get('blob');
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return new Response('Falta ?blob=<sha256>', { status: 400 });
    const sql = this.ctx.storage.sql;

    if (request.method === 'GET') {
      const rows = sql.exec<{ data: ArrayBuffer }>('SELECT data FROM blobs WHERE hash = ? ORDER BY idx', hash).toArray();
      if (rows.length === 0) return new Response('No encontrado', { status: 404 });
      return new Response(new Blob(rows.map((r) => r.data)), {
        headers: { 'content-type': 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' },
      });
    }

    if (request.method === 'PUT') {
      if (role !== 'owner' && role !== 'editor') return new Response('Solo lectura', { status: 403 });
      const body = new Uint8Array(await request.arrayBuffer());
      if (body.byteLength > MAX_BLOB) return new Response('Archivo demasiado grande (máx. 20 MB)', { status: 413 });
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', body)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      if (digest !== hash) return new Response('El hash no coincide con el contenido', { status: 400 });
      const exists = sql.exec('SELECT 1 FROM blob_meta WHERE hash = ?', hash).toArray().length > 0;
      if (!exists) {
        this.ctx.storage.transactionSync(() => {
          for (let i = 0, idx = 0; i < body.byteLength || idx === 0; i += CHUNK, idx++) {
            sql.exec('INSERT INTO blobs (hash, idx, data) VALUES (?, ?, ?)', hash, idx, body.slice(i, i + CHUNK));
          }
          sql.exec('INSERT INTO blob_meta (hash, size, created) VALUES (?, ?, ?)', hash, body.byteLength, Date.now());
        });
      }
      return new Response(null, { status: 204 });
    }

    return new Response('Método no permitido', { status: 405 });
  }
}

/** Verifica la sesión y el rol antes de dejar pasar la petición al Durable Object. */
async function gate(req: Request, env: Env, projectId: string, socket: boolean): Promise<Request | Response> {
  const url = new URL(req.url);
  const token = socket ? url.searchParams.get('token') : req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const result = await authorize(env, projectId, token ?? null);
  if (!result.ok) return new Response(result.message, { status: result.status });
  const headers = new Headers(req.headers);
  headers.set(ROLE_HEADER, result.role);
  return new Request(req, { headers });
}

// ---------------------------------------------------------------------------
// Motor LaTeX: Cloudflare limita los archivos estáticos a 25 MiB. scripts/split-assets.mjs
// parte los grandes en trozos y aquí se unen en un solo flujo (sin cargarlos en memoria).
// ---------------------------------------------------------------------------
type Chunks = Record<string, { size: number; parts: number }>;
let chunksPromise: Promise<Chunks> | null = null;

async function serveEngineFile(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const assets = env.ASSETS!;
  const url = new URL(request.url);
  chunksPromise ??= assets
    .fetch(new URL('/core/busytex/chunks.json', url))
    .then((r) => (r.ok ? (r.json() as Promise<Chunks>) : {}))
    .catch(() => {
      chunksPromise = null;
      return {};
    });
  const name = url.pathname.slice('/core/busytex/'.length);
  const entry = (await chunksPromise)[name];
  if (!entry) return assets.fetch(request);

  const headers = {
    'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream',
    'content-length': String(entry.size),
    'cache-control': 'public, max-age=86400',
  };
  if (request.method === 'HEAD') return new Response(null, { headers });

  const { readable, writable } = new FixedLengthStream(entry.size);
  ctx.waitUntil(
    (async () => {
      for (let i = 0; i < entry.parts; i++) {
        const part = await assets.fetch(new URL(`/core/busytex/${name}.part${i}`, url));
        if (!part.ok || !part.body) throw new Error(`Falta el trozo ${i} de ${name}`);
        await part.body.pipeTo(writable, { preventClose: true });
      }
      await writable.close();
    })().catch((err) => writable.abort(err)),
  );
  return new Response(readable, { headers });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (env.ASSETS && pathname.startsWith('/core/busytex/')) return serveEngineFile(request, env, ctx);

    const response = await routePartykitRequest(request, env, {
      cors: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '86400',
      },
      onBeforeConnect: (req, lobby) => gate(req, env, lobby.name, true),
      onBeforeRequest: (req, lobby) => gate(req, env, lobby.name, false),
    });
    if (response) return response;
    // Todo lo demás es la app (index.html, JS, CSS…).
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('No encontrado', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
