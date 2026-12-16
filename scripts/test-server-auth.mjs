#!/usr/bin/env node
// Prueba la autorización del servidor de sincronización contra un Supabase simulado.
// Requiere: el Worker local (`npm run dev:server`) con .dev.vars apuntando al simulador:
//   SUPABASE_URL=http://localhost:54321   SUPABASE_ANON_KEY=test-anon
// y el simulador: `node scripts/mock-supabase.mjs` (responde project_role_of según el token:
// tok-owner, tok-editor, tok-viewer, tok-out = no miembro; cualquier otro = token inválido).

import { createHash, randomUUID } from 'node:crypto';
import YProvider from 'y-partyserver/provider';
import * as Y from 'yjs';

const HOST = 'localhost:8787';
const PROJECT = randomUUID();
const base = `http://${HOST}/parties/project/${PROJECT}`;
let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) fails++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- HTTP (archivos binarios y borrado) ----------
const bytes = new TextEncoder().encode('imagen de prueba');
const hash = createHash('sha256').update(bytes).digest('hex');
const req = (method, token, query = `?blob=${hash}`, body) =>
  fetch(`${base}${query}`, { method, body, headers: token ? { authorization: `Bearer ${token}` } : {} });

check('subir sin sesión → 401', (await req('PUT', null, undefined, bytes)).status === 401);
check('subir con token inválido → 401', (await req('PUT', 'basura', undefined, bytes)).status === 401);
check('subir sin ser miembro → 403', (await req('PUT', 'tok-out', undefined, bytes)).status === 403);
check('lector no puede subir → 403', (await req('PUT', 'tok-viewer', undefined, bytes)).status === 403);
check('editor sube → 204', (await req('PUT', 'tok-editor', undefined, bytes)).status === 204);
const got = await req('GET', 'tok-viewer');
check('lector descarga → 200', got.status === 200 && (await got.text()) === 'imagen de prueba');
check('no miembro no descarga → 403', (await req('GET', 'tok-out')).status === 403);
check('lector no puede borrar el proyecto → 403', (await req('DELETE', 'tok-viewer', '?purge')).status === 403);
check('editor no puede borrar el proyecto → 403', (await req('DELETE', 'tok-editor', '?purge')).status === 403);

// ---------- WebSocket (edición) ----------
function client(token) {
  const doc = new Y.Doc();
  const provider = new YProvider(HOST, PROJECT, doc, {
    party: 'project',
    protocol: 'ws',
    params: token ? { token } : {},
    WebSocketPolyfill: WebSocket,
    disableBc: true,
    maxBackoffTimeout: 60000,
  });
  return { doc, provider, text: doc.getText('t') };
}
const waitSynced = async (c, ms = 4000) => {
  for (let t = 0; t < ms && !c.provider.synced; t += 100) await sleep(100);
  return c.provider.synced;
};

const owner = client('tok-owner');
const viewer = client('tok-viewer');
const outsider = client('tok-out');
check('dueño se conecta', await waitSynced(owner));
check('lector se conecta', await waitSynced(viewer));
check('no miembro no se conecta', !(await waitSynced(outsider, 2500)));
outsider.provider.destroy();

owner.text.insert(0, 'hola del dueño');
await sleep(800);
check('el lector recibe los cambios del dueño', viewer.text.toString() === 'hola del dueño', JSON.stringify(viewer.text.toString()));

viewer.text.insert(0, 'HACK ');
await sleep(800);
check('el dueño NO recibe cambios del lector', owner.text.toString() === 'hola del dueño', JSON.stringify(owner.text.toString()));

// Un tercero que entra después solo ve lo del dueño (el servidor no guardó lo del lector).
const late = client('tok-editor');
await waitSynced(late);
await sleep(500);
check('el servidor no guardó la edición del lector', late.text.toString() === 'hola del dueño', JSON.stringify(late.text.toString()));

// ---------- Borrado ----------
check('el dueño borra el proyecto → 204', (await req('DELETE', 'tok-owner', '?purge')).status === 204);
check('tras borrar, el archivo ya no existe → 404', (await req('GET', 'tok-owner')).status === 404);

for (const c of [owner, viewer, late]) c.provider.destroy();
console.log(fails ? `\n${fails} prueba(s) fallaron` : '\nTodas las pruebas pasaron');
process.exit(fails ? 1 : 0);
