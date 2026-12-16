// Imita la API REST de Supabase (PostgREST) lo suficiente para probar la app y el Worker.
// Tokens de prueba: tok-owner (Ana), tok-editor (Caro), tok-viewer (Beto), tok-out (sin acceso).
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const USERS = {
  'tok-owner': { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Ana Dueña' },
  'tok-editor': { id: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Caro Editora' },
  'tok-viewer': { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'Beto Lector' },
  'tok-out': { id: 'aaaaaaaa-0000-4000-8000-000000000004', name: 'Dani Ajeno' },
};
const byId = Object.fromEntries(Object.values(USERS).map((u) => [u.id, u]));
const P = process.env.PROJECT;
const projects = { [P]: { id: P, name: 'Proyecto de ejemplo', updated_at: new Date().toISOString() } };
// project_id -> user_id -> role
const members = {
  [P]: { [USERS['tok-owner'].id]: 'owner', [USERS['tok-viewer'].id]: 'viewer', [USERS['tok-editor'].id]: 'editor' },
};
let invites = [];
let calls = 0;

const eq = (q, k) => q.get(k)?.replace(/^eq\./, '');

createServer((req, res) => {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }
  if (req.url === '/calls') return res.end(String(calls));
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    calls++;
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams;
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    const me = USERS[token];
    const send = (status, data) => {
      res.writeHead(status, { ...cors, 'content-type': 'application/json' });
      res.end(data === undefined ? '' : JSON.stringify(data));
    };
    const one = req.headers.accept?.includes('vnd.pgrst.object');
    const reply = (rows) => send(200, one ? (rows[0] ?? null) : rows);
    if (!me) return send(401, { message: 'invalid JWT' });
    const json = body ? JSON.parse(body) : {};
    const STATIC = { 'tok-owner': 'owner', 'tok-editor': 'editor', 'tok-viewer': 'viewer', 'tok-out': null };
    const roleIn = (pid) => (members[pid] ? (members[pid][me.id] ?? null) : STATIC[token]);
    const path = url.pathname;

    if (path === '/rest/v1/rpc/project_role_of') return send(200, roleIn(json.pid));
    if (path === '/rest/v1/rpc/create_project') {
      projects[json.p_id] = { id: json.p_id, name: json.p_name, updated_at: new Date().toISOString() };
      members[json.p_id] = { [me.id]: 'owner' };
      return send(200, null);
    }
    if (path === '/rest/v1/rpc/invite_info') {
      const i = invites.find((x) => x.token === json.p_token);
      return send(200, i ? [{ project_id: i.project_id, project_name: projects[i.project_id].name, role: i.role, valid: !i.revoked }] : []);
    }
    if (path === '/rest/v1/rpc/accept_invite') {
      const i = invites.find((x) => x.token === json.p_token && !x.revoked);
      if (!i) return send(400, { message: 'La invitación no existe, caducó o fue revocada' });
      members[i.project_id][me.id] ??= i.role;
      return send(200, i.project_id);
    }
    if (path === '/rest/v1/profiles') {
      if (req.method === 'PATCH') {
        me.name = json.name;
        return send(204);
      }
      const u = byId[eq(q, 'id')];
      return reply(u ? [{ name: u.name }] : []);
    }
    if (path === '/rest/v1/projects' && req.method === 'PATCH') {
      const pid = eq(q, 'id');
      if (!['owner', 'editor'].includes(roleIn(pid))) return send(204);
      Object.assign(projects[pid], json);
      return send(204);
    }
    if (path === '/rest/v1/projects' && req.method === 'DELETE') {
      const pid = eq(q, 'id');
      if (roleIn(pid) === 'owner') {
        delete projects[pid];
        delete members[pid];
      }
      return send(204);
    }
    if (path === '/rest/v1/project_members') {
      const pid = eq(q, 'project_id');
      const uid = eq(q, 'user_id');
      if (req.method === 'GET' && pid) {
        if (!roleIn(pid)) return reply([]);
        return reply(Object.entries(members[pid]).map(([user_id, role]) => ({ user_id, role, profiles: { name: byId[user_id]?.name } })));
      }
      if (req.method === 'GET' && uid) {
        return reply(
          Object.entries(members)
            .filter(([, m]) => m[uid])
            .map(([p, m]) => ({ role: m[uid], projects: projects[p] })),
        );
      }
      if (req.method === 'PATCH') {
        if (roleIn(pid) === 'owner' && uid !== me.id && json.role !== 'owner') members[pid][uid] = json.role;
        return send(204);
      }
      if (req.method === 'DELETE') {
        if ((roleIn(pid) === 'owner' && uid !== me.id) || (uid === me.id && roleIn(pid) !== 'owner')) delete members[pid][uid];
        return send(204);
      }
    }
    if (path === '/rest/v1/project_invites') {
      if (req.method === 'POST') {
        if (roleIn(json.project_id) !== 'owner') return send(403, { message: 'RLS' });
        const inv = { token: randomUUID(), project_id: json.project_id, role: json.role, revoked: false,
          created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString() };
        invites.push(inv);
        return reply([{ token: inv.token }]);
      }
      if (req.method === 'PATCH') {
        invites = invites.map((i) => (i.token === eq(q, 'token') ? { ...i, revoked: true } : i));
        return send(204);
      }
      const pid = eq(q, 'project_id');
      if (roleIn(pid) !== 'owner') return reply([]);
      return reply(invites.filter((i) => i.project_id === pid && !i.revoked));
    }
    send(404, { message: `mock: ${req.method} ${path} no implementado` });
  });
}).listen(54321, () => console.log('mock supabase en :54321'));
